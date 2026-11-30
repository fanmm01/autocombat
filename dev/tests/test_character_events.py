"""Character events and per-role data preserve settlement and editor contracts."""

import ast
import importlib
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

from characters.events import RuleContext, RuleEvents, RuleSubscription
from catalog.character_source import (
    character_source_path,
    read_character_source,
    write_character_source,
)

ROOT = Path(__file__).resolve().parents[2] / 'backend'


class CharacterEventTests(unittest.TestCase):
    def test_order_modification_and_early_return(self):
        seen = []

        def modify(engine, context):
            seen.append('modify')
            context.values['damage'] -= 2

        def finish(engine, context):
            seen.append('finish')
            return context.finish(context.values['damage'])

        def unreachable(engine, context):
            self.fail('Handled actions must not be executed twice')

        events = RuleEvents(
            [
                RuleSubscription('damage', 'Y13', modify),
                RuleSubscription('damage', 'Y14', finish),
                RuleSubscription('damage', 'Y15', unreachable),
            ]
        )
        outcome = events.emit('damage', RuleContext(None, {'damage': 7}))
        self.assertEqual(seen, ['modify', 'finish'])
        self.assertTrue(outcome.stopped)
        self.assertEqual(outcome.result, 5)

    def test_unknown_event_is_a_no_op(self):
        context = RuleContext(None, {'value': 5})
        self.assertIs(RuleEvents().emit('missing', context), context)
        self.assertFalse(context.stopped)
        self.assertEqual(context.values, {'value': 5})

    def test_loop_control_stops_later_subscribers(self):
        def skip(engine, context):
            context.control = 'continue'

        def unreachable(engine, context):
            self.fail('A skipped iteration must not continue dispatching')

        events = RuleEvents(
            [
                RuleSubscription('tick', 'Y7', skip),
                RuleSubscription('tick', 'Y9', unreachable),
            ]
        )
        context = events.emit('tick', RuleContext(None))
        self.assertEqual(context.control, 'continue')

    def test_all_characters_have_data_and_registration(self):
        from characters.registry import CHARACTER_MODULES, SUBSCRIPTIONS

        owners = {entry.owner for entry in SUBSCRIPTIONS}
        self.assertTrue({'Y7', 'Y12', 'Y13'} <= owners)
        for name in CHARACTER_MODULES:
            module = importlib.import_module(name)
            self.assertIsInstance(module.register_rules(), tuple)
            tree = ast.parse(Path(module.__file__).read_text(encoding='utf-8'))
            definitions = [
                n
                for n in tree.body
                if isinstance(n, ast.Assign)
                and isinstance(n.value, ast.Dict)
                and any(isinstance(k, ast.Constant) and k.value == 'serial' for k in n.value.keys)
            ]
            self.assertEqual(len(definitions), 1, name)

    def test_registry_data_is_the_canonical_role_data(self):
        from catalog import characters_data
        from characters import y13

        self.assertIs(characters_data.GELIYA, y13.DATA)

    def test_summons_have_one_owner_and_registry_references(self):
        from catalog import characters_data
        from characters.registry import CHARACTER_MODULES

        owned = {}
        for name in CHARACTER_MODULES:
            module = importlib.import_module(name)
            for template, value in getattr(module, 'SUMMON_TEMPLATES', {}).items():
                self.assertNotIn(template, owned)
                owned[template] = module.ROLE_ID
                self.assertIs(characters_data.SUMMON_TEMPLATES[template], value)
        self.assertEqual(set(owned), set(characters_data.SUMMON_TEMPLATES))
        self.assertEqual(owned['三合一'], 'Y12')
        self.assertEqual(owned['血液长枪'], 'Y17')

    def test_summon_edit_restore_preserves_role_rules(self):
        from catalog.character_source import _replace_expressions

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            shutil.copy2(ROOT / 'catalog/characters_data.py', root / 'characters_data.py')
            shutil.copytree(ROOT / 'characters', root / 'characters')
            before = read_character_source(root)
            source = before.decode('utf-8')
            table = next(
                n.value
                for n in ast.parse(source).body
                if isinstance(n, ast.Assign)
                and isinstance(n.targets[0], ast.Name)
                and n.targets[0].id == 'SUMMON_TEMPLATES'
            )
            template = next(
                v for k, v in zip(table.keys, table.values) if ast.literal_eval(k) == '三合一'
            )
            original = ast.literal_eval(template)
            updated = dict(original, HP=original['HP'] + 1)
            role = root / 'characters/y12.py'
            rules_before = [
                ast.dump(n, include_attributes=False)
                for n in ast.parse(role.read_text(encoding='utf-8')).body
                if isinstance(n, ast.FunctionDef)
            ]
            write_character_source(root, _replace_expressions(source, [(template, repr(updated))]))
            role_tree = ast.parse(role.read_text(encoding='utf-8'))
            self.assertEqual(
                rules_before,
                [
                    ast.dump(n, include_attributes=False)
                    for n in role_tree.body
                    if isinstance(n, ast.FunctionDef)
                ],
            )
            table = next(
                n.value
                for n in role_tree.body
                if isinstance(n, ast.Assign)
                and isinstance(n.targets[0], ast.Name)
                and n.targets[0].id == 'SUMMON_TEMPLATES'
            )
            self.assertEqual(ast.literal_eval(table)['三合一'], updated)
            write_character_source(root, before)
            self.assertEqual(read_character_source(root), before)

    def test_cached_binding_keeps_live_namespace(self):
        namespace = {}
        exec('def handle(engine, context):\n    return context.finish(amount)\n', namespace)
        namespace['amount'] = 2
        events = RuleEvents([RuleSubscription('query', 'Y13', namespace['handle'])])
        self.assertEqual(events.emit('query', RuleContext(None), namespace).result, 2)
        namespace['amount'] = 7
        self.assertEqual(events.emit('query', RuleContext(None), namespace).result, 7)
        self.assertEqual(len(events._bound_handlers), 1)

    def test_real_editor_saves_and_restores_split_data_only(self):
        from tests.test_ui_management import ManagementTests

        fixture = ManagementTests('runTest')
        fixture.setUp()
        try:
            source = read_character_source(fixture.root)
            shutil.copytree(ROOT / 'characters', fixture.root / 'characters')
            write_character_source(fixture.root, source, force_split=True)
            role = fixture.root / 'characters/y2.py'
            role.write_text(
                role.read_text(encoding='utf-8') + '\n\ndef custom_rule():\n    return 8\n',
                encoding='utf-8',
            )
            data = fixture.client.get('/api/ui/data').get_json()
            original = data['characters'][0]['attrs']['体力']
            original_movement = data['summons']['血液长枪']['MOV']
            data['characters'][0]['attrs']['体力'] = original + 1
            data['summons']['血液长枪']['MOV'] = original_movement + 1
            response = fixture.client.post('/api/ui/data/save', json=data)
            self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
            self.assertIn('def custom_rule()', role.read_text(encoding='utf-8'))
            saved = fixture.client.get('/api/ui/data').get_json()
            self.assertEqual(saved['summons']['血液长枪']['MOV'], original_movement + 1)
            backup = response.get_json()['backup']
            restored = fixture.client.post('/api/ui/backups/' + backup + '/restore', json={})
            self.assertEqual(restored.status_code, 200, restored.get_data(as_text=True))
            self.assertIn('def custom_rule()', role.read_text(encoding='utf-8'))
            data = fixture.client.get('/api/ui/data').get_json()
            self.assertEqual(data['characters'][0]['attrs']['体力'], original)
            self.assertEqual(data['summons']['血液长枪']['MOV'], original_movement)
        finally:
            fixture.tearDown()

    def test_edit_split_data_preserves_rules_and_expanded_roundtrip(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            shutil.copy2(ROOT / 'catalog/characters_data.py', root / 'characters_data.py')
            shutil.copytree(ROOT / 'characters', root / 'characters')
            before = read_character_source(root)
            source = before.decode('utf-8')
            tree = ast.parse(source)
            definition = next(
                n
                for n in tree.body
                if isinstance(n, ast.Assign)
                and isinstance(n.targets[0], ast.Name)
                and n.targets[0].id == 'GELIYA'
            )
            rows = source.splitlines(keepends=True)
            value = ast.literal_eval(definition.value)
            value['attrs']['体力'] += 1
            rows[definition.lineno - 1 : definition.end_lineno] = ['GELIYA = ' + repr(value) + '\n']
            role = root / 'characters/y13.py'
            original_handlers = [
                ast.dump(n)
                for n in ast.parse(role.read_text(encoding='utf-8')).body
                if isinstance(n, ast.FunctionDef)
            ]
            write_character_source(root, ''.join(rows))
            self.assertEqual(
                original_handlers,
                [
                    ast.dump(n)
                    for n in ast.parse(role.read_text(encoding='utf-8')).body
                    if isinstance(n, ast.FunctionDef)
                ],
            )
            self.assertNotEqual(read_character_source(root), before)
            write_character_source(root, before)
            self.assertEqual(read_character_source(root), before)

    def test_failed_multifile_edit_rolls_back(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            shutil.copy2(ROOT / 'catalog/characters_data.py', root / 'characters_data.py')
            shutil.copytree(ROOT / 'characters', root / 'characters')
            before = read_character_source(root)
            import os

            replace = os.replace
            count = 0

            def fail_once(source, destination):
                nonlocal count
                count += 1
                if count == 2:
                    raise OSError('injected partial write failure')
                return replace(source, destination)

            with patch('catalog.character_source.os.replace', side_effect=fail_once):
                with self.assertRaises(OSError):
                    write_character_source(root, before)
            self.assertEqual(read_character_source(root), before)

    def test_custom_serial_with_underscore_gets_placeholder(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = "CUSTOM_UNIT = {'serial': 'CUSTOM_1', 'name': 'custom', 'attrs': {}}\n"
            (root / 'characters_data.py').write_text(source, encoding='utf-8')
            write_character_source(root, source, force_split=True)
            role = root / 'characters/custom_1.py'
            self.assertTrue(role.is_file())
            self.assertIn('def register_rules()', role.read_text(encoding='utf-8'))
            self.assertIn('def register_methods()', role.read_text(encoding='utf-8'))
            self.assertIn("'serial': 'CUSTOM_1'", read_character_source(root).decode('utf-8'))

    def test_catalog_save_keeps_legacy_entry_and_restores_data(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'catalog').mkdir()
            shutil.copy2(ROOT / 'characters_data.py', root / 'characters_data.py')
            shutil.copy2(ROOT / 'catalog/characters_data.py', root / 'catalog/characters_data.py')
            shutil.copytree(ROOT / 'characters', root / 'characters')
            wrapper = (root / 'characters_data.py').read_bytes()
            before = read_character_source(root)
            self.assertEqual(character_source_path(root), root / 'catalog/characters_data.py')
            source = before.decode('utf-8')
            setting = next(
                n
                for n in ast.parse(source).body
                if isinstance(n, ast.Assign)
                and isinstance(n.targets[0], ast.Name)
                and n.targets[0].id == 'GLOBAL_RANGE_OVERRIDE'
            )
            from catalog.character_source import _replace_expressions

            updated = _replace_expressions(
                source, [(setting.value, repr(1 - ast.literal_eval(setting.value)))]
            )
            write_character_source(root, updated)
            self.assertNotEqual(read_character_source(root), before)
            self.assertEqual((root / 'characters_data.py').read_bytes(), wrapper)
            write_character_source(root, before)
            self.assertEqual(read_character_source(root), before)
