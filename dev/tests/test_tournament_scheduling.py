"""Keep simulation slots occupied without changing seed or result commit order."""
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from infrastructure.ui_store import Store
from web.ui_tournaments import Tournaments


class TournamentSchedulingTests(unittest.TestCase):
    def service(self, count=6):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        service = Tournaments.__new__(Tournaments)
        service.store = Store(Path(temp) / 'games.sqlite3')
        service.lock = threading.RLock()
        service.queue = SimpleNamespace(workers=2)
        service.management = SimpleNamespace(runtime=Path(temp))
        service.store.put('tournament', dict(id='t', owner='p', revision=0, status='running', phase='regular', completed=0,
            schedule=[dict(index=i, seed=100 + i) for i in range(count)], settings={'PRELIM_WORKERS': 8}))
        service.committed = []

        def commit(t, match, identifier, result, manual):
            self.assertEqual(match['index'], result['index'])
            self.assertEqual(match['seed'], result['seed'])
            self.assertEqual(t['completed'], match['index'])
            service.committed.append(match['index'])
            t['completed'] += 1
            if t['completed'] == len(t['schedule']):
                t.update(status='paused', phase='playoffs')
        service.commit = commit
        self.enterContext(patch('web.ui_tournaments._copy_worker_adapter'))
        return service

    def test_idle_slot_starts_next_game_before_slowest_game_finishes(self):
        service = self.service()
        release_slow = threading.Event()
        refilled = threading.Event()
        active = set()
        lock = threading.Lock()
        failures = []

        def simulate(tid, t, match, verbose, worker_id):
            with lock:
                self.assertNotIn(worker_id, active)
                active.add(worker_id)
                self.assertLessEqual(len(active), 2)
            try:
                if match['index'] == 1:
                    self.assertTrue(release_slow.wait(5))
                if match['index'] == 2:
                    refilled.set()
                return dict(index=match['index'], seed=match['seed'])
            finally:
                with lock:
                    active.remove(worker_id)
        service.simulate = simulate

        def run():
            try:
                service.run_regular('t')
            except Exception as exc:
                failures.append(exc)
        runner = threading.Thread(target=run)
        runner.start()
        try:
            self.assertTrue(refilled.wait(3), 'an idle slot waited for the slow game instead of accepting another match')
            self.assertNotIn(1, service.committed)
        finally:
            release_slow.set()
            runner.join(5)
        self.assertFalse(runner.is_alive())
        self.assertEqual(failures, [])
        self.assertEqual(service.committed, list(range(6)))
        self.assertEqual(service.store.get('tournament', 't')['phase'], 'playoffs')

    def test_pause_drains_assigned_games_then_resumes_without_repeating_results(self):
        service = self.service()
        assigned = []

        def simulate(tid, t, match, verbose, worker_id):
            assigned.append(match['index'])
            if match['index'] == 0:
                with service.lock:
                    current = service.store.get('tournament', tid)
                    current['status'] = 'paused'
                    service.save(current)
            return dict(index=match['index'], seed=match['seed'])
        service.simulate = simulate
        service.run_regular('t')
        self.assertEqual(sorted(assigned), [0, 1])
        self.assertEqual(service.committed, [0, 1])
        current = service.store.get('tournament', 't')
        current['status'] = 'running'
        service.save(current)
        service.run_regular('t')
        self.assertEqual(sorted(assigned), list(range(6)))
        self.assertEqual(service.committed, list(range(6)))

    def test_worker_error_is_propagated_and_unfinished_match_is_not_counted(self):
        service = self.service(2)

        def simulate(tid, t, match, verbose, worker_id):
            raise RuntimeError('worker failed')
        service.simulate = simulate
        with self.assertRaisesRegex(RuntimeError, 'worker failed'):
            service.run_regular('t')
        self.assertEqual(service.store.get('tournament', 't')['completed'], 0)

    def test_playoff_run_interleaves_round_and_full_playoffs_with_monotonic_order(self):
        import copy
        from config.combat_defaults import DEFAULTS
        from simulation.tournament_playoffs import DEFAULT_CONFIG, build

        temp = self.enterContext(tempfile.TemporaryDirectory())
        service = Tournaments.__new__(Tournaments)
        service.store = Store(Path(temp) / 'games.sqlite3')
        service.lock = threading.RLock()
        service.threads = set()
        service.workers = {}
        service.queue = SimpleNamespace(workers=2)
        service.management = SimpleNamespace(runtime=Path(temp))
        cfg = copy.deepcopy(DEFAULTS)
        cfg.update(BO_N_PLAYIN=3, BO_N_QF=3, BO_N_SF=3, BO_N_FINAL=3)
        playoff = dict(copy.deepcopy(DEFAULT_CONFIG), format='playin12', draw='ranked')
        ranked = list(range(12))
        graph = build(ranked, 5, cfg, playoff)
        doc = dict(
            id='tp', owner='p', format='1v1', seed=5, revision=0, phase='playoffs',
            status='running', operation='round', selected='PI1', current=None,
            teams=[[f'Y{i + 1}'] for i in ranked], schedule=[], completed=0,
            standings=[dict(id=i, team=[f'Y{i + 1}'], points=100 - i, wins=1, battles=1) for i in ranked],
            settings=cfg, playoff=playoff, logs=[], results=[], requests=[], **graph,
        )
        service.store.put('tournament', doc)

        played = []

        def fake_simulate(tid, t, match, verbose=False, worker_id=None):
            played.append((t['current']['series'], match['seed']))
            return dict(winner='Y', rounds=2)

        service.simulate = fake_simulate
        service.run('tp')
        after_round = service.store.get('tournament', 'tp')
        self.assertEqual(after_round['status'], 'paused')
        self.assertEqual(after_round['phase'], 'playoffs')
        # BO3 sweep by Y -> 2 games each, strictly interleaved PI1..PI4 G1 then PI1..PI4 G2.
        self.assertEqual([sid for sid, _ in played], ['PI1', 'PI2', 'PI3', 'PI4', 'PI1', 'PI2', 'PI3', 'PI4'])
        self.assertTrue(all(len(s['games']) == 0 for s in after_round['series'] if s['round'] != 'PI'))
        self.assertEqual(after_round['playoff_game_seq'], 8)
        self.assertEqual([g['order'] for s in after_round['series'] if s['round'] == 'PI' for g in s['games']],
                         [1, 5, 2, 6, 3, 7, 4, 8])

        # Now run remaining playoffs -> QF interleaved, then SF interleaved, then BRONZE, then FINAL.
        after_round.update(status='running', operation='playoffs', selected=None)
        service.save(after_round)
        played.clear()
        service.run('tp')
        done = service.store.get('tournament', 'tp')
        self.assertEqual(done['phase'], 'done')
        self.assertEqual([sid for sid, _ in played], [
            'QF1', 'QF2', 'QF3', 'QF4', 'QF1', 'QF2', 'QF3', 'QF4',
            'SF1', 'SF2', 'SF1', 'SF2',
            'BRONZE', 'BRONZE',
            'FINAL', 'FINAL',
        ])
        all_orders = sorted(g['order'] for s in done['series'] for g in s['games'])
        self.assertEqual(all_orders, list(range(1, 25)))

    def test_round_op_runs_one_active_wave_regardless_of_selected_series(self):
        import copy
        from config.combat_defaults import DEFAULTS
        from simulation.tournament_playoffs import DEFAULT_CONFIG, build

        temp = self.enterContext(tempfile.TemporaryDirectory())
        service = Tournaments.__new__(Tournaments)
        service.store = Store(Path(temp) / 'games.sqlite3')
        service.lock = threading.RLock()
        service.threads = set()
        service.workers = {}
        service.queue = SimpleNamespace(workers=2)
        service.management = SimpleNamespace(runtime=Path(temp))
        cfg = copy.deepcopy(DEFAULTS)
        cfg.update(BO_N_PLAYIN=3, BO_N_QF=3, BO_N_SF=3, BO_N_FINAL=3)
        playoff = dict(copy.deepcopy(DEFAULT_CONFIG), format='playin12', draw='ranked')
        ranked = list(range(12))
        graph = build(ranked, 9, cfg, playoff)
        doc = dict(
            id='tr', owner='p', format='1v1', seed=9, revision=0, phase='playoffs',
            status='running', operation='round', selected='FINAL', current=None,
            teams=[[f'Y{i + 1}'] for i in ranked], schedule=[], completed=0,
            standings=[dict(id=i, team=[f'Y{i + 1}'], points=100 - i, wins=1, battles=1) for i in ranked],
            settings=cfg, playoff=playoff, logs=[], results=[], requests=[], **graph,
        )
        service.store.put('tournament', doc)

        played = []
        service.simulate = lambda tid, t, match, verbose=False, worker_id=None: (
            played.append(t['current']['series']), dict(winner='Y', rounds=2)
        )[1]

        # Selecting unready future match FINAL still runs one active round (PI).
        service.run('tr')
        self.assertEqual(played, ['PI1', 'PI2', 'PI3', 'PI4', 'PI1', 'PI2', 'PI3', 'PI4'])

        # Selecting already-finished match PI1 runs the next active round (QF).
        played.clear()
        cur = service.store.get('tournament', 'tr')
        cur.update(status='running', operation='round', selected='PI1')
        service.save(cur)
        service.run('tr')
        self.assertEqual(played, ['QF1', 'QF2', 'QF3', 'QF4', 'QF1', 'QF2', 'QF3', 'QF4'])
