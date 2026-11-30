"""Review regressions assert behavior using small, explicit fixtures."""

import copy
import json
import os
from pathlib import Path
import random
import tempfile
import threading
import unittest
from unittest.mock import patch

from accounts.autochess_auth import AutoChessAuthService, KIND_ACCOUNT, KIND_TOKEN, _hash_password
from autochess.autochess_match import AutoChessMatch
from story.story_workspace import Workspaces
from story.story_models import StoryError
from infrastructure.ui_store import Store
from infrastructure.ui_entity_cache import EntityRegistry


class ReviewFixTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.store = Store(self.root / 'state.db')

    def test_bootstrap_requires_configuration_and_keeps_retired_user(self):
        salt = '12' * 16
        legacy = dict(
            id='fanmm01',
            username='fanmm01',
            role='super_admin',
            permissions=['story_manage'],
            password_salt=salt,
            password_hash=_hash_password('old-custom-password', salt),
            stats={'wins': 7},
        )
        # Emulate a pre-migration database, bypassing current write normalization.
        with self.store.connect() as db:
            db.execute(
                'INSERT INTO records VALUES (?,?,?)',
                (KIND_ACCOUNT, legacy['id'], json.dumps(legacy)),
            )
        self.store.put(KIND_TOKEN, dict(id='old-session', account_id='fanmm01', expires_at=10**12))
        with patch.dict(
            os.environ,
            {'AUTOCOMBAT_PRIMARY_ADMIN_USERNAME': '', 'AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD': ''},
        ):
            with self.assertRaises(RuntimeError):
                AutoChessAuthService(self.store)
        with patch.dict(
            os.environ,
            {
                'AUTOCOMBAT_PRIMARY_ADMIN_USERNAME': 'new_operator',
                'AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD': 'explicit-password',
            },
        ):
            auth = AutoChessAuthService(self.store)
            account, _ = auth.login('fanmm01', 'old-custom-password')
            self.assertEqual(
                (account['role'], account['permissions'], account['stats']['wins']), ('user', [], 7)
            )
            self.assertIsNone(self.store.get(KIND_TOKEN, 'old-session'))
            self.assertTrue(auth.login('new_operator', 'explicit-password')[0]['is_super_admin'])
            # Restart works without initialization secrets and cannot restore old privilege.
            with patch.dict(
                os.environ,
                {'AUTOCOMBAT_PRIMARY_ADMIN_USERNAME': '', 'AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD': ''},
            ):
                self.assertEqual(AutoChessAuthService(self.store).primary_admin_id, 'new_operator')
        self.store.merge_records(
            [
                dict(
                    kind=KIND_ACCOUNT,
                    id='fanmm01',
                    body=legacy,
                    updated_at=10**12,
                    origin='peer',
                    deleted=False,
                )
            ]
        )
        self.assertEqual(self.store.get(KIND_ACCOUNT, 'fanmm01')['role'], 'user')

    def test_summary_triggers_cover_batch_merge_delete_and_stable_pages(self):
        def rec(identifier, owner='owner'):
            return dict(
                id=identifier,
                owner=owner,
                mode='ranked',
                ruleset='standard',
                phase='prep',
                updated_at=10,
                state={'large': 'x' * 20000},
            )

        self.store.put_many(
            [
                ('autochess_match', rec('a')),
                ('autochess_match', rec('b')),
                ('autochess_match', rec('other', 'someone')),
            ]
        )
        page, cursor = self.store.summaries('autochess_match', owner='owner', limit=1)
        self.assertEqual(page[0]['id'], 'b')
        self.assertNotIn('state', page[0])
        self.assertEqual(
            self.store.summaries('autochess_match', owner='owner', limit=1, cursor=cursor)[0][0][
                'id'
            ],
            'a',
        )
        self.store.merge_records(
            [
                dict(
                    kind='autochess_match',
                    id='a',
                    body=rec('a', 'changed'),
                    updated_at=10**12,
                    origin='peer',
                )
            ]
        )
        self.assertEqual(len(self.store.summaries('autochess_match', owner='owner')[0]), 1)
        self.store.delete('autochess_match', 'b')
        self.assertEqual(self.store.summaries('autochess_match', owner='owner')[0], [])
        self.store.put(
            'autochess_room',
            dict(
                id='ROOM',
                status='playing',
                updated_at=1,
                match_state={'large': 'secret'},
                members=[{'account_id': 'member'}],
            ),
        )
        self.assertEqual(len(self.store.summaries('autochess_room', member='member')[0]), 1)
        self.assertEqual(self.store.summaries('autochess_room', member='outsider')[0], [])

    def test_match_rng_survives_round_trip_and_external_randomness(self):
        match = AutoChessMatch(seed=123)
        for _ in range(3):
            match.commanders['P1']['gold'] = 100
            match.reroll_shop('P1')
        restored = AutoChessMatch.from_dict(json.loads(json.dumps(match.to_dict())))
        for candidate in (match, restored):
            candidate.commanders['P1']['gold'] = 100
            candidate.reroll_shop('P1')
        self.assertEqual(match.commanders['P1']['shop'], restored.commanders['P1']['shop'])
        left, right = (
            {'units': [{'serial': 'Y1', 'star': 1}]},
            {'units': [{'serial': 'Y2', 'star': 1}]},
        )
        random.seed(101)
        first = match._build_battle_engine(left, right, 'autochess_standard', 42)._get_initiative()
        random.seed(202)
        second = match._build_battle_engine(left, right, 'autochess_standard', 42)._get_initiative()
        self.assertEqual(first, second)
        damaged = match.to_dict()
        damaged['rng_state']['values'] = []
        with self.assertRaises(ValueError):
            AutoChessMatch.from_dict(damaged)

    def test_multiplayer_raw_advancement_is_rejected_without_mutation(self):
        match = AutoChessMatch(
            mode='pvp_room',
            seed=4,
            fill_bots=False,
            human_players=[dict(account_id='one', name='One'), dict(account_id='two', name='Two')],
        )
        before = match.to_dict()
        for action in ('start_combat', 'step_combat', 'resolve_combat', 'next_round'):
            self.assertFalse(match.handle_action('P2', action)[0])
            self.assertEqual(match.to_dict(), before)

    def test_workspace_revalidates_saved_roots_and_file_types(self):
        creative = self.root / 'creative'
        creative.mkdir()
        workspace_service = Workspaces(self.root / 'runtime', self.store, allowed_roots=[creative])
        workspace = workspace_service.open_workspace(creative)
        with self.assertRaises(StoryError):
            workspace_service.open_workspace(self.root)
        with self.assertRaises(StoryError):
            workspace_service.apply_file_transaction(
                workspace, [dict(path='server.py', content='print(1)', baseHash=None)]
            )
        with self.assertRaises(StoryError):
            workspace_service.resolve_path(workspace, '../state.db')
        self.store.put('story_workspace', dict(id='old', path=str(self.root)))
        with self.assertRaises(StoryError):
            workspace_service.lookup('old')
        transactions = creative / '.story-transactions' / 'unsafe'
        transactions.mkdir(parents=True)
        (transactions / '0').write_text('unsafe code', encoding='utf-8')
        (transactions / 'journal.json').write_text(
            json.dumps(dict(status='pending', files=[dict(path='server.py', existed=True)])),
            encoding='utf-8',
        )
        with self.assertRaises(StoryError):
            workspace_service.recover_transactions(workspace)
        self.assertFalse((creative / 'server.py').exists())

    def test_story_programs_need_explicit_host_approval(self):
        from story.story_rules import execute_rule
        import sys

        rule = dict(
            syntax='json-v1',
            returns=['w'],
            executor=dict(kind='exec', argv=[sys.executable, '-c', 'print(1)']),
        )
        with (
            patch.dict(os.environ, {'AUTOCOMBAT_STORY_EXEC_ALLOWLIST': '[]'}),
            patch('story.story_rules.subprocess.Popen') as process,
        ):
            with self.assertRaises(StoryError):
                execute_rule(rule, {}, 'unapproved-program')
            process.assert_not_called()

    def test_cookie_cleanup_revokes_only_sessions_in_the_known_jar(self):
        from cleanup_runtime_credentials import cleanup

        store = Store(self.root / 'browser.sqlite3')
        store.put('autochess_auth_token', dict(id='exposed-session', account_id='player'))
        store.put('autochess_auth_token', dict(id='unrelated-session', account_id='other'))
        jar = self.root / 'upgrade-cookies.txt'
        jar.write_text(
            '127.0.0.1\tFALSE\t/\tFALSE\t0\tautochess_auth\texposed-session\n', encoding='utf-8'
        )
        self.assertEqual(cleanup(self.root, dry_run=True)['revoked'], 1)
        self.assertTrue(jar.exists())
        self.assertEqual(cleanup(self.root)['revoked'], 1)
        self.assertFalse(jar.exists())
        self.assertIsNone(store.get('autochess_auth_token', 'exposed-session'))
        self.assertIsNotNone(store.get('autochess_auth_token', 'unrelated-session'))
        self.assertTrue(list(self.root.glob('credential-cleanup-*.sqlite3')))

    def test_plugin_auth_and_process_output_are_isolated(self):
        from flask import Flask
        from api.legacy_api import register_plugin_auth, run_simulation
        from simulation.ui_simulation_queue import SimulationQueue
        import subprocess
        import sys
        from concurrent.futures import ThreadPoolExecutor

        app = Flask('plugin-auth-contract')
        register_plugin_auth(app)
        app.add_url_rule('/api/sim', view_func=lambda: {'ok': True}, methods=['POST'])
        client = app.test_client()
        with patch.dict(os.environ, {'AUTOCOMBAT_PLUGIN_API_TOKEN': ''}):
            self.assertEqual(client.post('/api/sim').status_code, 503)
        with patch.dict(os.environ, {'AUTOCOMBAT_PLUGIN_API_TOKEN': 'configured-token'}):
            self.assertEqual(client.post('/api/sim').status_code, 401)
            self.assertEqual(
                client.post(
                    '/api/sim', headers={'Authorization': 'Bearer configured-token'}
                ).status_code,
                200,
            )
        original = sys.stdout

        def child(argv, **kwargs):
            marker = argv[argv.index('-s') + 1]
            self.assertIs(sys.stdout, original)
            return subprocess.CompletedProcess(argv, 0, 'PRIVATE_RESULT_' + marker, '')

        queue = SimulationQueue()

        def request(seed):
            return run_simulation(
                dict(team_a=['Y1'], team_b=['Y2'], n=1, seed=seed),
                queue,
                Path(__file__).resolve().parents[2] / 'backend',
            )

        with (
            patch('api.legacy_api._run_child', side_effect=child),
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            responses = list(pool.map(request, [111, 222]))
        self.assertEqual(
            [result[0]['output'] for result in responses],
            ['PRIVATE_RESULT_111', 'PRIVATE_RESULT_222'],
        )
        self.assertIs(sys.stdout, original)

    def test_independent_entity_can_enter_while_another_is_locked(self):
        class UI:
            matches, rooms, room_matches, versions, room_versions = {}, {}, {}, {}, {}
            _room_steppers = set()

        registry = EntityRegistry(UI())
        entered = threading.Event()

        def independent():
            with registry.locked('match', 'B'):
                entered.set()

        with registry.locked('match', 'A'):
            thread = threading.Thread(target=independent)
            thread.start()
            self.assertTrue(entered.wait(1))
        thread.join(1)
        self.assertEqual(registry.entries, {})

    def test_cache_evicts_idle_entities_but_preserves_subscribers_and_combat(self):
        from types import SimpleNamespace
        from werkzeug.exceptions import Conflict

        ui = SimpleNamespace(
            matches={},
            rooms={},
            room_matches={},
            versions={},
            room_versions={},
            _room_steppers=set(),
        )
        registry = EntityRegistry(ui)
        registry.limit = 1
        registry.idle_ttl = 0
        with registry.locked('match', 'A'):
            ui.matches['A'] = SimpleNamespace(phase='prep')
            ui.versions['A'] = 17
            with self.assertRaises(Conflict):
                registry.admit()
        registry.collect()
        self.assertEqual((ui.matches, ui.versions, registry.entries), ({}, {}, {}))
        with registry.locked('match', 'B'):
            ui.matches['B'] = SimpleNamespace(phase='combat')
        registry.collect()
        self.assertIn('B', ui.matches)
        with self.assertRaises(Conflict):
            registry.admit()

    def test_simulation_timeout_terminates_owned_process(self):
        from api.legacy_api import _run_child
        import subprocess
        import sys

        command = [sys.executable, '-c', 'import threading; threading.Event().wait()']
        native_spawn, owned = subprocess.Popen, []

        def spawn(*args, **kwargs):
            process = native_spawn(*args, **kwargs)
            if args[0][0] == sys.executable:
                owned.append(process)
                self.addCleanup(lambda: process.poll() is None and process.kill())
            return process

        with patch('api.legacy_api.subprocess.Popen', side_effect=spawn):
            with self.assertRaises(subprocess.TimeoutExpired):
                _run_child(command, self.root, dict(os.environ), timeout=0.1)
        self.assertEqual(len(owned), 1)
        self.assertIsNotNone(owned[0].poll())


if __name__ == '__main__':
    unittest.main()
