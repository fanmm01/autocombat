"""Compatibility command for operations.import_autochess_lore."""
import importlib as _importlib
import sys as _sys

if __name__ == "__main__":
    import runpy as _runpy
    _runpy.run_module("operations.import_autochess_lore", run_name="__main__")
else:
    _sys.modules[__name__] = _importlib.import_module("operations.import_autochess_lore")
