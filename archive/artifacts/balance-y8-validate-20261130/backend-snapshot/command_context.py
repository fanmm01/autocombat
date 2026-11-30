"""Compatibility entry for application.command_context."""

import importlib as _importlib
import sys as _sys

if __name__ == '__main__':
    import runpy as _runpy

    _runpy.run_module('application.command_context', run_name='__main__')
else:
    _sys.modules[__name__] = _importlib.import_module('application.command_context')
