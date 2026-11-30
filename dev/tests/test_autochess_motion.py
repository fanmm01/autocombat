import copy
import unittest

from autochess.autochess_match import AutoChessMatch


class AutoChessMotionTests(unittest.TestCase):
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


if __name__ == '__main__':
    unittest.main()
