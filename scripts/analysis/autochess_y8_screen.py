#!/usr/bin/env python3
"""Targeted 15-minute screen for Y8 half-hs star-1 candidates.

Reuses the same schedule and seeds for every arm, so the only difference between
control / feast1 / nerf2 is ``autochess_catalog.Y8_SCREEN_VARIANT``.

Primary metric: Y8 1* same-cost replacement delta (match points, 1/0.5/0).
Regression items: 1*->2* upgrade gain vs same-cost peers, 2* and 3* replacement.

Example:
    python scripts/analysis/autochess_y8_screen.py \
        --variants control,nerf2 --pairs 8 --regression-pairs 4 \
        --workers 4 --out archive/artifacts/balance-y8-screen-20261130
"""

import argparse
import contextlib
import json
import os
import random
import statistics
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / 'backend'
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from autochess import autochess_catalog as catalog

RULESET = 'half_hs'
ROLE = 'Y8'
ARENAS = ('autochess_standard', 'autochess_compact', 'autochess_citadel', 'classic_open')
SIZES = (2, 3, 5)
HISTORICAL_VARIANTS = ('control', 'feast1', 'nerf2')
_MATCH = None


def _init_worker(variant):
    global _MATCH
    catalog.Y8_SCREEN_VARIANT = variant
    from autochess.autochess_match import AutoChessMatch

    _MATCH = AutoChessMatch(
        mode='lobby4',
        ruleset=RULESET,
        seed=0,
        fill_bots=False,
        ai_config={'combat_policy': 'legacy', 'commander_policy': 'legacy'},
    )


def _seed(*parts):
    return random.Random('|'.join(str(p) for p in parts)).getrandbits(63)


def _bout(units, opponents, arena, seed, mirror):
    left = opponents if mirror else units
    right = units if mirror else opponents
    with open(os.devnull, 'w') as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        result = _MATCH._run_headless_bout({'units': left}, {'units': right}, arena, int(seed))
    winner = result.get('winner')
    side = 'X' if mirror else 'Y'
    if winner not in ('Y', 'X'):
        return 0.5
    return float(winner == side)


def _unit(serial, star):
    return {'serial': serial, 'star': int(star)}


def _replace_delta(task):
    unit = _unit(task['role'], task['star'])
    peer = _unit(task['peer'], task['star'])
    allies = task['allies']
    cand = []
    ref = []
    for mirror in (False, True):
        cand.append(_bout([unit] + allies, task['enemies'], task['arena'], task['seed'], mirror))
        ref.append(_bout([peer] + allies, task['enemies'], task['arena'], task['seed'], mirror))
    return statistics.fmean(cand) - statistics.fmean(ref)


def _upgrade_gain(task):
    role_low = _unit(task['role'], 1)
    role_high = _unit(task['role'], 2)
    peer_low = _unit(task['peer'], 1)
    peer_high = _unit(task['peer'], 2)
    allies = task['allies']
    scores = {'role_low': [], 'role_high': [], 'peer_low': [], 'peer_high': []}
    for mirror in (False, True):
        for key, unit in (('role_low', role_low), ('role_high', role_high),
                          ('peer_low', peer_low), ('peer_high', peer_high)):
            scores[key].append(_bout([unit] + allies, task['enemies'], task['arena'], task['seed'], mirror))
    return ((statistics.fmean(scores['role_high']) - statistics.fmean(scores['role_low']))
            - (statistics.fmean(scores['peer_high']) - statistics.fmean(scores['peer_low'])))


def run_group(task):
    delta = _upgrade_gain(task) if task['kind'] == 'upgrade' else _replace_delta(task)
    task = dict(task)
    task.pop('allies', None)
    task.pop('enemies', None)
    task['delta'] = delta
    return task


def build_tasks(kind, pairs, index_offset, tag, star=1):
    roster = [s for s in sorted(catalog.UNIT_CATALOG) if s != ROLE]
    role_cost = catalog.get_unit_cost(ROLE, RULESET)
    peers = [s for s in roster if catalog.get_unit_cost(s, RULESET) == role_cost]
    if not peers:
        raise RuntimeError('no same-cost peer for Y8')
    tasks = []
    for arena in ARENAS:
        for size in SIZES:
            for index in range(index_offset, index_offset + pairs):
                seed = _seed('y8-screen', tag, arena, size, index)
                peer = peers[index % len(peers)]
                rng = random.Random(seed ^ 0x9E3779B97F4A7C15)
                pool = [s for s in roster if s not in (ROLE, peer)]
                rng.shuffle(pool)
                tasks.append({
                    'kind': kind,
                    'star': star,
                    'role': ROLE,
                    'peer': peer,
                    'allies': [_unit(s, 2) for s in pool[:size - 1]],
                    'enemies': [_unit(s, 2) for s in pool[size - 1:2 * size - 1]],
                    'arena': arena,
                    'size': size,
                    'index': index,
                    'seed': seed,
                    'tag': tag,
                })
    return tasks


def run_variant(variant, tasks, workers, chunksize=2):
    with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker, initargs=(variant,)) as pool:
        return list(pool.map(run_group, tasks, chunksize=chunksize))


def _scene_key(row):
    return f"{row['arena']}/{row['size']}"


def summarize(rows):
    scenes = {}
    for row in rows:
        scenes.setdefault(_scene_key(row), []).append(float(row['delta']) * 100.0)
    scene_means = {key: statistics.fmean(values) for key, values in scenes.items()}
    return {
        'groups': len(rows),
        'mean': statistics.fmean(float(r['delta']) * 100.0 for r in rows),
        'scene_means': scene_means,
        'completed_scenes': len(scene_means),
    }


def _bootstrap_ci(scene_means, draws=2000, seed=20261130):
    values = list(scene_means.values())
    if not values:
        return None, None
    rng = random.Random(seed)
    means = []
    for _ in range(draws):
        sample = [values[rng.randrange(len(values))] for _ in values]
        means.append(sum(sample) / len(sample))
    means.sort()
    return means[int(0.025 * draws)], means[min(draws - 1, int(0.975 * draws))]


def _direction(candidate, control):
    keys = set(candidate['scene_means']) & set(control['scene_means'])
    return sum(1 for key in keys if candidate['scene_means'][key] > control['scene_means'][key])


def _write_markdown(path, results, elapsed):
    primary = results['primary']
    control = primary['control']
    elapsed_text = '重算（未重新模拟）' if elapsed is None else f'{elapsed / 60:.1f} 分钟'
    lines = [
        '# Y8 半变身 1★ 定向筛选',
        '',
        f"- 生成时间：{time.strftime('%Y-%m-%d %H:%M:%S')}",
        f"- 实际耗时：{elapsed_text}",
        f"- 规则集：`{RULESET}`，参照角色：同费 {results['peers']}",
        f"- 主指标：1★ 同费替换贡献（对局得分百分点，1/0.5/0 制）",
        '',
        '| 变体 | 组数 | 主指标均值 | 95% Bootstrap 场景区间 | 同向场景（对 control） |',
        '| --- | ---: | ---: | --- | ---: |',
    ]
    for variant in results['variants']:
        item = primary[variant]
        ci = item['ci']
        ci_text = f"[{ci[0]:+.2f}, {ci[1]:+.2f}]" if ci[0] is not None else '—'
        direction = _direction(item, control) if variant != 'control' else '—'
        lines.append(f"| {variant} | {item['groups']} | {item['mean']:+.2f} | {ci_text} | {direction} |")

    best = results['best']
    lines += ['', '## 回归项（相对 control 的变化）', '',
              '| 变体 | 指标 | 均值差 | 95% 场景区间 |', '| --- | --- | ---: | --- |']
    for key, label in (('upgrade', '1★→2★ 增益差'), ('replace2', '2★ 同费差'), ('replace3', '3★ 同费差')):
        item = results['regression']['candidates'].get(key, {}).get(best)
        if not item:
            continue
        diff = item['mean'] - results['regression']['control'][key]['mean']
        ci = item['ci']
        ci_text = f"[{ci[0]:+.2f}, {ci[1]:+.2f}]" if ci[0] is not None else '—'
        lines.append(f"| {best} | {label} | {diff:+.2f} | {ci_text} |")

    decision = results['decision']
    lines += ['', '## 结论', '', f"- 主推变体：`{best}`",
              f"- 判定：**{decision['status']}**", f"- 理由：{decision['reason']}"]
    if decision.get('improvement') is not None:
        lines.append(f"- 相对 control 的主指标改善：{decision['improvement']:+.2f} 个对局得分百分点")
    if decision.get('direction') is not None:
        lines.append(f"- 同向场景：{decision['direction']}/12")
    path.write_text('\n'.join(lines) + '\n', encoding='utf-8')


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--variants')
    parser.add_argument('--pairs', type=int, default=8)
    parser.add_argument('--regression-pairs', type=int, default=4)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--bootstrap', type=int, default=2000)
    parser.add_argument('--extend-pairs', type=int, default=16)
    parser.add_argument('--extend-before-minutes', type=float, default=10.0)
    parser.add_argument('--reanalyze', type=Path, default=None,
                        help='rebuild screen.json/md from an existing groups.jsonl without simulating')
    parser.add_argument('--out', type=Path, default=ROOT / 'archive/artifacts/balance-y8-screen')
    args = parser.parse_args(argv)

    supported = HISTORICAL_VARIANTS if args.reanalyze else catalog.Y8_SCREEN_VARIANTS
    variants = [v.strip() for v in args.variants.split(',') if v.strip()] if args.variants else list(supported)
    unknown = [v for v in variants if v not in supported]
    if unknown:
        raise SystemExit(f'unknown variants: {unknown}')
    if 'control' not in variants or len(set(variants)) < 2:
        raise SystemExit('control and a distinct candidate variant are required')

    started = time.time()
    args.out.mkdir(parents=True, exist_ok=True)

    if args.reanalyze:
        rows_by_variant = {}
        reg_by_variant = {}
        for line in args.reanalyze.read_text(encoding='utf-8').splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            bucket = reg_by_variant if row.get('phase') == 'regression' else rows_by_variant
            bucket.setdefault(row['variant'], []).append(row)
        rows = rows_by_variant
        variants = [v for v in variants if v in rows]
        primary_tasks = []
        regression_tasks = []
    else:
        primary_tasks = build_tasks('replace', args.pairs, 0, 'primary', star=1)
        rows = {variant: run_variant(variant, primary_tasks, args.workers) for variant in variants}

        elapsed = time.time() - started
        if args.extend_pairs > args.pairs and elapsed < args.extend_before_minutes * 60:
            extra = build_tasks('replace', args.extend_pairs - args.pairs, args.pairs, 'primary', star=1)
            for variant in variants:
                rows[variant].extend(run_variant(variant, extra, args.workers))

    primary = {}
    for variant in variants:
        summary = summarize(rows[variant])
        summary['ci'] = _bootstrap_ci(summary['scene_means'], draws=args.bootstrap)
        primary[variant] = summary

    ranking = [v for v in variants if v != 'control']
    best = max(ranking, key=lambda v: primary[v]['mean'] - primary['control']['mean'])

    if args.reanalyze:
        regression_rows = {variant: reg_by_variant[variant]
                           for variant in ('control', best) if variant in reg_by_variant}
        if best not in regression_rows:
            raise SystemExit(f'regression rows for {best} missing from {args.reanalyze}')
        regression_tasks = []
    else:
        regression_tasks = []
        for kind, star in (('upgrade', 1), ('replace', 2), ('replace', 3)):
            regression_tasks.extend(build_tasks(kind, args.regression_pairs, 0,
                                                f'reg-{kind}-{star}', star=star))
        regression_rows = {
            variant: run_variant(variant, regression_tasks, args.workers)
            for variant in ('control', best)
        }
    regression = {'control': {}, 'candidates': {}}
    buckets = {'upgrade': [], 'replace2': [], 'replace3': []}
    for row in regression_rows['control']:
        key = 'upgrade' if row['kind'] == 'upgrade' else f"replace{row['star']}"
        buckets[key].append(row)
    for key, items in buckets.items():
        summary = summarize(items)
        summary['ci'] = _bootstrap_ci(summary['scene_means'], draws=args.bootstrap)
        regression['control'][key] = summary
    for key, items in buckets.items():
        if key == 'upgrade':
            cand_items = [r for r in regression_rows[best] if r['kind'] == 'upgrade']
        else:
            star = int(key[-1])
            cand_items = [r for r in regression_rows[best]
                          if r['kind'] == 'replace' and r['star'] == star]
        summary = summarize(cand_items)
        summary['ci'] = _bootstrap_ci(summary['scene_means'], draws=args.bootstrap)
        regression['candidates'].setdefault(key, {})[best] = summary

    improvement = primary[best]['mean'] - primary['control']['mean']
    direction = _direction(primary[best], primary['control'])
    regressions = {}
    for key in ('upgrade', 'replace2', 'replace3'):
        regressions[key] = (regression['candidates'][key][best]['mean']
                            - regression['control'][key]['mean'])
    regressions_ok = all(value >= -3.0 for value in regressions.values())
    if improvement >= 8.0 and direction >= 8 and regressions_ok:
        status = '进入独立种子完整验证'
        reason = '主指标改善达到 +8，且至少 8/12 场景同向，回归项未超过 -3。'
    elif improvement <= 0 or any(value < -3.0 for value in regressions.values()):
        status = '出现反向信号'
        reason = '主指标未改善，或至少一个回归项恶化超过 -3。'
    else:
        status = '证据不足'
        reason = '主指标改善未达到 +8，或同向场景少于 8/12；记录缺口，暂不进入完整验证。'

    results = {
        'generated_at': time.strftime('%Y-%m-%d %H:%M:%S'),
        'ruleset': RULESET,
        'role': ROLE,
        'variants': variants,
        'peers': sorted({r['peer'] for r in rows.get('control', []) if r.get('peer')}),
        'primary_tasks': len(rows.get('control', [])),
        'primary': primary,
        'best': best,
        'regression': regression,
        'decision': {
            'status': status,
            'reason': reason,
            'improvement': improvement,
            'direction': direction,
            'regressions': regressions,
        },
    }
    if not args.reanalyze:
        (args.out / 'schedule.json').write_text(
            json.dumps({'primary': primary_tasks, 'regression': regression_tasks},
                       ensure_ascii=False, indent=2),
            encoding='utf-8')
    (args.out / 'screen.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
    if not args.reanalyze:
        with open(args.out / 'groups.jsonl', 'w', encoding='utf-8') as handle:
            for phase, phase_rows in (('primary', rows), ('regression', regression_rows)):
                for variant, items in phase_rows.items():
                    for row in items:
                        handle.write(json.dumps({'phase': phase, 'variant': variant, **row},
                                                ensure_ascii=False) + '\n')
    _write_markdown(args.out / 'screen.md', results,
                    None if args.reanalyze else time.time() - started)
    print(json.dumps(results['decision'], ensure_ascii=False, indent=2))
    print(f"output: {args.out}")


if __name__ == '__main__':
    main()
