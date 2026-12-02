from decimal import Decimal, localcontext
import json
import math
from pathlib import Path
import subprocess
import sys
import unittest

import rigoreval
from rigoreval import ClaimSpec, Estimate, Evaluation, EvaluationPlan, Report, seed_for


def make_plan(counts=(2, 3, 4)):
    return EvaluationPlan(
        {'delta': ClaimSpec({'easy': 1}, (-1, 1), 0.125)},
        [{'easy': count} for count in counts],
    )


class PlanTests(unittest.TestCase):
    def test_roundtrip_and_canonical_order(self):
        claims = {
            'a': ClaimSpec({'易': 0.25, 'hard': 0.75}, (-1, 1), 0.0),
            'b': ClaimSpec({'hard': 0.6, '易': 0.4}, (-2, 1), 0.5),
        }
        first = EvaluationPlan(claims, [{'易': 2, 'hard': 2}, {'易': 2, 'hard': 3}])
        reversed_claims = {
            name: ClaimSpec(dict(reversed(tuple(spec.weights.items()))), spec.bounds, spec.epsilon)
            for name, spec in reversed(tuple(claims.items()))
        }
        reordered = EvaluationPlan(
            reversed_claims, [{'hard': 2, '易': 2}, {'hard': 2, '易': 2}, {'hard': 3, '易': 2}]
        )
        restored = EvaluationPlan.from_dict(json.loads(json.dumps(first.to_dict())))
        self.assertEqual(first.to_dict(), restored.to_dict())
        self.assertEqual(first.plan_id, reordered.plan_id)
        self.assertEqual(first.plan_id, restored.plan_id)
        self.assertEqual(first.alpha_per_look, 0.05 / 4)
        self.assertNotEqual(
            first.plan_id, EvaluationPlan(claims, first.checkpoints, alpha=0.1).plan_id
        )

    def test_input_and_export_mutation_do_not_change_plan(self):
        weights, bounds = {'easy': 1}, [-1, 1]
        claims = {'delta': ClaimSpec(weights, bounds, 0)}
        counts = {'easy': 2}
        plan = EvaluationPlan(claims, [counts])
        original, plan_id = plan.to_dict(), plan.plan_id
        weights['easy'] = 0
        bounds[0] = -2
        claims.clear()
        counts['easy'] = 10
        exported = plan.to_dict()
        exported['claims']['delta']['weights']['easy'] = 0
        exported['checkpoints'][0]['easy'] = 5
        self.assertEqual(plan.to_dict(), original)
        self.assertEqual(plan.plan_id, plan_id)
        with self.assertRaises(TypeError):
            plan.checkpoints[0]['easy'] = 5

    def test_invalid_claim_specs(self):
        for weights in (
            {},
            {'': 1},
            {'easy': 0},
            {'easy': -1},
            {'easy': True},
            {'easy': math.nan},
            {'easy': math.inf},
            {'easy': 0.5},
        ):
            with self.subTest(weights=weights), self.assertRaises(ValueError):
                ClaimSpec(weights, (-1, 1), 0)
        for bounds in ((0, 0), (1, 0), (-math.inf, 1), (-1e308, 1e308), (False, 1), (0,)):
            with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                ClaimSpec({'easy': 1}, bounds, 0)
        for epsilon in (-1, math.nan, math.inf, False):
            with self.subTest(epsilon=epsilon), self.assertRaises(ValueError):
                ClaimSpec({'easy': 1}, (-1, 1), epsilon)

    def test_invalid_plan_and_schema(self):
        spec = ClaimSpec({'easy': 1}, (-1, 1), 0)
        for claims in (
            {},
            {'': spec},
            {'delta': {'weights': {'easy': 1}}},
            {'a': spec, 'b': ClaimSpec({'hard': 1}, (-1, 1), 0)},
        ):
            with self.subTest(claims=claims), self.assertRaises(ValueError):
                EvaluationPlan(claims, [{'easy': 2}])
        for counts in (
            [],
            [{'hard': 2}],
            [{'easy': 2, 'hard': 2}],
            [{'easy': 1}],
            [{'easy': True}],
            [{'easy': 2.0}],
            [{'easy': 3}, {'easy': 2}],
        ):
            with self.subTest(counts=counts), self.assertRaises(ValueError):
                EvaluationPlan({'delta': spec}, counts)
        for alpha in (0, 1, -1, False, math.inf, math.nan, math.ulp(0.0)):
            with self.subTest(alpha=alpha), self.assertRaises(ValueError):
                EvaluationPlan({'a': spec, 'b': spec}, [{'easy': 2}], alpha=alpha)
        for schema in (None, True, 1.0, 99):
            with self.subTest(schema=schema), self.assertRaises(ValueError):
                EvaluationPlan.from_dict(dict(make_plan().to_dict(), schema=schema))

    def test_overflow_counts_mapping_checkpoints_and_str_subclasses(self):
        spec = ClaimSpec({'easy': 1}, (-1, 1), 0)
        for bad_checkpoints in ([{'easy': 10**400}], {'easy': 2}, 'easy'):
            with self.subTest(checkpoints=bad_checkpoints), self.assertRaises(ValueError):
                EvaluationPlan({'delta': spec}, bad_checkpoints)

        class Label(str):
            pass

        plan = EvaluationPlan(
            {Label('delta'): ClaimSpec({Label('easy'): 1.0}, (-1, 1), 0.0)},
            [{Label('easy'): 2}],
        )
        self.assertIs(type(next(iter(plan.claims))), str)
        self.assertIs(type(next(iter(plan.claims['delta'].weights))), str)
        self.assertIs(type(next(iter(plan.checkpoints[0]))), str)
        self.assertEqual(rigoreval.__version__, '0.2.0')


class EvaluationTests(unittest.TestCase):
    def test_missing_prefix_and_report_snapshot(self):
        evaluation = Evaluation(make_plan((2, 4)))
        evaluation.add_block('easy', 0, {'delta': 0.25})
        evaluation.add_block('easy', 2, {'delta': 1})
        pending = evaluation.report()
        self.assertIsInstance(pending, Report)
        self.assertIsNone(pending.checkpoint)
        self.assertEqual(pending.sample_counts, {'easy': 0})
        self.assertEqual(pending.available_prefix, {'easy': 1})
        self.assertEqual(
            pending.estimates['delta'],
            Estimate('insufficient_coverage', None, (-1, 1), None, 'unresolved'),
        )

        evaluation.add_block('easy', 1, {'delta': 0.5})
        complete = evaluation.report()
        self.assertEqual(complete.checkpoint, 1)
        self.assertEqual(complete.sample_counts, {'easy': 2})
        self.assertEqual(complete.available_prefix, {'easy': 3})
        self.assertEqual(complete.estimates['delta'].mean, 0.375)
        evaluation.add_block('easy', 3, {'delta': -1})
        self.assertEqual(evaluation.report().checkpoint, 2)
        self.assertEqual(pending.available_prefix, {'easy': 1})
        self.assertEqual(complete.available_prefix, {'easy': 3})

    def test_incomplete_stratum_prevents_checkpoint_advance(self):
        spec = ClaimSpec({'easy': 0.25, 'hard': 0.75}, (-1, 1), 0.01)
        plan = EvaluationPlan({'delta': spec}, [{'easy': 2, 'hard': 2}, {'easy': 3, 'hard': 4}])
        evaluation = Evaluation(plan)
        for stratum in ('easy', 'hard'):
            for index in (0, 2):
                evaluation.add_block(stratum, index, {'delta': 0.1})
        evaluation.add_block('easy', 1, {'delta': 0.2})
        self.assertIsNone(evaluation.report().checkpoint)
        evaluation.add_block('hard', 1, {'delta': 0.2})
        self.assertEqual(evaluation.report().checkpoint, 1)
        evaluation.add_block('hard', 3, {'delta': 0.4})
        self.assertEqual(evaluation.report().checkpoint, 2)

    def test_idempotent_replay_and_atomic_validation(self):
        spec = ClaimSpec({'easy': 1}, (-1, 1), 0)
        plan = EvaluationPlan({'a': spec, 'b': spec}, [{'easy': 2}])
        evaluation = Evaluation(plan)
        valid = {'a': 1, 'b': 0.5}
        for values in (
            {'a': 0},
            {'a': 0, 'b': 0, 'c': 0},
            {'a': 0, 'b': 2},
            {'a': 0, 'b': math.inf},
            {'a': 0, 'b': math.nan},
            {'a': 0, 'b': False},
        ):
            with self.subTest(values=values), self.assertRaises(ValueError):
                evaluation.add_block('easy', 0, values)
        for stratum, index in (
            ('missing', 0),
            ('easy', -1),
            ('easy', 2),
            ('easy', True),
            ('easy', 0.0),
        ):
            with self.subTest(stratum=stratum, index=index), self.assertRaises(ValueError):
                evaluation.add_block(stratum, index, valid)
        self.assertEqual(evaluation.report().available_prefix, {'easy': 0})
        self.assertTrue(evaluation.add_block('easy', 0, valid))
        valid['b'] = 0.75
        self.assertFalse(evaluation.add_block('easy', 0, {'b': 0.5, 'a': 1.0}))
        with self.assertRaisesRegex(ValueError, 'conflicting'):
            evaluation.add_block('easy', 0, valid)
        evaluation.add_block('easy', 1, {'a': 0, 'b': 0})
        self.assertEqual(evaluation.report().estimates['b'].mean, 0.25)

    def test_reference_ratings_at_each_checkpoint(self):
        path = Path(__file__).parent / 'fixtures' / 'rating_v3.json'
        fixture = json.loads(path.read_text(encoding='utf-8'))
        plan = EvaluationPlan.from_dict(fixture['plan'])
        self.assertEqual(
            plan.plan_id, '0f245c039a0c268104a1252afd1063d7c27fac9f0f09b26b69dd4fe2588ea47b'
        )
        self.assertAlmostEqual(plan.alpha_per_look, fixture['alpha_per_look'], delta=1e-12)
        evaluation = Evaluation(plan)
        received = dict.fromkeys(plan.checkpoints[0], 0)
        for look, counts in enumerate(plan.checkpoints, 1):
            for stratum, count in counts.items():
                for index in reversed(range(received[stratum], count)):
                    evaluation.add_block(stratum, index, fixture['blocks'][stratum][index])
                received[stratum] = count
            report = evaluation.report()
            self.assertEqual(report.checkpoint, look)
            self.assertEqual(report.sample_counts, counts)
            for name, reference in fixture['estimates_by_checkpoint'][look - 1].items():
                estimate = report.estimates[name]
                self.assertEqual(estimate.status, reference['status'])
                self.assertEqual(estimate.verdict, reference['verdict'])
                self.assertAlmostEqual(estimate.mean, reference['mean'], delta=1e-12)
                self.assertAlmostEqual(estimate.alpha, fixture['alpha_per_look'], delta=1e-12)
                for endpoint, expected in zip(estimate.interval, reference['interval']):
                    self.assertAlmostEqual(endpoint, expected, delta=1e-12)

    def test_hand_calculated_unequal_counts_and_normalized_weights(self):
        almost_one = 1 + 5e-13
        spec = ClaimSpec({'a': 0.25 * almost_one, 'b': 0.75 * almost_one}, (-1, 1), 0)
        evaluation = Evaluation(EvaluationPlan({'delta': spec}, [{'a': 4, 'b': 16}]))
        for stratum, count, value in (('a', 4, -0.5), ('b', 16, 0.5)):
            for index in range(count):
                evaluation.add_block(stratum, index, {'delta': value})
        estimate = evaluation.report().estimates['delta']
        expected_radius = 2 * math.sqrt(math.log(40) * (0.25**2 / 4 + 0.75**2 / 16) / 2)
        self.assertAlmostEqual(estimate.mean, 0.25, delta=1e-12)
        self.assertAlmostEqual(estimate.interval[0], 0.25 - expected_radius, delta=1e-12)
        self.assertAlmostEqual(estimate.interval[1], 0.25 + expected_radius, delta=1e-12)

    def test_clipping_and_practical_threshold_boundaries(self):
        claims = {
            'increase': ClaimSpec({'s': 1}, (0.1250001, 1), 0.125),
            'decrease': ClaimSpec({'s': 1}, (-1, -0.1250001), 0.125),
            'touches_lower': ClaimSpec({'s': 1}, (0.125, 1), 0.125),
            'touches_upper': ClaimSpec({'s': 1}, (-1, -0.125), 0.125),
            'within': ClaimSpec({'s': 1}, (-0.125, 0.125), 0.125),
        }
        evaluation = Evaluation(EvaluationPlan(claims, [{'s': 2}]))
        for index in (0, 1):
            evaluation.add_block(
                's', index, {name: sum(spec.bounds) / 2 for name, spec in claims.items()}
            )
        estimates = evaluation.report().estimates
        self.assertEqual(estimates['increase'].verdict, 'meaningful_increase')
        self.assertEqual(estimates['decrease'].verdict, 'meaningful_decrease')
        self.assertEqual(estimates['touches_lower'].verdict, 'unresolved')
        self.assertEqual(estimates['touches_upper'].verdict, 'unresolved')
        self.assertEqual(estimates['within'].verdict, 'within_tolerance')
        for name, estimate in estimates.items():
            self.assertEqual(estimate.interval, claims[name].bounds)

    def test_extreme_finite_range_and_alpha(self):
        spec = ClaimSpec({'s': 1}, (-5e307, 5e307), 0)
        evaluation = Evaluation(EvaluationPlan({'delta': spec}, [{'s': 2}], alpha=math.ulp(0.0)))
        evaluation.add_block('s', 0, {'delta': -5e307})
        evaluation.add_block('s', 1, {'delta': 5e307})
        estimate = evaluation.report().estimates['delta']
        self.assertEqual(estimate.mean, 0)
        self.assertEqual(estimate.interval, spec.bounds)

    def test_zero_is_preserved_with_asymmetric_bounds(self):
        spec = ClaimSpec({'s': 1}, (-1e308, 1), 0)
        evaluation = Evaluation(EvaluationPlan({'delta': spec}, [{'s': 2}]))
        for index in (0, 1):
            evaluation.add_block('s', index, {'delta': 0})
        self.assertEqual(evaluation.report().estimates['delta'].mean, 0)

    def test_plan_property_and_has_block(self):
        plan = make_plan((2, 3))
        evaluation = Evaluation(plan)
        self.assertIs(evaluation.plan, plan)
        self.assertFalse(evaluation.has_block('easy', 0))
        evaluation.add_block('easy', 2, {'delta': 0.5})
        self.assertTrue(evaluation.has_block('easy', 2))
        self.assertFalse(evaluation.has_block('easy', 1))
        for stratum, index in (('missing', 0), ('easy', -1), ('easy', 3), ('easy', True)):
            with self.subTest(stratum=stratum, index=index), self.assertRaises(ValueError):
                evaluation.has_block(stratum, index)

    def test_conservative_outward_rounding_and_no_collapse(self):
        tiny = EvaluationPlan({'a': ClaimSpec({'s': 1}, (0, math.ulp(0.0)), 0)}, [{'s': 32}])
        ev_tiny = Evaluation(tiny)
        for index in range(32):
            ev_tiny.add_block('s', index, {'a': 0.0})
        est_tiny = ev_tiny.report().estimates['a']
        self.assertEqual(est_tiny.interval, (0.0, math.ulp(0.0)))
        self.assertEqual(est_tiny.verdict, 'unresolved')

        shifted = EvaluationPlan(
            {'c': ClaimSpec({'s': 1.0}, (1e16, 1e16 + 2.0), 1e16)}, [{'s': 32}]
        )
        ev_shifted = Evaluation(shifted)
        for index in range(32):
            ev_shifted.add_block('s', index, {'c': 1e16})
        est_shifted = ev_shifted.report().estimates['c']
        self.assertEqual(est_shifted.interval, (1e16, 1e16 + 2.0))
        self.assertEqual(est_shifted.verdict, 'unresolved')

        shifted_hi = EvaluationPlan(
            {'c': ClaimSpec({'s': 1.0}, (1e16, 1e16 + 4.0), 1e16)}, [{'s': 4}]
        )
        ev_hi = Evaluation(shifted_hi)
        for index in range(4):
            ev_hi.add_block('s', index, {'c': 1e16 + 4.0})
        est_hi = ev_hi.report().estimates['c']
        # Exact lower bound is 1e16 + 1.283... which rounds UP to 1e16 + 2.0 under nearest-even,
        # but conservative outward rounding must floor to 1e16.
        self.assertEqual(est_hi.interval, (1e16, 1e16 + 4.0))
        self.assertEqual(est_hi.verdict, 'unresolved')

        with localcontext() as ctx:
            ctx.prec = 80
            for n in (2, 5, 32):
                for bounds in ((-1.0, 1.0), (0.0, 1.0), (1000.0, 1001.0), (0.0, 1e-300)):
                    plan = EvaluationPlan({'c': ClaimSpec({'s': 1.0}, bounds, 0.0)}, [{'s': n}])
                    ev = Evaluation(plan)
                    values = []
                    for index in range(n):
                        val = bounds[0] + (bounds[1] - bounds[0]) * (index / (n - 1)) * 0.3
                        ev.add_block('s', index, {'c': val})
                        values.append(Decimal.from_float(val))
                    est = ev.report().estimates['c']
                    lo_d, hi_d = Decimal.from_float(bounds[0]), Decimal.from_float(bounds[1])
                    exact_mean = sum(values, Decimal(0)) / Decimal(n)
                    alpha_d = Decimal.from_float(plan.alpha_per_look)
                    exact_r = (hi_d - lo_d) * (
                        (Decimal(2) / alpha_d).ln() / (Decimal(2) * Decimal(n))
                    ).sqrt()
                    exact_lo = max(lo_d, exact_mean - exact_r)
                    exact_hi = min(hi_d, exact_mean + exact_r)
                    self.assertLessEqual(Decimal.from_float(est.interval[0]), exact_lo)
                    self.assertGreaterEqual(Decimal.from_float(est.interval[1]), exact_hi)


class SeedTests(unittest.TestCase):
    def test_known_values_and_process_replay(self):
        expected = 16411921783039614540
        self.assertEqual(seed_for(42, 'confirm', 'hard', 7), expected)
        self.assertEqual(seed_for(-19, '探索', '长', 0, '共享'), 7673020890129751805)
        replay = subprocess.check_output(
            [
                sys.executable,
                '-c',
                "from rigoreval import seed_for; print(seed_for(42, 'confirm', 'hard', 7))",
            ],
            text=True,
        )
        self.assertEqual(int(replay), expected)
        self.assertNotEqual(seed_for(42, 'pilot', 'hard', 7), expected)
        self.assertNotEqual(seed_for(42, 'confirm', 'hard', 8), expected)
        self.assertNotEqual(seed_for(42, 'confirm', 'hard', 7, 'other'), expected)

    def test_invalid_seed_parts(self):
        for parts in (
            (True, 'confirm', 'a', 0),
            (42, '', 'a', 0),
            (42, 'confirm', '', 0),
            (42, 'confirm', 'a', -1),
            (42, 'confirm', 'a', False),
            (42, 'confirm', 'a', 0, ''),
        ):
            with self.subTest(parts=parts), self.assertRaises(ValueError):
                seed_for(*parts)


if __name__ == '__main__':
    unittest.main()
