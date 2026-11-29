"""Single-writer durable content cache; pinned runs are never auto-evicted."""

import hashlib
import json
from pathlib import Path
import sqlite3
import time
import zlib
import shutil


def fingerprint(value):
    return hashlib.sha256(
        json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False
        ).encode()
    ).hexdigest()


def context_id(task):
    return fingerprint(
        {
            key: task.get(key)
            for key in (
                'suite',
                'star',
                'arena',
                'size',
                'kind',
                'candidates',
                'allies',
                'opponents',
                'seeds',
                'anchor_hash',
                'rng_protocol',
            )
        }
    )


def read_journal(path, recover_tail=False):
    path = Path(path)
    if not path.exists():
        return []
    rows = []
    with path.open('rb') as stream:
        while True:
            offset = stream.tell()
            line = stream.readline()
            if not line:
                break
            try:
                row = json.loads(line)
            except (json.JSONDecodeError, UnicodeDecodeError):
                if not recover_tail or line.endswith(b'\n') or stream.read(1):
                    raise ValueError(
                        'Corrupt journal record; only an incomplete final line is recoverable'
                    )
                backup = path.with_name(path.name + f'.truncated-{time.time_ns()}.bak')
                shutil.copy2(path, backup)
                with path.open('r+b') as target:
                    target.truncate(offset)
                break
            task = row['task']
            if fingerprint({k: v for k, v in task.items() if k != 'id'}) != task['id']:
                raise ValueError('Journal task ID does not match its context')
            rows.append(row)
            if not line.endswith(b'\n'):
                if recover_tail:
                    with path.open('ab') as target:
                        target.write(b'\n')
                break
    return rows


class ResultStore:
    def __init__(self, path, quota_bytes=20 * 1024**3):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.quota = quota_bytes
        self.db = sqlite3.connect(self.path)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('PRAGMA synchronous=FULL')
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS results (
                key TEXT PRIMARY KEY, context TEXT NOT NULL, combat TEXT NOT NULL,
                body BLOB NOT NULL, used REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS refs (
                run TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY(run,key));
            CREATE INDEX IF NOT EXISTS refs_key ON refs(key);
            CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, design TEXT NOT NULL);
        """)
        self.pending = 0
        self.last_flush = time.monotonic()
        self.hits = self.misses = 0

    def register(self, run, design):
        encoded = json.dumps(design, sort_keys=True, ensure_ascii=False, allow_nan=False)
        old = self.db.execute('SELECT design FROM runs WHERE id=?', (run,)).fetchone()
        if old and old[0] != encoded:
            raise ValueError('Run already has a different frozen design')
        self.db.execute('INSERT OR IGNORE INTO runs VALUES (?,?)', (run, encoded))
        self.db.commit()

    def get(self, task, combat, run):
        context = context_id(task)
        key = fingerprint([context, combat])
        row = self.db.execute('SELECT body FROM results WHERE key=?', (key,)).fetchone()
        if row is None:
            self.misses += 1
            return None
        self.hits += 1
        result = json.loads(zlib.decompress(row[0]))
        result['task'] = task
        result['cache_hit'] = True
        self.db.execute('INSERT OR IGNORE INTO refs VALUES (?,?)', (run, key))
        self.db.execute('UPDATE results SET used=? WHERE key=?', (time.time(), key))
        self._changed()
        return result

    def put(self, result, combat, run):
        if result.get('error'):
            return
        task = result['task']
        context = context_id(task)
        key = fingerprint([context, combat])
        payload = {k: v for k, v in result.items() if k not in ('task', 'cache_hit')}
        old = self.db.execute('SELECT body FROM results WHERE key=?', (key,)).fetchone()
        if old:
            previous = json.loads(zlib.decompress(old[0]))
            if any(previous.get(k) != payload.get(k) for k in ('delta', 'bouts', 'natural_delta')):
                raise ValueError('Same combat context produced different outcomes')
        body = zlib.compress(json.dumps(payload, ensure_ascii=False, allow_nan=False).encode(), 3)
        self.db.execute(
            'INSERT OR IGNORE INTO results VALUES (?,?,?,?,?)',
            (key, context, combat, body, time.time()),
        )
        self.db.execute('INSERT OR IGNORE INTO refs VALUES (?,?)', (run, key))
        self._changed()

    def _changed(self):
        self.pending += 1
        if self.pending >= 16 or time.monotonic() - self.last_flush >= 1:
            self.flush()

    def flush(self):
        self.db.commit()
        self.pending = 0
        self.last_flush = time.monotonic()

    def size(self):
        return sum(
            p.stat().st_size
            for p in (self.path, Path(str(self.path) + '-wal'), Path(str(self.path) + '-shm'))
            if p.exists()
        )

    def over_quota(self):
        return self.size() >= self.quota

    def prune_unreferenced(self):
        self.db.execute(
            'DELETE FROM results WHERE NOT EXISTS (SELECT 1 FROM refs WHERE refs.key=results.key)'
        )
        self.flush()

    def close(self):
        self.flush()
        self.db.close()
