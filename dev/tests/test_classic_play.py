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

    def test_tournament_rebuilds_missing_snapshot_and_shares_q_table(self):
        import shutil
        from simulation.tournament_playoffs import DEFAULT_CONFIG
        from web.ui_tournaments import bracket
        management = self.ext['tournaments'].management
        with patch.object(management, 'runtime', self.runtime):
            t = self.post('/tournaments', dict(experience='classic_play', team_size=1,
                registered_team=self.profile['starters'][:1], seed=7,
                playoff=dict(DEFAULT_CONFIG, format='single16', draw='ranked')))
            doc = self.store.get('tournament', t['id'])
            doc['standings'][0]['points'] = 10
            doc['phase'] = 'playoffs'
            doc['series'] = bracket(doc)
            self.store.put('tournament', doc)
            own = next(s for s in doc['series'] if 0 in (s['a'], s['b']))
            path = '/classic/tournaments/' + t['id'] + '/next'

            first = self.post(path, dict(series=own['id']))['room']
            live1 = self.ext['rooms'][first['code']]
            eng1 = self.srv._battles[live1['battle_id']]
            q1 = eng1._ui_q_table

            # Simulate container restart / replica switch: lose in-memory room and local job snapshot.
            self.ext['rooms'].pop(first['code'], None)
            self.srv._battles.pop(live1['battle_id'], None)
            self.srv._pending_reactions.pop(live1['battle_id'], None)
            shutil.rmtree(self.runtime / 'jobs' / t['id'])
            self.assertFalse((self.runtime / 'jobs' / t['id']).exists())

            second = self.post(path, dict(series=own['id']))['room']
            self.assertTrue((self.runtime / 'jobs' / t['id'] / 'characters_data.py').is_file())
            live2 = self.ext['rooms'][second['code']]
            eng2 = self.srv._battles[live2['battle_id']]
            self.assertIs(eng2._ui_q_table, q1)

    def test_simulation_queue_respects_container_cgroup_limits(self):
        import os
        from simulation.ui_simulation_queue import SimulationQueue
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop('AUTOCOMBAT_WEB_WORKERS', None)
            with tempfile.TemporaryDirectory() as cg2:
                cg = Path(cg2)
                (cg / 'cpu.max').write_text('200000 100000\n', encoding='utf-8')
                (cg / 'memory.max').write_text(str(1024 * 1024 * 1024), encoding='utf-8')
                with patch('simulation.ui_simulation_queue.os.cpu_count', return_value=32):
                    if hasattr(os, 'process_cpu_count'):
                        with patch('simulation.ui_simulation_queue.os.process_cpu_count', return_value=32):
                            self.assertEqual(SimulationQueue(cgroup_root=cg).workers, 1)
                    else:
                        self.assertEqual(SimulationQueue(cgroup_root=cg).workers, 1)

                (cg / 'cpu.max').write_text('400000 100000\n', encoding='utf-8')
                (cg / 'memory.max').write_text(str(4 * 1024 * 1024 * 1024), encoding='utf-8')
                with patch('simulation.ui_simulation_queue.os.cpu_count', return_value=32):
                    if hasattr(os, 'process_cpu_count'):
                        with patch('simulation.ui_simulation_queue.os.process_cpu_count', return_value=32):
                            self.assertEqual(SimulationQueue(cgroup_root=cg).workers, 3)
                    else:
                        self.assertEqual(SimulationQueue(cgroup_root=cg).workers, 3)

            with tempfile.TemporaryDirectory() as cg1:
                cg = Path(cg1)
                (cg / 'cpu').mkdir()
                (cg / 'memory').mkdir()
                (cg / 'cpu' / 'cpu.cfs_quota_us').write_text('100000\n', encoding='utf-8')
                (cg / 'cpu' / 'cpu.cfs_period_us').write_text('100000\n', encoding='utf-8')
                (cg / 'memory' / 'memory.limit_in_bytes').write_text(str(512 * 1024 * 1024), encoding='utf-8')
                with patch('simulation.ui_simulation_queue.os.cpu_count', return_value=16):
                    if hasattr(os, 'process_cpu_count'):
                        with patch('simulation.ui_simulation_queue.os.process_cpu_count', return_value=16):
                            self.assertEqual(SimulationQueue(cgroup_root=cg).workers, 1)
                    else:
                        self.assertEqual(SimulationQueue(cgroup_root=cg).workers, 1)

    def _start_sandbox_match(self, serial_a, serial_b='Y1', request_id='streamline', seed=4):
        room = self.post('/classic/matches', dict(
            team_size=1, team_a=[serial_a], team_b=[serial_b],
            sandbox=True, request_id=request_id, seed=seed,
        ))
        path = '/rooms/' + room['code']
        uid_y = self.unit(room, 'Y')
        room = self.post(path + '/control', dict(op='start', side='Y', units=[uid_y]))
        live = self.ext['rooms'][room['code']]
        eng = self.srv._battles[live['battle_id']]
        # Make Y the active turn deterministically for inspection/action assertions.
        il = eng._get_initiative()
        idx_y = next(i for i, e in enumerate(il) if eng._resolve_uid(e['userId']) == uid_y)
        st = eng._get_state()
        st['activeIndex'] = idx_y
        eng._set_state(st)
        live.pop('_classic_choices', None)
        return room, path, live, eng, uid_y

    @staticmethod
    def _active_spells(skills):
        return [s for s in skills if s['index'] != 0 and ('2' in str(s.get('timing', '')) or '3' in str(s.get('timing', '')))]

    def test_classic_human_skill_counts_all_characters_and_isolation(self):
        from catalog import characters_data_pvp
        from config.classic_play import classic_turn_skills

        snapshot_fn = self.service.c['snapshot']
        for idx, c in enumerate(characters_data_pvp.ALL_CHARACTERS):
            serial = c['serial']
            _, _, live, eng, uid_y = self._start_sandbox_match(serial, 'Y1', request_id=f'all-{serial}-{idx}')
            ch = eng.get_char(uid_y)
            phases = sorted({s.get('phase', 0) for s in c.get('spells', []) if s.get('phase', 0) not in (0, 99)}) or [ch.phase]
            weapons = sorted({s.get('weapon_required') for s in c.get('spells', []) if s.get('weapon_required')}) or [None]
            for phase in phases:
                for wpn in weapons:
                    ch.phase = phase
                    if wpn:
                        ch.set_str('_weapon_name', wpn)
                    eng.load_spells(uid_y)
                    snap = snapshot_fn(live)
                    active = self._active_spells(snap['turn']['skills'])
                    if serial == 'Y8':
                        self.assertEqual(len(active), 6, f'Y8 must keep all 6 active skills, got {len(active)}')
                    else:
                        self.assertLessEqual(
                            len(active), 4,
                            f'{serial} phase={phase} wpn={wpn} expected <=4 active (<=5 incl basic), got {[s["name"] for s in active]}',
                        )

        # Isolation check: AI-controlled and non-classic units keep full original skills.
        for serial, expected_full in (('Y14', 10), ('Y16', 8), ('Y17', 9)):
            _, _, live, eng, uid_y = self._start_sandbox_match(serial, 'Y1', request_id=f'iso-{serial}')
            # Switch room controls to AI (spectator) -> full skills restored.
            live['controls'] = {k: 'ai' for k in live['controls']}
            self.service.c['sync_controls'](live, eng)
            snap_ai = snapshot_fn(live)
            self.assertEqual(len(self._active_spells(snap_ai['turn']['skills'])), expected_full)
            # Re-enable human control but disable _classic_play -> full skills restored.
            live['controls'][eng._summon_group_key(uid_y)] = live['host']
            self.service.c['sync_controls'](live, eng)
            eng._classic_play = False
            snap_non_classic = snapshot_fn(live)
            self.assertEqual(len(self._active_spells(snap_non_classic['turn']['skills'])), expected_full)
            self.assertEqual(classic_turn_skills(eng, uid_y, snap_non_classic['turn']['skills']), snap_non_classic['turn']['skills'])

    def test_classic_human_y14_merged_skills_and_passives(self):
        from config.classic_play import on_after_move, on_turn_start
        room, path, live, eng, uid_y = self._start_sandbox_match('Y14', 'Y1', request_id='y14-full')
        uid_x = self.unit(room, 'X')
        ch = eng.get_char(uid_y)

        # Place units far apart first (>2) -> Phase 2 auto stance should be swift.
        il = eng._get_initiative()
        for e in il:
            base = eng._resolve_uid(e['userId'])
            e['coord'] = 'B2' if base == uid_y else 'J10'
            e['_anchor_coord'] = e['coord']
        eng._set_initiative(il)
        on_after_move(eng, uid_y)
        self.assertEqual(getattr(ch, '_y14_mode', None), 'swift')

        snap = self.service.c['snapshot'](live)
        active = self._active_spells(snap['turn']['skills'])
        self.assertEqual([s['name'] for s in active], ['卡带切换', '重剑·迅捷', '三连斩', '极限技·凶斩'])
        cart = next(s for s in active if s['name'] == '卡带切换')
        self.assertEqual([o['label'] for o in cart['merged_options']], ['切至 魂斗罗', '切至 音速索尼克'])

        # Passive-ized mode switch (.a s11/.a s12) must be rejected.
        self.post(path + '/action', dict(command='.a s12', revision=live['revision'], request_id='y14-ban'), status=400)

        # Move adjacent (<=2) -> auto stance switches to brave and active heavy sword becomes 重剑·勇气.
        il = eng._get_initiative()
        for e in il:
            if eng._resolve_uid(e['userId']) == uid_y:
                e['coord'] = 'I9'
                e['_anchor_coord'] = 'I9'
        eng._set_initiative(il)
        on_after_move(eng, uid_y)
        self.assertEqual(getattr(ch, '_y14_mode', None), 'brave')
        snap = self.service.c['snapshot'](live)
        active = self._active_spells(snap['turn']['skills'])
        self.assertIn('重剑·勇气', [s['name'] for s in active])
        self.assertNotIn('重剑·迅捷', [s['name'] for s in active])

        # Choices endpoint resolves merged_options for both 卡带切换 and 三连斩 without advancing RNG.
        rng_before = eng._rng.getstate()
        live.pop('_classic_choices', None)
        choices = self.get('/classic' + path + '/choices')['choices']
        self.assertEqual(eng._rng.getstate(), rng_before)
        cart_choice = next(c for c in choices if c['name'] == '卡带切换')
        self.assertEqual(len(cart_choice['merged_options']), 2)
        slash_choice = next(c for c in choices if c['name'] == '三连斩')
        self.assertEqual([o['label'] for o in slash_choice['merged_options']], ['三连斩·聚', '三连斩·散'])
        self.assertIn(uid_x, slash_choice['targets'])

        # Execute merged cartridge switch to Phase 1 (魂斗罗) using real command .a s1.
        self.post(path + '/action', dict(command='.a s1', revision=live['revision'], request_id='y14-to-p1'))
        self.assertEqual(ch.phase, 1)
        snap_p1 = self.service.c['snapshot'](live)
        self.assertEqual([s['name'] for s in self._active_spells(snap_p1['turn']['skills'])], ['卡带切换', '像素射击', 'S弹幕', 'L型贯穿激光'])

        # Phase 3 (音速索尼克): 金环回收 maps to 21 at 1 ring and 22 at 2 rings; 音速冲刺 auto-triggers on turn start.
        eng._transition_phase(uid_y, 3)
        ch.set_attr('魔力', 10)
        ch._classic_y14_dash_round = None
        on_turn_start(eng, uid_y)
        self.assertTrue(any(e.get('sourceUserId') == uid_y and e.get('spellIndex') == 19 for e in eng._get_effects()))
        eng._mod_counter(uid_y, 'rings', 1, 3)
        ring1 = next(s for s in self.service.c['snapshot'](live)['turn']['skills'] if s['name'] == '金环回收')
        self.assertEqual(ring1['index'], 21)
        eng._mod_counter(uid_y, 'rings', 1, 3)
        ring2 = next(s for s in self.service.c['snapshot'](live)['turn']['skills'] if s['name'] == '金环回收')
        self.assertEqual(ring2['index'], 22)

    def test_classic_human_y16_inspiration_passive_and_merged_skills(self):
        room, path, live, eng, uid_y = self._start_sandbox_match('Y16', 'Y1', request_id='y16-full')
        ch = eng.get_char(uid_y)

        # Inspiration passive automatically mounted; manual .s1 rejected.
        self.assertTrue(any(
            e.get('targetUserId') == uid_y and e.get('classicPassive') == 'y16_inspiration' and e.get('turn_mp_refund') == '1d3'
            for e in eng._get_effects()
        ))
        self.post(path + '/action', dict(command='.s1', revision=live['revision'], request_id='y16-ban'), status=400)

        snap = self.service.c['snapshot'](live)
        active = self._active_spells(snap['turn']['skills'])
        self.assertEqual([s['name'] for s in active], ['月影召唤', '幻造兵武·即兴短句', '切换兵武', '已然遥远的理想城'])
        wpn = next(s for s in active if s['name'] == '切换兵武')
        self.assertEqual([o['label'] for o in wpn['merged_options']], ['切换·弓', '切换·剑'])

        # Switch to bow via .a s8 -> ultimate becomes 万众瞩目的乌托邦 and active count stays 4.
        self.post(path + '/action', dict(command='.a s8', revision=live['revision'], request_id='y16-bow'))
        self.assertEqual(ch.get_str('_weapon_name'), 'bow')
        active_bow = self._active_spells(self.service.c['snapshot'](live)['turn']['skills'])
        self.assertEqual([s['name'] for s in active_bow], ['月影召唤', '幻造兵武·即兴短句', '切换兵武', '万众瞩目的乌托邦'])

    def test_classic_human_y17_passives_and_four_active_skills(self):
        from config.classic_play import on_turn_start
        room, path, live, eng, uid_y = self._start_sandbox_match('Y17', 'Y17', request_id='y17-mirror')
        uid_x = self.unit(room, 'X')
        ch_y = eng.get_char(uid_y)
        ch_x = eng.get_char(uid_x)

        # Human Y17 has exactly 4 active skills and auto-conjured bloodBlade + bloodGuard at battle start.
        snap = self.service.c['snapshot'](live)
        active = self._active_spells(snap['turn']['skills'])
        self.assertEqual([s['name'] for s in active], ['阿瑞卡纳律动', '污血战争', '血月斩击', '血色突刺'])
        self.assertIsNotNone(eng._y17_blade(uid_y))
        self.assertTrue(any(e.get('bloodGuard') and e.get('targetUserId') == uid_y for e in eng._get_effects()))

        # AI opponent Y17 in the SAME room must NOT auto-trigger classic human passives.
        self.assertIsNone(eng._y17_blade(uid_x))
        self.assertFalse(any(e.get('bloodGuard') and e.get('targetUserId') == uid_x for e in eng._get_effects()))

        # Passive-ized skills are blocked from direct manual execution.
        for blocked in ('.a s3', '.s4', '.a s5', '.s7', '.a s10'):
            self.post(path + '/action', dict(command=blocked, revision=live['revision'], request_id=f'y17-ban-{blocked}'), status=400)

        # Low MP + high blood triggers 血染披风 passive; light wound triggers 凝血式-存 passive on next turn.
        ch_y.set_attr('魔力', 10)
        ch_y.set_attr('储血ml', 2500)
        max_hp = ch_y.get_attr('体力上限')
        eng._set_combat_hp(uid_y, max_hp - 4)
        st = eng._get_state()
        st['round'] = 2
        eng._set_state(st)
        on_turn_start(eng, uid_y)
        self.assertGreater(ch_y.get_attr('魔力', 0), 10)
        self.assertEqual(eng._get_combat_hp(uid_y), max_hp)

        # Death/dying retaliation passive 祭炼遗愿 triggers once on HP -> 0 and not a second time.
        enemy_hp_before = eng._get_combat_hp(uid_x)
        eng._set_combat_hp(uid_y, 0, source_dmg=10, damage_source=uid_x)
        enemy_hp_after = eng._get_combat_hp(uid_x)
        self.assertEqual(enemy_hp_before - enemy_hp_after, max(1, ch_y.get_attr('体力上限', 9) // 2))
        self.assertTrue(getattr(ch_y, '_classic_sacrifice_used', False))
        # Second drop does not trigger again.
        eng._set_combat_hp(uid_y, 5)
        eng._set_combat_hp(uid_y, 0, source_dmg=10, damage_source=uid_x)
        self.assertEqual(eng._get_combat_hp(uid_x), enemy_hp_after)

    def test_classic_smart_choices_for_blood_params_and_merged_skills(self):
        # Y17 smart params: 血月斩击 returns recommended_params (blood + moon) and 血色突刺 switches create -> throw.
        room, path, live, eng, uid_y = self._start_sandbox_match('Y17', 'Y1', request_id='y17-smart-choices')
        uid_x = self.unit(room, 'X')
        il = eng._get_initiative()
        for e in il:
            base = eng._resolve_uid(e['userId'])
            e['coord'] = 'E5' if base == uid_y else 'F5'
            e['_anchor_coord'] = e['coord']
        eng._set_initiative(il)
        eng.get_char(uid_y).set_attr('储血ml', 2500)
        live.pop('_classic_choices', None)

        choices = self.get('/classic' + path + '/choices')['choices']
        slash = next(c for c in choices if c['name'] == '血月斩击')
        self.assertEqual(slash['recommended'], uid_x)
        self.assertIn('blood', slash['recommended_params'])
        self.assertIn('moon', slash['recommended_params'])

        spear_create = next(c for c in choices if c['name'] == '血色突刺')
        self.assertEqual(spear_create['recommended_params'], {'mode': 'create'})
        self.assertEqual(spear_create['recommended_command'], '.a s12')
        # Execute create via smart payload -> next choices recommends throwing the held spear at uid_x.
        self.post(path + '/action', dict(
            command=spear_create['recommended_command'],
            params=spear_create['recommended_params'],
            revision=live['revision'],
            request_id='y17-smart-create',
        ))
        live.pop('_classic_choices', None)
        choices_after = self.get('/classic' + path + '/choices')['choices']
        spear_throw = next(c for c in choices_after if c['name'] == '血色突刺')
        self.assertEqual(spear_throw['recommended_params'], {'mode': 'throw'})
        self.assertEqual(spear_throw['recommended_command'], '.s12')
        self.assertEqual(spear_throw['recommended'], uid_x)

        # Y16 smart merged ordering: 月影召唤 prioritizes 虚假之月 when not alive.
        _, path16, live16, _, _ = self._start_sandbox_match('Y16', 'Y1', request_id='y16-smart-choices')
        live16.pop('_classic_choices', None)
        choices16 = self.get('/classic' + path16 + '/choices')['choices']
        summon16 = next(c for c in choices16 if c['name'] == '月影召唤')
        self.assertEqual(summon16['merged_options'][0]['label'], '虚假之月')
        self.assertEqual(summon16['recommended_command'], summon16['merged_options'][0]['command'])

    def test_tournament_cancel_prep_returns_to_bracket_without_starting_match(self):
        from simulation.tournament_playoffs import DEFAULT_CONFIG
        from web.ui_tournaments import bracket
        management = self.ext['tournaments'].management
        with patch.object(management, 'runtime', self.runtime):
            t = self.post('/tournaments', dict(experience='classic_play', team_size=1,
                registered_team=self.profile['starters'][:1], seed=9,
                playoff=dict(DEFAULT_CONFIG, format='single16', draw='ranked')))
            doc = self.store.get('tournament', t['id'])
            doc['standings'][0]['points'] = 10
            doc['phase'] = 'playoffs'
            doc['series'] = bracket(doc)
            self.store.put('tournament', doc)
            own = next(s for s in doc['series'] if 0 in (s['a'], s['b']))

            opened = self.post('/classic/tournaments/' + t['id'] + '/next', dict(series=own['id']))
            room = opened['room']
            self.assertEqual(opened['tournament']['status'], 'watching')
            self.assertEqual(opened['tournament']['current']['room'], room['code'])
            self.assertIn(room['code'], self.ext['rooms'])
            match_id = room['classic']['id']
            self.assertIsNotNone(self.store.get('classic_match', match_id))

            # Cancel preparation before confirming start -> match is not treated as started.
            cancelled = self.post('/classic/tournaments/' + t['id'] + '/cancel_prep', dict(room=room['code']))
            self.assertEqual(cancelled['tournament']['status'], 'paused')
            self.assertIsNone(cancelled['tournament']['current'])
            self.assertNotIn(room['code'], self.ext['rooms'])
            self.assertIsNone(self.store.get('classic_match', match_id))

            # Can re-enter cleanly and once started, cancel_prep is rejected with 409.
            reopened = self.post('/classic/tournaments/' + t['id'] + '/next', dict(series=own['id']))['room']
            side = reopened['classic']['registered_side']
            self.post('/rooms/' + reopened['code'] + '/control', dict(op='start', side=side, units=[self.unit(reopened, side)]))
            self.post('/classic/tournaments/' + t['id'] + '/cancel_prep', dict(room=reopened['code']), status=409)

            # Settling the tournament match records post-match series_score for big-score display.
            self.end_room(reopened, 'Y')
            settled = self.get('/rooms/' + reopened['code'])
            self.assertEqual(settled['classic']['series_score'], [1, 0])
            self.assertEqual(settled['tournament']['score'], [1, 0])

    def test_classic_next_match_synchronizes_other_corners_interleaved(self):
        from simulation.tournament_playoffs import DEFAULT_CONFIG
        from web.ui_tournaments import bracket
        tour = self.ext['tournaments']
        management = tour.management
        with patch.object(management, 'runtime', self.runtime):
            t = self.post('/tournaments', dict(experience='classic_play', team_size=1,
                registered_team=self.profile['starters'][:1], seed=11,
                playoff=dict(DEFAULT_CONFIG, format='single16', draw='ranked')))
            doc = self.store.get('tournament', t['id'])
            # Place team 0 at rank #8 so in seed_order(16) it lands in R162 (after R161).
            for i, row in enumerate(doc['standings']):
                row['points'] = 100 - i
            doc['standings'][0]['points'] = 92.5  # rank 8 (0-based index 7) -> R162 (slot 2/3)
            doc['phase'] = 'playoffs'
            doc['series'] = bracket(doc)
            self.store.put('tournament', doc)
            own = next(s for s in doc['series'] if 0 in (s['a'], s['b']))
            self.assertNotEqual(own['id'], 'R161')
            own_idx = [s['id'] for s in doc['series'] if s['round'] == 'R16'].index(own['id'])
            self.assertGreater(own_idx, 0)

            simulated = []

            def fake_simulate(tid, t_doc, match, verbose=False, worker_id=None):
                simulated.append(t_doc['current']['series'])
                return dict(winner='Y', rounds=2)

            with patch.object(tour, 'simulate', side_effect=fake_simulate):
                # 1. Clicking "我的下一场" before our turn simulates earlier R16 corners' G1 first.
                reply = self.post('/classic/tournaments/' + t['id'] + '/next', {})
                self.assertNotIn('room', reply)
                self.assertEqual(reply['tournament']['status'], 'running')
                tour.run(t['id'])
                cur = self.get('/tournaments/' + t['id'])
                self.assertEqual(cur['status'], 'paused')
                self.assertEqual(cur['next_series'], own['id'])
                self.assertEqual(simulated, [f'R16{i + 1}' for i in range(own_idx)])

                # 2. Calling next again now opens our G1 directly.
                opened = self.post('/classic/tournaments/' + t['id'] + '/next', {})
                self.assertIn('room', opened)
                self.assertEqual(opened['room']['tournament']['series'], own['id'])
                side = opened['room']['classic']['registered_side']
                self.post('/rooms/' + opened['room']['code'] + '/control',
                          dict(op='start', side=side, units=[self.unit(opened['room'], side)]))
                self.end_room(opened['room'], side)

                # 3. After our G1, clicking next again syncs remaining R16 G1s and earlier R16 G2s up to our G2!
                simulated.clear()
                reply2 = self.post('/classic/tournaments/' + t['id'] + '/next', {})
                self.assertNotIn('room', reply2)
                self.assertEqual(reply2['tournament']['status'], 'running')
                tour.run(t['id'])
                expected_sync = [f'R16{i + 1}' for i in range(own_idx + 1, 8)] + [f'R16{i + 1}' for i in range(own_idx)]
                self.assertEqual(simulated, expected_sync)
                cur2 = self.get('/tournaments/' + t['id'])
                self.assertEqual(cur2['next_series'], own['id'])

                # 4. Explicit manual series selection still opens directly regardless of schedule order.
                other = 'R168' if own['id'] != 'R168' else 'R161'
                manual = self.post('/classic/tournaments/' + t['id'] + '/next', dict(series=other))
                self.assertIn('room', manual)
                self.assertEqual(manual['room']['tournament']['series'], other)
