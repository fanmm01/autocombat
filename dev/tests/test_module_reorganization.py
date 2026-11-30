"""Structural migration guards: identity and unchanged extracted function bodies."""

import ast
import hashlib
import importlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


class ReorganizationTests(unittest.TestCase):
    def test_decorated_methods_keep_runtime_overrides(self):
        from characters.character_rule_context import bind_rule

        namespace = {}
        exec(
            """from functools import wraps
value = 1
def original():
    return value
def decorate(method):
    @wraps(method)
    def wrapper():
        return method()
    return wrapper
decorated = decorate(original)
""",
            namespace,
        )
        rebound = bind_rule(namespace['decorated'], dict(namespace, value=7))
        self.assertEqual(rebound(), 7)
        self.assertEqual(rebound.__wrapped__(), 7)

    def test_application_service_needs_no_flask_context(self):
        from api import battle_http_server as server

        payload, status = server._invoke_battle_service(
            'submit_action',
            'reorganization-missing-battle',
            {'player_id': 'actor', 'action': '.s0'},
        )
        self.assertEqual(status, 404)
        self.assertTrue(payload['error'])

    def test_original_function_bodies(self):
        expected = json.loads((ROOT / 'dev/tests/reorganization-functions.json').read_text())
        self.assertGreaterEqual(sum(map(len, expected.values())), 100)
        for filename, functions in expected.items():
            filename = filename.replace('character_rules_y', 'y')
            tree = ast.parse((ROOT / filename).read_text(encoding='utf-8'))
            actual = {
                n.name: hashlib.sha256(ast.dump(n).encode()).hexdigest()
                for n in tree.body
                if isinstance(n, ast.FunctionDef)
            }
            for name, digest in functions.items():
                with self.subTest(file=filename, function=name):
                    self.assertEqual(actual.get(name), digest)

    def test_legacy_module_identity(self):
        for old, new in [
            ('battle_engine', 'combat.battle_engine'),
            ('combat_settings', 'config.combat_settings'),
            ('ai_policy', 'ai.ai_policy'),
            ('ui_store', 'infrastructure.ui_store'),
            ('characters_data', 'catalog.characters_data'),
            ('characters_data_pvp', 'catalog.characters_data_pvp'),
            ('team_tables', 'config.team_tables'),
            ('ai_trainer_pvp', 'ai.adapters.ai_trainer_pvp'),
        ]:
            self.assertIs(importlib.import_module(old), importlib.import_module(new))

    def test_recursive_source_collection(self):
        from infrastructure.source_manifest import backend_sources

        sources = {
            p.relative_to(ROOT / 'backend').as_posix() for p in backend_sources(ROOT / 'backend')
        }
        self.assertIn('combat/battle_engine.py', sources)
        self.assertIn('characters/character_rules_y17.py', sources)
        self.assertIn('ai/v2/ai_combat.py', sources)
        self.assertIn('catalog/characters_data.py', sources)
        self.assertIn('catalog/characters_data_pvp.py', sources)
        self.assertIn('config/team_tables.py', sources)
        self.assertIn('ai/adapters/ai_trainer_pvp.py', sources)
        self.assertNotIn('autocombat_backend.py', sources)
        layout = json.loads((ROOT / 'backend/module_layout.json').read_text(encoding='utf-8'))
        entries = {p.name for p in (ROOT / 'backend').glob('*.py')} - {'autocombat_backend.py'}
        self.assertEqual(entries, set(layout))
        self.assertTrue(all('/' in target and target in sources for target in layout.values()))
