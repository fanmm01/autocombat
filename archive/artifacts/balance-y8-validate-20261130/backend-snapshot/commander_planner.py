"""Compatibility entry for ai.v2.commander_planner."""

import importlib as _importlib
import sys as _sys

if __name__ == '__main__':
    import runpy as _runpy

    _runpy.run_module('ai.v2.commander_planner', run_name='__main__')
else:
    _sys.modules[__name__] = _importlib.import_module('ai.v2.commander_planner')
