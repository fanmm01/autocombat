# rigoreval

Estimate bounded, paired differences at checkpoints chosen before evaluation.
`rigoreval` runs on Python 3.10 or later and uses the standard library at runtime.

## Quickstart

From a source checkout or unpacked source distribution, install the project
and run the paired comparison example (`examples/paired_comparison.py`).

```console
python -m pip install .
python examples/paired_comparison.py --save demo-run
rigoreval replay demo-run
# or: python -m rigoreval replay demo-run
```

The example compares two policies on the same simulated scenarios. Each policy sees
the same uniform draw in a scenario, which produces one bounded difference per block.
The example submits some results out of order and prints the reports before and after
the required prefixes arrive. The last command can run in a separate process or
on another machine with the installed package and a copy of the run directory.

## Plan and report

```python
from rigoreval import ClaimSpec, Evaluation, EvaluationPlan, seed_for

plan = EvaluationPlan(
    claims={
        'candidate-minus-baseline': ClaimSpec(
            weights={'easy': 0.4, 'hard': 0.6},
            bounds=(-1.0, 1.0),
            epsilon=0.05,
        ),
    },
    checkpoints=[{'easy': 32, 'hard': 32}, {'easy': 128, 'hard': 128}],
    alpha=0.05,
)
evaluation = Evaluation(plan)
seed = seed_for(42, 'confirm', 'easy', 0)
evaluation.add_block('easy', 0, {'candidate-minus-baseline': 0.0})
report = evaluation.report()
assert report.checkpoint is None
assert report.available_prefix == {'easy': 1, 'hard': 0}
```

- An observation is the difference computed within a complete paired block.
  All claims share the planned set of strata. Each claim defines its own weights,
  observation bounds, and practical threshold. Weights must be positive and sum
  to one within `1e-12`.
- Block identity is the stratum and its zero-based index. A block must supply one
  finite, in-bounds value for each claim. Out-of-order blocks and exact replays
  are supported. Retry an incomplete block with its original identity and seed.
- A report uses the largest complete planned prefix and numbers checkpoints from
  one. `sample_counts` describes the data used for the interval and
  `available_prefix` gives each contiguous received prefix. `received_counts`
  includes blocks buffered beyond a gap. `next_checkpoint` and `next_missing`
  identify the next planned checkpoint and the first missing index in each stratum.
  Before the first complete checkpoint, the status is `insufficient_coverage` and
  the verdict is `unresolved`. Use `report.to_dict()` for JSON export.
- `EvaluationPlan.to_dict()` produces a versioned JSON-compatible plan.
  `EvaluationPlan.from_dict()` validates it on load. `plan_id` is the SHA-256
  of the canonical plan encoding. To resume an evaluation, recreate it with the
  plan and submit its original complete blocks with their original identities.
  Each `Evaluation` is a single-threaded in-memory collector.

`seed_for()` accepts an integer root seed, a nonnegative integer index, and
nonempty UTF-8 labels for phase, stratum, and stream. Use distinct phase labels for
pilot and confirmation work. The function derives seeds only. Your worker controls
the random generator and decides how the members of a pair share inputs.

## Estimate precision before a run

```python
from rigoreval import preview_precision, required_sample_counts

target = 0.14
claim = 'candidate-minus-baseline'
print(preview_precision(plan)[2][claim])
final_counts = required_sample_counts(plan, {claim: target})
plan = EvaluationPlan(plan.claims, [*plan.checkpoints[:-1], final_counts], alpha=plan.alpha)
print(preview_precision(plan)[2][claim])
```

The preview reports the unclipped Hoeffding half-width in each claim's score
units. The count helper finds the smallest integer multiple of the last
checkpoint's allocation that satisfies all requested radii. It preserves the
stratum ratios and uses the plan's existing per-look error budget. Freeze the
resulting plan before collecting confirmation data. The eventual verdict depends
on the observed differences as well as the interval width.

## Save and replay a run

```python
from rigoreval import replay_run, write_run

write_run('partial-run', evaluation, run_id='trial-42', evaluator_version='policy-v3', root_seed=42)
restored = replay_run('partial-run')
assert restored.evaluation.report().to_dict() == evaluation.report().to_dict()
```

Each export creates a new directory with `plan.json` and `blocks.jsonl`.
The JSONL header records plan and run identities, evaluator version, root seed,
and the count and digest of the canonical unique accepted blocks. Replay
validates both files semantically—rejecting duplicate checkpoints in
`plan.json`, tampered values, or mismatched counts while accepting reordered
block lines, identical replays, and normalized numeric forms—and restores
blocks buffered beyond a gap. Use `restored.plan` (or `restored.evaluation.plan`)
and `restored.evaluation.has_block(stratum, index)` to inspect the restored
schedule, add remaining blocks, and export another directory. Both
`rigoreval replay` and `python -m rigoreval replay` print one JSON object with
`metadata` and `report`, or an error to stderr with exit status 2.

## Statistical contract

Freeze the claims, weights, observation bounds, thresholds, and checkpoints before
collecting confirmation blocks. Within a claim, the blocks contributing to its
interval must be independent across blocks and strata. The members of a pair can
be dependent, and different claims can use the same blocks.

If there are `M` claims and `K` distinct checkpoints, each two-sided interval
uses `alpha / (M * K)`. The union bound covers the finite family of stated
claims and checkpoints under these assumptions. Exploratory looks and analyses
chosen after seeing confirmation results are outside that family.

Each interval estimates the weighted mean of the stratum block means using a
two-sided Hoeffding bound, rounded conservatively outward in IEEE-754 float64
and clipped to the declared observation bounds. An interval entirely above
`epsilon` or below `-epsilon` supports a meaningful increase or decrease. An
interval contained in `[-epsilon, epsilon]` supports `within_tolerance`. Overlap
without containment yields `unresolved`.

## Verify a source distribution

From the source distribution directory, using an environment with the wheel
installed, run the standard-library test suite:

```console
python -m unittest discover -s tests -v
```

To run the full release verification gate (ruff, `mypy --strict`, sdist/wheel
build, `twine check`, isolated `--no-deps` installs, unit tests, example, and
CLI parity) locally on Windows or Linux without relying on GitHub Actions:

```console
python scripts/verify_release.py --python 3.10 --python 3.12
```
