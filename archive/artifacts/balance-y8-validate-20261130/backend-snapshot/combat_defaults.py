"""Compatibility entry for config.combat_defaults."""
import importlib as _importlib
import sys as _sys

if __name__ == "__main__":
    import runpy as _runpy
    _runpy.run_module("config.combat_defaults", run_name="__main__")
else:
    _sys.modules[__name__] = _importlib.import_module("config.combat_defaults")
