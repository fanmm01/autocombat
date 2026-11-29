"""Incremental formatting gate; expand the explicit list as modules are adopted."""

from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
FORMATTED = [
    'backend/ai_policy.py',
    'backend/ai_combat.py',
    'backend/ai_model.py',
    'backend/ai_environment.py',
    'backend/ai_snapshot.py',
    'backend/ai_reactions.py',
    'backend/commander_planner.py',
    'scripts/train_ai_v2.py',
    'scripts/analysis/evaluate_ai_v2.py',
    'dev/tests/test_ai_v2.py',
    'backend/account_policy.py',
    'backend/command_context.py',
    'backend/team_validation.py',
    'backend/legacy_api.py',
    'backend/rng_state.py',
    'backend/ui_entity_cache.py',
    'backend/ui_story.py',
    'backend/story_rules.py',
    'scripts/analysis/rating_v2.py',
    'scripts/analysis/compare_rating_v2.py',
    'scripts/analysis/rating_v3.py',
    'scripts/analysis/rating_design.py',
    'scripts/analysis/rating_accumulator.py',
    'scripts/analysis/rating_result_store.py',
    'scripts/analysis/rating_inference.py',
    'scripts/analysis/rating_economy.py',
    'scripts/analysis/rating_report.py',
    'scripts/analysis/rating_scheduler.py',
    'scripts/analysis/rating_worker.py',
    'scripts/analysis/rating_rng_protocol.py',
    'scripts/analysis/rating_diagnostics.py',
    'scripts/analysis/compare_rating_v3.py',
    'scripts/analysis/aggregate_rating_v3.py',
    'scripts/cleanup_runtime_credentials.py',
    'scripts/run_browser_tests.py',
    'scripts/analysis/review_benchmarks.py',
    'scripts/analysis/compare_review_runtime.py',
    'scripts/analysis/build_decision_report_data.py',
    'scripts/analysis/render_decision_report.py',
    'scripts/analysis/finalize_decision_report.py',
    'scripts/analysis/probe_story_publication.py',
    'scripts/analysis/verify_rating_replay.py',
    'scripts/analysis/supplement_classic_rating.py',
    'scripts/check_quality.py',
    'dev/tests/test_review_fixes.py',
    'dev/tests/test_rating_v2.py',
    'dev/tests/test_rating_v3.py',
    'dev/tests/test_decision_report.py',
]


def main():
    write = '--write' in sys.argv
    result = subprocess.call(
        [sys.executable, '-m', 'ruff', 'check', 'backend', 'scripts'], cwd=ROOT
    )
    if result:
        return result
    return subprocess.call(
        [sys.executable, '-m', 'ruff', 'format', *([] if write else ['--check']), *FORMATTED],
        cwd=ROOT,
    )


if __name__ == '__main__':
    raise SystemExit(main())
