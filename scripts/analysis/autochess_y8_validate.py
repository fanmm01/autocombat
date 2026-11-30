#!/usr/bin/env python3
"""Run the independent Y8 feast1 validation defined in section 8.2."""
import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import random
import statistics
import sys

ROOT = Path(__file__).resolve().parents[2]
SEED_DOMAIN = '20261130-independent-validation-v1'
N = 18
ARMS = ('control', 'feast1')
CELLS = {'replace1': ('replace', 1), 'upgrade': ('upgrade', 1),
         'replace2': ('replace', 2), 'replace3': ('replace', 3)}
SCREEN = None
TIMEOUTS = None


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write(path, value):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(value, encoding='utf-8')
    temporary.replace(path)


def dump(path, value):
    write(path, json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def screen_from(snapshot):
    live_backend = str(ROOT / 'backend')
    # The screen helper adds the live path if missing. Keep the frozen path
    # ahead of it in both initial and resumed Windows workers.
    if live_backend not in sys.path:
        sys.path.append(live_backend)
    sys.path.insert(0, str(snapshot))
    import autochess_y8_screen as screen

    if not Path(screen.catalog.__file__).resolve().is_relative_to(snapshot):
        raise RuntimeError('Catalog did not load from the frozen backend')
    supported = getattr(screen.catalog, 'Y8_SCREEN_VARIANTS', ARMS)
    if not all(arm in supported for arm in ARMS):
        raise ValueError('feast1 is retired in the live backend. Use the archived validation copy.')
    return screen


def verify(snapshot, hashes):
    for relative, expected in hashes.items():
        if sha((snapshot / relative).read_bytes()) != expected:
            raise ValueError(f'Frozen file changed: {relative}')


def freeze(out):
    backend = ROOT / 'backend'
    sys.path.insert(0, str(backend))
    from infrastructure.source_manifest import backend_sources

    snapshot = out / 'backend-snapshot'
    sources = [p for p in backend_sources(backend) if p.name != 'autocombat_backend.py']
    from infrastructure.project_paths import model_path
    weights = model_path(backend)
    if weights.is_file():
        sources.append(weights)
    hashes = {}
    for source in sources:
        relative = source.relative_to(backend).as_posix()
        target = snapshot / relative
        data = source.read_bytes()
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists() and target.read_bytes() != data:
            raise ValueError(f'Incomplete snapshot conflicts with backend: {relative}')
        target.write_bytes(data)
        hashes[relative] = sha(data)
    return snapshot, hashes


def initialize(snapshot, hashes):
    os.environ['AUTOCOMBAT_NO_FILE_LOG'] = '1'
    os.environ['AUTOCOMBAT_RUNTIME_DIR'] = str(snapshot / '.ui-runtime')
    logging.disable(logging.CRITICAL)
    verify(snapshot, hashes)
    global SCREEN
    SCREEN = screen_from(snapshot)
    SCREEN._init_worker('control')
    if SCREEN._MATCH.ai_config['combat_policy'] != 'legacy':
        raise RuntimeError('Validation requires legacy combat AI')
    original = SCREEN._MATCH._run_headless_bout

    def seeded_bout(left, right, arena, seed):
        random.seed(seed)
        result = original(left, right, arena, seed, max_steps=4000)
        TIMEOUTS.append(bool(result.get('timeout')))
        return result

    SCREEN._MATCH._run_headless_bout = seeded_bout


def pair(task):
    global TIMEOUTS
    result = {'id': task['id'], 'arms': {}}
    for arm in ARMS:
        SCREEN.catalog.Y8_SCREEN_VARIANT = arm
        TIMEOUTS = []
        delta = SCREEN.run_group(task)['delta']
        expected = 8 if task['kind'] == 'upgrade' else 4
        if len(TIMEOUTS) != expected:
            raise ValueError(f'Wrong bout count for {task["id"]}')
        result['arms'][arm] = dict(delta=delta, bouts=expected, timeouts=sum(TIMEOUTS))
    return result


def make_schedule(screen, screen_groups):
    previous = {row['seed'] for row in map(json.loads, screen_groups.read_text(encoding='utf-8').splitlines())}
    tasks = []
    for cell, (kind, star) in CELLS.items():
        groups = screen.build_tasks(kind, N, 0, f'{SEED_DOMAIN}-{cell}', star)
        tasks.extend(dict(t, cell=cell, id=f'{cell}/{t["arena"]}/{t["size"]}/{t["index"]}')
                     for t in groups)
    seeds = {t['seed'] for t in tasks}
    if len(tasks) != 864 or len(seeds) != len(tasks) or seeds & previous:
        raise ValueError('Validation seeds must be unique and independent of screening')
    random.Random(SEED_DOMAIN).shuffle(tasks)
    return tasks


def stratified(values, key):
    groups = list(values.values())
    center = statistics.fmean(map(statistics.fmean, groups))
    rng = random.Random(f'{SEED_DOMAIN}-{key}')
    n = 10000
    draws = sorted(statistics.fmean(statistics.fmean(rng.choices(g, k=len(g))) for g in groups)
                   for _ in range(n))
    return dict(mean=center, low=draws[n//40], high=draws[n-n//40-1],
                positive=sum(statistics.fmean(g) > 0 for g in groups),
                scene_means={name:statistics.fmean(g) for name,g in values.items()})


def report(out, tasks, done):
    if len(done) != len(tasks):
        raise ValueError('Incomplete schedule')
    buckets = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for task in tasks:
        arms = done[task['id']]['arms']
        old, new = (arms[a]['delta']*100 for a in ARMS)
        scene = f'{task["arena"]}/{task["size"]}'
        for key, value in [('control', old), ('feast1', new), ('paired', new-old)]:
            buckets[task['cell']][key][scene].append(value)
    metrics = {}
    for cell, kinds in buckets.items():
        metrics[cell] = {}
        for key, values in kinds.items():
            if len(values) != 12 or any(len(g) != N for g in values.values()):
                raise ValueError(f'Incomplete scene coverage: {cell}/{key}')
            metrics[cell][key] = stratified(values, f'{cell}-{key}')
    primary = metrics['replace1']['feast1']
    checks = {
        '一星同费差区间完整落在 [−3, +3]': primary['low'] >= -3 and primary['high'] <= 3,
        '一升二相对同费增益差区间上限 ≤ +6': metrics['upgrade']['feast1']['high'] <= 6,
        '二星相对 control 区间下限 ≥ −3': metrics['replace2']['paired']['low'] >= -3,
        '三星相对 control 区间下限 ≥ −3': metrics['replace3']['paired']['low'] >= -3,
        '一星较 control 改善场景 ≥ 9/12': metrics['replace1']['paired']['positive'] >= 9,
    }
    counts = {k:sum(a[k] for row in done.values() for a in row['arms'].values())
              for k in ('bouts','timeouts')}
    passed = all(checks.values())
    result = dict(generated_at=datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds'),
                  passed=passed, groups=len(done), **counts, checks=checks, metrics=metrics)
    dump(out / 'validation.json', result)
    lines = ['# Y8 feast1 独立种子完整验证', '',
             f'完成 {len(done)}/{len(tasks)} 个跨臂配对组，{counts["bouts"]:,} 场，'
             f'超时 {counts["timeouts"]} 场。所有 12 个场景各有 18 个独立组。', '',
             '分数单位为对局得分百分点。区间为固定场景内按独立组重抽样的逐项 95% 区间。'
             '配对差直接在同种子、同场景、同阵容的两臂结果上计算。超时沿用评测的胜平负计分。',
             '', '| 指标 | control | feast1 | feast1 − control |', '| --- | --- | --- | --- |']
    labels = {'replace1':'一星同费差','upgrade':'一升二增益减同费增益','replace2':'二星同费差','replace3':'三星同费差'}
    for cell, label in labels.items():
        values = [metrics[cell][k] for k in ('control','feast1','paired')]
        cols = [f'{d["mean"]:+.2f} [{d["low"]:+.2f}, {d["high"]:+.2f}]' for d in values]
        lines.append(f'| {label} | {" | ".join(cols)} |')
    lines += ['', f'一星改善场景 {metrics["replace1"]["paired"]["positive"]}/12。', '']
    lines += [f'- {"通过" if ok else "未通过"} · {label}' for label, ok in checks.items()]
    lines += ['', '**通过完整验证。**' if passed else '**未通过完整验证。**',
              '', '[统计明细](validation.json) · [冻结赛程与验收口径](schedule.json) · [原始配对组](groups.jsonl)', '']
    write(out / 'validation.md', '\n'.join(lines))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--screen-groups', type=Path, required=True)
    parser.add_argument('--workers', type=int, default=6)
    args = parser.parse_args()
    os.environ['AUTOCOMBAT_NO_FILE_LOG'] = '1'
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    plan = out / 'schedule.json'
    snapshot = out / 'backend-snapshot'
    if plan.exists():
        saved = read(plan)
        tasks, hashes = saved['groups'], saved['source_hashes']
        verify(snapshot, hashes)
        if saved['validator_sha256'] != sha(Path(__file__).read_bytes()):
            raise ValueError('Validator changed since schedule freeze')
        if saved['screen_helper_sha256'] != sha(Path(__file__).with_name('autochess_y8_screen.py').read_bytes()):
            raise ValueError('Screen helper changed since schedule freeze')
    else:
        snapshot, hashes = freeze(out)
        tasks = make_schedule(screen_from(snapshot), args.screen_groups)
        dump(plan, dict(seed_domain=SEED_DOMAIN, ruleset='half_hs', combat_policy='legacy',
                        screening_journal_sha256=sha(args.screen_groups.read_bytes()),
                        validator_sha256=sha(Path(__file__).read_bytes()),
                        screen_helper_sha256=sha(Path(__file__).with_name('autochess_y8_screen.py').read_bytes()),
                        source_hashes=hashes, groups=tasks,
                        acceptance=dict(one_star_interval=[-3,3], upgrade_interval_upper=6,
                                        higher_star_paired_interval_lower=-3, positive_scenes=9)))
    journal = out / 'groups.jsonl'
    done = {}
    if journal.exists():
        raw = journal.read_bytes()
        if raw and not raw.endswith(b'\n'):
            raise ValueError('Journal ends with an incomplete row')
        for row in map(json.loads, raw.splitlines()):
            if row['id'] in done:
                raise ValueError(f'Duplicate row: {row["id"]}')
            done[row['id']] = row
    expected = {task['id'] for task in tasks}
    if not done.keys() <= expected:
        raise ValueError('Journal contains groups outside the frozen schedule')
    pending = [task for task in tasks if task['id'] not in done]
    print(f'{len(done)}/{len(tasks)} completed', flush=True)
    if pending:
        with (ProcessPoolExecutor(max_workers=args.workers, initializer=initialize,
                                  initargs=(snapshot, hashes)) as pool,
              journal.open('a', encoding='utf-8') as stream):
            for row in pool.map(pair, pending, chunksize=1):
                stream.write(json.dumps(row, ensure_ascii=False) + '\n')
                stream.flush()
                done[row['id']] = row
                if len(done) % 24 == 0 or len(done) == len(tasks):
                    print(f'{len(done)}/{len(tasks)} completed', flush=True)
    result = report(out, tasks, done)
    print(json.dumps(result['checks'], ensure_ascii=True), flush=True)


if __name__ == '__main__':
    main()

