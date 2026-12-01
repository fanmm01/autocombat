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
