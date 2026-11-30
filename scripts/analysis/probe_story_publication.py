"""Controlled publication probes, using two isolated services and selected source."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from threading import Barrier, Lock
from unittest.mock import patch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend-root', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    backend = args.backend_root.resolve()
    sys.path.insert(0, str(backend))
    with tempfile.TemporaryDirectory(
        prefix='publication-probe-', ignore_cleanup_errors=True
    ) as folder:
        root = Path(folder).resolve()
        assert root.name.startswith('publication-probe-')
        os.environ.update(AUTOCOMBAT_RUNTIME_DIR=str(root / 'runtime'), AUTOCOMBAT_NO_FILE_LOG='1')
        from story.story_workspace import Workspaces
        from infrastructure.ui_store import Store

        source = root / 'source'
        source.mkdir()
        (source / 'story.project.json').write_text('{"id":"publication-probe"}', encoding='utf-8')
        (source / 'A.flow').write_text('@START:\n->a\n->END\n', encoding='utf-8')
        (source / 'a.txt').write_text(':hello\n', encoding='utf-8')
        store = Store(root / 'store.db')
        services = [Workspaces(root / 'runtime', store, allowed_roots=[source]) for _ in range(2)]
        workspace = services[0].open_workspace(source)
        barrier, rename = Barrier(2), Path.rename
        seen, guard = set(), Lock()

        def simultaneous(path, target):
            with guard:
                first = path not in seen
                seen.add(path)
            if first:
                barrier.wait(timeout=30)
            return rename(path, target)

        def publish(service):
            try:
                record = service.publish_version(workspace)
                return dict(ok=True, version=record['version'])
            except Exception as error:
                return dict(ok=False, error=type(error).__name__)

        with patch.object(Path, 'rename', autospec=True, side_effect=simultaneous):
            with ThreadPoolExecutor(max_workers=2) as pool:
                concurrent = list(pool.map(publish, services))
        (source / 'a.txt').write_text(':new version\n', encoding='utf-8')
        attempts = []

        def transient(path, target):
            attempts.append(path)
            if len(attempts) == 1:
                raise PermissionError('injected sharing violation')
            return rename(path, target)

        with patch.object(Path, 'rename', autospec=True, side_effect=transient):
            retried = publish(services[0])
        try:
            services[0].publish_version(workspace, {'program.py': 'print(1)'}, preview=True)
            overlay_rejected = False
        except Exception as error:
            overlay_rejected = type(error).__name__ == 'StoryError'
        result = dict(
            backend=str(backend),
            source_sha256=hashlib.sha256((backend / 'story_workspace.py').read_bytes()).hexdigest(),
            concurrent=concurrent,
            concurrent_successes=sum(r['ok'] for r in concurrent),
            transient_retry=dict(**retried, rename_attempts=len(attempts)),
            executable_preview_overlay_rejected=overlay_rejected,
            note='Private files and database only; no live service or production data.',
        )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
