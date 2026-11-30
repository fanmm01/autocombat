"""Enumerate executable sources without runtime files or generated artifacts."""

from pathlib import Path
import shutil


def backend_sources(root):
    root = Path(root)
    packages = (
        'api',
        'application',
        'combat',
        'catalog',
        'ai',
        'autochess',
        'story',
        'web',
        'accounts',
        'infrastructure',
        'config',
        'simulation',
        'characters',
    )
    paths = list(root.glob('*.py'))
    for package in packages:
        paths.extend((root / package).rglob('*.py'))
    return sorted(
        p for p in paths if p.name != 'autocombat_backend.py' and '__pycache__' not in p.parts
    )


def copy_backend_sources(root, destination):
    root, destination = Path(root), Path(destination)
    for source in backend_sources(root):
        target = destination / source.relative_to(root)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
