"""Decision/execution, information boundaries, reproducibility and calibration."""

import copy
import importlib.util
import json
from pathlib import Path
import random
import tempfile
import unittest
from unittest.mock import patch

from ai import ai_policy as policy
from ai.v2 import ai_combat as combat
from ai.v2 import commander_planner as planner
from ai.v2.ai_environment import CommanderEnvironment
from ai.legacy import ai_trainer as trainer
from ai.v2.ai_model import FEATURE_SIZE, FEATURE_VERSION, predict, validate_model
from autochess.autochess_ai import RANKED_AI_ARCHETYPES, build_ranked_ai_profile, run_commander_prep
from autochess.autochess_catalog import CHAR_DATA_BY_SERIAL
from autochess.autochess_match import AutoChessMatch
from combat.battle_engine import FullBattleEngine
from catalog.characters_data import load_character_to_engine
from ai.v2.commander_planner import (
    commander_observation,
    choose_commander_action,
    preview_action,
    sample_shop,
    select_board,
)


def engine():
    eng = FullBattleEngine()
    for uid, serial in [('actor', 'Y2'), ('strong', 'Y1'), ('weak', 'Y3')]:
        load_character_to_engine(eng, copy.deepcopy(CHAR_DATA_BY_SERIAL[serial]), uid)
    eng._rng = random.Random(101)
    eng.setup_battle(['actor'], ['strong', 'weak'], '10x10')
    state = eng._get_state()
    state['activeIndex'] = next(
        i for i, e in enumerate(eng._get_initiative()) if e['userId'] == 'actor'
    )
    eng._set_state(state)
    eng._ai_config = {'combat_policy': 'heuristic-v2'}
    return eng


class AiContractTests(unittest.TestCase):
    def test_offline_combat_stall_is_truncated_without_fake_settlement(self):
        match = AutoChessMatch(seed=1)
        match.phase = 'combat'
        match._live_bouts = [{}]
        match._ai_capture_replay = False
        match._ai_max_combat_batches = 2
        with patch.object(match, 'step_combat') as advance:
            ok, message = match.resolve_combat()
        self.assertFalse(ok)
        self.assertEqual(advance.call_count, 2)
        self.assertTrue(match._ai_combat_truncated)
        self.assertEqual(match.phase, 'combat')
        self.assertIsNone(match.winner_id)

    def test_annotated_dice_estimates_do_not_roll(self):
        from combat.battle_engine import avg_damage, max_damage, roll_dice

        with patch('random.randint', side_effect=AssertionError('estimates must not roll')):
            self.assertEqual(avg_damage('2d6 + 1 贯穿'), 8)
            self.assertEqual(max_damage('2d6 + 1 贯穿'), 13)
            self.assertEqual(avg_damage('1d4 / 0'), 2.5)
        self.assertEqual(roll_dice('2d6 + 1 贯穿', rng=random.Random(37)), 7)

    def test_v2_targets_the_ally_that_can_use_single_target_healing(self):
        from ai.legacy.ai_tactics import _support_spell_candidates, _team_allies

        eng = engine()
        initiative = eng._get_initiative()
        next(row for row in initiative if row['userId'] == 'strong')['team'] = 'Y'
        eng._set_initiative(initiative)
        eng._set_combat_hp('strong', 1)
        eng._set_combat_hp('actor', eng.get_char('actor').get_attr('体力上限'))
        heal = {'type': 3, '客体': 12, '回复hp': '10'}
        candidates = dict(
            _support_spell_candidates(
                eng, 'actor', _team_allies(eng, 'actor'), eng._enemy_target_entries('actor'), [heal]
            )
        )
        self.assertGreater(candidates['strong'], 0)
        self.assertNotIn('actor', candidates)

    def test_small_search_budget_caps_simulated_actions(self):
        eng = engine()
        with patch.object(combat, 'step', wraps=combat.step) as simulated_step:
            combat.choose_combat_action(
                eng, 'actor', dict(combat_policy='search-v2', search_nodes=1)
            )
        self.assertEqual(simulated_step.call_count, 1)

    def test_config_validation_and_legacy_restore(self):
        for bad in (
            {'strength': True},
            {'strength': float('nan')},
            {'search_ms': -1},
            {'combat_policy': 'unknown'},
            {'extra': 1},
            {'style': 'unknown'},
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                policy.normalize_ai_config(bad)
        match = AutoChessMatch(ai_config={'strength': 73, 'combat_policy': 'search-v2'}, seed=7)
        restored = AutoChessMatch.from_dict(json.loads(json.dumps(match.to_dict())))
        self.assertEqual(match.ai_config, restored.ai_config)
        old = match.to_dict()
        old.pop('ai_config')
        self.assertEqual(AutoChessMatch.from_dict(old).ai_config['commander_policy'], 'legacy')

    def test_classic_action_target_survives_to_execution(self):
        eng = engine()
        eng._set_combat_hp('weak', 1)
        action = policy.action_from_key(eng, 'actor', 'BASIC_ATTACK__T0')
        self.assertEqual(action.target_id, 'weak')
        with patch.object(eng, '_coc7_attack', return_value=(None, None, [])) as attack:
            policy.step(eng, 'actor', action)
        self.assertEqual(attack.call_args.args[1], 'weak')
        self.assertEqual(eng._get_my_actions('actor')['主动'], 1)
        self.assertIsNone(eng._autochess_pending_target)

    def test_rejected_action_never_charges_or_leaks_target(self):
        eng = engine()
        before = dict(eng._get_my_actions('actor'))
        result = policy.step(eng, 'actor', policy.BattleAction('.unknown', target_id='weak'))
        self.assertFalse(result.committed)
        self.assertEqual(before, eng._get_my_actions('actor'))
        self.assertIsNone(eng._autochess_pending_target)

    def test_stable_skill_id_resolves_new_slot(self):
        eng = engine()
        action = policy.BattleAction.from_command(eng, 'actor', '.s1', 'weak')
        self.assertTrue(action.skill_id)
        spells = copy.deepcopy(eng.load_spells('actor'))
        spells[0]['index'] = 9
        with (
            patch.object(eng, 'load_spells', return_value=spells),
            patch.object(eng, '_execute_ai_command', return_value='ok') as execute,
        ):
            policy.execute_battle_action(eng, 'actor', action)
        self.assertEqual(execute.call_args.args[1], '.s9')

    def test_simulation_cannot_advance_live_randomness_or_hp(self):
        eng = engine()
        before = (copy.deepcopy(eng.storage), eng._rng.getstate())
        clone = policy.fork_for_simulation(eng, 99)
        other = policy.fork_for_simulation(eng, 99)
        self.assertEqual(clone._rng.random(), other._rng.random())
        clone._set_combat_hp('weak', 0)
        clone._rng.random()
        self.assertEqual(before, (eng.storage, eng._rng.getstate()))

    def test_combat_observation_excludes_random_state(self):
        eng = engine()
        observation = policy.battle_observation(eng, 'actor')
        eng._rng = random.Random(987)
        self.assertEqual(observation, policy.battle_observation(eng, 'actor'))

    def test_search_budget_zero_falls_back_without_mutating_battle(self):
        eng = engine()
        before = copy.deepcopy(eng.storage), eng._rng.getstate()
        result = combat.choose_combat_action(
            eng, 'actor', {'combat_policy': 'search-v2', 'search_ms': 0}
        )
        self.assertTrue(result.action.command)
        self.assertEqual(result.simulations, 0)
        self.assertEqual(before, (eng.storage, eng._rng.getstate()))

    def test_fixed_node_search_is_repeatable_and_does_not_change_live_rng(self):
        first = engine()
        second = engine()
        before = first._rng.getstate()
        a = combat.choose_combat_action(
            first, 'actor', {'combat_policy': 'search-v2', 'search_nodes': 16}
        )
        b = combat.choose_combat_action(
            second, 'actor', {'combat_policy': 'search-v2', 'search_nodes': 16}
        )
        self.assertEqual(a.action, b.action)
        self.assertEqual(a.score, b.score)
        self.assertGreater(a.simulations, 0)
        self.assertEqual(before, first._rng.getstate())

    def test_round_change_resets_movement_once(self):
        eng = engine()
        policy.sync_decision_context(eng, 'actor')
        eng._moved_this_turn = {'actor'}
        policy.sync_decision_context(eng, 'actor')
        self.assertIn('actor', eng._moved_this_turn)
        state = eng._get_state()
        state['round'] += 1
        eng._set_state(state)
        policy.sync_decision_context(eng, 'actor')
        self.assertNotIn('actor', eng._moved_this_turn)

    def test_worker_policy_is_used_with_exploration_off(self):
        eng = engine()
        state = (1, 2)
        with (
            patch.object(trainer, '_ROLLOUT_POLICY', {'solo': {'Y2': {(state, 'good'): 50}}}),
            patch.object(trainer, '_ROLLOUT_EPSILON', 0),
        ):
            for _ in range(10):
                self.assertEqual(
                    trainer._rollout_choice(eng, 'solo', 'Y2', state, [('bad', ''), ('good', '')])[
                        0
                    ],
                    'good',
                )

    def test_out_of_turn_action_is_rejected(self):
        eng = engine()
        result = policy.step(eng, 'weak', policy.BattleAction('.s0', target_id='actor'))
        self.assertFalse(result.committed)
        self.assertEqual(result.reason, 'not_actor')

    def test_zone_and_mixed_summon_preflights_mask_rejected_casts(self):
        from ai.legacy.ai_tactics import _can_cast_spell

        for serial, index, effect in [
            (
                'Y7',
                2,
                dict(type='zone', spellName='治愈领域', sourceUserId='actor', remainingRounds=2),
            ),
            ('Y16', 2, None),
        ]:
            eng = engine()
            load_character_to_engine(eng, copy.deepcopy(CHAR_DATA_BY_SERIAL[serial]), 'actor')
            spell = next(s for s in eng.load_spells('actor') if s['index'] == index)
            if effect:
                eng._set_effects(eng._get_effects() + [effect])
                self.assertIsNone(
                    _can_cast_spell(eng, 'actor', spell, {'主动': 2, '附加': 3}, set())
                )
            else:
                with patch.object(eng, '_get_summon_quota', return_value=(0, 'quota')):
                    self.assertIsNone(
                        _can_cast_spell(eng, 'actor', spell, {'主动': 2, '附加': 3}, set())
                    )

    def test_hidden_attack_rank_does_not_change_reaction_values(self):
        from ai.v2.ai_reactions import reaction_values, rank_distribution

        eng = engine()
        self.assertAlmostEqual(sum(p for _, p in rank_distribution(65, 2)), 1.0)
        a = reaction_values(eng, 'strong', 'actor', atk_rank=4, restim_mode=1)
        b = reaction_values(eng, 'strong', 'actor', atk_rank=-2, restim_mode=1)
        self.assertEqual(a, b)
        self.assertGreater(
            dict(rank_distribution(65, 2)).get(4, 0), dict(rank_distribution(65, -2)).get(4, 0)
        )

    def test_uncertified_calibration_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'curve.json'
            path.write_text(
                json.dumps(
                    dict(
                        version=policy.AI_VERSION,
                        engine_fingerprint=policy.engine_fingerprint(),
                        rulesets={'standard': {'status': 'unvalidated'}},
                    )
                )
            )
            with self.assertRaisesRegex(ValueError, '独立评测'):
                policy.calibrated_strength(path, 'standard', 50)

    def test_certified_curve_maps_to_measured_anchor(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'curve.json'
            path.write_text(
                json.dumps(
                    dict(
                        version=policy.AI_VERSION,
                        engine_fingerprint=policy.engine_fingerprint(),
                        policy_fingerprint=policy.calibration_policy_fingerprint(),
                        rulesets={
                            'standard': {
                                'status': 'validated',
                                'anchors': [
                                    dict(strength=10, rating=1000),
                                    dict(strength=90, rating=1400),
                                ],
                            }
                        },
                    )
                )
            )
            self.assertEqual(policy.calibrated_strength(path, 'standard', 100), 90)

    def test_curve_rejects_changed_policy_budget_or_model(self):
        with tempfile.TemporaryDirectory() as folder:
            model = Path(folder) / 'model.json'
            model.write_text('{"checkpoint": 1}')
            config = dict(
                commander_policy='network-v2', commander_model_path=str(model), commander_ms=0
            )
            path = Path(folder) / 'curve.json'
            path.write_text(
                json.dumps(
                    dict(
                        version=policy.AI_VERSION,
                        engine_fingerprint=policy.engine_fingerprint(),
                        policy_fingerprint=policy.calibration_policy_fingerprint(config),
                        rulesets={
                            'standard': dict(
                                status='validated',
                                anchors=[
                                    dict(strength=0, rating=1000),
                                    dict(strength=100, rating=1500),
                                ],
                            )
                        },
                    )
                )
            )
            self.assertEqual(
                policy.calibrated_strength(path, 'standard', 100, dict(config, commander_ms=0.0)),
                100,
            )
            for changed in (
                dict(commander_ms=200),
                dict(combat_policy='legacy'),
                dict(style='econ'),
            ):
                with (
                    self.subTest(changed=changed),
                    self.assertRaisesRegex(ValueError, '难度标定与当前'),
                ):
                    policy.calibrated_strength(path, 'standard', 50, dict(config, **changed))
            for environment in (dict(mode='lobby4'), dict(arena_preset='autochess_compact')):
                with (
                    self.subTest(environment=environment),
                    self.assertRaisesRegex(ValueError, '难度标定与当前'),
                ):
                    policy.calibrated_strength(path, 'standard', 50, config, **environment)
            model.write_text('{"checkpoint": 2}')
            with self.assertRaisesRegex(ValueError, '难度标定与当前'):
                policy.calibrated_strength(path, 'standard', 50, config)

    def test_fingerprint_tracks_rules_settings_but_ignores_log_settings(self):
        from config.combat_settings import snapshot, settings_scope

        settings = snapshot()
        original = policy.engine_fingerprint()
        with settings_scope(dict(settings, AI_HEAL_HP_THRESHOLD=0.91)):
            self.assertNotEqual(policy.engine_fingerprint(), original)
        with settings_scope(dict(settings, CONSOLE_LOG_LEVEL=50)):
            self.assertEqual(policy.engine_fingerprint(), original)

    def test_curve_rejects_nonfinite_or_reversed_anchors(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'curve.json'
            for strength, rating in (
                (101, 1500),
                (-1, 1500),
                (100, float('nan')),
                (100, float('inf')),
                (0, 1500),
            ):
                path.write_text(
                    json.dumps(
                        dict(
                            version=policy.AI_VERSION,
                            engine_fingerprint=policy.engine_fingerprint(),
                            policy_fingerprint=policy.calibration_policy_fingerprint(),
                            rulesets={
                                'standard': dict(
                                    status='validated',
                                    anchors=[
                                        dict(strength=10, rating=1000),
                                        dict(strength=strength, rating=rating),
                                    ],
                                )
                            },
                        )
                    )
                )
                with self.subTest(strength=strength, rating=rating), self.assertRaises(ValueError):
                    policy.calibrated_strength(path, 'standard', 50)

    def test_model_inference_and_version_rejection(self):
        layer = dict(
            w1=[[0.0] * 2 for _ in range(FEATURE_SIZE)], b1=[0.0, 0.0], w2=[1.0, 1.0], b2=0.25
        )
        model = dict(
            feature_version=FEATURE_VERSION,
            input_size=FEATURE_SIZE,
            domains=['classic'],
            actor=layer,
            critic=layer,
        )
        validate_model(model, 'classic')
        self.assertEqual(predict(model, [0.0] * FEATURE_SIZE), 0.25)
        with self.assertRaises(ValueError):
            validate_model(model, 'commander')
        model['actor']['b2'] = float('nan')
        with self.assertRaises(ValueError):
            validate_model(model)


class CommanderPlanningTests(unittest.TestCase):
    def test_asset_value_uses_actual_sale_refund_and_does_not_count_for_interest(self):
        match = AutoChessMatch(seed=42)
        cmd = match.commanders['P1']
        cmd['units'] = [dict(id='reserve', serial='Y1', star=2, location='bench')]
        cmd['gold'] = 9
        obs = commander_observation(match, 'P1')
        before = planner.value_parts(obs, obs['own'])
        self.assertTrue(match.sell_unit('P1', 'reserve')[0])
        self.assertEqual(before['assets'], (cmd['gold'] - 9) * planner.GOLD_VALUE)
        self.assertEqual(before['cash'], 9 * planner.GOLD_VALUE)

    def test_pair_and_two_star_progress_use_future_shop_opportunities(self):
        obs = commander_observation(AutoChessMatch(seed=42), 'P1')
        state = obs['own']
        state.update(gold=30, level=2)
        state['units'] = [dict(id='one', serial='Y1', star=1, location='board')]
        with patch.object(planner, '_sample_serials', return_value=['Y1']):
            single = planner.value_parts(obs, state, seed=42)['development']
            state['units'].append(dict(id='two', serial='Y1', star=1, location='board'))
            pair = planner.value_parts(obs, state, seed=42)['development']
            state['units'] = [dict(id='one', serial='Y1', star=2, location='board')]
            two_star = planner.value_parts(obs, state, seed=42)['development']
            state['units'].append(dict(id='two', serial='Y1', star=1, location='board'))
            two_star_with_copy = planner.value_parts(obs, state, seed=42)['development']
        self.assertGreater(pair, single)
        self.assertGreater(single, 0)
        self.assertGreater(two_star_with_copy, two_star)

    def test_xp_has_no_flat_reward_and_can_plan_a_full_population_upgrade(self):
        obs = commander_observation(AutoChessMatch(seed=42), 'P1')
        state = obs['own']
        state.update(gold=32, level=5, xp=0, shop=[None] * 5)
        state['units'] = [
            dict(id=str(i), serial=serial, star=1, location='board')
            for i, serial in enumerate(('Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7'))
        ]
        step = preview_action(obs, ('xp', None))
        self.assertEqual(step['level'], state['level'])
        self.assertLess(planner.state_value(obs, step), planner.state_value(obs))
        decision = choose_commander_action(obs, {'strength': 100})
        row = next(r for r in decision['rows'] if r['action'] == ('xp', None))
        self.assertEqual(row['plan_length'], 6)
        self.assertGreater(
            row['score'], next(r['score'] for r in decision['rows'] if r['action'] == ('end', None))
        )

    def test_lock_requires_a_better_forecast_even_at_low_strength(self):
        obs = commander_observation(AutoChessMatch(seed=42), 'P1')
        state = obs['own']
        state.update(gold=0, level=2, shop=[None] * 5)
        for strength in (0, 60, 100):
            decision = choose_commander_action(obs, {'strength': strength})
            self.assertEqual([row['action'][0] for row in decision['rows']], ['end'])
        state['units'] = [
            dict(id=str(i), serial=serial, star=1, location='board')
            for i, serial in enumerate(('Y1', 'Y1', 'Y11', 'Y7'))
        ]
        state['shop'][0] = dict(serial='Y1', bought=False)
        with patch.object(planner, 'sample_shop', return_value=[None] * 5):
            decision = choose_commander_action(obs, {'strength': 100})
        self.assertEqual(decision['action'], ('lock', None))
        self.assertGreater(decision['lock_gain'], 0)

    def test_buy_uses_the_same_continuation_for_board_score_and_forecast(self):
        obs = commander_observation(AutoChessMatch(seed=42), 'P1')
        state = obs['own']
        state.update(
            gold=20,
            level=2,
            xp=0,
            units=[],
            shop=[dict(serial=s, bought=False) for s in ('Y1', 'Y2')] + [None] * 3,
        )
        with patch.object(planner, '_forecast', wraps=planner._forecast) as forecast:
            decision = choose_commander_action(
                obs, {'strength': 100}, excluded={('xp', None), ('reroll', None), ('lock', None)}
            )
        buy = next(row for row in decision['rows'] if row['action'] == ('buy', 0))
        leaf = forecast.call_args_list[1].args[1]
        self.assertEqual({u['serial'] for u in leaf['units']}, {'Y1', 'Y2'})
        self.assertEqual(buy['plan_length'], 2)
        self.assertAlmostEqual(
            buy['breakdown']['combat'], 0.8 * planner.value_parts(obs, leaf)['combat']
        )

    def test_reversal_is_filtered_until_a_real_refresh(self):
        match = AutoChessMatch(seed=42)
        cmd = match.commanders['P1']
        cmd['gold'] = 20
        cmd['units'] = [
            dict(id=str(i), serial=s, star=2, location='board', coord=c)
            for i, (s, c) in enumerate((('Y1', 'A1'), ('Y2', 'A2')))
        ]
        cmd['shop'] = [dict(serial='Y8', bought=False)] + [None] * 4
        ctx = planner.PrepContext.start(commander_observation(match, 'P1'))
        self.assertTrue(planner.execute_prep_action(match, 'P1', ('buy', 0), ctx))
        uid = next(iter(ctx.recent_purchases))

        def rows():
            obs = commander_observation(match, 'P1')
            return {
                r['action']
                for r in choose_commander_action(obs, {'strength': 100}, context=ctx)['rows']
            }

        self.assertNotIn(('sell', uid), rows())
        self.assertTrue(planner.execute_prep_action(match, 'P1', ('reroll', None), ctx))
        self.assertFalse(ctx.recent_purchases)
        self.assertIn(('sell', uid), rows())

    def test_lethal_loss_probability_distinguishes_real_board_improvements(self):
        obs = commander_observation(AutoChessMatch(seed=42), 'P1')
        state = obs['own']
        state.update(hp=2, gold=5, shop=[dict(serial='Y1', bought=False)] + [None] * 4)
        obs['opponents'] = [dict(units=[dict(serial='Y2', star=1)], augments=[], hp=30)]
        decision = choose_commander_action(obs, {'strength': 100})
        rows = {row['action']: row for row in decision['rows']}
        self.assertLess(
            rows['buy', 0]['elimination_probability'], rows['end', None]['elimination_probability']
        )
        self.assertGreater(rows['buy', 0]['score'], rows['end', None]['score'])

    def test_training_ends_prep_on_lock_and_applies_action_64_before_settlement(self):
        for action in (('lock', None), ('xp', None)):
            with self.subTest(action=action):
                env = CommanderEnvironment(mode='lobby4')
                env.reset(42)
                cmd = env.match.commanders[env.seat]
                cmd['gold'] = 5
                env.rows = [dict(action=action)]
                if action[0] == 'xp':
                    env.prep_context.executed = [('buy', 0)] * 63

                def settle():
                    if action[0] == 'xp':
                        self.assertEqual(cmd['gold'], 1)
                    else:
                        self.assertTrue(cmd['shop_locked'])
                    cmd['placement'] = 1
                    env.match.phase = 'finished'
                    return True, ''

                with patch.object(env.match, 'resolve_combat', side_effect=settle):
                    self.assertTrue(env.transition(0)[2])

    def test_offline_round_preserves_outcomes_without_replay(self):
        live = AutoChessMatch(seed=1108, ai_config={'commander_ms': 0})
        offline = AutoChessMatch.from_dict(live.to_dict())
        offline._ai_capture_replay = False
        self.assertTrue(live.resolve_combat()[0])
        self.assertTrue(offline.resolve_combat()[0])
        self.assertEqual(live.commanders, offline.commanders)
        self.assertEqual(live.round_reports, offline.round_reports)
        self.assertEqual(live._rng.getstate(), offline._rng.getstate())
        self.assertTrue(live.combat_frames)
        self.assertFalse(offline.combat_frames)

    def test_all_styles_share_combat_intelligence(self):
        profiles = [
            build_ranked_ai_profile(tier, arch)
            for tier in policy.TIER_STRENGTH
            for arch in RANKED_AI_ARCHETYPES
        ]
        self.assertTrue(all(p['tactics_profile'] == policy.SHARED_TACTICS for p in profiles))
        self.assertEqual({p['strength'] for p in profiles}, set(policy.TIER_STRENGTH.values()))
        self.assertEqual({p['band'] for p in profiles}, {'mid'})

    def test_hidden_shops_benches_pool_rng_do_not_change_decision(self):
        match = AutoChessMatch(seed=14)
        first = commander_observation(match, 'P1')
        decision = choose_commander_action(first, {'strength': 80})
        match._rng = random.Random(1234)
        match.pool = {s: 0 for s in match.pool}
        for cid, cmd in match.commanders.items():
            if cid != 'P1':
                cmd['shop'] = []
                cmd['units'].append(dict(id='secret', serial='Y17', star=3, location='bench'))
        second = commander_observation(match, 'P1')
        self.assertEqual(first, second)
        other = choose_commander_action(second, {'strength': 80})
        self.assertEqual(decision['action'], other['action'])
        self.assertEqual(decision['score'], other['score'])
        self.assertEqual(
            sample_shop(first, first['own'], random.Random(12)),
            sample_shop(second, second['own'], random.Random(12)),
        )

    def test_planning_does_not_mutate_match_or_rng(self):
        match = AutoChessMatch(seed=31)
        before = match.to_dict()
        choose_commander_action(commander_observation(match, 'P1'), {'strength': 100})
        self.assertEqual(before, match.to_dict())

    def test_purchase_not_limited_by_reroll_cap(self):
        match = AutoChessMatch(seed=7, ai_config={'commander_policy': 'legacy'})
        cmd = match.commanders['P2']
        cmd['gold'] = 40
        cmd['shop'] = [dict(serial='Y1', bought=False) for _ in range(5)]
        cmd['ai_profile'] = dict(
            reroll_cap=0,
            interest_floor=0,
            level_discipline=0.01,
            pair_bonus_scale=1,
            shop_noise=0,
            board_synergy_opt=0,
        )
        with patch.object(match, 'buy_xp', return_value=False):
            run_commander_prep(match, 'P2')
        self.assertEqual(sum(s['bought'] for s in cmd['shop']), 5)

    def test_buy_preview_matches_real_merge_and_gold(self):
        match = AutoChessMatch(seed=12)
        cmd = match.commanders['P1']
        cmd['gold'] = 20
        cmd['units'] = [
            dict(
                id=f'u{i}',
                serial='Y1',
                star=1,
                location='bench',
                bench_idx=i,
                coord=None,
                stance='balanced',
            )
            for i in range(2)
        ]
        cmd['shop'][0] = dict(serial='Y1', bought=False)
        observation = commander_observation(match, 'P1')
        preview = preview_action(observation, ('buy', 0))
        self.assertTrue(match.buy_unit('P1', 0)[0])
        self.assertEqual(preview['gold'], cmd['gold'])
        self.assertEqual(
            [(u['serial'], u['star']) for u in preview['units']],
            [(u['serial'], u['star']) for u in cmd['units']],
        )

    def test_planning_branches_keep_parent_units_and_shop_after_a_merge(self):
        obs = commander_observation(AutoChessMatch(seed=42), 'P1')
        own = obs['own']
        own['gold'] = 20
        own['units'] = [dict(id='a', serial='Y1', star=1, location='board')]
        own['shop'] = [dict(serial='Y1', bought=False) for _ in range(2)]
        before = copy.deepcopy(own)
        parent = planner._preview_action(obs, ('buy', 0))
        merged = planner._preview_action(obs, ('buy', 1), state=parent)
        sibling = planner._preview_action(obs, ('sell', 'a'), state=parent)
        self.assertEqual(own, before)
        self.assertEqual([u['star'] for u in parent['units']], [1, 1])
        self.assertFalse(parent['shop'][1]['bought'])
        self.assertEqual([u['star'] for u in merged['units']], [2])
        self.assertEqual([u['star'] for u in sibling['units']], [1])

    def test_highest_strength_has_no_deliberate_regret(self):
        decision = choose_commander_action(
            commander_observation(AutoChessMatch(seed=11), 'P1'), {'strength': 100}
        )
        self.assertEqual(decision['regret'], 0)
        self.assertEqual(decision['score'], max(r['score'] for r in decision['rows']))

    def test_strength_never_increases_regret_for_the_same_observation(self):
        for seed in range(16):
            match = AutoChessMatch(seed=seed)
            match.commanders['P1']['gold'] = 18
            observation = commander_observation(match, 'P1')
            scores = [
                choose_commander_action(observation, {'strength': strength})['score']
                for strength in range(0, 101, 10)
            ]
            self.assertEqual(scores, sorted(scores), seed)

    def test_public_payload_hides_server_model_paths(self):
        match = AutoChessMatch(seed=8, ai_config={'model_path': '/private/model.json'})
        self.assertNotIn('/private', json.dumps(match.to_public_dict()))

    def test_lineup_can_select_low_cost_support_over_cost_order(self):
        units = [
            dict(id=str(i), serial=s, star=1, location='bench')
            for i, s in enumerate(['Y1', 'Y2', 'Y7', 'Y12', 'Y4'])
        ]
        result = select_board(units, 3, 'standard')
        self.assertEqual(len(result), 3)
        self.assertEqual(len({u['id'] for u in result}), 3)


class AiStatisticsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(__file__).resolve().parents[2] / 'scripts/analysis/evaluate_ai_v2.py'
        spec = importlib.util.spec_from_file_location('ai_eval_test', path)
        cls.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.module)

    def test_candidate_reaction_policy_is_set_before_opening_opponent_turn(self):
        from ai.v2.ai_environment import CombatEnvironment

        env = CombatEnvironment('classic', size=1, side='X', candidate_policy='legacy')
        opening_policies = []

        def capture_opening():
            opening_policies.append(env.engine._combat_team_policies['X'])
            env.done = True

        with patch.object(env, '_advance', side_effect=capture_opening):
            env.reset(11)
        self.assertEqual(opening_policies, ['legacy'])

    def test_small_samples_do_not_claim_promotion(self):
        interval = self.module.bounded_interval([1.0, 1.0])
        self.assertLess(interval['low'], 0.5)
        self.assertEqual(interval['independent_blocks'], 2)

    def test_reported_interval_allocates_error_to_both_tails(self):
        interval = self.module.bounded_interval([0.5] * 100)
        self.assertAlmostEqual(interval['low'], 0.39671991, places=7)
        self.assertAlmostEqual(interval['high'], 0.60328009, places=7)

    def test_plackett_luce_identifies_full_ranking_order(self):
        scores = self.module.fit_plackett_luce([['a', 'b', 'c']] * 30)
        self.assertGreater(scores['a'], scores['b'])
        self.assertGreater(scores['b'], scores['c'])


class AiV2RevisionTests(unittest.TestCase):
    def test_target_score_discounts_lethal_reward_by_hit_probability(self):
        from ai.legacy.ai_tactics import DEFAULT_TACTICS_WEIGHTS, _enemy_target_score

        eng = engine()
        eng._set_combat_hp('weak', 10)
        enemy = next(e for e in eng._enemy_target_entries('actor') if e['userId'] == 'weak')
        weights = dict(DEFAULT_TACTICS_WEIGHTS)
        low_hit_lethal = _enemy_target_score(eng, 'actor', enemy, 10.0, 0.1, weights)
        high_hit_nonlethal = _enemy_target_score(eng, 'actor', enemy, 9.0, 0.95, weights)
        self.assertGreater(high_hit_nonlethal, low_hit_lethal)

    def test_target_score_has_no_free_threat_when_damage_is_zero(self):
        from ai.legacy.ai_tactics import DEFAULT_TACTICS_WEIGHTS, _enemy_target_score

        eng = engine()
        eng._set_combat_hp('weak', 40)
        enemy = next(e for e in eng._enemy_target_entries('actor') if e['userId'] == 'weak')
        weights = dict(DEFAULT_TACTICS_WEIGHTS)
        zero = _enemy_target_score(eng, 'actor', enemy, 0.0, 1.0, weights)
        hit = _enemy_target_score(eng, 'actor', enemy, 5.0, 1.0, weights)
        self.assertLess(zero, hit)

    def test_target_score_is_deterministic_and_does_not_roll(self):
        from ai.legacy.ai_tactics import DEFAULT_TACTICS_WEIGHTS, _enemy_target_score

        eng = engine()
        enemy = next(e for e in eng._enemy_target_entries('actor') if e['userId'] == 'weak')
        weights = dict(DEFAULT_TACTICS_WEIGHTS)
        state = eng._rng.getstate()
        first = _enemy_target_score(eng, 'actor', enemy, 7.0, 0.8, weights)
        second = _enemy_target_score(eng, 'actor', enemy, 7.0, 0.8, weights)
        self.assertEqual(first, second)
        self.assertEqual(state, eng._rng.getstate())

    def test_combat_value_prefers_full_health_and_available_actions(self):
        eng = engine()
        full = combat.combat_value(eng, 'Y')
        eng._set_combat_hp('actor', 1)
        wounded = combat.combat_value(eng, 'Y')
        self.assertGreater(full, wounded)
        original_actions = eng._get_my_actions

        def no_actions(uid):
            if uid == 'actor':
                return {'主动': 0, '附加': 0}
            return original_actions(uid)

        with patch.object(eng, '_get_my_actions', side_effect=no_actions):
            spent = combat.combat_value(eng, 'Y')
        self.assertLess(spent, wounded)

    def test_engagement_factor_uses_profile_range_before_generic_range(self):
        eng = engine()
        initiative = eng._get_initiative()
        for row in initiative:
            if row['userId'] == 'actor':
                row['coord'] = 'A1'
            elif row['userId'] in ('strong', 'weak'):
                row['coord'] = 'A8'
        eng._set_initiative(initiative)
        entry = next(row for row in eng._battle_unit_entries() if row['userId'] == 'actor')
        enemies = [row for row in eng._battle_unit_entries() if row['team'] != entry['team']]
        char = eng.get_char('actor')
        with (
            patch.object(eng, '_y14_attack_profile', return_value=(None, 8)),
            patch.object(eng, '_get_attack_range', return_value=2),
            patch.object(eng, '_can_cast_active_skill', return_value=False),
        ):
            in_profile_range = combat._engagement_factor(eng, 'actor', char, entry, enemies)
        with (
            patch.object(eng, '_y14_attack_profile', return_value=None),
            patch.object(eng, '_get_attack_skill', return_value=('剑', 60)),
            patch.object(eng, '_get_attack_range', return_value=2),
            patch.object(eng, '_can_cast_active_skill', return_value=False),
            patch.object(eng, '_can_reach_attack_range', return_value=True),
        ):
            out_of_range = combat._engagement_factor(eng, 'actor', char, entry, enemies)
        self.assertEqual(in_profile_range, 1.0)
        self.assertLess(out_of_range, 1.0)

    def test_engagement_factor_handles_weapon_switch_and_unreachable_targets(self):
        eng = engine()
        initiative = eng._get_initiative()
        for row in initiative:
            if row['userId'] == 'actor':
                row['coord'] = 'A1'
            elif row['userId'] in ('strong', 'weak'):
                row['coord'] = 'A8'
        eng._set_initiative(initiative)
        entry = next(row for row in eng._battle_unit_entries() if row['userId'] == 'actor')
        enemies = [row for row in eng._battle_unit_entries() if row['team'] != entry['team']]
        char = eng.get_char('actor')

        def ranged_range(*_args, skill_name=None, **_kwargs):
            return 8 if skill_name == '弓术' else 2

        with (
            patch.object(eng, '_y14_attack_profile', return_value=None),
            patch.object(eng, '_get_attack_skill', return_value=('弓术', 60)),
            patch.object(eng, '_get_attack_range', side_effect=ranged_range),
            patch.object(eng, '_can_cast_active_skill', return_value=False),
            patch.object(eng, '_can_reach_attack_range', return_value=True),
        ):
            ranged = combat._engagement_factor(eng, 'actor', char, entry, enemies)
        with (
            patch.object(eng, '_y14_attack_profile', return_value=None),
            patch.object(eng, '_get_attack_skill', return_value=('剑', 60)),
            patch.object(eng, '_get_attack_range', side_effect=ranged_range),
            patch.object(eng, '_can_cast_active_skill', return_value=False),
            patch.object(eng, '_can_reach_attack_range', return_value=False),
        ):
            blocked = combat._engagement_factor(eng, 'actor', char, entry, enemies)
        self.assertEqual(ranged, 1.0)
        self.assertEqual(blocked, 0.5)

    def test_gae_terminal_boundary_and_lambda(self):
        from train_ai_v2 import compute_gae

        def rows():
            return [
                dict(old_value=0.0, reward_shaped=0.0, done=False),
                dict(old_value=0.0, reward_shaped=1.0, done=True),
            ]

        compatible = compute_gae(rows(), 1.0, 1.0)
        self.assertEqual([row['return'] for row in compatible], [1.0, 1.0])
        smoothed = compute_gae(rows(), 1.0, 0.95)
        self.assertAlmostEqual(smoothed[0]['return'], 0.95)
        self.assertAlmostEqual(smoothed[1]['return'], 1.0)
        terminal = compute_gae([dict(old_value=5.0, reward_shaped=1.0, done=True)], 1.0, 0.95)
        self.assertEqual(terminal[0]['return'], 1.0)

    def test_promotion_requires_configured_minimum_blocks(self):
        def block():
            return dict(
                score=1.0,
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                matches=[
                    dict(truncated=False, timeout=False, latencies=[1.0], decisions=10, failures=0)
                ],
            )

        path = Path(__file__).resolve().parents[2] / 'scripts/analysis/evaluate_ai_v2.py'
        spec = importlib.util.spec_from_file_location('ai_eval_gate_test', path)
        eval_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(eval_module)
        short = eval_module.summarize([block() for _ in range(100)], 'combat', min_blocks=120)
        self.assertFalse(short['promotion_passed'])
        enough = eval_module.summarize([block() for _ in range(120)], 'combat', min_blocks=120)
        self.assertTrue(enough['promotion_passed'])

    def test_compare_tool_pairs_blocks_and_rejects_missing_ones(self):
        path = Path(__file__).resolve().parents[2] / 'scripts/analysis/compare_ai_v2.py'
        spec = importlib.util.spec_from_file_location('ai_compare_test', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        before = {
            ('standard', 1): dict(
                domain='autochess',
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                score=0.2,
                matches=[dict(side=side, score=0.2, truncated=False) for side in ('X', 'Y')],
            ),
            ('standard', 2): dict(
                domain='autochess',
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                score=0.5,
                matches=[dict(side=side, score=0.5, truncated=False) for side in ('X', 'Y')],
            ),
            ('standard', 3): dict(
                domain='autochess',
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                score=None,
                matches=[],
            ),
        }
        after = {
            ('standard', 1): dict(
                domain='autochess',
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                score=0.4,
                matches=[dict(side=side, score=0.4, truncated=False) for side in ('X', 'Y')],
            ),
            ('standard', 2): dict(
                domain='autochess',
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                score=0.5,
                matches=[dict(side=side, score=0.5, truncated=False) for side in ('X', 'Y')],
            ),
            ('standard', 3): dict(
                domain='autochess',
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                score=0.5,
                matches=[dict(side=side, score=0.5, truncated=False) for side in ('X', 'Y')],
            ),
            ('standard', 4): dict(
                domain='autochess',
                ruleset='standard',
                size=2,
                preset='p',
                stars=1,
                score=0.5,
                matches=[dict(side=side, score=0.5, truncated=False) for side in ('X', 'Y')],
            ),
        }
        matched, unmatched, invalid = module.pair_blocks(before, after)
        self.assertEqual([key for key, _ in matched], [('standard', 1), ('standard', 2)])
        self.assertIn(['standard', 4], unmatched)
        self.assertIn(['standard', 3], invalid)

    def test_compare_tool_checks_weight_files(self):
        path = Path(__file__).resolve().parents[2] / 'scripts/analysis/compare_ai_v2.py'
        spec = importlib.util.spec_from_file_location('ai_compare_weights_test', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as left, tempfile.TemporaryDirectory() as right:
            for folder in (left, right):
                (Path(folder) / 'source' / 'backend').mkdir(parents=True)
            (Path(left) / 'source/backend/ai_weights.json').write_text('{}', encoding='utf-8')
            (Path(right) / 'source/backend/ai_weights.json').write_text('', encoding='utf-8')
            result = module.compare_weight_files(left, right)
            self.assertFalse(result['ai_weights.json']['equal'])
            self.assertTrue(result['ai_weights_autochess.json']['equal'])
            self.assertTrue(result['ai_weights_autochess.json']['before']['missing'])

    def test_commander_comparison_requires_every_strength_and_eight_valid_seats(self):
        path = Path(__file__).resolve().parents[2] / 'scripts/analysis/compare_ai_v2.py'
        spec = importlib.util.spec_from_file_location('commander_compare_test', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        args = dict(
            kind='commander',
            mode='ranked',
            ruleset='standard',
            strengths='60,100',
            seed=7,
            blocks=1,
            reference_strength=60,
        )
        block = dict(
            baseline=60,
            ruleset='standard',
            score=1.0,
            matches=[dict(seat=seat, placement=1, score=1.0, truncated=False) for seat in range(8)],
        )
        left = {('standard', strength, 7): copy.deepcopy(block) for strength in (60, 100)}
        for (_, strength, _), row in left.items():
            row['strength'] = strength
        self.assertTrue(module.schedule_check({'args': args}, left)['complete'])
        right = copy.deepcopy(left)
        right[('standard', 100, 7)]['matches'][7]['seat'] = 6
        right[('standard', 60, 7)]['matches'][7]['placement'] = 2
        matched, unmatched, invalid = module.pair_blocks(left, right, args)
        self.assertFalse(matched or unmatched)
        self.assertEqual(len(invalid), 2)
        right[('standard', 60, 7)]['matches'][7]['score'] = 6 / 7
        right[('standard', 60, 7)]['score'] = (7 + 6 / 7) / 8
        del right[('standard', 100, 7)]
        self.assertFalse(module.schedule_check({'args': args}, right)['complete'])
        self.assertAlmostEqual(module.pair_blocks(left, right, args)[0][0][1], -1 / 56)


class HttpStructuredTests(unittest.TestCase):
    def test_ai_human_reaction_charges_once_and_preserves_target(self):
        from test_battle_execution import setup, http_module
        from combat import battle_engine as be

        srv = http_module()
        eng = setup(srv.PvPFullBattleEngine)
        eng._player_controllers = {'enemy': ['enemy']}
        eng._ai_config = {'combat_policy': 'heuristic-v2'}
        action = policy.BattleAction.from_command(eng, 'actor', '.s0', 'enemy')
        decision = policy.Decision(action)
        with (
            patch.object(combat, 'choose_combat_action', return_value=decision),
            patch.object(srv, 'roll_d100', return_value=(50, '')),
            patch.object(be, 'roll_d100', return_value=(50, '')),
        ):
            output = srv._run_ai_turns(eng, max_steps=1)
        pending = srv._pending_reactions.pop(eng.group_id)
        self.assertEqual(pending['def_uid'], 'enemy')
        self.assertEqual(eng._get_my_actions('actor')['主动'], 1)
        self.assertTrue(output)
        with (
            patch.object(be, 'roll_d100', return_value=(90, '')),
            patch.object(srv, 'roll_d100', return_value=(90, '')),
        ):
            eng.resolve_reaction(pending, 'dodge')
        self.assertEqual(eng._get_my_actions('actor')['主动'], 1)


if __name__ == '__main__':
    unittest.main()
