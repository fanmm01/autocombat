"""Report transformations must preserve paired effects and normalization."""

from pathlib import Path
import sys
import unittest

ANALYSIS = Path(__file__).resolve().parents[2] / 'scripts/analysis'
sys.path.insert(0, str(ANALYSIS))
from build_decision_report_data import cohort, complete_shared_blocks, fixed_design_halfwidth
from rating_v2 import block_schedule


class DecisionReportTests(unittest.TestCase):
    def fixtures(self, advantage=False):
        config = dict(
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
        records = {}
        for block in range(4):
            for task in block_schedule(config, block):
                delta = 0
                if advantage:
                    delta = (0.5 if task['candidates'][0][0] == 'Y1' else 0) - (
                        0.5 if task['candidates'][1][0] == 'Y1' else 0
                    )
                records[task['id']] = dict(task=task, delta=delta, bouts=[], natural_delta=delta)
        return config, records

    def test_equivalent_versions_have_fifty_and_nonzero_uncertainty(self):
        config, records = self.fixtures()
        report = cohort([config, config], [records, records], [0, 1, 2, 3])
        for row in report['rows']:
            self.assertEqual((row['before'], row['after'], row['change']), (50, 50, 0))
            self.assertEqual(row['blocks'], 4)
            self.assertLess(*row['change_ci'])

    def test_paired_changes_keep_sign_and_zero_sum_reference(self):
        config, before = self.fixtures()
        _, after = self.fixtures(advantage=True)
        rows = cohort([config, config], [before, after], [0, 1, 2, 3])['rows']
        winner = next(r for r in rows if r['serial'] == 'Y1')
        self.assertEqual((winner['before'], winner['after'], winner['change']), (50, 75, 25))
        self.assertAlmostEqual(sum(r['after'] for r in rows) / len(rows), 50)
        reverse = cohort([config, config], [after, before], [0, 1, 2, 3])['rows']
        self.assertEqual(next(r for r in reverse if r['serial'] == 'Y1')['change'], -25)

    def test_missing_task_removes_whole_block_from_full_cohort(self):
        config, left = self.fixtures()
        right = dict(left)
        omitted = next(iter(right))
        right.pop(omitted)
        self.assertEqual(complete_shared_blocks(config, left, right), [1, 2, 3])

    def test_fixed_horizon_bound_uses_independent_cells_not_bout_replicates(self):
        import math

        alpha = 0.05 / (3 * 134)
        radius = fixed_design_halfwidth([4] * 12, alpha)
        self.assertAlmostEqual(radius, 100 * math.sqrt(2 * math.log(2 / alpha) / 48))
        self.assertGreater(fixed_design_halfwidth([4] * 2, alpha), radius)
        self.assertAlmostEqual(fixed_design_halfwidth([8] * 12, alpha), radius / math.sqrt(2))

    def test_fixed_horizon_bound_rejects_unobserved_strata(self):
        self.assertIsNone(fixed_design_halfwidth([4, 0], 0.05))
        with self.assertRaises(ValueError):
            fixed_design_halfwidth([4], 0)


if __name__ == '__main__':
    unittest.main()
