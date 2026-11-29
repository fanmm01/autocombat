"""Re-execute offline AI jobs against immutable source/weights/settings copies."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def run_in_snapshot(script, argv, output, *, reuse=False):
    if os.environ.get('AUTOCOMBAT_AI_SNAPSHOT') == '1':
        return None
    root = Path(__file__).resolve().parents[1]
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
    for source in (root / 'backend').glob('*.py'):
        if source.name != 'autocombat_backend.py':
            shutil.copy2(source, snapshot / 'backend' / source.name)
    for name in ('ai_weights.json', 'ai_weights_autochess.json'):
        source = root / 'backend' / name
        if source.exists():
            shutil.copy2(source, snapshot / 'backend' / name)
    for relative in ('scripts/train_ai_v2.py', 'scripts/analysis/evaluate_ai_v2.py'):
        destination = snapshot / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / relative, destination)
    runtime.mkdir(exist_ok=True)
    from combat_settings import snapshot as settings_snapshot

    settings = settings_snapshot()
    # Snapshot server settings; no account/credential databases are copied.
    (runtime / 'settings.json').write_text(
        json.dumps(settings, ensure_ascii=False), encoding='utf-8'
    )
