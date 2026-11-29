"""Statistical and resource contracts using synthetic, mutable-value-free cases."""

import copy
import hashlib
import json
import math
from pathlib import Path
import random
import statistics
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[2] / 'scripts/analysis'
sys.path.insert(0, str(SCRIPTS))
from rating_accumulator import Accumulator
from rating_design import (
    allocate_counts,
    cells,
    choose_repeats,
    fingerprint,
    make_ring,
    algorithm_hash,
)
from rating_economy import recommendation, decision
from rating_inference import alpha_ledger, bootstrap_vectors, checkpoint_counts, stratified_interval
from rating_result_store import ResultStore, context_id, read_journal
from rating_rng_protocol import EventRandom
from rating_report import build_report


def config():
    return dict(
        seed=17,
        anchor_hash='frozen',
        roles={
            'A': 'support',
            'B': 'ranged',
            'C': 'bruiser',
            'D': 'assassin',
            'E': 'summoner',
            'F': 'ranged',
        },
        specs={'classic': dict(serials=list('ABCDEF'), stars=[1], strata=[['classic_open', 2]])},
        economy=dict(weight=0.7, penalty=10, reference=3),
        epsilon=3,
    )


def result(task, delta=0):
    return dict(task=task, delta=delta, bouts=[], natural_delta=delta, elapsed=1, cpu_seconds=0.9)


class RatingV3Tests(unittest.TestCase):
    def test_source_run_uses_frozen_metadata_without_live_manifest(self):
        from unittest.mock import patch
        from rating_v3 import parser, prepare
        from rating_design import freeze_anchor

        cfg = config()
        cfg.update(
            settings={},
            weights_hash='frozen-weights',
            source_hashes={},
            costs={},
            suites=['classic'],
        )
        bank = freeze_anchor([], {}, cfg['weights_hash'], {})
        with tempfile.TemporaryDirectory() as temporary:
            p = Path(temporary)
            (p / 'manifest.json').write_text(json.dumps(cfg), encoding='utf8')
            (p / 'anchors.json').write_text(json.dumps(bank), encoding='utf8')
            args = parser().parse_args(
                ['--source-run', str(p), '--suites', 'classic', '--team-sizes', '2']
            )
            with patch(
                'rating_v3.manifest',
                side_effect=AssertionError('live source must not be consulted'),
            ):
                frozen, loaded = prepare(args)
            self.assertEqual(frozen['source_hashes'], {})
            self.assertEqual(loaded['hash'], bank['hash'])

    def test_invalid_alpha_ledger_cannot_be_loaded_as_confirmation(self):
        from rating_v3 import validate_design, claims

        cfg = config()
        identifiers = cells(cfg)
        design = dict(
            seed=cfg['seed'],
            algorithm_hash=algorithm_hash(),
            specs=cfg['specs'],
            roles=cfg['roles'],
            anchor_hash=cfg['anchor_hash'],
            economics=cfg['economy'],
            epsilon=cfg['epsilon'],
            rng_protocol='legacy',
            repeats={},
            allocation=dict(counts=dict.fromkeys(identifiers, 2)),
            checkpoints=checkpoint_counts(dict.fromkeys(identifiers, 2)),
            alpha_ledger=alpha_ledger(claims(cfg)),
        )
        validate_design(cfg, design)
        design['alpha_ledger']['alpha_per_claim_checkpoint'] *= 2
        with self.assertRaises(ValueError):
            validate_design(cfg, design)

    def test_event_substream_survives_unrelated_branch_draws(self):
        def attack(rng):
            return rng.randint(1, 100)

        def unrelated(rng):
            return rng.random()

        a, b = EventRandom(31), EventRandom(31)
        for _ in range(50):
            unrelated(a)
            self.assertEqual(attack(a), attack(b))

    def test_team_synergy_is_recovered_without_solo_bonus(self):
        cfg = config()
        cell = next(iter(cells(cfg).values()))
        acc = Accumulator()
        for replica in range(1000):
            for task in make_ring(cfg, cell, replica, 'validate', 1):
                points = []
                for candidate, _ in task['candidates']:
                    team = {candidate, *[s for s, _ in task['allies']]}
                    points.append(1.0 if {'A', 'C'} <= team else 0.5)
                acc.add(result(task, points[0] - points[1]))
        vectors = list(next(iter(acc.vectors.values())).values())
        self.assertAlmostEqual(statistics.fmean(v['A'] for v in vectors), 0.1, delta=0.03)
        self.assertAlmostEqual(statistics.fmean(v['C'] for v in vectors), 0.1, delta=0.03)
        self.assertAlmostEqual(statistics.fmean(v['B'] for v in vectors), -0.05, delta=0.03)

    def test_journal_tail_recovery_keeps_backup_and_rejects_middle_corruption(self):
        task = make_ring(config(), next(iter(cells(config()).values())), 0, 'validate', 2)[0]
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / 'results.jsonl'
            path.write_text(json.dumps(result(task)) + '\n' + '{"task":', encoding='utf8')
            with self.assertRaises(ValueError):
                read_journal(path)
            rows = read_journal(path, recover_tail=True)
            self.assertEqual(len(rows), 1)
            self.assertEqual(len(list(path.parent.glob('*.bak'))), 1)
            self.assertEqual(read_journal(path), rows)
            path.write_text('{bad}\n' + json.dumps(result(task)) + '\n', encoding='utf8')
            with self.assertRaises(ValueError):
                read_journal(path, recover_tail=True)

    def test_hard_deadline_terminates_only_owned_pool(self):
        import time
        from concurrent.futures import Future
        from unittest.mock import patch
        from rating_scheduler import BudgetExecutor

        class Process:
            pid = 2147483647

            def __init__(self):
                self.alive = True

            def is_alive(self):
                return self.alive

            def terminate(self):
                self.alive = False

        class Pool:
            def __init__(self, **kwargs):
                self.process = Process()
                self._processes = {1: self.process}
                self.closed = False

            def submit(self, *args):
                return Future()

            def shutdown(self, **kwargs):
                self.closed = True

        with patch('rating_scheduler.ProcessPoolExecutor', Pool):
            executor = BudgetExecutor(1, '.', {}, None, time.time() + 0.02, 100)
            flushed = []
            executor.on_wait = lambda: flushed.append(True)
            executor.run(
                [dict(id='owned', panel='uniform')], time.time() + 1, lambda x: None, lambda x: None
            )
            self.assertEqual(executor.stop_reason, 'hard_deadline')
            self.assertFalse(executor.pool.process.alive)
            self.assertTrue(executor.pool.closed)
            self.assertEqual(executor.interrupted, ['owned'])
            self.assertTrue(flushed)

    def test_economic_cost_doubling_and_same_star_scope(self):
        a = recommendation(70, [60, 80], 3)
        b = recommendation(70, [60, 80], 6)
        self.assertAlmostEqual(a['score'] - b['score'], 3)
        self.assertEqual(a['interval'], [57, 71])
        self.assertEqual(a['score'], recommendation(70, [60, 80], 3, star=3)['score'])
        self.assertEqual(recommendation(70, [0, 100])['score'], 70)
        for kwargs in [
            dict(cost=0),
            dict(cost=-1),
            dict(cost=math.nan),
            dict(weight=2),
            dict(penalty=math.nan),
        ]:
            with self.assertRaises(ValueError):
                recommendation(50, [0, 100], **kwargs)

    def test_decision_distinguishes_equivalence_from_ignorance(self):
        self.assertEqual(decision([-100, 100]), 'unresolved')
        self.assertEqual(decision([-2, 2]), 'within_tolerance')
        self.assertEqual(decision([4, 10]), 'meaningful_increase')
        self.assertEqual(decision([-10, -4]), 'meaningful_decrease')

    def test_phases_are_disjoint_and_rings_balanced(self):
        cfg = config()
        for cell in cells(cfg).values():
            rings = [make_ring(cfg, cell, 0, p, 2) for p in ('pilot', 'explore', 'validate')]
            self.assertEqual(rings[0], make_ring(cfg, cell, 0, 'pilot', 2))
            self.assertFalse({t['id'] for t in rings[0]} & {t['id'] for t in rings[2]})
            for task in rings[0]:
                candidates = {s for s, _ in task['candidates']}
                background = [s for s, _ in task['allies'] + task['opponents']]
                self.assertFalse(candidates & set(background))
                self.assertEqual(len(background), len(set(background)))
        ring = make_ring(cfg, next(iter(cells(cfg).values())), 0, 'validate', 2)
        appearances = {r: sum(r in [s for s, _ in t['candidates']] for t in ring) for r in 'ABCDEF'}
        self.assertEqual(set(appearances.values()), {2})

    def test_incremental_ring_means_and_failure_recovery(self):
        cfg = config()
        cell = next(iter(cells(cfg).values()))
        acc = Accumulator()
        tasks = make_ring(cfg, cell, 0, 'validate', 2)
        acc.add(dict(task=tasks[0], error='interrupted'))
        self.assertEqual(acc.failures, 1)
        for task in reversed(tasks):
            delta = (0.5 if task['candidates'][0][0] == 'A' else 0) - (
                0.5 if task['candidates'][1][0] == 'A' else 0
            )
            acc.add(result(task, delta))
            acc.add(result(task, delta))
        self.assertEqual(acc.groups, 6)
        self.assertEqual(acc.failures, 0)
        vector = next(iter(acc.vectors.values()))[0]
        self.assertAlmostEqual(sum(vector.values()), 0)
        self.assertGreater(vector['A'], 0)
        self.assertFalse(acc.pending)

    def test_cache_rebinds_analysis_metadata_but_rejects_combat_changes(self):
        task = make_ring(config(), next(iter(cells(config()).values())), 0, 'validate', 2)[0]
        with tempfile.TemporaryDirectory() as temp:
            store = ResultStore(Path(temp) / 'cache.sqlite')
            store.register('run', {'design': 1})
            store.put(result(task), 'combat-a', 'run')
            store.flush()
            rebound = dict(task, phase='other-analysis', id='other-id')
            hit = store.get(rebound, 'combat-a', 'run')
            self.assertEqual(hit['task']['id'], 'other-id')
            self.assertEqual(hit['delta'], 0)
            self.assertIsNone(store.get(task, 'combat-b', 'run'))
            changed = copy.deepcopy(task)
            changed['seeds'][0] += 1
            self.assertNotEqual(context_id(changed), context_id(task))
            with self.assertRaises(ValueError):
                store.put(result(task, 1), 'combat-a', 'run')
            with self.assertRaises(ValueError):
                store.register('run', {'design': 2})
            store.prune_unreferenced()
            self.assertIsNotNone(store.get(task, 'combat-a', 'run'))
            store.close()

    def test_cache_transaction_is_recoverable(self):
        task = make_ring(config(), next(iter(cells(config()).values())), 0, 'validate', 2)[0]
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'cache.sqlite'
            store = ResultStore(path)
            store.register('run', {})
            store.put(result(task), 'a', 'run')
            store.close()
            store = ResultStore(path)
            self.assertIsNotNone(store.get(task, 'a', 'run'))
            store.close()

    def test_weighted_interval_uses_information_across_strata(self):
        a = stratified_interval({'a': [0] * 10}, {'a': 1}, 0.05)
        b = stratified_interval({'a': [0] * 10, 'b': [0] * 10}, {'a': 0.5, 'b': 0.5}, 0.05)
        self.assertLess(b['half_width'], a['half_width'])
        self.assertEqual(a['mean'], b['mean'])
        self.assertEqual(stratified_interval({'a': [0]}, {'a': 1}, 0.05)['interval'], [-1, 1])
        with self.assertRaises(ValueError):
            stratified_interval({'a': [2, 2]}, {'a': 1}, 0.05)
        with self.assertRaises(ValueError):
            stratified_interval({'a': [0, 0]}, {'a': 0.5}, 0.05)

    def test_finite_checkpoint_ledger_and_missing_prefix(self):
        ledger = alpha_ledger(['a', 'b', 'c'])
        self.assertLessEqual(ledger['total_alpha'], 0.05 + 1e-12)
        cfg = config()
        all_cells = cells(cfg)
        design = dict(
            alpha_ledger=ledger, checkpoints=checkpoint_counts(dict.fromkeys(all_cells, 4))
        )
        acc = Accumulator()
        for cell in all_cells.values():
            for n in (0, 2):
                for task in make_ring(cfg, cell, n, 'validate', 2):
                    acc.add(result(task))
        report = build_report(cfg, design, acc, diagnostics_seconds=0)
        self.assertTrue(all(not r['formal'] for r in report['rows']))
        for cell in all_cells.values():
            for task in make_ring(cfg, cell, 1, 'validate', 2):
                acc.add(result(task))
        report = build_report(cfg, design, acc, diagnostics_seconds=0)
        self.assertTrue(all(r['formal'] and r['checkpoint'] == 1 for r in report['rows']))
        self.assertTrue(all(r['score'] == 50 for r in report['rows']))

    def test_joint_bootstrap_preserves_between_role_dependence(self):
        vectors = [{'A': -0.5, 'B': 0.5}, {'A': 0.5, 'B': -0.5}]
        ci = bootstrap_vectors({'s': vectors}, {'s': 1}, 17, 100)
        self.assertAlmostEqual(ci['A'][0], -ci['B'][1])
        self.assertAlmostEqual(ci['A'][1], -ci['B'][0])

    def test_cost_aware_sampling_and_repeat_selection(self):
        all_cells = cells(config())
        plan = allocate_counts(all_cells, {}, 60, 2)
        self.assertTrue(all(n >= 2 for n in plan['counts'].values()))
        self.assertEqual(choose_repeats(0.01, 0.2), 1)
        self.assertEqual(choose_repeats(0.4, 0.01), 4)
        self.assertEqual(choose_repeats(0.1, 0.1), 2)
        partial = dict.fromkeys(all_cells, None)
        pilot = {key: dict(ring_worker_seconds=0, variance=0.25) for key in partial}
        first = next(iter(pilot))
        pilot[first]['ring_worker_seconds'] = 30
        plan = allocate_counts(all_cells, pilot, 600, 2)
        self.assertLess(max(plan['counts'].values()), 100)

    def test_anchor_bank_fixture_is_phase_independent_but_reused_across_versions(self):
        cfg = config()
        cell = next(c for c in cells(cfg).values() if c['panel'] == 'anchor')
        validation = make_ring(cfg, cell, 0, 'validate', 2)
        self.assertEqual(validation, make_ring(cfg, cell, 0, 'validate', 2))
        self.assertTrue(all('anchor_fixture' in t for t in validation))
        same_fixture = {}
        for phase in ('pilot', 'explore', 'validate'):
            for replica in range(12):
                for task in make_ring(cfg, cell, replica, phase, 1):
                    key = (task['candidates'][0][0], task['anchor_fixture'])
                    background = (task['allies'], task['opponents'])
                    if key in same_fixture:
                        self.assertEqual(same_fixture[key], background)
                    same_fixture[key] = background

    def test_precision_stop_uses_only_declared_complete_checkpoints(self):
        from rating_report import precision_reached

        cfg = config()
        all_cells = cells(cfg)
        design = dict(
            alpha_ledger=alpha_ledger(['test']),
            checkpoints=checkpoint_counts(dict.fromkeys(all_cells, 2)),
        )
        acc = Accumulator()
        self.assertFalse(precision_reached(cfg, design, acc, 100))
        uniform = next(c for c in all_cells.values() if c['panel'] == 'uniform')
        for replica in (0, 1):
            for task in make_ring(cfg, uniform, replica, 'validate', 1):
                acc.add(result(task))
        self.assertTrue(precision_reached(cfg, design, acc, 100))
        self.assertFalse(precision_reached(cfg, design, acc, 0.01))

    def test_event_rng_replay_state_and_uniform_marginals(self):
        def draws(rng):
            return [rng.randint(1, 6) for _ in range(6000)]

        a, b = EventRandom(17), EventRandom(17)
        self.assertEqual(draws(a), draws(b))
        a.begin_action(2, 'actor')
        state = a.getstate()
        expected = draws(a)
        a.setstate(state)
        self.assertEqual(expected, draws(a))
        self.assertLess(abs(statistics.fmean(expected) - 3.5), 0.1)
        self.assertEqual(
            sum(a.draws.values()),
            sum(b.draws.values()) + sum(v for k, v in a.draws.items() if k not in b.draws),
        )

    def test_known_means_are_covered_at_all_declared_checks(self):
        # Cheap model-level calibration, not an assertion about volatile cards.
        misses = 0
        ledger = alpha_ledger(['mean'], 3)
        for trial in range(200):
            rng = random.Random(trial)
            series = {s: [rng.choice([-1, 1]) for _ in range(80)] for s in ('a', 'b', 'c')}
            for count in (20, 40, 80):
                estimate = stratified_interval(
                    {k: v[:count] for k, v in series.items()},
                    dict.fromkeys(series, 1 / 3),
                    ledger['alpha_per_claim_checkpoint'],
                )
                if not estimate['interval'][0] <= 0 <= estimate['interval'][1]:
                    misses += 1
                    break
        self.assertLessEqual(misses, 10)

    def test_version_comparison_requires_matching_frozen_evidence(self):
        from compare_rating_v3 import compare
        from rating_v3 import claims

        cfg = config()
        all_cells = cells(cfg)
        design = dict(
            seed=cfg['seed'],
            algorithm_hash=algorithm_hash(),
            specs=cfg['specs'],
            roles=cfg['roles'],
            anchor_hash=cfg['anchor_hash'],
            economics=cfg['economy'],
            epsilon=cfg['epsilon'],
            rng_protocol='legacy',
            repeats={},
            allocation=dict(counts=dict.fromkeys(all_cells, 2)),
            alpha_ledger=alpha_ledger(claims(cfg)),
            checkpoints=checkpoint_counts(dict.fromkeys(all_cells, 2)),
        )
        with tempfile.TemporaryDirectory() as temp:
            folders = [Path(temp) / v for v in ('old', 'new')]
            for index, folder in enumerate(folders):
                folder.mkdir()
                entries = []
                for cell in all_cells.values():
                    vectors = {str(n): dict.fromkeys('ABCDEF', index * 0.2) for n in range(2)}
                    entries.append(
                        dict(
                            cell=[
                                'validate',
                                cell['panel'],
                                cell['suite'],
                                cell['star'],
                                cell['arena'],
                                cell['size'],
                            ],
                            rings=vectors,
                        )
                    )
                for name, value in [
                    ('manifest.json', cfg),
                    ('design.json', design),
                    ('rings.json', entries),
                ]:
                    (folder / name).write_text(json.dumps(value), encoding='utf8')
                evidence = {
                    p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.iterdir()
                }
                (folder / 'evidence.json').write_text(
                    json.dumps(dict(sha256=evidence)), encoding='utf8'
                )
            report = compare(*folders)
            self.assertTrue(all(abs(r['change'] - 10) < 1e-10 for r in report['rows']))
            (folders[0] / 'rings.json').write_text('[]', encoding='utf8')
            with self.assertRaises(ValueError):
                compare(*folders)


if __name__ == '__main__':
    unittest.main()
