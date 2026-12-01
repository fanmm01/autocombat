"""Real engine records for every classic signature and the delayed autochess variants."""

import copy
import random
import unittest

from autochess.autochess_catalog import CHAR_DATA_BY_SERIAL
from autochess.autochess_match import AutoChessMatch
from autochess.motion import public_steps, sunset_anchors
from catalog.characters_data import load_character_to_engine
from characters.y60 import DATA as LEGACY_SNOW
from combat.battle_engine import FullBattleEngine, action_committed
from combat.presentation import capture


EXPECTED = {
    'Y1-S002': 'impact', 'Y2-S001': 'roll', 'Y3-S002': 'effect', 'Y4-S001': 'impact',
    'Y5-S002': 'impact', 'Y6-S003': 'effect', 'Y7-S003': 'revive',
    'Y8-S001': 'item', 'Y8-S004': 'item', 'Y8-S007': 'item',
    'Y9-S004': 'effect', 'Y9-S002': 'impact', 'Y9-S006': 'impact',
    'Y10-S004': 'summon', 'Y10-S003': 'protect', 'Y11-S002': 'effect',
    'Y12-S001': 'effect', 'Y12-S004': 'summon', 'Y13-S004': 'effect',
    'Y14-S007': 'impact', 'Y14-S005': 'impact', 'Y14-S014': 'impact',
    'Y14-S015': 'impact', 'Y14-S018': 'impact', 'Y15-S001': 'impact', 'Y15-S003': 'reaction',
    'Y16-S002': 'summon', 'Y16-S010': 'prepare', 'Y16-S011': 'effect',
    'Y16-S012': 'defeat', 'Y17-S011': 'impact',
    'Y18-S001': 'summon', 'Y18-S002': 'effect', 'Y18-S003': 'effect', 'Y18-S004': 'effect',
    'Y19-S002': 'impact', 'Y19-S004': 'sunset', 'Y60-S001': 'effect',
}
CARDS = dict(CHAR_DATA_BY_SERIAL, Y60=LEGACY_SNOW)


def battle(serial, seed=159):
    engine = FullBattleEngine()
    engine._rng = random.Random(seed)
    for uid, card in (('hero', serial), ('ally', 'Y5'), ('foe', 'Y6')):
        load_character_to_engine(engine, copy.deepcopy(CARDS[card]), uid)
        engine.process_command(uid, '.hs')
    with capture(engine, 0) as opening:
        engine.setup_battle(['hero', 'ally'], ['foe'], '10x10', autochess_mode=True, season_status=50,
                            initial_coords={'hero': 'C3', 'ally': 'C4', 'foe': 'D3'})
    engine.get_char('hero').set_attr('魔力', 99)
    return engine, opening


def cast(engine, index, target='hero'):
    spell = next(spell for spell in engine.load_spells('hero') if spell['index'] == index)
    return engine._execute_spell('hero', target, spell)


class AutoChessSignatureTests(unittest.TestCase):
    def test_all_classic_signatures_have_committed_engine_cues(self):
        self.assertEqual(len(EXPECTED), 38)
        for skill_id, kind in EXPECTED.items():
            with self.subTest(skill=skill_id):
                serial = skill_id.split('-')[0]
                engine, opening = battle(serial)
                card = next(spell for spell in CARDS[serial]['spells'] if spell['skill_id'] == skill_id)
                target = 'hero' if card['effects'][0].get('客体') == 1 else 'foe'
                hero = engine.get_char('hero')
                if serial in ('Y9', 'Y14'):
                    hero.phase = card.get('phase', 1)
                if skill_id == 'Y14-S015':
                    hero._y14_mode = 'brave'
                if skill_id == 'Y7-S003':
                    engine._set_combat_hp('ally', 0)
                    target = 'ally'
                if skill_id == 'Y16-S010':
                    self.assertTrue(action_committed(cast(engine, 8)))
                if skill_id == 'Y16-S012':
                    self.assertTrue(action_committed(cast(engine, 9)))
                    self.assertTrue(action_committed(cast(engine, 2)))
                    engine._find_summons_by_field('Y', 'replenish_allies')[0][1].set_attr('魔力', 21)
                if skill_id == 'Y17-S011':
                    self.assertTrue(action_committed(cast(engine, 5)))
                if skill_id == 'Y18-S003':
                    self.assertTrue(action_committed(cast(engine, 2)))
                if skill_id == 'Y19-S004':
                    engine.get_char('foe').set_attr('leaf_marks', 2)
                with capture(engine, 1) as rows:
                    spell = next(spell for spell in engine.load_spells('hero') if spell['skill_id'] == skill_id)
                    self.assertTrue(action_committed(engine._execute_spell('hero', target, spell)))
                steps = [step for step in public_steps([*opening, *rows]) if step.get('skill_id') == skill_id]
                self.assertIn(kind, [step['kind'] for step in steps])
                self.assertEqual([step['order'] for step in steps], sorted(step['order'] for step in steps))
                self.assertTrue(all(step.get('coord') or step.get('target_coord') for step in steps))
                roll_numbers = [step['hit'] for step in steps if step['kind'] == 'roll']
                self.assertEqual(roll_numbers, sorted(roll_numbers))
                self.assertTrue(all('value' not in step for step in steps if step['kind'] in ('roll', 'reaction')))

    def test_cake_feedback_matches_the_personal_inventory(self):
        for index, items in ((4, ['蛋糕HP', '蛋糕MP']), (7, ['蛋糕轻盈', '蛋糕幸运'])):
            with self.subTest(index=index):
                engine, _ = battle('Y8')
                with capture(engine, 1) as rows:
                    cast(engine, index)
                steps = [step for step in public_steps(rows) if step['kind'] == 'item']
                self.assertEqual([(step['label'], step['target'], step['target_coord'], step['value'])
                                  for step in steps],
                                 [(item, uid, coord, amount) for item in items
                                  for uid, coord, amount in [('hero', 'C3', 1), ('ally', 'C4', 2)]])
                self.assertTrue(all(step['change'] == 'personal' for step in steps))

    def test_bow_release_keeps_prepared_action_after_switching_to_sword(self):
        engine, _ = battle('Y16')
        cast(engine, 8)
        with capture(engine, 1) as rows:
            cast(engine, 10, 'foe')
        prepare = next(step for step in public_steps(rows) if step['kind'] == 'prepare')
        cast(engine, 9)
        with capture(engine, 2) as rows:
            engine._tick_down()
        release = next(step for step in public_steps(rows) if step['kind'] == 'release')
        self.assertEqual((release['skill_id'], release['target'], release['target_coord'], release['action_id']),
                         ('Y16-S010', 'foe', 'D3', prepare['action_id']))

    def test_sunset_anchor_ignores_caster_moves_and_death_until_real_burst(self):
        engine, _ = battle('Y19')
        engine.get_char('foe').set_attr('leaf_marks', 2)
        with capture(engine, 1) as rows:
            cast(engine, 4)
        mark = next(step for step in public_steps(rows) if step['kind'] == 'sunset')
        self.assertEqual(sunset_anchors(engine)[0]['coord'], 'C3')
        self.assertTrue(engine._commit_unit_position('hero', 'C5'))
        engine._init_combat_hp('hero', 0)
        self.assertEqual(sunset_anchors(engine)[0]['coord'], 'C3')
        with capture(engine, 4) as rows:
            engine._sunset_round_start(4)
        steps = public_steps(rows)
        burst, = [step for step in steps if step['kind'] == 'sunset']
        self.assertEqual((burst['coord'], burst['action_id'], burst['change']),
                         ('C3', mark['action_id'], 'burst'))
        self.assertEqual([step['uid'] for step in steps if step.get('resource') == 'hp'], ['foe'])
        self.assertEqual(sunset_anchors(engine), [])
        frame = {'team': 'Y', 'snapshot': {'width': 10}, 'presentation': steps}
        mirror = AutoChessMatch(seed=159)._mirror_frame_for_right(frame)
        self.assertEqual(mirror['presentation'][0]['coord'], 'H3')


if __name__ == '__main__':
    unittest.main()
