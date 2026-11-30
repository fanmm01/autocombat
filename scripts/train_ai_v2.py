"""Compatibility command for training.train_ai_v2."""

import importlib as _importlib
import sys as _sys

if __name__ == '__main__':
    import runpy as _runpy

    _runpy.run_module('training.train_ai_v2', run_name='__main__')
else:
    _sys.modules[__name__] = _importlib.import_module('training.train_ai_v2')
