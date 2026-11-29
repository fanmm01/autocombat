"""Remove the known upgrade cookie jar and revoke ONLY its persisted sessions.

Use --dry-run to count affected sessions without changing anything. No cookie
values are printed. Existing services must be restarted when deploying the
session-cache fix so their in-memory guest identity caches are discarded.
"""

import argparse
from contextlib import closing
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from pathlib import Path
import sqlite3
import time


def cookie_sessions(path):
    sessions = set()
    for line in path.read_text(encoding='utf-8').splitlines():
        if not line.strip() or (line.startswith('#') and not line.startswith('#HttpOnly_')):
            continue
        fields = line.split('\t')
        if len(fields) >= 7:
            entries = [(fields[-2], fields[-1])]
        else:
            cookie = SimpleCookie()
            cookie.load(line.removeprefix('Cookie:').strip())
            entries = [(key, morsel.value) for key, morsel in cookie.items()]
        for name, value in entries:
            if name.startswith('autochess_auth'):
                sessions.add(('autochess_auth_token', value))
            elif name.startswith('combat_ui_session'):
                sessions.add(('identity', value))
    return sessions


def cleanup(runtime, dry_run=False):
    runtime = Path(runtime).resolve()
    jar = runtime / 'upgrade-cookies.txt'
    if not jar.exists():
        return dict(file_found=False, revoked=0)
    if jar.is_symlink() or not jar.resolve().is_relative_to(runtime):
        raise ValueError('Cookie 文件必须是运行目录内的普通文件')
    sessions = cookie_sessions(jar)
    revoked = 0
    for database in runtime.glob('browser*.sqlite3'):
        if database.is_symlink() or not database.resolve().is_relative_to(runtime):
            raise ValueError('数据库必须位于指定运行目录')
        with closing(sqlite3.connect(database, timeout=30)) as db:
            matches = [
                (kind, token)
                for kind, token in sessions
                if db.execute(
                    'SELECT 1 FROM records WHERE kind=? AND id=?', (kind, token)
                ).fetchone()
            ]
            revoked += len(matches)
            if dry_run or not matches:
                continue
            stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%f')
            backup = runtime / f'credential-cleanup-{database.stem}-{stamp}.sqlite3'
            with closing(sqlite3.connect(backup)) as destination:
                db.backup(destination)
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            with db:
                for kind, token in matches:
                    db.execute('DELETE FROM records WHERE kind=? AND id=?', (kind, token))
                    if 'record_meta' in tables:
                        columns = {r[1] for r in db.execute('PRAGMA table_info(record_meta)')}
                        if 'rev' in columns:
                            revision = db.execute(
                                'SELECT COALESCE(MAX(rev),0)+1 FROM record_meta'
                            ).fetchone()[0]
                            db.execute(
                                'UPDATE record_meta SET updated_at=?,deleted=1,rev=? WHERE kind=? AND id=?',
                                (time.time(), revision, kind, token),
                            )
                        else:
                            db.execute(
                                'UPDATE record_meta SET updated_at=?,deleted=1 WHERE kind=? AND id=?',
                                (time.time(), kind, token),
                            )
    if not dry_run:
        jar.unlink()
    return dict(file_found=True, revoked=revoked, dry_run=dry_run)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', type=Path, required=True)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    print(cleanup(args.runtime, args.dry_run))


if __name__ == '__main__':
    main()
