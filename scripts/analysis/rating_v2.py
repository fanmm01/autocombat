"""Paired replacement benchmarks, resumable schedules and bounded-mean inference.

Score = 50 + 50 * E[paired team-outcome difference]. It is NOT a win rate.
Each independently randomized block, not each mirror/seed, is an observation.
The empirical-Bernstein bounds use error spending over all sample counts,
roles and strata, making precision-based stopping valid under independent blocks.
"""

import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, wait, FIRST_COMPLETED
import contextlib
import hashlib
import json
import logging
import math
import multiprocessing
import os
from pathlib import Path
import random
import shutil
import statistics
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / 'backend'
if str(Path(__file__).parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).parent))
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

METHOD = 'paired-replacement-v2'
from infrastructure.project_paths import model_path

PROFILES = {'quick': 1200, 'standard': 3600, 'full': 36000, 'custom': 36000}
METRICS = ('dmg_dealt', 'dmg_taken', 'heal_done', 'shield_absorbed', 'kills', 'alive')


def fingerprint(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()
    ).hexdigest()


def seed_for(*parts):
    return int(fingerprint(parts)[:16], 16)


def specifications(suites):
    from catalog import characters_data as cd
    from autochess.autochess_catalog import UNIT_CATALOG
    from combat.arena_presets import ARENA_PRESETS

    specs = {}
    for suite in suites:
        classic = suite == 'classic'
        serials = sorted(
            (c['serial'] for c in cd.ALL_CHARACTERS) if classic else UNIT_CATALOG,
            key=lambda serial: int(serial[1:]),
        )
        specs[suite] = dict(
            serials=serials,
            stars=[1] if classic else [1, 2, 3],
            strata=[['classic_open', n] for n in (2, 3)]
            if classic
            else [[preset, n] for preset in sorted(ARENA_PRESETS) for n in (2, 3, 5)],
        )
    return specs


def manifest(suites, seed, repeats):
    from config.combat_defaults import DEFAULTS
    from autochess.autochess_catalog import get_unit_cost

    from infrastructure.source_manifest import backend_sources

    specs = specifications(suites)
    source_hashes = {
        p.relative_to(BACKEND).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in backend_sources(BACKEND)
        if p.name != 'autocombat_backend.py'
    }
    weights = model_path(BACKEND)
    return dict(
        schema=2,
        method=METHOD,
        suites=list(suites),
        seed=seed,
        repeats=repeats,
        specs=specs,
        source_hashes=source_hashes,
        analysis_hash=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        weights_hash=hashlib.sha256(weights.read_bytes()).hexdigest() if weights.exists() else None,
        settings=DEFAULTS,
        reference='uniform randomized ring; pair excluded from background; equal strata',
        costs={
            suite: {s: get_unit_cost(s, suite) for s in spec['serials']}
            for suite, spec in specs.items()
            if suite != 'classic'
        },
    )


def block_schedule(config, block):
    """One complete randomized ring gives each candidate equal reference exposure."""
    tasks = []
    for suite, spec in config['specs'].items():
        roster = spec['serials']
        for star in spec['stars']:
            for arena, size in spec['strata']:
                rng = random.Random(
                    seed_for(
                        config['seed'],
                        block,
                        'classic' if suite == 'classic' else 'autochess',
                        star,
                        arena,
                        size,
                    )
                )
                order = list(roster)
                rng.shuffle(order)
                for index, candidate in enumerate(order):
                    reference = order[(index + 1) % len(order)]
                    pool = [s for s in roster if s not in (candidate, reference)]
                    if len(pool) < 2 * size - 1:
                        raise ValueError('角色池不足以生成无重复的替换对照')
                    rng.shuffle(pool)
                    tasks.append(
                        dict(
                            suite=suite,
                            block=block,
                            star=star,
                            arena=arena,
                            size=size,
                            kind='comparison',
                            candidates=[[candidate, star], [reference, star]],
                            allies=[[s, star] for s in pool[: size - 1]],
                            opponents=[[s, star] for s in pool[size - 1 : 2 * size - 1]],
                        )
                    )
        if suite != 'classic':
            # Upgrade effects use the same 2-star background at both endpoints.
            for serial in roster:
                for low in (1, 2):
                    arena, size = spec['strata'][
                        (block + roster.index(serial) + low) % len(spec['strata'])
                    ]
                    rng = random.Random(
                        seed_for(config['seed'], block, 'autochess', serial, low, 'upgrade')
                    )
                    pool = [s for s in roster if s != serial]
                    rng.shuffle(pool)
                    tasks.append(
                        dict(
                            suite=suite,
                            block=block,
                            star=low,
                            arena=arena,
                            size=size,
                            kind='upgrade',
                            candidates=[[serial, low], [serial, low + 1]],
                            allies=[[s, 2] for s in pool[: size - 1]],
                            opponents=[[s, 2] for s in pool[size - 1 : 2 * size - 1]],
                        )
                    )
        else:
            rng = random.Random(seed_for(config['seed'], block, 'solo'))
            order = list(roster)
            rng.shuffle(order)
            for index, serial in enumerate(order):
                opponent = order[(index + 1) % len(order)]
                tasks.append(
                    dict(
                        suite=suite,
                        block=block,
                        star=1,
                        arena='classic_open',
                        size=1,
                        kind='solo',
                        candidates=[[serial, 1], [opponent, 1]],
                        allies=[],
                        opponents=[],
                    )
                )
    random.Random(seed_for(config['seed'], block, 'dispatch')).shuffle(tasks)
    for task in tasks:
        seed_task = {**task, 'suite': 'classic' if task['suite'] == 'classic' else 'autochess'}
        task['seeds'] = [
            seed_for(config['seed'], seed_task, repeat) for repeat in range(config['repeats'])
        ]
        task['id'] = fingerprint(task)
    return tasks


def empirical_bernstein(values, alpha):
    """Time-uniform empirical-Bernstein bound for independent values in [-1,1].

    Finite-sample bound: sqrt(2*s²*log(4/delta)/n)+14*log(4/delta)/(3*(n-1)).
    Spend delta_n=alpha/(n*(n+1)); the sum over n is alpha. This conservative
    confidence sequence remains valid with precision-dependent stopping.
    """
    n = len(values)
    mean = statistics.fmean(values) if n else 0.0
    if n < 2:
        return mean, -1.0, 1.0
    delta = alpha / (n * (n + 1))
    log_term = math.log(4.0 / delta)
    radius = math.sqrt(2 * statistics.variance(values) * log_term / n) + 14 * log_term / (
        3 * (n - 1)
    )
    return mean, max(-1.0, mean - radius), min(1.0, mean + radius)


def bootstrap_interval(values, seed, confidence=0.95):
    if len(values) < 2:
        return None
    rng = random.Random(seed)
    means = sorted(statistics.fmean(rng.choices(values, k=len(values))) for _ in range(500))
    tail = (1 - confidence) / 2
    return [means[int(tail * len(means))], means[min(len(means) - 1, int((1 - tail) * len(means)))]]


def validate_schedule(document, config):
    """Reuse exact contexts across code revisions, without mixing their results."""
    for field in ('method', 'seed', 'repeats', 'specs', 'analysis_hash'):
        if document['manifest'].get(field) != config.get(field):
            raise ValueError(f'赛程契约不兼容：{field}')
    expected, seen = {}, set()
    for task in document['tasks']:
        block = task['block']
        if type(block) is not int or block < 0:
            raise ValueError('无效赛程块')
        if block not in expected:
            expected[block] = {row['id']: row for row in block_schedule(config, block)}
        if task.get('id') in seen or expected[block].get(task.get('id')) != task:
            raise ValueError('赛程任务校验失败或重复')
        seen.add(task['id'])
    return document['tasks']


def _worker_init(snapshot_root, source_hashes):
    # Purge packaged implementations imported by spawn bootstrap.
    package_roots = {name.split('/')[0] for name in source_hashes if '/' in name}
    for module_name in list(sys.modules):
        if module_name.split('.')[0] in package_roots:
            del sys.modules[module_name]

    os.environ['AUTOCOMBAT_NO_FILE_LOG'] = '1'
    os.environ['AUTOCOMBAT_RUNTIME_DIR'] = str(Path(snapshot_root) / '.ui-runtime')
    sys.path.insert(0, str(snapshot_root))
    for name, expected in source_hashes.items():
        if hashlib.sha256((Path(snapshot_root) / name).read_bytes()).hexdigest() != expected:
            raise ValueError('评测源码快照校验失败')
    logging.disable(logging.CRITICAL)
    # Module-level Tournament initialization consumes the ambient RNG. Import
    # before _bout sets its seed so a worker's first match equals later matches.
    from ai.legacy import ai_battle  # noqa: F401
    from autochess import autochess_match  # noqa: F401


def _bout(suite, left, right, arena, seed):
    # A worker has exclusive process state; all actual combat randomness belongs
    # to the engine. Worker seeding also pins legacy tournament initialization.
    random.seed(seed)
    if suite != 'classic':
        from autochess.autochess_match import AutoChessMatch

        match = AutoChessMatch(seed=0, ruleset=suite)
        return match._run_headless_bout(
            {'units': [dict(serial=s, star=st) for s, st in left]},
            {'units': [dict(serial=s, star=st) for s, st in right]},
            arena,
            seed,
            max_steps=4000,
        )
    from ai.legacy import ai_battle as ab

    tournament = ab.Tournament()
    tournament.init_characters()
    tournament._parallel_prelim = True
    tournament._rating_telemetry = True
    tournament.char_season_status = {s: 50 for s in tournament.char_map}
    _, _, _, result = tournament.battle(
        [s for s, _ in left],
        [s for s, _ in right],
        '10x10',
        'rating-v2',
        1,
        0,
        0,
        {1: 20, 2: 30, 3: 45}[len(left)],
    )
    return result


def _points(outcome, side):
    winner = outcome.get('winner')
    return 0.5 if winner not in ('Y', 'X') else float(winner == side)


def run_task(task):
    started = time.monotonic()
    bouts = []
    try:
        with (
            open(os.devnull, 'w') as quiet,
            contextlib.redirect_stdout(quiet),
            contextlib.redirect_stderr(quiet),
        ):
            for seed in task['seeds']:
                candidates = task['candidates']
                if task['kind'] == 'solo':
                    candidates = [candidates[0]]
                for ci, candidate in enumerate(candidates):
                    left = [candidate, *task['allies']]
                    right = task['opponents'] if task['kind'] != 'solo' else [task['candidates'][1]]
                    for mirror in (False, True):
                        outcome = _bout(
                            task['suite'],
                            right if mirror else left,
                            left if mirror else right,
                            task['arena'],
                            seed,
                        )
                        side = 'X' if mirror else 'Y'
                        telemetry = [
                            row
                            for row in outcome.get('telemetry', [])
                            if row.get('serial') == candidate[0] and row.get('team') == side
                        ]
                        bouts.append(
                            dict(
                                candidate=ci,
                                seed=seed,
                                mirror=mirror,
                                points=_points(outcome, side),
                                timeout=bool(outcome.get('timeout')),
                                rounds=outcome.get('rounds', 0),
                                telemetry=telemetry,
                            )
                        )
        means = [
            statistics.fmean(row['points'] for row in bouts if row['candidate'] == ci)
            for ci in range(1 if task['kind'] == 'solo' else 2)
        ]
        delta = 2 * means[0] - 1 if task['kind'] == 'solo' else means[0] - means[1]
        natural = [row for row in bouts if not row['timeout']]
        natural_delta = None
        if len(natural) == len(bouts):
            natural_delta = delta
        return dict(
            task=task,
            delta=delta,
            bouts=bouts,
            natural_delta=natural_delta,
            elapsed=time.monotonic() - started,
        )
    except Exception as exc:
        return dict(
            task=task, error=f'{type(exc).__name__}: {exc}', elapsed=time.monotonic() - started
        )


def summarize(config, results, confidence=0.95, half_width=3.0, diagnostics=True):
    # Collapse BOTH comparisons involving a role and every replicate/mirror into
    # one value per independently randomized block and stratum.
    grouped, observations, upgrades, solo = (
        defaultdict(lambda: defaultdict(list)),
        defaultdict(list),
        [],
        defaultdict(lambda: defaultdict(list)),
    )
    completed = {r['task']['id']: r for r in results if not r.get('error')}
    blocks = {r['task']['block'] for r in results}
    complete_blocks = set()
    complete_segments = set()
    complete_roles = set()
    for block in blocks:
        scheduled = block_schedule(config, block)
        expected = {task['id'] for task in scheduled}
        if expected <= completed.keys():
            complete_blocks.add(block)
        segments = defaultdict(set)
        roles = defaultdict(set)
        for task in scheduled:
            if task['kind'] == 'comparison':
                segments[(task['suite'], task['star'], task['arena'], task['size'], block)].add(
                    task['id']
                )
                for serial, _ in task['candidates']:
                    roles[
                        (task['suite'], task['star'], task['arena'], task['size'], block, serial)
                    ].add(task['id'])
        for segment, identifiers in segments.items():
            if identifiers <= completed.keys():
                complete_segments.add(segment)
        for role, identifiers in roles.items():
            if identifiers <= completed.keys():
                complete_roles.add(role)
    for result in completed.values():
        task = result['task']
        if task['kind'] == 'upgrade':
            upgrades.append(result)
            continue
        if task['kind'] == 'solo':
            solo[(task['suite'], task['candidates'][0][0])][task['block']].append(result['delta'])
            solo[(task['suite'], task['candidates'][1][0])][task['block']].append(-result['delta'])
            continue
        stratum = (task['arena'], task['size'])
        for ci, sign in [(0, 1), (1, -1)]:
            serial, star = task['candidates'][ci]
            key = (task['suite'], star, serial)
            observations[key].append((result, ci))
            if (
                task['suite'],
                task['star'],
                task['arena'],
                task['size'],
                task['block'],
                serial,
            ) in complete_roles:
                grouped[key][stratum].append((task['block'], sign * result['delta']))
    targets = sum(
        len(spec['serials']) * len(spec['stars']) * len(spec['strata'])
        for spec in config['specs'].values()
    )
    alpha = (1 - confidence) / max(1, targets)
    rows = []
    for suite, spec in config['specs'].items():
        for star in spec['stars']:
            for serial in spec['serials']:
                key = (suite, star, serial)
                stats = []
                for arena, size in spec['strata']:
                    by_block = defaultdict(list)
                    for block, delta in grouped[key][(arena, size)]:
                        by_block[block].append(delta)
                    values = [statistics.fmean(v) for _, v in sorted(by_block.items())]
                    mean, low, high = empirical_bernstein(values, alpha)
                    stats.append(
                        dict(
                            arena=arena,
                            size=size,
                            mean=mean,
                            low=low,
                            high=high,
                            blocks=len(values),
                            values=values,
                            block_ids=sorted(by_block),
                        )
                    )
                covered = all(row['blocks'] >= 2 for row in stats)
                mean = statistics.fmean(row['mean'] for row in stats)
                low = statistics.fmean(row['low'] for row in stats)
                high = statistics.fmean(row['high'] for row in stats)
                telemetry = defaultdict(list)
                bout_points, timeouts = [], 0
                for result, ci in observations[key]:
                    for bout in result['bouts']:
                        if bout['candidate'] != ci:
                            continue
                        bout_points.append(bout['points'])
                        timeouts += int(bout['timeout'])
                        for entry in bout['telemetry']:
                            for metric in METRICS:
                                if metric in entry:
                                    telemetry[metric].append(entry[metric])
                row = dict(
                    suite=suite,
                    serial=serial,
                    star=star,
                    score=50 + 50 * mean if covered else None,
                    contribution_pp=100 * mean if covered else None,
                    contribution_ci_pp=[100 * low, 100 * high],
                    score_ci=[50 + 50 * low, 50 + 50 * high],
                    precision_reached=covered and max(mean - low, high - mean) * 100 <= half_width,
                    status='estimated' if covered else 'insufficient_evidence',
                    independent_blocks=min(row['blocks'] for row in stats),
                    strata=stats,
                    games=len(bout_points),
                    win_rate=statistics.fmean(bout_points) if bout_points else None,
                    timeout_rate=timeouts / len(bout_points) if bout_points else None,
                    telemetry={m: statistics.fmean(v) for m, v in telemetry.items()},
                )
                if diagnostics and covered:
                    shared_blocks = set.intersection(*(set(s['block_ids']) for s in stats))
                    by_stratum = [dict(zip(s['block_ids'], s['values'])) for s in stats]
                    block_means = [
                        statistics.fmean(s[block] for s in by_stratum)
                        for block in sorted(shared_blocks)
                    ]
                    if len(block_means) >= 2:
                        row['bootstrap_diagnostic_pp'] = [
                            100 * v for v in bootstrap_interval(block_means, seed_for(key))
                        ]
                        row['between_block_sd_pp'] = 100 * statistics.stdev(block_means)
                if suite != 'classic':
                    cost = config['costs'][suite][serial]
                    row.update(cost=cost, static_gold=cost * 3 ** (star - 1))
                rows.append(row)
    rows.sort(
        key=lambda r: (
            r['suite'],
            r['star'],
            -(r['score'] if r['score'] is not None else -1),
            r['serial'],
        )
    )
    # Interval overlap is reported as uncertainty, never as proof of equality.
    for row in rows:
        peers = [
            other
            for other in rows
            if other['suite'] == row['suite'] and other['star'] == row['star']
        ]
        row['rank_range'] = [
            1 + sum(other['score_ci'][0] > row['score_ci'][1] for other in peers),
            len(peers) - sum(other['score_ci'][1] < row['score_ci'][0] for other in peers),
        ]
        evidence = observations[(row['suite'], row['star'], row['serial'])]
        natural = [
            (r['natural_delta'] * (1 if ci == 0 else -1))
            for r, ci in evidence
            if r.get('natural_delta') is not None
        ]
        row['non_timeout_sensitivity_pp'] = 100 * statistics.fmean(natural) if natural else None
        per_seed_deviations = []
        for result, _ in evidence:
            values = []
            for seed in result['task']['seeds']:
                selected = [b for b in result['bouts'] if b['seed'] == seed]
                if selected:
                    values.append(
                        statistics.fmean(b['points'] for b in selected if b['candidate'] == 0)
                        - statistics.fmean(b['points'] for b in selected if b['candidate'] == 1)
                    )
            if len(values) > 1:
                per_seed_deviations.append(statistics.variance(values))
        row['within_fixture_rng_sd_pp'] = (
            100 * math.sqrt(statistics.fmean(per_seed_deviations)) if per_seed_deviations else None
        )
        if row['suite'] != 'classic':
            same_cost = []
            for result, ci in evidence:
                other = result['task']['candidates'][1 - ci][0]
                if config['costs'][row['suite']][other] == row['cost']:
                    same_cost.append(result['delta'] * (1 if ci == 0 else -1))
            row['same_cost_diagnostic_pp'] = (
                100 * statistics.fmean(same_cost) if same_cost else None
            )
            row['same_cost_groups'] = len(same_cost)
            row['frontier'] = row['score'] is not None and not any(
                other['score'] is not None
                and other['static_gold'] <= row['static_gold']
                and other['score'] > row['score']
                and other['serial'] != row['serial']
                for other in peers
            )
    upgrade_rows = []
    for suite, spec in config['specs'].items():
        if suite == 'classic':
            continue
        for serial in spec['serials']:
            for low_star in (1, 2):
                samples = [
                    r
                    for r in upgrades
                    if r['task']['suite'] == suite
                    and r['task']['candidates'][0] == [serial, low_star]
                ]
                # Each upgrade visits one stratum per block. Keep strata equal
                # rather than treating an incomplete rotation as the population.
                strata = []
                for arena, size in spec['strata']:
                    values = [
                        -r['delta']
                        for r in samples
                        if (r['task']['arena'], r['task']['size']) == (arena, size)
                    ]
                    mean, lower, upper = empirical_bernstein(values, alpha / 2)
                    strata.append(
                        dict(
                            arena=arena,
                            size=size,
                            blocks=len(values),
                            mean=mean,
                            low=lower,
                            high=upper,
                        )
                    )
                covered = all(row['blocks'] >= 2 for row in strata)
                upgrade_rows.append(
                    dict(
                        suite=suite,
                        serial=serial,
                        from_star=low_star,
                        to_star=low_star + 1,
                        delta_pp=-100 * statistics.fmean(r['delta'] for r in samples)
                        if samples
                        else None,
                        groups=len(samples),
                        contribution_pp=100 * statistics.fmean(s['mean'] for s in strata)
                        if covered
                        else None,
                        contribution_ci_pp=[
                            100 * statistics.fmean(s[field] for s in strata)
                            for field in ('low', 'high')
                        ],
                        status='estimated' if covered else 'insufficient_evidence',
                        strata=strata,
                        background_star=2,
                        note='固定二星背景；尚未覆盖的地图/人数不可外推',
                    )
                )
    report = dict(
        schema=2,
        method=METHOD,
        manifest=config,
        rows=rows,
        upgrades=upgrade_rows,
        solo=[],
        complete_blocks=sorted(complete_blocks),
        completed_groups=len(completed),
        failed_groups=sum(bool(r.get('error')) for r in results),
        bouts=sum(len(r.get('bouts', [])) for r in results),
        confidence=confidence,
        target_half_width_pp=half_width,
        precision_reached=bool(rows) and all(row['precision_reached'] for row in rows),
    )
    for (suite, serial), by_block in sorted(solo.items()):
        values = [statistics.fmean(v) for v in by_block.values() if len(v) == 2]
        mean, lower, upper = empirical_bernstein(values, alpha)
        report['solo'].append(
            dict(
                suite=suite,
                serial=serial,
                win_rate=(mean + 1) / 2 if len(values) >= 2 else None,
                win_rate_ci=[(lower + 1) / 2, (upper + 1) / 2],
                independent_blocks=len(values),
                comparisons=sum(map(len, by_block.values())),
            )
        )
    if diagnostics:
        report['model_diagnostic'] = model_diagnostic(config, list(completed.values()))
    return report


def model_diagnostic(config, results):
    """Hold out whole replacement groups; the additive model never affects scores."""
    from autochess_power_rating import fit_bradley_terry

    output = {}
    for suite, spec in config['specs'].items():
        records = sorted(
            (
                r
                for r in results
                if r['task']['suite'] == suite and r['task']['kind'] == 'comparison'
            ),
            key=lambda r: r['task']['id'],
        )[:1250]
        training, heldout = [], []
        for record in records:
            task = record['task']
            target = heldout if int(task['id'][:8], 16) % 5 == 0 else training
            for bout in record['bouts']:
                candidate = task['candidates'][bout['candidate']]
                left = tuple(f'{s}:{star}' for s, star in [candidate, *task['allies']])
                right = tuple(f'{s}:{star}' for s, star in task['opponents'])
                target.append((left, right, bout['points']))
        keys = [f'{serial}:{star}' for serial in spec['serials'] for star in spec['stars']]
        ratings = fit_bradley_terry(training, keys, lam=3.0) if training else {}
        errors = []
        for left, right, outcome in heldout:
            difference = sum(ratings.get(k, 0) for k in left) - sum(
                ratings.get(k, 0) for k in right
            )
            predicted = 1 / (1 + math.exp(-max(-30, min(30, difference))))
            errors.append((predicted - outcome) ** 2)
        output[suite] = dict(
            model='additive team Bradley–Terry; diagnostic only',
            coefficients=ratings,
            training_bouts=len(training),
            heldout_bouts=len(heldout),
            heldout_brier=statistics.fmean(errors) if errors else None,
            note='固定上限抽样；协同和克制不能由单个线性系数完整解释',
        )
    return output


def aggregate_folders(paths, out_md, out_json):
    config, records = None, {}
    for folder in map(Path, paths):
        incoming = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
        if config is not None and incoming != config:
            raise ValueError('方法、源码、权重或参考赛程不同，拒绝混合聚合')
        config = incoming
        for row in load_results(folder):
            key = row['task']['id']
            previous = records.get(key)
            if previous and not previous.get('error') and not row.get('error'):
                # Runtime differs across reruns; actual outcomes must agree.
                if previous.get('bouts') != row.get('bouts'):
                    raise ValueError('同一赛程出现不同结果，需排查复现性')
            if not previous or previous.get('error'):
                records[key] = row
    if config is None:
        raise ValueError('请至少指定一个结果目录')
    report = summarize(config, list(records.values()))
    atomic_json(out_json, report)
    Path(out_md).parent.mkdir(parents=True, exist_ok=True)
    Path(out_md).write_text(markdown(report), encoding='utf-8')
    return report


def aggregate_main(argv):
    parser = argparse.ArgumentParser(description='聚合兼容的 v2 对照结果，不重复执行战斗')
    parser.add_argument('--v2-dir', nargs='+', required=True)
    parser.add_argument('--out-md', type=Path, required=True)
    parser.add_argument('--out-json', type=Path, required=True)
    args = parser.parse_args(argv)
    aggregate_folders(args.v2_dir, args.out_md, args.out_json)
    return 0


def reprice(folder, out_md, out_json):
    """Apply a new economic snapshot to recorded fights, never imply new combat."""
    from autochess.autochess_catalog import get_unit_cost

    folder = Path(folder)
    config = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
    for suite, spec in config['specs'].items():
        if suite != 'classic':
            config['costs'][suite] = {
                serial: get_unit_cost(serial, suite) for serial in spec['serials']
            }
    report = summarize(config, load_results(folder))
    report['economic_snapshot'] = fingerprint(config['costs'])
    report['note'] = '使用原战斗快照和当前费用表；未重新评测角色战斗改动或完整运营'
    atomic_json(out_json, report)
    Path(out_md).parent.mkdir(parents=True, exist_ok=True)
    Path(out_md).write_text(markdown(report) + '\n' + report['note'] + '\n', encoding='utf-8')
    return report


def markdown(report):
    lines = [
        '# 配对替换强度评测',
        '',
        f'方法：{METHOD}；主分为相对贡献指数，非胜率。',
        f'完成对照组：{report["completed_groups"]}；战斗：{report["bouts"]}；失败：{report["failed_groups"]}。',
        f'完整独立块：{len(report["complete_blocks"])}；达到目标精度：{report["precision_reached"]}。',
        '',
        '| 模式 | 角色 | 星级 | 主分 | 贡献差（百分点） | 同时序贯区间 | 独立块 |',
        '| --- | --- | --- | --- | --- | --- | --- |',
    ]
    for row in report['rows']:
        score = f'{row["score"]:.1f}' if row['score'] is not None else '证据不足'
        delta = f'{row["contribution_pp"]:+.1f}' if row['contribution_pp'] is not None else '—'
        low, high = row['contribution_ci_pp']
        lines.append(
            f'| {row["suite"]} | {row["serial"]} | {row["star"]} | {score} | {delta} | [{low:.1f}, {high:.1f}] | {row["independent_blocks"]} |'
        )
    lines += [
        '',
        '经典模式团队为主，单挑单列。各星级分别比较，升级收益采用固定背景直接测量。',
        '无法由区间区分的角色不作可靠高低结论；成本分项不代表完整运营或成型概率。',
        '未完成某角色的整组对照时保留原始结果供续跑，不用于该角色正式主分。',
    ]
    lines += [
        '',
        '## 分项与诊断',
        '',
        '完整地图／人数分层、伤害／治疗／承伤／护盾／击杀／存活、超时敏感性和 RNG 波动见 report.json。',
        '主分不混入费用、单挑或线性模型系数；以下费用前沿仅比较点估计。',
        '',
        '| 模式 | 角色 | 星级 | 基础费用 | 静态成型费用 | 同费贡献诊断（百分点） | 点估计前沿 |',
        '| --- | --- | --- | --- | --- | --- | --- |',
    ]
    for row in report['rows']:
        if row['suite'] == 'classic':
            continue
        same = row['same_cost_diagnostic_pp']
        lines.append(
            f'| {row["suite"]} | {row["serial"]} | {row["star"]} | {row["cost"]} | '
            f'{row["static_gold"]} | {f"{same:+.1f}" if same is not None else "—"} | '
            f'{row["frontier"]} |'
        )
    lines += [
        '',
        '## 经典单挑（独立分项）',
        '',
        '| 角色 | 胜率 | 序贯区间 | 独立块 |',
        '| --- | --- | --- | --- |',
    ]
    for row in report['solo']:
        value = row['win_rate']
        lower, upper = row['win_rate_ci']
        lines.append(
            f'| {row["serial"]} | {f"{value:.1%}" if value is not None else "证据不足"} | '
            f'[{lower:.1%}, {upper:.1%}] | {row["independent_blocks"]} |'
        )
    lines += [
        '',
        '## 固定背景升级收益',
        '',
        '| 模式 | 角色 | 升级 | 贡献差（百分点） | 分层序贯区间 | 完成组 |',
        '| --- | --- | --- | --- | --- | --- |',
    ]
    for row in report['upgrades']:
        value = row['contribution_pp']
        lower, upper = row['contribution_ci_pp']
        lines.append(
            f'| {row["suite"]} | {row["serial"]} | {row["from_star"]}→{row["to_star"]} | '
            f'{f"{value:+.1f}" if value is not None else "证据不足"} | '
            f'[{lower:.1f}, {upper:.1f}] | {row["groups"]} |'
        )
    return '\n'.join(lines) + '\n'


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(
        json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8'
    )
    os.replace(temporary, path)


def load_results(folder):
    results = []
    for path in sorted((Path(folder) / 'results').glob('*.json')):
        row = json.loads(path.read_text(encoding='utf-8'))
        if row['task']['id'] != path.stem:
            raise ValueError('结果任务 ID 与文件名不一致')
        results.append(row)
    return results


def main(argv=None, suites=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ruleset', choices=['standard', 'half_hs'])
    parser.add_argument('--profile', choices=PROFILES, default='quick')
    parser.add_argument('--budget-minutes', type=float)
    parser.add_argument(
        '--target-half-width', type=float, default=3.0, help='Contribution percentage points'
    )
    parser.add_argument('--confidence', type=float, default=0.95)
    parser.add_argument('--workers', type=int, default=max(1, min(8, (os.cpu_count() or 1) - 2)))
    parser.add_argument('--seed', type=int, default=20261128)
    parser.add_argument('--repeats', type=int, default=2)
    parser.add_argument('--output', type=Path, default=ROOT / 'archive/artifacts/rating-v2')
    parser.add_argument('--resume', action='store_true')
    parser.add_argument('--reprice-from', type=Path)
    parser.add_argument('--max-blocks', type=int, default=1000000)
    parser.add_argument(
        '--focus', help='Comma-separated role IDs; affects precision target, not reference pool'
    )
    parser.add_argument('--schedule-out', type=Path)
    parser.add_argument('--schedule-blocks', type=int, default=2)
    parser.add_argument('--schedule-in', type=Path)
    parser.add_argument('--out-md', type=Path)
    parser.add_argument('--out-json', type=Path)
    args = parser.parse_args(argv)
    if args.reprice_from:
        reprice(
            args.reprice_from,
            args.out_md or args.output / 'reprice.md',
            args.out_json or args.output / 'reprice.json',
        )
        return 0
    budget = args.budget_minutes * 60 if args.budget_minutes is not None else PROFILES[args.profile]
    if (
        not math.isfinite(budget)
        or budget <= 0
        or args.workers < 1
        or args.repeats < 1
        or args.max_blocks < 1
        or args.schedule_blocks < 1
        or not 0.5 < args.confidence < 1
        or not math.isfinite(args.target_half_width)
        or args.target_half_width <= 0
    ):
        parser.error('时间、并发、重复和精度参数无效')
    suites = suites or ['classic', 'standard', 'half_hs']
    if args.ruleset:
        suites = [suite for suite in suites if suite == 'classic' or suite == args.ruleset]
    config = manifest(suites, args.seed, args.repeats)
    folder = args.output
    manifest_path = folder / 'manifest.json'
    if manifest_path.exists():
        if not args.resume:
            parser.error('输出目录已有运行，请使用 --resume 或选择新目录')
        if json.loads(manifest_path.read_text(encoding='utf-8')) != config:
            parser.error('方法、数据、AI、权重或赛程配置不同，不能续跑或合并')
    elif args.resume:
        parser.error('未找到可续跑的 manifest.json')
    else:
        atomic_json(manifest_path, config)
    snapshot = folder / 'backend-snapshot'
    if not snapshot.exists():
        snapshot.mkdir(parents=True)
        for name, expected in config['source_hashes'].items():
            source = BACKEND / name
            if hashlib.sha256(source.read_bytes()).hexdigest() != expected:
                parser.error('创建快照时源码发生变化，请使用新目录重新启动')
            (snapshot / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, snapshot / name)
        weights = model_path(BACKEND)
        if weights.exists():
            target = model_path(snapshot)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(weights, target)
    (snapshot / '.ui-runtime').mkdir(exist_ok=True)
    results = load_results(folder)
    done = {r['task']['id'] for r in results if not r.get('error')}
    focus = set(args.focus.split(',')) if args.focus else None
    if focus and not focus <= {s for spec in config['specs'].values() for s in spec['serials']}:
        parser.error('未知的关注角色')
    schedule = None
    if args.schedule_in:
        document = json.loads(args.schedule_in.read_text(encoding='utf-8'))
        try:
            schedule = validate_schedule(document, config)
        except (ValueError, KeyError) as exc:
            parser.error(str(exc))
    elif args.schedule_out:
        schedule = [
            task for block in range(args.schedule_blocks) for task in block_schedule(config, block)
        ]
        atomic_json(args.schedule_out, dict(manifest=config, tasks=schedule))

    started = time.monotonic()
    # Reserve time for disk writes and report generation. In-flight groups finish.
    deadline = started + budget * 0.95
    context = multiprocessing.get_context('spawn')
    os.environ.setdefault('PYTHONHASHSEED', '0')
    with ProcessPoolExecutor(
        max_workers=args.workers,
        mp_context=context,
        initializer=_worker_init,
        initargs=(str(snapshot.resolve()), config['source_hashes']),
    ) as pool:
        pending = {}
        stop = False
        for block in range(args.max_blocks):
            tasks = schedule if schedule is not None else block_schedule(config, block)
            iterator = iter(
                task
                for task in tasks
                if task['id'] not in done
                and (not focus or any(serial in focus for serial, _ in task['candidates']))
            )
            exhausted = False
            while pending or not exhausted:
                while not exhausted and len(pending) < args.workers and time.monotonic() < deadline:
                    task = next(iterator, None)
                    if task is None:
                        exhausted = True
                        break
                    pending[pool.submit(run_task, task)] = task
                if not pending:
                    break
                finished, _ = wait(pending, timeout=1, return_when=FIRST_COMPLETED)
                for future in finished:
                    task = pending.pop(future)
                    try:
                        result = future.result()
                    except Exception as exc:
                        result = dict(task=task, error=f'{type(exc).__name__}: {exc}')
                    atomic_json(folder / 'results' / (task['id'] + '.json'), result)
                    results = [row for row in results if row['task']['id'] != task['id']]
                    results.append(result)
                    if not result.get('error'):
                        done.add(task['id'])
                    else:
                        stop = True
                if time.monotonic() >= deadline:
                    exhausted = True
                    stop = True
            interim = summarize(
                config, results, args.confidence, args.target_half_width, diagnostics=False
            )
            targets = [row for row in interim['rows'] if not focus or row['serial'] in focus]
            if (
                (
                    args.profile == 'custom'
                    and targets
                    and all(row['precision_reached'] for row in targets)
                )
                or stop
                or schedule is not None
            ):
                break
            if time.monotonic() >= deadline:
                break
    report = summarize(config, results, args.confidence, args.target_half_width)
    precision_targets = [row for row in report['rows'] if not focus or row['serial'] in focus]
    report['requested_focus'] = sorted(focus) if focus else None
    report['target_precision_reached'] = bool(precision_targets) and all(
        row['precision_reached'] for row in precision_targets
    )
    report.update(
        profile=args.profile,
        budget_seconds=budget,
        elapsed_seconds=time.monotonic() - started,
        stop_reason='precision' if report['target_precision_reached'] else 'budget_or_block_limit',
    )
    atomic_json(args.out_json or folder / 'report.json', report)
    md = args.out_md or folder / 'report.md'
    md.parent.mkdir(parents=True, exist_ok=True)
    md.write_text(markdown(report), encoding='utf-8')
    print(
        json.dumps(
            {
                k: report[k]
                for k in (
                    'method',
                    'elapsed_seconds',
                    'bouts',
                    'failed_groups',
                    'precision_reached',
                )
            },
            ensure_ascii=False,
        )
    )
    return 0 if not report['failed_groups'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
