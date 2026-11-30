"""Fair, observable-state commander planning, independent of combat difficulty."""

import copy
import math
import random
import time
from collections import Counter
from dataclasses import dataclass, field
from functools import lru_cache

from ai.ai_policy import AI_VERSION, TIER_STRENGTH, policy_seed, calibrated_strength
from ai.v2.ai_model import FEATURE_SIZE, load_model, predict
from autochess.autochess_catalog import (
    CHAR_DATA_BY_SERIAL,
    UNIT_CATALOG,
    STAR_SCALING,
    POOL_COUNTS,
    POOL_COUNTS_8P,
    compute_active_synergies,
    HALF_HS_FIVE_COST_SERIALS,
    _effective_star_override,
    get_level_table,
    get_unit_cost,
)

MAX_PREP_ACTIONS = 64
GOLD_VALUE = 0.48


def commander_observation(match, cid):
    """Copy only own state and fields exposed by the public match API.

    No pool, seed, RNG state, other shops/benches, or forthcoming pairings.
    Room opponents cannot be scouted in the current room UI.
    """
    own = match.commanders[cid]
    own_fields = (
        'gold',
        'hp',
        'max_hp',
        'level',
        'xp',
        'units',
        'shop',
        'augments',
        'pending_augments',
        'free_rerolls',
        'shop_locked',
        'max_interest',
        'streak',
        'pop_bonus',
    )
    opponents = []
    for other, cmd in sorted(match.commanders.items()):
        if other == cid or cmd.get('eliminated'):
            continue
        opponents.append(
            dict(
                id=other,
                hp=cmd['hp'],
                level=cmd['level'],
                augments=list(cmd['augments']),
                units=copy.deepcopy(match.board_units(other)) if match.mode != 'pvp_room' else [],
            )
        )
    return dict(
        version=AI_VERSION,
        domain='commander',
        mode=match.mode,
        ruleset=match.ruleset,
        round=match.round_num,
        own={k: copy.deepcopy(own.get(k)) for k in own_fields},
        opponents=opponents,
    )


@lru_cache(maxsize=512)
def unit_power(serial, star, ruleset):
    from combat.battle_engine import avg_damage

    data = CHAR_DATA_BY_SERIAL[serial]
    attrs = data['attrs']
    if ruleset == 'half_hs':
        from autochess.autochess_catalog import _half_hs_attributes

        transformed, skills = _half_hs_attributes(
            lambda key, default=0: attrs.get(key, default), serial
        )
        attrs = {**attrs, **transformed, **skills}
    scaling = {**STAR_SCALING[star], **_effective_star_override(serial, star, ruleset)}
    hp = attrs.get('体力上限', attrs.get('体力', 10)) * scaling['hp_mult']
    skill = (
        max(
            attrs.get('斗殴', 0), attrs.get('射击', 0), attrs.get('弓术', 0), attrs.get('剑', 0), 40
        )
        + scaling['skill_bonus']
    )
    basic = avg_damage(data.get('str_attrs', {}).get('伤害值', '1d4')) or 2.5
    damage, utility = basic, 0.0
    for spell in data.get('spells', []):
        for effect in spell.get('effects', []):
            if effect.get('type') == 1:
                damage = max(damage, float(avg_damage(effect.get('伤害骰', '1d4')) or 0))
            elif effect.get('type') in (2, 3, 4, 5, 8, 18, 19):
                utility += 2.0 if effect.get('type') != 5 else 4.0
    # A prior, not a claim to measured combat strength. Learned value replaces it.
    return (
        hp * 0.45
        + (damage + scaling['flat_dmg']) * min(1.0, skill / 100) * 2
        + min(12, utility)
        + star * 2
    )


def board_value(units, ruleset, augments=()):
    signature = tuple(sorted((u['serial'], u['star']) for u in units))
    return _board_value_cached(signature, ruleset, tuple(sorted(augments)))


@lru_cache(maxsize=8192)
def _board_value_cached(signature, ruleset, augments):
    units = [dict(serial=s, star=star) for s, star in signature]
    if not units:
        return 0.0
    power = sum(unit_power(u['serial'], u['star'], ruleset) for u in units)
    synergies = compute_active_synergies(units)
    for info in synergies.values():
        tier = info.get('active_tier')
        if tier:
            power += 2.0 * tier['count'] + power * min(0.12, tier['count'] * 0.015)
    roles = Counter(UNIT_CATALOG[u['serial']]['role'] for u in units)
    front = roles['tank'] + roles['bruiser']
    back = roles['support'] + roles['ranged'] + roles['summoner']
    if front and back:
        power += min(front, back) * 4.0
    if not front and len(units) >= 3:
        power -= 6.0
    if roles['support'] > max(1, len(units) // 2):
        power -= 4.0 * (roles['support'] - len(units) // 2)
    if 'aug_summon' in augments:
        power += roles['summoner'] * 4
    if 'aug_mana' in augments:
        power += (roles['ranged'] + roles['summoner']) * 2
    return power


def select_board(units, cap, ruleset, augments=(), visits=96):
    """Multi-start local exchange; evaluates all units, not a lexicographic prefix."""
    if len(units) <= cap:
        return list(units)
    ranked = sorted(units, key=lambda u: (-unit_power(u['serial'], u['star'], ruleset), u['id']))
    starts = [ranked[:cap]]
    for trait in sorted({t for u in units for t in UNIT_CATALOG[u['serial']]['traits']}):
        starts.append(
            sorted(ranked, key=lambda u: trait not in UNIT_CATALOG[u['serial']]['traits'])[:cap]
        )
    cache = {}

    def score(combo):
        key = tuple(sorted(u['id'] for u in combo))
        if key not in cache:
            cache[key] = board_value(combo, ruleset, augments)
        return cache[key]

    best = max(starts, key=score)
    while len(cache) < visits:
        ids = {u['id'] for u in best}
        improved = best
        for i in range(len(best)):
            for candidate in ranked:
                if candidate['id'] in ids:
                    continue
                trial = best[:i] + [candidate] + best[i + 1 :]
                if score(trial) > score(improved) + 1e-9:
                    improved = trial
                if len(cache) >= visits:
                    break
            if len(cache) >= visits:
                break
        if score(improved) <= score(best) + 1e-9:
            break
        best = improved
    return best


def population(state, ruleset):
    return get_level_table(ruleset)[state['level']]['max_pop'] + int(state.get('pop_bonus') or 0)


@lru_cache(maxsize=8192)
def _roster_value(signature, cap, ruleset, augments):
    units = [dict(id=str(i), serial=s, star=star) for i, (s, star) in enumerate(signature)]
    board = select_board(units, cap, ruleset, augments, visits=32)
    ids = {u['id'] for u in board}
    reserve = [u for u in units if u['id'] not in ids]
    assets = sum(sale_refund(u['serial'], u['star'], ruleset) for u in units)
    return board_value(board, ruleset, augments), assets, len(reserve), roster_signature(board)


def sale_refund(serial, star, ruleset):
    cost = get_unit_cost(serial, ruleset)
    return cost if star == 1 else max(cost, round(cost * 3 ** (star - 1) * 0.7))


def roster_signature(units):
    return tuple(sorted((u['serial'], u['star']) for u in units))


def opponent_copies(observation):
    return roster_signature(u for o in observation['opponents'] for u in o['units'])


@lru_cache(maxsize=8192)
def _formation_options(ruleset, mode, level, reroll_boost, signature, opponents, seed, board, cap):
    own = Counter()
    for serial, star in signature:
        own[serial] += 3 ** (star - 1)
    remaining = _belief_pool(ruleset, mode, signature + opponents)
    odds = _shop_odds(ruleset, level, reroll_boost)
    draws = [
        Counter(s for _ in range(2) for s in _sample_serials(ruleset, odds, remaining, rng, 5))
        for rng in (random.Random(seed + i) for i in range(3))
    ]
    options = []
    weakest = min((unit_power(s, star, ruleset) for s, star in board), default=0.0)
    cost_totals = Counter()
    for serial, copies in remaining.items():
        cost_totals[get_unit_cost(serial, ruleset)] += copies
    for serial, copies in own.items():
        if copies >= 9 or not remaining[serial]:
            continue
        star = 1 if copies < 3 else 2
        need = 3**star - copies
        cost = get_unit_cost(serial, ruleset)
        tier_odds = odds.get(cost, 0)
        if not tier_odds:
            continue
        # Partial progress also matters when two shops cannot finish the upgrade.
        # A small prior keeps three samples from treating rare legal draws as impossible.
        progress = sum(min(1.0, sample[serial] / need) ** 2 for sample in draws) / 3
        prior = (tier_odds / 100) * remaining[serial] / cost_totals[cost]
        if (serial, star) in board:
            displaced = unit_power(serial, star, ruleset)
        else:
            displaced = weakest if len(board) >= cap else 0
        upgrade = max(0, unit_power(serial, star + 1, ruleset) - displaced)
        options.append((cost * need, upgrade * min(1.0, 0.85 * progress + 0.15 * prior / need)))
    return tuple(options)


def value_parts(observation, state, seed=0, *, include_options=True):
    ruleset = observation['ruleset']
    signature = roster_signature(state['units'])
    cap = population(state, ruleset)
    power, assets, reserve_count, board = _roster_value(
        signature,
        cap,
        ruleset,
        tuple(sorted(state['augments'])),
    )
    opponents = [
        board_value(o['units'], ruleset, o['augments'])
        for o in observation['opponents']
        if o['units']
    ]
    danger = 1.0 - min(1.0, state['hp'] / max(1, state['max_hp']))
    relative = power - (sum(opponents) / len(opponents) if opponents else power)
    # Risk rises continuously; low HP should make actual board improvements valuable.
    combat = power * (1.0 + 0.7 * danger) + math.tanh(relative / 30) * (4 + 8 * danger)
    gold = state['gold']
    horizon = max(1, min(5, state['hp'] / max(4, 3 + observation['round'] // 2)))
    option = 0.0
    if include_options and signature:
        options = _formation_options(
            ruleset,
            observation['mode'],
            state['level'],
            'aug_reroll' in state['augments'],
            signature,
            opponent_copies(observation),
            seed,
            board,
            cap,
        )
        cash = gold + 2 * min(8, 5 + (observation['round'] + 1) // 3)
        option = 0.55 * sum(value * min(1.0, cash / price) for price, value in options)
    return dict(
        combat=combat,
        assets=GOLD_VALUE * assets,
        development=option - max(0, reserve_count - 4) * 0.45,
        cash=GOLD_VALUE * gold + min(state.get('max_interest', 5), gold // 10) * horizon * 0.65,
    )


def state_value(observation, state=None, seed=0, *, include_options=True):
    return sum(
        value_parts(
            observation,
            state or observation['own'],
            seed,
            include_options=include_options,
        ).values()
    )


def _offers(state):
    return tuple(
        (slot['serial'], bool(slot.get('bought'))) if slot else None for slot in state['shop']
    )


def _prep_signature(state):
    return (
        roster_signature(state['units']),
        state['level'],
        state['xp'],
        state['gold'],
        state.get('free_rerolls'),
        state.get('shop_locked'),
        _offers(state),
    )


@dataclass
class PrepContext:
    seed: int
    deadline: float | None = None
    executed: list = field(default_factory=list)
    failed: set = field(default_factory=set)
    visited: set = field(default_factory=set)
    recent_purchases: set = field(default_factory=set)
    recent_sales: set = field(default_factory=set)
    shop_epoch: int = 0
    termination: str | None = None

    @classmethod
    def start(cls, observation, deadline=None):
        context = cls(policy_seed(observation, 'commander'), deadline)
        context.visited.add(_prep_signature(observation['own']))
        return context

    def expired(self):
        return self.deadline is not None and time.perf_counter() >= self.deadline


def candidate_actions(observation, state=None, *, include_sales=True):
    s = state or observation['own']
    ruleset = observation['ruleset']
    actions = [('end', None)]
    cap = population(s, ruleset)
    bench_cap = (10 if s['level'] >= 5 else 8 if s['level'] >= 3 else 6) + (
        2 if 'aug_reserves' in s['augments'] else 0
    )
    for idx, offer in enumerate(s['shop']):
        if not offer or offer.get('bought'):
            continue
        serial = offer['serial']
        cost = get_unit_cost(serial, ruleset)
        unlocked = (
            ruleset != 'half_hs' or serial not in HALF_HS_FIVE_COST_SERIALS or s['level'] >= 5
        )
        if s['gold'] >= cost and unlocked:
            if (
                len(s['units']) < cap + bench_cap
                or sum(u['serial'] == serial and u['star'] == 1 for u in s['units']) >= 2
            ):
                actions.append(('buy', idx))
    if s['gold'] >= 4 and s['level'] < max(get_level_table(ruleset)):
        actions.append(('xp', None))
    if s['gold'] >= 2 or (s.get('free_rerolls') or 0) > 0:
        actions.append(('reroll', None))
    if not s.get('shop_locked') and any(slot and not slot.get('bought') for slot in s['shop']):
        actions.append(('lock', None))
    if include_sales:
        board = select_board(s['units'], cap, ruleset, s['augments'], visits=24)
        deployed = {u['id'] for u in board}
        for u in s['units']:
            if u['id'] not in deployed:
                actions.append(('sell', u['id']))
    return actions


def _belief_pool(ruleset, mode, signature):
    counts = POOL_COUNTS_8P if mode == 'ranked' else POOL_COUNTS
    pool = {s: counts[get_unit_cost(s, ruleset)] for s in UNIT_CATALOG}
    for serial, star in signature:
        pool[serial] = max(0, pool[serial] - 3 ** (star - 1))
    return pool


def _shop_odds(ruleset, level, reroll_boost):
    odds = get_level_table(ruleset)[level]['odds']
    if reroll_boost:
        from autochess.autochess_match import AutoChessMatch

        odds = AutoChessMatch._apply_reroll_odds_boost(odds, level, ruleset)
    return odds


def _sample_serials(ruleset, odds, pool, rng, count):
    pool = dict(pool)
    by_cost = {
        cost: [s for s in pool if get_unit_cost(s, ruleset) == cost and pool[s] > 0]
        for cost, weight in sorted(odds.items())
        if weight > 0
    }
    result = []
    for _ in range(count):
        costs = [cost for cost, serials in by_cost.items() if serials]
        if not costs:
            result.append(None)
            continue
        cost = rng.choices(costs, [odds[c] for c in costs])[0]
        options = by_cost[cost]
        serial = rng.choices(options, [pool[s] for s in options])[0]
        pool[serial] -= 1
        if pool[serial] == 0:
            options.remove(serial)
        result.append(serial)
    return result


def sample_shop(observation, state, rng):
    """Belief pool from initial public counts minus observed holdings."""
    ruleset = observation['ruleset']
    pool = _belief_pool(
        ruleset,
        observation['mode'],
        roster_signature(state['units']) + opponent_copies(observation),
    )
    odds = _shop_odds(ruleset, state['level'], 'aug_reroll' in state['augments'])
    return [
        dict(serial=s, bought=False) if s else None
        for s in _sample_serials(ruleset, odds, pool, rng, len(state['shop']))
    ]


def preview_action(observation, action, seed=0, state=None):
    """Return an independent preview for callers outside lookahead."""
    return copy.deepcopy(_preview_action(observation, action, seed, state))


def _preview_action(observation, action, seed=0, state=None):
    """The planner reads leaves without mutating the fields shared with their parent."""
    s = dict(state or observation['own'])
    kind, payload = action
    ruleset = observation['ruleset']
    if kind == 'buy':
        offer = s['shop'][payload]
        serial = offer['serial']
        s['gold'] -= get_unit_cost(serial, ruleset)
        s['shop'] = list(s['shop'])
        s['shop'][payload] = dict(offer, bought=True)
        s['units'] = list(s['units'])
        s['units'].append(
            dict(id=f'preview_{len(s["units"])}_{payload}', serial=serial, star=1, location='bench')
        )
        for star in (1, 2):
            group = [u for u in s['units'] if u['serial'] == serial and u['star'] == star]
            if len(group) >= 3:
                keeper = group[0]
                removed = {u['id'] for u in group[1:3]}
                s['units'] = [
                    dict(u, star=star + 1) if u is keeper else u
                    for u in s['units']
                    if u['id'] not in removed
                ]
    elif kind == 'sell':
        u = next(u for u in s['units'] if u['id'] == payload)
        s['gold'] += sale_refund(u['serial'], u['star'], ruleset)
        s['units'] = list(s['units'])
        s['units'].remove(u)
    elif kind == 'xp':
        s['gold'] -= 4
        s['xp'] += 4
        levels = get_level_table(ruleset)
        while s['level'] < max(levels) and s['xp'] >= levels[s['level']]['xp_to_next']:
            s['xp'] -= levels[s['level']]['xp_to_next']
            s['level'] += 1
        if s['level'] == max(levels):
            s['xp'] = 0
    elif kind == 'reroll':
        if (s.get('free_rerolls') or 0) > 0:
            s['free_rerolls'] -= 1
        else:
            s['gold'] -= 2
        s['shop'] = sample_shop(observation, s, random.Random(seed))
    elif kind == 'lock':
        s['shop_locked'] = True
    return s


def commander_features(observation, action, score=0.0):
    s = observation['own']
    kinds = ('end', 'buy', 'sell', 'xp', 'reroll', 'lock')
    features = [
        1.0,
        math.tanh(score / 100),
        s['gold'] / 50,
        s['hp'] / max(1, s['max_hp']),
        s['level'] / 7,
        s['xp'] / 32,
        observation['round'] / 20,
        len(s['units']) / 15,
        len(observation['opponents']) / 7,
        float(observation['ruleset'] == 'half_hs'),
        (s.get('streak') or 0) / 5,
        population(s, observation['ruleset']) / 9,
        state_value(observation) / 300,
    ]
    features.extend(float(action[0] == kind) for kind in kinds)
    if action[0] == 'buy':
        serial = s['shop'][action[1]]['serial']
        features += [
            get_unit_cost(serial, observation['ruleset']) / 6,
            sum(u['serial'] == serial and u['star'] == 1 for u in s['units']) / 3,
            unit_power(serial, 1, observation['ruleset']) / 50,
        ]
    else:
        features += [0.0, 0.0, 0.0]
    ruleset = observation['ruleset']
    roster = s['units']
    cap = population(s, ruleset)
    board = select_board(roster, cap, ruleset, s['augments'], visits=24)
    counts = Counter((u['serial'], u['star']) for u in roster)
    synergies = compute_active_synergies(board)
    opponents = [
        board_value(o['units'], ruleset, o['augments'])
        for o in observation['opponents']
        if o['units']
    ]
    features.extend(
        [
            board_value(board, ruleset, s['augments']) / 300,
            min(s.get('max_interest') or 5, s['gold'] // 10) / 5,
            sum(n >= 2 for n in counts.values()) / 5,
            sum(u['star'] >= 2 for u in roster) / 8,
            sum(get_unit_cost(u['serial'], ruleset) for u in roster) / 50,
            max(opponents, default=0) / 300,
            min((o['hp'] for o in observation['opponents']), default=0) / 60,
            sum(UNIT_CATALOG[u['serial']]['role'] in ('tank', 'bruiser') for u in board) / 8,
            sum(
                UNIT_CATALOG[u['serial']]['role'] in ('support', 'ranged', 'summoner')
                for u in board
            )
            / 8,
            sum(bool(info.get('active_tier')) for info in synergies.values()) / 8,
            max(0, get_level_table(ruleset)[s['level']]['xp_to_next'] - s['xp']) / 32,
            sum(
                counts.get((offer['serial'], 1), 0) >= 2
                for offer in s['shop']
                if offer and not offer.get('bought')
            )
            / 5,
            (s.get('free_rerolls') or 0) / 5,
            (s.get('max_interest') or 5) / 10,
            max(0, len(roster) - cap) / 12,
            float(s['hp'] <= 15),
        ]
    )
    return [max(-10.0, min(10.0, float(v))) for v in features] + [0.0] * (
        FEATURE_SIZE - len(features)
    )


def _next_prep(observation, state, seed, gold, streak, values=None):
    s = dict(state, gold=gold, streak=streak)
    future = dict(observation, round=observation['round'] + 1)
    ruleset = observation['ruleset']
    s['gold'] += min(8, 5 + future['round'] // 3) + min(s.get('max_interest', 5), gold // 10)
    run = abs(streak)
    s['gold'] += 3 if run >= 5 else 2 if run >= 3 else 1 if run >= 2 else 0
    levels = get_level_table(ruleset)
    s['xp'] += 2
    while s['level'] < max(levels) and s['xp'] >= levels[s['level']]['xp_to_next']:
        s['xp'] -= levels[s['level']]['xp_to_next']
        s['level'] += 1
    if s['level'] == max(levels):
        s['xp'] = 0
    if not s.get('shop_locked'):
        s['shop'] = sample_shop(future, s, random.Random(seed))
    s['shop_locked'] = False

    def future_value(leaf):
        if values is None:
            return state_value(future, leaf, include_options=False)
        key = (roster_signature(leaf['units']), leaf['gold'], leaf['level'])
        if key not in values:
            values[key] = state_value(future, leaf, include_options=False)
        return values[key]

    return max(
        (
            future_value(_preview_action(future, action, seed, s))
            for action in candidate_actions(future, s, include_sales=False)
            if action[0] in ('buy', 'end')
        ),
    )


def _combat_risk(observation, state):
    ruleset = observation['ruleset']
    cap = population(state, ruleset)
    power, _, _, _ = _roster_value(
        roster_signature(state['units']), cap, ruleset, tuple(sorted(state['augments']))
    )
    opponents = [o for o in observation['opponents'] if o['units']]
    if not opponents:
        return 0.0, 0.0, 0.0
    win, surviving_loss, damage = 0.0, 0.0, 0.0
    for opponent in opponents:
        enemy_power = board_value(opponent['units'], ruleset, opponent['augments'])
        gap = max(-30, min(30, (power - enemy_power) / 15))
        loss = 1 / (1 + math.exp(gap))
        survivors = max(1, math.ceil(len(opponent['units']) * (0.25 + 0.75 * loss)))
        hit = (3 if observation['mode'] == 'pve12' else 2) + observation['round'] // 2 + survivors
        win += 1 - loss
        if hit < state['hp']:
            surviving_loss += loss
            damage += loss * hit
    return win / len(opponents), surviving_loss / len(opponents), damage / len(opponents)


def _forecast(observation, state, seeds, *, next_values=None):
    """Weight next prep by survival, using only publicly observable rosters."""
    if not any(o['units'] for o in observation['opponents']):
        streak = state.get('streak') or 0
        return sum(
            _next_prep(observation, state, seed, state['gold'], streak, next_values)
            for seed in seeds
        ) / len(seeds), 0.0
    win, surviving_loss, damage = _combat_risk(observation, state)
    elimination = max(0.0, 1.0 - win - surviving_loss)
    streak = state.get('streak') or 0
    future = 0.0
    for probability, gold, streak_after in (
        (win, state['gold'] + 1, max(0, streak) + 1),
        (surviving_loss, state['gold'], min(0, streak) - 1),
    ):
        if probability:
            future += (
                probability
                * sum(
                    _next_prep(observation, state, seed, gold, streak_after, next_values)
                    for seed in seeds
                )
                / len(seeds)
            )
    return future - damage * 0.5, elimination


def next_round_value(observation, state, seed):
    return _forecast(observation, state, (seed,))[0]


def _branches(observation, state, action, context):
    seed = context.seed + 17 * context.shop_epoch
    seeds = range(seed, seed + 3) if action[0] == 'reroll' else (seed,)
    for sample in seeds:
        first = _preview_action(observation, action, sample, state)
        yield _continuations(observation, state, first, action, sample, context)


def _continuations(observation, original, first, action, seed, context):
    yield first, (action,)
    kind = action[0]
    if kind in ('end', 'lock') or len(context.executed) + 1 >= MAX_PREP_ACTIONS:
        return
    purchased = {
        u['id'] for u in first['units'] if u['id'].startswith('preview_') and u['star'] == 1
    }
    recent_sales = context.recent_sales
    if kind == 'sell':
        sold = next(u for u in original['units'] if u['id'] == action[1])
        if sold['star'] == 1:
            recent_sales = recent_sales | {sold['serial']}
    if kind == 'reroll':
        recent_sales = set()
    for follow in candidate_actions(observation, first, include_sales=kind != 'reroll'):
        if follow[0] in ('end', 'reroll', 'lock'):
            continue
        if follow[0] == 'sell' and follow[1] in purchased | context.recent_purchases:
            continue
        if _rebuys_sale(first, follow, recent_sales):
            continue
        after = _preview_action(observation, follow, seed, first)
        if _prep_signature(after) not in context.visited:
            yield after, (action, follow)
    if kind == 'xp' and first['level'] == original['level']:
        after, path = first, (action,)
        while (
            after['gold'] >= 4
            and after['level'] == original['level']
            and len(context.executed) + len(path) < MAX_PREP_ACTIONS
        ):
            after = _preview_action(observation, action, seed, after)
            path += (action,)
        if after['level'] > original['level'] and len(path) > 2:
            yield after, path


def _rebuys_sale(state, action, recent_sales):
    if action[0] != 'buy':
        return False
    serial = state['shop'][action[1]]['serial']
    return (
        serial in recent_sales
        and sum(u['serial'] == serial and u['star'] == 1 for u in state['units']) < 2
    )


def choose_commander_action(
    observation, profile, config=None, excluded=(), *, context=None, include_features=True
):
    config = config or {}
    started = time.perf_counter()
    context = context or PrepContext.start(observation)
    own = observation['own']
    strength = float(profile.get('strength', 50))
    rejected = set(excluded) | context.failed
    actions = [
        a
        for a in candidate_actions(observation)
        if a[0] == 'end'
        or (
            a not in rejected
            and not (a[0] == 'sell' and a[1] in context.recent_purchases)
            and not _rebuys_sale(own, a, context.recent_sales)
        )
    ]
    seed = context.seed
    option_seed = seed + 700
    forecast_seeds = (seed + 500, seed + 501)
    values = {}
    next_values = {}

    def parts(state):
        key = (roster_signature(state['units']), state['gold'], state['level'])
        if key not in values:
            values[key] = value_parts(observation, state, option_seed)
        return values[key]

    before = sum(parts(own).values())
    rows = []
    style = profile.get('style', config.get('style', 'balanced'))
    search_incomplete = False
    end_forecast = 0.0
    for action in actions:
        if rows and context.expired():
            search_incomplete = True
            break
        outcomes = []
        lock_gain = None
        for branches in _branches(observation, own, action, context):
            leaves = [
                (leaf, path)
                for leaf, path in branches
                if action[0] in ('end', 'lock') or _prep_signature(leaf) not in context.visited
            ]
            if not leaves:
                continue

            def quick_score(pair):
                return sum(parts(pair[0]).values()) - 0.05 * len(pair[1])

            shortlisted = [max(leaves, key=quick_score)]
            if action[0] == 'xp':
                # Preserve the best leaf from each reachable level for the shop forecast.
                levels = {s['level'] for s, _ in leaves} - {shortlisted[0][0]['level']}
                shortlisted.extend(
                    max((pair for pair in leaves if pair[0]['level'] == level), key=quick_score)
                    for level in sorted(levels)
                )
            estimates = []
            for leaf, path in shortlisted:
                leaf_parts = parts(leaf)
                future, eliminated = _forecast(
                    observation, leaf, forecast_seeds, next_values=next_values
                )
                if action[0] == 'lock':
                    lock_gain = future - end_forecast
                    if lock_gain <= 1e-9:
                        continue
                if action[0] == 'end':
                    end_forecast = future
                breakdown = {name: 0.8 * v for name, v in leaf_parts.items()}
                breakdown['forecast'] = 0.2 * future
                breakdown['survival_risk'] = -eliminated * (
                    0.8
                    * (
                        leaf_parts['cash']
                        + leaf_parts['assets']
                        + max(0, leaf_parts['development'])
                    )
                    + 0.2 * (20 + 2 * len(observation['opponents']))
                )
                breakdown['sequence'] = -0.05 * (len(path) - 1)
                estimates.append((breakdown, path, eliminated))
            if estimates:
                outcomes.append(max(estimates, key=lambda item: sum(item[0].values())))
        if not outcomes:
            continue
        breakdown = {
            k: sum(row[k] for row, _, _ in outcomes) / len(outcomes) for k in outcomes[0][0]
        }
        value = sum(breakdown.values())
        if action[0] == 'reroll':
            value -= 0.4
        if (
            (style == 'fast_lv' and action[0] == 'xp')
            or (style == 'reroll' and action[0] == 'reroll')
            or (style == 'econ' and action[0] == 'end')
        ):
            value += 0.12
        if action[0] == 'buy':
            # Style is a small tie-break, never a fixed strength penalty.
            serial = observation['own']['shop'][action[1]]['serial']
            value += 0.08 * len(
                set(UNIT_CATALOG[serial]['traits']) & set(profile.get('preferred_traits', []))
            )
        row = dict(
            action=action,
            score=value,
            breakdown=breakdown,
            plan_length=max(len(path) for _, path, _ in outcomes),
            elimination_probability=sum(probability for _, _, probability in outcomes)
            / len(outcomes),
            lock_gain=lock_gain if action[0] == 'lock' else None,
        )
        if include_features or config.get('commander_policy') == 'network-v2':
            row['features'] = commander_features(observation, action, value - before)
        rows.append(row)
    model_error = None
    if config.get('commander_policy') == 'network-v2':
        try:
            model = load_model(
                config.get('commander_model_path') or config.get('model_path'),
                'commander',
                observation['ruleset'],
            )
            if model:
                for row in rows:
                    row['score'] = predict(model, row['features'])
            else:
                model_error = '模型未配置，使用规划器'
        except (OSError, ValueError, KeyError, TypeError) as exc:
            model_error = str(exc)
    rows.sort(key=lambda row: (-row['score'], str(row['action'])))
    best = rows[0]
    # Regret measured in one evaluator's value units. No invalid actions or
    # per-tier purchase caps; checkpoints still require empirical calibration.
    allowance = (1 - strength / 100) ** 2 * 8.0
    candidates = [r for r in rows if best['score'] - r['score'] <= allowance]
    rng = random.Random(seed ^ 0xB07)
    # Use one common percentile for this observation across the strength scale.
    # As strength rises the eligible prefix shrinks, so its selected rank can
    # only improve. Integer sampling from each prefix changes the draw itself.
    selected = candidates[int(rng.random() * len(candidates))] if strength < 100 else best
    return dict(
        action=selected['action'],
        score=selected['score'],
        breakdown=selected['breakdown'],
        plan_length=selected['plan_length'],
        elimination_probability=selected['elimination_probability'],
        lock_gain=selected['lock_gain'],
        search_incomplete=search_incomplete,
        rows=rows,
        regret=best['score'] - selected['score'],
        policy=AI_VERSION,
        model_error=model_error,
        elapsed_ms=(time.perf_counter() - started) * 1000,
    )


def deploy_best_board(match, cid):
    cmd = match.commanders[cid]
    board = select_board(cmd['units'], match.max_pop(cid), match.ruleset, cmd['augments'])
    ids = {u['id'] for u in board}
    outgoing = [u for u in match.board_units(cid) if u['id'] not in ids]
    incoming = [u for u in board if u['location'] != 'board']
    for old, new in zip(outgoing, incoming):
        match.swap_units(cid, old['id'], new['id'])
    for u in list(match.board_units(cid)):
        if u['id'] not in ids:
            match.recall_unit(cid, u['id'])
    for u in board:
        if u['location'] != 'board':
            match.deploy_unit(cid, u['id'], None)


def optimize_formation(match, cid, strength):
    """Local swaps against observable enemy rows, with no battle-RNG access."""
    from combat.arena_presets import build_arena_map
    from combat.grid_nav import parse_coord, grid_dist, terrain_type

    units = match.board_units(cid)
    if len(units) < 2:
        return
    observation = commander_observation(match, cid)
    md = build_arena_map(match.arena_preset)
    enemies = [
        dict(u, coord=match._mirror_coord(u.get('coord'), md['width']))
        for opponent in observation['opponents']
        for u in opponent['units']
        if u.get('coord')
    ]

    def score(coords):
        total = 0.0
        for i, unit in enumerate(units):
            coord = coords[i]
            role = UNIT_CATALOG[unit['serial']]['role']
            tile = terrain_type(md, coord)
            fragile = role in ('ranged', 'support', 'summoner')
            if tile == 'cover':
                total += 3 if fragile else 1
            if tile == 'leyline' and fragile:
                total += 2
            row = parse_coord(coord)[1]
            if role == 'assassin' and enemies:
                targets = [
                    e
                    for e in enemies
                    if UNIT_CATALOG[e['serial']]['role'] in ('support', 'ranged', 'summoner')
                ]
                if targets:
                    total -= min(abs(row - parse_coord(e['coord'])[1]) for e in targets) * 0.7
            for enemy in enemies:
                enemy_role = UNIT_CATALOG[enemy['serial']]['role']
                d = grid_dist(coord, enemy['coord'])
                if fragile and enemy_role == 'assassin':
                    total -= max(0, 7 - d) * 1.2
            if fragile:
                for j, other in enumerate(units):
                    if j != i and UNIT_CATALOG[other['serial']]['role'] in ('tank', 'bruiser'):
                        total += max(0, 3 - grid_dist(coord, coords[j])) * 0.4
        return total

    coords = [u['coord'] for u in units]
    if any(not c for c in coords):
        return
    for _ in range(1 + int(strength >= 70)):
        current = score(coords)
        best = coords
        for i in range(len(units)):
            for j in range(i + 1, len(units)):
                # Preserve front/back role band; search flank and terrain choice.
                if parse_coord(coords[i])[0] != parse_coord(coords[j])[0]:
                    continue
                trial = list(coords)
                trial[i], trial[j] = trial[j], trial[i]
                value = score(trial)
                if value > current + 1e-9:
                    current, best = value, trial
        if best == coords:
            break
        coords = best
    for unit, coord in zip(units, coords):
        unit['coord'] = coord


def apply_commander_action(match, cid, action):
    kind, payload = action
    if kind == 'buy':
        return match.buy_unit(cid, int(payload))[0]
    if kind == 'sell':
        return match.sell_unit(cid, payload)[0]
    if kind == 'xp':
        return match.buy_xp(cid)
    if kind == 'reroll':
        return match.reroll_shop(cid)
    if kind == 'lock':
        return match.toggle_lock(cid)
    return True


def execute_prep_action(match, cid, action, context):
    """Apply one engine action and update the shared training/live prep context."""
    kind, payload = action
    if kind == 'end':
        context.termination = 'end'
        return True
    cmd = match.commanders[cid]
    old_ids = {u['id'] for u in cmd['units']} if kind == 'buy' else set()
    sold = next((u for u in cmd['units'] if u['id'] == payload), None) if kind == 'sell' else None
    if not apply_commander_action(match, cid, action):
        context.failed.add(action)
        return False
    context.executed.append(action)
    context.failed.clear()
    if kind == 'reroll':
        context.recent_purchases.clear()
        context.recent_sales.clear()
        context.shop_epoch += 1
    elif kind == 'buy':
        context.recent_purchases.update(
            u['id'] for u in cmd['units'] if u['id'] not in old_ids and u['star'] == 1
        )
    elif kind == 'sell':
        context.recent_purchases.discard(payload)
        if sold and sold['star'] == 1:
            context.recent_sales.add(sold['serial'])
    context.visited.add(_prep_signature(cmd))
    if kind == 'lock':
        context.termination = 'lock'
    elif len(context.executed) >= MAX_PREP_ACTIONS:
        context.termination = 'action_limit'
    return True


def finish_prep(match, cid, strength):
    deploy_best_board(match, cid)
    for unit in match.board_units(cid):
        role = UNIT_CATALOG[unit['serial']]['role']
        stance = (
            'aggressive'
            if role == 'assassin'
            else 'defensive'
            if role in ('ranged', 'support', 'summoner')
            else 'balanced'
        )
        match.set_stance(cid, unit['id'], stance)
    match.auto_arrange(cid)
    if strength >= 35:
        optimize_formation(match, cid, strength)


def run_planned_prep(match, cid):
    from autochess.autochess_ai import pick_augment_for_commander

    cmd = match.commanders[cid]
    config = {
        **getattr(match, 'ai_config', {}),
        **getattr(match, '_commander_configs', {}).get(cid, {}),
    }
    profile = dict(cmd.get('ai_profile') or {})
    profile.setdefault('style', cmd.get('personality', 'balanced'))
    if config.get('style', 'balanced') != 'balanced':
        profile['style'] = config['style']
    strength = config.get('strength')
    tier_default = (
        TIER_STRENGTH.get(getattr(match, 'ranked_tier', ''), 60) if match.mode == 'ranked' else 60
    )
    profile['strength'] = profile.get('strength', tier_default) if strength is None else strength
    profile['strength'] = calibrated_strength(
        config.get('calibration_path'),
        match.ruleset,
        profile['strength'],
        config,
        match.mode,
        match.arena_preset,
    )
    started = time.perf_counter()
    if cmd.get('pending_augments'):
        # Local deterministic policy RNG cannot perturb future shop rolls.
        rng = random.Random(policy_seed(commander_observation(match, cid), 'augment'))
        selected = pick_augment_for_commander(
            dict(cmd, ai_profile=profile), cmd['pending_augments'], rng=rng
        )
        if selected:
            match.pick_augment(cid, selected)
    budget_ms = config.get('commander_ms', 200)
    deadline = started + budget_ms / 1000 if budget_ms > 0 else None
    context = PrepContext.start(commander_observation(match, cid), deadline)
    decisions = []
    while not context.termination:
        if context.expired():
            context.termination = 'budget'
            break
        observation = commander_observation(match, cid)
        decision = choose_commander_action(
            observation, profile, config, context=context, include_features=False
        )
        action = tuple(decision['action'])
        reverse_sale = action[0] == 'sell' and action[1] in context.recent_purchases
        success = execute_prep_action(match, cid, action, context)
        decisions.append(
            dict(
                {k: v for k, v in decision.items() if k != 'rows'},
                success=success,
                reverse_sale=reverse_sale,
            )
        )
        if decision['search_incomplete'] or (context.expired() and not context.termination):
            context.termination = 'budget'
    finish_prep(match, cid, profile['strength'])
    if not hasattr(match, '_ai_diagnostics'):
        match._ai_diagnostics = {}
    match._ai_diagnostics[cid] = dict(
        version=AI_VERSION,
        strength=profile['strength'],
        actions=decisions,
        termination=context.termination,
        unfinished_plan=bool(
            decisions
            and (
                decisions[-1]['search_incomplete']
                or (
                    context.termination in ('budget', 'action_limit')
                    and decisions[-1]['plan_length'] > 1
                )
            )
        ),
        board_after_prep=[(u['serial'], u['star']) for u in match.board_units(cid)],
        elapsed_ms=(time.perf_counter() - started) * 1000,
    )
