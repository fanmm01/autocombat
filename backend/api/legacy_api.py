"""Authenticated legacy transport and process-isolated synchronous simulations."""

from infrastructure.project_paths import model_path

import hmac
import os
from pathlib import Path
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading

from flask import jsonify, request


def _run_child(argv, root, env, timeout):
    options = (
        {'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW}
        if os.name == 'nt'
        else {'start_new_session': True}
    )
    process = subprocess.Popen(
        argv,
        cwd=root,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding='utf-8',
        errors='replace',
        **options,
    )
    try:
        output, errors = process.communicate(timeout=timeout)
        return subprocess.CompletedProcess(argv, process.returncode, output, errors)
    except subprocess.TimeoutExpired:
        if os.name == 'nt':
            subprocess.run(
                ['taskkill', '/PID', str(process.pid), '/T', '/F'],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
        else:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        process.communicate(timeout=10)
        raise


def register_plugin_auth(app):
    @app.before_request
    def authenticate_plugin():
        path = request.path
        protected = path.startswith(('/api/pvp/', '/api/train/', '/api/jour/')) or path in (
            '/api/sim',
            '/api/reload_chardata',
            '/api/render',
        )
        if not protected or path == '/api/pvp/ping':
            return None
        expected = os.environ.get('AUTOCOMBAT_PLUGIN_API_TOKEN', '')
        if not expected:
            return jsonify(error=True, message='插件接口未配置 AUTOCOMBAT_PLUGIN_API_TOKEN'), 503
        if not hmac.compare_digest(
            request.headers.get('Authorization', '').encode(), ('Bearer ' + expected).encode()
        ):
            return jsonify(error=True, message='插件接口凭据无效'), 401
        return None


def run_simulation(data, queue, source_root):
    from config.combat_settings import snapshot
    from application.team_validation import validate_team
    from catalog.characters_data import ALL_CHARACTERS
    import json

    if not isinstance(data, dict):
        raise ValueError('模拟参数必须为对象')
    mode = data.get('mode', 'single')
    if mode not in ('single', 'table'):
        raise ValueError('模拟模式必须为 single 或 table')
    n = data.get('n', 50 if mode == 'table' else 100)
    if type(n) is not int or not 1 <= n <= 1000:
        raise ValueError('模拟次数必须为 1–1000')
    serials = {row['serial'] for row in ALL_CHARACTERS}
    argv = ['--mode', 'table'] if mode == 'table' else []
    if mode == 'table':
        fmt = data.get('format', '1v1')
        if fmt not in ('1v1', '2v2', '3v3'):
            raise ValueError('无效赛制')
        argv += ['--format', fmt]
        teams = data.get('teams')
        if teams:
            if isinstance(teams, str):
                teams = [part.strip().split('+') for part in teams.split(',')]
            if not isinstance(teams, list) or not 2 <= len(teams) <= 256:
                raise ValueError('需要 2–256 支队伍')
            for team in teams:
                validate_team(team, fmt, serials)
            argv += ['--teams', ','.join('+'.join(team) for team in teams)]
    else:
        for field in ('team_a', 'team_b'):
            team = data.get(field)
            if (
                not isinstance(team, list)
                or not team
                or len(team) > 6
                or any(x not in serials for x in team)
                or len(set(team)) != len(team)
            ):
                raise ValueError('需要两支有效且队内不重复的队伍')
        argv += [*data['team_a'], 'vs', *data['team_b']]
        if data.get('verbose'):
            argv += ['--verbose', '--fast']
    argv += ['-n', str(n), '--workers', str(queue.workers)]
    for field, flag in [('seed', '-s'), ('season', '--season')]:
        if data.get(field) is not None:
            value = data[field]
            maximum = 100 if field == 'season' else 2**31 - 1
            if type(value) is not int or not 0 <= value <= maximum:
                raise ValueError('无效的种子或赛季状态')
            argv += [flag, str(value)]
    if 'map_size' in data:
        import re

        if not isinstance(data['map_size'], str) or not re.fullmatch(
            r'(?:[8-9]|1[0-6])x(?:[8-9]|1[0-6])', data['map_size']
        ):
            raise ValueError('无效地图尺寸')
        argv += ['-m', data['map_size']]

    settings = snapshot()
    completed, result = threading.Event(), {}
    timeout = max(1, int(os.environ.get('AUTOCOMBAT_SIM_TIMEOUT', '300')))
    key = ('legacy-sim', secrets.token_hex(12))

    def execute():
        try:
            with tempfile.TemporaryDirectory(prefix='autocombat-sim-') as folder:
                root = Path(folder)
                from infrastructure.source_manifest import copy_backend_sources

                copy_backend_sources(source_root, root)
                weights = model_path(source_root)
                if weights.exists():
                    target = model_path(root)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(weights, target)
                runtime = root / '.ui-runtime'
                runtime.mkdir()
                (runtime / 'settings.json').write_text(json.dumps(settings), encoding='utf-8')
                env = dict(
                    os.environ,
                    PYTHONIOENCODING='utf-8',
                    AUTOCOMBAT_NO_FILE_LOG='1',
                    AUTOCOMBAT_RUNTIME_DIR=str(runtime),
                    PYTHONPATH=str(root),
                    AUTOCOMBAT_UI_INSTANCE='8889',
                )
                proc = _run_child(
                    [sys.executable, str(root / 'sim.py'), *argv],
                    root=root,
                    env=env,
                    timeout=timeout,
                )
                result.update(
                    output=proc.stdout,
                    message=proc.stderr.strip(),
                    status=200 if proc.returncode == 0 else 500,
                )
        except subprocess.TimeoutExpired:
            result.update(status=504, message='模拟执行超时', output='')
        except Exception as exc:
            result.update(status=500, message=str(exc), output='')
        finally:
            completed.set()

    queue.submit(key, execute)
    if not completed.wait(timeout * 2):
        queue.cancel(key)
        return dict(error=True, message='模拟排队超时', output=''), 504
    status = result.pop('status')
    return dict(ok=True, output=result['output']) if status == 200 else dict(
        error=True, **result
    ), status
