"""Compatibility alias for editable team definitions."""
import importlib, sys
sys.modules[__name__] = importlib.import_module('config.team_tables')
