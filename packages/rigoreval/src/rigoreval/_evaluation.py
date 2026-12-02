"""Complete-prefix evaluation using a fixed family of Hoeffding intervals."""

import math
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from decimal import Decimal, localcontext
from fractions import Fraction
from types import MappingProxyType
from typing import Literal

from ._plan import ClaimSpec, EvaluationPlan, _finite_float
from ._precision import (
    _DECIMAL_PRECISION,
    _decimal_radius,
    _fraction_to_decimal,
    _normalized_fraction_weights,
)


Verdict = Literal['meaningful_increase', 'meaningful_decrease', 'within_tolerance', 'unresolved']
_EMPTY_INT_MAPPING: Mapping[str, int] = MappingProxyType({})
_EMPTY_OPTIONAL_INT_MAPPING: Mapping[str, int | None] = MappingProxyType({})


def _float_floor(value: Decimal, lower: float) -> float:
    lower_d = Decimal.from_float(lower)
    if value <= lower_d:
        return lower
    candidate = float(value)
    if Decimal.from_float(candidate) > value:
        candidate = math.nextafter(candidate, -math.inf)
    clamped = max(lower, candidate)
    return 0.0 if clamped == 0 else clamped


def _float_ceil(value: Decimal, upper: float) -> float:
    upper_d = Decimal.from_float(upper)
    if value >= upper_d:
        return upper
    candidate = float(value)
    if Decimal.from_float(candidate) < value:
        candidate = math.nextafter(candidate, math.inf)
    clamped = min(upper, candidate)
    return 0.0 if clamped == 0 else clamped


@dataclass(frozen=True, slots=True)
class Estimate:
    """One comparison at the reported checkpoint."""

    status: Literal['estimated', 'insufficient_coverage']
    mean: float | None
    interval: tuple[float, float]
    alpha: float | None
    verdict: Verdict


@dataclass(frozen=True, slots=True)
class Report:
    """A snapshot of the selected checkpoint and current block coverage."""

    plan_id: str
    checkpoint: int | None
    sample_counts: Mapping[str, int]
    available_prefix: Mapping[str, int]
    estimates: Mapping[str, Estimate]
    received_counts: Mapping[str, int] = field(default=_EMPTY_INT_MAPPING, kw_only=True)
    next_checkpoint: int | None = field(default=None, kw_only=True)
    next_missing: Mapping[str, int | None] = field(
        default=_EMPTY_OPTIONAL_INT_MAPPING, kw_only=True
    )

    def to_dict(self) -> dict[str, object]:
        """Return an independent JSON-compatible report."""
        return {
            'schema': 1,
            'plan_id': self.plan_id,
            'checkpoint': self.checkpoint,
            'sample_counts': dict(self.sample_counts),
            'available_prefix': dict(self.available_prefix),
            'received_counts': dict(self.received_counts),
            'next_checkpoint': self.next_checkpoint,
            'next_missing': dict(self.next_missing),
            'estimates': {
                name: {
                    'status': estimate.status,
                    'mean': estimate.mean,
                    'interval': list(estimate.interval),
                    'alpha': estimate.alpha,
                    'verdict': estimate.verdict,
                }
                for name, estimate in self.estimates.items()
            },
        }


def _verdict(interval: tuple[float, float], epsilon: float) -> Verdict:
    lower, upper = interval
    if lower > epsilon:
        return 'meaningful_increase'
    if upper < -epsilon:
        return 'meaningful_decrease'
    if lower >= -epsilon and upper <= epsilon:
        return 'within_tolerance'
    return 'unresolved'


class Evaluation:
    """Collect complete blocks in memory for an immutable evaluation plan."""

    def __init__(self, plan: EvaluationPlan) -> None:
        if not isinstance(plan, EvaluationPlan):
            raise ValueError('plan must be an EvaluationPlan')
        self._plan = plan
        self._blocks: dict[str, dict[int, dict[str, float]]] = {
            stratum: {} for stratum in plan.checkpoints[-1]
        }
        self._prefix = dict.fromkeys(self._blocks, 0)

    @property
    def plan(self) -> EvaluationPlan:
        """Return the immutable evaluation plan governing this collector."""
        return self._plan

    def has_block(self, stratum: str, index: int) -> bool:
        """Return True if the planned block has already been accepted."""
        if not isinstance(stratum, str) or stratum not in self._blocks:
            raise ValueError('unknown stratum')
        if type(index) is not int or not 0 <= index < self._plan.checkpoints[-1][stratum]:
            raise ValueError('index must be an integer within the planned range for this stratum')
        return index in self._blocks[stratum]

    def _iter_blocks(self) -> Iterator[tuple[str, int, Mapping[str, float]]]:
        for stratum, blocks in self._blocks.items():
            for index in sorted(blocks):
                yield stratum, index, blocks[index]

    def add_block(self, stratum: str, index: int, values: Mapping[str, float]) -> bool:
        """Return True when a block is added and False for an identical replay."""
        if not isinstance(stratum, str) or stratum not in self._blocks:
            raise ValueError('unknown stratum')
        if type(index) is not int or not 0 <= index < self._plan.checkpoints[-1][stratum]:
            raise ValueError('index must be an integer within the planned range for this stratum')
        if not isinstance(values, Mapping) or values.keys() != self._plan.claims.keys():
            raise ValueError('a block must contain exactly the declared claims')

        block = {}
        for name, spec in self._plan.claims.items():
            value = _finite_float(values[name], f'value for {name!r}')
            if not spec.bounds[0] <= value <= spec.bounds[1]:
                raise ValueError(f'value for {name!r} is outside its declared bounds')
            block[name] = value

        blocks = self._blocks[stratum]
        if index in blocks:
            if blocks[index] != block:
                raise ValueError('conflicting values for an existing block')
            return False

        blocks[index] = block
        prefix = self._prefix[stratum]
        while prefix in blocks:
            prefix += 1
        self._prefix[stratum] = prefix
        return True

    def report(self) -> Report:
        """Estimate each claim using the largest complete, planned prefix."""
        checkpoint = None
        counts: Mapping[str, int] = MappingProxyType(dict.fromkeys(self._prefix, 0))
        for offset in reversed(range(len(self._plan.checkpoints))):
            planned = self._plan.checkpoints[offset]
            if all(self._prefix[stratum] >= count for stratum, count in planned.items()):
                checkpoint, counts = offset + 1, planned
                break

        estimates = {
            name: (
                Estimate('insufficient_coverage', None, spec.bounds, None, 'unresolved')
                if checkpoint is None
                else self._estimate(name, spec, counts)
            )
            for name, spec in self._plan.claims.items()
        }
        next_offset = checkpoint or 0
        next_checkpoint = None
        next_missing: dict[str, int | None] = dict.fromkeys(self._prefix)
        if next_offset < len(self._plan.checkpoints):
            next_checkpoint = next_offset + 1
            for stratum, required in self._plan.checkpoints[next_offset].items():
                prefix = self._prefix[stratum]
                if prefix < required:
                    next_missing[stratum] = prefix
        return Report(
            plan_id=self._plan.plan_id,
            checkpoint=checkpoint,
            sample_counts=counts,
            available_prefix=MappingProxyType(self._prefix.copy()),
            estimates=MappingProxyType(estimates),
            received_counts=MappingProxyType(
                {stratum: len(blocks) for stratum, blocks in self._blocks.items()}
            ),
            next_checkpoint=next_checkpoint,
            next_missing=MappingProxyType(next_missing),
        )

    def _estimate(self, name: str, spec: ClaimSpec, counts: Mapping[str, int]) -> Estimate:
        alpha = self._plan.alpha_per_look
        lower, upper = spec.bounds
        weights = _normalized_fraction_weights(spec)
        mean_exact = Fraction(0)
        for stratum, count in counts.items():
            stratum_sum = sum(
                (Fraction(self._blocks[stratum][index][name]) for index in range(count)),
                Fraction(0),
            )
            mean_exact += weights[stratum] * (stratum_sum / count)
        span_exact = Fraction(upper) - Fraction(lower)
        radius_d = _decimal_radius(weights, span_exact, counts, alpha)
        with localcontext() as ctx:
            ctx.prec = _DECIMAL_PRECISION
            mean_d = _fraction_to_decimal(mean_exact)
            low_d = mean_d - radius_d
            high_d = mean_d + radius_d

        mean_f = min(upper, max(lower, float(mean_exact)))
        mean_f = 0.0 if mean_f == 0 else mean_f
        interval = (_float_floor(low_d, lower), _float_ceil(high_d, upper))
        return Estimate('estimated', mean_f, interval, alpha, _verdict(interval, spec.epsilon))
