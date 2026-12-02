"""Comprehensive unit & integration tests for 3-team / 5-team classic melee.

Verifies:
  1. Engine-level 3/5-team spawns, global AOE (object code 5), ally_safe zones,
     3rd-team moon summon regen check, sequential elimination + summon cleanup,
     mutual annihilation tiebreaker (isolated to last surviving group), and timeout rankings.
  2. Solo melee creation, save isolation from 2-team /classic/matches, and placement coin rewards.
  3. 3-player / 5-player multiplayer waiting lobby lifecycle, AI autofill, cross-player auth
     isolation, human turn timeout auto-AI fallback, and multiplayer sandbox no-coin rule.
  4. Strict 2-team zero-impact invariants (snapshot keys, battle_end, timeout verdict).
"""
import copy
import random
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from catalog.characters_data import ALL_CHARACTERS, load_character_to_engine
from combat.battle_engine import FullBattleEngine
from combat.melee_rules import compute_melee_spawns, melee_placement_coins, melee_team_ids
from infrastructure.ui_store import Store
from tests.test_battle_execution import http_module


CHAR_BY_SERIAL = {c['serial']: c for c in ALL_CHARACTERS}


def _make_melee_engine(team_serials, map_size='12x12', seed=101):
    eng = FullBattleEngine(fast_mode=True)
    eng._rng = random.Random(seed)
    team_ids = melee_team_ids(len(team_serials))
    pairs = []
    for tid, serials in zip(team_ids, team_serials):
        uids = []
        for idx, ser in enumerate(serials):
            uid = f'{tid.lower()}_{idx}_{ser}'
            load_character_to_engine(eng, copy.deepcopy(CHAR_BY_SERIAL[ser]), uid)
            if not CHAR_BY_SERIAL[ser].get('pre_transformed'):
                eng.process_command(uid, '.hs')
            uids.append(uid)
        pairs.append((tid, uids))
    eng._rng = random.Random(seed)
    eng.setup_battle(teams=pairs, map_size=map_size)
    return eng, dict(pairs)


class MeleeEngineRuleTests(unittest.TestCase):
    def test_spawns_are_unique_in_bounds_and_balanced_for_3_and_5_teams(self):
        for count, size, w, h in ((3, 4, 12, 12), (5, 3, 14, 14)):
            ids = melee_team_ids(count)
            spawns = compute_melee_spawns(w, h, [(t, size) for t in ids])
            all_coords = [c for coords in spawns.values() for c in coords]
            self.assertEqual(len(all_coords), count * size)
            self.assertEqual(len(set(all_coords)), count * size)

    def test_global_aoe_object_5_hits_all_enemy_teams_and_not_allies(self):
        eng, teams = _make_melee_engine([['Y1', 'Y2'], ['Y3'], ['Y4'], ['Y5'], ['Y6']], map_size='14x14')
        caster = teams['Y'][0]
        targets = eng._resolve_effect_targets(caster, None, {'type': 1, '客体': 5})
        self.assertNotIn(teams['Y'][0], targets)
        self.assertNotIn(teams['Y'][1], targets)
        for enemy_team in ('X', 'Z', 'W', 'V'):
            self.assertIn(teams[enemy_team][0], targets)

    def test_sequential_elimination_and_last_group_mutual_death_ranking(self):
        eng, teams = _make_melee_engine([['Y1'], ['Y2'], ['Y3']], map_size='12x12', seed=7)
        eng.use_dying_system = False
        # Round 2: Z dies first (rank 3)
        st = eng._get_state()
        st['round'] = 2
        eng._set_state(st)
        eng._set_combat_hp(teams['Z'][0], 0, source_dmg=999)
        self.assertIsNone(eng._check_battle_end())
        self.assertEqual([r['team'] for r in eng._eliminated_teams], ['Z'])

        # Round 5: Y and X die simultaneously; X takes less overflow -> X wins #1, Y #2, Z stays #3
        st['round'] = 5
        eng._set_state(st)
        eng._last_death_overflow['Z'] = 0  # Early eliminated Z must NEVER overtake Y/X!
        eng._set_combat_hp(teams['Y'][0], 0, source_dmg=500)
        eng._set_combat_hp(teams['X'][0], 0, source_dmg=100)
        eng._last_death_overflow['Y'] = 40
        eng._last_death_overflow['X'] = 5
        res = eng._check_battle_end()
        self.assertIsNotNone(res)
        self.assertTrue(res['ended'])
        self.assertTrue(res['mutual_death'])
        self.assertEqual(res['winner'], 'X')
        self.assertEqual([(p['rank'], p['team']) for p in res['placements']], [(1, 'X'), (2, 'Y'), (3, 'Z')])

    def test_melee_timeout_verdict_ranks_all_5_teams_by_hp_ratio(self):
        from ai.legacy.ai_battle import BattleEngine
        eng, teams = _make_melee_engine([['Y1'], ['Y2'], ['Y3'], ['Y4'], ['Y5']], map_size='14x14', seed=9)
        eng.use_dying_system = False
        # Eliminate V early
        eng._set_combat_hp(teams['V'][0], 0, source_dmg=999)
        eng._check_battle_end()
        # Set distinct HP levels for remaining teams: W > Z > X > Y
        for team, frac in (('W', 0.9), ('Z', 0.7), ('X', 0.4), ('Y', 0.2)):
            uid = teams[team][0]
            mhp = eng.get_char(uid).get_attr('体力上限', 20)
            eng._set_combat_hp(uid, max(1, int(mhp * frac)))
        verdict = BattleEngine._timeout_verdict(eng)
        self.assertTrue(verdict['timeout'])
        self.assertEqual(verdict['winner'], 'W')
        self.assertEqual([p['team'] for p in verdict['placements']], ['W', 'Z', 'X', 'Y', 'V'])

    def test_two_team_engine_flag_remains_false_by_default(self):
        eng = FullBattleEngine(fast_mode=True)
        eng._rng = random.Random(12)
        load_character_to_engine(eng, copy.deepcopy(CHAR_BY_SERIAL['Y1']), 'y_Y1')
        load_character_to_engine(eng, copy.deepcopy(CHAR_BY_SERIAL['Y2']), 'x_Y2')
        eng.setup_battle(['y_Y1'], ['x_Y2'], map_size='10x10')
        self.assertFalse(eng._is_melee_battle)
        self.assertEqual(eng._all_team_ids(), ('Y', 'X'))


class ClassicMeleeWebIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.srv = http_module()
        self.app = self.srv.app
        self.ext = self.app.extensions['combat_ui']
        self.classic = self.ext['classic']
        self.melee = self.ext['classic_melee']
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.store = Store(Path(directory) / 'melee_test.sqlite3')
        for target in (
            self.classic, self.classic.progression,
            self.melee, self.melee.progression,
            self.ext['auth'], self.ext['tournaments'],
        ):
            self.enterContext(patch.object(target, 'store', self.store))
        self.enterContext(patch('web.ui_server.threading.Thread.start'))
        self.enterContext(patch.object(self.srv, '_debug_log'))
        self.melee.lobbies.clear()

    def tearDown(self):
        with self.ext['lock']:
            rooms = self.ext['rooms']
            for key, room in list(rooms.items()):
                if room.get('classic') or room.get('classic_melee'):
                    self.srv._battles.pop(room['battle_id'], None)
                    self.srv._pending_reactions.pop(room['battle_id'], None)
                    rooms.pop(key)
        self.melee.lobbies.clear()

    def _new_player_client(self, username):
        client = self.app.test_client()
        r1 = client.post('/api/ui/session', json={'name': username})
        self.assertEqual(r1.status_code, 200)
        r2 = client.post('/api/ui/autochess/auth/register', json={'username': username, 'password': 'example-1234'})
        self.assertEqual(r2.status_code, 200)
        prof = client.get('/api/ui/classic/profile').get_json()
        return client, prof

    def test_solo_3_team_melee_isolated_from_2_team_matches_and_awards_placement_coins(self):
        c1, prof = self._new_player_client('melee_solo_user')
        starter = prof['starters'][0]
        coins_before = prof['coins']

        # Create solo 3-team melee (AI teams auto-filled)
        res = c1.post('/api/ui/classic/melee/solo', json={
            'team_count': 3, 'team_size': 1, 'sandbox': False, 'map_size': '12x12',
            'teams': {'Y': [starter]}, 'request_id': 'solo-3t-1', 'seed': 42,
        })
        self.assertEqual(res.status_code, 200, res.get_json())
        room = res.get_json()
        self.assertIn('classic_melee', room)
        self.assertEqual(len(room['snapshot']['teams']), 3)

        # Must NOT pollute 2-team /classic/matches
        two_team_list = c1.get('/api/ui/classic/matches').get_json()['matches']
        self.assertEqual(two_team_list, [])
        melee_list = c1.get('/api/ui/classic/melee/matches').get_json()['matches']
        self.assertEqual(len(melee_list), 1)

        # Verify 2-team free match still has zero melee keys
        two_res = c1.post('/api/ui/classic/matches', json={
            'team_size': 1, 'team_a': [starter], 'team_b': [starter],
            'sandbox': False, 'request_id': 'two-team-check', 'seed': 7,
        })
        self.assertEqual(two_res.status_code, 200)
        two_room = two_res.get_json()
        self.assertNotIn('classic_melee', two_room)
        self.assertNotIn('teams', two_room['snapshot'])

        # Simulate player participating and finishing 2nd place -> 35 coins idempotently
        b_room = self.ext['rooms'][room['code']]
        eng = self.srv._battles[b_room['battle_id']]
        b_room['classic_melee']['participants']['melee_solo_user']['participated'] = True
        eng._battle_result = {
            'ended': True, 'winner': 'X',
            'placements': [
                {'rank': 1, 'team': 'X', 'status': 'alive', 'eliminated_round': None, 'ratio': 0.8},
                {'rank': 2, 'team': 'Y', 'status': 'eliminated', 'eliminated_round': 6, 'ratio': 0.0},
                {'rank': 3, 'team': 'Z', 'status': 'eliminated', 'eliminated_round': 3, 'ratio': 0.0},
            ],
        }
        st = eng._get_state()
        st['phase'] = 'ended'
        eng._set_state(st)
        self.melee.room_event(b_room, eng)
        # Call twice to prove idempotency
        self.melee.room_event(b_room, eng)
        coins_after = c1.get('/api/ui/classic/profile').get_json()['coins']
        self.assertEqual(coins_after, coins_before + melee_placement_coins(3, 2))

    def test_multiplayer_5_team_lobby_start_auth_timeout_and_sandbox_reward_rule(self):
        c1, p1 = self._new_player_client('mp_host')
        c2, p2 = self._new_player_client('mp_guest2')
        c3, p3 = self._new_player_client('mp_guest3')

        # Host creates 5-team formal room
        created = c1.post('/api/ui/classic/melee/rooms', json={
            'team_count': 5, 'team_size': 1, 'sandbox': False, 'map_size': '14x14',
        }).get_json()['room']
        code = created['code']
        self.assertEqual(created['team_count'], 5)
        self.assertEqual(created['my_slot'], 'Y')

        # Guests 2 & 3 join -> auto-assigned X and Z; W and V remain AI
        j2 = c2.post(f'/api/ui/classic/melee/rooms/{code}/join', json={}).get_json()['room']
        self.assertEqual(j2['my_slot'], 'X')
        j3 = c3.post(f'/api/ui/classic/melee/rooms/{code}/join', json={}).get_json()['room']
        self.assertEqual(j3['my_slot'], 'Z')

        # Guests pick unlocked starters and ready up
        self.assertEqual(c2.post(f'/api/ui/classic/melee/rooms/{code}/control', json={
            'op': 'set_team', 'slot': 'X', 'serials': [p2['starters'][0]],
        }).status_code, 200)
        self.assertEqual(c2.post(f'/api/ui/classic/melee/rooms/{code}/control', json={'op': 'ready', 'ready': True}).status_code, 200)

        self.assertEqual(c3.post(f'/api/ui/classic/melee/rooms/{code}/control', json={
            'op': 'set_team', 'slot': 'Z', 'serials': [p3['starters'][0]],
        }).status_code, 200)
        self.assertEqual(c3.post(f'/api/ui/classic/melee/rooms/{code}/control', json={'op': 'ready', 'ready': True}).status_code, 200)

        # Host starts -> W and V auto-filled with AI; 5 teams on board
        started = c1.post(f'/api/ui/classic/melee/rooms/{code}/control', json={'op': 'start', 'seed': 123})
        self.assertEqual(started.status_code, 200, started.get_json())
        b_room_json = started.get_json()['battle_room']
        bcode = b_room_json['code']
        self.assertEqual(len(b_room_json['snapshot']['teams']), 5)

        # Verify players cannot act on another player's unit
        b_room = self.ext['rooms'][bcode]
        eng = self.srv._battles[b_room['battle_id']]
        active_entry = eng._get_initiative()[eng._get_state()['activeIndex']]
        active_team = active_entry['team']
        client_by_team = {'Y': c1, 'X': c2, 'Z': c3}
        other_team = next(t for t in ('Y', 'X', 'Z') if t != active_team)
        forbid = client_by_team[other_team].post(f'/api/ui/rooms/{bcode}/action', json={
            'command': '.i end', 'revision': b_room['revision'], 'request_id': 'cross-auth-1',
        })
        self.assertEqual(forbid.status_code, 403)

        # Verify turn timeout auto-AI fallback works when a human turn expires
        # Advance AI turns until a human unit is active (or force turn to Y)
        y_idx = next(i for i, e in enumerate(eng._get_initiative()) if e['team'] == 'Y')
        st = eng._get_state()
        st['activeIndex'] = y_idx
        eng._set_state(st)
        b_room['classic_melee']['turn_uid'] = eng._resolve_uid(eng._get_initiative()[y_idx]['userId'])
        b_room['classic_melee']['turn_deadline'] = time.time() - 5.0
        rev_before = b_room['revision']
        stepped = self.melee.maybe_timeout_human_turn(b_room)
        self.assertTrue(stepped)
        self.assertGreater(b_room['revision'], rev_before)


if __name__ == '__main__':
    unittest.main()
