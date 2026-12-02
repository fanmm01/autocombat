"""Verify non-destructive, idempotent hosted demo pack loading for fmm02."""

import copy
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from accounts.autochess_auth import AutoChessAuthService, KIND_ACCOUNT
from infrastructure.demo_pack_loader import DEFAULT_PACK_PATH, PACK_STATE_KIND, load_bundled_demo_pack
from infrastructure.ui_store import Store


class DemoPackLoaderTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(DEFAULT_PACK_PATH.is_file(), f'Missing bundled pack: {DEFAULT_PACK_PATH}')

    def _make_store_and_auth(self, tmpdir):
        store = Store(Path(tmpdir) / 'browser.sqlite3')
        with patch.dict(
            os.environ,
            {
                'AUTOCOMBAT_PRIMARY_ADMIN_USERNAME': 'hosted_admin',
                'AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD': 'HostedAdminPass123!',
            },
        ):
            auth = AutoChessAuthService(store)
        return store, auth

    def test_preserves_existing_hosted_data_and_existing_fmm02_credentials(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            store, auth = self._make_store_and_auth(tmpdir)

            # Seed pre-existing hosted user and pre-existing fmm02 with WeChat bind & custom password.
            other_pub, _ = auth.register('other_player', 'OtherPass123!', display_name='老玩家甲')
            store.put('autochess_match', {'id': 'ac_other_existing', 'owner': f"acc:{other_pub['id']}", 'round_num': 9})

            fmm_pub, _ = auth.register('fmm02', 'MyRealHostedSecret!', display_name='真实托管昵称')
            fmm_before = store.get(KIND_ACCOUNT, fmm_pub['id'])
            fmm_before['wx_openid'] = 'wx_real_openid_999'
            store.put(KIND_ACCOUNT, fmm_before)
            store.put('autochess_match', {'id': 'ac_fmm02_existing', 'owner': f"acc:{fmm_pub['id']}", 'round_num': 3})

            other_acct_before = copy.deepcopy(store.get(KIND_ACCOUNT, other_pub['id']))
            other_match_before = copy.deepcopy(store.get('autochess_match', 'ac_other_existing'))
            fmm_match_before = copy.deepcopy(store.get('autochess_match', 'ac_fmm02_existing'))

            with patch.dict(os.environ, {'AUTOCOMBAT_ENABLE_DEMO_PACK': '1'}):
                res1 = load_bundled_demo_pack(store, auth)
            self.assertFalse(res1['skipped'])
            self.assertFalse(res1['created'])
            self.assertGreaterEqual(res1['inserted'], 10)

            # 1. Unrelated hosted user & match untouched byte-for-byte.
            self.assertEqual(store.get(KIND_ACCOUNT, other_pub['id']), other_acct_before)
            self.assertEqual(store.get('autochess_match', 'ac_other_existing'), other_match_before)

            # 2. Existing fmm02 credentials, WeChat binding, display_name, and old saves intact.
            fmm_after = store.get(KIND_ACCOUNT, fmm_pub['id'])
            self.assertEqual(fmm_after['password_hash'], fmm_before['password_hash'])
            self.assertEqual(fmm_after['password_salt'], fmm_before['password_salt'])
            self.assertEqual(fmm_after['wx_openid'], 'wx_real_openid_999')
            self.assertEqual(fmm_after['display_name'], '真实托管昵称')
            self.assertEqual(store.get('autochess_match', 'ac_fmm02_existing'), fmm_match_before)

            # Login with ORIGINAL password still works!
            logged_in, _ = auth.login('fmm02', 'MyRealHostedSecret!')
            self.assertEqual(logged_in['id'], fmm_pub['id'])

            # 3. Demo saves & baseline coins/rank are present and bound to fmm02.
            self.assertGreaterEqual((fmm_after.get('wallet') or {}).get('coins', 0), 1800)
            self.assertGreaterEqual((fmm_after.get('ranked') or {}).get('total_lp', 0), 1840)
            self.assertIsNotNone(store.get('autochess_match', 'ac_demo_fmm02_ranked_r8'))
            self.assertIsNotNone(store.get('autochess_match', 'ac_demo_fmm02_halfhs_r5'))
            pve4 = store.get('autochess_match', 'ac_demo_fmm02_pve12_r4')
            self.assertIsNotNone(pve4)
            self.assertEqual(pve4['round_num'], 4)
            self.assertIsNotNone(store.get('classic_match', 'demo_fmm02_classic_3v3'))
            self.assertIsNotNone(store.get('classic_melee', 'demo_fmm02_melee_5t'))
            t_doc = store.get('tournament', 'demo_fmm02_playoff_1v1')
            self.assertIsNotNone(t_doc)
            self.assertEqual(t_doc['phase'], 'playoffs')

            # 4. Second reload is a no-op and does NOT resurrect deleted saves.
            store.delete('autochess_match', 'ac_demo_fmm02_halfhs_r5')
            with patch.dict(os.environ, {'AUTOCOMBAT_ENABLE_DEMO_PACK': '1'}):
                res2 = load_bundled_demo_pack(store, auth)
            self.assertTrue(res2['skipped'])
            self.assertEqual(res2['reason'], 'already_applied')
            self.assertIsNone(store.get('autochess_match', 'ac_demo_fmm02_halfhs_r5'))
            self.assertIsNotNone(store.get(PACK_STATE_KIND, 'fmm02_demo_pack_v1'))

    def test_creates_fmm02_when_absent_on_fresh_hosted_db(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            store, auth = self._make_store_and_auth(tmpdir)
            with patch.dict(os.environ, {'AUTOCOMBAT_ENABLE_DEMO_PACK': '1'}):
                res = load_bundled_demo_pack(store, auth)
            self.assertFalse(res['skipped'])
            self.assertTrue(res['created'])
            rec = store.get(KIND_ACCOUNT, 'fmm02')
            self.assertIsNotNone(rec)
            self.assertEqual(rec['username'], 'fmm02')


if __name__ == '__main__':
    unittest.main()
