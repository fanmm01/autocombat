"""Compatibility entry for config.combat_settings."""
import importlib as _importlib
import sys as _sys

if __name__ == "__main__":
    import runpy as _runpy
    _runpy.run_module("config.combat_settings", run_name="__main__")
else:
    _sys.modules[__name__] = _importlib.import_module("config.combat_settings")
