"""Bidirectional token-authenticated SQLite Store synchronization between peer backends."""

import hmac
import json
import math
import os
import sys
import threading
import time
import urllib.error
import urllib.request

from flask import jsonify, request
from werkzeug.exceptions import BadRequest

from accounts.autochess_auth import PERM_SERVER_MANAGE, ROLE_SUPER_ADMIN, normalize_permissions, normalize_role

CRITICAL_SYNC_KINDS = (
    'autochess_account',
    'autochess_wx_bind',
    'autochess_auth_token',
    'classic_ledger',
    'tournament',
    'classic_match',
)

SESSION_SYNC_KINDS = (
    'identity',
    'autochess_match',
)

BULK_SYNC_KINDS = (
    'tournament_replay',
    'story_profile',
    'story_project',
    'story_run',
    'story_workspace',
    'story_slot',
)

DEFAULT_SYNC_KINDS = (
    'identity',
    'autochess_account',
    'autochess_auth_token',
    'autochess_wx_bind',
    'autochess_match',
    'classic_match',
    'classic_ledger',
    'tournament',
    'tournament_replay',
    'story_profile',
    'story_project',
    'story_run',
    'story_workspace',
    'story_slot',
)

DEFAULT_CHUNK_BYTES = 384 * 1024
DEFAULT_CHUNK_LIMIT = 200
DEFAULT_FULL_RECONCILE_SEC = 600.0
_NO_PULL_SENTINEL_REV = 9_999_999_999_999
_MAX_PULL_PAGES = 512


def _normalize_peer_url(raw):
    text = str(raw or '').strip().rstrip('/')
    if text.endswith('/api/ui'):
        text = text[:-len('/api/ui')].rstrip('/')
    return text


def _parse_kinds(raw):
    if raw is None:
        return list(DEFAULT_SYNC_KINDS)
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return list(DEFAULT_SYNC_KINDS)
        if text == '*':
            return None
        return [item.strip() for item in text.split(',') if item.strip()]
    if isinstance(raw, (list, tuple, set)):
        items = [str(item).strip() for item in raw if str(item).strip()]
        if '*' in items:
            return None
        return items
    return list(DEFAULT_SYNC_KINDS)


def _parse_float(raw, default, min_val=0.0):
    if raw is None or raw == '':
        return default
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(val):
        return default
    return max(min_val, val)


def _parse_int(raw, default, min_val=1):
    if raw is None or raw == '':
        return default
    try:
        val = int(raw)
    except (TypeError, ValueError):
        return default
    return max(min_val, val)


def _record_key(item):
    return (
        item['kind'],
        item['id'],
        float(item['updated_at']),
        bool(item.get('deleted', False)),
        str(item.get('origin') or '')[:64],
    )


def _estimate_record_bytes(item):
    try:
        return len(json.dumps(item, ensure_ascii=False).encode('utf-8')) + 2
    except (TypeError, ValueError):
        return 256


def _chunk_records(records, max_bytes, max_limit):
    if not records:
        return [[]]
    chunks = []
    cur = []
    cur_bytes = 0
    for rec in records:
        rec_bytes = _estimate_record_bytes(rec)
        if cur and (len(cur) >= max_limit or cur_bytes + rec_bytes > max_bytes):
            chunks.append(cur)
            cur = []
            cur_bytes = 0
        cur.append(rec)
        cur_bytes += rec_bytes
    if cur:
        chunks.append(cur)
    return chunks


class DatabaseSync:
    """Exposes /api/ui/sync/* and runs startup, write-debounced, and periodic peer sync."""

    def __init__(
        self,
        bp,
        store,
        auth=None,
        on_records_changed=None,
        token=None,
        peer_url=None,
        kinds=None,
        interval_sec=None,
        debounce_sec=None,
        timeout_sec=None,
        chunk_bytes=None,
        chunk_limit=None,
        full_reconcile_sec=None,
        auto_start=True,
    ):
        self.store = store
        self.auth = auth
        self.on_records_changed = on_records_changed

        env_token = os.environ.get('AUTOCOMBAT_DB_SYNC_TOKEN', '')
        env_peer = os.environ.get('AUTOCOMBAT_DB_SYNC_PEER', '')
        env_kinds = os.environ.get('AUTOCOMBAT_DB_SYNC_KINDS')
        env_interval = os.environ.get('AUTOCOMBAT_DB_SYNC_INTERVAL')
        env_debounce = os.environ.get('AUTOCOMBAT_DB_SYNC_DEBOUNCE')
        env_timeout = os.environ.get('AUTOCOMBAT_DB_SYNC_TIMEOUT')
        env_chunk_bytes = os.environ.get('AUTOCOMBAT_DB_SYNC_CHUNK_BYTES')
        env_chunk_limit = os.environ.get('AUTOCOMBAT_DB_SYNC_CHUNK_LIMIT')
        env_full_reconcile = os.environ.get('AUTOCOMBAT_DB_SYNC_FULL_INTERVAL')

        self.token = str(env_token if token is None else token).strip()
        self.peer_url = _normalize_peer_url(env_peer if peer_url is None else peer_url)
        self.kinds = _parse_kinds(env_kinds if kinds is None else kinds)
        self.interval_sec = _parse_float(env_interval if interval_sec is None else interval_sec, 30.0, 0.0)
        self.debounce_sec = _parse_float(env_debounce if debounce_sec is None else debounce_sec, 1.5, 0.1)
        self.timeout_sec = _parse_float(env_timeout if timeout_sec is None else timeout_sec, 15.0, 2.0)
        self.chunk_bytes = _parse_int(env_chunk_bytes if chunk_bytes is None else chunk_bytes, DEFAULT_CHUNK_BYTES, 4096)
        self.chunk_limit = _parse_int(env_chunk_limit if chunk_limit is None else chunk_limit, DEFAULT_CHUNK_LIMIT, 1)
        self.full_reconcile_sec = _parse_float(
            env_full_reconcile if full_reconcile_sec is None else full_reconcile_sec,
            DEFAULT_FULL_RECONCILE_SEC,
            0.0,
        )
        self.enabled = bool(self.token)

        self._state_lock = threading.RLock()
        self._sync_lock = threading.RLock()
        self._wake_event = threading.Event()
        self._stop_event = threading.Event()
        self._pending_push = False
        self._pending_deadline = 0.0
        self._retry_backoff = 0.0
        self._has_synced = False
        self._auth_synced = not (self.enabled and self.peer_url)
        self._force_full_next = False
        self._last_peer_node_id = None
        self._last_pushed_rev = 0
        self._last_remote_rev = 0
        self._last_sync_at = 0.0
        self._last_full_sync_at = 0.0
        self._last_error = None
        self._last_result = None
        self._peer_missing_kinds = []
        self._thread = None

        bp.add_url_rule('/api/ui/sync/exchange', 'db_sync_exchange', self.sync_exchange, methods=['POST'])
        bp.add_url_rule('/api/ui/sync/status', 'db_sync_status', self.sync_status, methods=['GET'])
        bp.add_url_rule('/api/ui/sync/trigger', 'db_sync_trigger', self.sync_trigger, methods=['POST'])

        if self.enabled and self.peer_url:
            self.store.add_change_listener(self._on_local_change)
            if auto_start:
                self.start()

    def start(self):
        if not (self.enabled and self.peer_url):
            return
        with self._state_lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._thread = threading.Thread(
                target=self._worker_loop,
                name='autocombat-db-sync',
                daemon=True,
            )
            self._thread.start()

    # ── Auth & Kind Helpers ─────────────────────────────────────────────────

    def _provided_sync_token(self):
        hdr = (request.headers.get('X-Sync-Token') or '').strip()
        if hdr:
            return hdr
        auth_header = (request.headers.get('Authorization') or '').strip()
        if auth_header.lower().startswith('bearer '):
            return auth_header[7:].strip()
        return ''

    def _has_valid_token(self):
        if not self.enabled:
            return False
        provided = self._provided_sync_token()
        if not provided:
            return False
        return hmac.compare_digest(provided, self.token)

    def _is_authorized_admin(self):
        if self.auth is None:
            return False
        token = ''
        auth_header = (request.headers.get('Authorization') or '').strip()
        if auth_header.lower().startswith('bearer '):
            token = auth_header[7:].strip()
        if not token:
            token = (request.headers.get('X-AutoChess-Auth') or '').strip()
        if not token:
            token = request.cookies.get(self.auth.cookie_name, '')
        if not token:
            return False
        acc = self.auth.authenticate(token)
        if not acc:
            return False
        role = normalize_role(acc)
        if role == ROLE_SUPER_ADMIN:
            return True
        return PERM_SERVER_MANAGE in normalize_permissions(acc, role)

    def _require_sync_token(self):
        if not self.enabled:
            return jsonify(error=True, message='未配置 AUTOCOMBAT_DB_SYNC_TOKEN，数据库同步未启用'), 503
        if not self._has_valid_token():
            return jsonify(error=True, message='同步密钥无效'), 401
        return None

    def _require_admin_or_token(self):
        if self._has_valid_token() or self._is_authorized_admin():
            return None
        return jsonify(error=True, message='需要同步密钥或服务器管理权限'), 401

    def _compute_effective_kinds(self, requested_kinds):
        if requested_kinds is None:
            return list(self.kinds) if self.kinds is not None else None
        req_list = [str(k).strip() for k in requested_kinds if isinstance(k, str) and str(k).strip()]
        if self.kinds is None:
            return req_list
        allowed = set(req_list)
        return [k for k in self.kinds if k in allowed]

    def _critical_kinds(self):
        if self.kinds is None:
            return list(CRITICAL_SYNC_KINDS)
        allowed = set(self.kinds)
        return [k for k in CRITICAL_SYNC_KINDS if k in allowed]

    def _full_stage_groups(self):
        if self.kinds is None:
            return [None]
        allowed = set(self.kinds)
        crit = [k for k in CRITICAL_SYNC_KINDS if k in allowed]
        sess = [k for k in SESSION_SYNC_KINDS if k in allowed]
        rest = [k for k in self.kinds if k not in CRITICAL_SYNC_KINDS and k not in SESSION_SYNC_KINDS]
        return [grp for grp in (crit, sess, rest) if grp]

    @property
    def auth_synced(self):
        with self._state_lock:
            return self._auth_synced

    def ensure_critical_synced(self, opener=None, timeout=None):
        """Ensure account/wx_bind/classic save kinds have been pulled from peer at least once."""
        if not (self.enabled and self.peer_url):
            return True
        with self._state_lock:
            if self._auth_synced:
                return True
        res = self.sync_critical(opener=opener, timeout=timeout)
        return bool(res.get('ok'))

    def wait_for_startup_sync(self, timeout_sec=None):
        """Synchronously pull critical records at startup with a bounded wait."""
        if not (self.enabled and self.peer_url):
            return True
        wait_budget = _parse_float(
            os.environ.get('AUTOCOMBAT_DB_SYNC_STARTUP_WAIT') if timeout_sec is None else timeout_sec,
            10.0,
            0.0,
        )
        if wait_budget <= 0:
            return False
        res = self.sync_critical(timeout=min(self.timeout_sec, max(2.0, wait_budget)))
        return bool(res.get('ok'))

    # ── HTTP Endpoints ──────────────────────────────────────────────────────

    def sync_exchange(self):
        err = self._require_sync_token()
        if err is not None:
            return err
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            raise BadRequest('请求必须为 JSON 对象')
        req_kinds = payload.get('kinds')
        if req_kinds is not None and not isinstance(req_kinds, list):
            raise BadRequest('kinds 必须为列表')
        incoming = payload.get('records')
        if incoming is None:
            incoming = []
        if not isinstance(incoming, list):
            raise BadRequest('records 必须为列表')

        effective_kinds = self._compute_effective_kinds(req_kinds)
        result = self.store.merge_records(incoming, allowed_kinds=effective_kinds)
        if result['changed'] and self.on_records_changed:
            self.on_records_changed(result['changed'])

        want_pull = payload.get('pull', True) is not False
        if not want_pull:
            _, server_rev = self.store.export_records(kinds=[], include_head=True)
            return jsonify(
                ok=True,
                node_id=self.store.node_id,
                server_time=time.time(),
                server_rev=server_rev,
                next_since_rev=server_rev,
                has_more=False,
                effective_kinds=effective_kinds,
                applied={
                    'upserted': result['upserted'],
                    'deleted': result['deleted'],
                    'skipped': result['skipped'],
                },
                records=[],
            )

        incoming_versions = set()
        for item in incoming:
            if (
                isinstance(item, dict)
                and isinstance(item.get('kind'), str)
                and item.get('kind')
                and isinstance(item.get('id'), str)
                and item.get('id')
                and isinstance(item.get('updated_at'), (int, float))
                and not isinstance(item.get('updated_at'), bool)
                and math.isfinite(item.get('updated_at'))
            ):
                incoming_versions.add(_record_key(item))

        req_limit = payload.get('limit')
        req_max_bytes = payload.get('max_bytes')
        req_since_rev = payload.get('since_rev')
        if req_since_rev is not None:
            try:
                since_rev = max(0, int(req_since_rev))
            except (TypeError, ValueError):
                since_rev = 0
            raw_out, server_rev, page_end_rev, has_more = self.store.export_records(
                kinds=effective_kinds,
                since_rev=since_rev,
                limit=req_limit,
                max_bytes=req_max_bytes,
                include_page=True,
            )
        else:
            since = _parse_float(payload.get('since'), 0.0, 0.0)
            raw_out, server_rev, page_end_rev, has_more = self.store.export_records(
                kinds=effective_kinds,
                since=since,
                limit=req_limit,
                max_bytes=req_max_bytes,
                include_page=True,
            )
        outgoing = [rec for rec in raw_out if _record_key(rec) not in incoming_versions]
        return jsonify(
            ok=True,
            node_id=self.store.node_id,
            server_time=time.time(),
            server_rev=server_rev,
            next_since_rev=page_end_rev,
            has_more=has_more,
            effective_kinds=effective_kinds,
            applied={
                'upserted': result['upserted'],
                'deleted': result['deleted'],
                'skipped': result['skipped'],
            },
            records=outgoing,
        )

    def sync_status(self):
        err = self._require_admin_or_token()
        if err is not None:
            return err
        with self._state_lock:
            status = {
                'enabled': self.enabled,
                'peer_url': self.peer_url,
                'kinds': list(self.kinds) if self.kinds is not None else '*',
                'interval_sec': self.interval_sec,
                'debounce_sec': self.debounce_sec,
                'chunk_bytes': self.chunk_bytes,
                'chunk_limit': self.chunk_limit,
                'has_synced': self._has_synced,
                'auth_synced': self._auth_synced,
                'last_sync_at': self._last_sync_at,
                'last_full_sync_at': self._last_full_sync_at,
                'last_error': self._last_error,
                'last_result': self._last_result,
                'peer_missing_kinds': list(self._peer_missing_kinds),
                'store': self.store.summary(self.kinds),
            }
        return jsonify(status)

    def sync_trigger(self):
        err = self._require_admin_or_token()
        if err is not None:
            return err
        if not self.enabled:
            return jsonify(error=True, message='未配置 AUTOCOMBAT_DB_SYNC_TOKEN，数据库同步未启用'), 503
        if not self.peer_url:
            return jsonify(error=True, message='未配置 AUTOCOMBAT_DB_SYNC_PEER，当前节点仅被动接受同步'), 400
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            raise BadRequest('请求必须为 JSON 对象')
        res = self.sync_once(full=bool(payload.get('full', False)))
        code = 200 if res.get('ok') else 502
        return jsonify(res), code

    # ── Sync Execution & Background Loop ────────────────────────────────────

    def _on_local_change(self, kinds):
        if not (self.enabled and self.peer_url):
            return
        if self.kinds is not None and not any(kind in self.kinds for kind in kinds):
            return
        with self._state_lock:
            self._pending_push = True
            self._pending_deadline = time.time() + self.debounce_sec
            self._wake_event.set()

    def _post_exchange(self, payload, opener=None, timeout=None):
        body_bytes = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        req = urllib.request.Request(
            f'{self.peer_url}/api/ui/sync/exchange',
            data=body_bytes,
            method='POST',
            headers={
                'Content-Type': 'application/json',
                'X-Sync-Token': self.token,
            },
        )
        open_fn = opener or urllib.request.urlopen
        with open_fn(req, timeout=self.timeout_sec if timeout is None else timeout) as resp:
            raw = resp.read().decode('utf-8')
        resp_data = json.loads(raw)
        if not isinstance(resp_data, dict) or not resp_data.get('ok'):
            raise RuntimeError((resp_data or {}).get('message') or '对端同步返回异常响应')
        return resp_data

    def _record_peer_kind_drift(self, requested_kinds, resp_data):
        if requested_kinds is None:
            return
        eff = resp_data.get('effective_kinds')
        if not isinstance(eff, list):
            return
        missing = [k for k in requested_kinds if k not in eff]
        if missing:
            with self._state_lock:
                combined = list(dict.fromkeys([*self._peer_missing_kinds, *missing]))
                changed = combined != self._peer_missing_kinds
                self._peer_missing_kinds = combined
            if changed:
                print(
                    f'[db_sync] WARNING: peer ({self.peer_url}) excluded kinds: {", ".join(missing)}. '
                    'Check peer version and AUTOCOMBAT_DB_SYNC_KINDS.',
                    file=sys.stderr,
                )

    def _exchange_group(self, group_kinds, local_since_rev, remote_since_rev, opener=None, timeout=None, pull=True):
        """Push local records in bounded chunks and pull remote records in bounded pages."""
        local_records, local_head_rev = self.store.export_records(
            kinds=group_kinds,
            since_rev=local_since_rev,
            include_head=True,
        )
        chunks = _chunk_records(local_records, self.chunk_bytes, self.chunk_limit)
        total_remote_applied = {'upserted': 0, 'deleted': 0, 'skipped': 0}
        total_local_applied = {'upserted': 0, 'deleted': 0, 'skipped': 0}
        total_pulled = 0
        peer_node_id = None
        server_rev = None
        expected_local_rev = local_head_rev
        local_rev_clean = True

        def _accumulate_remote(resp_data):
            applied = resp_data.get('applied') or {}
            for key in ('upserted', 'deleted', 'skipped'):
                total_remote_applied[key] += int(applied.get(key, 0) or 0)

        def _merge_page(records):
            nonlocal total_pulled, expected_local_rev, local_rev_clean
            total_pulled += len(records)
            merged = self.store.merge_records(records, allowed_kinds=group_kinds)
            if merged['changed'] and self.on_records_changed:
                self.on_records_changed(merged['changed'])
            for key in ('upserted', 'deleted', 'skipped'):
                total_local_applied[key] += int(merged.get(key, 0) or 0)
            if local_rev_clean:
                if merged.get('before_rev') == expected_local_rev:
                    expected_local_rev = max(expected_local_rev, int(merged.get('max_rev', expected_local_rev)))
                else:
                    local_rev_clean = False

        # Send all push-only chunks first (pull=False + sentinel rev for older peers)
        for chunk in chunks[:-1]:
            payload = {
                'node_id': self.store.node_id,
                'since': 0.0,
                'since_rev': _NO_PULL_SENTINEL_REV,
                'pull': False,
                'records': chunk,
            }
            if group_kinds is not None:
                payload['kinds'] = list(group_kinds)
            resp_data = self._post_exchange(payload, opener=opener, timeout=timeout)
            peer_node_id = resp_data.get('node_id') or peer_node_id
            _accumulate_remote(resp_data)
            self._record_peer_kind_drift(group_kinds, resp_data)

        # Final chunk performs the first pull page (unless pull=False)
        last_chunk = chunks[-1]
        payload = {
            'node_id': self.store.node_id,
            'since': 0.0,
            'since_rev': remote_since_rev if pull else _NO_PULL_SENTINEL_REV,
            'pull': bool(pull),
            'limit': self.chunk_limit,
            'max_bytes': self.chunk_bytes,
            'records': last_chunk,
        }
        if group_kinds is not None:
            payload['kinds'] = list(group_kinds)
        resp_data = self._post_exchange(payload, opener=opener, timeout=timeout)
        peer_node_id = resp_data.get('node_id') or peer_node_id
        _accumulate_remote(resp_data)
        self._record_peer_kind_drift(group_kinds, resp_data)
        if resp_data.get('server_rev') is not None:
            server_rev = int(resp_data['server_rev'])

        if pull:
            _merge_page(resp_data.get('records') or [])
            has_more = bool(resp_data.get('has_more'))
            cursor = int(resp_data.get('next_since_rev') or 0)
            pages = 1
            while has_more and pages < _MAX_PULL_PAGES:
                next_payload = {
                    'node_id': self.store.node_id,
                    'since': 0.0,
                    'since_rev': cursor,
                    'pull': True,
                    'limit': self.chunk_limit,
                    'max_bytes': self.chunk_bytes,
                    'records': [],
                }
                if group_kinds is not None:
                    next_payload['kinds'] = list(group_kinds)
                page_resp = self._post_exchange(next_payload, opener=opener, timeout=timeout)
                peer_node_id = page_resp.get('node_id') or peer_node_id
                if page_resp.get('server_rev') is not None:
                    server_rev = int(page_resp['server_rev'])
                _merge_page(page_resp.get('records') or [])
                has_more = bool(page_resp.get('has_more'))
                next_cursor = int(page_resp.get('next_since_rev') or 0)
                if next_cursor <= cursor:
                    break
                cursor = next_cursor
                pages += 1

        return {
            'pushed': len(local_records),
            'pulled': total_pulled,
            'remote_applied': total_remote_applied,
            'local_applied': total_local_applied,
            'peer_node_id': peer_node_id,
            'server_rev': server_rev,
            'next_local_rev': expected_local_rev,
        }

    def sync_critical(self, opener=None, timeout=None):
        """Sync only critical account, wx_bind, auth token, and classic save records."""
        if not self.enabled:
            return {'ok': False, 'error': '未配置 AUTOCOMBAT_DB_SYNC_TOKEN'}
        if not self.peer_url:
            return {'ok': False, 'error': '未配置 AUTOCOMBAT_DB_SYNC_PEER'}
        critical = self._critical_kinds()
        if not critical:
            with self._state_lock:
                self._auth_synced = True
            return {'ok': True, 'critical': True, 'pushed': 0, 'pulled': 0}

        with self._sync_lock:
            try:
                stats = self._exchange_group(
                    critical,
                    local_since_rev=0,
                    remote_since_rev=0,
                    opener=opener,
                    timeout=timeout,
                    pull=True,
                )
                with self._state_lock:
                    self._auth_synced = True
                    self._last_sync_at = time.time()
                    if stats['peer_node_id'] and not self._last_peer_node_id:
                        self._last_peer_node_id = stats['peer_node_id']
                return {'ok': True, 'critical': True, **stats}
            except urllib.error.HTTPError as exc:
                err_msg = self._format_http_error(exc)
            except Exception as exc:
                err_msg = str(exc)
            with self._state_lock:
                self._last_error = err_msg
            print(f'[db_sync] critical sync failed ({self.peer_url}): {err_msg}', file=sys.stderr)
            return {'ok': False, 'critical': True, 'error': err_msg}

    @staticmethod
    def _format_http_error(exc):
        detail = ''
        try:
            err_body = exc.read().decode('utf-8', errors='replace')
            parsed = json.loads(err_body)
            detail = parsed.get('message') or err_body
        except Exception:
            detail = str(exc)
        return f'HTTP {exc.code}: {detail}'

    def sync_once(self, full=False, opener=None, timeout=None, push_only=False):
        if not self.enabled:
            return {'ok': False, 'error': '未配置 AUTOCOMBAT_DB_SYNC_TOKEN'}
        if not self.peer_url:
            return {'ok': False, 'error': '未配置 AUTOCOMBAT_DB_SYNC_PEER'}

        with self._sync_lock:
            with self._state_lock:
                use_full = bool((full or not self._has_synced or self._force_full_next) and not push_only)
                local_since_rev = 0 if use_full else self._last_pushed_rev
                remote_since_rev = 0 if use_full else self._last_remote_rev
                if use_full:
                    self._peer_missing_kinds = []

            try:
                if use_full:
                    groups = self._full_stage_groups()
                    agg_pushed = 0
                    agg_pulled = 0
                    agg_remote = {'upserted': 0, 'deleted': 0, 'skipped': 0}
                    agg_local = {'upserted': 0, 'deleted': 0, 'skipped': 0}
                    peer_node_id = None
                    stage_server_revs = []
                    stage_local_revs = []

                    for idx, grp in enumerate(groups):
                        stats = self._exchange_group(
                            grp,
                            local_since_rev=0,
                            remote_since_rev=0,
                            opener=opener,
                            timeout=timeout,
                            pull=True,
                        )
                        agg_pushed += stats['pushed']
                        agg_pulled += stats['pulled']
                        for k in ('upserted', 'deleted', 'skipped'):
                            agg_remote[k] += stats['remote_applied'][k]
                            agg_local[k] += stats['local_applied'][k]
                        peer_node_id = stats['peer_node_id'] or peer_node_id
                        if stats['server_rev'] is not None:
                            stage_server_revs.append(stats['server_rev'])
                        stage_local_revs.append(stats['next_local_rev'])
                        if idx == 0:
                            with self._state_lock:
                                self._auth_synced = True

                    next_local_rev = min(stage_local_revs) if stage_local_revs else 0
                    next_remote_rev = min(stage_server_revs) if stage_server_revs else self._last_remote_rev
                    result = {
                        'ok': True,
                        'full': True,
                        'pushed': agg_pushed,
                        'remote_applied': agg_remote,
                        'pulled': agg_pulled,
                        'local_applied': agg_local,
                        'peer_node_id': peer_node_id,
                    }
                    now = time.time()
                    with self._state_lock:
                        self._has_synced = True
                        self._auth_synced = True
                        self._force_full_next = False
                        self._retry_backoff = 0.0
                        self._last_peer_node_id = peer_node_id
                        self._last_pushed_rev = next_local_rev
                        self._last_remote_rev = next_remote_rev
                        self._last_sync_at = now
                        self._last_full_sync_at = now
                        self._last_error = None
                        self._last_result = result
                    return result

                stats = self._exchange_group(
                    self.kinds,
                    local_since_rev=local_since_rev,
                    remote_since_rev=remote_since_rev,
                    opener=opener,
                    timeout=timeout,
                    pull=not push_only,
                )
                peer_node_id = stats['peer_node_id']
                peer_restarted = (
                    not push_only
                    and self._has_synced
                    and self._last_peer_node_id
                    and peer_node_id
                    and peer_node_id != self._last_peer_node_id
                )
                if peer_restarted:
                    with self._state_lock:
                        self._last_peer_node_id = peer_node_id
                        self._last_pushed_rev = 0
                        self._last_remote_rev = 0
                        self._force_full_next = True
                    return self.sync_once(full=True, opener=opener, timeout=timeout)

                result = {
                    'ok': True,
                    'full': False,
                    'pushed': stats['pushed'],
                    'remote_applied': stats['remote_applied'],
                    'pulled': stats['pulled'],
                    'local_applied': stats['local_applied'],
                    'peer_node_id': peer_node_id,
                }
                next_remote_rev = stats['server_rev'] if (stats['server_rev'] is not None and not push_only) else self._last_remote_rev
                with self._state_lock:
                    if not push_only:
                        self._has_synced = True
                        self._auth_synced = True
                        self._last_peer_node_id = peer_node_id
                        self._last_remote_rev = max(self._last_remote_rev, next_remote_rev)
                    self._retry_backoff = 0.0
                    self._last_pushed_rev = max(self._last_pushed_rev, stats['next_local_rev'])
                    self._last_sync_at = time.time()
                    self._last_error = None
                    self._last_result = result
                return result
            except urllib.error.HTTPError as exc:
                err_msg = self._format_http_error(exc)
            except Exception as exc:
                err_msg = str(exc)

            with self._state_lock:
                self._last_sync_at = time.time()
                self._last_error = err_msg
                self._last_result = {'ok': False, 'full': use_full, 'error': err_msg}
            print(f'[db_sync] sync failed ({self.peer_url}): {err_msg}', file=sys.stderr)
            return {'ok': False, 'error': err_msg}

    def _schedule_retry_locked(self):
        self._retry_backoff = 2.0 if self._retry_backoff <= 0 else min(30.0, self._retry_backoff * 2.0)
        self._pending_push = True
        self._pending_deadline = time.time() + self._retry_backoff

    def _worker_loop(self):
        first = self.sync_once(full=True)
        if not first.get('ok'):
            with self._state_lock:
                self._schedule_retry_locked()
        while not self._stop_event.is_set():
            with self._state_lock:
                if self._stop_event.is_set():
                    break
                self._wake_event.clear()
                pending = self._pending_push
                deadline = self._pending_deadline
            now = time.time()
            if pending:
                wait_for = deadline - now
                if wait_for <= 0:
                    with self._state_lock:
                        self._pending_push = False
                    res = self.sync_once(full=False)
                    if not res.get('ok'):
                        with self._state_lock:
                            self._schedule_retry_locked()
                    continue
            else:
                wait_for = self.interval_sec if self.interval_sec > 0 else 3600.0
            signaled = self._wake_event.wait(timeout=wait_for)
            if self._stop_event.is_set():
                break
            if not signaled and not pending and self.interval_sec > 0:
                due_full = (
                    self.full_reconcile_sec > 0
                    and (time.time() - self._last_full_sync_at) >= self.full_reconcile_sec
                )
                res = self.sync_once(full=due_full)
                if not res.get('ok'):
                    with self._state_lock:
                        self._schedule_retry_locked()

    def flush_and_stop(self, timeout=5.0, opener=None):
        """Stop background loop and immediately flush any pending local writes to peer."""
        self.stop()
        if not (self.enabled and self.peer_url):
            return {'ok': True, 'skipped': True}
        return self.sync_once(full=False, opener=opener, timeout=max(2.0, float(timeout)), push_only=True)

    def stop(self):
        with self._state_lock:
            self._stop_event.set()
            self._wake_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=3.0)
