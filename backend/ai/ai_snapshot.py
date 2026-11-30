"""Re-execute offline AI jobs against immutable source/weights/settings copies."""

from infrastructure.project_paths import model_path

from infrastructure.project_paths import SOURCE_ROOT, PROJECT_ROOT

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def run_in_snapshot(script, argv, output, *, reuse=False):
    if os.environ.get('AUTOCOMBAT_AI_SNAPSHOT') == '1':
        return None
    root = PROJECT_ROOT
    output = Path(output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    snapshot = output / 'source'
    runtime = output / 'runtime'
    target = snapshot / Path(script).resolve().relative_to(root)
    if reuse:
        if not target.is_file() or not (runtime / 'settings.json').is_file():
            raise ValueError('续跑目录缺少冻结源码或运行设置')
    elif snapshot.exists():
        raise ValueError('输出目录已有源码快照，请使用新的输出目录')
    else:
        _create_snapshot(root, snapshot, runtime)

    args = list(argv)
    if '--output' in args:
        args[args.index('--output') + 1] = str(output)
    else:
        args = [a for a in args if not a.startswith('--output=')] + ['--output', str(output)]
    for key in ('--resume', '--model-path', '--baseline-model-path'):
        if key in args:
            idx = args.index(key) + 1
            if args[idx]:
                args[idx] = str(Path(args[idx]).resolve())
        for idx, value in enumerate(args):
            if value.startswith(key + '=') and value.partition('=')[2]:
                args[idx] = key + '=' + str(Path(value.partition('=')[2]).resolve())
    env = dict(
        os.environ,
        AUTOCOMBAT_AI_SNAPSHOT='1',
        AUTOCOMBAT_NO_FILE_LOG='1',
        AUTOCOMBAT_RUNTIME_DIR=str(runtime),
        PYTHONIOENCODING='utf-8',
    )
    return subprocess.call([sys.executable, str(target), *args], env=env, cwd=output)


def _create_snapshot(root, snapshot, runtime):
    (snapshot / 'backend').mkdir(parents=True)
    from infrastructure.source_manifest import backend_sources

    for source in backend_sources(root / 'backend'):
        if source.name != 'autocombat_backend.py':
            destination = snapshot / 'backend' / source.relative_to(root / 'backend')
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination)
    for name in ('ai_weights.json', 'ai_weights_autochess.json'):
        source = model_path(root / 'backend', name)
        if source.exists():
            destination = model_path(snapshot / 'backend', name)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination)
    for source in (root / 'scripts').rglob('*.py'):
        if '__pycache__' in source.parts:
            continue
        destination = snapshot / source.relative_to(root)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)
    runtime.mkdir(exist_ok=True)
    from config.combat_settings import snapshot as settings_snapshot

    settings = settings_snapshot()
    # Snapshot server settings; no account/credential databases are copied.
    (runtime / 'settings.json').write_text(
        json.dumps(settings, ensure_ascii=False), encoding='utf-8'
    )
