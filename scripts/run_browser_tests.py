"""Compatibility command for testing.run_browser_tests."""

import importlib as _importlib
import sys as _sys

if __name__ == '__main__':
    import runpy as _runpy

    _runpy.run_module('testing.run_browser_tests', run_name='__main__')
else:
    _sys.modules[__name__] = _importlib.import_module('testing.run_browser_tests')
