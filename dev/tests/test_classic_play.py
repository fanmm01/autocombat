import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from accounts.classic_progression import STARTER_CORE
from infrastructure.ui_store import Store
from tests.test_battle_execution import http_module


class ClassicPlayTests(unittest.TestCase):
    def setUp(self):
        self.srv = http_module()
        self.app = self.srv.app
        self.ext = self.app.extensions['combat_ui']
        self.service = self.ext['classic']
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.runtime = Path(directory)
        self.store = Store(Path(directory) / 'test.sqlite3')
        for target in (self.service, self.service.progression, self.ext['auth'], self.ext['tournaments']):
            self.enterContext(patch.object(target, 'store', self.store))
        self.enterContext(patch('web.ui_server.threading.Thread.start'))
        self.enterContext(patch.object(self.srv, '_debug_log'))
        self.client = self.app.test_client()
        self.post('/session', {'name': 'classic'})
        self.post('/autochess/auth/register', {'username': 'classic_test', 'password': 'example-1234'})
        self.profile = self.get('/classic/profile')

    def tearDown(self):
        with self.ext['lock']:
            rooms = self.ext['rooms']
            for key, room in list(rooms.items()):
                if room.get('classic'):
                    self.srv._battles.pop(room['battle_id'], None)
                    self.srv._pending_reactions.pop(room['battle_id'], None)
                    rooms.pop(key)

    def get(self, path, status=200):
        response = self.client.get('/api/ui' + path)
        self.assertEqual(response.status_code, status, response.get_json())
        return response.get_json()

    def post(self, path, data, status=200):
        response = self.client.post('/api/ui' + path, json=data)
        self.assertEqual(response.status_code, status, response.get_json())
        return response.get_json()

    def free(self, sandbox=False, size=1):
        team = self.profile['starters'][:size]
        return self.post('/classic/matches', dict(team_size=size, team_a=team, team_b=team,
                                                 sandbox=sandbox, request_id='test', seed=4))

    def unit(self, room, side):
        return next(u['uid'] for u in room['snapshot']['units'] if u['team'] == side)

    def test_wallet_migration_and_purchase_are_idempotent(self):
        self.assertEqual(len(self.profile['starters']), 6)
        self.assertGreaterEqual(len(set(self.profile['starters']) & STARTER_CORE), 2)
        rec = self.store.get('autochess_account', 'classic_test')
        rec.pop('wallet')
        rec['ranked']['coins'] = 950
        rec['ranked_half_hs']['coins'] = 950
        self.store.put('autochess_account', rec)
        self.assertEqual(self.get('/classic/profile')['coins'], 950)
        for _ in range(2):
            result = self.post('/classic/unlock', {'serial': 'Y16'})
            self.assertEqual(result['coins'], 500)
            self.assertIn('Y16', result['unlocked'])
        acc, settlement = self.ext['auth'].record_ranked_result('classic_test', 1, 'ranked-game', ruleset='half_hs')
        self.assertEqual(acc['wallet']['coins'], 500 + settlement['coins_earned'])
        self.assertEqual(acc['ranked']['coins'], acc['ranked_half_hs']['coins'])

    def test_save_lists_include_update_times_and_keep_account_boundaries(self):
        room = self.free()
        first = self.store.get('classic_match', room['classic']['id'])
        second = dict(first, id='second')
        foreign = dict(first, id='foreign', account_id='other-account')
        for doc, timestamp in ((first, 100), (second, 200), (foreign, 900)):
            self.store.put('classic_match', doc, updated_at=timestamp)
        matches = self.get('/classic/matches')['matches']
        self.assertEqual([(m['id'], m['updated_at']) for m in matches], [('second', 200), (first['id'], 100)])
        self.assertNotIn('updated_at', self.store.get('classic_match', 'second'))

        tournament = self.post('/tournaments', dict(experience='classic_play', team_size=1,
            registered_team=self.profile['starters'][:1], seed=4))
        stored = self.store.get('tournament', tournament['id'])
        self.store.put('tournament', stored, updated_at=300)
        other = dict(stored, id='foreign-tournament', classic=dict(stored['classic'], account_id='other-account'))
        self.store.put('tournament', other, updated_at=1000)
        tournaments = self.get('/tournaments')['tournaments']
        self.assertEqual([(t['id'], t['updated_at']) for t in tournaments], [(tournament['id'], 300)])
        self.assertNotIn('owner', tournaments[0])

    def test_preflight_auto_reaction_and_opponent_switch(self):
        room = self.free(size=4)
        self.assertEqual(room['speed'], 2)
        path = '/rooms/' + room['code']
        self.assertFalse(room['running'])
        self.assertEqual(len(room['snapshot']['units']), 8)
        self.post(path + '/control', dict(op='play'), 409)
        self.post(path + '/control', dict(op='start', side='X', units=[self.unit(room, 'X')]), 409)
        room = self.post(path + '/control', dict(op='start', side='Y', units=[self.unit(room, 'Y')]))
        uid = self.unit(room, 'Y')
        self.assertEqual(next(u for u in room['snapshot']['units'] if u['uid'] == uid)['auto_reaction']['choice'], 'auto')
        room = self.post(path + '/control', dict(op='reaction', uid=uid, choice='dodge'))
        self.assertEqual(next(u for u in room['snapshot']['units'] if u['uid'] == uid)['auto_reaction']['choice'], 'dodge')
        room = self.post(path + '/control', dict(op='selection', side='spectator', units=[]))
        self.assertFalse(room['classic']['switched'])
        room = self.post(path + '/control', dict(op='selection', side='X', units=[self.unit(room, 'X')]))
        self.assertTrue(room['classic']['switched'])
        self.assertFalse(room['classic']['requires_decision'])

    def test_tournament_creation_keeps_existing_simulation_rules(self):
        tournament = self.ext['tournaments']
        with patch.object(tournament.management, 'runtime', self.runtime):
            t = self.post('/tournaments', dict(experience='classic_play', team_size=4,
                registered_team=self.profile['starters'][:4], seed=42))
            stored = self.store.get('tournament', t['id'])
            stored['settings']['MAX_ROUNDS_PRELIM'] = 1
            try:
                result = tournament.simulate(t['id'], stored, t['schedule'][0])
            finally:
                worker = tournament.workers.pop(t['id'], None)
                if worker:
                    proc, log = worker
                    proc.stdin.close()
                    proc.wait(timeout=10)
                    proc.stdout.close()
                    log.close()
            self.assertIn(result['winner'], ('Y', 'X'))
        self.assertEqual(t['format'], '4v4')
        self.assertEqual(len(t['teams']), 16)
        self.assertEqual(len({tuple(sorted(team)) for team in t['teams']}), 16)
        self.assertEqual(len(t['schedule']), 120)
        self.assertNotIn('_classic_play', t['settings'])
        self.assertEqual(self.get('/tournaments/' + t['id'])['classic']['registered_team'], 0)

    def test_classic_uses_main_budget_without_changing_batch_rules(self):
        from tests.test_battle_execution import setup
        from ai.ai_policy import BattleAction, execute_battle_action
        for classic, slot in ((False, '附加'), (True, '主动')):
            engine = setup()
            engine._classic_play = classic
            action = BattleAction.from_command(engine, 'actor', '.a eat actor')
            engine._eat_cake = lambda *_args, **_kwargs: ('used', True)
            before = dict(engine._get_my_actions('actor'))
            result = execute_battle_action(engine, 'actor', action, charge=True)
            self.assertTrue(result.committed)
            before[slot] -= 1
            self.assertEqual(dict(engine._get_my_actions('actor')), before)

    def test_legal_options_and_one_manual_coin_settlement(self):
        room = self.free()
        path = '/rooms/' + room['code']
        side = room['snapshot']['units'][0]['team']
        room = self.post(path + '/control', dict(op='start', side=side, units=[self.unit(room, side)], confirm_sandbox=True))
        live = self.ext['rooms'][room['code']]
        engine = self.srv._battles[live['battle_id']]
        before = engine._rng.getstate()
        opts = self.get('/classic' + path + '/choices')
        self.assertEqual(opts['revision'], room['revision'])
        self.assertEqual(engine._rng.getstate(), before)
        if not opts['choices']:
            # Choose a legal move if this opening puts the units out of range.
            move = self.post(path + '/options', dict(command='move', revision=room['revision']))['cells'][0]
            command = {'command': '.a m ' + move}
        else:
            choice = opts['choices'][0]
            command = dict(command=choice['command'], target=choice['recommended'])
        payload = dict(command, revision=room['revision'], request_id='first-action')
        self.post(path + '/preview', payload)
        room = self.post(path + '/action', payload)
        self.assertTrue(room['classic']['participated'])
        self.post(path + '/action', payload)
        self.end_room(room, side)
        self.end_room(room, side)
        self.assertEqual(self.get('/classic/profile')['coins'], 50)

    def end_room(self, room, winner):
        live = self.ext['rooms'][room['code']]
        engine = self.srv._battles[live['battle_id']]
        state = engine._get_state()
        state['phase'] = 'ended'
        engine._set_state(state)
        engine._battle_result = dict(winner=winner, rounds=2)
        with self.app.app_context():
            self.service.room_event(live, engine)
            self.ext['tournaments'].room_event(live, engine)

    def test_switched_tournament_result_can_be_discarded_and_replayed(self):
        from simulation.tournament_playoffs import DEFAULT_CONFIG
        from web.ui_tournaments import bracket
        management = self.ext['tournaments'].management
        with patch.object(management, 'runtime', self.runtime):
            t = self.post('/tournaments', dict(experience='classic_play', team_size=1,
                registered_team=self.profile['starters'][:1], seed=5,
                playoff=dict(DEFAULT_CONFIG, format='single16', draw='ranked')))
            doc = self.store.get('tournament', t['id'])
            doc['standings'][0]['points'] = 10
            doc['phase'] = 'playoffs'
            doc['series'] = bracket(doc)
            self.store.put('tournament', doc)
            own = next(s for s in doc['series'] if 0 in (s['a'], s['b']))
            path = '/classic/tournaments/' + t['id'] + '/next'
            participation = '/tournaments/' + t['id'] + '/participation'
            original_match = None
            for decision in ('discard_result', 'accept_result'):
                room = self.post(path, dict(series=own['id']))['room']
                self.assertFalse(room['running'])
                side = room['classic']['registered_side']
                other = 'Y' if side == 'X' else 'X'
                control = '/rooms/' + room['code'] + '/control'
                self.post(control, dict(op='start', side=side, units=[self.unit(room, side)]))
                room = self.post(control, dict(op='selection', side=other, units=[self.unit(room, other)]))
                self.assertTrue(room['classic']['switched'])
                self.end_room(room, other)
                t = self.get('/tournaments/' + t['id'])
                self.assertEqual(t['classic']['pending_result']['series'], own['id'])
                self.assertFalse(next(s for s in t['series'] if s['id'] == own['id'])['games'])
                if original_match is None:
                    original_match = t['classic']['pending_result']['match']
                    # A process restart loses the room, not the unresolved result.
                    live = self.ext['rooms'].pop(room['code'])
                    self.srv._battles.pop(live['battle_id'])
                    t = self.get('/tournaments/' + t['id'])
                self.assertEqual(t['classic']['pending_result']['match'], original_match)
                t = self.post(participation, dict(op=decision, revision=t['revision']))
                self.assertIsNone(t['classic']['pending_result'])
            self.assertTrue(t['classic']['sandbox'])
            self.assertEqual(len(next(s for s in t['series'] if s['id'] == own['id'])['games']), 1)
            self.assertEqual(self.get('/classic/profile')['coins'], 0)

    def test_tournament_prize_can_only_be_claimed_once(self):
        from web.ui_tournaments import bracket
        with patch.object(self.ext['tournaments'].management, 'snapshot_task'):
            t = self.post('/tournaments', dict(experience='classic_play', team_size=1,
                registered_team=self.profile['starters'][:1], seed=5))
        doc = self.store.get('tournament', t['id'])
        doc['series'] = bracket(doc)
        doc['phase'] = 'done'
        for series in doc['series']:
            series.update(winner=0 if series['id'] == 'FINAL' else 1, loser=2)
        self.store.put('tournament', doc)
        path = '/tournaments/' + t['id'] + '/participation'
        for _ in range(2):
            reward = self.post(path, dict(op='claim', revision=t['revision']))
            self.assertEqual(reward['classic']['prize'], 600)
            self.assertTrue(reward['classic']['claimed'])
        self.assertEqual(self.get('/classic/profile')['coins'], 600)
