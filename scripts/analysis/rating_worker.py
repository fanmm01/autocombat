"""Frozen-source worker, private benchmark overlays and optional CRN protocol."""

from contextlib import contextmanager, redirect_stdout, redirect_stderr
import copy
import os
import random
import time

from rating_rng_protocol import EventRandom

_BANK = None
_CONTEXT = None
_EVENT_ENGINES = []


def worker_init(snapshot, source_hashes, bank):
    import hashlib
    import json
    from pathlib import Path
    import sys

    # Wrapper scripts may import live backend modules during spawn bootstrap.
    # Remove those aliases before selecting the verified private snapshot.
    for filename in source_hashes:
        name = Path(filename).stem
        loaded = sys.modules.get(name)
        if (
            loaded is not None
            and Path(getattr(loaded, '__file__', '')).resolve()
            != (Path(snapshot) / filename).resolve()
        ):
            del sys.modules[name]

    manifest_file = Path(snapshot).parent / 'manifest.json'
    if manifest_file.exists():
        config = json.loads(manifest_file.read_text(encoding='utf-8'))
        for name, sha in config.get('analysis_sources', {}).items():
            if hashlib.sha256((Path(__file__).parent / name).read_bytes()).hexdigest() != sha:
                raise ValueError('Evaluator changed after worker launch')
    from rating_v2 import _worker_init

    _worker_init(snapshot, source_hashes)
    global _BANK
    _BANK = bank
    from ai.legacy import ai_battle as ab
    from autochess import autochess_match as am

    def install(base):
        class BenchmarkEngine(base):
            def __setattr__(self, name, value):
                if (
                    name in ('_rng', '_tactics_rng')
                    and _CONTEXT
                    and _CONTEXT['protocol'] == 'event-v1'
                ):
                    value = EventRandom(_CONTEXT['seed'], _CONTEXT['aliases'], name)
                    _EVENT_ENGINES.append(value)
                super().__setattr__(name, value)

        return BenchmarkEngine

    ab.BattleEngine = install(ab.BattleEngine)
    am._HeadlessEngineProxy = install(am._HeadlessEngineProxy)
    decide = ab.AIController.decide_action

    def action(controller, engine, uid):
        for name in ('_rng', '_tactics_rng'):
            rng = getattr(engine, name, None)
            if isinstance(rng, EventRandom):
                state = engine._get_state() or {}
                rng.begin_action(state.get('round', 0), uid)
        return decide(controller, engine, uid)

    ab.AIController.decide_action = action


@contextmanager
def frozen_background(task):
    if task['kind'] != 'anchor':
        yield
        return
    if not _BANK or task['anchor_hash'] != _BANK['hash']:
        raise ValueError('Frozen benchmark bank mismatch')
    from ai.legacy import ai_battle as ab
    from autochess import autochess_catalog as ac

    background = {s for s, _ in task['allies'] + task['opponents']}
    frozen = {c['serial']: c for c in _BANK['characters'] if c['serial'] in background}
    old_roster = ab.ALL_CHARACTERS
    old_cards = dict(ac.CHAR_DATA_BY_SERIAL)
    old_catalog = dict(ac.UNIT_CATALOG)
    try:
        ab.ALL_CHARACTERS = [copy.deepcopy(frozen.get(c['serial'], c)) for c in old_roster]
        ac.CHAR_DATA_BY_SERIAL.update(copy.deepcopy(frozen))
        for serial in background:
            if serial in _BANK['catalog']:
                ac.UNIT_CATALOG[serial] = copy.deepcopy(_BANK['catalog'][serial])
        yield
    finally:
        ab.ALL_CHARACTERS = old_roster
        ac.CHAR_DATA_BY_SERIAL.clear()
        ac.CHAR_DATA_BY_SERIAL.update(old_cards)
        ac.UNIT_CATALOG.clear()
        ac.UNIT_CATALOG.update(old_catalog)


def bout(task, left, right, seed, mirror):
    global _CONTEXT
    aliases = {}
    for side, units in [('Y', left), ('X', right)]:
        canonical_side = ('X' if side == 'Y' else 'Y') if mirror else side
        for slot, (serial, _) in enumerate(units):
            alias = f'{canonical_side}:{slot}'
            aliases[f'{side}_{slot}_{serial}'] = alias
            aliases[f'char_{serial}'] = alias
    _CONTEXT = dict(protocol=task.get('rng_protocol', 'legacy'), seed=seed, aliases=aliases)
    _EVENT_ENGINES.clear()
    random.seed(seed)
    try:
        if task['suite'] == 'classic':
            from ai.legacy import ai_battle as ab

            tournament = ab.Tournament()
            tournament.init_characters()
            tournament._parallel_prelim = True
            tournament._rating_telemetry = True
            tournament.char_season_status = dict.fromkeys(tournament.char_map, 50)
            return tournament.battle(
                [s for s, _ in left],
                [s for s, _ in right],
                '10x10',
                'rating-v3',
                1,
                0,
                0,
                {1: 20, 2: 30, 3: 45}[len(left)],
            )[3]
        from autochess.autochess_match import AutoChessMatch

        match = AutoChessMatch(seed=0, ruleset=task['suite'])
        return match._run_headless_bout(
            {'units': [dict(serial=s, star=star) for s, star in left]},
            {'units': [dict(serial=s, star=star) for s, star in right]},
            task['arena'],
            seed,
            max_steps=4000,
        )
    finally:
        _CONTEXT = None


def run_task(task):
    started = time.monotonic()
    cpu = time.process_time()
    bouts = []
    try:
        with (
            open(os.devnull, 'w') as quiet,
            redirect_stdout(quiet),
            redirect_stderr(quiet),
            frozen_background(task),
        ):
            candidates = (
                task['candidates'][:1] if task['kind'] in ('anchor', 'solo') else task['candidates']
            )
            for seed in task['seeds']:
                for ci, candidate in enumerate(candidates):
                    left = [candidate, *task['allies']]
                    right = [task['candidates'][1]] if task['kind'] == 'solo' else task['opponents']
                    for mirror in (False, True):
                        outcome = bout(
                            task, right if mirror else left, left if mirror else right, seed, mirror
                        )
                        side = 'X' if mirror else 'Y'
                        winner = outcome.get('winner')
                        bouts.append(
                            dict(
                                candidate=ci,
                                seed=seed,
                                mirror=mirror,
                                points=0.5 if winner not in ('Y', 'X') else float(winner == side),
                                timeout=bool(outcome.get('timeout')),
                                rounds=outcome.get('rounds', 0),
                                telemetry=[
                                    r
                                    for r in outcome.get('telemetry', [])
                                    if r.get('serial') == candidate[0] and r.get('team') == side
                                ],
                            )
                        )
        means = [
            sum(b['points'] for b in bouts if b['candidate'] == ci)
            / sum(b['candidate'] == ci for b in bouts)
            for ci in range(len(candidates))
        ]
        delta = 2 * means[0] - 1 if len(candidates) == 1 else means[0] - means[1]
        return dict(
            task=task,
            delta=delta,
            bouts=bouts,
            natural_delta=None if any(b['timeout'] for b in bouts) else delta,
            elapsed=time.monotonic() - started,
            cpu_seconds=time.process_time() - cpu,
        )
    except Exception as error:
        return dict(
            task=task,
            error=f'{type(error).__name__}: {error}',
            elapsed=time.monotonic() - started,
            cpu_seconds=time.process_time() - cpu,
        )
