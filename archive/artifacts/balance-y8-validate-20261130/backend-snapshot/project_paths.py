"""Compatibility entry for infrastructure.project_paths."""
import importlib as _importlib
import sys as _sys

_sys.modules[__name__] = _importlib.import_module("infrastructure.project_paths")
