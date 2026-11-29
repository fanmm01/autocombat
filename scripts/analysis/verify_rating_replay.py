"""Check recorded frozen outcomes under changed task order and worker count."""

import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
import multiprocessing
import os
from pathlib import Path
import time

from rating_v2 import _worker_init, atomic_json, block_schedule, run_task


def selected_tasks(config):
    tasks = block_schedule(config, 0)
    selected = []
    for suite, spec in config['specs'].items():
        for star in spec['stars']:
            for size in (2, 3) if suite == 'classic' else (2, 3, 5):
                choices = [
                    task
                    for task in tasks
                    if task['suite'] == suite
                    and task['star'] == star
                    and task['kind'] == 'comparison'
                    and task['size'] == size
                ]
                selected.append(min(choices, key=lambda task: task['id']))
        if suite == 'classic':
            selected.append(
                min(
                    (t for t in tasks if t['suite'] == suite and t['kind'] == 'solo'),
                    key=lambda task: task['id'],
                )
            )
        else:
            for star in (1, 2):
                selected.append(
                    min(
                        (
                            t
                            for t in tasks
                            if t['suite'] == suite and t['kind'] == 'upgrade' and t['star'] == star
                        ),
                        key=lambda task: task['id'],
                    )
                )
    return selected


def stable(result):
    return {key: value for key, value in result.items() if key != 'elapsed'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--folder', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--wait-for', type=Path)
    args = parser.parse_args()
    if args.wait_for:
        while not (args.wait_for / 'report.json').exists():
            time.sleep(30)
    config = json.loads((args.folder / 'manifest.json').read_text(encoding='utf-8'))
    tasks = selected_tasks(config)
    expected = {
        t['id']: json.loads(
            (args.folder / 'results' / f'{t["id"]}.json').read_text(encoding='utf-8')
        )
        for t in tasks
    }
    context = multiprocessing.get_context('spawn')
    os.environ['PYTHONHASHSEED'] = '0'
    runs = []
    prefix = block_schedule(config, 0)[:64]
    for task in prefix:
        if task['id'] not in expected:
            expected[task['id']] = json.loads(
                (args.folder / 'results' / f'{task["id"]}.json').read_text(encoding='utf-8')
            )
    for workers, ordering in ((1, tasks), (4, list(reversed(tasks))), (8, prefix)):
        with ProcessPoolExecutor(
            max_workers=workers,
            mp_context=context,
            initializer=_worker_init,
            initargs=(str((args.folder / 'backend-snapshot').resolve()), config['source_hashes']),
        ) as pool:
            actual = list(pool.map(run_task, ordering))
        mismatches = [
            dict(id=r['task']['id'], expected=stable(expected[r['task']['id']]), actual=stable(r))
            for r in actual
            if stable(r) != stable(expected[r['task']['id']])
        ]
        runs.append(
            dict(
                workers=workers,
                order={1: 'forward', 4: 'reverse', 8: 'original-dispatch-prefix'}[workers],
                tasks=len(actual),
                bouts=sum(len(r.get('bouts', [])) for r in actual),
                mismatches=mismatches,
                passed=not mismatches,
            )
        )
    report = dict(
        folder=str(args.folder.resolve()),
        method=config['method'],
        analysis_hash=config['analysis_hash'],
        replay_driver_sha256=hashlib.sha256(
            (Path(__file__).parent / 'rating_v2.py').read_bytes()
        ).hexdigest(),
        protocol='PYTHONHASHSEED=0; preload combat modules before each per-bout seed',
        selected_task_ids=[t['id'] for t in tasks],
        reference_manifest_sha256=hashlib.sha256(
            (args.folder / 'manifest.json').read_bytes()
        ).hexdigest(),
        runs=runs,
        passed=all(r['passed'] for r in runs),
        scope='25 predetermined tasks under 1/4 workers plus original first 64 dispatched tasks under 8 workers; all suites/stars/sizes and auxiliary kinds. Sample verification, not exhaustive replay.',
    )
    atomic_json(args.out, report)
    print(
        json.dumps(
            dict(
                passed=report['passed'],
                runs=[{k: v for k, v in r.items() if k != 'mismatches'} for r in runs],
            )
        )
    )
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
