"""Planned Hoeffding precision before any result is observed."""

import math
import sys
from collections.abc import Mapping
from decimal import Decimal, localcontext
from fractions import Fraction

from ._plan import ClaimSpec, EvaluationPlan, _finite_float


_DECIMAL_PRECISION = 80
_CONSERVATIVE_FACTOR = Decimal('1') + Decimal('1e-70')
_TWO = Decimal(2)


def _fraction_to_decimal(value: Fraction) -> Decimal:
    return Decimal(value.numerator) / Decimal(value.denominator)


def _normalized_fraction_weights(spec: ClaimSpec) -> dict[str, Fraction]:
    raw = {stratum: Fraction(weight) for stratum, weight in spec.weights.items()}
    total = sum(raw.values(), Fraction(0))
    return {stratum: weight / total for stratum, weight in raw.items()}


def _decimal_radius(
    weights: Mapping[str, Fraction], span: Fraction, counts: Mapping[str, int], alpha: float
) -> Decimal:
    squared_frac = sum(
        ((weights[stratum] * weights[stratum]) / count for stratum, count in counts.items()),
        Fraction(0),
    )
    alpha_frac = Fraction(alpha)
    with localcontext() as ctx:
        ctx.prec = _DECIMAL_PRECISION
        span_d = _fraction_to_decimal(span)
        squared_d = _fraction_to_decimal(squared_frac)
        alpha_d = _fraction_to_decimal(alpha_frac)
        log_term = (_TWO / alpha_d).ln()
        exact = span_d * (log_term * squared_d / _TWO).sqrt()
        return exact * _CONSERVATIVE_FACTOR


def _preview_radius_float(radius: Decimal) -> float | None:
    candidate = float(radius)
    if candidate == 0.0 or not math.isfinite(candidate):
        return None
    if Decimal.from_float(candidate) < radius:
        candidate = math.nextafter(candidate, math.inf)
        if not math.isfinite(candidate):
            return None
    return candidate


def preview_precision(plan: EvaluationPlan) -> dict[int, dict[str, float]]:
    """Return unclipped half-widths indexed by checkpoint number and claim."""
    if not isinstance(plan, EvaluationPlan):
        raise ValueError('plan must be an EvaluationPlan')
    claim_params = {
        name: (
            _normalized_fraction_weights(spec),
            Fraction(spec.bounds[1]) - Fraction(spec.bounds[0]),
        )
        for name, spec in plan.claims.items()
    }
    previews: dict[int, dict[str, float]] = {}
    for number, counts in enumerate(plan.checkpoints, 1):
        radii: dict[str, float] = {}
        for name, (weights, span) in claim_params.items():
            radius = _preview_radius_float(
                _decimal_radius(weights, span, counts, plan.alpha_per_look)
            )
            if radius is None:
                raise ValueError(
                    f'precision radius for {name!r} at checkpoint {number} is unrepresentable'
                )
            radii[name] = radius
        previews[number] = radii
    return previews


def required_sample_counts(
    plan: EvaluationPlan, target_radii: Mapping[str, float]
) -> dict[str, int]:
    """Return the smallest integer multiple of the final counts that meets all targets."""
    if not isinstance(plan, EvaluationPlan):
        raise ValueError('plan must be an EvaluationPlan')
    if not isinstance(target_radii, Mapping) or not target_radii:
        raise ValueError('target_radii must be a nonempty mapping')
    all_params = {
        name: (
            _normalized_fraction_weights(spec),
            Fraction(spec.bounds[1]) - Fraction(spec.bounds[0]),
        )
        for name, spec in plan.claims.items()
    }
    targets: list[tuple[Mapping[str, Fraction], Fraction, float]] = []
    for name, target in target_radii.items():
        if name not in plan.claims:
            raise ValueError(f'unknown claim {name!r}')
        validated = _finite_float(target, f'target radius for {name!r}')
        if validated <= 0:
            raise ValueError('target radii must be positive')
        weights, span = all_params[name]
        targets.append((weights, span, validated))

    final = plan.checkpoints[-1]
    limit = int(sys.float_info.max) // max(final.values())
    if limit < 1:
        raise ValueError('checkpoint counts exceed the precision calculation range')

    def scaled_counts(multiplier: int) -> dict[str, int]:
        return {stratum: count * multiplier for stratum, count in final.items()}

    def meets_targets(multiplier: int) -> bool:
        counts = scaled_counts(multiplier)
        for weights, span, target in targets:
            radius_d = _decimal_radius(weights, span, counts, plan.alpha_per_look)
            radius_f = _preview_radius_float(radius_d)
            if radius_f is None:
                # Overflow (> max float) has not met target; underflow (< min subnormal)
                # has numerically met target and will be rejected as unrepresentable below.
                if float(radius_d) == 0.0:
                    continue
                return False
            if radius_f > target:
                return False
        return True

    # Search over integer multiples using the same calculation as the preview,
    # including at thresholds that fall exactly on a floating-point boundary.
    lower, upper = 0, 1
    while not meets_targets(upper):
        if upper == limit:
            raise ValueError('target radii require unrepresentable sample counts')
        lower, upper = upper, min(upper * 2, limit)
    while upper - lower > 1:
        middle = (lower + upper) // 2
        if meets_targets(middle):
            upper = middle
        else:
            lower = middle
    counts = scaled_counts(upper)
    for weights, span in all_params.values():
        if (
            _preview_radius_float(_decimal_radius(weights, span, counts, plan.alpha_per_look))
            is None
        ):
            raise ValueError('target radii result in an unrepresentable radius')
    return counts
