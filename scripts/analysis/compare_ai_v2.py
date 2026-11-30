"""Paired block comparison for two AI v2 evaluation directories.

The tool only reports evidence; it never installs weights or changes defaults.
"""

import argparse
import hashlib
import json
import math
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[2]
for extra in (ROOT / 'backend', ROOT / 'scripts', ROOT / 'scripts' / 'analysis'):
    if str(extra) not in sys.path:
        sys.path.insert(0, str(extra))

from evaluate_ai_v2 import bounded_interval  # noqa: E402
from infrastructure.project_paths import model_path  # noqa: E402

ALLOWED_SOURCE_CHANGES = {
    'backend/ai_combat.py',
    'backend/ai_tactics.py',
    'backend/ai_environment.py',
    'scripts/train_ai_v2.py',
    'scripts/analysis/evaluate_ai_v2.py',
    'scripts/analysis/compare_ai_v2.py',
}
CORE_ARG_KEYS = (
    'kind',
    'domain',
    'candidate',
    'baseline',
    'ruleset',
    'seed',
    'blocks',
    'mode',
    'search_ms',
    'search_nodes',
    'commander_candidate',
    'commander_reference',
    'reference_strength',
)
WEIGHT_FILES = ('ai_weights.json', 'ai_weights_autochess.json')


def load_run(folder):
    folder = Path(folder)
    manifest_path = folder / 'manifest.json'
    if not manifest_path.exists():
        raise FileNotFoundError(str(manifest_path))
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    blocks = {}
    for path in sorted(folder.glob('block-*.json')):
        data = json.loads(path.read_text(encoding='utf-8'))
        key = (data.get('ruleset'), int(data.get('seed')))
        if key in blocks:
            raise ValueError(f'重复的种子块: {key}')
        blocks[key] = data
    return manifest, blocks


def _core(manifest):
    args = manifest.get('args') or {}
    core = {key: args.get(key) for key in CORE_ARG_KEYS}
    core['method'] = manifest.get('method')
    core['version'] = manifest.get('version')
    core['split'] = manifest.get('split')
    return core


def _source_map(manifest):
    raw = manifest.get('sources') or {}
    items = raw.items() if isinstance(raw, dict) else raw
    return {str(path).replace('\\', '/'): digest for path, digest in items}


def compare_sources(before, after):
    left = _source_map(before)
    right = _source_map(after)
    allowed_differences = []
    incompatible = []
    for key in sorted(set(left) | set(right)):
        if key not in left or key not in right:
            if key in ALLOWED_SOURCE_CHANGES:
                allowed_differences.append(key)
            else:
                incompatible.append(key)
        elif left[key] != right[key]:
            if key in ALLOWED_SOURCE_CHANGES:
                allowed_differences.append(key)
            else:
                incompatible.append(key)
    return allowed_differences, incompatible


def _settings(folder):
    path = Path(folder) / 'runtime' / 'settings.json'
    if not path.exists():
        return None
    try:
        from config.combat_settings import READONLY
    except Exception:
        READONLY = set()
    raw = json.loads(path.read_text(encoding='utf-8'))
    clean = {}
    for key, value in raw.items():
        if key in READONLY:
            continue
        if isinstance(value, str) and Path(value).is_absolute():
            continue
        clean[key] = value
    return clean


def compare_settings(before_folder, after_folder):
    left, right = _settings(before_folder), _settings(after_folder)
    return left is not None and right is not None and left == right


def weight_digest(folder, name):
    path = model_path(Path(folder) / 'source' / 'backend', name)
    if not path.exists():
        return {'missing': True}
    data = path.read_bytes()
    return {
        'sha256': hashlib.sha256(data).hexdigest(),
        'size': len(data),
        'empty': not data,
    }


def compare_weight_files(before_folder, after_folder):
    result = {}
    for name in WEIGHT_FILES:
        left = weight_digest(before_folder, name)
        right = weight_digest(after_folder, name)
        result[name] = {'equal': left == right, 'before': left, 'after': right}
    return result


def _model_hash(manifest, key):
    path = (manifest.get('args') or {}).get(key) or ''
    if not path:
        return None
    try:
        target = Path(path).resolve()
    except OSError:
        return None
    for model_path, digest in (manifest.get('models') or {}).items():
        try:
            if Path(model_path).resolve() == target:
                return digest
        except OSError:
            continue
    return None


def compare_models(before, after, allow_candidate_change):
    baseline_before = _model_hash(before, 'baseline_model_path')
    baseline_after = _model_hash(after, 'baseline_model_path')
    candidate_before = _model_hash(before, 'model_path')
    candidate_after = _model_hash(after, 'model_path')
    def recorded(manifest, key, digest):
        return not (manifest.get('args') or {}).get(key) or digest is not None

    compatible = (baseline_before == baseline_after
                  and recorded(before, 'baseline_model_path', baseline_before)
                  and recorded(after, 'baseline_model_path', baseline_after)
                  and recorded(before, 'model_path', candidate_before)
                  and recorded(after, 'model_path', candidate_after))
    if not allow_candidate_change:
        compatible = compatible and candidate_before == candidate_after
    return {
        'baseline': {'before': baseline_before, 'after': baseline_after},
        'candidate': {'before': candidate_before, 'after': candidate_after},
        'candidate_change_allowed': allow_candidate_change,
        'compatible': compatible,
    }


def valid_combat_block(block):
    score = block.get('score')
    matches = block.get('matches') or []
    def finite_score(value):
        return (isinstance(value, (int, float)) and not isinstance(value, bool)
                and math.isfinite(value) and 0 <= value <= 1)
    return (
        finite_score(score)
        and not block.get('truncated', False)
        and len(matches) == 2
        and {row.get('side') for row in matches} == {'X', 'Y'}
        and all(not row.get('truncated', True) and finite_score(row.get('score'))
                for row in matches)
        and math.isclose(score, sum(row['score'] for row in matches) / 2, abs_tol=1e-12)
    )


def schedule_check(manifest, blocks):
    args = manifest.get('args') or {}
    count, seed = args.get('blocks'), args.get('seed')
    ruleset = args.get('ruleset')
    if (args.get('kind') != 'combat' or not isinstance(count, int) or count < 1
            or not isinstance(seed, int) or ruleset not in ('standard', 'half_hs', 'both')):
        return {'complete': False, 'error': '缺少有效的角色评测赛程'}
    rules = (['standard'] if args.get('domain') == 'classic' else
             ['standard', 'half_hs'] if ruleset == 'both' else [ruleset])
    expected = {(rule, seed + index) for rule in rules for index in range(count)}
    missing, unexpected = expected - blocks.keys(), blocks.keys() - expected
    return {'complete': not missing and not unexpected, 'expected_blocks': len(expected),
            'missing': [list(key) for key in sorted(missing)],
            'unexpected': [list(key) for key in sorted(unexpected)]}


def pair_blocks(before_blocks, after_blocks):
    matched = []
    unmatched = []
    invalid = []
    for key in sorted(set(before_blocks) | set(after_blocks)):
        if key not in before_blocks or key not in after_blocks:
            unmatched.append(list(key))
            continue
        left = before_blocks[key]
        right = after_blocks[key]
        same_shape = all(
            left.get(field) == right.get(field)
            for field in ('domain', 'ruleset', 'size', 'preset', 'stars')
        )
        if (
            not same_shape
            or not valid_combat_block(left)
            or not valid_combat_block(right)
        ):
            invalid.append(list(key))
            continue
        matched.append((key, float(right['score']) - float(left['score'])))
    return matched, unmatched, invalid


def classify(interval):
    if interval is None or interval.get('mean') is None:
        return 'incompatible'
    if interval['low'] > 0:
        return 'improved'
    if interval['high'] < 0:
        return 'regressed'
    return 'unresolved'


def _summarize_diffs(diffs, alpha):
    interval = bounded_interval(diffs, alpha=alpha, bounds=(-1.0, 1.0))
    return dict(interval=interval, verdict=classify(interval), differences=len(diffs))


def build_report(before_folder, after_folder, allow_candidate_change=False, alpha=0.05):
    before_manifest, before_blocks = load_run(before_folder)
    after_manifest, after_blocks = load_run(after_folder)
    core_before = _core(before_manifest)
    core_after = _core(after_manifest)
    core_equal = core_before == core_after
    schedules = {'before': schedule_check(before_manifest, before_blocks),
                 'after': schedule_check(after_manifest, after_blocks)}
    allowed_sources, incompatible_sources = compare_sources(before_manifest, after_manifest)
    matched, unmatched, invalid = pair_blocks(before_blocks, after_blocks)
    rules = {}
    strata = {}
    for (ruleset, _seed), difference in matched:
        rules.setdefault(ruleset, []).append(difference)
        left = before_blocks[(ruleset, _seed)]
        key = '|'.join(
            str(left.get(field)) for field in ('size', 'preset', 'stars')
        )
        strata.setdefault(f'{ruleset}|{key}', []).append(difference)
    rule_reports = {
        ruleset: _summarize_diffs(diffs, alpha) for ruleset, diffs in sorted(rules.items())
    }
    strata_reports = {
        key: {**_summarize_diffs(diffs, alpha), 'exploratory': True}
        for key, diffs in sorted(strata.items())
    }
    settings_equal = compare_settings(before_folder, after_folder)
    weights = compare_weight_files(before_folder, after_folder)
    weights_equal = all(item['equal'] for item in weights.values())
    models = compare_models(before_manifest, after_manifest, allow_candidate_change)
    compatible = (
        core_equal
        and not incompatible_sources
        and settings_equal
        and weights_equal
        and models['compatible']
        and not unmatched
        and not invalid
        and all(item['complete'] for item in schedules.values())
        and bool(matched)
    )
    verdicts = {item['verdict'] for item in rule_reports.values()}
    if not compatible:
        overall = 'incompatible'
    elif 'regressed' in verdicts:
        overall = 'regressed'
    elif 'improved' in verdicts:
        overall = 'improved'
    else:
        overall = 'unresolved'
    positive = [item['interval']['mean'] for item in rule_reports.values()]
    return {
        'method': 'compare-ai-v2',
        'before': str(Path(before_folder).resolve()),
        'after': str(Path(after_folder).resolve()),
        'alpha': alpha,
        'compatible': compatible,
        'core': {'before': core_before, 'after': core_after, 'equal': core_equal},
        'source_differences': allowed_sources,
        'schedules': schedules,
        'fingerprints': {key: {'before': before_manifest.get(key),
                               'after': after_manifest.get(key)}
                         for key in ('engine_fingerprint', 'evaluator_sha256')},
        'incompatible_sources': incompatible_sources,
        'settings_equal': settings_equal,
        'weights': weights,
        'models': models,
        'unmatched_blocks': unmatched,
        'invalid_blocks': invalid,
        'matched_blocks': len(matched),
        'rules': rule_reports,
        'strata': strata_reports,
        'verdict': overall,
        'stage_continue': compatible and overall != 'regressed',
        'confirmation_candidate': (
            compatible
            and overall != 'regressed'
            and any(value is not None and value >= 0 for value in positive)
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--before', required=True)
    parser.add_argument('--after', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--allow-candidate-model-change', action='store_true')
    parser.add_argument('--alpha', type=float, default=0.05)
    args = parser.parse_args()
    if not 0 < args.alpha < 1:
        parser.error('alpha 必须在 0 和 1 之间')
    report = build_report(
        args.before, args.after, allow_candidate_change=args.allow_candidate_model_change,
        alpha=args.alpha,
    )
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
