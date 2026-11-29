"""Independent cell rings, frozen reference panels, and cost-aware count plans."""

import copy
import hashlib
import math
from pathlib import Path
import random

from rating_result_store import fingerprint

PANELS = ('uniform', 'archetype', 'anchor')


def algorithm_hash():
    return hashlib.sha256(Path(__file__).read_bytes()).hexdigest()


TEMPLATES = {
    'protect_core': ({'ranged': 5}, {'assassin': 4, 'bruiser': 3}),
    'front_pressure': ({'ranged': 3, 'support': 3}, {'bruiser': 5}),
    'summon_pressure': ({'bruiser': 2}, {'summoner': 6}),
    'burst_pressure': ({'support': 3}, {'assassin': 6}),
    'sustain_gap': ({'support': 4, 'bruiser': 3}, {'ranged': 5}),
}


def seed_for(*parts):
    return int(fingerprint(parts)[:16], 16)


def cells(config):
    output = {}
    for panel in PANELS:
        for suite, spec in config['specs'].items():
            for star in spec['stars']:
                for arena, size in spec['strata']:
                    item = dict(panel=panel, suite=suite, star=star, arena=arena, size=size)
                    output[fingerprint(item)] = item
    return output


def weighted_pick(rng, pool, count, roles, boosts):
    remaining = list(pool)
    result = []
    for _ in range(count):
        chosen = rng.choices(
            remaining, weights=[boosts.get(roles.get(s, ''), 1) for s in remaining]
        )[0]
        remaining.remove(chosen)
        result.append(chosen)
    return result, remaining


def make_ring(config, cell, replica, phase, repeats, protocol='legacy'):
    if (
        repeats not in (1, 2, 4)
        or replica < 0
        or phase not in ('pilot', 'explore', 'validate', 'calibrate')
    ):
        raise ValueError('Invalid independent ring schedule')
    spec = config['specs'][cell['suite']]
    roster = spec['serials']
    if len(roster) < 2 * cell['size'] + 1:
        raise ValueError('Roster too small for disjoint replacement backgrounds')
    normalized = {**cell, 'suite': 'classic' if cell['suite'] == 'classic' else 'autochess'}
    rng = random.Random(seed_for(config['seed'], phase, normalized, replica))
    order = list(roster)
    rng.shuffle(order)
    template = rng.choice(sorted(TEMPLATES)) if cell['panel'] == 'archetype' else None
    output = []
    for edge, serial in enumerate(order):
        reference = order[(edge + 1) % len(order)]
        pool = [s for s in roster if s not in (serial, reference)]
        local = rng
        if cell['panel'] == 'anchor':
            # Sample independently from a fixed context bank in each phase.
            # Otherwise pilot allocation can depend on validation backgrounds.
            fixture = rng.randrange(16)
            pool = [s for s in roster if s != serial]
            local = random.Random(seed_for(config['anchor_hash'], normalized, serial, fixture))
        if template:
            ally_boost, opponent_boost = TEMPLATES[template]
            allies, remaining = weighted_pick(
                local, pool, cell['size'] - 1, config['roles'], ally_boost
            )
            opponents, _ = weighted_pick(
                local, remaining, cell['size'], config['roles'], opponent_boost
            )
        else:
            local.shuffle(pool)
            allies, opponents = (
                pool[: cell['size'] - 1],
                pool[cell['size'] - 1 : 2 * cell['size'] - 1],
            )
        task = dict(
            **cell,
            phase=phase,
            replica=replica,
            template=template,
            expected_edges=len(roster),
            edge=edge,
            roster=list(roster),
            kind='anchor' if cell['panel'] == 'anchor' else 'comparison',
            candidates=[[serial, cell['star']]]
            if cell['panel'] == 'anchor'
            else [[serial, cell['star']], [reference, cell['star']]],
            allies=[[s, cell['star']] for s in allies],
            opponents=[[s, cell['star']] for s in opponents],
            rng_protocol=protocol,
            anchor_hash=config['anchor_hash'] if cell['panel'] == 'anchor' else None,
        )
        base = {**task, 'suite': normalized['suite']}
        if cell['panel'] == 'anchor':
            task['anchor_fixture'] = fixture
            base['anchor_fixture'] = fixture
        task['seeds'] = [seed_for(config['seed'], base, i) for i in range(repeats)]
        task['id'] = fingerprint(task)
        output.append(task)
    return output


def auxiliary_tasks(config, cell, replica, phase, repeats, protocol='legacy'):
    if cell['panel'] != 'uniform':
        return []
    spec = config['specs'][cell['suite']]
    roster = spec['serials']
    tasks = []
    rng = random.Random(seed_for(config['seed'], 'aux', cell, replica, phase))
    if cell['suite'] == 'classic' and cell['size'] == spec['strata'][0][1] and replica % 4 == 0:
        order = list(roster)
        rng.shuffle(order)
        for i, serial in enumerate(order):
            tasks.append(
                dict(
                    kind='solo',
                    star=1,
                    size=1,
                    arena='classic_open',
                    candidates=[[serial, 1], [order[(i + 1) % len(order)], 1]],
                    allies=[],
                    opponents=[],
                )
            )
    elif cell['suite'] != 'classic' and cell['star'] in (1, 2):
        index = spec['strata'].index([cell['arena'], cell['size']])
        for i, serial in enumerate(roster):
            if (i + cell['star'] + replica) % len(spec['strata']) != index:
                continue
            pool = [s for s in roster if s != serial]
            rng.shuffle(pool)
            tasks.append(
                dict(
                    kind='upgrade',
                    star=cell['star'],
                    size=cell['size'],
                    arena=cell['arena'],
                    candidates=[[serial, cell['star']], [serial, cell['star'] + 1]],
                    allies=[[s, 2] for s in pool[: cell['size'] - 1]],
                    opponents=[[s, 2] for s in pool[cell['size'] - 1 : 2 * cell['size'] - 1]],
                )
            )
    for task in tasks:
        task.update(
            suite=cell['suite'],
            panel='auxiliary',
            phase=phase,
            replica=replica,
            rng_protocol=protocol,
            anchor_hash=None,
        )
        task['seeds'] = [seed_for(config['seed'], task, i) for i in range(repeats)]
        task['id'] = fingerprint(task)
    return tasks


def choose_repeats(seed_variance, background_variance):
    if not all(math.isfinite(v) and v >= 0 for v in (seed_variance, background_variance)):
        raise ValueError('Invalid pilot variance')
    if seed_variance > 4 * max(background_variance, 0.01):
        return 4
    return 1 if background_variance > 2 * seed_variance else 2


def allocate_counts(all_cells, pilot, seconds, workers, checkpoint_floor=2, repeats=None):
    """Freeze integer allocations, including conservative cold/unseen cost floors.

    Water-fill within each panel using variance/cost priorities. Spending more
    samples in a stratum never changes that stratum's scoring weight.
    """
    if seconds <= 0 or workers < 1:
        raise ValueError('Invalid allocation budget')
    plans, feasible = {}, True
    known = [
        v['ring_worker_seconds'] for v in pilot.values() if v.get('ring_worker_seconds', 0) > 0
    ]
    fallback = max(known, default=120.0)
    repeats = repeats or {}
    costs = {
        k: max(
            0.01,
            (pilot.get(k, {}).get('ring_worker_seconds', 0) or fallback)
            * repeats.get(k, 2)
            / 2
            * 1.15,
        )
        for k in all_cells
    }
    for panel, fraction in [('uniform', 0.8), ('archetype', 0.1), ('anchor', 0.1)]:
        chosen = {k: v for k, v in all_cells.items() if v['panel'] == panel}
        variances = {k: max(0.01, pilot.get(k, {}).get('variance', 0.25)) for k in chosen}
        capacity = seconds * workers * fraction * 0.85
        count = dict.fromkeys(chosen, checkpoint_floor)
        used = sum(count[k] * costs[k] for k in count)
        if used > capacity:
            feasible = False
        # Marginal reduction of weighted variance per unit cost. Within a
        # ruleset/star each stratum has the same predeclared scoring weight.
        while count:
            affordable = [k for k in count if used + costs[k] <= capacity and count[k] < 100000]
            if not affordable:
                break
            best = max(
                affordable, key=lambda k: variances[k] / (costs[k] * count[k] * (count[k] + 1))
            )
            count[best] += 1
            used += costs[best]
        plans.update(count)
    return dict(
        counts=plans,
        feasible=feasible,
        cpu_seconds_planned=sum(plans[k] * costs[k] for k in plans),
    )


def freeze_anchor(characters, catalog, weights_hash, settings):
    bank = dict(
        schema=1,
        characters=copy.deepcopy(characters),
        catalog=copy.deepcopy(catalog),
        weights_hash=weights_hash,
        settings=copy.deepcopy(settings),
        limitation='Frozen data/AI weights; engine rule changes can still affect benchmark behavior',
    )
    bank['hash'] = fingerprint(bank)
    return bank
