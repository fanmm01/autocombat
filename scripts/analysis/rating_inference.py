"""Fixed finite-checkpoint stratified inference with an explicit alpha ledger."""

import math
import random
import statistics
import time


def alpha_ledger(claims, checkpoints=3, confidence=0.95):
    if not 0.5 < confidence < 1 or checkpoints < 1 or len(set(claims)) != len(claims):
        raise ValueError('Invalid inference family')
    alpha = (1 - confidence) / max(1, len(claims) * checkpoints)
    return dict(
        confidence=confidence,
        checkpoints=checkpoints,
        claims=list(claims),
        alpha_per_claim_checkpoint=alpha,
        total_alpha=alpha * len(claims) * checkpoints,
        method='fixed-checkpoint-stratified-hoeffding-v1',
    )


def stratified_interval(series, weights, alpha, bounds=(-1.0, 1.0)):
    if set(series) != set(weights) or not weights:
        raise ValueError('Strata and weights disagree')
    if (
        any(not math.isfinite(w) or w < 0 for w in weights.values())
        or abs(sum(weights.values()) - 1) > 1e-10
    ):
        raise ValueError('Weights must be nonnegative and sum to one')
    a, b = bounds
    if not a < b or not 0 < alpha < 1:
        raise ValueError('Invalid bounded-mean configuration')
    for values in series.values():
        if any(not math.isfinite(v) or not a <= v <= b for v in values):
            raise ValueError('Observation outside declared bounds')
    if any(len(v) < 2 for v in series.values()):
        return dict(
            mean=None,
            interval=[a, b],
            status='insufficient_coverage',
            variance=None,
            half_width=None,
        )
    mean = sum(weights[s] * statistics.fmean(v) for s, v in series.items())
    squared = sum(weights[s] ** 2 * (b - a) ** 2 / len(v) for s, v in series.items())
    radius = math.sqrt(0.5 * math.log(2 / alpha) * squared)
    variance = sum(weights[s] ** 2 * statistics.variance(v) / len(v) for s, v in series.items())
    return dict(
        mean=mean,
        interval=[max(a, mean - radius), min(b, mean + radius)],
        status='estimated',
        variance=variance,
        half_width=radius,
    )


def bootstrap_vectors(cells, weights, seed, repetitions=500, deadline=math.inf):
    """Resample whole ring vectors, preserving between-role dependence.

    Descriptive only. For version changes feed jointly paired difference vectors.
    """
    if repetitions < 20 or set(cells) != set(weights) or any(len(v) < 2 for v in cells.values()):
        return {}
    roles = sorted(set.intersection(*(set(v[0]) for v in cells.values())))
    rng = random.Random(seed)
    draws = {role: [] for role in roles}
    for _ in range(repetitions):
        if time.monotonic() >= deadline:
            break
        totals = dict.fromkeys(roles, 0.0)
        for cell, vectors in cells.items():
            indices = rng.choices(range(len(vectors)), k=len(vectors))
            for role in roles:
                totals[role] += weights[cell] * statistics.fmean(vectors[i][role] for i in indices)
        for role in roles:
            draws[role].append(totals[role])
    count = len(next(iter(draws.values()), []))
    if count < 20:
        return {}
    return {
        role: [
            sorted(v)[int(0.025 * count)],
            sorted(v)[min(count - 1, int(0.975 * count))],
        ]
        for role, v in draws.items()
    }


def checkpoint_counts(targets):
    """Nested deterministic count vectors, frozen before validation starts."""
    if not targets or any(type(n) is not int or n < 2 for n in targets.values()):
        raise ValueError('Every validation cell needs at least two rings')
    return [
        {key: max(2, math.ceil(n * fraction)) for key, n in targets.items()}
        for fraction in (0.5, 0.75, 1.0)
    ]


def completed_checkpoint(checkpoints, counts):
    eligible = [
        i
        for i, plan in enumerate(checkpoints)
        if all(counts.get(key, 0) >= n for key, n in plan.items())
    ]
    return max(eligible) if eligible else None
