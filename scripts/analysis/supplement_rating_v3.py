"""Complete predetermined missing ring prefixes after owned evaluations finish.

This controller never edits original runs or changes battle rules. Extension
reports are labelled supplementary, not newly certified simultaneous inference.
"""

import argparse
import collections
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def save(path, value):
    path = Path(path)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(path)


def modules(source):
    sys.path.insert(0, str(source / 'evaluator-snapshot'))
    from rating_accumulator import Accumulator, cell_key
    from rating_design import cells, make_ring
    from rating_result_store import fingerprint

    return Accumulator, cell_key, cells, make_ring, fingerprint


def load(source, output):
    Accumulator, cell_key, cells, make_ring, fingerprint = modules(source)
    config, design = read(source / 'manifest.json'), read(source / 'design.json')
    acc = Accumulator()
    costs = collections.defaultdict(lambda: [0.0, 0])
    for journal in (source / 'results.jsonl', output / 'results.jsonl'):
        if not journal.exists():
            continue
        with journal.open(encoding='utf-8') as stream:
            for line in stream:
                result = json.loads(line)
                if acc.add(result) and not result.get('error'):
                    task = result['task']
                    key = cell_key(task)
                    costs[key][0] += result.get('cpu_seconds', result.get('elapsed', 0))
                    costs[key][1] += 1
    return config, design, acc, costs, cells(config)


def group_status(config, design, acc, costs, all_cells, checkpoint):
    from rating_accumulator import cell_key

    groups = {}
    for cid, cell in all_cells.items():
        family = (cell['panel'], cell['suite'], cell['star'])
        item = groups.setdefault(
            family,
            dict(
                family=list(family),
                missing_tasks=0,
                estimated_cpu_seconds=0.0,
                complete_cells=0,
                total_cells=0,
            ),
        )
        item['total_cells'] += 1
        vectors = acc.vectors.get(('validate', *cell_key(cell)), {})
        target = design['checkpoints'][checkpoint][cid]
        item['complete_cells'] += all(i in vectors for i in range(target))
        cpu, n = costs.get(cell_key(cell), (0, 0))
        rate = cpu / n if n else 5.0
        from rating_design import make_ring

        for replica in range(target):
            if replica in vectors:
                continue
            for task in make_ring(
                config, cell, replica, 'validate', design['repeats'][cid], design['rng_protocol']
            ):
                if task['id'] not in acc.seen:
                    item['missing_tasks'] += 1
                    item['estimated_cpu_seconds'] += rate
    return list(groups.values())


def worker(args):
    source, output = args.source.resolve(), args.output.resolve()
    config, design, acc, costs, all_cells = load(source, output)
    from rating_accumulator import cell_key
    from rating_design import make_ring
    from rating_report import build_report, write_report
    from rating_scheduler import BudgetExecutor

    for name, sha in config['analysis_sources'].items():
        if hashlib.sha256((source / 'evaluator-snapshot' / name).read_bytes()).hexdigest() != sha:
            raise ValueError('Frozen evaluator mismatch: ' + name)
    output.mkdir(parents=True, exist_ok=True)
    for name, value in (('manifest.json', config), ('design.json', design)):
        if (output / name).exists() and read(output / name) != value:
            raise ValueError('Supplement context changed')
        save(output / name, value)
    status = group_status(config, design, acc, costs, all_cells, args.checkpoint)
    if args.inspect:
        print(json.dumps(status))
        return
    family = tuple(json.loads(args.family))

    def tasks():
        # Work only on the frozen prefix, and skip successfully persisted edges.
        selected = [
            (cid, c)
            for cid, c in all_cells.items()
            if (c['panel'], c['suite'], c['star']) == family
        ]
        for replica in range(max(design['checkpoints'][args.checkpoint][k] for k, _ in selected)):
            for cid, cell in selected:
                if replica >= design['checkpoints'][args.checkpoint][cid]:
                    continue
                for task in make_ring(
                    config,
                    cell,
                    replica,
                    'validate',
                    design['repeats'][cid],
                    design['rng_protocol'],
                ):
                    if task['id'] not in acc.seen:
                        yield task

    started = time.time()
    deadline = min(args.deadline, started + 270 * 60)
    executor = BudgetExecutor(
        args.workers,
        source / 'backend-snapshot',
        config['source_hashes'],
        read(source / 'anchors.json'),
        deadline,
        args.workers * (deadline - started),
        4 * 1024**3,
    )
    last_progress = 0.0
    with (output / 'results.jsonl').open('a', encoding='utf-8') as journal:

        def consume(result):
            nonlocal last_progress
            if result.get('error'):
                raise RuntimeError(result['error'])
            if acc.add(result):
                journal.write(json.dumps(result, ensure_ascii=False, allow_nan=False) + '\n')
                journal.flush()
                if time.time() - last_progress >= 60:
                    save(
                        output / 'progress.json',
                        dict(
                            epoch=time.time(),
                            family=family,
                            groups=acc.groups,
                            bouts=acc.bouts,
                            failures=acc.failures,
                            elapsed_seconds=time.time() - started,
                        ),
                    )
                    last_progress = time.time()

        try:
            executor.run(tasks(), deadline - 20, consume, lambda task: None)
        except BaseException:
            executor.kill_owned()
            raise
        finally:
            executor.close()
    report = build_report(config, design, acc, diagnostics_seconds=0)
    for row in report['rows']:
        row['original_checkpoint_completed'] = row['formal']
        row['formal'] = False
    report['limitations'].append(
        'Additional budget after inspecting coverage; supplementary evidence, not a new simultaneous confirmation claim.'
    )
    report['supplement'] = dict(
        source=str(source),
        family=family,
        checkpoint=args.checkpoint,
        elapsed_seconds=time.time() - started,
        stop_reason=executor.stop_reason,
        coverage=group_status(config, design, acc, costs, all_cells, 0),
    )
    write_report(output, report)
    save(
        output / 'rings.json',
        [
            dict(cell=list(k), rings={str(i): v for i, v in rings.items()})
            for k, rings in acc.vectors.items()
        ],
    )
    evidence = {
        'sha256': {
            name: hashlib.sha256((output / name).read_bytes()).hexdigest()
            for name in (
                'manifest.json',
                'design.json',
                'report.json',
                'rings.json',
                'results.jsonl',
            )
        }
    }
    save(output / 'evidence.json', evidence)
    print(json.dumps(report['supplement']), flush=True)


def supervise(args):
    import psutil

    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    jobs = read(args.plan)
    deadline = datetime.fromisoformat(jobs['deadline']).timestamp()
    save(output / 'plan.json', jobs)
    # Wait for both original owned processes, including report generation.
    while True:
        active = []
        for item in jobs['wait_for']:
            try:
                p = psutil.Process(item['pid'])
                if item['command_contains'] in ' '.join(p.cmdline()):
                    active.append(p.pid)
            except psutil.NoSuchProcess:
                pass
        save(
            output / 'status.json',
            dict(stage='waiting_original_runs', active=active, epoch=time.time()),
        )
        if not active:
            break
        if time.time() >= deadline - 300:
            raise RuntimeError('No time remains after original runs')
        time.sleep(30)
    for item in jobs['runs']:
        if not (Path(item['source']) / 'evidence.json').exists():
            raise RuntimeError('Original run did not finish cleanly: ' + item['source'])
    failures = set()
    while time.time() < deadline - 180:
        choices = []
        snapshots = []
        for item in jobs['runs']:
            target = output / item['name']
            proc = subprocess.run(
                [
                    sys.executable,
                    '-B',
                    __file__,
                    '--source',
                    item['source'],
                    '--output',
                    str(target),
                    '--inspect',
                ],
                capture_output=True,
                text=True,
                encoding='utf-8',
                check=True,
            )
            groups = json.loads(proc.stdout)
            snapshots.append(dict(name=item['name'], coverage=groups))
            for g in groups:
                if g['missing_tasks'] == 0:
                    continue
                panel, suite, star = g['family']
                if (item['name'], tuple(g['family'])) in failures:
                    continue
                # Autchess primary coverage first; very small auxiliary holes
                # may close before a much larger primary family.
                priority = (
                    0
                    if suite != 'classic'
                    and (panel == 'uniform' or g['estimated_cpu_seconds'] <= 180)
                    else 1
                    if suite != 'classic'
                    else 2
                )
                choices.append((priority, g['estimated_cpu_seconds'], item, g))
        save(output / 'coverage.json', snapshots)
        write_summary(output, snapshots, failures)
        if not choices:
            save(
                output / 'status.json',
                dict(
                    stage='failed_families_remain' if failures else 'first_checkpoints_completed',
                    epoch=time.time(),
                ),
            )
            break
        _, _, item, g = min(choices, key=lambda x: (x[0], x[1]))
        workers = 8 if psutil.virtual_memory().available >= 1.5 * 1024**3 else 4
        save(
            output / 'status.json',
            dict(
                stage='supplementing',
                run=item['name'],
                family=g['family'],
                workers=workers,
                epoch=time.time(),
                deadline=jobs['deadline'],
            ),
        )
        print('Starting', item['name'], g['family'], workers, flush=True)
        with (
            (output / (item['name'] + '.stdout.log')).open('a', encoding='utf-8') as out,
            (output / (item['name'] + '.stderr.log')).open('a', encoding='utf-8') as err,
        ):
            proc = subprocess.run(
                [
                    sys.executable,
                    '-B',
                    __file__,
                    '--source',
                    item['source'],
                    '--output',
                    str(output / item['name']),
                    '--family',
                    json.dumps(g['family']),
                    '--workers',
                    str(workers),
                    '--deadline',
                    str(deadline - 120),
                ],
                stdout=out,
                stderr=err,
            )
        if proc.returncode:
            failures.add((item['name'], tuple(g['family'])))
            print('Failed family; preserving results', item['name'], g['family'], flush=True)
    save(
        output / 'finished.json',
        dict(
            epoch=time.time(),
            failed_families=[list(x) for x in failures],
            deadline=jobs['deadline'],
        ),
    )
    snapshots = []
    for item in jobs['runs']:
        proc = subprocess.run(
            [
                sys.executable,
                '-B',
                __file__,
                '--source',
                item['source'],
                '--output',
                str(output / item['name']),
                '--inspect',
            ],
            capture_output=True,
            text=True,
            encoding='utf-8',
            check=True,
        )
        snapshots.append(dict(name=item['name'], coverage=json.loads(proc.stdout)))
    save(output / 'coverage.json', snapshots)
    write_summary(output, snapshots, failures)


def write_summary(output, snapshots, failures):
    lines = [
        '# 定向补测结果',
        '',
        '补测复用原冻结规则、种子和检查点，只填补缺失任务。',
        '追加预算后的结果属于补充证据，不冒充原五小时运行的新正式确认。',
        '',
        '| 策略 | 视角 | 模式 | 星级 | 第一检查点已满足场景 |',
        '| --- | --- | --- | --- | --- |',
    ]
    for item in snapshots:
        for g in item['coverage']:
            panel, suite, star = g['family']
            lines.append(
                f'| {item["name"]} | {panel} | {suite} | {star} | {g["complete_cells"]}/{g["total_cells"]} |'
            )
    lines += [
        '',
        '失败任务组：' + str(len(failures)),
        '各策略子目录包含 report.json、scores.csv、evidence.json；查看 formal 字段及补充证据限制说明。',
    ]
    (output / 'SUMMARY.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--source', type=Path)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--inspect', action='store_true')
    p.add_argument('--family')
    p.add_argument('--checkpoint', type=int, default=0)
    p.add_argument('--workers', type=int, default=8)
    p.add_argument('--deadline', type=float, default=0)
    p.add_argument('--plan', type=Path)
    args = p.parse_args()
    os.environ['AUTOCOMBAT_NO_FILE_LOG'] = '1'
    os.environ['PYTHONIOENCODING'] = 'utf-8'
    if args.plan:
        supervise(args)
    else:
        worker(args)


if __name__ == '__main__':
    main()
