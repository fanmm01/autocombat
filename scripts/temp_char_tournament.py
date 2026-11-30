"""Compatibility command for operations.temp_char_tournament."""
import importlib as _importlib
import sys as _sys

if __name__ == "__main__":
    import runpy as _runpy
    _runpy.run_module("operations.temp_char_tournament", run_name="__main__")
else:
    _sys.modules[__name__] = _importlib.import_module("operations.temp_char_tournament")
