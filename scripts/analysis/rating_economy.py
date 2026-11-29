"""Transparent recommendation utility; no combat or roster mutation."""

import math


def recommendation(power, interval, cost=None, star=1, weight=0.7, penalty=10.0, reference=3.0):
    if not 0 <= weight <= 1 or penalty < 0 or reference <= 0 or star not in (1, 2, 3):
        raise ValueError('Invalid economic scoring configuration')
    if any(not math.isfinite(x) for x in (weight, penalty, reference)):
        raise ValueError('Economic parameters must be finite')
    if cost is None:
        return dict(
            score=power,
            interval=interval,
            cost=None,
            cost_score=None,
            scope='same ruleset and star; no cost defined',
            sensitivity=[],
        )
    if not math.isfinite(cost) or cost <= 0:
        raise ValueError('Cost must be positive and finite')
    # Both amounts are static formation costs for the SAME star. Never use
    # separately centered star ratings to create a cross-star power ranking.
    gold = cost * 3 ** (star - 1)
    reference_gold = reference * 3 ** (star - 1)
    cost_score = max(0.0, min(100.0, 50 - penalty * math.log2(gold / reference_gold)))
    combine = lambda p, w, k: w * p + (1 - w) * k
    sensitivity = []
    for w in (0.6, 0.7, 0.8):
        for lam in (5.0, 10.0, 15.0):
            k = max(0.0, min(100.0, 50 - lam * math.log2(gold / reference_gold)))
            sensitivity.append(
                dict(
                    weight=w, penalty=lam, score=combine(power, w, k) if power is not None else None
                )
            )
    return dict(
        score=combine(power, weight, cost_score) if power is not None else None,
        interval=[combine(v, weight, cost_score) for v in interval],
        cost=cost,
        static_gold=gold,
        reference_gold=reference_gold,
        cost_score=cost_score,
        weight=weight,
        penalty=penalty,
        scope='same ruleset and star; static acquisition cost only',
        sensitivity=sensitivity,
    )


def decision(interval, epsilon=3.0):
    if not math.isfinite(epsilon) or epsilon < 0 or len(interval) != 2:
        raise ValueError('Invalid practical threshold')
    lo, hi = interval
    if lo > hi:
        raise ValueError('Reversed interval')
    if lo > epsilon:
        return 'meaningful_increase'
    if hi < -epsilon:
        return 'meaningful_decrease'
    if lo >= -epsilon and hi <= epsilon:
        return 'within_tolerance'
    return 'unresolved'
