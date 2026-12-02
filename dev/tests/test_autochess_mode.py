import copy
import random
import unittest
from unittest.mock import patch

from autochess import autochess_catalog as ac_cat
from autochess.autochess_match import AutoChessMatch
from combat import battle_engine as be
from api import battle_http_server as backend
from catalog import characters_data as cd
from config import combat_defaults


class AutoChessModeTests(unittest.TestCase):
    def test_bihami_cakes_scale_with_the_baker_in_every_inventory(self):
        for star, heal, combat_bonus, combat_rounds, mov, utility_rounds in (
            (1, 10, 10, 1, 5, 5),
            (2, 17, 20, 2, 6, 6),
            (3, 25, 25, 3, 7, 7),
        ):
            with self.subTest(star=star):
                eng = be.FullBattleEngine()
                team = [{'uid': 'baker', 'serial': 'Y8', 'star': star},
                        {'uid': 'ally', 'serial': 'Y4', 'star': 3}]
                ac_cat.apply_autochess_modifiers(eng, 'Y', team, {})
                cd.load_character_to_engine(eng, ac_cat.CHAR_DATA_BY_SERIAL['Y1'], 'enemy')
                eng.setup_battle(['baker', 'ally'], ['enemy'], autochess_mode=True)
                eng.get_char('ally').set_attr('体力上限', 100)
                eng.get_char('ally').set_attr('魔力上限', 100)
                spells = {s['index']: s for s in eng.load_spells('baker')}

                def eat(item, user='ally', source='personal'):
                    self.assertTrue(eng._eat_cake(user, 'ally', item_name=item, source=source)[1])
                    return next(e for e in eng._get_active_buffs('ally')
                                if e.get('spellName') == f'食用【{item}】')

                with patch.object(be, 'roll_dice', side_effect=lambda value, **_rng_context: 0 if str(value) == '0' else 10):
                    eng._set_combat_hp('ally', 10)
                    buff = eat('蛋糕HP', user='baker')
                    self.assertEqual(eng._get_combat_hp('ally'), 10 + 2 * heal)
                    self.assertEqual((buff['skillMod'], buff['remainingRounds']),
                                     (f'闪避+{combat_bonus}', combat_rounds))

                    if star == 1:
                        self.assertNotIn(4, spells)
                        self.assertNotIn(7, spells)
                    else:
                        feast = spells[4]
                        self.assertTrue(feast['_once_per_battle'])
                        self.assertTrue(spells[7]['_once_per_battle'])
                        offense_items = {e['制造物模板'] for e in spells[7]['effects']}
                        self.assertEqual(offense_items, {'蛋糕幸运'} if star == 2 else {'蛋糕轻盈', '蛋糕幸运'})
                        for effect in feast['effects']:
                            eng._execute_misc_effect('baker', 'baker', effect, feast, False)
                        for _ in range(2):
                            eng._set_combat_hp('ally', 10)
                            eat('蛋糕HP')
                            self.assertEqual(eng._get_combat_hp('ally'), 10 + 2 * heal)
                        eng.get_char('ally').set_attr('魔力', 0)
                        self.assertTrue(eng._execute_ai_command('ally', '.a eat ally item=蛋糕MP').committed)
                        buff = next(e for e in eng._get_active_buffs('ally') if e.get('spellName') == '食用【蛋糕MP】')
                        self.assertEqual(eng.get_char('ally').get_attr('魔力'), heal)
                        self.assertEqual((buff['skillMod'], buff['remainingRounds']),
                                         (f'斗殴+{combat_bonus}', combat_rounds))
                    eng.add_item_to_inventory('ally', '蛋糕HP', 1, metadata={'sourceUserId': 'ally'})
                    eng._set_combat_hp('ally', 10)
                    buff = eat('蛋糕HP')
                    self.assertEqual(eng._get_combat_hp('ally'), 20)
                    self.assertEqual(buff['skillMod'], f'闪避+{combat_bonus}')

                for index, item, effect_key, value in ((5, '蛋糕轻盈', 'skillMod', f'MOV+{mov}'),
                                                       (6, '蛋糕幸运', 'auxVal', 'b')):
                    spell = spells[index]
                    eng._execute_misc_effect('baker', 'baker', spell['effects'][0], spell, False)
                    buff = eat(item, source='shared')
                    self.assertEqual((buff[effect_key], buff['remainingRounds']), (value, utility_rounds))
                    self.assertFalse(list(eng._ready_shared_cakes('ally', item_name=item)))
                self.assertEqual(be._calc_net_bp([buff]), 'b')

    def test_y8_half_hs_screen_variants_do_not_touch_standard(self):
        for variant in ac_cat.Y8_SCREEN_VARIANTS:
            with self.subTest(variant=variant):
                ac_cat.Y8_SCREEN_VARIANT = variant
                try:
                    eng = be.FullBattleEngine()
                    team = [{'uid': 'baker', 'serial': 'Y8', 'star': 1},
                            {'uid': 'ally', 'serial': 'Y4', 'star': 3}]
                    ac_cat.apply_autochess_modifiers(eng, 'Y', team, {}, ruleset='standard')
                    cd.load_character_to_engine(eng, ac_cat.CHAR_DATA_BY_SERIAL['Y1'], 'enemy')
                    eng.setup_battle(['baker', 'ally'], ['enemy'], autochess_mode=True)
                    spells = {s['index'] for s in eng.load_spells('baker')}
                    self.assertNotIn(4, spells)
                    self.assertNotIn(7, spells)
                    self.assertEqual(
                        ac_cat.get_bihami_cake_scaling(2, 'standard')['combat_bonus'], 20)
                finally:
                    ac_cat.Y8_SCREEN_VARIANT = 'control'

    def test_bench_capacity_by_level_and_augment(self):
        match = AutoChessMatch(seed=19)
        cid = match.player_id
        cmd = match.commanders[cid]
        for level, slots in enumerate((6, 6, 8, 8, 10, 10, 10), start=1):
            cmd['level'] = level
            cmd['augments'] = []
            self.assertEqual(match.bench_capacity(cid), slots)
            cmd['pending_augments'] = [next(a for a in ac_cat.AUGMENTS if a['id'] == 'aug_reserves')]
            self.assertTrue(match.pick_augment(cid, 'aug_reserves')[0])
            restored = AutoChessMatch.from_dict(match.to_dict())
            self.assertEqual(restored.to_public_dict()['player']['bench_capacity'], slots + 2)
            match.round_num = 8
            match._offer_augments_if_due()
            self.assertNotIn('aug_reserves', [a['id'] for a in cmd['pending_augments']])

        cmd['level'] = 5
        cmd['gold'] = 12
        cmd['xp'] = ac_cat.LEVEL_TABLE[5]['xp_to_next'] - 4
        self.assertTrue(match.buy_xp(cid))
        self.assertEqual(cmd['level'], 6)
        self.assertEqual(match.max_pop(cid), 7)

        cmd['xp'] = ac_cat.LEVEL_TABLE[6]['xp_to_next'] - 4
        self.assertTrue(match.buy_xp(cid))
        self.assertEqual(cmd['level'], 7)
        self.assertEqual(match.max_pop(cid), 8)
        self.assertFalse(match.buy_xp(cid))

    def test_round_twelve_offers_third_augment(self):
        match = AutoChessMatch(mode='pve12', seed=12)
        cid = match.player_id
        cmd = match.commanders[cid]
        for round_num in range(2, 13):
            match.phase = 'round_result'
            self.assertTrue(match.next_round()[0])
            choices = cmd['pending_augments']
            if round_num in (4, 8, 12):
                self.assertEqual(len(choices), 3)
                self.assertTrue(all(a['id'] not in cmd['augments'] for a in choices))
                self.assertTrue(match.pick_augment(cid, choices[0]['id'])[0])
            else:
                self.assertFalse(choices)
        self.assertEqual(len(cmd['augments']), 3)

    def test_classic_mode_invariants_and_main_action_formula_preserved(self):
        self.assertEqual(cd.GLOBAL_RANGE_OVERRIDE, 1)
        self.assertEqual(combat_defaults.DEFAULTS['DEFAULT_MAP_SIZE'], '10x10')
        self.assertNotIn('Y60', ac_cat.UNIT_CATALOG)
        self.assertEqual(len(ac_cat.UNIT_CATALOG), 19)

        for cls in (be.FullBattleEngine, be.FastBattleEngine):
            eng = cls()
            self.assertFalse(eng.autochess_mode)
            cd.load_character_to_engine(eng, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y1']), 'u1')
            cd.load_character_to_engine(eng, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y2']), 'u2')
            eng.setup_battle(['u1'], ['u2'])
            # Classic global range override still returns 99
            self.assertEqual(eng._get_attack_range(skill_name='斗殴', uid='u1'), 99)

            # Main action count formula remains untouched in both classic and autochess modes
            for mov in (0, 3, 8, 9, 13, 14, 18, 24):
                eng.get_char('u1').set_attr('行动力', mov)
                eng.autochess_mode = False
                classic_acts = eng._calc_main_actions('u1')
                classic_move = eng._get_move_power('u1')
                eng.autochess_mode = True
                ac_acts = eng._calc_main_actions('u1')
                ac_move = eng._get_move_power('u1')
                self.assertEqual(classic_acts, ac_acts)
                self.assertEqual(classic_move, mov)
                if mov <= 0:
                    self.assertEqual(ac_move, 0)
                else:
                    self.assertGreaterEqual(ac_move, 2)
                    self.assertLessEqual(ac_move, 8)

    def test_spatial_cover_leyline_flying_dive_and_anchor_retention(self):
        eng = be.FullBattleEngine()
        cd.load_character_to_engine(eng, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y5']), 'Y_fly')
        cd.load_character_to_engine(eng, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y4']), 'X_rng')
        eng.setup_battle(
            ['Y_fly'], ['X_rng'],
            arena_preset='autochess_citadel',
            autochess_mode=True,
            initial_coords={'Y_fly': 'F5', 'X_rng': 'G2'},  # Y_fly on leyline, X_rng on cover (dist=3)
        )
        # No anchor bounce back on turn end in autochess mode
        eng._unit_il_entry('Y_fly', eng._get_initiative())['_anchor_coord'] = 'B2'
        eng._return_to_anchor('Y_fly')
        self.assertEqual(eng._unit_il_entry('Y_fly', eng._get_initiative())['coord'], 'F5')

        # Cover reduces ranged dmg (>=3 tiles) by 15%
        self.assertEqual(eng._apply_autochess_damage_mods('Y_fly', 'X_rng', 20), 17)

        # Flying dive removes melee penalty die in autochess mode until cleared
        eng.get_char('Y_fly').hs_transformed = True
        self.assertEqual(eng._can_melee('X_rng', 'Y_fly'), (True, True))
        eng._mark_flying_dive('Y_fly', 1)
        self.assertEqual(eng._can_melee('X_rng', 'Y_fly'), (True, False))
        eng._clear_flying_dive('Y_fly')
        self.assertEqual(eng._can_melee('X_rng', 'Y_fly'), (True, True))

    def test_pool_conservation_recursive_star_up_augments_and_serialization(self):
        m = AutoChessMatch(mode='lobby4', arena_preset='autochess_standard', seed=31415, player_name='棋手')
        initial_total = sum(ac_cat.POOL_COUNTS[meta['cost']] for meta in ac_cat.UNIT_CATALOG.values())

        def _check_pool():
            owned = sum(
                3 ** (u['star'] - 1)
                for c in m.commanders.values() if not c.get('eliminated')
                for u in c['units']
            )
            self.assertEqual(owned + sum(m.pool.values()), initial_total)

        _check_pool()
        m.commanders['P1']['gold'] = 100
        s = m.commanders['P1']['shop'][0]['serial']
        # Buy 9 copies -> recursive 1★ -> 2★ -> 3★
        for _ in range(9):
            m.commanders['P1']['shop'][0] = {'serial': s, 'bought': False}
            ok, msg = m.buy_unit('P1', 0)
            self.assertTrue(ok, msg)
        stars = [u['star'] for u in m.commanders['P1']['units'] if u['serial'] == s]
        self.assertIn(3, stars)
        _check_pool()

        # Roundtrip serialization
        restored = AutoChessMatch.from_dict(m.to_dict())
        self.assertEqual(restored.round_num, 1)
        self.assertEqual(sum(restored.pool.values()), sum(m.pool.values()))

    def test_flask_autochess_api_lifecycle(self):
        client = backend.app.test_client()
        sresp = client.post('/api/ui/session', json={'name': 'ac-unit'})
        self.assertEqual(sresp.status_code, 200)
        cat = client.get('/api/ui/autochess/catalog').get_json()
        self.assertEqual(len(cat['units']), 19)
        self.assertEqual(len(cat['available_emblems']), 19)
        for u in cat['units']:
            self.assertTrue(u.get('emblem_url', '').startswith('/ui/icons/'), u)
            self.assertTrue(u.get('accent', '').startswith('#'), u)
        self.assertEqual(len(cat['synergies']), 8)
        self.assertEqual(len(cat['augments']), 15)
        self.assertEqual(len(cat['wiki_units']), 19)
        self.assertNotIn('Y60', cat['wiki_units'])
        self.assertIn('2', cat['wiki_units']['Y1']['star_stats'])
        self.assertEqual(cat['wiki_units']['Y14']['skills'][0]['cooldown'], 3)
        for serial, w in cat['wiki_units'].items():
            for sp in w['skills']:
                if sp['range'] is not None:
                    self.assertLess(sp['range'], 90, (serial, sp))

        cr = client.post('/api/ui/autochess/matches', json={'mode': 'pve12', 'arena_preset': 'autochess_citadel'})
        self.assertEqual(cr.status_code, 200)
        mid = cr.get_json()['match']['id']
        for action, payload in (
            ('buy', {'slot_index': 0}),
            ('auto_arrange', {}),
            ('start_combat', {}),
            ('step_combat', {'steps': 2}),
            ('resolve_combat', {}),
        ):
            r = client.post(f'/api/ui/autochess/matches/{mid}/action', json={'action': action, **payload})
            self.assertEqual(r.status_code, 200, (action, r.get_data(as_text=True)))
            self.assertTrue(r.get_json()['ok'], (action, r.get_json()))
        self.assertEqual(client.delete(f'/api/ui/autochess/matches/{mid}').status_code, 200)

    def test_solo_scout_api_keeps_owner_actions_and_updates_live_bot_view(self):
        client = backend.app.test_client()
        client.post('/api/ui/session', json={'name': 'ac-scout'})
        created = client.post('/api/ui/autochess/matches', json={'mode': 'lobby4', 'seed': 77}).get_json()['match']
        path = f"/api/ui/autochess/matches/{created['id']}"
        self.addCleanup(client.delete, path)
        owner = created['player']['id']
        ai = next(row for row in created['commanders'] if not row['is_human'])

        prep = client.get(path, query_string={'spectate': ai['id']}).get_json()['match']
        self.assertEqual(prep['watching_cid'], ai['id'])
        self.assertEqual(prep['lineup']['name'], ai['name'])
        self.assertEqual(len(prep['lineup']['board']), ai['board_count'])
        self.assertEqual(prep['player'], created['player'])

        started = client.post(path + '/action', json={'action': 'start_combat'}).get_json()['match']
        target = next(row['id'] for row in started['commanders'] if not row['is_human']
                      and row['name'] != started['opponent_name'])
        view = client.get(path, query_string={'spectate': target}).get_json()['match']
        self.assertNotIn(started['player']['name'], view['combat_frames'][0]['reason'])
        self.assertEqual(view['combat_frames'][0]['seq'], 0)
        tick = client.post(path + '/action', json={'action': 'step_combat', 'steps': 4,
                                                  'spectate_cid': target}).get_json()['match']
        self.assertEqual(tick['watching_cid'], target)
        self.assertEqual(tick['player']['id'], owner)
        self.assertGreater(tick['combat_frames'][-1]['seq'], 0)
        resumed = client.get(path + '/poll', query_string={'spectate': target}).get_json()['match']
        self.assertEqual(resumed['live_snapshot'], tick['live_snapshot'])
        self.assertEqual(client.get(path).get_json()['match']['watching_cid'], owner)
        self.assertEqual(client.get(path, query_string={'spectate': 'unknown'}).get_json()['match']['watching_cid'], owner)

    def test_pve_wave_preview_matches_reversed_live_formation(self):
        match = AutoChessMatch(mode='pve12', arena_preset='autochess_citadel', seed=12)
        wave = match.to_public_dict()['pve_wave']
        preview = match.to_public_dict(spectate_cid=wave['id'])
        self.assertEqual(preview['lineup']['id'], wave['id'])
        self.assertTrue(preview['lineup']['board'])
        self.assertTrue(all(unit['coord'] for unit in preview['lineup']['board']))
        self.assertTrue(match.start_combat()[0])
        start = match.to_public_dict(spectate_cid=wave['id'])
        mirrored = [(unit['serial'], unit['coord']) for unit in start['live_snapshot']['units']
                    if unit['team'] == 'Y' and not unit['is_summon']]
        self.assertCountEqual(mirrored, [(unit['serial'], unit['coord']) for unit in preview['lineup']['board']])
        self.assertEqual(start['opponent_name'], start['player']['name'])
        self.assertTrue(match.resolve_combat()[0])
        result = match.to_public_dict(spectate_cid=wave['id'])
        self.assertEqual(result['player']['id'], match.player_id)
        self.assertEqual(result['last_round_report'], match.round_reports[match.player_id])
        self.assertGreater(result['combat_frames'][-1]['seq'], 0)

    def test_tactical_move_is_recorded_only_on_success_and_resets_next_round(self):
        match = AutoChessMatch(seed=73)
        eng = match._build_battle_engine(
            {'units': [{'serial': 'Y1'}]}, {'units': [{'serial': 'Y6'}]}, match.arena_preset, 73,
        )
        uid = 'Y_0_Y1'
        seen = []
        move_commands = iter(('.a m Z99', '.a m A1'))

        def decide(engine, actor):
            if actor != uid:
                return '.i end', ''
            seen.append((engine._get_state()['round'], actor in engine._moved_this_turn))
            command = next(move_commands, '.i end')
            return command, ''

        with patch('autochess.autochess_match.decide_tactical_action', side_effect=decide), patch.object(
            eng, '_execute_ai_command', side_effect=[
                be.ActionExecutionResult(committed=False),
                be.ActionExecutionResult(slot='附加'),
            ],
        ) as execute:
            while eng._get_state()['round'] <= 2:
                match._advance_one_engine_turn(eng, capture_frame=False)

        self.assertEqual(seen, [(1, False), (1, False), (1, True), (2, False)])
        self.assertEqual(execute.call_count, 2)

    def test_autochess_summons_spend_remaining_actions_in_the_same_slot(self):
        match = AutoChessMatch(seed=73)
        owner, enemy = 'Y_0_Y10', 'X_0_Y5'
        for variant in ('normal', 'promote', 'group_removed', 'owner_removed', 'victory'):
            with self.subTest(variant=variant):
                eng = match._build_battle_engine(
                    {'units': [{'serial': 'Y10'}, {'serial': 'Y13'}]},
                    {'units': [{'serial': 'Y5'}]}, match.arena_preset, 73,
                )
                representative = eng._create_summon(owner, '蜂鸟')
                second = eng._create_summon(owner, '蜂鸟')
                initiative = eng._get_initiative()
                slot = next(row for row in initiative if row['userId'] == representative)
                eng._set_initiative([slot] + [row for row in initiative if row is not slot])
                eng._set_state(dict(eng._get_state(), activeIndex=0))
                actions = eng._get_actions()
                actions[representative] = {'主动': 2, '附加': 0}
                eng._set_actions(actions)
                calls = []

                def attack(member):
                    calls.append(member)
                    if len(calls) == 1:
                        if variant in ('promote', 'group_removed'):
                            eng._set_combat_hp(representative, 0)
                            if variant == 'group_removed':
                                eng._set_combat_hp(second, 0)
                            eng._reconcile_summon_groups()
                        elif variant == 'owner_removed':
                            for uid in (owner, representative, second):
                                eng._set_combat_hp(uid, 0)
                            eng._remove_summons_of_owner(owner)
                        elif variant == 'victory':
                            eng._set_combat_hp(enemy, -1000, bypass_conversion=True)
                    return ['召唤物出手']

                with patch.object(eng, '_summon_attack', side_effect=attack), patch.object(
                    eng, '_end_turn', wraps=eng._end_turn,
                ) as end_turn:
                    frame = match._advance_one_engine_turn(eng)
                self.assertEqual(frame['cmd'], 'summon_att')
                self.assertEqual(frame['lines'], ['召唤物出手'] * len(calls))
                if variant == 'normal':
                    self.assertEqual(calls, [representative, second, representative, second])
                    self.assertEqual(eng._get_my_actions(representative)['主动'], 0)
                    end_turn.assert_called_once_with(representative)
                elif variant == 'promote':
                    self.assertEqual(calls, [representative, second, second])
                    self.assertEqual(eng._get_my_actions(second)['主动'], 0)
                    end_turn.assert_called_once_with(second)
                elif variant in ('group_removed', 'owner_removed'):
                    self.assertEqual(calls, [representative])
                    successor = eng._get_initiative()[eng._get_state()['activeIndex']]['userId']
                    excluded = {representative, owner} if variant == 'owner_removed' else {representative}
                    self.assertEqual(successor, next(row['userId'] for row in initiative if row['userId'] not in excluded))
                    if variant == 'owner_removed':
                        end_turn.assert_not_called()
                    else:
                        end_turn.assert_called_once_with(representative)
                else:
                    self.assertEqual(calls, [representative, second])
                    self.assertEqual(eng._battle_result['winner'], 'Y')
                    end_turn.assert_not_called()

    def test_autochess_frames_match_the_headless_combat_outcome(self):
        match = AutoChessMatch(seed=73, ruleset='half_hs')
        left = {'units': [{'serial': 'Y12', 'star': 2}, {'serial': 'Y10', 'star': 2}]}
        right = {'units': [{'serial': 'Y6', 'star': 2}, {'serial': 'Y1', 'star': 2}]}
        preset, seed = match.arena_preset, 2026
        state = random.getstate()
        try:
            random.seed(seed)
            expected = match._run_headless_bout(left, right, preset, seed, max_steps=None)
            random.seed(seed)
            eng = match._build_battle_engine(left, right, preset, seed)
            frames = []
            while eng._get_state()['phase'] == 'active' and eng._get_state()['round'] <= eng.max_rounds:
                frame = match._advance_one_engine_turn(eng)
                if frame:
                    frames.append(frame)
            self.assertTrue(any(frame['cmd'] == 'summon_att' for frame in frames))
            self.assertEqual(match._extract_bout_outcome(eng), expected)
        finally:
            random.setstate(state)

    def test_ranked_bot_bouts_advance_independently_of_view_and_batch_size(self):
        def play(steps, scout):
            random.seed(412)
            match = AutoChessMatch(mode='ranked', seed=77, ruleset='half_hs')
            self.assertTrue(match.start_combat()[0])
            self.assertEqual(len(match._live_bouts), 4)
            ai_bout = next(bout for bout in match._live_bouts
                           if match.player_id not in (bout['left_cid'], bout['right_cid']))
            target = ai_bout['right_cid']
            first = match.to_public_dict(spectate_cid=target)
            self.assertEqual(first['opponent_name'], match.commanders[ai_bout['left_cid']]['name'])
            last_seq = 0
            if steps is None:
                self.assertTrue(match.resolve_combat()[0])
            while match.phase == 'combat':
                match.step_combat(steps, include_state=False)
                if scout:
                    frames = match.to_public_dict(spectate_cid=target)['combat_frames']
                    if frames:
                        self.assertGreaterEqual(frames[-1]['seq'], last_seq)
                        last_seq = frames[-1]['seq']
            return match.round_reports, match.to_dict()['commanders']

        state = random.getstate()
        try:
            result = play(1, False)
            self.assertEqual(result, play(4, True))
            self.assertEqual(result, play(None, True))
        finally:
            random.setstate(state)

    def test_autochess_cd_reduction_and_summon_skill_bonus_take_effect(self):
        # 1. Cooldown reduction: 4-星祈 (+1 for 星祈 units) + aug_zone (+1 for all units)
        eng_cd = be.FullBattleEngine()
        y_configs = [
            {'uid': 'y_s1', 'serial': 'Y2', 'star': 1},
            {'uid': 'y_s2', 'serial': 'Y4', 'star': 1},
            {'uid': 'y_s3', 'serial': 'Y7', 'star': 1},
            {'uid': 'y_s4', 'serial': 'Y8', 'star': 1},
            {'uid': 'y_14', 'serial': 'Y14', 'star': 1},
        ]
        x_configs = [{'uid': 'x_1', 'serial': 'Y1', 'star': 1}]
        y_syn = ac_cat.compute_active_synergies(y_configs)
        x_syn = ac_cat.compute_active_synergies(x_configs)
        self.assertEqual(y_syn['星祈']['active_tier']['count'], 4)

        y_uids, _ = ac_cat.apply_autochess_modifiers(eng_cd, 'Y', y_configs, y_syn, augments=['aug_zone'])
        x_uids, _ = ac_cat.apply_autochess_modifiers(eng_cd, 'X', x_configs, x_syn, augments=[])
        eng_cd.setup_battle(y_uids, x_uids, arena_preset='autochess_citadel', autochess_mode=True)

        self.assertEqual(eng_cd._autochess_cd_reduction('y_s1'), 2)
        self.assertEqual(eng_cd._autochess_effective_cd('y_s1', 3), 1)
        self.assertEqual(eng_cd._autochess_effective_cd('y_s1', 1), 1)

        base_cart_cd = int(eng_cd._passive_rules('y_14', 'cartridge')['cooldown'])
        self.assertGreater(base_cart_cd, 1)
        self.assertEqual(eng_cd._autochess_cd_reduction('y_14'), 1)
        self.assertEqual(eng_cd._autochess_effective_cd('y_14', base_cart_cd), base_cart_cd - 1)
        eng_cd._y14_start_cooldown('y_14')
        y14_cds = [
            e['remainingRounds'] for e in eng_cd._get_effects()
            if e.get('type') == 'cooldown' and e.get('sourceUserId') == 'y_14'
        ]
        self.assertEqual(y14_cds, [base_cart_cd - 1] * 3)

        # Classic mode bypasses CD reduction; team + legacy 'cd_reduce' fallback also stack in autochess mode
        eng_cd.autochess_mode = False
        self.assertEqual(eng_cd._autochess_cd_reduction('y_s1'), 0)
        self.assertEqual(eng_cd._autochess_effective_cd('y_s1', 3), 3)
        eng_cd.autochess_mode = True
        eng_cd._autochess_unit_mods['x_1'] = {'cd_reduce': 1}
        eng_cd._autochess_team_mods['X'] = {'cd_reduction': 1}
        self.assertEqual(eng_cd._autochess_cd_reduction('x_1'), 2)

        # 2. Summon attack skill bonus: 2★ (+8) + 2-灵召 (+8) + aug_summon (+12) = +28
        eng_sum = be.FullBattleEngine()
        sum_configs = [
            {'uid': 'y_sum1', 'serial': 'Y12', 'star': 2},
            {'uid': 'y_sum2', 'serial': 'Y10', 'star': 1},
        ]
        sum_syn = ac_cat.compute_active_synergies(sum_configs)
        self.assertEqual(sum_syn['灵召']['active_tier']['count'], 2)

        sy_uids, _ = ac_cat.apply_autochess_modifiers(eng_sum, 'Y', sum_configs, sum_syn, augments=['aug_summon'])
        sx_uids, _ = ac_cat.apply_autochess_modifiers(
            eng_sum, 'X', x_configs, ac_cat.compute_active_synergies(x_configs), augments=[]
        )
        eng_sum.setup_battle(sy_uids, sx_uids, arena_preset='autochess_citadel', autochess_mode=True)

        self.assertEqual(eng_sum._autochess_summon_skill_bonus('y_sum1'), 28)
        eng_sum.autochess_mode = False
        self.assertEqual(eng_sum._autochess_summon_skill_bonus('y_sum1'), 0)
        eng_sum.autochess_mode = True

        # Team-level summon_skill_bonus also stacks cleanly with unit_mods
        eng_sum._autochess_team_mods['Y']['summon_skill_bonus'] = 5
        self.assertEqual(eng_sum._autochess_summon_skill_bonus('y_sum1'), 33)
        eng_sum._autochess_team_mods['Y']['summon_skill_bonus'] = 0

        eng_classic = be.FullBattleEngine()
        cd.load_character_to_engine(eng_classic, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y12']), 'c_y12')
        cd.load_character_to_engine(eng_classic, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y1']), 'c_x1')
        eng_classic.setup_battle(['c_y12'], ['c_x1'], autochess_mode=False)

        sid_ac = eng_sum._create_summon('y_sum1', '朱雀')
        sid_cl = eng_classic._create_summon('c_y12', '朱雀')
        self.assertIsNotNone(sid_ac)
        self.assertIsNotNone(sid_cl)

        ac_skills = eng_sum._summon_members[sid_ac]['skills']
        cl_skills = eng_classic._summon_members[sid_cl]['skills']
        self.assertEqual(len(ac_skills), len(cl_skills))
        for sk_ac, sk_cl in zip(ac_skills, cl_skills):
            self.assertEqual(sk_ac['val'], sk_cl['val'] + 28)

        ac_il = eng_sum._unit_il_entry(sid_ac, eng_sum._get_initiative())
        cl_il = eng_classic._unit_il_entry(sid_cl, eng_classic._get_initiative())
        self.assertEqual(ac_il['skill_val'], cl_il['skill_val'] + 28)

    def test_y12_autochess_summon_hp_and_shield_scaling(self):
        # 1. Solo 1★ Y12 in Auto-Chess: summon HP & shield_block both scale by 0.55
        eng1 = be.FullBattleEngine()
        y_cfg1 = [{'uid': 'y_y12', 'serial': 'Y12', 'star': 1}]
        x_cfg1 = [{'uid': 'x_y1', 'serial': 'Y1', 'star': 1}]
        y_u1, _ = ac_cat.apply_autochess_modifiers(eng1, 'Y', y_cfg1, ac_cat.compute_active_synergies(y_cfg1))
        x_u1, _ = ac_cat.apply_autochess_modifiers(eng1, 'X', x_cfg1, ac_cat.compute_active_synergies(x_cfg1))
        eng1.setup_battle(y_u1, x_u1, arena_preset='autochess_citadel', autochess_mode=True)

        self.assertAlmostEqual(eng1._autochess_summon_hp_mult('y_y12'), 0.55)
        turtle1 = eng1._create_summon('y_y12', '玄武')
        self.assertIsNotNone(turtle1)
        self.assertEqual(eng1._get_combat_hp(turtle1), 56)
        self.assertEqual(eng1._summon_members[turtle1]['shield_block'], 66)
        self.assertEqual(eng1._summon_members[turtle1]['shield_block_hp'], 66)
        entry1 = eng1._get_summon_entry(turtle1)
        self.assertEqual(entry1['shield_block'], 66)
        self.assertEqual(entry1['shield_block_hp'], 66)

        for name in ('朱雀', '龙虎'):
            uid = eng1._create_summon('y_y12', name)
            self.assertIsNotNone(uid)
            eng1._set_combat_hp(uid, 0)
        eng1._check_trinity_merge()
        self.assertEqual(eng1._summon_members[turtle1]['name'], '三合一')
        self.assertEqual(eng1._get_combat_hp(turtle1), 110)
        self.assertEqual(eng1._summon_members[turtle1]['shield_block'], 28)
        self.assertEqual(eng1._summon_members[turtle1]['shield_block_hp'], 28)
        merged_entry = eng1._get_summon_entry(turtle1)
        self.assertEqual(merged_entry['shield_block'], 28)
        self.assertEqual(merged_entry['shield_block_hp'], 28)

        # 2. 2★ Y12 + 2-灵召: 1.5 * 1.25 * 0.55 = 1.03125 -> 玄武 HP=104, shield=124
        eng2 = be.FullBattleEngine()
        y_cfg2 = [{'uid': 'y_y12', 'serial': 'Y12', 'star': 2}, {'uid': 'y_y10', 'serial': 'Y10', 'star': 1}]
        y_u2, _ = ac_cat.apply_autochess_modifiers(eng2, 'Y', y_cfg2, ac_cat.compute_active_synergies(y_cfg2))
        x_u2, _ = ac_cat.apply_autochess_modifiers(eng2, 'X', x_cfg1, ac_cat.compute_active_synergies(x_cfg1))
        eng2.setup_battle(y_u2, x_u2, arena_preset='autochess_citadel', autochess_mode=True)

        self.assertAlmostEqual(eng2._autochess_summon_hp_mult('y_y12'), 1.03125)
        turtle2 = eng2._create_summon('y_y12', '玄武')
        self.assertEqual(eng2._get_combat_hp(turtle2), 104)
        self.assertEqual(eng2._get_summon_entry(turtle2)['shield_block_hp'], 124)

        # 3. Wiki metadata surfaces Auto-Chess summon offset and effective star multipliers
        wiki = ac_cat.build_unit_wiki('Y12')
        self.assertIn('自走棋召唤物生命/格挡盾 ×0.55', wiki['tuning_notes'])
        self.assertEqual(wiki['star_stats']['1']['summon_hp_mult'], 0.55)
        self.assertEqual(wiki['star_stats']['2']['summon_hp_mult'], 0.825)
        self.assertEqual(wiki['star_stats']['3']['summon_hp_mult'], 1.4575)

        # 4. Classic mode (autochess_mode=False) remains strictly unaffected
        eng_classic = be.FullBattleEngine()
        cd.load_character_to_engine(eng_classic, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y12']), 'c_y12')
        cd.load_character_to_engine(eng_classic, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y1']), 'c_x1')
        eng_classic.setup_battle(['c_y12'], ['c_x1'], autochess_mode=False)

        c_turtle = eng_classic._create_summon('c_y12', '玄武')
        self.assertEqual(eng_classic._get_combat_hp(c_turtle), 101)
        self.assertEqual(eng_classic._get_summon_entry(c_turtle)['shield_block_hp'], 120)
        for name in ('朱雀', '龙虎'):
            uid = eng_classic._create_summon('c_y12', name)
            eng_classic._set_combat_hp(uid, 0)
        eng_classic._check_trinity_merge()
        self.assertEqual(eng_classic._get_combat_hp(c_turtle), 200)
        self.assertEqual(eng_classic._get_summon_entry(c_turtle)['shield_block_hp'], 50)

    def test_cost_tier_system_six_cost_and_legacy_save_compat(self):
        expected_costs = {
            'Y1': 2, 'Y2': 4, 'Y3': 1, 'Y4': 3, 'Y5': 3, 'Y6': 4,
            'Y7': 2, 'Y8': 1, 'Y9': 3, 'Y10': 1, 'Y11': 1, 'Y12': 6,
            'Y13': 3, 'Y14': 4, 'Y15': 2, 'Y16': 2, 'Y17': 2, 'Y18': 3, 'Y19': 3,
        }
        self.assertEqual({s: m['cost'] for s, m in ac_cat.UNIT_CATALOG.items()}, expected_costs)
        self.assertEqual(set(ac_cat.POOL_COUNTS.keys()), set(range(1, 7)))
        self.assertEqual(set(ac_cat.POOL_COUNTS_8P.keys()), set(range(1, 7)))
        self.assertEqual(set(ac_cat.LEVEL_TABLE.keys()), set(range(1, 8)))

        for lv, info in ac_cat.LEVEL_TABLE.items():
            odds = info['odds']
            self.assertEqual(set(odds.keys()), set(range(1, 7)), lv)
            self.assertEqual(sum(odds.values()), 100, lv)
            self.assertEqual(odds[5], 0, lv)
            if lv <= 4:
                self.assertEqual(odds[6], 0, lv)

        self.assertEqual(ac_cat.LEVEL_TABLE[5]['odds'][1], 15)
        self.assertEqual(ac_cat.LEVEL_TABLE[6]['odds'][1], 10)
        self.assertLess(0, ac_cat.LEVEL_TABLE[5]['odds'][6])
        self.assertLess(ac_cat.LEVEL_TABLE[5]['odds'][6], ac_cat.LEVEL_TABLE[6]['odds'][6])
        self.assertLess(ac_cat.LEVEL_TABLE[6]['odds'][6], ac_cat.LEVEL_TABLE[7]['odds'][6])

        # Verify aug_reroll odds helper across Lv.1-7 and Lv.5/6/7 6-cost boost
        expected_boosted_1_cost = {4: 15, 5: 8, 6: 4}
        for lv in range(1, 8):
            boosted = AutoChessMatch._apply_reroll_odds_boost(ac_cat.LEVEL_TABLE[lv]['odds'], lv)
            self.assertEqual(set(boosted.keys()), set(range(1, 7)), lv)
            self.assertEqual(sum(boosted.values()), 100, lv)
            self.assertEqual(boosted[5], 0, lv)
            if lv in expected_boosted_1_cost:
                self.assertEqual(boosted[1], expected_boosted_1_cost[lv], lv)
            if lv >= 5:
                self.assertGreater(boosted[6], ac_cat.LEVEL_TABLE[lv]['odds'][6], lv)

        # Roll shops at Lv.6 / Lv.7 (including aug_reroll): never fails on 0-unit 5-cost and surfaces Y12
        m = AutoChessMatch(mode='lobby4', seed=202611)
        cmd = m.commanders['P1']
        cmd['level'] = 7
        saw_y12 = False
        for idx in range(60):
            if idx == 30:
                cmd['augments'].append('aug_reroll')
            self.assertTrue(m._roll_shop_for('P1', free=True))
            if any(slot and slot['serial'] == 'Y12' for slot in cmd['shop']):
                saw_y12 = True
        self.assertTrue(saw_y12)

        # Legacy save compatibility: pool_counts containing only keys '1'..'4'
        legacy_payload = m.to_dict()
        legacy_payload['pool_counts'] = {'1': 18, '2': 15, '3': 12, '4': 9}
        restored = AutoChessMatch.from_dict(legacy_payload)
        self.assertEqual(restored.pool_counts[5], ac_cat.POOL_COUNTS[5])
        self.assertEqual(restored.pool_counts[6], ac_cat.POOL_COUNTS[6])

        r_cmd = restored.commanders['P1']
        r_cmd['units'].append({
            'id': 'u_legacy_y12', 'serial': 'Y12', 'star': 1,
            'location': 'bench', 'bench_idx': 0, 'coord': None, 'stance': 'balanced',
        })
        restored.pool['Y12'] = max(0, restored.pool.get('Y12', 9) - 1)
        ok, msg = restored.sell_unit('P1', 'u_legacy_y12')
        self.assertTrue(ok, msg)
        self.assertIn('6G', msg)

    def test_victory_grants_bonus_xp_total_three_while_loss_gives_two(self):
        from unittest.mock import patch

        # 1. Lobby4 win/loss + level-up carry-over + other_outcomes non-ghost vs ghost
        m = AutoChessMatch(mode='lobby4', seed=77)
        self.assertTrue(m.start_combat()[0])
        for cid in m.commanders:
            m.commanders[cid]['level'] = 1
            m.commanders[cid]['xp'] = 0
        b = next(b for b in m._live_bouts if m.player_id in (b['left_cid'], b['right_cid']))
        left_cid, right_cid = b['left_cid'], b['right_cid']
        ai_bout = next(b for b in m._live_bouts if m.player_id not in (b['left_cid'], b['right_cid']))
        o1, o2 = ai_bout['left_cid'], ai_bout['right_cid']
        self.assertNotIn(m.player_id, (o1, o2))

        # Test: left wins live bout (+1 XP); o1 loses to non-ghost o2 (o2 gets +1 XP, o1 gets 0);
        # plus ghost bout where o1 fights ghost of left_cid and loses -> ghost source left_cid must NOT get extra +1 XP.
        fake_live_out = {
            'winner': 'Y', 'rounds': 4, 'timeout': False,
            'surviving_y': 1, 'surviving_x': 0, 'telemetry': [], 'mvp': None,
        }
        m._live_matchup = {
            'other_outcomes': [
                (o1, left_cid, True, {'winner': 'X', 'rounds': 4, 'timeout': False, 'surviving_y': 0, 'surviving_x': 1}),
            ]
        }
        ai_out = dict(fake_live_out, winner='X', surviving_y=0, surviving_x=1)
        with patch.object(m, '_extract_bout_outcome', side_effect=[
            fake_live_out if bout is b else ai_out for bout in m._live_bouts
        ]):
            m._finalize_round()

        # Immediately after _finalize_round: winners got +1 XP (still Lv.1 since xp_to_next == 2), losers got 0 XP
        self.assertEqual((m.commanders[left_cid]['level'], m.commanders[left_cid]['xp']), (1, 1))
        self.assertEqual((m.commanders[right_cid]['level'], m.commanders[right_cid]['xp']), (1, 0))
        self.assertEqual((m.commanders[o2]['level'], m.commanders[o2]['xp']), (1, 1))
        self.assertEqual((m.commanders[o1]['level'], m.commanders[o1]['xp']), (1, 0))
        if left_cid == m.player_id or right_cid == m.player_id:
            p1_won = (left_cid == m.player_id)
            if p1_won:
                self.assertTrue(any('胜利 (+1G/+1XP)' in ln for ln in m.logs))

        # After next_round (+2 base XP): winners reach Lv.2 with 1 carry-over XP (+3 total); losers reach Lv.2 with 0 XP (+2 total)
        self.assertTrue(m.next_round()[0])
        self.assertEqual((m.commanders[left_cid]['level'], m.commanders[left_cid]['xp']), (2, 1))
        self.assertEqual((m.commanders[right_cid]['level'], m.commanders[right_cid]['xp']), (2, 0))
        self.assertEqual((m.commanders[o2]['level'], m.commanders[o2]['xp']), (2, 1))
        self.assertEqual((m.commanders[o1]['level'], m.commanders[o1]['xp']), (2, 0))

        # 2. PvE victory grants the same XP bonus regardless of the wave's balance.
        pve = AutoChessMatch(mode='pve12', seed=88)
        p1 = pve.commanders[pve.player_id]
        p1['level'] = 2
        p1['xp'] = 4  # Lv.2 needs 6 XP -> +1 on win (5 XP), +2 on next_round -> Lv.3 with 1 carry-over XP
        p1['units'] = [{
            'id': 'u_boss', 'serial': 'Y12', 'star': 3,
            'location': 'board', 'bench_idx': None, 'coord': 'C4', 'stance': 'balanced',
        }]
        ok, msg = pve.start_combat()
        self.assertTrue(ok, msg)
        with patch.object(pve, '_extract_bout_outcome', return_value=fake_live_out):
            pve._finalize_round()
        self.assertTrue(pve.last_round_report['won'])
        self.assertEqual((p1['level'], p1['xp']), (2, 5))
        self.assertTrue(any('胜利 (+1G/+1XP)' in ln for ln in pve.logs))
        self.assertTrue(pve.next_round()[0])
        self.assertEqual((p1['level'], p1['xp']), (3, 1))

    def test_y1_hp_override_applies_only_at_three_stars(self):
        wiki = ac_cat.build_unit_wiki('Y1')
        for star, expected_hp in ((1, 15), (2, 25), (3, 41)):
            with self.subTest(star=star):
                engine = be.FullBattleEngine()
                units = [{'uid': 'y_y1', 'serial': 'Y1', 'star': star}]
                ac_cat.apply_autochess_modifiers(engine, 'Y', units, {})
                self.assertEqual(engine.get_char('y_y1').get_attr('体力上限'), expected_hp)
                self.assertEqual(wiki['star_stats'][str(star)]['hp'], expected_hp)
        self.assertIn('3★ 体力倍率 ×2.75', wiki['tuning_notes'])

    def test_y17_shared_star_scaling_and_monotonicity(self):
        # Verify Y17 1★ unchanged, 2★/3★ strictly monotonic, and global template unmutated.
        snapshots = {}
        for star in (1, 2, 3):
            eng = be.FullBattleEngine()
            y_cfg = [{'uid': 'y_y17', 'serial': 'Y17', 'star': star}]
            x_cfg = [{'uid': 'x_y1', 'serial': 'Y1', 'star': 1}]
            y_u, _ = ac_cat.apply_autochess_modifiers(eng, 'Y', y_cfg, ac_cat.compute_active_synergies(y_cfg))
            x_u, _ = ac_cat.apply_autochess_modifiers(eng, 'X', x_cfg, ac_cat.compute_active_synergies(x_cfg))
            eng.setup_battle(y_u, x_u, arena_preset='autochess_standard', autochess_mode=True)
            ch = eng.get_char('y_y17')
            um = eng._autochess_unit_mods['y_y17']
            guard_sp = next(s for s in ch.spells if s.get('skill_id') == 'Y17-S003')
            guard_val = int(guard_sp['effects'][0]['辅助效果值'])
            snapshots[star] = {
                'hp': ch.get_attr('体力上限'),
                'dmg_pct': um['dmg_pct'],
                'flat_dmg': um['flat_dmg'],
                'flat_dr': um['flat_dr'],
                'leech': um['bloodmoon_leech_pct'],
                'guard_dr': guard_val,
            }

        self.assertEqual(snapshots[1], {
            'hp': 12, 'dmg_pct': 15, 'flat_dmg': 1, 'flat_dr': 0, 'leech': 0, 'guard_dr': -1,
        })
        self.assertEqual(snapshots[2], {
            'hp': 25, 'dmg_pct': 37, 'flat_dmg': 4, 'flat_dr': 1, 'leech': 12, 'guard_dr': -2,
        })
        self.assertEqual(snapshots[3], {
            'hp': 38, 'dmg_pct': 47, 'flat_dmg': 7, 'flat_dr': 2, 'leech': 15, 'guard_dr': -3,
        })
        for key in ('hp', 'dmg_pct', 'flat_dmg', 'flat_dr', 'leech'):
            self.assertLess(snapshots[1][key], snapshots[2][key], key)
            self.assertLess(snapshots[2][key], snapshots[3][key], key)
        self.assertGreater(snapshots[1]['guard_dr'], snapshots[2]['guard_dr'])
        self.assertGreater(snapshots[2]['guard_dr'], snapshots[3]['guard_dr'])

        # Global CHAR_DATA_BY_SERIAL['Y17'] must stay unmutated
        raw_guard = next(s for s in ac_cat.CHAR_DATA_BY_SERIAL['Y17']['spells'] if s.get('skill_id') == 'Y17-S003')
        self.assertEqual(raw_guard['effects'][0]['辅助效果值'], '-1')

        # Wiki star stats & tuning notes reflect the overrides
        wiki = ac_cat.build_unit_wiki('Y17')
        self.assertEqual(wiki['star_stats']['1']['hp'], 12)
        self.assertEqual(wiki['star_stats']['2']['hp'], 25)
        self.assertEqual(wiki['star_stats']['3']['hp'], 38)
        self.assertEqual(wiki['star_stats']['2']['flat_dmg'], 4)
        self.assertEqual(wiki['star_stats']['3']['flat_dmg'], 7)
        self.assertEqual(wiki['star_stats']['2']['flat_dr'], 1)
        self.assertEqual(wiki['star_stats']['3']['flat_dr'], 2)
        self.assertTrue(any('2★ 血律强化' in n for n in wiki['tuning_notes']))
        self.assertTrue(any('3★ 血律强化' in n for n in wiki['tuning_notes']))

    def test_y7_three_star_healing_override_leaves_one_star_unchanged(self):
        # 1★ must stay unchanged; 2★/3★ scale healing and revive ratio monotonically.
        for star, expected_hp_mult, expected_mp_mult, expected_revive in (
            (1, 1.0, 1.0, 0.4),
            (2, 1.65, 1.5, 0.55),
            (3, 2.5, 2.0, 0.75),
        ):
            with self.subTest(star=star):
                eng = be.FullBattleEngine()
                y_cfg = [
                    {'uid': 'y_y7', 'serial': 'Y7', 'star': star},
                    {'uid': 'y_y1', 'serial': 'Y1', 'star': star},
                ]
                x_cfg = [{'uid': 'x_y11', 'serial': 'Y11', 'star': 1}]
                y_u, _ = ac_cat.apply_autochess_modifiers(eng, 'Y', y_cfg, ac_cat.compute_active_synergies(y_cfg))
                x_u, _ = ac_cat.apply_autochess_modifiers(eng, 'X', x_cfg, ac_cat.compute_active_synergies(x_cfg))
                eng.setup_battle(y_u, x_u, arena_preset='autochess_standard', autochess_mode=True)

                um = eng._autochess_unit_mods['y_y7']
                self.assertEqual(um.get('zone_heal_hp_mult', 1.0), expected_hp_mult)
                self.assertEqual(um.get('zone_heal_mp_mult', 1.0), expected_mp_mult)

                revive_sp = next(s for s in eng.load_spells('y_y7') if s.get('skill_id') == 'Y7-S003')
                self.assertAlmostEqual(revive_sp['effects'][0]['复活回复比例'], expected_revive)

                # Verify zone heal actually scales with roll_dice mocked to deterministic 4.
                zone_sp = next(s for s in eng.load_spells('y_y7') if s.get('skill_id') == 'Y7-S002')
                ally = eng.get_char('y_y1')
                eng._set_combat_hp('y_y1', 1)
                ally.set_attr('魔力', 0)
                with patch('combat.battle_engine.roll_dice', return_value=4):
                    eng._execute_spell('y_y7', 'y_y7', zone_sp)
                self.assertEqual(eng._get_combat_hp('y_y1'), 1 + int(4 * expected_hp_mult))
                self.assertEqual(ally.get_attr('魔力'), int(4 * expected_mp_mult))

        # Global CHAR_DATA_BY_SERIAL['Y7'] must remain unmutated.
        raw_revive = next(s for s in ac_cat.CHAR_DATA_BY_SERIAL['Y7']['spells'] if s.get('skill_id') == 'Y7-S003')
        self.assertAlmostEqual(raw_revive['effects'][0]['复活回复比例'], 0.4)

        wiki = ac_cat.build_unit_wiki('Y7')
        self.assertTrue(any('2★' in n and '治愈领域HP回复 ×1.65' in n for n in wiki['tuning_notes']))
        self.assertTrue(any('2★' in n and '返生之花复活生命 55%' in n for n in wiki['tuning_notes']))
        self.assertTrue(any('3★' in n and '治愈领域HP回复 ×2.5' in n for n in wiki['tuning_notes']))
        self.assertTrue(any('3★' in n and '返生之花复活生命 75%' in n for n in wiki['tuning_notes']))

    def test_y6_low_star_buff_scaling_and_classic_isolation(self):
        cases = (
            ('standard', 1, '+1d4', None, None),
            ('standard', 2, '+1d6', '1d6', None),
            ('standard', 3, '+1d6', '1d8+4', '-10'),
            ('half_hs', 1, '+1d6', None, '-5'),
            ('half_hs', 2, '+1d6', '1d4', '-8'),
            ('half_hs', 3, '+1d6', '1d8+4', '-10'),
        )
        for ruleset, star, exp_dmg, exp_shield, exp_veil in cases:
            with self.subTest(ruleset=ruleset, star=star):
                eng = be.FullBattleEngine()
                y_cfg = [
                    {'uid': 'y_y6', 'serial': 'Y6', 'star': star},
                    {'uid': 'y_y1', 'serial': 'Y1', 'star': star},
                ]
                x_cfg = [{'uid': 'x_y11', 'serial': 'Y11', 'star': 1}]
                y_u, _ = ac_cat.apply_autochess_modifiers(eng, 'Y', y_cfg, {}, ruleset=ruleset)
                x_u, _ = ac_cat.apply_autochess_modifiers(eng, 'X', x_cfg, {}, ruleset=ruleset)
                eng.setup_battle(y_u, x_u, arena_preset='autochess_standard', autochess_mode=True)

                spells = {s.get('skill_id'): s for s in eng.load_spells('y_y6')}
                staff = spells['Y6-S004']
                dmg_effs = [e for e in staff['effects'] if e.get('辅助效果') == '伤害骰加值']
                shield_effs = [e for e in staff['effects'] if '护盾值' in e]
                self.assertEqual([e['辅助效果值'] for e in dmg_effs], [exp_dmg])
                if exp_shield is None:
                    self.assertEqual(shield_effs, [])
                else:
                    self.assertEqual([e['护盾值'] for e in shield_effs], [exp_shield])

                effs = eng._get_effects()
                staff_shields = [e for e in effs if e.get('type') == 'shield' and e.get('spellName') == '雪之法杖']
                self.assertEqual(len(staff_shields), 0 if exp_shield is None else 2)
                veil_zones = [e for e in effs if e.get('type') == 'zone' and e.get('spellName') == '雪幕']
                if exp_veil is None:
                    self.assertNotIn('Y6-S002', spells)
                    self.assertEqual(veil_zones, [])
                else:
                    self.assertEqual([z.get('auxVal') for z in veil_zones], [exp_veil])

        # Global CHAR_DATA_BY_SERIAL['Y6'] and classic mode remain untouched.
        raw_spells = {s.get('skill_id'): s for s in ac_cat.CHAR_DATA_BY_SERIAL['Y6']['spells']}
        self.assertEqual(raw_spells['Y6-S004']['effects'][0]['辅助效果值'], '+1d6')
        self.assertEqual(raw_spells['Y6-S004']['effects'][1]['护盾值'], '1d8+4')
        self.assertEqual(raw_spells['Y6-S002']['effects'][0]['辅助效果值'], '-10')

        eng_classic = be.FullBattleEngine()
        cd.load_character_to_engine(eng_classic, copy.deepcopy(cd.XUEREN), 'c_y6')
        cd.load_character_to_engine(eng_classic, copy.deepcopy(ac_cat.CHAR_DATA_BY_SERIAL['Y1']), 'c_x1')
        eng_classic.setup_battle(['c_y6'], ['c_x1'], autochess_mode=False)
        classic_effs = eng_classic._get_effects()
        self.assertTrue(any(e.get('type') == 'shield' and e.get('spellName') == '雪之法杖' for e in classic_effs))
        self.assertTrue(any(e.get('type') == 'zone' and e.get('spellName') == '雪幕' and e.get('auxVal') == '-10'
                            for e in classic_effs))

        wiki_std = ac_cat.build_unit_wiki('Y6', 'standard')
        self.assertEqual(wiki_std['cost'], 4)
        self.assertTrue(any('1★' in n and '+1d4' in n and '不提供护盾' in n for n in wiki_std['tuning_notes']))
        self.assertTrue(any('2★' in n and '1d6' in n and '雪幕未解锁' in n for n in wiki_std['tuning_notes']))
        wiki_hs = ac_cat.build_unit_wiki('Y6', 'half_hs')
        self.assertEqual(wiki_hs['cost'], 5)
        self.assertTrue(any('1★' in n and '不提供护盾' in n and '-5%' in n for n in wiki_hs['tuning_notes']))
        self.assertTrue(any('2★' in n and '1d4' in n and '-8%' in n for n in wiki_hs['tuning_notes']))

    def test_legacy_standard_y6_four_cost_migration(self):
        match = AutoChessMatch(mode='ranked', ruleset='standard', seed=17)
        self.assertEqual(match.pool['Y6'], ac_cat.POOL_COUNTS_8P[4])
        legacy = match.to_dict()
        legacy.pop('standard_y6_four_cost')
        cid = match.player_id
        cmd = legacy['commanders'][cid]
        cmd.update(level=2, shop_locked=True, gold=10)
        cmd['shop'] = [
            {'serial': 'Y6', 'bought': False}, {'serial': 'Y6', 'bought': True}, None, None, None,
        ]
        cmd['units'].extend([
            {'id': 'snow_three', 'serial': 'Y6', 'star': 3, 'location': 'bench', 'bench_idx': 0},
            {'id': 'snow_two', 'serial': 'Y6', 'star': 2, 'location': 'bench', 'bench_idx': 1},
        ])
        legacy['pool']['Y6'] = 6  # Old 3-cost 8P cap (18) minus 12 owned

        restored = AutoChessMatch.from_dict(legacy)
        self.assertEqual(restored.pool['Y6'], 2)  # New 4-cost 8P cap (14) minus 12 owned
        self.assertEqual(restored.commanders[cid]['shop'], [None, *cmd['shop'][1:]])
        self.assertTrue(restored.sell_unit(cid, 'snow_two')[0])
        self.assertEqual(restored.pool['Y6'], 5)
        self.assertEqual(AutoChessMatch.from_dict(restored.to_dict()).pool, restored.pool)

    def test_practice_lobby_variable_player_counts(self):
        expected_hp = {4: 58, 6: 60, 8: 62, 10: 65}
        for count in (4, 6, 8, 10):
            with self.subTest(player_count=count):
                match = AutoChessMatch(mode='lobby4', player_count=count, seed=100 + count)
                self.assertEqual(match.player_count, count)
                self.assertEqual(len(match.commanders), count)
                self.assertEqual(match.commanders['P1']['max_hp'], expected_hp[count])
                self.assertEqual(match.pool_counts, ac_cat.get_pool_counts(count))
                names = [cmd['name'] for cmd in match.commanders.values()]
                self.assertEqual(len(names), len(set(names)))
                pairs = match._pair_lobby_opponents()
                self.assertEqual(len(pairs), count // 2)
                pub = match.to_public_dict()
                self.assertEqual(pub['player_count'], count)
                self.assertEqual(len(pub['commanders']), count)

                saved = match.to_dict()
                self.assertEqual(saved['player_count'], count)
                restored = AutoChessMatch.from_dict(saved)
                self.assertEqual(restored.player_count, count)
                self.assertEqual(restored.pool_counts, ac_cat.get_pool_counts(count))

                # Legacy save without explicit player_count infers from commanders
                legacy = copy.deepcopy(saved)
                legacy.pop('player_count', None)
                legacy_restored = AutoChessMatch.from_dict(legacy)
                self.assertEqual(legacy_restored.player_count, count)

        for bad in (2, 5, 7, 12, True, 'abc'):
            with self.subTest(bad_player_count=bad):
                with self.assertRaises(ValueError):
                    AutoChessMatch(mode='lobby4', player_count=bad, seed=7)

    def test_practice_top_half_account_stats_and_http_validation(self):
        import secrets

        client = backend.app.test_client()
        ac_ui = backend.app.extensions['combat_ui']['autochess']
        store = backend.app.extensions['combat_ui']['store']
        uname = f'prac_{secrets.token_hex(3)}'
        reg = client.post('/api/ui/autochess/auth/register', json={'username': uname, 'password': 'pw_practice_123'})
        self.assertEqual(reg.status_code, 200)
        acc_id = reg.get_json()['account']['id']
        created_mid = None
        try:
            # 6-player lobby: top half is <= 3
            acc = ac_ui.auth.record_match_result(acc_id, placement=3, mode='lobby4', player_count=6)
            self.assertEqual(acc['stats']['top2'], 1)
            acc = ac_ui.auth.record_match_result(acc_id, placement=4, mode='lobby4', player_count=6)
            self.assertEqual(acc['stats']['top2'], 1)

            # 10-player lobby: top half is <= 5
            acc = ac_ui.auth.record_match_result(acc_id, placement=5, mode='lobby4', player_count=10)
            self.assertEqual(acc['stats']['top2'], 2)
            acc = ac_ui.auth.record_match_result(acc_id, placement=6, mode='lobby4', player_count=10)
            self.assertEqual(acc['stats']['top2'], 2)

            bad = client.post('/api/ui/autochess/matches', json={'mode': 'lobby4', 'player_count': 5})
            self.assertEqual(bad.status_code, 400)

            ok = client.post(
                '/api/ui/autochess/matches',
                json={'mode': 'lobby4', 'player_count': 10, 'ruleset': 'half_hs', 'seed': 33},
            )
            self.assertEqual(ok.status_code, 200, ok.get_data(as_text=True))
            match_data = ok.get_json()['match']
            created_mid = match_data['id']
            self.assertEqual(match_data['player_count'], 10)
            self.assertEqual(len(match_data['commanders']), 10)

            listing = client.get('/api/ui/autochess/matches').get_json()['matches']
            row = next((r for r in listing if r['id'] == created_mid), None)
            self.assertIsNotNone(row)
            self.assertEqual(row['player_count'], 10)
        finally:
            if created_mid:
                ac_ui.matches.pop(created_mid, None)
                ac_ui.versions.pop(created_mid, None)
                store.delete('autochess_match', created_mid)
            store.delete('autochess_account', acc_id)


if __name__ == '__main__':
    unittest.main()
