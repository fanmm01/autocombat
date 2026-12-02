"""Shared battle candidates and bounded, sampled action-sequence search."""

import math
import time

from ai.ai_policy import (
    BattleAction,
    Decision,
    battle_observation,
    fork_for_simulation,
    policy_seed,
    step,
)
from ai.v2.ai_model import FEATURE_SIZE, load_model, predict


def _engagement_factor(engine, uid, char, entry, enemies):
    """How much of a unit's current output can actually reach the enemy."""
    coord = entry.get('coord')
    if not coord:
        return 1.0
    from combat.grid_nav import parse_coord, grid_dist

    if not parse_coord(coord):
        return 1.0
    nearest, distance = None, None
    for enemy in enemies:
        enemy_coord = enemy.get('coord')
        if not enemy_coord:
            continue
        current = grid_dist(coord, enemy_coord)
        if current is None or current >= 999:
            continue
        if distance is None or current < distance:
            nearest, distance = enemy, current
    if nearest is None or distance is None:
        return 1.0
    profile = engine._y14_attack_profile(uid)
    if profile:
        attack_range = max(1, int(profile[1]))
    else:
        name, _ = engine._get_attack_skill(uid, char)
        attack_range = max(1, int(engine._get_attack_range(skill_name=name, uid=uid)))
    if distance <= attack_range:
        return 1.0
    if engine._can_cast_active_skill(uid):
        from ai.legacy.ai_tactics import _spell_effects, _spell_mp_cost, _spell_offensive_range

        spells = char.spells or engine.load_spells(uid) or []
        mp = char.get_attr('魔力', 0) or 0
        for spell in spells:
            index = spell.get('index')
            if index is None or engine._get_cooldown(uid, index) > 0:
                continue
            if _spell_mp_cost(spell) > mp:
                continue
            if not any(effect.get('type') == 1 for effect in _spell_effects(spell)):
                continue
            try:
                attack_range = max(attack_range, int(_spell_offensive_range(engine, uid, spell)))
            except (TypeError, ValueError, KeyError):
                continue
    if distance <= attack_range:
        return 1.0
    if not engine._can_reach_attack_range(uid, nearest['userId'], attack_range):
        return 0.5
    return max(0.5, 1.0 - 0.08 * (distance - attack_range))


def combat_value(engine, team):
    from combat.battle_engine import avg_damage

    result = getattr(engine, '_battle_result', None)
    if result and result.get('winner'):
        return 1000.0 if result['winner'] == team else -1000.0
    shields_by_uid = {}
    for effect in engine._get_effects():
        if effect.get('type') == 'shield' and effect.get('remainingRounds', 0) != 0:
            target = engine._resolve_uid(effect.get('targetUserId', ''))
            shields_by_uid[target] = shields_by_uid.get(target, 0) + effect.get('value', 0)
    entries = list(engine._battle_unit_entries())
    is_melee = bool(getattr(engine, '_is_melee_battle', False))
    team_totals = {} if is_melee else None
    value = 0.0
    for entry in entries:
        uid = entry['userId']
        hp = max(0, engine._get_combat_hp(uid) or 0)
        char = engine.get_char(uid)
        if hp <= 0 or not char:
            continue
        mp = char.get_attr('魔力', 0) or 0
        name, skill = engine._get_attack_skill(uid, char)
        skill = engine._apply_buff_skill_mod(uid, skill, name)
        damage = (
            avg_damage(engine._get_damage_dice(uid, name)) or 0
        ) * engine._get_buff_dmg_dice_mult(uid)
        damage += sum(
            avg_damage(e.get('auxVal', '0')) or 0
            for e in engine._get_active_buffs(uid)
            if e.get('auxType') == '伤害骰加值'
        )
        power = 8.0 + min(100, skill) * 0.08 + damage * min(1, skill / 100)
        power *= min(1.0, hp / max(1, char.get_attr('体力上限', hp)))
        if engine._has_status(uid, '击晕'):
            power *= 0.15
        shields = shields_by_uid.get(engine._resolve_uid(uid), 0)
        base_power = power
        base_magnitude = hp + base_power + mp * 0.12 + min(hp, shields) * 0.6
        if entry.get('isSummon'):
            magnitude = base_magnitude
        else:
            actions = engine._get_my_actions(uid) or {}
            active = max(0, int(actions.get('主动', 0) or 0))
            extra = max(0, int(actions.get('附加', 0) or 0))
            tempo = min(1.0, 0.8 + 0.1 * min(2, active) + 0.05 * min(2, extra))
            enemies = [other for other in entries if other.get('team') != entry.get('team')]
            engagement = _engagement_factor(engine, uid, char, entry, enemies)
            magnitude = hp + base_power * tempo * engagement + mp * 0.12 + min(hp, shields) * 0.6
            limit = base_magnitude * 0.3
            magnitude = base_magnitude + max(-limit, min(limit, magnitude - base_magnitude))
        if entry.get('isSummon'):
            magnitude *= 0.55
        if is_melee:
            et = entry.get('team', 'Y')
            team_totals[et] = team_totals.get(et, 0.0) + magnitude
        else:
            value += magnitude if entry.get('team') == team else -magnitude
    if is_melee:
        own = team_totals.get(team, 0.0)
        opps = [v for t, v in team_totals.items() if t != team and v > 0.0]
        if not opps:
            return own + 500.0
        max_opp = max(opps)
        avg_opp = sum(opps) / len(opps)
        alive_teams = len(opps) + (1 if own > 0.0 else 0)
        return own - 0.65 * max_opp - 0.35 * avg_opp - 12.0 * max(0, alive_teams - 2)
    return value


def combat_features(engine, uid, action, score=0.0):
    observation = battle_observation(engine, uid)
    allies = [e for e in observation['units'] if e['team'] == observation['team']]
    enemies = [e for e in observation['units'] if e['team'] != observation['team']]
    me = next((e for e in allies if engine._resolve_uid(e['uid']) == engine._resolve_uid(uid)), {})
    target = next((e for e in observation['units'] if e['uid'] == action.target_id), {})
    attrs = me.get('attrs', {})
    acts = observation['actions']
    cmd = action.command
    features = [
        1.0,
        math.tanh(score / 150.0),
        me.get('hp', 0) / max(1, attrs.get('体力上限', 1)),
        attrs.get('魔力', 0) / max(1, attrs.get('魔力上限', 1)),
        len(allies) / 10,
        len(enemies) / 10,
        sum(e['hp'] for e in allies) / 200,
        sum(e['hp'] for e in enemies) / 200,
        acts.get('主动', 0) / 4,
        acts.get('附加', 0) / 4,
        observation['round'] / 22,
        float(engine.autochess_mode)
        * (2 if getattr(engine, '_ai_ruleset', 'standard') == 'half_hs' else 1),
        float(cmd == '.s0'),
        float(cmd.startswith('.a m ')),
        float(cmd.startswith('.a eat') or cmd.startswith('.a give')),
        float(action.skill_id is not None),
        float(action.slot == '附加'),
        float(cmd == '.i end'),
        target.get('hp', 0) / 50,
        float(target.get('summon', False)),
        float(target.get('team') == observation['team']),
        combat_value(engine, observation['team']) / 300,
        sum(len(e.get('effects', [])) for e in allies) / 20,
        sum(len(e.get('effects', [])) for e in enemies) / 20,
        len(observation['spells']) / 8,
        sum(s['cooldown'] > 0 for s in observation['spells']) / 8,
    ]
    from ai.legacy.ai_tactics import _spell_mp_cost, _estimate_spell_damage
    from combat.battle_engine import avg_damage
    from combat.grid_nav import parse_coord, grid_dist

    char = engine.get_char(uid)
    spells = char.spells or engine.load_spells(uid) if char else []
    spell = next(
        (s for s in spells if action.skill_id and s.get('skill_id') == action.skill_id), None
    )
    effects = spell.get('effects', []) if spell else []
    if spell:
        expected_damage = _estimate_spell_damage(engine, uid, spell, action.target_id or uid)[0]
    else:
        skill, _ = engine._get_attack_skill(uid, char)
        expected_damage = avg_damage(engine._get_damage_dice(uid, skill)) if cmd == '.s0' else 0.0
    own_coord, target_coord = me.get('coord') or '', target.get('coord') or ''
    own_xy, target_xy = parse_coord(own_coord) or (0, 0), parse_coord(target_coord) or (0, 0)
    serial = str(getattr(char, 'serial', '')).removeprefix('Y')
    target_serial = str(target.get('serial', '')).removeprefix('Y')
    resource = engine._y16_resource_state(uid) if engine._is_y16(uid) else (0, 0)
    features.extend(
        [
            int(serial) / 20 if serial.isdigit() else 0.0,
            getattr(char, 'phase', 1) / 3,
            _spell_mp_cost(spell) / 20 if spell else 0.0,
            (expected_damage or 0) / 50,
            float(any(e.get('type') in (2, 18, 19) or e.get('回复hp') for e in effects)),
            float(any(e.get('type') == 5 for e in effects)),
            float(
                any(
                    e.get('type') == 11
                    or (e.get('type') == 4 and str(e.get('客体')) in ('5', '124'))
                    for e in effects
                )
            ),
            float(
                any(
                    e.get('type') in (3, 4) and str(e.get('客体')) not in ('5', '124')
                    for e in effects
                )
            ),
            (spell.get('index', 0) / 30 if spell else 0.0),
            grid_dist(own_coord, target_coord) / 20 if own_coord and target_coord else 0.0,
            target.get('hp', 0) / max(1, target.get('attrs', {}).get('体力上限', 1)),
            engine._get_blood(uid) / 1000 if engine._is_y17(uid) else 0.0,
            resource[0] / 2,
            resource[1] / 10,
            float(engine._can_cast_active_skill(uid)),
            float(engine._can_basic_attack(uid)),
            float(engine._resolve_uid(uid) in getattr(engine, '_moved_this_turn', set())),
            own_xy[0] / 20,
            own_xy[1] / 20,
            target_xy[0] / 20,
            target_xy[1] / 20,
            int(target_serial) / 20 if target_serial.isdigit() else 0.0,
        ]
    )
    return [max(-10.0, min(10.0, float(x))) for x in features] + [0.0] * (
        FEATURE_SIZE - len(features)
    )


def legal_actions(engine, uid, limit=16):
    """Generate candidates using shared preflights; step remains authoritative."""
    from ai.legacy.ai_tactics import _decide_tactical_heuristic

    cmd, reason = _decide_tactical_heuristic(engine, uid, include_alternatives=True)
    pending = getattr(engine, '_autochess_pending_target', None) or {}
    selected = BattleAction.from_command(engine, uid, cmd, pending.get('target'))
    rows = [
        (float(s), BattleAction.from_command(engine, uid, c, t), r)
        for s, c, t, r in getattr(engine, '_ai_candidates', [])
    ]
    if not any(a == selected for _, a, _ in rows):
        rows.append((max((s for s, _, _ in rows), default=0.0) + 1.0, selected, reason))
    # Include a finite set of combinations the greedy movement rule would skip.
    if engine._get_my_actions(uid).get('附加', 0) > 0 and engine._resolve_uid(uid) not in getattr(
        engine, '_moved_this_turn', set()
    ):
        from ai.legacy.ai_tactics import plan_best_move

        coord, gain, why = plan_best_move(engine, uid)
        if coord:
            rows.append((gain, BattleAction.from_command(engine, uid, f'.a m {coord}'), why))
    unique = {}
    failed = getattr(engine, '_ai_failed_commands', set())
    for score, action, why in rows:
        key = (action.command, action.target_id)
        if action.command not in failed and (key not in unique or score > unique[key][0]):
            unique[key] = (score, action, why)
    # The greedy engine's choice is also the first offline candidate. Keep
    # optional moves available for search without overriding that choice.
    return sorted(
        unique.values(), key=lambda r: (r[1] != selected, -r[0], r[1].command, r[1].target_id or '')
    )[:limit]


def choose_combat_action(engine, uid, config=None):
    config = config or getattr(engine, '_ai_config', {})
    started = time.perf_counter()
    policy = config.get('combat_policy', 'heuristic-v2')
    if getattr(engine, '_is_melee_battle', False) and policy == 'network-v2':
        # 2-team network weights are not trained for 3/5-team FFA; use Max^n search instead.
        policy = 'search-v2'
    rows = legal_actions(engine, uid)
    if not rows:
        return Decision(BattleAction('.i end'), reason='无可执行动作', policy=policy)
    best_score, best_action, reason = rows[0]
    simulations = 0
    model_error = ''
    if policy == 'network-v2':
        try:
            model = load_model(
                config.get('combat_model_path') or config.get('model_path'),
                'autochess' if engine.autochess_mode else 'classic',
                getattr(engine, '_ai_ruleset', 'standard') if engine.autochess_mode else None,
            )
            if model:
                best_score, best_action, reason = max(
                    (
                        (predict(model, combat_features(engine, uid, a, s)), a, r)
                        for s, a, r in rows
                    ),
                    key=lambda r: r[0],
                )
            else:
                model_error = '模型未配置，使用启发式'
        except (OSError, ValueError, KeyError, TypeError) as exc:
            model_error = f'模型不可用，使用启发式: {exc}'
    elif policy == 'search-v2' and len(rows) > 1 and not getattr(engine, '_ai_simulating', False):
        node_limit = config.get('search_nodes', 0)
        deadline = float('inf') if node_limit else started + config.get('search_ms', 20.0) / 1000
        seed = policy_seed(battle_observation(engine, uid), 'combat')
        team = engine._battle_team_of(uid)
        # Round-robin samples ensure every root is evaluated before a repeat.
        totals = [0.0] * len(rows)
        root_count = min(4, len(rows), node_limit or 4)
        sample_count = min(2, node_limit // root_count) if node_limit else 2
        root_nodes = node_limit // (root_count * sample_count) if node_limit else 512
        complete_totals, complete_count = None, 0
        for sample in range(sample_count):
            for idx, (_, action, _) in enumerate(rows[:root_count]):
                if time.perf_counter() >= deadline:
                    break
                root_deadline = time.perf_counter() + max(0, deadline - time.perf_counter()) / (
                    root_count - idx
                )
                expanded_nodes = 1
                fork = fork_for_simulation(engine, seed + sample)
                result = step(fork, uid, action)
                if result is not None and not getattr(result, 'committed', True):
                    totals[idx] -= 1000.0
                    continue
                # Beam of width 3 for remaining actions, depth 2.
                beam = [(None, fork)]
                for depth in range(2):
                    expanded = []
                    for node_value, node in beam:
                        state = node._get_state() or {}
                        initiative = node._get_initiative()
                        active = (
                            initiative[state.get('activeIndex', 0) % len(initiative)]['userId']
                            if initiative
                            else None
                        )
                        if (
                            not active
                            or node._resolve_uid(active) != node._resolve_uid(uid)
                            or node._get_my_actions(uid).get('主动', 0) <= 0
                            or getattr(node, '_battle_result', None)
                        ):
                            expanded.append(
                                (
                                    combat_value(node, team) if node_value is None else node_value,
                                    node,
                                )
                            )
                            continue
                        for _, nxt, _ in legal_actions(node, uid, limit=3):
                            if time.perf_counter() >= root_deadline or expanded_nodes >= root_nodes:
                                break
                            child = fork_for_simulation(node, seed + sample + 97 * (depth + 1))
                            expanded_nodes += 1
                            outcome = step(child, uid, nxt)
                            if outcome is None or getattr(outcome, 'committed', True):
                                expanded.append((combat_value(child, team), child))
                    if not expanded:
                        break
                    beam = sorted(expanded, key=lambda n: n[0], reverse=True)[:3]
                value, best_node = beam[0]
                if value is None:
                    value = combat_value(best_node, team)
                # Check the next actual enemy activation when the initiative
                # reaches it; never grant an out-of-turn attack to an enemy.
                if (
                    time.perf_counter() < root_deadline
                    and expanded_nodes < root_nodes
                    and not getattr(best_node, '_battle_result', None)
                ):
                    state = best_node._get_state() or {}
                    initiative = best_node._get_initiative()
                    active = (
                        initiative[state.get('activeIndex', 0) % len(initiative)]
                        if initiative
                        else None
                    )
                    if active and best_node._resolve_uid(
                        active['userId']
                    ) == best_node._resolve_uid(uid):
                        best_node._end_turn(uid)
                    state = best_node._get_state() or {}
                    initiative = best_node._get_initiative()
                    active = (
                        initiative[state.get('activeIndex', 0) % len(initiative)]
                        if initiative
                        else None
                    )
                    if active and active.get('team') != team and not active.get('isSummon'):
                        active_team = active.get('team')
                        is_melee = bool(getattr(best_node, '_is_melee_battle', False))
                        responses = []
                        for _, response, _ in legal_actions(best_node, active['userId'], limit=2):
                            if time.perf_counter() >= root_deadline or expanded_nodes >= root_nodes:
                                break
                            child = fork_for_simulation(best_node, seed + sample + 997)
                            expanded_nodes += 1
                            outcome = step(child, active['userId'], response)
                            if outcome is None or getattr(outcome, 'committed', True):
                                if is_melee:
                                    responses.append((combat_value(child, active_team), combat_value(child, team)))
                                else:
                                    responses.append(combat_value(child, team))
                        if responses:
                            if is_melee:
                                # Max^n rational reply: opponent picks best move for itself, we read our value.
                                value = max(responses, key=lambda pair: pair[0])[1]
                            else:
                                value = min(responses)
                totals[idx] += value
                simulations += 1
            else:
                complete_totals, complete_count = list(totals), sample + 1
                continue
            break
        # A partially visited root set is not a fair comparison. Keep fallback.
        if complete_totals is not None:
            idx = max(range(root_count), key=lambda i: complete_totals[i] / complete_count)
            best_score, best_action, reason = (
                complete_totals[idx] / complete_count,
                rows[idx][1],
                rows[idx][2],
            )
    engine._set_autochess_pending_target(uid, best_action.target_id)
    decision = Decision(
        best_action,
        best_score,
        model_error or reason,
        len(rows),
        simulations,
        (time.perf_counter() - started) * 1000,
        policy,
    )
    engine._last_ai_decision = decision.to_dict()
    engine._last_ai_reason = decision.reason
    return decision
