"""Run browser integration tests against an isolated loopback-only server."""

import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--suite',
        choices=[
            'classic-mobile',
            'classic-vfx',
            'motion',
            'prep-drag',
            'knowledge',
            'simulation',
            'ai-difficulty',
            'story',
            'story-editor',
            'story-continuation',
            'story-responsive',
        ],
    )
    args = parser.parse_args()
    artifacts = ROOT / '.tmpwork/review-browser-artifacts'
    artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='browser-check-', dir=ROOT / '.tmpwork') as temporary:
        root = Path(temporary).resolve()
        if not root.is_relative_to((ROOT / '.tmpwork').resolve()):
            raise RuntimeError('Unexpected test directory')
        runtime, projects = root / 'runtime', root / 'projects'
        runtime.mkdir()
        projects.mkdir()
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        base = f'http://127.0.0.1:{port}'
        env = dict(
            os.environ,
            PYTHONPATH=str(ROOT / 'backend'),
            PYTHONIOENCODING='utf-8',
            AUTOCOMBAT_RUNTIME_DIR=str(runtime),
            AUTOCOMBAT_NO_FILE_LOG='1',
            AUTOCOMBAT_PRIMARY_ADMIN_USERNAME='test_operator',
            AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD='isolated-test-password',
            AUTOCOMBAT_PLUGIN_API_TOKEN='isolated-plugin-test-token',
            AUTOCOMBAT_STORY_WORKSPACE_ROOTS=json.dumps([str(projects)]),
            UI_STORY_FIXTURE_ROOT=str(projects),
            UI_BASE_URL=base,
            UI_ADMIN_USERNAME='test_operator',
            UI_ADMIN_PASSWORD='isolated-test-password',
            UI_TEST_ARTIFACTS=str(artifacts),
        )
        with (artifacts / 'server.log').open('w', encoding='utf-8') as log:
            server = subprocess.Popen(
                [
                    sys.executable,
                    '-c',
                    'from battle_http_server import app; '
                    f'app.run(host="127.0.0.1", port={port}, threaded=True, use_reloader=False)',
                ],
                cwd=ROOT,
                env=env,
                stdout=log,
                stderr=log,
            )
            try:
                ready = False
                for _ in range(150):
                    if server.poll() is not None:
                        break
                    try:
                        with urllib.request.urlopen(base + '/api/pvp/ping', timeout=1) as response:
                            ready = response.status == 200
                        if ready:
                            break
                    except (OSError, urllib.error.URLError):
                        time.sleep(0.2)
                if not ready:
                    raise RuntimeError('Isolated server did not start; see server.log')
                node = shutil.which('node')
                if not node:
                    raise RuntimeError('Node.js is required')
                command = (
                    [node, str(ROOT / f'dev/frontend-tests/browser/{args.suite}.cjs')]
                    if args.suite
                    else [node, str(ROOT / 'scripts/test_frontend.cjs'), '--browser']
                )
                return subprocess.call(command, cwd=ROOT, env=env)
            finally:
                server.terminate()
                try:
                    server.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()


if __name__ == '__main__':
    raise SystemExit(main())
