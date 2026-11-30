"""Compatibility command for operations.cleanup_runtime_credentials."""

import importlib as _importlib
import sys as _sys

if __name__ == '__main__':
    import runpy as _runpy

    _runpy.run_module('operations.cleanup_runtime_credentials', run_name='__main__')
else:
    _sys.modules[__name__] = _importlib.import_module('operations.cleanup_runtime_credentials')
