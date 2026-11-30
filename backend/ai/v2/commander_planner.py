"""Fair, observable-state commander planning, independent of combat difficulty."""

import copy
import math
import random
import time
from collections import Counter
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
    counts = Counter((u['serial'], u['star']) for u in units)
    option = sum(
        min(3.0, unit_power(u['serial'], u['star'], ruleset) * 0.035)
        for u in reserve
        if counts[(u['serial'], u['star'])] >= 2
    )
    return board_value(board, ruleset, augments), option, len(reserve)


def state_value(observation, state=None):
    state = state or observation['own']
    ruleset = observation['ruleset']
    power, option, reserve_count = _roster_value(
        tuple(sorted((u['serial'], u['star']) for u in state['units'])),
        population(state, ruleset),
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
    economy = gold * 0.48 + min(state.get('max_interest') or 5, gold // 10) * horizon * 0.65
    economy += state['xp'] * 0.5 + (state['level'] - 1) * 3.0
    return combat + economy + option - max(0, reserve_count - 4) * 0.45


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
    if not s.get('shop_locked'):
        actions.append(('lock', None))
    if include_sales:
        board = select_board(s['units'], cap, ruleset, s['augments'], visits=24)
        deployed = {u['id'] for u in board}
        for u in s['units']:
            if u['id'] not in deployed:
                actions.append(('sell', u['id']))
    return actions


def sample_shop(observation, state, rng):
    """Belief pool from initial public counts minus *observed* holdings only."""
    ruleset = observation['ruleset']
    counts = POOL_COUNTS_8P if observation['mode'] == 'ranked' else POOL_COUNTS
    pool = {s: counts[get_unit_cost(s, ruleset)] for s in UNIT_CATALOG}
    for units in [state['units']] + [o['units'] for o in observation['opponents']]:
        for u in units:
            pool[u['serial']] = max(0, pool[u['serial']] - 3 ** (u['star'] - 1))
    odds = get_level_table(ruleset)[state['level']]['odds']
    if 'aug_reroll' in state['augments']:
        from autochess.autochess_match import AutoChessMatch

        odds = AutoChessMatch._apply_reroll_odds_boost(odds, state['level'], ruleset)
    result = []
    for _ in range(len(state['shop'])):
        serials = [
            s for s, n in pool.items() if n > 0 and odds.get(get_unit_cost(s, ruleset), 0) > 0
        ]
        if not serials:
            result.append(None)
            continue
        costs = sorted({get_unit_cost(s, ruleset) for s in serials})
        cost = rng.choices(costs, [odds[c] for c in costs])[0]
        options = [s for s in serials if get_unit_cost(s, ruleset) == cost]
        serial = rng.choices(options, [pool[s] for s in options])[0]
        pool[serial] -= 1
        result.append(dict(serial=serial, bought=False))
    return result


def preview_action(observation, action, seed=0, state=None):
    s = copy.deepcopy(state or observation['own'])
    kind, payload = action
    ruleset = observation['ruleset']
    if kind == 'buy':
        offer = s['shop'][payload]
        serial = offer['serial']
        s['gold'] -= get_unit_cost(serial, ruleset)
        offer['bought'] = True
        s['units'].append(
            dict(id=f'preview_{len(s["units"])}_{payload}', serial=serial, star=1, location='bench')
        )
        for star in (1, 2):
            group = [u for u in s['units'] if u['serial'] == serial and u['star'] == star]
            if len(group) >= 3:
                group[0]['star'] += 1
                removed = {u['id'] for u in group[1:3]}
                s['units'] = [u for u in s['units'] if u['id'] not in removed]
    elif kind == 'sell':
        u = next(u for u in s['units'] if u['id'] == payload)
        cost = get_unit_cost(u['serial'], ruleset)
        s['gold'] += cost if u['star'] == 1 else max(cost, round(cost * 3 ** (u['star'] - 1) * 0.7))
        s['units'].remove(u)
    elif kind == 'xp':
        s['gold'] -= 4
        s['xp'] += 4
        levels = get_level_table(ruleset)
        while s['level'] < max(levels) and s['xp'] >= levels[s['level']]['xp_to_next']:
            s['xp'] -= levels[s['level']]['xp_to_next']
            s['level'] += 1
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


def next_round_value(observation, state, seed):
    """Observable-state, mean-field one-round forecast, not a hidden-state fork."""
    # Forecast changes scalar economy/health fields and can replace the shop.
    # Roster and publicly observed opponents are only read at this depth.
    s = dict(state)
    future = dict(observation, own=s, round=observation['round'] + 1)
    ruleset = observation['ruleset']
    cap = population(s, ruleset)
    board = select_board(s['units'], cap, ruleset, s['augments'], visits=24)
    power = board_value(board, ruleset, s['augments'])
    opponents = [
        board_value(o['units'], ruleset, o['augments'])
        for o in observation['opponents']
        if o['units']
    ]
    if opponents:
        loss_probability = sum(
            1 / (1 + math.exp(max(-30, min(30, (power - p) / 15)))) for p in opponents
        ) / len(opponents)
        expected_loss = loss_probability * (3 + observation['round'] // 2 + max(1, cap // 2))
        s['hp'] = max(0.0, s['hp'] - expected_loss)
    if s['hp'] <= 0:
        return -1000.0
    streak = abs(s.get('streak') or 0)
    s['gold'] += min(8, 5 + future['round'] // 3) + min(s.get('max_interest') or 5, s['gold'] // 10)
    s['gold'] += 3 if streak >= 5 else 2 if streak >= 3 else 1 if streak >= 2 else 0
    levels = get_level_table(ruleset)
    s['xp'] += 2
    while s['level'] < max(levels) and s['xp'] >= levels[s['level']]['xp_to_next']:
        s['xp'] -= levels[s['level']]['xp_to_next']
        s['level'] += 1
    if not s.get('shop_locked'):
        s['shop'] = sample_shop(future, s, random.Random(seed))
    s['shop_locked'] = False
    return max(
        (
            state_value(future, preview_action(future, action, seed, s))
            for action in candidate_actions(future, include_sales=False)
            if action[0] in ('buy', 'xp', 'end')
        ),
        default=state_value(future),
    )


def choose_commander_action(observation, profile, config=None, excluded=()):
    config = config or {}
    started = time.perf_counter()
    strength = float(profile.get('strength', 50))
    actions = [a for a in candidate_actions(observation) if tuple(a) not in excluded]
    seed = policy_seed(observation, 'commander')
    before = state_value(observation)
    rows = []
    style = profile.get('style', config.get('style', 'balanced'))
    for action in actions:
        state = preview_action(observation, action, seed)
        value = state_value(observation, state)
        # Every root uses the same sampled future; two-step continuation finds
        # XP->buy, pair->merge and sell->purchase without clairvoyance.
        if action[0] not in ('end', 'lock'):
            continuations = candidate_actions(observation, state)
            continuation = max(
                (
                    state_value(observation, preview_action(observation, a, seed + 1, state))
                    for a in continuations
                    if a[0] not in ('reroll', 'lock')
                ),
                default=value,
            )
            value = max(value, continuation)
        if action[0] == 'reroll':
            # Average multiple worlds; never select a different root per world.
            values = []
            for sample in range(3):
                rolled = preview_action(observation, action, seed + sample)
                values.append(
                    max(
                        (
                            state_value(
                                observation, preview_action(observation, a, seed + sample, rolled)
                            )
                            for a in candidate_actions(observation, rolled, include_sales=False)
                            if a[0] in ('buy', 'end')
                        ),
                        default=before,
                    )
                )
            value = sum(values) / len(values) - 0.4
        if action[0] == 'lock':
            value -= 0.5
        # Identical future sampling across roots, averaged before root selection.
        # Long-horizon terminal value is subsequently learned by PPO.
        forecast = (
            sum(next_round_value(observation, state, seed + 500 + sample) for sample in range(2))
            / 2
        )
        value = 0.8 * value + 0.2 * forecast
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
        rows.append(
            dict(
                action=action,
                score=value,
                features=commander_features(observation, action, value - before),
            )
        )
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
    excluded = set()
    decisions = []
    for _ in range(MAX_PREP_ACTIONS):
        observation = commander_observation(match, cid)
        decision = choose_commander_action(observation, profile, config, excluded)
        action = tuple(decision['action'])
        decisions.append({k: v for k, v in decision.items() if k != 'rows'})
        if action[0] == 'end':
            break
        if not apply_commander_action(match, cid, action):
            excluded.add(action)
        else:
            excluded.clear()
            if action[0] == 'lock':
                break
        budget_ms = config.get('commander_ms', 200)
        if budget_ms > 0 and (time.perf_counter() - started) * 1000 >= budget_ms:
            break
    deploy_best_board(match, cid)
    for unit in match.board_units(cid):
        role = UNIT_CATALOG[unit['serial']]['role']
        match.set_stance(
            cid,
            unit['id'],
            'aggressive'
            if role == 'assassin'
            else 'defensive'
            if role in ('ranged', 'support', 'summoner')
            else 'balanced',
        )
    match.auto_arrange(cid)
    if profile['strength'] >= 35:
        optimize_formation(match, cid, profile['strength'])
    if not hasattr(match, '_ai_diagnostics'):
        match._ai_diagnostics = {}
    match._ai_diagnostics[cid] = dict(
        version=AI_VERSION,
        strength=profile['strength'],
        actions=decisions,
        elapsed_ms=(time.perf_counter() - started) * 1000,
    )
