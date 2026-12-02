"""Compare two simulated policies on the same bounded scenarios."""

import argparse
import random

from rigoreval import (
    ClaimSpec,
    Evaluation,
    EvaluationPlan,
    preview_precision,
    required_sample_counts,
    seed_for,
    write_run,
)


def paired_difference(stratum: str, index: int, baseline: float, gain: float) -> int:
    rng = random.Random(seed_for(42, 'confirm', stratum, index, 'scenario'))
    draw = rng.random()
    return int(draw < baseline + gain) - int(draw < baseline)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--save', metavar='RUN_DIR', help='export the run into a new directory')
    args = parser.parse_args()
    scenarios = {'easy': (0.60, 0.16), 'hard': (0.35, 0.28)}
    claim = 'candidate-minus-baseline'
    claims = {claim: ClaimSpec({'easy': 0.4, 'hard': 0.6}, (-1, 1), 0.05)}
    first_count = 32
    first = dict.fromkeys(scenarios, first_count)
    draft = EvaluationPlan(claims, [first, dict.fromkeys(scenarios, 128)])
    target = 0.14
    final = required_sample_counts(draft, {claim: target})
    plan = EvaluationPlan(claims, [first, final])
    print(f'target radius={target:.2f} final blocks={final} preview={preview_precision(plan)}')
    evaluation = Evaluation(plan)

    def collect(indices_by_stratum: dict[str, list[int] | range]) -> None:
        for stratum, indices in indices_by_stratum.items():
            baseline, gain = scenarios[stratum]
            for index in indices:
                difference = paired_difference(stratum, index, baseline, gain)
                evaluation.add_block(stratum, index, {claim: difference})

    for batch in (
        dict.fromkeys(scenarios, [0, 2]),
        dict.fromkeys(scenarios, [1, *range(3, first_count)]),
        {stratum: range(first_count, count) for stratum, count in final.items()},
    ):
        collect(batch)
        report = evaluation.report()
        estimate = report.estimates[claim]
        low, high = estimate.interval
        print(
            f'checkpoint={report.checkpoint} received={dict(report.received_counts)} '
            f'next missing={dict(report.next_missing)} '
            f'mean={estimate.mean} interval=[{low:.3f}, {high:.3f}] verdict={estimate.verdict}'
        )
    if args.save:
        write_run(
            args.save, evaluation, run_id='paired-demo', evaluator_version='demo-v1', root_seed=42
        )


if __name__ == '__main__':
    main()
