"""Compatibility command for assets.generate_story_demo_assets."""
import importlib as _importlib
import sys as _sys

if __name__ == "__main__":
    import runpy as _runpy
    _runpy.run_module("assets.generate_story_demo_assets", run_name="__main__")
else:
    _sys.modules[__name__] = _importlib.import_module("assets.generate_story_demo_assets")
