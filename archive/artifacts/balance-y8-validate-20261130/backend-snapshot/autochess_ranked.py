"""Compatibility entry for autochess.autochess_ranked."""
import importlib as _importlib
import sys as _sys

if __name__ == "__main__":
    import runpy as _runpy
    _runpy.run_module("autochess.autochess_ranked", run_name="__main__")
else:
    _sys.modules[__name__] = _importlib.import_module("autochess.autochess_ranked")
