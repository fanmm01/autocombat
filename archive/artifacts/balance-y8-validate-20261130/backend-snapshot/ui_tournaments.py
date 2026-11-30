"""Compatibility entry for web.ui_tournaments."""
import importlib as _importlib
import sys as _sys

_sys.modules[__name__] = _importlib.import_module("web.ui_tournaments")
