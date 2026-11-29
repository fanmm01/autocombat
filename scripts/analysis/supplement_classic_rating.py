"""Uniform classic-only independent blocks on an existing frozen source snapshot."""

import argparse
from concurrent.futures import ProcessPoolExecutor, wait, FIRST_COMPLETED
from datetime import datetime, timezone
import json
import multiprocessing
import os
from pathlib import Path
import time

from rating_v2 import _worker_init, atomic_json, block_schedule, run_task


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reference', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--wait-for-replay', type=Path, required=True)
    parser.add_argument('--start-block', type=int, default=16)
    parser.add_argument('--blocks', type=int, default=32)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--budget-minutes', type=float, default=70)
    args = parser.parse_args()
    if args.start_block < 0 or args.blocks < 1 or args.workers < 1 or args.budget_minutes <= 0:
        parser.error('Invalid schedule or resource limit')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if (output / 'manifest.json').exists():
        parser.error('Output exists; refusing to replace an earlier run')
    config = json.loads((args.reference / 'manifest.json').read_text(encoding='utf-8'))
    atomic_json(output / 'manifest.json', config)
    launch = dict(
        pid=os.getpid(),
        started_at=datetime.now(timezone.utc).isoformat(),
        reference=str(args.reference.resolve()),
        suite='classic',
        workers=args.workers,
        blocks=list(range(args.start_block, args.start_block + args.blocks)),
        budget_minutes=args.budget_minutes,
        wait_for_replay=str(args.wait_for_replay.resolve()),
    )
    atomic_json(output / 'launch.json', launch)
    while not args.wait_for_replay.exists():
        time.sleep(15)
    if not json.loads(args.wait_for_replay.read_text(encoding='utf-8'))['passed']:
        raise ValueError('Replay verification failed; supplemental sampling is not started')
    tasks = [
        task
        for block in launch['blocks']
        for task in block_schedule(config, block)
        if task['suite'] == 'classic'
    ]
    started = time.monotonic()
    hard_stop = datetime.fromisoformat('2026-11-29T08:10:00+08:00').timestamp() - time.time()
    deadline = started + max(0, min(args.budget_minutes * 60 * 0.95, hard_stop))
    launch['compute_started_at'] = datetime.now(timezone.utc).isoformat()
    launch['planned_groups'] = len(tasks)
    atomic_json(output / 'launch.json', launch)
    context = multiprocessing.get_context('spawn')
    os.environ['PYTHONHASHSEED'] = '0'
    finished_rows = []
    iterator = iter(tasks)
    exhausted = False
    with ProcessPoolExecutor(
        max_workers=args.workers,
        mp_context=context,
        initializer=_worker_init,
        initargs=(str((args.reference / 'backend-snapshot').resolve()), config['source_hashes']),
    ) as pool:
        pending = {}
        while pending or not exhausted:
            while not exhausted and len(pending) < args.workers and time.monotonic() < deadline:
                task = next(iterator, None)
                if task is None:
                    exhausted = True
                    break
                pending[pool.submit(run_task, task)] = task
            if not pending:
                break
            completed, _ = wait(pending, timeout=1, return_when=FIRST_COMPLETED)
            for future in completed:
                task = pending.pop(future)
                try:
                    result = future.result()
                except Exception as error:
                    result = dict(task=task, error=f'{type(error).__name__}: {error}')
                atomic_json(output / 'results' / (task['id'] + '.json'), result)
                finished_rows.append(result)
            if time.monotonic() >= deadline:
                exhausted = True
    successful = {row['task']['id'] for row in finished_rows if not row.get('error')}
    complete = []
    for block in launch['blocks']:
        expected = {t['id'] for t in block_schedule(config, block) if t['suite'] == 'classic'}
        if expected <= successful:
            complete.append(block)
    report = dict(
        kind='uniform-classic-supplement',
        reference=str(args.reference.resolve()),
        requested_blocks=launch['blocks'],
        complete_blocks=complete,
        groups=len(finished_rows),
        bouts=sum(len(r.get('bouts', [])) for r in finished_rows),
        failed_groups=sum(bool(r.get('error')) for r in finished_rows),
        elapsed_seconds=time.monotonic() - started,
        planned_groups=len(tasks),
        finished_at=datetime.now(timezone.utc).isoformat(),
        note='Same original manifest and evaluator; only measurement allocation changes, never AI or gameplay parameters.',
    )
    atomic_json(output / 'report.json', report)
    print(json.dumps(report, ensure_ascii=False))
    return 0 if not report['failed_groups'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
