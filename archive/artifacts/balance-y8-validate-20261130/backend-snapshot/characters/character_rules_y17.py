"""Compatibility alias; implementation and data live together."""
import importlib, sys
sys.modules[__name__] = importlib.import_module("characters.y17")
