#!/usr/bin/env python3
"""Cross-Entropy Method (CEM) weight trainer for Auto-Chess tactical AI.

Trains feature weights in ``backend/ai_weights_autochess.json`` using mirrored
side-swapped 2v2/3v3 spatial matches inside BattleEngine(autochess_mode=True).
Safe to import or run standalone with multiprocessing.
"""

from infrastructure.project_paths import SOURCE_ROOT, PROJECT_ROOT, model_path

import argparse
import copy
import json
import os
import random
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor

_HERE = str(SOURCE_ROOT)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from ai.legacy.ai_battle import AIController, BattleEngine, DisplayLevel
from ai.legacy.ai_tactics import DEFAULT_TACTICS_WEIGHTS, plan_formation
from combat.arena_presets import build_arena_map
from catalog.characters_data import ALL_CHARACTERS, load_character_to_engine

_CHAR_BY_SERIAL = {
    c['serial']: c for c in ALL_CHARACTERS
    if isinstance(c, dict) and c.get('serial') and c.get('serial') != 'Y60'
}
_TRAINING_POOL = list(_CHAR_BY_SERIAL.keys())


def _sample_matchups(num_matches, seed):
    rng = random.Random(seed)
    matchups = []
    for idx in range(num_matches):
        sz = 2 if idx % 2 == 0 else 3
        a_pool = rng.sample(_TRAINING_POOL, sz)
        b_pool = rng.sample(_TRAINING_POOL, sz)
        preset = 'autochess_standard' if idx % 3 != 2 else 'autochess_citadel'
        matchups.append((a_pool, b_pool, preset, rng.randint(1, 10**9)))
    return matchups


def _run_mirror_pair(task):
    from autochess.autochess_match import AutoChessMatch
    cand_weights, base_weights, a_ids, b_ids, preset, seed = task
    match = AutoChessMatch(seed=seed, ai_config={'commander_policy': 'legacy'})
    scores = []
    for swap in (False, True):
        left, right = (b_ids, a_ids) if swap else (a_ids, b_ids)
        cand_side = 'X' if swap else 'Y'
        left_cfg = {'units': [{'serial': s, 'star': 1, 'stance': 'balanced'} for s in left], 'augments': []}
        right_cfg = {'units': [{'serial': s, 'star': 1, 'stance': 'balanced'} for s in right], 'augments': []}
        eng = match._build_battle_engine(left_cfg, right_cfg, preset, seed)
        eng._autochess_team_weights = {cand_side: cand_weights, 'Y' if swap else 'X': base_weights}
        for _ in range(260):
            state = eng._get_state() or {}
            if state.get('phase') != 'active' or state.get('round', 1) > 22:
                break
            match._advance_one_engine_turn(eng, capture_frame=False)
        outcome = match._extract_bout_outcome(eng)
        winner = outcome.get('winner')
        scores.append(1.0 if winner == cand_side else 0.0 if winner else 0.5)
    return sum(scores) / len(scores)


def evaluate_weights(cand_weights, base_weights, matchups, executor=None):
    tasks = [
        (cand_weights, base_weights, a_ids, b_ids, preset, seed)
        for a_ids, b_ids, preset, seed in matchups
    ]
    if executor is not None:
        scores = list(executor.map(_run_mirror_pair, tasks))
    else:
        scores = [_run_mirror_pair(t) for t in tasks]
    return sum(scores) / max(1, len(scores))


def train_weights(generations=4, pop_size=8, matches_per_cand=6, workers=1, seed=42, out_path=None):
    """Run CEM over DEFAULT_TACTICS_WEIGHTS keys and persist best vector."""
    rng = random.Random(seed)
    keys = list(DEFAULT_TACTICS_WEIGHTS.keys())
    mu = dict(DEFAULT_TACTICS_WEIGHTS)
    sigma = {k: max(1.0, abs(DEFAULT_TACTICS_WEIGHTS[k]) * 0.25) for k in keys}
    best_weights = dict(mu)
    best_score = 0.5
    anchor = dict(DEFAULT_TACTICS_WEIGHTS)
    selection_matches = _sample_matchups(max(12, matches_per_cand), seed + 700000001)
    elite_k = max(2, pop_size // 3)

    executor = ProcessPoolExecutor(max_workers=workers) if workers > 1 else None
    try:
        for gen in range(generations):
            matchups = _sample_matchups(matches_per_cand, seed + gen * 101)
            candidates = [dict(best_weights)]
            while len(candidates) < pop_size:
                cand = {}
                for k in keys:
                    val = rng.gauss(mu[k], sigma[k])
                    cand[k] = round(max(0.5, val), 3)
                candidates.append(cand)

            scored = []
            for cand in candidates:
                sc = evaluate_weights(cand, anchor, matchups, executor=executor)
                scored.append((sc, cand))
            scored.sort(key=lambda it: -it[0])

            elites = [c for _, c in scored[:elite_k]]
            for k in keys:
                vals = [c[k] for c in elites]
                mu[k] = round(statistics.mean(vals), 3)
                std = statistics.pstdev(vals) if len(vals) > 1 else sigma[k] * 0.8
                sigma[k] = max(0.5, std * 0.85)
            candidate = scored[0][1]
            incumbent_score = evaluate_weights(best_weights, anchor, selection_matches, executor=executor)
            candidate_score = evaluate_weights(candidate, anchor, selection_matches, executor=executor)
            if candidate_score >= incumbent_score:
                best_weights = dict(candidate)
                best_score = candidate_score
            print(f'[gen {gen + 1}/{generations}] best={scored[0][0]:.3f} mean_top={statistics.mean(s for s, _ in scored[:elite_k]):.3f}')
    finally:
        if executor is not None:
            executor.shutdown(wait=True)

    if out_path:
        payload = {
            'version': 2,
            'objective': 'paired_win_score',
            'validation_status': 'unvalidated',
            'seed': seed,
            'best_score': round(best_score, 4),
            'weights': best_weights,
        }
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
    return best_weights, best_score


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--generations', type=int, default=4)
    parser.add_argument('--pop', type=int, default=8)
    parser.add_argument('--matches', type=int, default=6)
    parser.add_argument('--workers', type=int, default=1)
    parser.add_argument('--seed', type=int, default=42)
    parser.add_argument('--out', default=str(model_path(_HERE, 'ai_weights_autochess.json')))
    args = parser.parse_args(argv)
    train_weights(
        generations=args.generations,
        pop_size=args.pop,
        matches_per_cand=args.matches,
        workers=args.workers,
        seed=args.seed,
        out_path=args.out,
    )
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
