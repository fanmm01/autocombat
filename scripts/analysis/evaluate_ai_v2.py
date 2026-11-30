"""Paired AI benchmarks, complete multiplayer schedules and honest difficulty calibration."""

import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import json
import math
import os
from pathlib import Path
import statistics
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
sys.path.insert(0, str(ROOT / 'scripts'))
from ai.ai_policy import AI_VERSION, engine_fingerprint, calibration_policy_fingerprint


def bounded_interval(values, alpha=0.05, bounds=(0.0, 1.0)):
    """Fixed-sample empirical Bernstein interval over independent paired blocks."""
    lo, hi = bounds
    n = len(values)
    mean = statistics.mean(values) if values else None
    if n < 2:
        return dict(mean=mean, low=lo, high=hi, independent_blocks=n)
    width = hi - lo
    # Maurer/Pontil (2009), Thm. 11 is one-sided. Allocate alpha/2
    # to each tail for the reported two-sided interval (arxiv.org/abs/0907.3740).
    log_term = math.log(4 / alpha)
    radius = math.sqrt(2 * statistics.variance(values) * log_term / n) + 7 * width * log_term / (
        3 * (n - 1)
    )
    return dict(
        mean=mean, low=max(lo, mean - radius), high=min(hi, mean + radius), independent_blocks=n
    )


def fit_plackett_luce(rankings, iterations=200):
    """MM fit of full-ranking likelihood; one ranking is one observation."""
    names = sorted({p for ranking in rankings for p in ranking})
    abilities = {p: 1.0 for p in names}
    wins = {p: sum(p in ranking[:-1] for ranking in rankings) for p in names}
    for _ in range(iterations):
        denominator = dict.fromkeys(names, 0.0)
        for ranking in rankings:
            remaining = sum(abilities[p] for p in ranking)
            for idx, player in enumerate(ranking[:-1]):
                for p in ranking[idx:]:
                    denominator[p] += 1.0 / max(1e-12, remaining)
                remaining -= abilities[player]
        updated = {p: (wins[p] + 0.5) / (denominator[p] + 0.5) for p in names}
        scale = math.exp(
            sum(math.log(max(1e-12, v)) for v in updated.values()) / max(1, len(names))
        )
        abilities = {p: v / scale for p, v in updated.items()}
    # Arbitrary 1500 reference, entirely separate from player LP.
    return {p: 1500 + 400 * math.log10(max(1e-12, value)) for p, value in abilities.items()}


def run_combat_block(task):
    from ai.v2.ai_combat import choose_combat_action
    from ai.v2.ai_environment import CombatEnvironment
    from ai.ai_policy import BattleAction

    (
        domain,
        ruleset,
        seed,
        candidate,
        baseline,
        model_path,
        baseline_model_path,
        size,
        preset,
        stars,
        search_ms,
        search_nodes,
    ) = task
    from ai.v2.ai_model import load_model

    if candidate == 'network-v2':
        load_model(model_path, domain, ruleset if domain == 'autochess' else None)
    if baseline == 'network-v2':
        load_model(baseline_model_path, domain, ruleset if domain == 'autochess' else None)
    results = []
    for side in ('Y', 'X'):
        env = CombatEnvironment(
            domain,
            ruleset,
            baseline,
            size,
            preset,
            stars,
            side,
            baseline_model_path,
            candidate_policy=candidate,
        )
        observation = env.reset(seed)
        env.engine._combat_team_policies[side] = candidate
        latencies, counts = [], []
        while observation:
            if candidate == 'legacy' and domain == 'classic':
                env.engine._ai_config = {'combat_policy': 'legacy'}
                cmd = env.controllers[env.engine._resolve_uid(env.uid)].decide_action(
                    env.engine, env.uid
                )
                pending = (getattr(env.engine, '_autochess_pending_target', None) or {}).get(
                    'target'
                )
                action = BattleAction.from_command(env.engine, env.uid, cmd, pending)
                ms = 0.0
            else:
                decision = choose_combat_action(
                    env.engine,
                    env.uid,
                    dict(
                        combat_policy=candidate,
                        model_path=model_path,
                        search_ms=search_ms,
                        search_nodes=search_nodes,
                    ),
                )
                action, ms = decision.action, decision.elapsed_ms
            index = next((i for i, row in enumerate(env.rows) if row[1] == action), None)
            if index is None:
                # All policies must use the same public candidate interface.
                from ai.ai_policy import step

                outcome = step(env.engine, env.uid, action)
                env.steps += 1
                if outcome is not None and not getattr(outcome, 'committed', True):
                    env.failures += 1
                    env.engine._end_turn(env.uid)
                env._advance()
                observation = env.observe()
                winner = (getattr(env.engine, '_battle_result', None) or {}).get('winner')
                info = dict(winner=winner, failures=env.failures, truncated=env.truncated)
            else:
                observation, _, _, info = env.transition(index)
            latencies.append(ms)
            counts.append(1)
        winner = (getattr(env.engine, '_battle_result', None) or {}).get('winner')
        results.append(
            dict(
                side=side,
                score=1.0 if winner == side else 0.0 if winner else 0.5,
                truncated=env.truncated,
                timeout=bool((getattr(env.engine, '_battle_result', None) or {}).get('timeout')),
                failures=env.failures,
                decisions=len(counts),
                latencies=latencies,
            )
        )
    return dict(
        seed=seed,
        domain=domain,
        ruleset=ruleset,
        size=size,
        preset=preset,
        stars=stars,
        serials=env.serials,
        score=None
        if any(r['truncated'] for r in results)
        else sum(r['score'] for r in results) / 2,
        matches=results,
    )


def run_commander_seat(task, seat):
    from autochess.autochess_ai import (
        RANKED_AI_ARCHETYPES,
        build_legacy_ranked_ai_profile,
        build_ranked_ai_profile,
    )
    from autochess.autochess_match import AutoChessMatch

    (
        seed,
        ruleset,
        strength,
        baseline,
        mode,
        candidate_policy,
        reference_policy,
        model_path,
        baseline_model_path,
        *options,
    ) = task
    commander_ms = options[0] if options else 0
    from ai.v2.ai_model import load_model

    if candidate_policy == 'network-v2':
        load_model(model_path, 'commander', ruleset)
    if reference_policy == 'network-v2':
        load_model(baseline_model_path, 'commander', ruleset)
    seats = 8 if mode == 'ranked' else 4
    match = AutoChessMatch(
        mode=mode,
        seed=seed,
        ruleset=ruleset,
        ai_config={'commander_ms': commander_ms, 'combat_policy': 'heuristic-v2'},
    )
    match._ai_full_table = True
    match._ai_capture_replay = False
    match._commander_configs = {}
    for i, (cid, cmd) in enumerate(match.commanders.items()):
        cmd['is_human'] = False
        policy = candidate_policy if i == seat else reference_policy
        archetype = RANKED_AI_ARCHETYPES[(seed + (i - seat) % seats) % len(RANKED_AI_ARCHETYPES)]
        build_profile = (
            build_legacy_ranked_ai_profile if policy == 'legacy' else build_ranked_ai_profile
        )
        cmd['ai_profile'] = build_profile('platinum', archetype)
        cmd['ai_profile']['strength'] = strength if i == seat else baseline
        cmd['ai_profile']['style'] = cmd['personality']
        match._commander_configs[cid] = dict(
            commander_policy=policy,
            commander_model_path=model_path if i == seat else baseline_model_path,
        )
    candidate_id = 'P' + str(seat + 1)
    candidate = match.commanders[candidate_id]
    actions = Counter()
    total_regret = 0.0
    prep_rounds = 0
    trace = []
    while match.phase != 'finished' and match.round_num <= 40:
        active = not candidate.get('eliminated')
        ok, reason = match.resolve_combat()
        if not ok:
            if getattr(match, '_ai_combat_truncated', False):
                break
            raise RuntimeError(f'运营评测未能结算第 {match.round_num} 回合: {reason}')
        if active:
            prep_rounds += 1
            diagnostics = getattr(match, '_ai_diagnostics', {}).get(candidate_id, {})
            decisions = diagnostics.get('actions', [])
            actions.update(row['action'][0] for row in decisions)
            total_regret += sum(row['regret'] for row in decisions)
            if diagnostics:
                trace.append(
                    dict(
                        round=match.round_num,
                        **diagnostics,
                        board=diagnostics.get('board_after_prep')
                        or [(u['serial'], u['star']) for u in match.board_units(candidate_id)],
                        gold=candidate['gold'],
                        level=candidate['level'],
                    )
                )
        if match.phase == 'round_result':
            match.next_round()
    place = candidate.get('placement')
    return dict(
        seat=seat,
        placement=place,
        rounds=match.round_num,
        survived_rounds=prep_rounds,
        decisions=dict(actions) if candidate_policy != 'legacy' else None,
        total_regret=total_regret if candidate_policy != 'legacy' else None,
        prep_trace=trace,
        score=(seats - place) / (seats - 1) if place else None,
        ranking=[
            f'candidate-{strength}'
            if c['id'] == candidate_id
            else 'reference-' + str((int(c['id'][1:]) - 1 - seat) % seats)
            for c in sorted(match.commanders.values(), key=lambda c: c.get('placement') or 99)
        ],
        truncated=match.phase != 'finished',
    )


def aggregate_commander_block(task, results):
    seed, ruleset, strength, baseline, mode, *_ = task
    seats = 8 if mode == 'ranked' else 4
    complete = [r for r in results if r['score'] is not None and not r['truncated']]
    return dict(
        seed=seed,
        ruleset=ruleset,
        strength=strength,
        baseline=baseline,
        matches=sorted(results, key=lambda row: row['seat']),
        score=statistics.mean(r['score'] for r in complete) if len(complete) == seats else None,
    )


def summarize(results, kind, min_blocks=20):
    complete = [r['score'] for r in results if r['score'] is not None]
    report = dict(
        kind=kind,
        score=bounded_interval(complete),
        incomplete_blocks=len(results) - len(complete),
        truncated_matches=sum(bool(m['truncated']) for r in results for m in r['matches']),
        timeout_matches=sum(bool(m.get('timeout')) for r in results for m in r['matches']),
    )
    if kind == 'combat':
        report['without_timeout'] = bounded_interval(
            [
                r['score']
                for r in results
                if r['score'] is not None and not any(m.get('timeout') for m in r['matches'])
            ]
        )
        latencies = sorted(t for r in results for m in r['matches'] for t in m['latencies'])
        report['decision_ms'] = dict(
            p50=statistics.median(latencies) if latencies else None,
            p95=latencies[min(len(latencies) - 1, int(len(latencies) * 0.95))]
            if latencies
            else None,
        )
        report['rejections'] = sum(m['failures'] for r in results for m in r['matches'])
        decisions = sum(m['decisions'] for r in results for m in r['matches'])
        report['legal_action_rate'] = 1 - report['rejections'] / max(1, decisions)
        report['promotion_passed'] = (
            len(complete) >= min_blocks
            and report['score']['mean'] >= 0.55
            and report['score']['low'] > 0.5
            and not report['truncated_matches']
            and report['legal_action_rate'] >= 0.995
        )
    else:
        matches = [m for r in results for m in r['matches'] if not m['truncated']]
        places = [m['placement'] for m in matches if m['placement'] is not None]
        survival = [m['survived_rounds'] for m in matches if 'survived_rounds' in m]
        actions = Counter()
        for match in matches:
            actions.update(match.get('decisions') or {})
        trace = [r for match in matches for r in match.get('prep_trace', ())]
        latencies = sorted(r['elapsed_ms'] for r in trace)
        attempts = [a for r in trace for a in r['actions']]
        successful = [a for a in attempts if a.get('success')]
        endings = Counter(r['termination'] for r in trace if 'termination' in r)
        regret = [m['total_regret'] for m in matches if m.get('total_regret') is not None]
        report.update(
            mean_placement=statistics.mean(places) if places else None,
            top_four_rate=statistics.mean(p <= 4 for p in places) if places else None,
            top_half_rate=statistics.mean(
                m['placement'] <= len(r['matches']) // 2
                for r in results
                for m in r['matches']
                if m['placement']
            )
            if places
            else None,
            first_rate=statistics.mean(p == 1 for p in places) if places else None,
            mean_survived_rounds=statistics.mean(survival) if survival else None,
            decisions=dict(actions) if actions else None,
            mean_decision_regret=sum(regret) / sum(actions.values())
            if regret and actions
            else None,
            prep_rounds_logged=len(trace),
            prep_ms=dict(
                p50=statistics.median(latencies),
                p95=latencies[math.ceil(len(latencies) * 0.95) - 1],
            )
            if latencies
            else None,
            terminations=dict(endings) if endings else None,
            budget_trigger_rate=endings['budget'] / len(trace) if endings else None,
            unfinished_plan_rate=sum(bool(r.get('unfinished_plan')) for r in trace) / len(trace)
            if endings
            else None,
            action_success_rate=len(successful) / len(attempts) if attempts and endings else None,
            reverse_sales=sum(bool(a.get('reverse_sale')) for a in successful) if endings else None,
            invalid_locks=sum(
                a['action'][0] == 'lock' and (a.get('lock_gain') is None or a['lock_gain'] <= 0)
                for a in successful
            )
            if endings
            else None,
            reached_two_star_rate=statistics.mean(
                any(star >= 2 for r in m['prep_trace'] for _, star in r['board'])
                for m in matches
                if m.get('prep_trace')
            )
            if trace
            else None,
            reached_three_star_rate=statistics.mean(
                any(star >= 3 for r in m['prep_trace'] for _, star in r['board'])
                for m in matches
                if m.get('prep_trace')
            )
            if trace
            else None,
        )
    return report


def save_json(path, data):
    # Publish only complete JSON so an interrupted write never counts as a result.
    with tempfile.NamedTemporaryFile(
        dir=path.parent, delete=False, mode='w', encoding='utf-8'
    ) as file:
        temporary = Path(file.name)
        json.dump(data, file, ensure_ascii=False, indent=2)
    temporary.replace(path)


def checked_result(future, pool):
    """Surface worker errors promptly instead of joining unrelated queued games."""
    try:
        return future.result()
    except BaseException:
        terminate = getattr(pool, 'terminate_workers', None)
        if terminate:
            terminate()
        else:
            for process in (getattr(pool, '_processes', None) or {}).values():
                if process.is_alive():
                    process.terminate()
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--kind', choices=['combat', 'commander'], required=True)
    parser.add_argument('--domain', choices=['classic', 'autochess'], default='autochess')
    parser.add_argument(
        '--candidate',
        choices=['legacy', 'heuristic-v2', 'search-v2', 'network-v2'],
        default='heuristic-v2',
    )
    parser.add_argument('--baseline', default='legacy')
    parser.add_argument('--model-path', default='')
    parser.add_argument('--baseline-model-path', default='')
    parser.add_argument('--strengths', default='0,25,50,75,100')
    parser.add_argument('--reference-strength', type=int, default=60)
    parser.add_argument(
        '--commander-candidate',
        choices=['planner-v2', 'network-v2', 'legacy'],
        default='planner-v2',
    )
    parser.add_argument(
        '--commander-reference',
        choices=['planner-v2', 'network-v2', 'legacy'],
        default='planner-v2',
    )
    parser.add_argument('--mode', choices=['ranked', 'lobby4'], default='ranked')
    parser.add_argument('--commander-ms', type=float, default=0)
    parser.add_argument('--ruleset', choices=['standard', 'half_hs', 'both'], default='both')
    parser.add_argument('--blocks', type=int, default=4)
    parser.add_argument(
        '--promotion-min-blocks',
        dest='promotion_min_blocks',
        type=int,
        default=20,
        help='Minimum independent blocks before promotion_passed can become true',
    )
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--search-ms', type=float, default=20)
    parser.add_argument(
        '--search-nodes',
        type=int,
        default=0,
        help='Fixed node budget for reproducible offline evaluation (0 uses milliseconds)',
    )
    parser.add_argument('--seed', type=int, default=910000)
    parser.add_argument('--output', required=True)
    parser.add_argument(
        '--resume-eval',
        action='store_true',
        help='Continue with the output directory’s frozen source and completed jobs',
    )
    args = parser.parse_args()
    if args.promotion_min_blocks < 1:
        parser.error('promotion-min-blocks 必须为正整数')
    if args.kind == 'commander' and (
        (args.commander_candidate == 'network-v2' and not args.model_path)
        or (args.commander_reference == 'network-v2' and not args.baseline_model_path)
    ):
        parser.error('运营网络评测必须提供对应模型路径')
    if args.kind == 'combat' and (
        (args.candidate == 'network-v2' and not args.model_path)
        or (args.baseline == 'network-v2' and not args.baseline_model_path)
    ):
        parser.error('评测网络策略必须提供对应模型路径，不能把回退策略标记为模型成绩')
    if (
        args.blocks < 1
        or args.workers < 1
        or not 0 <= args.search_ms <= 1000
        or not 0 <= args.search_nodes <= 512
        or not 0 <= args.commander_ms <= 5000
    ):
        parser.error('blocks/workers 必须为正数；搜索预算为 0–1000ms 或 0–512 节点')
    if args.kind == 'combat' and args.baseline not in (
        'legacy',
        'heuristic-v2',
        'search-v2',
        'network-v2',
    ):
        parser.error('未知战斗基线策略')
    if args.kind == 'commander':
        try:
            strengths = [int(s) for s in args.strengths.split(',')]
        except ValueError:
            parser.error('strengths 必须是逗号分隔的整数')
        if (
            not strengths
            or len(set(strengths)) != len(strengths)
            or any(not 0 <= s <= 100 for s in strengths)
            or not 0 <= args.reference_strength <= 100
        ):
            parser.error('强度必须在 0–100 之间，且不得重复')
    from ai.ai_snapshot import run_in_snapshot

    # Model paths are server-side CLI inputs and must survive changing cwd.
    if args.model_path:
        model_path = str(Path(args.model_path).resolve())
        if '--model-path' in sys.argv:
            sys.argv[sys.argv.index('--model-path') + 1] = model_path
        args.model_path = model_path
    if args.baseline_model_path:
        path = str(Path(args.baseline_model_path).resolve())
        if '--baseline-model-path' in sys.argv:
            sys.argv[sys.argv.index('--baseline-model-path') + 1] = path
        args.baseline_model_path = path
    status = run_in_snapshot(__file__, sys.argv[1:], args.output, reuse=args.resume_eval)
    if status is not None:
        raise SystemExit(status)
    os.environ.setdefault('AUTOCOMBAT_NO_FILE_LOG', '1')
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    from train_ai_v2 import source_manifest
    from ai.legacy.ai_battle import AIController

    AIController.load_q_table()
    rulesets = ['standard', 'half_hs'] if args.ruleset == 'both' else [args.ruleset]
    if args.kind == 'combat' and args.domain == 'classic':
        rulesets = ['standard']
    tasks = []
    for ruleset in rulesets:
        for block in range(args.blocks):
            seed = args.seed + block
            if args.kind == 'combat':
                tasks.append(
                    (
                        args.domain,
                        ruleset,
                        seed,
                        args.candidate,
                        args.baseline,
                        args.model_path,
                        args.baseline_model_path,
                        ((1, 2, 3) if args.domain == 'classic' else (2, 3, 5))[block % 3],
                        'classic_open'
                        if args.domain == 'classic'
                        else ('autochess_standard', 'autochess_compact', 'autochess_citadel')[
                            (block // 3) % 3
                        ],
                        1 if args.domain == 'classic' else 1 + (block // 9) % 3,
                        args.search_ms,
                        args.search_nodes,
                    )
                )
            else:
                for strength in map(int, args.strengths.split(',')):
                    tasks.append(
                        (
                            seed,
                            ruleset,
                            strength,
                            args.reference_strength,
                            args.mode,
                            args.commander_candidate,
                            args.commander_reference,
                            args.model_path,
                            args.baseline_model_path,
                            args.commander_ms,
                        )
                    )
    manifest = dict(
        method='paired-ai-v2',
        version=AI_VERSION,
        split='test',
        args={key: value for key, value in vars(args).items() if key != 'resume_eval'},
        sources=source_manifest(),
        engine_fingerprint=engine_fingerprint(),
        evaluator_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        models={
            str(Path(path)): hashlib.sha256(Path(path).read_bytes()).hexdigest()
            for path in (args.model_path, args.baseline_model_path)
            if path
        },
    )
    manifest_path = output / 'manifest.json'
    if args.resume_eval and manifest_path.exists():
        frozen = json.loads(manifest_path.read_text(encoding='utf-8'))
        comparison = dict(manifest, args=dict(manifest['args'], workers=frozen['args']['workers']))
        if comparison != frozen:
            parser.error('续跑的评测参数、源码、规则设置或模型与原始清单不同')
        manifest = frozen
    else:
        save_json(manifest_path, manifest)
    started = time.perf_counter()
    results = {}

    def record(index, result):
        results[index] = result
        save_json(output / f'block-{index:05d}.json', result)
        print(f'{len(results)}/{len(tasks)} score={result["score"]}', flush=True)

    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        if args.resume_eval:
            for idx in range(len(tasks)):
                path = output / f'block-{idx:05d}.json'
                if path.exists():
                    results[idx] = json.loads(path.read_text(encoding='utf-8'))
            print(f'Loaded {len(results)}/{len(tasks)} completed blocks', flush=True)
        if args.kind == 'combat':
            futures = {
                pool.submit(run_combat_block, task): idx
                for idx, task in enumerate(tasks)
                if idx not in results
            }
            for future in as_completed(futures):
                record(futures[future], checked_result(future, pool))
        else:
            seats = 8 if args.mode == 'ranked' else 4
            matches = {idx: [] for idx in range(len(tasks)) if idx not in results}
            checkpoints = output / 'seats'
            checkpoints.mkdir(exist_ok=True)
            # Distribute seats to workers but retain each seed and strength as one block.
            futures = {}
            for seat in range(seats):
                for idx in matches:
                    path = checkpoints / f'{idx:05d}-{seat}.json'
                    if args.resume_eval and path.exists():
                        matches[idx].append(json.loads(path.read_text(encoding='utf-8')))
                    else:
                        futures[pool.submit(run_commander_seat, tasks[idx], seat)] = (idx, path)
            for idx in list(matches):
                if len(matches[idx]) == seats:
                    record(idx, aggregate_commander_block(tasks[idx], matches.pop(idx)))
            completed_seats = len(tasks) * seats - len(futures)
            for future in as_completed(futures):
                idx, path = futures[future]
                result = checked_result(future, pool)
                save_json(path, result)
                matches[idx].append(result)
                completed_seats += 1
                if completed_seats % seats == 0:
                    print(
                        f'{completed_seats}/{len(tasks) * seats} table games complete', flush=True
                    )
                if len(matches[idx]) == seats:
                    record(idx, aggregate_commander_block(tasks[idx], matches.pop(idx)))
    results = [results[idx] for idx in range(len(tasks))]
    if args.kind == 'combat':
        report = {
            ruleset: summarize(
                [r for r in results if r['ruleset'] == ruleset],
                'combat',
                min_blocks=args.promotion_min_blocks,
            )
            for ruleset in rulesets
        }
        for ruleset in rulesets:
            rows = [r for r in results if r['ruleset'] == ruleset]
            report[ruleset]['strata'] = {
                dimension: {
                    str(value): summarize(
                        [r for r in rows if r[dimension] == value],
                        'combat',
                        min_blocks=args.promotion_min_blocks,
                    )
                    for value in sorted({r[dimension] for r in rows})
                }
                for dimension in ('size', 'preset', 'stars')
            }
            covered = {(r['size'], r['preset'], r['stars']) for r in rows if r['score'] is not None}
            report[ruleset]['covered_strata'] = len(covered)
            expected = 3 if args.domain == 'classic' else 27
            report[ruleset]['promotion_passed'] &= len(covered) >= expected
    else:
        report = {}
        for ruleset in rulesets:
            groups = {
                strength: [
                    r for r in results if r['ruleset'] == ruleset and r['strength'] == strength
                ]
                for strength in sorted({r['strength'] for r in results})
            }
            curves = {strength: summarize(rows, 'commander') for strength, rows in groups.items()}
            comparisons = []
            for left, right in zip(sorted(groups), sorted(groups)[1:]):
                l = {r['seed']: r['score'] for r in groups[left] if r['score'] is not None}
                r = {r['seed']: r['score'] for r in groups[right] if r['score'] is not None}
                diffs = [r[s] - l[s] for s in sorted(l.keys() & r.keys())]
                interval = bounded_interval(
                    diffs, alpha=0.05 / max(1, len(groups) - 1), bounds=(-1, 1)
                )
                comparisons.append(dict(lower=left, upper=right, difference=interval))
            report[ruleset] = dict(
                curves=curves,
                adjacent=comparisons,
                calibration_status='validated'
                if comparisons
                and all(c['difference']['low'] > 0 for c in comparisons)
                and all(
                    not item['incomplete_blocks'] and not item['truncated_matches']
                    for item in curves.values()
                )
                else 'unvalidated',
            )
            rankings = [
                m['ranking']
                for r in results
                if r['ruleset'] == ruleset
                for m in r['matches']
                if not m['truncated']
            ]
            report[ruleset]['relative_ratings'] = fit_plackett_luce(rankings)
            ratings = [
                report[ruleset]['relative_ratings'].get(f'candidate-{s}', 1500)
                for s in sorted(groups)
            ]
            if any(left >= right for left, right in zip(ratings, ratings[1:])):
                report[ruleset]['calibration_status'] = 'unvalidated'
    payload = dict(manifest=manifest, elapsed_seconds=time.perf_counter() - started, report=report)
    (output / 'report.json').write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8'
    )
    if args.kind == 'commander':
        calibration = dict(
            version=AI_VERSION,
            engine_fingerprint=engine_fingerprint(),
            policy_fingerprint=calibration_policy_fingerprint(
                {
                    'commander_policy': args.commander_candidate,
                    'commander_model_path': args.model_path,
                    'commander_ms': args.commander_ms,
                },
                mode=args.mode,
            ),
            rulesets={},
        )
        for ruleset, item in report.items():
            calibration['rulesets'][ruleset] = dict(
                status=item['calibration_status'],
                anchors=[
                    dict(
                        strength=int(s), rating=item['relative_ratings'].get(f'candidate-{s}', 1500)
                    )
                    for s in sorted(item['curves'])
                ],
            )
        (output / 'calibration.json').write_text(
            json.dumps(calibration, indent=2), encoding='utf-8'
        )
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
