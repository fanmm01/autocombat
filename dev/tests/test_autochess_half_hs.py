import copy
import unittest
from collections import Counter
from unittest.mock import patch

from autochess import autochess_catalog as catalog
from autochess.autochess_match import AutoChessMatch
from combat.battle_engine import FullBattleEngine
from catalog.characters_data import SUMMON_TEMPLATES


class AutoChessHalfHsTests(unittest.TestCase):
    def _load_y8_spells(self, star, ruleset):
        engine = FullBattleEngine()
        allies = [{'uid': 'baker', 'serial': 'Y8', 'star': star},
                  {'uid': 'ally', 'serial': 'Y4', 'star': 3}]
        catalog.apply_autochess_modifiers(engine, 'Y', allies, {}, ruleset=ruleset)
        catalog.apply_autochess_modifiers(
            engine, 'X', [{'uid': 'enemy', 'serial': 'Y1'}], {}, ruleset=ruleset)
        engine.setup_battle(['baker', 'ally'], ['enemy'], autochess_mode=True)
        return engine, {s['index']: s for s in engine.load_spells('baker')}

    def test_y8_nerf2_lowers_only_half_hs_two_star_cake_bonus(self):
        catalog.Y8_SCREEN_VARIANT = 'nerf2'
        self.addCleanup(setattr, catalog, 'Y8_SCREEN_VARIANT', 'control')

        half_two = catalog.get_bihami_cake_scaling(2, 'half_hs')
        self.assertEqual(half_two['combat_bonus'], 12)
        self.assertEqual(half_two['combat_rounds'], 2)
        self.assertEqual(half_two['recovery_mult'], 1.0)
        self.assertEqual(catalog.get_bihami_cake_scaling(2, 'standard')['combat_bonus'], 20)
        self.assertIsNone(catalog.get_bihami_cake_scaling(1, 'half_hs'))
        self.assertEqual(catalog.get_bihami_cake_scaling(3, 'half_hs')['combat_bonus'], 25)

    def test_y8_half_hs_one_star_defaults_to_weakened_recovery_feast(self):
        _, spells = self._load_y8_spells(1, 'half_hs')
        self.assertNotIn(7, spells)
        feast = spells[4]
        self.assertTrue(feast['_once_per_battle'])
        self.assertEqual([effect['制造物模板'] for effect in feast['effects']], ['蛋糕HP', '蛋糕MP'])
        for effect in feast['effects']:
            with self.subTest(template=effect['制造物模板']):
                self.assertEqual(effect['制造个数'], 2)
                self.assertEqual(effect['分发自留'], 1)
                self.assertEqual(effect['分发队友每人'], 1)
                self.assertEqual(effect['分发给总数上限'], 3)
                self.assertEqual(effect['分发给总数公式'], {'加': -1, '每人': 1})
                self.assertEqual(effect['分发人数覆盖'], {
                    '1': {'分发自留': 2},
                    '2': {'分发自留': 1, '分发队友每人': 1},
                })
        self.assertEqual(catalog.get_bihami_cake_scaling(2, 'half_hs')['combat_bonus'], 20)

        for star in (2, 3):
            with self.subTest(star=star):
                _, higher_spells = self._load_y8_spells(star, 'half_hs')
                self.assertEqual(higher_spells[4]['effects'][1]['制造个数'], 3)
                self.assertIn(7, higher_spells)

        half_wiki = catalog.build_unit_wiki('Y8', 'half_hs')
        standard_wiki = catalog.build_unit_wiki('Y8', 'standard')
        self.assertTrue(any(note.startswith('1★ 解锁弱化恢复款待') for note in half_wiki['tuning_notes']))
        self.assertTrue(any(note.startswith('2★ 解锁恢复款待和进攻款待') for note in standard_wiki['tuning_notes']))

    def test_bihami_half_hs_cakes_use_the_bakers_tuning_in_battle_and_wiki(self):
        wiki = catalog.build_unit_wiki('Y8', 'half_hs')
        for star in (1, 2, 3):
            with self.subTest(star=star):
                config = catalog.get_bihami_cake_scaling(star, 'half_hs')
                mult = config['recovery_mult'] if config else 1.0
                bonus = config['combat_bonus'] if config else 10
                rounds = config['combat_rounds'] if config else 1
                if star > 1:
                    self.assertLess(mult, catalog.BIHAMI_CAKE_SCALING[star]['recovery_mult'])
                    self.assertTrue(any(
                        note.startswith(f'{star}★ 蛋糕回复 ×{mult:g}，闪避或斗殴 +{bonus}（{rounds} 回合）')
                        for note in wiki['tuning_notes']
                    ))

                eng = FullBattleEngine()
                allies = [{'uid': 'baker', 'serial': 'Y8', 'star': star}, {'uid': 'ally', 'serial': 'Y4', 'star': 3}]
                catalog.apply_autochess_modifiers(eng, 'Y', allies, {}, ruleset='half_hs')
                catalog.apply_autochess_modifiers(eng, 'X', [{'uid': 'enemy', 'serial': 'Y1'}], {}, ruleset='half_hs')
                eng.setup_battle(['baker', 'ally'], ['enemy'], autochess_mode=True)
                eng._set_combat_hp('ally', 10)
                eng.get_char('ally').set_attr('魔力', 0)
                metadata = {'sourceUserId': 'baker', 'sourceTeam': 'Y'}
                eng.add_item_to_inventory('ally', '蛋糕HP', 1, metadata=metadata)
                eng.add_item_to_inventory('ally', '蛋糕MP', 1, metadata=metadata)
                with patch('combat.battle_engine.roll_dice', side_effect=lambda value, **_rng_context: 0 if str(value) == '0' else 10):
                    for item in ('蛋糕HP', '蛋糕MP'):
                        self.assertTrue(eng._eat_cake('ally', 'ally', item_name=item, source='personal')[1])
                self.assertEqual(eng._get_combat_hp('ally'), 10 + int(10 * mult))
                self.assertEqual(eng.get_char('ally').get_attr('魔力'), int(10 * mult))
                buffs = {effect.get('spellName'): effect for effect in eng._get_active_buffs('ally')}
                for item, skill in (('蛋糕HP', '闪避'), ('蛋糕MP', '斗殴')):
                    buff = buffs[f'食用【{item}】']
                    self.assertEqual((buff['skillMod'], buff['remainingRounds']), (f'{skill}+{bonus}', rounds))

    def test_battle_and_wiki_agree_for_every_star(self):
        templates = copy.deepcopy(SUMMON_TEMPLATES)
        snapshots = {}
        for ruleset in catalog.RULESETS:
            snapshots[ruleset] = {}
            for serial in catalog.UNIT_CATALOG:
                wiki = catalog.build_unit_wiki(serial, ruleset)
                snapshots[ruleset][serial] = []
                for star in (1, 2, 3):
                    with self.subTest(ruleset=ruleset, serial=serial, star=star):
                        engine = FullBattleEngine()
                        units = [{'uid': 'unit', 'serial': serial, 'star': star}]
                        catalog.apply_autochess_modifiers(engine, 'Y', units, {}, ruleset=ruleset)
                        char = engine.get_char('unit')
                        self.assertEqual(char.hs_transformed, ruleset == 'half_hs')
                        registry = getattr(engine, '_summon_templates_snapshot', None)
                        if ruleset == 'half_hs':
                            self.assertIsNot(registry, SUMMON_TEMPLATES)
                            self.assertEqual(registry['虚假之月'], templates['虚假之月'])
                            for name, template in templates.items():
                                if not isinstance(template, dict) or template.get('_meta') or name == '虚假之月':
                                    continue
                                for field in ('HP', 'MP', 'shield_block'):
                                    value = template.get(field)
                                    if isinstance(value, (int, float)) and value > 0:
                                        self.assertEqual(registry[name][field], max(1, round(value * 0.5)))
                        else:
                            self.assertIsNone(registry)
                        mods = engine._autochess_unit_mods['unit']
                        stats = {
                            'hp': char.get_attr('体力上限'),
                            'mp': char.get_attr('魔力上限'),
                            'flat_dmg': mods['flat_dmg'],
                            'flat_dr': mods['flat_dr'],
                            'summon_hp_mult': round(mods['summon_hp_mult'], 4),
                            'summon_skill_bonus': mods['summon_skill_bonus'],
                        }
                        for field, value in stats.items():
                            self.assertEqual(value, wiki['star_stats'][str(star)][field])
                        stats.update({key: mods[key] for key in ('dmg_pct', 'bloodmoon_leech_pct')})
                        snapshots[ruleset][serial].append(stats)
                for rows in zip(snapshots[ruleset][serial], snapshots[ruleset][serial][1:]):
                    for field in rows[0]:
                        self.assertLessEqual(rows[0][field], rows[1][field], (ruleset, serial, field))
        self.assertEqual(SUMMON_TEMPLATES, templates)
        self.assertEqual(snapshots['standard']['Y16'][0]['hp'], 14)
        self.assertEqual(snapshots['half_hs']['Y16'][0]['hp'], 50)
        self.assertEqual(snapshots['half_hs']['Y1'][2]['hp'], 267)
        self.assertEqual(snapshots['standard']['Y12'][2]['summon_hp_mult'], 1.4575)
        self.assertEqual(snapshots['half_hs']['Y12'][2]['summon_hp_mult'], 2.65)
        for ruleset in catalog.RULESETS:
            self.assertEqual([row['flat_dmg'] for row in snapshots[ruleset]['Y11']], [0, 1, 4])

    def test_half_hs_shop_prices_pool_combat_and_legacy_save(self):
        match = AutoChessMatch(ruleset='half_hs', seed=10001)
        cid = match.player_id
        commander = match.commanders[cid]
        self.assertEqual(catalog.get_unit_cost(commander['units'][0]['serial'], match.ruleset), 1)
        self.assertEqual(match.pool['Y16'], catalog.POOL_COUNTS[4])
        self.assertEqual(AutoChessMatch(mode='ranked', ruleset='half_hs', seed=7).pool['Y16'],
                         catalog.POOL_COUNTS_8P[4])
        self.assertTrue(all(slot['cost'] <= 2 for slot in match.to_public_dict()['player']['shop'] if slot))
        odds = match._apply_reroll_odds_boost(catalog.get_level_table(match.ruleset)[7]['odds'], 7, match.ruleset)
        self.assertEqual((sum(odds.values()), odds[5], odds[6]), (100, 19, 0))

        commander['gold'] = 10
        commander['shop'][0] = {'serial': 'Y16', 'bought': False}
        self.assertEqual(match.to_public_dict()['player']['shop'][0]['cost'], 4)
        self.assertTrue(match.buy_unit(cid, 0)[0])
        self.assertEqual(commander['gold'], 6)
        unit = next(unit for unit in commander['units'] if unit['serial'] == 'Y16')
        self.assertTrue(match.sell_unit(cid, unit['id'])[0])
        self.assertEqual(commander['gold'], 10)
        self.assertEqual(match.pool['Y16'], catalog.POOL_COUNTS[4])
        data = match.to_dict()
        restored = AutoChessMatch.from_dict(data)
        self.assertEqual(restored.ruleset, 'half_hs')
        self.assertEqual(restored.to_public_dict()['ruleset'], 'half_hs')
        self.assertTrue(restored.resolve_combat()[0])
        self.assertIsNotNone(restored.last_round_report)
        legacy = AutoChessMatch(seed=10001).to_dict()
        legacy.pop('ruleset')
        self.assertEqual(AutoChessMatch.from_dict(legacy).ruleset, 'standard')
        self.assertEqual(AutoChessMatch(mode='pve12', ruleset='half_hs').ruleset, 'standard')

    def test_five_cost_odds_and_legacy_ranked_stock(self):
        five_cost_serials = ('Y6', 'Y12')
        for serial in five_cost_serials:
            self.assertEqual(catalog.get_unit_cost(serial, 'half_hs'), 5)
            self.assertNotEqual(catalog.get_unit_cost(serial, 'standard'), 5)
        for level, five_cost in enumerate((0, 0, 0, 0, 4, 10, 16), 1):
            odds = catalog.get_level_table('half_hs')[level]['odds']
            self.assertEqual((sum(odds.values()), odds[5], odds[6]), (100, five_cost, 0))

        ranked = AutoChessMatch(mode='ranked', ruleset='half_hs', seed=7)
        self.assertEqual(tuple(ranked.pool[serial] for serial in five_cost_serials), (11, 11))
        legacy = ranked.to_dict()
        legacy.pop('half_hs_five_cost')
        legacy.pop('half_hs_five_cost_swap')
        cid = ranked.player_id
        commander = legacy['commanders'][cid]
        commander.update(level=4, gold=10, shop_locked=True)
        commander['shop'][0] = {'serial': 'Y6', 'bought': False}
        commander['units'].extend([
            {'id': 'legacy_three', 'serial': 'Y6', 'star': 3, 'location': 'bench', 'bench_idx': 0},
            {'id': 'legacy_two', 'serial': 'Y6', 'star': 2, 'location': 'bench', 'bench_idx': 1},
        ])
        legacy['pool'].update(Y6=2, Y14=14)
        restored = AutoChessMatch.from_dict(legacy)
        commander = restored.commanders[cid]
        self.assertTrue(commander['shop_locked'])
        self.assertIsNone(commander['shop'][0])
        self.assertEqual((restored.pool['Y6'], restored.pool['Y12'], restored.pool['Y14']), (0, 11, 14))
        self.assertTrue(restored.sell_unit(cid, 'legacy_two')[0])
        self.assertEqual(restored.pool['Y6'], 2)
        restored.pool = {serial: count if serial in five_cost_serials else 0
                         for serial, count in restored.pool.items()}
        commander['shop'][0] = {'serial': 'Y12', 'bought': False}
        self.assertFalse(restored.buy_unit(cid, 0)[0])
        restored._roll_shop_for(cid, free=True)
        self.assertTrue(all(slot is None for slot in commander['shop']))
        commander['level'] = 5
        restored._roll_shop_for(cid, free=True)
        self.assertTrue(all(slot['serial'] in five_cost_serials for slot in commander['shop']))
        gold = commander['gold']
        self.assertTrue(restored.buy_unit(cid, 0)[0])
        self.assertEqual(commander['gold'], gold - 5)
        self.assertEqual(AutoChessMatch.from_dict(restored.to_dict()).pool, restored.pool)

    def test_cost_swaps_apply_to_half_hs_shop_and_stock(self):
        new_costs = {'Y2': 2, 'Y3': 1, 'Y7': 2, 'Y18': 3, 'Y12': 5, 'Y14': 4}
        half_catalog = catalog.get_catalog_units('half_hs')
        standard_catalog = catalog.get_catalog_units('standard')
        self.assertEqual(Counter(unit['cost'] for unit in half_catalog.values()),
                         {1: 4, 2: 4, 3: 5, 4: 4, 5: 2})
        self.assertEqual({serial: standard_catalog[serial]['cost'] for serial in new_costs},
                         {'Y2': 4, 'Y3': 1, 'Y7': 2, 'Y18': 3, 'Y12': 6, 'Y14': 4})
        for mode, caps in (('lobby4', catalog.POOL_COUNTS), ('ranked', catalog.POOL_COUNTS_8P)):
            match = AutoChessMatch(mode=mode, ruleset='half_hs', seed=10001)
            cid = match.player_id
            commander = match.commanders[cid]
            self.assertFalse(any(slot and slot['serial'] == 'Y18' for slot in commander['shop']))
            commander.update(level=5, gold=20)
            for serial, cost in new_costs.items():
                with self.subTest(mode=mode, serial=serial):
                    self.assertEqual(half_catalog[serial]['cost'], cost)
                    self.assertEqual(catalog.build_unit_wiki(serial, 'half_hs')['cost'], cost)
                    self.assertEqual(match.pool[serial] + match._owned_copies(serial), caps[cost])
                    commander['shop'][0] = {'serial': serial, 'bought': False}
                    self.assertEqual(match.to_public_dict()['player']['shop'][0]['cost'], cost)
                    before = commander['gold']
                    self.assertTrue(match.buy_unit(cid, 0)[0])
                    self.assertEqual(commander['gold'], before - cost)
                    unit = commander['units'][-1]
                    self.assertTrue(match.sell_unit(cid, unit['id'])[0])
                    self.assertEqual(commander['gold'], before)

    def test_legacy_cost_swap_rebases_stock_preserving_owned_copies(self):
        ranked = AutoChessMatch(mode='ranked', ruleset='half_hs', seed=7)
        legacy = ranked.to_dict()
        legacy.pop('half_hs_cost_swaps')
        for commander in legacy['commanders'].values():
            commander['units'].clear()
        cid = ranked.player_id
        commander = legacy['commanders'][cid]
        commander['shop_locked'] = True
        commander['shop'] = [
            {'serial': 'Y18', 'bought': False}, {'serial': 'Y7', 'bought': False},
            {'serial': 'Y18', 'bought': True}, None, None,
        ]
        other_id = next(other_id for other_id in legacy['commanders'] if other_id != cid)
        other = legacy['commanders'][other_id]
        other['augments'] = ['aug_reroll']
        other['shop'][0] = {'serial': 'Y18', 'bought': False}
        commander['units'] = [
            {'id': f'warm_{idx}', 'serial': 'Y7', 'star': 3, 'location': 'bench', 'bench_idx': idx}
            for idx in range(3)
        ] + [{'id': 'song', 'serial': 'Y18', 'star': 2, 'location': 'bench', 'bench_idx': 3}]
        legacy['pool'].update(Y2=18, Y3=22, Y7=2, Y18=19)

        restored = AutoChessMatch.from_dict(legacy)
        loaded = restored.commanders[cid]
        self.assertEqual(loaded['units'], commander['units'])
        self.assertTrue(loaded['shop_locked'])
        self.assertEqual(loaded['shop'], [None, *commander['shop'][1:]])
        self.assertEqual(restored.commanders[other_id]['shop'][0], other['shop'][0])
        self.assertEqual({serial: restored.pool[serial] for serial in ('Y2', 'Y3', 'Y7', 'Y18')},
                         {'Y2': 22, 'Y3': 29, 'Y7': 0, 'Y18': 15})
        self.assertTrue(restored.sell_unit(cid, 'warm_0')[0])
        self.assertEqual(restored.pool['Y7'], 4)
        self.assertEqual(AutoChessMatch.from_dict(restored.to_dict()).pool, restored.pool)

    def test_legacy_five_cost_swap_updates_locked_shop_and_ranked_stock(self):
        ranked = AutoChessMatch(mode='ranked', ruleset='half_hs', seed=7)
        legacy = ranked.to_dict()
        legacy.pop('half_hs_five_cost_swap')
        cid = ranked.player_id
        commander = legacy['commanders'][cid]
        commander.update(level=4, shop_locked=True, gold=10)
        commander['shop'] = [
            {'serial': 'Y12', 'bought': False}, {'serial': 'Y12', 'bought': True}, None, None, None,
        ]
        commander['units'].extend([
            {'id': 'tank_three', 'serial': 'Y12', 'star': 3, 'location': 'bench', 'bench_idx': 0},
            {'id': 'tank_two', 'serial': 'Y12', 'star': 2, 'location': 'bench', 'bench_idx': 1},
        ])
        other_id = next(other_id for other_id in legacy['commanders'] if other_id != cid)
        other = legacy['commanders'][other_id]
        other.update(level=5, shop_locked=True)
        other['shop'][0] = {'serial': 'Y14', 'bought': False}
        other['units'].append(
            {'id': 'ember_two', 'serial': 'Y14', 'star': 2, 'location': 'bench', 'bench_idx': 0},
        )
        legacy['pool'].update(Y12=2, Y14=8)

        restored = AutoChessMatch.from_dict(legacy)
        self.assertEqual((restored.pool['Y12'], restored.pool['Y14']), (0, 11))
        self.assertEqual(restored.commanders[cid]['units'], commander['units'])
        self.assertTrue(restored.commanders[cid]['shop_locked'])
        self.assertEqual(restored.commanders[cid]['shop'], [None, *commander['shop'][1:]])
        self.assertEqual(restored.commanders[other_id]['shop'], other['shop'])
        self.assertTrue(restored.sell_unit(cid, 'tank_two')[0])
        self.assertEqual(restored.pool['Y12'], 2)
        self.assertEqual(AutoChessMatch.from_dict(restored.to_dict()).pool, restored.pool)

        restored.pool = {serial: restored.pool[serial] if serial == 'Y14' else 0 for serial in restored.pool}
        restored._roll_shop_for(cid, free=True)
        self.assertTrue(all(slot['serial'] == 'Y14' for slot in restored.commanders[cid]['shop']))
        gold = restored.commanders[cid]['gold']
        self.assertTrue(restored.buy_unit(cid, 0)[0])
        self.assertEqual(restored.commanders[cid]['gold'], gold - 4)
