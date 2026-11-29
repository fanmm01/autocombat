"""Local-only review probes. Uses temporary SQLite; never contacts a running server.

Run from the repository root: python -X utf8 docs/reviews/2026-11-28/evidence/reproduce_findings.py
Produces JSON on stdout. Expensive/unsafe workloads are replaced by bounded stubs.
"""
import contextlib
import copy
import io
import json
import logging
import logging.handlers
import os
from pathlib import Path
import random
import sys
import tempfile
import threading
import time
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / 'backend'))


def main():
    result = {}
    with tempfile.TemporaryDirectory(prefix='autocombat-review-') as runtime:
        env = dict(AUTOCOMBAT_RUNTIME_DIR=runtime, AUTOCOMBAT_NO_FILE_LOG='1',
                   AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD='', AUTOCOMBAT_DB_SYNC_TOKEN='',
                   AUTOCOMBAT_DB_SYNC_PEER='', AUTOCOMBAT_UI_INSTANCE='8889')
        with patch.dict(os.environ, env), patch.object(logging.handlers, 'RotatingFileHandler', return_value=logging.NullHandler()):
            import battle_http_server as srv
            import autochess_auth as authmod
            from autochess_match import AutoChessMatch
            from battle_engine import roll_dice
            from combat_defaults import DEFAULTS
            import sim
            srv._debug_log = lambda *a, **k: None
            app = srv.app
            ext = app.extensions['combat_ui']
            owner, outsider = app.test_client(), app.test_client()
            login = owner.post('/api/ui/autochess/auth/login', json={
                'username': authmod.PRIMARY_ADMIN_USERNAME,
                'password': authmod.PRIMARY_ADMIN_DEFAULT_PASSWORD,
            })
            result['SEC-01_default_admin'] = dict(status=login.status_code,
                is_super_admin=login.get_json()['account']['is_super_admin'])

            owner.post('/api/ui/session', json={'name': 'audit'})
            room_resp = owner.post('/api/ui/rooms', json=dict(team_a=['Y1'], team_b=['Y2'], local=True))
            code = room_resp.get_json()['code']
            bid = 'ui_' + code
            old = srv._battles[bid]
            blocked = outsider.get('/api/pvp/' + bid + '/state')
            overwritten = outsider.post('/api/pvp/create', json=dict(
                group_id=bid, mode='multi_pvp', team_a=['Y3'], team_b=['Y4']))
            result['SEC-02_ui_namespace_overwrite'] = dict(direct_state_status=blocked.status_code,
                unauthenticated_create_status=overwritten.status_code,
                original_engine_replaced=srv._battles[bid] is not old)
            with ext['lock']:
                ext['rooms'].clear()
                srv._battles.clear()
                srv._pending_reactions.clear()

            with patch.object(srv.threading, 'Thread') as thread:
                started = outsider.post('/api/train/start', json={})
                result['SEC-03_anonymous_training'] = dict(status=started.status_code,
                    worker_start_called=thread.return_value.start.called, actual_training_executed=False)
            with patch.object(sim, 'mode_single') as fake:
                sim_response = outsider.post('/api/sim', json=dict(team_a=['Y1'], team_b=['Y2'], n=10**9))
                result['SEC-03_unbounded_simulation'] = dict(status=sim_response.status_code,
                    argv_passed_to_simulator=fake.call_args.args[0], actual_simulation_executed=False)

            u1, u2 = app.test_client(), app.test_client()
            u1.post('/api/ui/autochess/auth/register', json=dict(username='audit_user', password='old_password_123'))
            u2.post('/api/ui/autochess/auth/login', json=dict(username='audit_user', password='old_password_123'))
            change = u1.post('/api/ui/autochess/auth/profile', json=dict(old_password='old_password_123', new_password='new_password_456'))
            result['SEC-05_password_change_sessions'] = dict(password_change_status=change.status_code,
                second_session_still_authenticated=u2.get('/api/ui/autochess/auth/me').get_json()['authenticated'])

            with patch.dict(os.environ, {'AUTOCOMBAT_TRUST_WX_CLOUD_HEADERS': '1'}):
                claimed = 'audit_fake_openid_12345'
                first = outsider.post('/api/ui/autochess/auth/wechat', json={}, headers={'X-WX-OPENID': claimed})
                second = app.test_client().post('/api/ui/autochess/auth/wechat', json={}, headers={'X-WX-OPENID': claimed})
                result['SEC-04_cloud_header_trust'] = dict(statuses=[first.status_code, second.status_code],
                    same_account=first.get_json()['account']['id'] == second.get_json()['account']['id'],
                    valid_wechat_code_supplied=False)

            ac = AutoChessMatch(mode='pvp_room', seed=20261128, fill_bots=False,
                human_players=[{'name': 'A', 'account_id': 'a'}, {'name': 'B', 'account_id': 'b'}])
            initially_ready = ac.all_humans_ready()
            ok, msg = ac.handle_action('P2', 'start_combat')
            result['BAL-01_multiplayer_ready_bypass'] = dict(all_humans_ready_before=initially_ready,
                raw_action_ok=ok, phase_after=ac.phase)

            m = AutoChessMatch(seed=123)
            for _ in range(3):
                m._roll_shop_for('P1')
            restored = AutoChessMatch.from_dict(m.to_dict())
            m._roll_shop_for('P1')
            restored._roll_shop_for('P1')
            result['BAL-03_rng_restore'] = dict(original_shop=[s and s['serial'] for s in m.commanders['P1']['shop']],
                restored_shop=[s and s['serial'] for s in restored.commanders['P1']['shop']],
                equal=m.commanders['P1']['shop'] == restored.commanders['P1']['shop'])

            cfg_a = {'units': [{'serial': 'Y1', 'star': 1}]}
            cfg_b = {'units': [{'serial': 'Y2', 'star': 1}]}
            initiatives = []
            for global_seed in (101, 202):
                random.seed(global_seed)
                m2 = AutoChessMatch(seed=123)
                eng = m2._build_battle_engine(cfg_a, cfg_b, 'autochess_standard', seed=123)
                initiatives.append([(e['userId'], e.get('initRoll')) for e in eng._get_initiative()])
            result['BAL-04_global_combat_rng'] = dict(same_match_seed=123, same_bout_seed=123,
                different_ambient_seeds=[101, 202], initiatives=initiatives,
                initiative_equal=initiatives[0] == initiatives[1])
            result['BAL-02_preset_cardinality'] = [dict(index=i, size=len(t), team=t)
                for i, t in enumerate(DEFAULTS['TEAM_TABLES_3V3']) if len(t) != 3]

            start = time.perf_counter()
            value = roll_dice('2**1000000')
            result['SEC-06_dice_budget'] = dict(exponent_accepted=value.bit_length() == 1000001,
                bounded_probe_result_bits=value.bit_length(), elapsed_ms=round((time.perf_counter()-start)*1000, 3))

            a_enter, b_enter, a_done = threading.Event(), threading.Event(), threading.Event()
            responses = {}
            original_stdout = sys.stdout
            sink = io.StringIO()

            def fake_sim(argv, **kwargs):
                if threading.current_thread().name == 'review-A':
                    a_enter.set()
                    if not b_enter.wait(5):
                        raise RuntimeError('B did not enter')
                    print('PRIVATE_RESULT_A')
                else:
                    b_enter.set()
                    if not a_done.wait(5):
                        raise RuntimeError('A did not finish')
                    print('PRIVATE_RESULT_B')

            def request_sim(key):
                responses[key] = app.test_client().post('/api/sim', json=dict(team_a=['Y1'], team_b=['Y2'], n=1)).get_json()
                if key == 'A':
                    a_done.set()

            try:
                with patch.object(sim, 'mode_single', fake_sim):
                    sys.stdout = sink
                    a = threading.Thread(target=request_sim, args=('A',), name='review-A')
                    b = threading.Thread(target=request_sim, args=('B',), name='review-B')
                    a.start()
                    if not a_enter.wait(5):
                        raise RuntimeError('A did not enter')
                    b.start()
                    a.join(10)
                    b.join(10)
                    result['PERF-02_stdout_race'] = dict(responses=responses,
                        stdout_restored_to_original_sink=sys.stdout is sink,
                        cross_request_leak='PRIVATE_RESULT_A' in responses.get('B', {}).get('output', ''))
            finally:
                sys.stdout = original_stdout

            gate, release = threading.Event(), threading.Event()
            acui = ext['autochess']
            def hold_action():
                with acui.lock:
                    gate.set()
                    release.wait(5)
            blocker = threading.Thread(target=hold_action)
            blocker.start()
            gate.wait(5)
            timer = threading.Timer(0.2, release.set)
            timer.start()
            start = time.perf_counter()
            with acui.lock:
                wait_ms = (time.perf_counter() - start) * 1000
            blocker.join(5)
            result['PERF-01_shared_match_lock'] = dict(independent_reader_wait_ms=round(wait_ms, 2),
                controlled_hold_ms=200, real_workload_benchmark=False)

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
