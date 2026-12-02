"""Validated plans, stable fingerprints, and deterministic block seeds."""

import hashlib
import json
import math
import sys
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any


_MAX_CHECKPOINT_COUNT = int(sys.float_info.max)


def _label(value: object, name: str) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError(f'{name} must be a nonempty string')
    plain = str.__str__(value)
    try:
        plain.encode('utf-8')
    except UnicodeEncodeError as error:
        raise ValueError(f'{name} must be encodable as UTF-8') from error
    return plain


def _finite_float(value: object, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f'{name} must be a finite number')
    try:
        number = float(value)
    except OverflowError as error:
        raise ValueError(f'{name} must be a finite number') from error
    if not math.isfinite(number):
        raise ValueError(f'{name} must be a finite number')
    return 0.0 if number == 0 else number


def _json_bytes(value: object) -> bytes:
    try:
        encoded = json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False
        )
    except ValueError as error:
        raise ValueError(f'value cannot be serialized as canonical JSON: {error}') from error
    return encoded.encode('utf-8')


@dataclass(frozen=True, slots=True)
class ClaimSpec:
    """Weights, observation bounds, and practical threshold for one comparison."""

    weights: Mapping[str, float]
    bounds: tuple[float, float]
    epsilon: float

    def __post_init__(self) -> None:
        if not isinstance(self.weights, Mapping) or not self.weights:
            raise ValueError('weights must be a nonempty mapping')
        weights: dict[str, float] = {}
        for stratum, weight in self.weights.items():
            key = _label(stratum, 'stratum')
            if key in weights:
                raise ValueError('duplicate stratum key in weights')
            number = _finite_float(weight, 'weight')
            if not 0 < number <= 1 + 1e-12:
                raise ValueError('weights must be positive and sum to one')
            weights[key] = number
        if abs(math.fsum(weights.values()) - 1) > 1e-12:
            raise ValueError('weights must sum to one within 1e-12')

        if not isinstance(self.bounds, (list, tuple)) or len(self.bounds) != 2:
            raise ValueError('bounds must contain two numbers')
        lower = _finite_float(self.bounds[0], 'lower bound')
        upper = _finite_float(self.bounds[1], 'upper bound')
        if lower >= upper or not math.isfinite(upper - lower):
            raise ValueError('bounds must increase and have a finite span')
        epsilon = _finite_float(self.epsilon, 'epsilon')
        if epsilon < 0:
            raise ValueError('epsilon must be nonnegative')

        object.__setattr__(self, 'weights', MappingProxyType(dict(sorted(weights.items()))))
        object.__setattr__(self, 'bounds', (lower, upper))
        object.__setattr__(self, 'epsilon', epsilon)


@dataclass(frozen=True, slots=True, init=False)
class EvaluationPlan:
    """An immutable family of comparisons and nested confirmation checkpoints."""

    claims: Mapping[str, ClaimSpec]
    checkpoints: tuple[Mapping[str, int], ...]
    alpha: float
    alpha_per_look: float
    plan_id: str

    def __init__(
        self,
        claims: Mapping[str, ClaimSpec],
        checkpoints: Iterable[Mapping[str, int]],
        *,
        alpha: float = 0.05,
    ) -> None:
        if not isinstance(claims, Mapping) or not claims:
            raise ValueError('claims must be a nonempty mapping')
        claim_specs: dict[str, ClaimSpec] = {}
        strata: set[str] = set()
        for name, claim in claims.items():
            key = _label(name, 'claim')
            if key in claim_specs:
                raise ValueError('duplicate claim name')
            if not isinstance(claim, ClaimSpec):
                raise ValueError('each claim must be a ClaimSpec')
            if not strata:
                strata = set(claim.weights)
            if claim.weights.keys() != strata:
                raise ValueError('all claims must use the same strata')
            claim_specs[key] = claim

        looks: list[Mapping[str, int]] = []
        if not isinstance(checkpoints, Iterable) or isinstance(checkpoints, (str, bytes, Mapping)):
            raise ValueError('checkpoints must be an iterable of mappings')
        for counts in checkpoints:
            if not isinstance(counts, Mapping):
                raise ValueError('each checkpoint must cover every stratum exactly once')
            normalized_counts: dict[str, int] = {}
            for stratum, count in counts.items():
                key = _label(stratum, 'stratum')
                if key in normalized_counts:
                    raise ValueError('each checkpoint must cover every stratum exactly once')
                if type(count) is not int or count < 2:
                    raise ValueError('each checkpoint count must be an integer of at least two')
                if count > _MAX_CHECKPOINT_COUNT:
                    raise ValueError('checkpoint counts exceed the precision calculation range')
                normalized_counts[key] = count
            if normalized_counts.keys() != strata:
                raise ValueError('each checkpoint must cover every stratum exactly once')
            if looks and any(normalized_counts[stratum] < looks[-1][stratum] for stratum in strata):
                raise ValueError('checkpoint counts must be nondecreasing in each stratum')
            if not looks or normalized_counts != looks[-1]:
                looks.append(MappingProxyType(dict(sorted(normalized_counts.items()))))
        if not looks:
            raise ValueError('at least one checkpoint is required')

        alpha = _finite_float(alpha, 'alpha')
        if not 0 < alpha < 1:
            raise ValueError('alpha must be between zero and one')
        alpha_per_look = alpha / (len(claim_specs) * len(looks))
        if alpha_per_look == 0:
            raise ValueError('alpha is too small for this comparison family')

        object.__setattr__(self, 'claims', MappingProxyType(dict(sorted(claim_specs.items()))))
        object.__setattr__(self, 'checkpoints', tuple(looks))
        object.__setattr__(self, 'alpha', alpha)
        object.__setattr__(self, 'alpha_per_look', alpha_per_look)
        object.__setattr__(self, 'plan_id', hashlib.sha256(_json_bytes(self.to_dict())).hexdigest())

    def to_dict(self) -> dict[str, Any]:
        """Return an independent, JSON-compatible representation of the plan."""
        return {
            'schema': 1,
            'alpha': self.alpha,
            'claims': {
                name: {
                    'weights': dict(spec.weights),
                    'bounds': list(spec.bounds),
                    'epsilon': spec.epsilon,
                }
                for name, spec in self.claims.items()
            },
            'checkpoints': [dict(counts) for counts in self.checkpoints],
        }

    @classmethod
    def from_dict(cls, document: Mapping[str, Any]) -> 'EvaluationPlan':
        """Validate and restore a plan serialized with to_dict()."""
        if not isinstance(document, Mapping) or type(document.get('schema')) is not int:
            raise ValueError('invalid evaluation plan schema')
        if document['schema'] != 1:
            raise ValueError('unsupported evaluation plan schema')
        if document.keys() != {'schema', 'alpha', 'claims', 'checkpoints'}:
            raise ValueError('invalid evaluation plan fields')
        raw_claims = document['claims']
        if not isinstance(raw_claims, Mapping):
            raise ValueError('claims must be a mapping')
        claims: dict[str, ClaimSpec] = {}
        for name, spec in raw_claims.items():
            if not isinstance(spec, Mapping) or spec.keys() != {'weights', 'bounds', 'epsilon'}:
                raise ValueError('invalid claim fields')
            claims[name] = ClaimSpec(spec['weights'], spec['bounds'], spec['epsilon'])
        return cls(claims, document['checkpoints'], alpha=document['alpha'])


def seed_for(root_seed: int, phase: str, stratum: str, index: int, stream: str = 'default') -> int:
    """Derive an unsigned 64-bit seed from the identity of a block and stream."""
    if type(root_seed) is not int:
        raise ValueError('root_seed must be an integer')
    if type(index) is not int or index < 0:
        raise ValueError('index must be a nonnegative integer')
    phase = _label(phase, 'phase')
    stratum = _label(stratum, 'stratum')
    stream = _label(stream, 'stream')
    key = ['rigoreval-seed-v1', root_seed, phase, stratum, index, stream]
    return int.from_bytes(hashlib.sha256(_json_bytes(key)).digest()[:8], 'big')
