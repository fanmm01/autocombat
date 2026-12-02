import math
import unittest

from rigoreval import (
    ClaimSpec,
    Evaluation,
    EvaluationPlan,
    preview_precision,
    required_sample_counts,
)


class PrecisionTests(unittest.TestCase):
    def setUp(self):
        self.plan = EvaluationPlan(
            {
                'a': ClaimSpec({'easy': 0.25, 'hard': 0.75}, (-1, 1), 0),
                'b': ClaimSpec({'easy': 0.5, 'hard': 0.5}, (-2, 2), 0),
            },
            [{'easy': 32, 'hard': 64}, {'easy': 64, 'hard': 128}],
        )

    def scaled_preview(self, factor):
        final = {stratum: n * factor for stratum, n in self.plan.checkpoints[-1].items()}
        plan = EvaluationPlan(self.plan.claims, [self.plan.checkpoints[0], final])
        return preview_precision(plan)[2]

    def test_preview_matches_hand_calculation_and_interval(self):
        plan = self.plan
        expected = 2 * math.sqrt(
            math.log(2 / plan.alpha_per_look) * (0.25**2 / 32 + 0.75**2 / 64) / 2
        )
        self.assertAlmostEqual(preview_precision(plan)[1]['a'], expected, delta=1e-12)
        evaluation = Evaluation(plan)
        for stratum, count in plan.checkpoints[0].items():
            for index in range(count):
                evaluation.add_block(stratum, index, {'a': 0, 'b': 0})
        low, high = evaluation.report().estimates['a'].interval
        self.assertAlmostEqual(low, -expected, delta=1e-12)
        self.assertAlmostEqual(high, expected, delta=1e-12)

    def test_smallest_multiple_hits_target_in_every_claim(self):
        targets = {'a': self.scaled_preview(3)['a'], 'b': self.scaled_preview(5)['b']}
        self.assertEqual(required_sample_counts(self.plan, targets), {'easy': 320, 'hard': 640})
        self.assertTrue(
            all(self.scaled_preview(5)[name] <= limit for name, limit in targets.items())
        )
        self.assertGreater(self.scaled_preview(4)['b'], targets['b'])
        self.assertEqual(
            required_sample_counts(self.plan, {'a': targets['a']}), {'easy': 192, 'hard': 384}
        )
        self.assertEqual(
            required_sample_counts(self.plan, self.scaled_preview(1)), {'easy': 64, 'hard': 128}
        )

    def test_unclipped_radius_and_unrepresentable_inputs(self):
        small = EvaluationPlan({'a': ClaimSpec({'s': 1}, (-1, 1), 0)}, [{'s': 2}])
        self.assertGreater(preview_precision(small)[1]['a'], 1)
        for targets in (
            {},
            {'unknown': 1},
            {'a': True},
            {'a': 0},
            {'a': math.nan},
            {'a': math.inf},
        ):
            with self.subTest(targets=targets), self.assertRaises(ValueError):
                required_sample_counts(self.plan, targets)
        with self.assertRaisesRegex(ValueError, 'unrepresentable sample counts'):
            required_sample_counts(self.plan, {'a': math.ulp(0.0)})
        enormous = EvaluationPlan(
            {'a': ClaimSpec({'s': 1}, (-5e307, 5e307), 0)}, [{'s': 2}], alpha=math.ulp(0.0)
        )
        with self.assertRaisesRegex(ValueError, 'unrepresentable'):
            preview_precision(enormous)
        tiny = EvaluationPlan({'a': ClaimSpec({'s': 1}, (0, math.ulp(0.0)), 0)}, [{'s': 32}])
        with self.assertRaisesRegex(ValueError, 'unrepresentable radius'):
            required_sample_counts(tiny, {'a': 1})

    def test_required_sample_counts_rejects_untargeted_claim_underflow(self):
        mixed = EvaluationPlan(
            {
                'tiny': ClaimSpec({'s': 1.0}, (0.0, 1e-200), 0.0),
                'normal': ClaimSpec({'s': 1.0}, (-1.0, 1.0), 0.0),
            },
            [{'s': 2}],
        )
        with self.assertRaisesRegex(ValueError, 'unrepresentable radius'):
            required_sample_counts(mixed, {'normal': 1e-130})


if __name__ == '__main__':
    unittest.main()
