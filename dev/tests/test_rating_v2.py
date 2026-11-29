"""Statistical contracts independent of production roster numbers or rankings."""

import importlib.util
import copy
import json
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest

PATH = Path(__file__).resolve().parents[2] / 'scripts/analysis/rating_v2.py'
spec = importlib.util.spec_from_file_location('rating_v2', PATH)
rating = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rating)


class PairedRatingTests(unittest.TestCase):
    def test_cold_worker_and_warm_worker_have_identical_seeded_bouts(self):
        # Synthetic modules reproduce an import-time RNG consumer without
        # depending on production character values or combat outcomes.
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            (folder / 'ai_battle.py').write_text(
                'import random\n'
                'class Tournament:\n'
                ' def __init__(self):\n'
                '  random.getrandbits(128); self.char_map={"A":{}}\n'
                ' def init_characters(self): pass\n'
                ' def battle(self,*args):\n'
                '  return None,None,None,{"winner":"Y","rounds":random.getrandbits(32)}\n'
                'tournament=Tournament()\n',
                encoding='utf-8',
            )
            (folder / 'autochess_match.py').write_text('', encoding='utf-8')
            code = """
import sys
sys.path.insert(0, sys.argv[1])
import rating_v2 as r
r._worker_init(sys.argv[2], {})
task=dict(suite='classic', candidates=[['A',1],['B',1]], allies=[],
          opponents=[['C',1]], arena='classic_open', kind='comparison', seeds=[17])
first=r.run_task(task); second=r.run_task(task)
assert not first.get('error'), first
assert not second.get('error'), second
assert first['bouts']==second['bouts'], (first,second)
"""
            subprocess.run(
                [sys.executable, '-c', code, str(PATH.parent), str(folder)],
                check=True,
                capture_output=True,
                text=True,
            )

    def config(self):
        return dict(
            seed=17,
            repeats=2,
            specs={
                'classic': dict(
                    serials=['Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6'],
                    stars=[1],
                    strata=[['classic_open', 2]],
                )
            },
        )

    def results(self, delta, blocks=3):
        config = self.config()
        records = []
        for block in range(blocks):
            for task in rating.block_schedule(config, block):
                records.append(dict(task=task, delta=delta(task), bouts=[], natural_delta=0))
        return config, records

    def test_schedule_is_repeatable_and_pairs_share_background_and_seeds(self):
        config = self.config()
        first = rating.block_schedule(config, 0)
        self.assertEqual(first, rating.block_schedule(config, 0))
        self.assertNotEqual(first, rating.block_schedule(config, 1))
        for task in first:
            if task['kind'] != 'comparison':
                continue
            excluded = {candidate[0] for candidate in task['candidates']}
            self.assertFalse(excluded & {s for s, _ in task['allies'] + task['opponents']})
            self.assertEqual(len(set(task['seeds'])), 2)

    def test_identical_roles_have_fifty_and_duplicate_mirrors_do_not_add_samples(self):
        config, results = self.results(lambda task: 0)
        report = rating.summarize(config, results)
        self.assertTrue(all(row['score'] == 50 for row in report['rows']))
        self.assertTrue(all(row['independent_blocks'] == 3 for row in report['rows']))
        self.assertEqual(report, rating.summarize(config, results + results))

    def test_known_positive_replacement_contribution_orders_roles(self):
        def delta(task):
            candidates = task['candidates']
            return (0.5 if candidates[0][0] == 'Y1' else 0) - (
                0.5 if candidates[1][0] == 'Y1' else 0
            )

        config, results = self.results(delta, blocks=20)
        report = rating.summarize(config, results)
        self.assertEqual(report['rows'][0]['serial'], 'Y1')
        self.assertGreater(report['rows'][0]['score'], 50)

    def test_insufficient_samples_never_produce_zero_width_certainty(self):
        config, results = self.results(lambda task: 0, blocks=1)
        row = rating.summarize(config, results)['rows'][0]
        self.assertIsNone(row['score'])
        self.assertEqual(row['contribution_ci_pp'], [-100, 100])
        _, low, high = rating.empirical_bernstein([0] * 20, 0.05)
        self.assertLess(low, high)

    def test_failed_or_incomplete_block_is_not_a_complete_independent_sample(self):
        config, results = self.results(lambda task: 0)
        task = results[0]['task']
        results[0] = dict(task=task, error='controlled failure')
        report = rating.summarize(config, results)
        self.assertNotIn(task['block'], report['complete_blocks'])
        self.assertEqual(report['failed_groups'], 1)

    def test_both_autochess_rulesets_share_reference_compositions_and_seeds(self):
        config = self.config()
        config['specs']['standard'] = config['specs'].pop('classic')
        config['specs']['half_hs'] = config['specs']['standard']
        tasks = rating.block_schedule(config, 0)
        standard = [
            {k: v for k, v in task.items() if k not in ('id', 'suite')}
            for task in tasks
            if task['suite'] == 'standard'
        ]
        half = [
            {k: v for k, v in task.items() if k not in ('id', 'suite')}
            for task in tasks
            if task['suite'] == 'half_hs'
        ]
        self.assertEqual(sorted(standard, key=str), sorted(half, key=str))

    def test_schedule_reuse_allows_source_changes_but_rejects_changed_context(self):
        config = self.config()
        document = dict(manifest=copy.deepcopy(config), tasks=rating.block_schedule(config, 0))
        changed = dict(config, source_hashes={'battle_engine.py': 'new-source'})
        self.assertEqual(rating.validate_schedule(document, changed), document['tasks'])
        document['tasks'][0]['seeds'][0] += 1
        with self.assertRaises(ValueError):
            rating.validate_schedule(document, changed)

    def test_cross_version_comparison_pairs_blocks_instead_of_mirrors(self):
        from compare_rating_v2 import compare

        config, before = self.results(lambda task: 0)
        _, after = self.results(
            lambda task: (
                (0.5 if task['candidates'][0][0] == 'Y1' else 0)
                - (0.5 if task['candidates'][1][0] == 'Y1' else 0)
            )
        )
        with tempfile.TemporaryDirectory() as temporary:
            folders = [Path(temporary) / name for name in ('before', 'after')]
            for index, (folder, results) in enumerate(zip(folders, (before, after))):
                rating.atomic_json(
                    folder / 'manifest.json', dict(config, source_hashes={'fixture.py': str(index)})
                )
                for result in results:
                    rating.atomic_json(
                        folder / 'results' / (result['task']['id'] + '.json'), result
                    )
            report = compare(*folders)
            row = next(r for r in report['rows'] if r['serial'] == 'Y1')
            self.assertEqual(row['contribution_change_pp'], 50)
            self.assertEqual(row['strata'][0]['blocks'], 3)
            self.assertEqual(row['direction'], 'unresolved')
            # Repeating the same run is zero change, with nonzero uncertainty.
            same = compare(folders[0], folders[0])['rows'][0]
            self.assertEqual(same['contribution_change_pp'], 0)
            self.assertLess(*same['contribution_change_ci_pp'])

    def test_confidence_sequence_covers_known_bounded_means_at_repeated_looks(self):
        import random

        for truth in (-0.5, 0, 0.5):
            misses = 0
            for trial in range(100):
                rng = random.Random(1000 + trial)
                values = [1.0 if rng.random() < (truth + 1) / 2 else -1.0 for _ in range(400)]
                if any(
                    not low <= truth <= high
                    for _, low, high in (
                        rating.empirical_bernstein(values[:n], 0.05)
                        for n in (25, 50, 100, 200, 400)
                    )
                ):
                    misses += 1
            self.assertLessEqual(misses, 5, truth)


if __name__ == '__main__':
    unittest.main()
