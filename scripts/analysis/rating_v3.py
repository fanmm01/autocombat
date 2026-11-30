"""Budget-bounded, cached, three-panel strength evaluation and economic utility."""

import argparse
import copy
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import random
import shutil
import statistics
import sys
import time

from rating_accumulator import Accumulator, cell_key
from rating_design import (
    algorithm_hash,
    allocate_counts,
    auxiliary_tasks,
    cells,
    choose_repeats,
    fingerprint,
    freeze_anchor,
    make_ring,
    seed_for,
)
from rating_inference import alpha_ledger, checkpoint_counts
from rating_report import build_report, write_report, precision_reached
from rating_result_store import ResultStore, read_journal
from rating_scheduler import BudgetExecutor
from rating_v2 import ROOT, BACKEND, atomic_json, manifest
from infrastructure.project_paths import model_path


def analysis_hash():
    return fingerprint(
        {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in Path(__file__).parent.glob('rating_*.py')
        }
    )


def source_map():
    return {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in Path(__file__).parent.glob('rating_*.py')
    }


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--output', type=Path, default=ROOT / 'archive/artifacts/rating-v3')
    p.add_argument(
        '--cache', type=Path, default=ROOT / 'archive/artifacts/rating-v3-cache/results.sqlite'
    )
    p.add_argument('--profile', choices=['quick', 'standard', 'full', 'custom'], default='quick')
    p.add_argument('--budget-minutes', type=float)
    p.add_argument('--workers', type=int, default=8)
    p.add_argument('--seed', type=int, default=20261129)
    p.add_argument('--suites', default='classic,standard,half_hs')
    p.add_argument('--ruleset', choices=['standard', 'half_hs'])
    p.add_argument('--stars', default='1,2,3')
    p.add_argument('--team-sizes', default='2,3,5')
    p.add_argument(
        '--roster', help='Explicit smaller reference pool for smoke runs; never a focus shortcut'
    )
    p.add_argument('--resume', action='store_true')
    p.add_argument('--anchor-bank', type=Path)
    p.add_argument(
        '--source-run',
        type=Path,
        help='Explicitly evaluate an existing immutable v3 backend snapshot instead of the live worktree',
    )
    p.add_argument(
        '--design-in', type=Path, help='Reuse frozen counts/seeds for a paired version comparison'
    )
    p.add_argument('--rng-protocol', choices=['auto', 'legacy', 'event-v1'], default='auto')
    p.add_argument('--power-weight', type=float, default=0.7)
    p.add_argument('--cost-penalty', type=float, default=10)
    p.add_argument('--reference-cost', type=float, default=3)
    p.add_argument('--epsilon', type=float, default=3)
    p.add_argument('--confidence', type=float, default=0.95)
    p.add_argument('--cache-gib', type=float, default=20)
    p.add_argument('--memory-gib', type=float, default=2)
    p.add_argument('--max-rings', type=int, default=100000)
    p.add_argument('--reanalyze-v2', type=Path)
    p.add_argument(
        '--model-diagnostic',
        action='store_true',
        help='Fit/cache an optional model within the original resource deadline',
    )
    return p


def prepare(args, suites=None):
    suites = suites or args.suites.split(',')
    if args.ruleset:
        suites = [s for s in suites if s == 'classic' or s == args.ruleset]
    if (
        not suites
        or len(set(suites)) != len(suites)
        or not set(suites) <= {'classic', 'standard', 'half_hs'}
    ):
        raise ValueError('Invalid suites')
    if args.source_run:
        config = json.loads((args.source_run / 'manifest.json').read_text(encoding='utf-8'))
        if not set(suites) <= set(config['specs']):
            raise ValueError('Source run does not contain requested suites')
        config['specs'] = {s: config['specs'][s] for s in suites}
        config['suites'] = suites
        config['seed'] = args.seed
        bank = json.loads((args.source_run / 'anchors.json').read_text(encoding='utf-8'))
    else:
        config = manifest(suites, args.seed, 2)
        from catalog import characters_data as cd
        from autochess.autochess_catalog import UNIT_CATALOG

        config['roles'] = {s: unit['role'] for s, unit in UNIT_CATALOG.items()}
        bank = freeze_anchor(
            cd.ALL_CHARACTERS,
            UNIT_CATALOG,
            config['weights_hash'],
            {k: v for k, v in config['settings'].items() if k.startswith('AI_')},
        )

    stars = [int(v) for v in args.stars.split(',')]
    sizes = [int(v) for v in args.team_sizes.split(',')]
    if (
        not set(stars) <= {1, 2, 3}
        or not stars
        or len(set(stars)) != len(stars)
        or not set(sizes) <= {2, 3, 5}
        or not sizes
    ):
        raise ValueError('Invalid stars or team sizes')
    for suite, spec in config['specs'].items():
        spec['stars'] = [1] if suite == 'classic' else stars
        spec['strata'] = [v for v in spec['strata'] if v[1] in sizes]
        if args.roster:
            requested = args.roster.split(',')
            if len(set(requested)) != len(requested) or not set(requested) <= set(spec['serials']):
                raise ValueError('Unknown or duplicate reference roster')
            spec['serials'] = [s for s in spec['serials'] if s in requested]
        if not spec['strata'] or len(spec['serials']) < 2 * max(v[1] for v in spec['strata']) + 1:
            raise ValueError('Insufficient roster or strata')
    if args.anchor_bank:
        bank = json.loads(args.anchor_bank.read_text(encoding='utf-8'))
    if args.anchor_bank or args.source_run:
        body = {k: v for k, v in bank.items() if k != 'hash'}
        if fingerprint(body) != bank['hash'] or bank['weights_hash'] != config['weights_hash']:
            raise ValueError('Anchor bank changed or AI weight baseline differs')
        if bank['settings'] != {k: v for k, v in config['settings'].items() if k.startswith('AI_')}:
            raise ValueError('Anchor AI settings differ')
    config.update(
        method='paired-replacement-v3',
        schema=3,
        score_version='paired-replacement-v2',
        analysis_hash=analysis_hash(),
        analysis_sources=source_map(),
        anchor_hash=bank['hash'],
        economy=dict(
            weight=args.power_weight, penalty=args.cost_penalty, reference=args.reference_cost
        ),
        epsilon=args.epsilon,
        confidence=args.confidence,
    )
    # Validate economics even when the selected suite contains no costed units.
    from rating_economy import recommendation

    recommendation(
        50,
        [0, 100],
        weight=args.power_weight,
        penalty=args.cost_penalty,
        reference=args.reference_cost,
    )
    return config, bank


def combat_hash(config, protocol):
    return fingerprint(
        dict(
            source=config['source_hashes'],
            weights=config['weights_hash'],
            settings=config['settings'],
            protocol=protocol,
            adapter={
                name: hashlib.sha256((Path(__file__).parent / name).read_bytes()).hexdigest()
                for name in ('rating_worker.py', 'rating_rng_protocol.py')
            },
        )
    )


def claims(config):
    # Reserve all three views for two versions and a paired change. Auxiliary
    # single/upgrade outputs are explicitly descriptive and make no extra claim.
    return [
        f'{panel}:{suite}:{star}:{serial}:{version}'
        for panel in ('uniform', 'archetype', 'anchor')
        for suite, spec in config['specs'].items()
        for star in spec['stars']
        for serial in spec['serials']
        for version in ('baseline', 'candidate', 'change')
    ]


def validate_design(config, design):
    if design.get('algorithm_hash') != algorithm_hash():
        raise ValueError(
            'Frozen context generator differs; retain its evaluator or create a new design'
        )
    for key in ('seed', 'specs', 'roles', 'anchor_hash'):
        if design.get(key) != config.get(key):
            raise ValueError('Frozen design mismatch: ' + key)
    if design.get('economics') != config['economy'] or design.get('epsilon') != config['epsilon']:
        raise ValueError('Frozen utility configuration differs')
    expected = alpha_ledger(claims(config), confidence=config.get('confidence', 0.95))
    if design.get('alpha_ledger') != expected:
        raise ValueError('Inference ledger does not cover exactly the declared claims/checkpoints')
    identifiers = set(cells(config))
    counts = design.get('allocation', {}).get('counts', {})
    if set(counts) != identifiers or any(type(v) is not int or v < 1 for v in counts.values()):
        raise ValueError('Invalid frozen allocation')
    if design.get('checkpoints') != checkpoint_counts({k: max(2, v) for k, v in counts.items()}):
        raise ValueError('Invalid nested checkpoints')
    if design.get('rng_protocol') not in ('legacy', 'event-v1') or any(
        v not in (1, 2, 4) for v in design.get('repeats', {}).values()
    ):
        raise ValueError('Invalid frozen random/repeat protocol')


def ring_iterator(
    config,
    all_cells,
    phase,
    repeats,
    protocol,
    max_rings,
    executor=None,
    targets=None,
    accumulator=None,
):
    selected = list(all_cells)
    random.Random(seed_for(config['seed'], phase, 'dispatch')).shuffle(selected)
    next_replica = dict.fromkeys(selected, 0)
    if accumulator:
        # Resume partial rings as well as completed ones; seen task IDs are
        # skipped by the caller. Do not increment n for cache replays.
        for key, cell in all_cells.items():
            finished = accumulator.vectors.get((phase, *cell_key(cell)), {})
            while next_replica[key] in finished:
                next_replica[key] += 1
    while True:
        eligible = [
            k
            for k in selected
            if next_replica[k] < min(max_rings, targets[k] if targets else max_rings)
        ]
        if not eligible:
            return

        def priority(k):
            panel = all_cells[k]['panel']
            share = {'uniform': 0.8, 'archetype': 0.1, 'anchor': 0.1}[panel]
            spent = executor.spent_panel.get(panel, 0) if executor else 0
            return (
                spent / share,
                next_replica[k] / max(1, targets[k]) if targets else next_replica[k],
                selected.index(k),
            )

        key = min(eligible, key=priority)
        cell = all_cells[key]
        replica = next_replica[key]
        next_replica[key] += 1
        yield from make_ring(config, cell, replica, phase, repeats.get(key, 2), protocol)
        yield from auxiliary_tasks(config, cell, replica, phase, repeats.get(key, 2), protocol)


def export_vectors(acc):
    return [
        dict(cell=list(key), rings={str(i): v for i, v in rings.items()})
        for key, rings in acc.vectors.items()
    ]


def historical(args):
    """Post-hoc views only: never relabel viewed v2 data as new confirmation."""
    from rating_v2 import load_results

    original = json.loads((args.reanalyze_v2 / 'manifest.json').read_text(encoding='utf-8'))
    config = copy.deepcopy(original)
    config.update(
        method='paired-replacement-v3',
        anchor_hash='historical-no-anchor',
        roles={},
        economy=dict(
            weight=args.power_weight, penalty=args.cost_penalty, reference=args.reference_cost
        ),
        epsilon=args.epsilon,
        confidence=args.confidence,
    )
    acc = Accumulator()
    schedule_indices = {}
    for result in load_results(args.reanalyze_v2):
        result = copy.deepcopy(result)
        task = result['task']
        spec = config['specs'][task['suite']]
        task.update(
            panel='uniform' if task['kind'] == 'comparison' else 'auxiliary',
            phase='historical',
            replica=task['block'],
            roster=spec['serials'],
        )
        if task['kind'] == 'comparison':
            from rating_v2 import block_schedule

            if task['block'] not in schedule_indices:
                buckets = {}
                for t in block_schedule(original, task['block']):
                    if t['kind'] == 'comparison':
                        key = (t['suite'], t['star'], t['arena'], t['size'])
                        bucket = buckets.setdefault(key, {})
                        bucket[t['id']] = len(bucket)
                schedule_indices[task['block']] = buckets
            key = (task['suite'], task['star'], task['arena'], task['size'])
            task['edge'] = schedule_indices[task['block']][key][task['id']]
            task['expected_edges'] = len(spec['serials'])
        acc.add(result)
    design = dict(
        alpha_ledger=alpha_ledger(claims(config), confidence=args.confidence), checkpoints=[]
    )
    report = build_report(config, design, acc, historical=True)
    args.output.mkdir(parents=True, exist_ok=False)
    report['historical_source'] = str(args.reanalyze_v2.resolve())
    write_report(args.output, report)
    atomic_json(args.output / 'rings.json', export_vectors(acc))
    print(json.dumps(report['totals']))
    return 0


def main(argv=None, suites=None):
    invocation_started = time.time()
    args = parser().parse_args(argv)
    minutes = (
        args.budget_minutes
        if args.budget_minutes is not None
        else {'quick': 20, 'standard': 60, 'full': 300, 'custom': 300}[args.profile]
    )
    values = (minutes, args.cache_gib, args.memory_gib, args.epsilon, args.confidence)
    if (
        any(not math.isfinite(v) for v in values)
        or not 0 < minutes <= 300
        or not 1 <= args.workers <= 8
        or args.cache_gib <= 0
        or args.memory_gib <= 0
        or args.epsilon < 0
        or not 0.5 < args.confidence < 1
        or args.max_rings < 1
    ):
        raise ValueError('Invalid bounded evaluation budget')
    if args.reanalyze_v2:
        return historical(args)
    config, bank = prepare(args, suites)
    folder = args.output.resolve()
    folder.mkdir(parents=True, exist_ok=True)
    manifest_path = folder / 'manifest.json'
    if manifest_path.exists():
        if not args.resume or json.loads(manifest_path.read_text(encoding='utf-8')) != config:
            raise ValueError(
                'Use a new output directory or resume the identical frozen configuration'
            )
    elif args.resume:
        raise ValueError('Missing run manifest')
    else:
        atomic_json(manifest_path, config)
        atomic_json(folder / 'anchors.json', bank)
        atomic_json(
            folder / 'launch.json',
            dict(
                started_epoch=invocation_started,
                budget_seconds=minutes * 60,
                workers=args.workers,
                phases=[10, 20, 45, 200, 25],
            ),
        )
    launch = json.loads((folder / 'launch.json').read_text(encoding='utf-8'))
    if launch['budget_seconds'] != minutes * 60 or launch['workers'] != args.workers:
        raise ValueError('Resume cannot reset time or expand resource limits')
    snapshot = folder / 'backend-snapshot'
    snapshot.mkdir(exist_ok=True)
    source_root = args.source_run / 'backend-snapshot' if args.source_run else BACKEND
    for name, sha in config['source_hashes'].items():
        source = source_root / name
        target = snapshot / name
        if hashlib.sha256(source.read_bytes()).hexdigest() != sha:
            raise ValueError('Source changed while freezing worker snapshot')
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() != sha:
            raise ValueError('Frozen snapshot was modified')
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
    if model_path(source_root).exists():
        if (
            hashlib.sha256(model_path(source_root).read_bytes()).hexdigest()
            != config['weights_hash']
        ):
            raise ValueError('Frozen weight baseline changed')
        if model_path(source_root).resolve() != model_path(snapshot).resolve():
            model_path(snapshot).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(model_path(source_root), model_path(snapshot))
    evaluator = folder / 'evaluator-snapshot'
    evaluator.mkdir(exist_ok=True)
    for name, sha in config['analysis_sources'].items():
        source = Path(__file__).parent / name
        if hashlib.sha256(source.read_bytes()).hexdigest() != sha:
            raise ValueError('Evaluator source changed while freezing')
        target = evaluator / name
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() != sha:
            raise ValueError('Evaluator snapshot changed')
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
    total = minutes * 60
    start = launch['started_epoch']
    stop = start + total * 285 / 300
    all_cells = cells(config)
    acc = Accumulator()
    records = []
    journal_path = folder / 'results.jsonl'
    if journal_path.exists():
        for result in read_journal(journal_path, recover_tail=args.resume):
            acc.add(result)
            records.append(result)
    cache = ResultStore(args.cache, int(args.cache_gib * 1024**3))
    run_id = fingerprint([str(folder), config])
    cache.register(run_id, config)
    executor = BudgetExecutor(
        args.workers,
        snapshot,
        config['source_hashes'],
        bank,
        stop,
        args.workers * total,
        int(args.memory_gib * 1024**3),
    )
    executor.worker_cpu = sum(r.get('cpu_seconds', 0) for r in records if not r.get('cache_hit'))
    executor.previous_cpu = executor.worker_cpu
    executor.on_wait = cache.flush
    combat_signatures = {p: combat_hash(config, p) for p in ('legacy', 'event-v1')}
    journal = journal_path.open('a', encoding='utf-8')
    resource_reason = None
    design = None
    checked_counts = set()

    def consume(result):
        nonlocal resource_reason
        if result['task']['id'] in acc.seen:
            return
        cache.put(result, combat_signatures[result['task'].get('rng_protocol', 'legacy')], run_id)
        acc.add(result)
        if design and result['task']['phase'] == 'validate':
            signature = tuple(
                (key, len(value)) for key, value in acc.vectors.items() if key[0] == 'validate'
            )
            if signature not in checked_counts:
                checked_counts.add(signature)
                executor.precision_stop = precision_reached(config, design, acc, config['epsilon'])
        records.append(result)
        journal.write(json.dumps(result, ensure_ascii=False, allow_nan=False) + '\n')
        journal.flush()
        if cache.over_quota():
            resource_reason = 'cache_quota'

    def cached(task):
        if task['id'] in acc.seen:
            return dict(task=task, _already_recorded=True)
        if resource_reason:
            executor.deadline = min(executor.deadline, time.time())
        return cache.get(task, combat_signatures[task.get('rng_protocol', 'legacy')], run_id)

    design_path = folder / 'design.json'
    try:
        if not design_path.exists() and not args.design_in:
            # Representative pilot cells rather than two expensive global blocks.
            pilot_cells = {}
            for key, cell in all_cells.items():
                family = (cell['panel'], cell['suite'], cell['star'])
                if cell['panel'] == 'uniform' or (
                    cell['suite'] == next(iter(config['specs'])) and cell['star'] == 1
                ):
                    if not any(
                        (c['panel'], c['suite'], c['star']) == family for c in pilot_cells.values()
                    ):
                        pilot_cells[key] = cell
            executor.run(
                ring_iterator(config, pilot_cells, 'pilot', {}, 'legacy', 2, executor),
                start + total * 30 / 300,
                consume,
                cached,
            )
            calibration = []
            if args.rng_protocol == 'auto' and not executor.stop_reason:
                for key, cell in pilot_cells.items():
                    if cell['panel'] != 'uniform':
                        continue
                    for t in make_ring(config, cell, 0, 'calibrate', 2)[:2]:
                        calibration.append(t)
                        event = copy.deepcopy(t)
                        event['rng_protocol'] = 'event-v1'
                        event['id'] = fingerprint({k: v for k, v in event.items() if k != 'id'})
                        calibration.append(event)
                executor.run(calibration, start + total * 35 / 300, consume, cached)
            pilot = acc.pilot_stats(
                [r for r in records if r['task']['phase'] == 'pilot'], all_cells
            )
            repeats = {
                k: choose_repeats(v['seed_variance'], v['variance']) for k, v in pilot.items()
            }
            legacy = [
                r
                for r in records
                if r['task']['phase'] == 'calibrate'
                and r['task']['rng_protocol'] == 'legacy'
                and not r.get('error')
            ]
            event = [
                r
                for r in records
                if r['task']['phase'] == 'calibrate'
                and r['task']['rng_protocol'] == 'event-v1'
                and not r.get('error')
            ]

            def noise(rows):
                values = []
                for row in rows:
                    seed_delta = []
                    for seed in row['task']['seeds']:
                        bs = [b for b in row['bouts'] if b['seed'] == seed]
                        seed_delta.append(
                            statistics.fmean(b['points'] for b in bs if b['candidate'] == 0)
                            - statistics.fmean(b['points'] for b in bs if b['candidate'] == 1)
                        )
                    values.append(statistics.variance(seed_delta))
                return statistics.fmean(values) if values else None

            legacy_noise, event_noise = noise(legacy), noise(event)
            gate = bool(
                len(legacy) >= 6
                and len(legacy) == len(event)
                and legacy_noise
                and event_noise <= 0.95 * legacy_noise
                and sum(r['cpu_seconds'] for r in event)
                <= 1.02 * sum(r['cpu_seconds'] for r in legacy)
            )
            protocol = (
                ('event-v1' if gate else 'legacy')
                if args.rng_protocol == 'auto'
                else args.rng_protocol
            )
            atomic_json(
                folder / 'rng-calibration.json',
                dict(
                    legacy_groups=len(legacy),
                    event_groups=len(event),
                    legacy_variance=legacy_noise,
                    event_variance=event_noise,
                    passed=gate,
                    selected=protocol,
                    scope='Small pilot efficiency gate; distribution contracts are tested separately',
                ),
            )
            executor.run(
                ring_iterator(
                    config,
                    all_cells,
                    'explore',
                    repeats,
                    protocol,
                    min(2, args.max_rings),
                    executor,
                    accumulator=acc,
                ),
                start + total * 75 / 300,
                consume,
                cached,
            )
            allocation = allocate_counts(
                all_cells, pilot, total * 200 / 300, args.workers, repeats=repeats
            )
            allocation['counts'] = {
                k: min(v, args.max_rings) for k, v in allocation['counts'].items()
            }
            # max-rings=1 remains a smoke run and cannot make formal claims.
            checkpoints = checkpoint_counts({k: max(2, v) for k, v in allocation['counts'].items()})
            design = dict(
                schema=3,
                algorithm_hash=algorithm_hash(),
                seed=config['seed'],
                specs=config['specs'],
                roles=config['roles'],
                anchor_hash=config['anchor_hash'],
                rng_protocol=protocol,
                repeats=repeats,
                allocation=allocation,
                checkpoints=checkpoints,
                alpha_ledger=alpha_ledger(claims(config), confidence=args.confidence),
                scoring_weights='equal strata within panel/ruleset/star',
                frozen_before_validation=time.time(),
                pilot=pilot,
                economics=config['economy'],
                epsilon=config['epsilon'],
            )
            atomic_json(design_path, design)
        elif args.design_in and not design_path.exists():
            design = json.loads(args.design_in.read_text(encoding='utf-8'))
            for key in ('seed', 'specs', 'roles', 'anchor_hash'):
                if design[key] != config[key]:
                    raise ValueError('Paired design mismatch: ' + key)
            if design['economics'] != config['economy'] or design['epsilon'] != config['epsilon']:
                raise ValueError('Paired utility configuration differs')
            atomic_json(design_path, design)
        else:
            design = json.loads(design_path.read_text(encoding='utf-8'))
        validate_design(config, design)
        cache.register(run_id + ':validation', design)
        if not executor.stop_reason:
            executor.run(
                ring_iterator(
                    config,
                    all_cells,
                    'validate',
                    design['repeats'],
                    design['rng_protocol'],
                    args.max_rings,
                    executor,
                    design['allocation']['counts'],
                    acc,
                ),
                start + total * 275 / 300,
                consume,
                cached,
            )
    except BaseException:
        executor.stop_reason = 'exception'
        executor.kill_owned()
        raise
    finally:
        executor.close()
        journal.close()
        cache.close()
    model = None
    if args.model_diagnostic and cache.size() < int(args.cache_gib * 1024**3):
        from rating_diagnostics import bounded_model

        model = bounded_model(
            args.cache,
            folder,
            config,
            bank,
            records,
            min(start + total - 2, time.time() + 30),
            max(0, args.workers * total - executor.worker_cpu),
        )
        executor.worker_cpu += model.get('cpu_seconds', 0)
    report = build_report(
        config, design, acc, diagnostics_seconds=min(30, max(0, start + total - time.time() - 2))
    )
    report['resources'] = dict(
        elapsed_seconds=time.time() - start,
        budget_seconds=total,
        workers=args.workers,
        worker_cpu_seconds=executor.worker_cpu,
        peak_rss_bytes=executor.peak_memory,
        stop_reason=resource_reason
        or executor.stop_reason
        or ('precision' if executor.precision_stop else 'schedule_or_phase_limit'),
        interrupted_task_ids=executor.interrupted,
        cache_hits=cache.hits,
        cache_misses=cache.misses,
        cache_bytes=cache.size(),
        formal_coverage_rows=sum(r['formal'] for r in report['rows']),
    )
    report['model_diagnostic'] = model or dict(status='not_requested; no default fitting cost')
    atomic_json(folder / 'rings.json', export_vectors(acc))
    atomic_json(folder / 'alpha-ledger.json', design['alpha_ledger'])
    # Raw journal stays directly recoverable; compressed export is for sharing.
    compressed = False
    if time.time() < start + total:
        temporary = folder / 'results.jsonl.gz.tmp'
        with (
            journal_path.open('rb') as source,
            gzip.open(temporary, 'wb', compresslevel=1) as target,
        ):
            while time.time() < start + total:
                chunk = source.read(256 * 1024)
                if not chunk:
                    compressed = True
                    break
                target.write(chunk)
        if compressed:
            os.replace(temporary, folder / 'results.jsonl.gz')
    report['resources'].update(
        elapsed_seconds=time.time() - start,
        measured_total_cpu_seconds=executor.measured_cpu,
        compressed_export='complete' if compressed else 'omitted_or_interrupted_by_budget',
        cpu_measurement_scope='Task CPU plus live-pool sample when psutil is available; optional model startup is not sampled',
    )
    write_report(folder, report)
    atomic_json(folder / 'resources.json', report['resources'])
    atomic_json(
        folder / 'evidence.json',
        dict(
            sha256={
                name: hashlib.sha256((folder / name).read_bytes()).hexdigest()
                for name in (
                    'manifest.json',
                    'design.json',
                    'rings.json',
                    'report.json',
                    'results.jsonl',
                )
            }
        ),
    )
    print(json.dumps(dict(report['totals'], resources=report['resources']), ensure_ascii=False))
    return 0 if not acc.failures else 1


if __name__ == '__main__':
    raise SystemExit(main())
