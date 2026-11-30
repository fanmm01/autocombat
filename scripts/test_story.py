"""Compatibility command for testing.test_story."""
import importlib as _importlib
import sys as _sys

if __name__ == "__main__":
    import runpy as _runpy
    _runpy.run_module("testing.test_story", run_name="__main__")
else:
    _sys.modules[__name__] = _importlib.import_module("testing.test_story")
