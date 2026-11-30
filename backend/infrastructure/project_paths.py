"""Paths shared by the checkout, release bundle and isolated task snapshots."""

import os
from pathlib import Path

SOURCE_ROOT = Path(__file__).resolve().parents[1]
PROJECT_ROOT = SOURCE_ROOT.parent if SOURCE_ROOT.name == 'backend' else SOURCE_ROOT


def runtime_dir(source_root=None):
    source_root = Path(source_root).resolve() if source_root else SOURCE_ROOT
    if source_root == SOURCE_ROOT and SOURCE_ROOT.name == 'backend':
        override = os.environ.get('AUTOCOMBAT_RUNTIME_DIR')
        return Path(override).resolve() if override else PROJECT_ROOT / '.ui-runtime'
    return source_root / '.ui-runtime'


def model_path(source_root=None, name='ai_weights.json'):
    """Use categorized models while accepting existing flat snapshots/releases."""
    root = Path(source_root).resolve() if source_root else SOURCE_ROOT
    name = Path(name)
    if name.is_absolute():
        return name
    if len(name.parts) > 1:
        return root / name
    categorized = root / 'models' / name
    legacy = root / name
    return legacy if legacy.is_file() and not categorized.exists() else categorized


def runtime_file(name, category='logs', source_root=None):
    path = runtime_dir(source_root) / category / name
    path.parent.mkdir(parents=True, exist_ok=True)
    return path
