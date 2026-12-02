"""Small transactional document store for resumable browser jobs and tournaments."""
import json
import base64
import math
import secrets
import sqlite3
import sys
import threading
import time
from contextlib import contextmanager
from accounts.account_policy import normalize_record


_TOURNAMENT_PHASE_ORDER = {'regular': 0, 'playoffs': 1, 'done': 2}


def _safe_float(val, default=0.0):
    if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val):
        return float(val)
    return float(default)


def _tournament_core_progress(doc):
    """Monotonically non-decreasing tournament progress tuple.

    Covers phase progression (regular < playoffs < done), completed regular
    games, committed playoff games, prize claim state, and sandbox lock-in.
    None of these fields can legitimately regress during tournament play.
    """
    if not isinstance(doc, dict):
        return (-1, -1, -1, 0, 0)
    phase = _TOURNAMENT_PHASE_ORDER.get(doc.get('phase'), 0)
    completed = int(doc.get('completed') or 0)
    series = doc.get('series') or ()
    playoff_games = 0
    if isinstance(series, list):
        for s in series:
            if isinstance(s, dict):
                games = s.get('games')
                if isinstance(games, list):
                    playoff_games += len(games)
    classic = doc.get('classic') if isinstance(doc.get('classic'), dict) else {}
    claimed = 1 if classic.get('claimed') else 0
    sandbox = 1 if classic.get('sandbox') else 0
    return (phase, completed, playoff_games, claimed, sandbox)


def _extract_legacy_timestamp(raw_body):
    """Best-effort timestamp extraction for legacy rows created before record_meta existed."""
    try:
        doc = json.loads(raw_body)
    except (TypeError, ValueError):
        return 1.0
    if isinstance(doc, dict):
        for key in ('updated_at', 'last_login_at', 'created_at', 'created'):
            val = doc.get(key)
            if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val) and val > 0:
                return float(val)
    return 1.0


class Store:
    def __init__(self, path, node_id=None):
        self.path, self.lock = str(path), threading.RLock()
        self.node_id = str(node_id or secrets.token_hex(6))
        self._listeners = []
        with self.connect() as db:
            try:
                db.execute('PRAGMA journal_mode=WAL')
                db.execute('PRAGMA synchronous=NORMAL')
            except sqlite3.OperationalError:
                pass
            db.execute('CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, body TEXT, PRIMARY KEY(kind,id))')
            db.execute(
                'CREATE TABLE IF NOT EXISTS record_meta ('
                'kind TEXT, id TEXT, updated_at REAL, deleted INTEGER DEFAULT 0, '
                'origin TEXT DEFAULT "", rev INTEGER DEFAULT 0, PRIMARY KEY(kind,id))'
            )
            cols = {row[1] for row in db.execute('PRAGMA table_info(record_meta)').fetchall()}
            if 'rev' not in cols:
                db.execute('ALTER TABLE record_meta ADD COLUMN rev INTEGER DEFAULT 0')
            db.execute('CREATE INDEX IF NOT EXISTS idx_record_meta_updated ON record_meta(updated_at)')
            db.execute('CREATE INDEX IF NOT EXISTS idx_record_meta_rev ON record_meta(rev)')
        self._backfill_meta()
        self._initialize_summaries()

    def _initialize_summaries(self):
        # Triggers cover all write paths, including peer merges and deletions.
        with self.lock, self.connect() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS record_summaries (
                    kind TEXT, id TEXT, owner TEXT, mode TEXT, ruleset TEXT,
                    phase TEXT, status TEXT, updated_at REAL, body TEXT,
                    PRIMARY KEY(kind,id));
                CREATE INDEX IF NOT EXISTS idx_summary_owner
                    ON record_summaries(kind,owner,updated_at DESC,id DESC);
                CREATE INDEX IF NOT EXISTS idx_summary_ranked
                    ON record_summaries(kind,owner,mode,ruleset,phase);
                CREATE INDEX IF NOT EXISTS idx_summary_status
                    ON record_summaries(kind,status,updated_at DESC,id DESC);
                CREATE TABLE IF NOT EXISTS room_members (
                    room_id TEXT, account_id TEXT, PRIMARY KEY(room_id,account_id));
                CREATE INDEX IF NOT EXISTS idx_room_member ON room_members(account_id,room_id);
                CREATE TRIGGER IF NOT EXISTS summary_insert AFTER INSERT ON records
                WHEN NEW.kind IN ('autochess_match','autochess_room') BEGIN
                    INSERT OR REPLACE INTO record_summaries VALUES (
                        NEW.kind, NEW.id, json_extract(NEW.body,'$.owner'),
                        json_extract(NEW.body,'$.mode'), COALESCE(json_extract(NEW.body,'$.ruleset'),'standard'),
                        json_extract(NEW.body,'$.phase'), json_extract(NEW.body,'$.status'),
                        COALESCE(json_extract(NEW.body,'$.updated_at'),0),
                        json_remove(NEW.body,'$.state','$.match_state'));
                    DELETE FROM room_members WHERE room_id=NEW.id AND NEW.kind='autochess_room';
                    INSERT OR IGNORE INTO room_members
                        SELECT NEW.id,json_extract(value,'$.account_id')
                        FROM json_each(NEW.body,'$.members')
                        WHERE NEW.kind='autochess_room' AND json_extract(value,'$.account_id') IS NOT NULL;
                END;
                CREATE TRIGGER IF NOT EXISTS summary_delete AFTER DELETE ON records BEGIN
                    DELETE FROM record_summaries WHERE kind=OLD.kind AND id=OLD.id;
                    DELETE FROM room_members WHERE room_id=OLD.id AND OLD.kind='autochess_room';
                END;
                CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY);
            ''')
            if not db.execute("SELECT 1 FROM schema_migrations WHERE name='summaries-v1'").fetchone():
                # One-time backfill; future startups never deserialize the archive.
                db.execute("INSERT OR REPLACE INTO records SELECT * FROM records WHERE kind IN ('autochess_match','autochess_room')")
                db.execute("INSERT INTO schema_migrations VALUES ('summaries-v1')")

    def revision(self, kind, identifier):
        with self.connect() as db:
            row = db.execute('SELECT rev FROM record_meta WHERE kind=? AND id=?', (kind, identifier)).fetchone()
        return int(row[0]) if row else 0

    def summaries(self, kind, *, owner=None, member=None, mode=None, ruleset=None,
                  unfinished=False, limit=50, cursor=None):
        limit = int(limit)
        if not 1 <= limit <= 100:
            raise ValueError('limit 必须为 1–100')
        clauses, params = ['s.kind=?'], [kind]
        for field, value in [('owner', owner), ('mode', mode), ('ruleset', ruleset)]:
            if value is not None:
                clauses.append(f's.{field}=?')
                params.append(value)
        if member is not None:
            clauses.append("s.id IN (SELECT id FROM record_summaries WHERE kind=? AND status='waiting' "
                           'UNION SELECT room_id FROM room_members WHERE account_id=?)')
            params.extend([kind, member])
        if unfinished:
            clauses.append("s.phase!='finished'")
        if cursor:
            try:
                stamp, identifier = json.loads(base64.urlsafe_b64decode(cursor.encode()).decode())
                if not isinstance(stamp, (int, float)) or not math.isfinite(stamp) or not isinstance(identifier, str):
                    raise ValueError()
            except Exception as exc:
                raise ValueError('无效的分页游标') from exc
            clauses.append('(s.updated_at<? OR (s.updated_at=? AND s.id<?))')
            params.extend([stamp, stamp, identifier])
        sql = 'SELECT s.body,s.updated_at,s.id FROM record_summaries s WHERE ' + ' AND '.join(clauses)
        sql += ' ORDER BY s.updated_at DESC,s.id DESC LIMIT ?'
        with self.connect() as db:
            rows = db.execute(sql, [*params, limit + 1]).fetchall()
        visible = rows[:limit]
        next_cursor = None
        if len(rows) > limit:
            last = visible[-1]
            next_cursor = base64.urlsafe_b64encode(json.dumps([last[1], last[2]]).encode()).decode()
        return [json.loads(row[0]) for row in visible], next_cursor

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=30)
        try:
            with db:
                yield db
        finally:
            db.close()

    def _next_rev(self, db):
        row = db.execute('SELECT COALESCE(MAX(rev), 0) FROM record_meta').fetchone()
        return int(row[0] or 0) + 1

    def _backfill_meta(self):
        with self.lock, self.connect() as db:
            next_rev = self._next_rev(db)
            missing = db.execute(
                'SELECT r.kind, r.id, r.body FROM records r '
                'LEFT JOIN record_meta m ON r.kind = m.kind AND r.id = m.id '
                'WHERE m.kind IS NULL'
            ).fetchall()
            if missing:
                rows = []
                for kind, rid, raw_body in missing:
                    rows.append((kind, rid, _extract_legacy_timestamp(raw_body), next_rev))
                    next_rev += 1
                db.executemany('INSERT OR IGNORE INTO record_meta VALUES (?,?,?,0,"",?)', rows)
            zero_revs = db.execute(
                'SELECT kind, id FROM record_meta WHERE rev IS NULL OR rev <= 0 ORDER BY updated_at ASC, kind ASC, id ASC'
            ).fetchall()
            if zero_revs:
                updates = []
                for kind, rid in zero_revs:
                    updates.append((next_rev, kind, rid))
                    next_rev += 1
                db.executemany('UPDATE record_meta SET rev=? WHERE kind=? AND id=?', updates)

    def add_change_listener(self, callback):
        with self.lock:
            self._listeners.append(callback)

    def _notify_listeners(self, kinds):
        unique_kinds = list(dict.fromkeys(k for k in kinds if k))
        if not unique_kinds:
            return
        with self.lock:
            listeners = list(self._listeners)
        for cb in listeners:
            try:
                cb(unique_kinds)
            except Exception as exc:
                print(f'[store] change listener error: {exc}', file=sys.stderr)

    def _next_timestamp(self, db, kind, identifier, explicit_ts):
        if explicit_ts is not None:
            return float(explicit_ts)
        now = time.time()
        row = db.execute(
            'SELECT updated_at FROM record_meta WHERE kind=? AND id=?',
            (kind, identifier),
        ).fetchone()
        if row and row[0] is not None:
            existing = float(row[0] or 0.0)
            if now <= existing:
                return existing + 0.001
        return now

    def put(self, kind, value, updated_at=None):
        value = normalize_record(kind, value)
        payload = json.dumps(value, ensure_ascii=False)
        with self.lock, self.connect() as db:
            ts = self._next_timestamp(db, kind, value['id'], updated_at)
            rev = self._next_rev(db)
            db.execute('INSERT OR REPLACE INTO records VALUES (?,?,?)', (kind, value['id'], payload))
            db.execute(
                'INSERT OR REPLACE INTO record_meta VALUES (?,?,?,0,?,?)',
                (kind, value['id'], ts, self.node_id, rev),
            )
        self._notify_listeners([kind])

    def get(self, kind, identifier):
        with self.connect() as db:
            row = db.execute('SELECT body FROM records WHERE kind=? AND id=?', (kind, identifier)).fetchone()
        return json.loads(row[0]) if row else None

    def put_many(self, records, updated_at=None):
        """Atomically commit a story, its profile and combat checkpoint."""
        items = [(kind, value['id'], json.dumps(normalize_record(kind, value), ensure_ascii=False)) for kind, value in records]
        if not items:
            return
        with self.lock, self.connect() as db:
            rev = self._next_rev(db)
            meta_rows = []
            for offset, (kind, rid, _) in enumerate(items):
                ts = self._next_timestamp(db, kind, rid, updated_at)
                meta_rows.append((kind, rid, ts, self.node_id, rev + offset))
            db.executemany('INSERT OR REPLACE INTO records VALUES (?,?,?)', items)
            db.executemany(
                'INSERT OR REPLACE INTO record_meta VALUES (?,?,?,0,?,?)',
                meta_rows,
            )
        self._notify_listeners([kind for kind, _, _ in items])

    def delete(self, kind, identifier, updated_at=None):
        with self.lock, self.connect() as db:
            ts = self._next_timestamp(db, kind, identifier, updated_at)
            rev = self._next_rev(db)
            db.execute('DELETE FROM records WHERE kind=? AND id=?', (kind, identifier))
            db.execute(
                'INSERT OR REPLACE INTO record_meta VALUES (?,?,?,1,?,?)',
                (kind, identifier, ts, self.node_id, rev),
            )
        self._notify_listeners([kind])

    def list(self, kind, include_updated_at=False):
        with self.connect() as db:
            if include_updated_at:
                rows = db.execute(
                    'SELECT r.body, m.updated_at FROM records r LEFT JOIN record_meta m '
                    'ON m.kind=r.kind AND m.id=r.id WHERE r.kind=? '
                    'ORDER BY COALESCE(m.updated_at,0) DESC, r.rowid DESC', (kind,),
                ).fetchall()
                return [dict(json.loads(body), updated_at=float(updated_at or 0)) for body, updated_at in rows]
            rows = db.execute('SELECT body FROM records WHERE kind=? ORDER BY rowid DESC', (kind,)).fetchall()
        return [json.loads(row[0]) for row in rows]

    def export_records(
        self,
        kinds=None,
        since=0.0,
        since_rev=None,
        include_head=False,
        limit=None,
        max_bytes=None,
        include_page=False,
    ):
        kind_list = list(kinds) if kinds is not None else None
        if kind_list is not None and not kind_list:
            if include_page:
                with self.lock, self.connect() as db:
                    head_rev = self._next_rev(db) - 1
                return [], head_rev, head_rev, False
            if include_head:
                with self.lock, self.connect() as db:
                    return [], self._next_rev(db) - 1
            return []
        if since_rev is not None:
            params = [int(since_rev)]
            where = 'm.rev > ?'
            order_by = 'm.rev ASC, m.kind ASC, m.id ASC'
        else:
            params = [float(since or 0.0)]
            where = 'm.updated_at > ?'
            order_by = 'm.updated_at ASC, m.kind ASC, m.id ASC'
        if kind_list is not None:
            placeholders = ','.join('?' for _ in kind_list)
            where += f' AND m.kind IN ({placeholders})'
            params.extend(kind_list)
        sql = (
            'SELECT m.kind, m.id, m.updated_at, m.deleted, m.origin, m.rev, r.body '
            'FROM record_meta m '
            'LEFT JOIN records r ON m.kind = r.kind AND m.id = r.id '
            f'WHERE {where} '
            f'ORDER BY {order_by}'
        )
        row_limit = None
        if limit is not None:
            try:
                parsed_limit = int(limit)
                if parsed_limit > 0:
                    row_limit = parsed_limit
            except (TypeError, ValueError):
                row_limit = None
        byte_limit = None
        if max_bytes is not None:
            try:
                parsed_bytes = int(max_bytes)
                if parsed_bytes > 0:
                    byte_limit = parsed_bytes
            except (TypeError, ValueError):
                byte_limit = None
        if row_limit is not None:
            sql += ' LIMIT ?'
            params.append(row_limit + 1)
        with self.lock, self.connect() as db:
            head_rev = self._next_rev(db) - 1
            rows = db.execute(sql, params).fetchall()
        out = []
        has_more = False
        used_bytes = 0
        last_emitted_rev = int(since_rev) if since_rev is not None else 0
        for idx, (kind, rid, updated_at, deleted, origin, rev, raw_body) in enumerate(rows):
            if row_limit is not None and len(out) >= row_limit:
                has_more = True
                break
            is_deleted = bool(deleted)
            if is_deleted:
                body = None
                est_bytes = len(kind) + len(rid) + 128
            else:
                if raw_body is None:
                    continue
                est_bytes = len(raw_body.encode('utf-8')) + len(kind) + len(rid) + 128
                if byte_limit is not None and out and used_bytes + est_bytes > byte_limit:
                    has_more = True
                    break
                try:
                    body = json.loads(raw_body)
                except (TypeError, ValueError):
                    continue
            if byte_limit is not None and out and used_bytes + est_bytes > byte_limit:
                has_more = True
                break
            rec_rev = int(rev or 0)
            out.append({
                'kind': kind,
                'id': rid,
                'body': body,
                'updated_at': float(updated_at or 0.0),
                'deleted': is_deleted,
                'origin': str(origin or ''),
                'rev': rec_rev,
            })
            used_bytes += est_bytes
            last_emitted_rev = max(last_emitted_rev, rec_rev)
        page_end_rev = last_emitted_rev if has_more else head_rev
        if include_page:
            return out, head_rev, page_end_rev, has_more
        if include_head:
            return out, head_rev
        return out

    def merge_records(self, incoming, allowed_kinds=None):
        """Merge remote records with domain safety invariants and LWW tie-breaking."""
        allowed = set(allowed_kinds) if allowed_kinds is not None else None
        upserted = 0
        deleted_count = 0
        skipped = 0
        changed = []
        with self.lock, self.connect() as db:
            start_rev = self._next_rev(db)
            next_rev = start_rev
            for item in incoming or ():
                if not isinstance(item, dict):
                    skipped += 1
                    continue
                kind = item.get('kind')
                rid = item.get('id')
                inc_ts = item.get('updated_at')
                if (
                    not isinstance(kind, str) or not kind
                    or not isinstance(rid, str) or not rid
                    or not isinstance(inc_ts, (int, float))
                    or isinstance(inc_ts, bool)
                    or not math.isfinite(inc_ts)
                    or inc_ts < 0
                ):
                    skipped += 1
                    continue
                if allowed is not None and kind not in allowed:
                    skipped += 1
                    continue
                inc_ts = float(inc_ts)
                inc_deleted = bool(item.get('deleted', False))
                inc_origin = str(item.get('origin') or '')[:64]
                body = item.get('body') if not inc_deleted else None
                if not inc_deleted and not isinstance(body, dict):
                    skipped += 1
                    continue

                row = db.execute(
                    'SELECT m.updated_at, m.deleted, m.origin, r.body '
                    'FROM record_meta m '
                    'LEFT JOIN records r ON m.kind = r.kind AND m.id = r.id '
                    'WHERE m.kind=? AND m.id=?',
                    (kind, rid),
                ).fetchone()
                effective_ts = inc_ts
                force_accept = False
                if row is not None:
                    local_ts = float(row[0] or 0.0)
                    local_deleted = int(bool(row[1]))
                    local_origin = str(row[2] or '')
                    local_raw = row[3]
                    local_doc = None
                    if not local_deleted and isinstance(local_raw, str):
                        try:
                            parsed_local = json.loads(local_raw)
                            if isinstance(parsed_local, dict):
                                local_doc = parsed_local
                        except (TypeError, ValueError):
                            local_doc = None

                    if kind == 'tournament' and not local_deleted and local_doc is not None:
                        # Tournaments have no user delete path; never let a tombstone wipe one.
                        if inc_deleted:
                            skipped += 1
                            continue
                        local_core = _tournament_core_progress(local_doc)
                        inc_core = _tournament_core_progress(body)
                        if inc_core < local_core:
                            skipped += 1
                            continue
                        if inc_core > local_core:
                            force_accept = True
                            effective_ts = max(inc_ts, local_ts)

                    elif kind == 'autochess_wx_bind' and not local_deleted and local_doc is not None and not inc_deleted:
                        local_acc = str(local_doc.get('account_id') or '')
                        inc_acc = str(body.get('account_id') or '')
                        if local_acc and inc_acc and local_acc != inc_acc:
                            local_explicit = bool(local_doc.get('explicit_bind'))
                            inc_explicit = bool(body.get('explicit_bind'))
                            if not inc_explicit:
                                local_created = _safe_float(local_doc.get('created_at'), local_ts)
                                inc_created = _safe_float(body.get('created_at'), inc_ts)
                                if local_explicit or local_created <= inc_created:
                                    skipped += 1
                                    continue

                    if not force_accept:
                        if inc_ts < local_ts:
                            skipped += 1
                            continue
                        if inc_ts == local_ts and (inc_origin, int(inc_deleted)) <= (local_origin, local_deleted):
                            skipped += 1
                            continue

                if inc_deleted:
                    db.execute('DELETE FROM records WHERE kind=? AND id=?', (kind, rid))
                    db.execute(
                        'INSERT OR REPLACE INTO record_meta VALUES (?,?,?,1,?,?)',
                        (kind, rid, effective_ts, inc_origin, next_rev),
                    )
                    next_rev += 1
                    deleted_count += 1
                    changed.append((kind, rid))
                else:
                    doc = dict(body)
                    doc['id'] = rid
                    doc = normalize_record(kind, doc)
                    db.execute(
                        'INSERT OR REPLACE INTO records VALUES (?,?,?)',
                        (kind, rid, json.dumps(doc, ensure_ascii=False)),
                    )
                    db.execute(
                        'INSERT OR REPLACE INTO record_meta VALUES (?,?,?,0,?,?)',
                        (kind, rid, effective_ts, inc_origin, next_rev),
                    )
                    next_rev += 1
                    upserted += 1
                    changed.append((kind, rid))
        return {
            'upserted': upserted,
            'deleted': deleted_count,
            'skipped': skipped,
            'changed': changed,
            'before_rev': start_rev - 1,
            'max_rev': next_rev - 1,
        }

    def summary(self, kinds=None):
        kind_list = list(kinds) if kinds is not None else None
        with self.lock, self.connect() as db:
            if kind_list is not None:
                if not kind_list:
                    return {'node_id': self.node_id, 'counts': {}, 'max_updated_at': 0.0, 'max_rev': 0}
                placeholders = ','.join('?' for _ in kind_list)
                rows = db.execute(
                    f'SELECT kind, COUNT(*) FROM records WHERE kind IN ({placeholders}) GROUP BY kind',
                    kind_list,
                ).fetchall()
                max_row = db.execute(
                    f'SELECT MAX(updated_at), MAX(rev) FROM record_meta WHERE kind IN ({placeholders})',
                    kind_list,
                ).fetchone()
            else:
                rows = db.execute('SELECT kind, COUNT(*) FROM records GROUP BY kind').fetchall()
                max_row = db.execute('SELECT MAX(updated_at), MAX(rev) FROM record_meta').fetchone()
        return {
            'node_id': self.node_id,
            'counts': {k: int(c) for k, c in rows},
            'max_updated_at': float(max_row[0] or 0.0) if max_row else 0.0,
            'max_rev': int(max_row[1] or 0) if max_row else 0,
        }
