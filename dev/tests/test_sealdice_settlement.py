"""Final resource snapshots must survive until SealDice acknowledges card writes."""
import unittest
from unittest.mock import patch

from api import battle_http_server as backend


class SealDiceSettlementTests(unittest.TestCase):
    def setUp(self):
        self.engine = backend.PvPFullBattleEngine()
        self.engine.group_id = 'card-sync-test'
        self.engine._set_state({'phase': 'ended', 'round': 2})
        self.engine._player_controllers = {}
        self.engine._set_initiative([])
        self.registry = patch.dict(backend._battles, {self.engine.group_id: self.engine}, clear=True)
        self.registry.start()
        self.addCleanup(self.registry.stop)
        self.receipts = patch.dict(backend._completed_card_settlements, {}, clear=True)
        self.receipts.start()
        self.addCleanup(self.receipts.stop)
        self.client = backend.app.test_client()
        self.client.environ_base['HTTP_AUTHORIZATION'] = 'Bearer isolated-plugin-test-token'
        self.url = '/api/pvp/card-sync-test'

    def character(self, uid='hero', serial='Y1', players=None, hp=0, mp=0, san=0, summon=False):
        char = self.engine.get_char(uid)
        char.serial = serial
        char.set_attr('体力', 999)  # Card HP is deliberately stale; use combat HP.
        char.set_attr('魔力', mp)
        char.set_attr('理智', san)
        self.engine._init_combat_hp(uid, hp)
        self.engine._player_controllers[uid] = players or ['QQ:1']
        entries = self.engine._get_initiative()
        entries.append({'userId': uid, 'isSummon': summon})
        self.engine._set_initiative(entries)
        return char

    def prepare(self):
        response = self.client.post(self.url + '/settlement', json={})
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def test_snapshot_uses_final_hp_mp_san_and_keeps_dead_principals_not_summons(self):
        self.character(players=['QQ:2', 'QQ:1', 'QQ:1'])
        self.character('dead', 'Y2', hp=0, mp=3, san=44)
        self.character('summon', 'Y1', hp=12, mp=8, san=50, summon=True)
        # Death removed this principal's initiative slot, but not its final state.
        self.engine._set_initiative([e for e in self.engine._get_initiative() if e['userId'] != 'dead'])
        self.engine._player_controllers['hero__act1'] = ['QQ:1']
        data = self.prepare()
        self.assertEqual(data['protocol'], 1)
        rows = {row['uid']: row for row in data['characters']}
        self.assertEqual(set(rows), {'hero', 'dead'})
        self.assertEqual([rows['hero'][k] for k in ('hp', 'mp', 'san')], [0, 0, 0])
        self.assertEqual(rows['hero']['player_ids'], ['QQ:1', 'QQ:2'])
        self.assertEqual([rows['dead'][k] for k in ('hp', 'mp', 'san')], [0, 3, 44])
        self.assertIs(backend._battles[self.engine.group_id], self.engine)
        self.assertEqual(data, self.prepare())

    def test_prepared_snapshot_blocks_mutation_replacement_and_legacy_deletion(self):
        self.character()
        self.prepare()
        for endpoint in ('action', 'react', 'hs', 'unh', 'sync', 'bind', 'app', 'rem',
                         'pr', 'unbind', 'join', 'setaiact', 'end'):
            with self.subTest(endpoint=endpoint):
                response = self.client.post(self.url + '/' + endpoint, json={})
                self.assertEqual(response.status_code, 409, response.get_json())
                self.assertIn(self.engine.group_id, backend._battles)
        response = self.client.post('/api/pvp/create', json={'group_id': self.engine.group_id})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.client.get(self.url + '/state').status_code, 200)

    def test_only_matching_commit_cleans_up_and_lost_reply_can_be_retried(self):
        self.character()
        data = self.prepare()
        wrong = self.client.post(self.url + '/end', json={'stage': 'commit', 'token': 'wrong'})
        self.assertEqual(wrong.status_code, 409)
        self.assertIn(self.engine.group_id, backend._battles)
        body = {'stage': 'commit', 'token': data['token']}
        self.assertEqual(self.client.post(self.url + '/end', json=body).status_code, 200)
        self.assertNotIn(self.engine.group_id, backend._battles)
        # A lost acknowledgement must not delete a newly-created battle of the same group.
        replacement = backend.PvPFullBattleEngine()
        with patch.dict(backend._battles, {self.engine.group_id: replacement}):
            self.assertEqual(self.client.post(self.url + '/end', json=body).status_code, 200)
            self.assertIs(backend._battles[self.engine.group_id], replacement)

    def test_invalid_or_missing_final_resources_do_not_freeze_or_clean_the_battle(self):
        char = self.character()
        for value in (None, float('nan'), 3.5, True):
            with self.subTest(value=value):
                char.set_attr('理智', value)
                response = self.client.post(self.url + '/settlement', json={})
                self.assertEqual(response.status_code, 409)
                self.assertFalse(getattr(self.engine, '_sealdice_settlement', None))
                self.assertIn(self.engine.group_id, backend._battles)

    def test_commit_requires_preparation_and_old_clients_can_still_end_unprepared_battles(self):
        response = self.client.post(self.url + '/end', json={'stage': 'commit', 'token': 'unknown'})
        self.assertEqual(response.status_code, 409)
        self.assertIn(self.engine.group_id, backend._battles)
        self.assertEqual(self.client.post(self.url + '/end', json={}).status_code, 200)
        self.assertNotIn(self.engine.group_id, backend._battles)
        self.assertEqual(self.client.post(self.url + '/settlement', json={}).status_code, 404)


if __name__ == '__main__':
    unittest.main()
