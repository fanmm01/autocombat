import copy
import unittest

from autochess.autochess_match import AutoChessMatch
from autochess.autochess_catalog import get_unit_cost


class AutoChessMotionTests(unittest.TestCase):
    def test_recorded_turns_preserve_fixed_seed_results_and_rng(self):
        for seed, ruleset in ((17, 'standard'), (41, 'half_hs'), (209, 'standard')):
            with self.subTest(seed=seed, ruleset=ruleset):
                recorded = AutoChessMatch(match_id='recorded', seed=seed, ruleset=ruleset)
                plain = AutoChessMatch(match_id='plain', seed=seed, ruleset=ruleset)
                plain._capture_combat_presentation = False
                for match in (recorded, plain):
                    self.assertTrue(match.start_combat()[0])
                engines = [[bout['engine'] for bout in match._live_bouts] for match in (recorded, plain)]
                rows = []
                while recorded.phase == 'combat':
                    left = recorded.step_combat(steps=4, include_state=False)
                    right = plain.step_combat(steps=4, include_state=False)
                    rows.extend(step for frame in left['frames'] for step in frame.get('presentation', ()))
                    self.assertEqual(left['done'], right['done'])
                    self.assertEqual(recorded._rng.getstate(), plain._rng.getstate())
                    for a, b in zip(*engines):
                        self.assertEqual(a._rng.getstate(), b._rng.getstate())
                        self.assertEqual(recorded._engine_snapshot(a), plain._engine_snapshot(b))
                        self.assertEqual(a._battle_result, b._battle_result)
                self.assertTrue(any(row['kind'] == 'resource' for row in rows))
                self.assertTrue(any(row['kind'] == 'move' and len(row.get('path', ())) >= 2 for row in rows))
                self.assertTrue(any(row['kind'] == 'action' and row.get('skill_id') for row in rows))
                self.assertEqual(recorded.to_public_dict()['last_round_report'],
                                 plain.to_public_dict()['last_round_report'])

    def match(self):
        match = AutoChessMatch(match_id='motion-test', seed=17)
        match.commanders[match.player_id]['gold'] = 100
        return match

    def unit(self, match, star=1, location='bench', idx=0, serial=None):
        template = match.commanders[match.player_id]['units'][0]
        return dict(template, id=match._next_unit_id(), serial=serial or template['serial'],
                    star=star, location=location, bench_idx=idx if location == 'bench' else None,
                    coord='A1' if location == 'board' else None)

    def test_purchase_event_records_actual_auto_deployment_and_is_not_in_snapshot(self):
        m = self.match()
        events = []
        ok, _ = m.handle_action(m.player_id, 'buy', {'slot_index': 0}, ui_events=events)
        self.assertTrue(ok)
        event = events[0]
        self.assertEqual(event['type'], 'purchase')
        owned = next(u for u in m.commanders[m.player_id]['units'] if u['id'] == event['target']['id'])
        self.assertEqual(event['target'], m._ui_source(owned))
        self.assertNotIn('ui_events', m.to_public_dict())
        self.assertEqual(m.to_public_dict()['motion_protocol'], 1)

    def test_full_bench_purchase_can_chain_merge_and_preserves_board_keeper(self):
        m = self.match(); cid = m.player_id; cmd = m.commanders[cid]
        serial = cmd['shop'][0]['serial']
        keeper = self.unit(m, location='board', serial=serial)
        cmd['units'] = [keeper, self.unit(m, idx=0, serial=serial),
                        self.unit(m, star=2, idx=1, serial=serial), self.unit(m, star=2, idx=2, serial=serial)]
        # Fill both board and bench without providing more merging copies.
        other = next(s['serial'] for s in cmd['shop'] if s and s['serial'] != serial)
        while len(m.board_units(cid)) < m.max_pop(cid):
            u = self.unit(m, star=3, location='board', serial=other)
            u['coord'] = 'B2'; cmd['units'].append(u)
        for idx in range(3, m.bench_capacity(cid)):
            cmd['units'].append(self.unit(m, star=3, idx=idx, serial=other))
        events = []; ok, _ = m.handle_action(cid, 'buy', {'slot_index': 0}, ui_events=events)
        self.assertTrue(ok)
        merges = [e for e in events if e['type'] == 'merge']
        self.assertEqual([e['to_star'] for e in merges], [2, 3])
        self.assertEqual([e['target']['id'] for e in merges], [keeper['id'], keeper['id']])
        self.assertEqual(keeper['star'], 3)
        self.assertTrue(all(len(e['sources']) == 3 for e in merges))
        self.assertEqual(events[0]['target']['id'], merges[0]['sources'][-1]['id'])

    def test_invalid_purchase_has_no_events_and_sources_are_copied(self):
        m = self.match(); events = []
        ok, _ = m.handle_action(m.player_id, 'buy', {'slot_index': -1}, ui_events=events)
        self.assertFalse(ok); self.assertEqual(events, [])
        units = m.commanders[m.player_id]['units']
        units.extend([self.unit(m, idx=0), self.unit(m, idx=1)])
        before = copy.deepcopy(units)
        m._check_star_up(m.player_id, events)
        self.assertEqual(events[0]['sources'], [m._ui_source(u) for u in sorted(before, key=lambda u: (u['location'] != 'board', u['id']))])

    def test_recall_target_slot_move_bench_swap_and_invalid_inputs(self):
        m = self.match(); cid = m.player_id; u = m.board_units(cid)[0]
        self.assertTrue(m.handle_action(cid, 'recall', {'unit_id': u['id'], 'bench_idx': 4})[0])
        self.assertEqual(u['bench_idx'], 4)
        self.assertTrue(m.handle_action(cid, 'move_bench', {'unit_id': u['id'], 'bench_idx': 2})[0])
        self.assertEqual(u['bench_idx'], 2)
        other = self.unit(m, idx=1); m.commanders[cid]['units'].append(other)
        for invalid in [-1, 100, True, '2', None]:
            self.assertFalse(m.handle_action(cid, 'move_bench', {'unit_id': u['id'], 'bench_idx': invalid})[0])
        self.assertFalse(m.handle_action(cid, 'move_bench', {'unit_id': u['id'], 'bench_idx': 1})[0])
        self.assertTrue(m.handle_action(cid, 'swap', {'unit_a': u['id'], 'unit_b': other['id']})[0])
        self.assertEqual((u['bench_idx'], other['bench_idx']), (1, 2))
        self.assertFalse(m.handle_action(cid, 'move_bench', {'unit_id': 'not-owned', 'bench_idx': 0})[0])
        m.phase = 'combat'
        self.assertFalse(m.handle_action(cid, 'move_bench', {'unit_id': u['id'], 'bench_idx': 0})[0])

    def test_right_view_mirrors_coordinates_without_dropping_new_semantics(self):
        m = self.match()
        frame = {'team': 'Y', 'snapshot': {'width': 10, 'units': [], 'terrain': {}, 'deploy_cols': {}},
                 'vfx_events': [{'type': 'action', 'delivery': 'projectile', 'move_kind': 'fly',
                                 'from_coord': 'A1', 'to_coords': ['B2'], 'path': ['A1', 'B2'],
                                 'popups': [{'uid': 'u', 'coord': 'B2', 'crit': True, 'kill': True}]}]}
        mirrored = m._mirror_frame_for_right(frame)['vfx_events'][0]
        self.assertEqual(mirrored['from_coord'], 'J1')
        self.assertEqual(mirrored['to_coords'], ['I2'])
        self.assertTrue(mirrored['popups'][0]['crit']); self.assertTrue(mirrored['popups'][0]['kill'])
        self.assertEqual(mirrored['delivery'], 'projectile')
        self.assertEqual(frame['vfx_events'][0]['from_coord'], 'A1')

    def purchase_payload(self, match, target, occupant=None):
        cmd = match.commanders[match.player_id]
        return {'slot_index': 0, 'serial': cmd['shop'][0]['serial'],
                'shop_revision': cmd['shop_revision'], 'round_num': match.round_num,
                'target': dict(target, occupant_id=occupant and occupant['id'])}

    def assert_drag_rejected(self, match, action, payload):
        before = match.to_dict()
        events = []
        self.assertFalse(match.handle_action(match.player_id, action, payload, ui_events=events)[0])
        self.assertEqual(events, [])
        self.assertEqual(match.to_dict(), before)

    def test_drag_purchase_places_at_exact_empty_targets_in_both_rulesets(self):
        for ruleset in ('standard', 'half_hs'):
            for location in ('board', 'bench'):
                with self.subTest(ruleset=ruleset, location=location):
                    match = AutoChessMatch(match_id='drag-purchase', seed=17, ruleset=ruleset)
                    cid = match.player_id
                    cmd = match.commanders[cid]
                    cmd['gold'] = 100
                    target = ({'location': 'board', 'coord': match._free_board_coord(cid)}
                              if location == 'board' else {'location': 'bench', 'bench_idx': 4})
                    self.assertTrue(target.get('coord') or location == 'bench')
                    payload = self.purchase_payload(match, target)
                    serial = payload['serial']
                    remaining = match.pool[serial]
                    events = []
                    self.assertTrue(match.handle_action(cid, 'buy_to', payload, ui_events=events)[0])
                    self.assertEqual(events[0]['type'], 'purchase')
                    self.assertEqual(events[0]['target']['location'], location)
                    field = 'coord' if location == 'board' else 'bench_idx'
                    self.assertEqual(events[0]['target'][field], target[field])
                    self.assertEqual(cmd['gold'], 100 - get_unit_cost(serial, ruleset))
                    self.assertEqual(match.pool[serial], remaining - 1)
                    self.assertTrue(cmd['shop'][0]['bought'])
                    self.assert_drag_rejected(match, 'buy_to', payload)

    def test_drag_purchase_replaces_owned_piece_and_can_chain_merge(self):
        for location in ('board', 'bench'):
            with self.subTest(location=location):
                match = self.match()
                cid = match.player_id
                cmd = match.commanders[cid]
                serial = cmd['shop'][0]['serial']
                other = next(s['serial'] for s in cmd['shop'] if s and s['serial'] != serial)
                occupant = self.unit(match, star=3, location=location, idx=2, serial=other)
                cmd['units'] = [occupant, self.unit(match, idx=1, serial=serial),
                                self.unit(match, idx=3, serial=serial),
                                self.unit(match, star=2, idx=4, serial=serial),
                                self.unit(match, star=2, idx=5, serial=serial)]
                if location == 'board':
                    cmd['pop_bonus'] = 0
                    while len(match.board_units(cid)) < match.max_pop(cid):
                        filler = self.unit(match, star=3, location='board', serial=other)
                        filler['coord'] = match._free_board_coord(cid)
                        cmd['units'].append(filler)
                    target = {'location': 'board', 'coord': occupant['coord']}
                else:
                    target = {'location': 'bench', 'bench_idx': 2}
                events = []
                self.assertTrue(match.handle_action(cid, 'buy_to', self.purchase_payload(match, target, occupant),
                                                    ui_events=events)[0])
                self.assertEqual([e['type'] for e in events], ['relocate', 'purchase', 'merge', 'merge'])
                self.assertEqual(occupant['bench_idx'], 0)
                self.assertEqual(occupant['location'], 'bench')
                self.assertEqual(events[0]['from']['location'], location)
                self.assertEqual(events[1]['target']['location'], location)
                self.assertEqual([e['to_star'] for e in events[2:]], [2, 3])

    def test_drag_purchase_rejects_stale_offer_target_and_full_bench_atomically(self):
        match = self.match()
        cid = match.player_id
        cmd = match.commanders[cid]
        target = {'location': 'bench', 'bench_idx': 0}
        stale_offer = self.purchase_payload(match, target)
        shop = copy.deepcopy(cmd['shop'])
        match._roll_shop_for(cid, free=True)
        cmd['shop'] = shop  # Even an identical reroll invalidates the old pointer gesture.
        self.assert_drag_rejected(match, 'buy_to', stale_offer)
        stale_target = self.purchase_payload(match, target)
        for i in range(match.bench_capacity(cid)):
            cmd['units'].append(self.unit(match, star=3, idx=i))
        self.assert_drag_rejected(match, 'buy_to', stale_target)
        full_bench = self.purchase_payload(match, target, match.bench_units(cid)[0])
        self.assert_drag_rejected(match, 'buy_to', full_bench)
        self.assert_drag_rejected(match, 'buy_to', dict(full_bench, round_num=match.round_num + 1))

    def test_drag_swap_checks_both_positions_and_records_the_exchange(self):
        match = self.match()
        cid = match.player_id
        board = match.board_units(cid)[0]
        bench = self.unit(match, idx=2)
        match.commanders[cid]['units'].append(bench)
        start = {'unit_a': bench['id'], 'unit_b': board['id'], 'round_num': match.round_num,
                 'expected_a': match._ui_source(bench), 'expected_b': match._ui_source(board)}
        events = []
        self.assertTrue(match.handle_action(cid, 'swap', start, ui_events=events)[0])
        self.assertEqual([event['type'] for event in events], ['relocate', 'relocate'])
        self.assertEqual(bench['coord'], start['expected_b']['coord'])
        self.assertEqual(board['bench_idx'], 2)
        self.assert_drag_rejected(match, 'swap', start)

    def test_engine_snapshot_includes_summon_group_count_representative_and_size(self):
        match = self.match()
        self.assertTrue(match.start_combat()[0])
        eng = match._live_bouts[0]['engine']
        owner = next(
            eng._resolve_uid(e['userId'])
            for e in eng._get_initiative()
            if not e.get('isSummon') and e.get('team') == 'Y'
        )
        s1 = eng._create_summon(owner, '蜂鸟')
        s2 = eng._create_summon(owner, '蜂鸟')
        s3 = eng._create_summon(owner, '蜂鸟')
        self.assertTrue(all((s1, s2, s3)))
        snap = match._engine_snapshot(eng)
        summons = [u for u in snap['units'] if u['uid'] in (s1, s2, s3)]
        self.assertEqual(len(summons), 3)
        for u in summons:
            self.assertTrue(u['is_summon'])
            self.assertEqual(u['representative'], s1)
            self.assertEqual(u['group_count'], 3)
            self.assertEqual(u['size'], 1)
        mirrored = match._mirror_snapshot_for_right(snap)
        mir_summons = [u for u in mirrored['units'] if u['uid'] in (s1, s2, s3)]
        self.assertEqual(len(mir_summons), 3)
        self.assertTrue(all(u['representative'] == s1 and u['group_count'] == 3 and u['size'] == 1 for u in mir_summons))


if __name__ == '__main__':
    unittest.main()
