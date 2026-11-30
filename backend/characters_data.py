"""Compatibility entry for catalog.characters_data."""
import importlib as _importlib
from pathlib import Path as _Path
import sys as _sys

if __name__ == 'characters_data':
    _sys.modules[__name__] = _importlib.import_module('catalog.characters_data')
else:
    # Isolated tournament/editor snapshots load this path under their own name.
    _source = _Path(__file__).resolve().parent / 'catalog' / 'characters_data.py'
    exec(compile(_source.read_bytes(), str(_source), 'exec'), globals())
