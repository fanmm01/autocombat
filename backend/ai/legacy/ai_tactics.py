"""Spatial/tactical candidates for Auto-Chess and opt-in classic v2 policies.

Classic legacy controllers keep their Q-table/rule path (Y18/Y19 retain their
existing dedicated tactics). Structured v2 policies can share these candidates.

NOTE: Kept compatible with scripts/merge_backend.py (top-level unaliased
imports from grid_nav, arena_presets, battle_engine only).
"""

from infrastructure.project_paths import SOURCE_ROOT, PROJECT_ROOT, model_path

import json
import os
import random

from combat.grid_nav import parse_coord, format_coord, grid_dist, terrain_type, compute_navigation
from combat.arena_presets import row_band, is_in_deploy_zone
from combat.battle_engine import has_timing, avg_damage


DEFAULT_TACTICS_WEIGHTS = {
    'kill_bonus': 95.0,
    'dmg_weight': 3.2,
    'low_hp_focus': 28.0,
    'support_heal_weight': 46.0,
    'buff_weight': 26.0,
    'summon_weight': 38.0,
    'cc_weight': 32.0,
    'zone_weight': 28.0,
    'cover_bonus': 14.0,
    'leyline_bonus': 13.0,
    'hazard_penalty': 24.0,
    'threat_penalty': 16.0,
    'escort_bonus': 9.0,
    'move_threshold': 4.0,
    # v2-only target valuation. Legacy keeps the old score path unchanged.
    'threat_weight': 0.35,
    'lethal_bonus': 60.0,
    'support_kill_bonus': 18.0,
    'cc_threat_weight': 8.0,
    'heal_threat_weight': 0.4,
}

STANCE_WEIGHTS = {
    'aggressive': {
        'threat_mult': 0.45,
        'cover_mult': 0.55,
        'advance_mult': 1.45,
        'heal_mult': 0.75,
    },
    'balanced': {
        'threat_mult': 1.0,
        'cover_mult': 1.0,
        'advance_mult': 1.0,
        'heal_mult': 1.0,
    },
    'defensive': {
        'threat_mult': 1.55,
        'cover_mult': 1.45,
        'advance_mult': 0.65,
        'heal_mult': 1.35,
    },
}

_WEIGHTS_CACHE = None


def load_tactics_weights(path=None):
    """Load trained tactical weights JSON if available, else return defaults."""
    global _WEIGHTS_CACHE
    if path is None and _WEIGHTS_CACHE is not None:
        return dict(_WEIGHTS_CACHE)
    weights = dict(DEFAULT_TACTICS_WEIGHTS)
    candidate = path
    if candidate is None:
        base_dir = str(SOURCE_ROOT) if '__file__' in globals() else os.getcwd()
        candidate = str(model_path(base_dir, 'ai_weights_autochess.json'))
    try:
        if candidate and os.path.isfile(candidate):
            with open(candidate, 'r', encoding='utf-8') as f:
                data = json.load(f)
            if isinstance(data, dict):
                src = data.get('weights', data)
                if isinstance(src, dict):
                    for k, v in src.items():
                        if k in weights and isinstance(v, (int, float)):
                            weights[k] = float(v)
    except Exception:
        pass
    if path is None:
        _WEIGHTS_CACHE = dict(weights)
    return weights


def _reset_weights_cache():
    global _WEIGHTS_CACHE
    _WEIGHTS_CACHE = None


def _get_unit_stance(engine, uid):
    stances = getattr(engine, '_unit_stances', None) or {}
    base = engine._resolve_uid(uid)
    st = stances.get(base) or stances.get(uid) or 'balanced'
    return st if st in STANCE_WEIGHTS else 'balanced'


def _spell_effects(spell):
    return spell.get('effects') or []


def _spell_mp_cost(spell, *, maximum=False):
    raw = spell.get('消耗MP', spell.get('消耗mp', spell.get('MP消耗', 0)))
    if isinstance(raw, (int, float)):
        return max(0, int(raw))
    try:
        return max(0, int(str(raw).strip()))
    except (TypeError, ValueError):
        from combat.battle_engine import max_damage
        estimate = max_damage(str(raw)) if maximum else avg_damage(str(raw))
        return max(0, int(estimate or 0))


def classify_role(char, spells=None):
    """Classify unit into one of: tank / bruiser / assassin / ranged / support / summoner."""
    if char is None:
        return 'bruiser'
    if getattr(char, 'serial', '') in ('Y18', 'Y19'):
        return 'summoner' if char.serial == 'Y18' else 'assassin'
    if getattr(char, 'serial', '') == 'Y17':
        return 'bruiser'
    if spells is None:
        spells = getattr(char, 'spells', None) or []
    hp = char.get_attr('体力上限', char.get_attr('体力', 10))
    can_block = bool(char.get_attr('可格挡', 0))
    flying = bool(char.get_attr('飞行', 0))
    mov = char.get_attr('MOV', char.get_attr('行动力', 8))
    bn, bv = char.get_best_melee()

    summon_cnt = 0
    heal_cnt = 0
    buff_cnt = 0
    dmg_cnt = 0
    max_dmg_range = 2
    for s in spells:
        if not has_timing(s.get('时机', '2'), '2') and not has_timing(s.get('时机', '2'), '3'):
            continue
        for e in _spell_effects(s):
            et = e.get('type')
            if et == 5:
                summon_cnt += 1
            elif et in (2, 6, 18, 19) or (et == 8 and e.get('回复hp')):
                heal_cnt += 1
            elif et == 4:
                if str(e.get('客体', 4)) in ('5', '124'):
                    dmg_cnt += 1
                else:
                    buff_cnt += 1
            elif et == 1:
                dmg_cnt += 1
                sname = str(s.get('name', ''))
                r = int(e.get('射程', 2) or 2)
                if sname == '火焰附魔':
                    r = 2
                elif r >= 90 and not e.get('全局射程'):
                    r = 8
                max_dmg_range = max(max_dmg_range, r)
            elif et == 8 and e.get('每回合伤害骰'):
                dmg_cnt += 1
                max_dmg_range = max(max_dmg_range, int(e.get('射程', 4) or 4))

    has_ranged_basic = ('射' in str(bn) or '弓' in str(bn) or max_dmg_range >= 4)
    pure_dmg_cnt = sum(
        1 for s in spells
        if (has_timing(s.get('时机', '2'), '2') or has_timing(s.get('时机', '2'), '3'))
        and any(e.get('type') == 1 or (e.get('type') == 8 and e.get('每回合伤害骰')) for e in _spell_effects(s))
    )
    if can_block or (hp >= 22 and not has_ranged_basic and dmg_cnt <= 1):
        return 'tank'
    if summon_cnt >= 1 and pure_dmg_cnt <= 1 and bv < 65:
        return 'summoner'
    if (heal_cnt + buff_cnt >= 1 and pure_dmg_cnt == 0) or (heal_cnt + buff_cnt >= max(2, dmg_cnt + 1) and bv < 65):
        return 'support'
    if (flying or mov >= 10) and not has_ranged_basic:
        return 'assassin'
    if has_ranged_basic:
        return 'ranged'
    return 'bruiser'


def plan_formation(team_code, units, map_data, stances=None):
    """Auto-assign conflict-free starting coordinates within team deploy zone.

    ``units`` is a sequence of dicts or objects with ``uid`` (or ``instance_id`` /
    ``unit_id``), ``char`` (optional Character), ``spells`` (optional list),
    ``role`` (optional str), and ``stance`` (optional str).
    Returns {uid: coord}.
    """
    if not map_data or not units:
        return {}
    w = int(map_data.get('width', 10) or 10)
    h = int(map_data.get('height', 7) or 7)
    deploy_cols = sorted((map_data.get('deploy_cols') or {}).get(team_code) or (
        list(range(min(3, w))) if team_code == 'Y' else list(range(max(0, w - 3), w))
    ))
    if not deploy_cols:
        return {}

    # Order columns from frontline (nearest opponent) to backline
    cols_front_to_back = list(reversed(deploy_cols)) if team_code == 'Y' else list(deploy_cols)
    mid_row = (h - 1) / 2.0

    def _row_order(flank=False):
        rows = list(range(h))
        if flank:
            return sorted(rows, key=lambda r: (-abs(r - mid_row), r))
        return sorted(rows, key=lambda r: (abs(r - mid_row), r))

    occupied = set()
    legal_cells = {}
    for c in deploy_cols:
        for r in range(h):
            coord = format_coord(c, r)
            if coord and terrain_type(map_data, coord) != 'wall' and is_in_deploy_zone(map_data, team_code, coord):
                legal_cells[(c, r)] = coord

    def _band_cols(pref_band, flank=False):
        if len(cols_front_to_back) == 1:
            return cols_front_to_back
        if len(cols_front_to_back) == 2:
            if pref_band == 'front':
                return [cols_front_to_back[0], cols_front_to_back[1]]
            return [cols_front_to_back[1], cols_front_to_back[0]]
        front_c = cols_front_to_back[0]
        mid_c = cols_front_to_back[1:-1]
        back_c = cols_front_to_back[-1]
        if pref_band == 'front':
            return [front_c] + mid_c + [back_c]
        if pref_band == 'mid':
            return mid_c + [back_c, front_c]
        return [back_c] + list(reversed(mid_c)) + [front_c]

    stances = stances or {}
    parsed_units = []
    for idx, u in enumerate(units):
        if isinstance(u, dict):
            uid = u.get('uid') or u.get('instance_id') or u.get('id') or f'u{idx}'
            char = u.get('char')
            spells = u.get('spells')
            role = u.get('role') or classify_role(char, spells)
            stance = u.get('stance') or stances.get(uid) or 'balanced'
        else:
            uid = str(u)
            role = 'bruiser'
            stance = stances.get(uid) or 'balanced'
        parsed_units.append((uid, role, stance, idx))

    role_priority = {'tank': 0, 'bruiser': 1, 'assassin': 2, 'summoner': 3, 'support': 4, 'ranged': 5}
    parsed_units.sort(key=lambda item: (role_priority.get(item[1], 3), item[3]))

    out = {}
    for uid, role, stance, _ in parsed_units:
        if role in ('tank', 'bruiser'):
            band = 'front'
        elif role == 'assassin':
            band = 'front' if stance != 'defensive' else 'mid'
        elif role == 'summoner':
            band = 'mid'
        else:
            band = 'back'

        if stance == 'aggressive' and band == 'back':
            band = 'mid'
        elif stance == 'defensive' and band == 'mid':
            band = 'back'

        col_order = _band_cols(band)
        flank = (role == 'assassin')
        rows = _row_order(flank=flank)
        # Rank candidates preferring legal cells matching cover (ranged/support) or leyline (casters)
        best = None
        for col_rank, col in enumerate(col_order):
            for row_rank, row in enumerate(rows):
                coord = legal_cells.get((col, row))
                if not coord or coord in occupied:
                    continue
                t = terrain_type(map_data, coord)
                terrain_pref = 0
                if role in ('ranged', 'support', 'summoner') and t == 'cover':
                    terrain_pref = -2
                elif role in ('support', 'ranged', 'summoner') and t == 'leyline':
                    terrain_pref = -1
                cand_key = (col_rank, terrain_pref, row_rank, coord)
                if best is None or cand_key < best[0]:
                    best = (cand_key, coord)
        if best is not None:
            occupied.add(best[1])
            out[uid] = best[1]
    return out


def _estimate_hit_prob(skill_val):
    return max(0.15, min(0.96, float(skill_val or 50) / 100.0))


def _spell_offensive_range(engine, uid, spell):
    dmg_effs = [e for e in _spell_effects(spell) if e.get('type') == 1]
    if dmg_effs:
        return engine._get_attack_range(spell_effect=dmg_effs[0], spell_name=spell.get('name'), uid=uid)
    return engine._get_attack_range(spell_name=spell.get('name'), uid=uid)


def _spell_is_already_active(engine, uid, spell):
    name = spell.get('name', '')
    if not name:
        return False
    base = engine._resolve_uid(uid)
    for e in engine._get_effects():
        if e.get('spellName') == name and e.get('remainingRounds', 0) > 0:
            if e.get('type') in ('buff', 'zone', 'damageModifier') and engine._resolve_uid(e.get('sourceUserId', '')) == base:
                return True
    return False


def _y17_format_cmd(slot_prefix, sn, options=None):
    args = ' '.join(f'{k}={v}' for k, v in (options or {}).items())
    return f'{slot_prefix}s{sn} {args}'.strip()


def _can_cast_spell(engine, uid, spell, my_acts, failed):
    sn = spell.get('index')
    if sn is None:
        return None
    timing = spell.get('时机', '2')
    if engine._is_y17(uid):
        if not engine._can_cast_active_skill(uid):
            return None
        if engine._get_cooldown(uid, sn) > 0:
            return None
        options = engine._y17_ai_options(uid, spell)
        use_add = (
            options.get('mode') != 'throw'
            and has_timing(timing, '3')
            and (not has_timing(timing, '2') or my_acts.get('附加', 0) > 0)
        )
        if use_add:
            if my_acts.get('附加', 0) <= 0:
                return None
            slot_cmd = f'.a s{sn}'
            slot_prefix = '.a '
        else:
            if not (has_timing(timing, '2') or has_timing(timing, '1') or options.get('mode') == 'throw'):
                return None
            if my_acts.get('主动', 0) <= 0:
                return None
            slot_cmd = f'.s{sn}'
            slot_prefix = '.'
        full_cmd = _y17_format_cmd(slot_prefix, sn, options)
        if full_cmd in failed or slot_cmd in failed:
            return None
        if engine._y17_preflight(uid, dict(spell, _blood_options=options), ai=True):
            return None
        return full_cmd

    cmd_main = f'.s{sn}'
    cmd_add = f'.a s{sn}'
    slot_cmd = None
    if has_timing(timing, '2') and my_acts.get('主动', 0) > 0 and cmd_main not in failed:
        slot_cmd = cmd_main
    elif has_timing(timing, '3') and my_acts.get('附加', 0) > 0 and cmd_add not in failed:
        slot_cmd = cmd_add
    else:
        return None

    if not engine._can_cast_active_skill(uid):
        return None
    if engine._get_cooldown(uid, sn) > 0:
        return None
    if engine._ai_spell_preflight(uid, spell):
        return None
    if engine._is_y16(uid) and engine._y16_preflight(uid, spell, check_cost=True):
        return None

    char = engine.get_char(uid)
    if not char:
        return None

    blood_req = int(spell.get('cost_blood_ml', spell.get('消耗血液', 0)) or 0)
    if blood_req > 0 and engine._is_y17(uid) and engine._get_blood(uid) < blood_req:
        return None

    if spell.get('_once_per_battle'):
        ledger = getattr(engine, '_revive_use_ledger', set())
        consumed = getattr(char, '_once_consumed', set())
        once_key = (engine._resolve_uid(uid), sn)
        if once_key in ledger or spell.get('name', '') in consumed:
            return None

    mp = char.get_attr('魔力', 0) or 0
    bound = _spell_mp_cost(spell, maximum=True)
    if bound > 0:
        bound = max(1, int(bound * engine._get_buff_mp_cost_pct(uid)) + engine._get_buff_mp_cost_flat(uid))
    if mp < bound:
        return None

    cost_ct = spell.get('cost_counter_type', '')
    cost_ca = spell.get('cost_counter_amount', 0)
    if cost_ct and cost_ca and engine._get_counter(uid, cost_ct) < cost_ca:
        return None

    effects = _spell_effects(spell)
    if any(e.get('consume_moon') for e in effects):
        my_team = engine._battle_team_of(uid)
        moons = engine._find_summons_by_field(my_team, 'replenish_allies')
        if not moons or (moons[0][1].get_attr('魔力', 0) or 0) <= 0:
            return None

    if effects and all(e.get('type') == 5 for e in effects):
        has_slot = False
        for e in effects:
            tmpl_name = e.get('召唤物模板', '')
            if not tmpl_name:
                has_slot = True
                continue
            tmpl = engine._get_summon_template(tmpl_name) or {}
            if tmpl.get('_meta'):
                if engine._random_summon_candidates(uid, tmpl):
                    has_slot = True
                    break
            else:
                rem, _ = engine._get_summon_quota(uid, tmpl_name)
                if rem is None or rem > 0:
                    has_slot = True
                    break
        if not has_slot:
            return None

    return slot_cmd


def _team_allies(engine, uid):
    il = engine._get_initiative()
    my_team = engine._battle_team_of(uid)
    my_base = engine._resolve_uid(uid)
    seen = set()
    allies = []
    for e in engine._battle_unit_entries():
        if e.get('team') != my_team:
            continue
        base = engine._resolve_uid(e.get('userId', ''))
        if not base or base in seen:
            continue
        seen.add(base)
        hp = engine._get_combat_hp(base) or 0
        if hp <= 0 and not engine._is_dying(base):
            continue
        allies.append((base, e, base == my_base))
    return allies


def _bihami_cake_action(engine, char, uid, failed):
    """Use a cake from a Bihami ally when the recipient can benefit from it."""
    supply_items = ('蛋糕MP', '蛋糕幸运', '蛋糕轻盈')
    supported_items = {
        item['item'] for item in char.inventory if item.get('item') in supply_items and item.get('count', 0) > 0
        and engine._autochess_unit_mods.get(item.get('sourceUserId'), {}).get('cake_star')
    }
    if not supported_items:
        return None
    max_mp = char.get_attr('魔力上限', 0)
    low_mp = char.get_attr('魔力', 0) < max_mp / 2
    active_buffs = {buff.get('spellName') for buff in engine._get_physical_buffs(uid)}
    for item in supply_items:
        if item not in supported_items:
            continue
        useful = low_mp if item == '蛋糕MP' else f'食用【{item}】' not in active_buffs
        cmd = f'.a eat {uid} item={item}'
        if useful and cmd not in failed:
            return cmd, f'食用【{item}】补给'
    return None


def score_tile(engine, uid, coord, role='bruiser', stance='balanced', weights=None,
               desired_range=2, focus_coord=None):
    """Score the tactical desirability of standing on ``coord``."""
    weights = weights or DEFAULT_TACTICS_WEIGHTS
    st = STANCE_WEIGHTS.get(stance, STANCE_WEIGHTS['balanced'])
    md = engine._get_map() or {}
    char = engine.get_char(uid)
    cur_hp = max(1, engine._get_combat_hp(uid) or 10)
    max_hp = max(1, (char.get_attr('体力上限', cur_hp) if char else cur_hp) or cur_hp)
    hp_ratio = cur_hp / max_hp
    mp = (char.get_attr('魔力', 0) if char else 0) or 0
    max_mp = max(1, (char.get_attr('魔力上限', mp) if char else mp) or 1)
    mp_ratio = mp / max_mp

    score = 0.0
    t = terrain_type(md, coord)
    if t == 'cover':
        cover_mult = st['cover_mult'] * (1.25 if role in ('ranged', 'support', 'summoner') else 0.7)
        if hp_ratio < 0.55:
            cover_mult *= 1.3
        score += weights['cover_bonus'] * cover_mult
    elif t == 'leyline':
        caster_factor = 1.25 if (role in ('support', 'summoner', 'ranged') and mp_ratio < 0.85) else 0.55
        score += weights['leyline_bonus'] * caster_factor

    hazards = engine._unit_hazard_coords(uid)
    if coord in hazards:
        score -= weights['hazard_penalty']

    enemies = engine._enemy_target_entries(uid)
    if enemies:
        dists = [grid_dist(coord, e.get('coord', '')) for e in enemies if e.get('coord')]
        min_dist = min(dists) if dists else 6
        if role in ('tank', 'bruiser', 'assassin'):
            target_d = grid_dist(coord, focus_coord) if focus_coord else min_dist
            score += (8 - min(8, target_d)) * 4.2 * st['advance_mult']
            if min_dist <= 2:
                score += 6.0 * st['advance_mult']
        else:
            # Ranged / support / summoner: stay inside useful range but avoid melee crowding
            opt_low = 3
            opt_high = max(4, min(8, int(desired_range or 6)))
            if min_dist <= 1:
                score -= weights['threat_penalty'] * st['threat_mult'] * 1.4
            elif min_dist == 2:
                score -= weights['threat_penalty'] * st['threat_mult'] * 0.75
            elif opt_low <= min_dist <= opt_high:
                score += 10.0
            elif min_dist > opt_high:
                score -= (min_dist - opt_high) * 5.0 * st['advance_mult']
            if focus_coord:
                fd = grid_dist(coord, focus_coord)
                if fd <= opt_high:
                    score += 8.0
                else:
                    score -= (fd - opt_high) * 3.5

    # Multi-team melee crossfire penalty (strictly disabled for 2-team battles)
    if enemies and getattr(engine, '_is_melee_battle', False):
        threat_range = 6 if role in ('ranged', 'support', 'summoner') else 4
        threatening_teams = {
            e.get('team')
            for e in enemies
            if e.get('coord') and grid_dist(coord, e.get('coord', '')) <= threat_range
        }
        if len(threatening_teams) >= 2:
            per_extra = 18.0 if role in ('ranged', 'support', 'summoner') else 10.0
            score -= per_extra * (len(threatening_teams) - 1)

    allies = _team_allies(engine, uid)
    other_allies = [e for _, e, is_self in allies if not is_self and e.get('coord')]
    if other_allies:
        if role == 'tank':
            ally_dists = [grid_dist(coord, e['coord']) for e in other_allies]
            if min(ally_dists) <= 3:
                score += weights['escort_bonus'] * 0.8
        elif role == 'support':
            ally_dists = [grid_dist(coord, e['coord']) for e in other_allies]
            if min(ally_dists) <= 4:
                score += weights['escort_bonus']
            elif min(ally_dists) > 5:
                score -= (min(ally_dists) - 5) * 4.0

    # Slight preference for central rows rather than dead corners unless terrain dictates
    pt = parse_coord(coord)
    h = int(md.get('height', 7) or 7)
    if pt:
        edge_dist = min(pt[1], h - 1 - pt[1])
        score += min(2, edge_dist) * 1.2

    return score


def plan_best_move(engine, uid, role=None, stance=None, weights=None, desired_range=None, focus_coord=None):
    """Return (best_coord, score_gain, reason) among legal reachable cells."""
    weights = weights or DEFAULT_TACTICS_WEIGHTS
    if not engine._can_move(uid):
        return None, 0.0, ''
    budget = engine._remaining_move_budget(uid)
    if budget <= 0:
        return None, 0.0, ''
    il = engine._get_initiative()
    me = engine._unit_il_entry(uid, il)
    if not me or not me.get('coord'):
        return None, 0.0, ''
    cur_coord = me['coord']
    char = engine.get_char(uid)
    spells = (char.spells or engine.load_spells(uid)) if char else []
    role = role or classify_role(char, spells)
    stance = stance or _get_unit_stance(engine, uid)
    md = engine._get_map() or {}
    base = engine._resolve_uid(uid)
    group = engine._get_summon_group(uid)
    map_uid = group.get('representative_uid', uid) if group else base

    nav = compute_navigation(
        md, cur_coord, budget,
        flying=engine._is_flying(uid),
        team=me.get('team', 'Y'),
        unit_teams=engine._unit_teams_map(),
        ignore_uids={uid, base, map_uid},
        size=engine._unit_size(uid),
    )
    reachable = nav['reachable']
    if len(reachable) <= 1:
        return None, 0.0, ''

    cur_score = score_tile(
        engine, uid, cur_coord, role=role, stance=stance,
        weights=weights, desired_range=desired_range, focus_coord=focus_coord,
    )
    best_coord = None
    best_gain = 0.0
    best_reason = ''
    for cand, (cost, _prev) in reachable.items():
        if cand == cur_coord or cost <= 0:
            continue
        sc = score_tile(
            engine, uid, cand, role=role, stance=stance,
            weights=weights, desired_range=desired_range, focus_coord=focus_coord,
        )
        # Tiny tie-break preference for lower movement cost when scores match closely
        gain = sc - cur_score - cost * 0.25
        if gain > best_gain:
            best_gain = gain
            best_coord = cand
            t = terrain_type(md, cand)
            if t == 'cover':
                best_reason = f'抢占掩体 {cand}'
            elif t == 'leyline':
                best_reason = f'占领灵脉 {cand}'
            elif role in ('ranged', 'support', 'summoner'):
                best_reason = f'拉扯站位至 {cand}'
            else:
                best_reason = f'前压接战至 {cand}'
    return best_coord, best_gain, best_reason


def _enemy_threat(engine, uid, weights):
    """Per-round expected output of a target, used as removable threat."""
    base = engine._resolve_uid(uid)
    cache = getattr(engine, '_ai_threat_cache', None)
    if cache is None:
        cache = {}
        engine._ai_threat_cache = cache
    if base in cache:
        return cache[base]
    char = engine.get_char(base)
    if not char:
        cache[base] = 0.0
        return 0.0
    name, skill = engine._get_attack_skill(base, char)
    skill = engine._apply_buff_skill_mod(base, skill, name)
    damage = (avg_damage(engine._get_damage_dice(base, name)) or 0.0) * engine._get_buff_dmg_dice_mult(
        base
    )
    damage += sum(
        avg_damage(e.get('auxVal', '0')) or 0.0
        for e in engine._get_active_buffs(base)
        if e.get('auxType') == '伤害骰加值'
    )
    threat = max(0.0, damage) * min(1.0, max(0.0, float(skill or 0)) / 100.0)
    heal_weight = weights.get(
        'heal_threat_weight', DEFAULT_TACTICS_WEIGHTS['heal_threat_weight']
    )
    control_weight = weights.get('cc_threat_weight', DEFAULT_TACTICS_WEIGHTS['cc_threat_weight'])
    has_control = False
    for spell in char.spells or engine.load_spells(base) or []:
        for effect in _spell_effects(spell):
            if effect.get('type') in (2, 3, 18, 19) or effect.get('回复hp'):
                healing = effect.get('回复hp') or effect.get('回复HP') or '0'
                threat += heal_weight * float(avg_damage(healing) or 0.0)
            elif effect.get('type') == 11 or (
                effect.get('type') == 4 and str(effect.get('客体')) in ('5', '124')
            ):
                has_control = True
    if has_control:
        threat += control_weight
    threat = max(0.0, threat)
    cache[base] = threat
    return threat


def _enemy_target_score(engine, atk_uid, enemy_entry, expected_dmg, hit_prob, weights):
    eid = enemy_entry['userId']
    hp = max(1, engine._get_combat_hp(eid) or 10)
    echar = engine.get_char(eid)
    max_hp = max(1, (echar.get_attr('体力上限', hp) if echar else hp) or hp)
    hp_ratio = hp / max_hp
    legacy = engine._combat_policy_for(atk_uid) == 'legacy'
    if legacy:
        effective = expected_dmg
        score = expected_dmg * hit_prob * weights['dmg_weight']
    else:
        expected_dmg = max(0.0, expected_dmg * engine._get_buff_dmg_mult(atk_uid, eid)
                           * engine._get_buff_dmg_dice_mult(atk_uid) + engine._get_buff_dmg_flat(eid))
        expected_dmg = engine._apply_autochess_damage_mods(atk_uid, eid, expected_dmg)
        shields = sum(e.get('value', 0) for e in engine._get_effects()
                      if e.get('type') == 'shield' and e.get('remainingRounds', 0) != 0
                      and engine._resolve_uid(e.get('targetUserId', '')) == engine._resolve_uid(eid))
        effective = max(0.0, expected_dmg - shields)
        # Shield damage still has value, but is not a lethal hit.
        score = (min(effective, hp) + min(expected_dmg, shields) * 0.35) * hit_prob * weights['dmg_weight']
    e_role = classify_role(echar, getattr(echar, 'spells', None) if echar else None)
    if effective >= hp * 0.95:
        score += weights['kill_bonus'] * hit_prob
    if not legacy:
        threat = _enemy_threat(engine, eid, weights)
        removed = threat
        if effective < hp:
            removed *= min(1.0, effective / hp)
        score += min(30.0, weights['threat_weight'] * hit_prob * removed)
        if effective >= hp:
            # Lethal rewards must be discounted by hit probability, otherwise a
            # low-accuracy attack could outscore a reliable non-lethal hit.
            score += hit_prob * weights['lethal_bonus']
            if not enemy_entry.get('isSummon') and e_role in ('ranged', 'support'):
                score += hit_prob * weights['support_kill_bonus']
    score += (1.0 - hp_ratio) * weights['low_hp_focus']
    if enemy_entry.get('isSummon'):
        score *= 0.72
    elif e_role in ('ranged', 'support'):
        # Slightly prioritize squishy or dangerous casters/healers if similarly wounded
        score += 7.0
    if getattr(engine, '_is_melee_battle', False) and not enemy_entry.get('isSummon'):
        my_team = engine._battle_team_of(atk_uid)
        e_team = enemy_entry.get('team')
        hp_by_team = {}
        cnt_by_team = {}
        for ent in engine._battle_unit_entries():
            if ent.get('isSummon'):
                continue
            t = ent.get('team')
            if t == my_team:
                continue
            ehp = engine._get_combat_hp(ent['userId']) or 0
            if ehp > 0:
                hp_by_team[t] = hp_by_team.get(t, 0) + ehp
                cnt_by_team[t] = cnt_by_team.get(t, 0) + 1
        if hp_by_team:
            leader_hp = max(hp_by_team.values())
            if hp_by_team.get(e_team, 0) >= leader_hp and len(hp_by_team) >= 2:
                score *= 1.12
            if cnt_by_team.get(e_team, 0) == 1 and effective >= hp * 0.95:
                score += 15.0 * hit_prob
    return score


def _basic_hit_probability(engine, attacker, target, skill_name, skill_value, fallback):
    if engine._combat_policy_for(attacker) == 'legacy':
        return fallback
    from ai.v2.ai_reactions import rank_distribution
    from combat.battle_engine import _calc_net_bp, _parse_bp_token
    buffs = engine._get_active_buffs(attacker)
    attacks = rank_distribution(float(skill_value), _parse_bp_token(_calc_net_bp(buffs, skill_name=skill_name)))
    if not engine._can_react(target):
        return sum(p for rank, p in attacks if rank > 0)
    char = engine.get_char(target)
    dodge = engine._apply_buff_skill_mod(target, char.get_attr('闪避', 25), '闪避')
    reacts = rank_distribution(float(dodge), _parse_bp_token(_calc_net_bp(engine._get_active_buffs(target), skill_name='闪避')))
    probability = 0.0
    for attack, pa in attacks:
        for reaction, pr in reacts:
            effective = attack - max(0, reaction)
            if reaction == -2:
                effective += 2 if attack == -1 else 1
            if effective > 0:
                probability += pa * pr
    return probability


def _estimate_spell_damage(engine, uid, spell, echar_or_uid):
    char = engine.get_char(uid)
    total = 0.0
    is_aoe = False
    has_cc = False
    for e in _spell_effects(spell):
        et = e.get('type')
        obj = str(e.get('客体', 4)).upper().strip()
        if et == 1:
            if e.get('damage_fixed'):
                total += float(e['damage_fixed'])
            elif e.get('damage_moon_mult'):
                moons = engine._find_summons_by_field(engine._battle_team_of(uid), 'replenish_allies')
                mmp = (moons[0][1].get_attr('魔力', 0) if moons else 0) or 0
                total += float(mmp) * float(e['damage_moon_mult'])
            elif e.get('damage_mp_multiplier'):
                mp = _spell_mp_cost(spell) or (char.get_attr('魔力', 0) if char else 0)
                total += float(mp) * float(e['damage_mp_multiplier'])
            elif e.get('damage_pct_caster_max_hp'):
                mhp = char.get_attr('体力上限', 10) if char else 10
                pct = float(e['damage_pct_caster_max_hp'])
                total += float(mhp) * (pct / 100.0 if pct > 1.0 else pct)
            else:
                total += float(avg_damage(e.get('伤害骰', '1d4')) or 2.5)
            if obj in ('R', 'RP', 'ALL', '45') or e.get('范围半径') or e.get('AOE'):
                is_aoe = True
            if e.get('贯穿') or e.get('pen'):
                total *= 1.15
        elif et == 4 and obj in ('5', '124'):
            has_cc = True
        elif et == 8 and e.get('每回合伤害骰'):
            total += float(avg_damage(e.get('每回合伤害骰', '1d4')) or 2.5) * 1.6
            is_aoe = True
    chant = 0
    for e in _spell_effects(spell):
        cr = e.get('吟唱回合', 0)
        if isinstance(cr, int):
            chant = max(chant, cr)
        elif isinstance(cr, str) and cr.strip():
            chant = max(chant, 1)
    if chant > 0 and total > 0:
        cur_hp = engine._get_combat_hp(uid) or 10
        divisor = 1.0 + 1.3 * chant
        if cur_hp <= 11:
            divisor *= 1.6
        total /= divisor
    return total, is_aoe, has_cc


def _support_spell_candidates(engine, uid, allies, enemies, effects):
    """Value actual healing, mana restoration and protection for each aim point."""
    ally_ids = {target for target, _, _ in allies}
    shields = {}
    for effect in engine._get_effects():
        if effect.get('type') == 'shield' and effect.get('remainingRounds', 0) != 0:
            target = engine._resolve_uid(effect.get('targetUserId', ''))
            shields[target] = shields.get(target, 0) + effect.get('value', 0)
    aim_sensitive = any(
        set(engine._parse_target_codes(effect)) & {'2', '12', '24', '124', '25', '125'}
        for effect in effects
    )
    aims = [target for target, _, _ in allies] if aim_sensitive else [uid]
    for aim in aims:
        value = 0.0
        for effect in effects:
            if set(engine._parse_target_codes(effect)) & {'R', 'RP'}:
                continue  # Random enemy targets must not be sampled by the policy.
            kind = effect['type']
            for target in engine._resolve_effect_targets(uid, aim, effect):
                char = engine.get_char(target)
                if not char:
                    continue
                hp = engine._get_combat_hp(target) or 0
                max_hp = max(1, char.get_attr('体力上限', hp) or hp)
                if kind == 2:
                    if hp <= 0:
                        continue
                    amount = float(avg_damage(effect.get('护盾值') or '1d4') or 0)
                    entry = engine._unit_il_entry(target, engine._get_initiative()) or {}
                    distance = min((grid_dist(entry.get('coord'), e.get('coord')) for e in enemies), default=999)
                    exposure = 1.0 if distance <= 3 else 0.55
                    # Existing shields reduce marginal value and prevent recasting full protection.
                    benefit = min(amount, max(0, max_hp * 0.55 - shields.get(target, 0))) * exposure
                else:
                    if hp <= 0 and not engine._is_dying(target):
                        continue
                    amount = float(avg_damage(effect.get('回复hp') or '0') or 0)
                    amount *= engine._get_buff_heal_pct(target, 'hp')
                    if kind == 3:
                        amount += engine._get_buff_heal_flat(target, 'hp')
                    benefit = min(max(0, amount), max(0, max_hp - hp)) * (1.25 - 0.5 * hp / max_hp)
                    if kind == 3 and amount > 0 and engine._is_dying(target):
                        benefit += 8.0
                    mp = char.get_attr('魔力', 0)
                    mp_amount = float(avg_damage(effect.get('回复mp') or '0') or 0)
                    if kind == 3:
                        mp_amount = mp_amount * engine._get_buff_heal_pct(target, 'mp') + engine._get_buff_heal_flat(target, 'mp')
                    benefit += 0.35 * min(max(0, mp_amount), max(0, char.get_attr('魔力上限', mp) - mp))
                    if kind == 8:
                        benefit *= 0.65  # Delayed recovery may never reach this unit.
                value += benefit if target in ally_ids else -benefit
        if value > 0:
            yield aim, value


def _evaluate_y17_spells(engine, base, char, spells, my_acts, failed, enemies,
                         weights, st_mults, can_move_now, cur_coord):
    """Evaluate Y17 blood-magic spells using Y17 options and preflight hooks."""
    candidates = []
    out_of_range_best = 0.0
    out_of_range_coord = None
    best_desired_range = 2

    rules = engine._y17_rules(base)
    blood = engine._get_blood(base)
    cur_hp = max(1, engine._get_combat_hp(base) or 1)
    max_hp = max(1, char.get_attr('体力上限', cur_hp) or cur_hp)
    mp = char.get_attr('魔力', 0) or 0
    chant = engine._y17_chant(base)
    blade = engine._y17_blade(base)
    spears = engine._y17_spears(base)

    enemy_coords = [e for e in enemies if e.get('coord')]
    min_enemy_dist = (
        min(grid_dist(cur_coord, e['coord']) for e in enemy_coords)
        if cur_coord and enemy_coords else 99
    )
    nearest_enemy = (
        min(enemy_coords, key=lambda e: grid_dist(cur_coord, e['coord']))
        if cur_coord and enemy_coords else (enemy_coords[0] if enemy_coords else None)
    )
    slash_reach = engine._get_attack_range(spell_effect={'射程': 3}, uid=base)
    slash_spell = next((s for s in spells if engine._y17_spell_kind(base, s) == 'slash'), None)
    has_sword = bool(blade and blade.get('bloodForm', 'sword') == 'sword')
    slash_blood_req = rules.get('slash_base_ml', 500) + (0 if has_sword else rules.get('blade_ml', 100))
    wants_slash_advance = (
        not chant
        and slash_spell is not None
        and engine._get_cooldown(base, slash_spell['index']) <= 0
        and mp >= 8
        and blood >= slash_blood_req
        and min_enemy_dist > slash_reach
    )
    if wants_slash_advance:
        best_desired_range = max(best_desired_range, slash_reach)
        if nearest_enemy:
            out_of_range_coord = nearest_enemy.get('coord')

    if not engine._can_cast_active_skill(base):
        return candidates, out_of_range_best, out_of_range_coord, best_desired_range, wants_slash_advance

    if chant and my_acts.get('主动', 0) > 0:
        chant_spell = next((s for s in spells if s.get('index') == chant.get('spellIndex')), None)
        if chant_spell:
            options = engine._y17_ai_options(base, chant_spell)
            sn = chant_spell['index']
            cmd = _y17_format_cmd('.', sn, options)
            if cmd not in failed and f'.s{sn}' not in failed:
                if not engine._y17_preflight(base, dict(chant_spell, _blood_options=options), ai=True):
                    is_cancel = options.get('mode') == 'cancel'
                    sc = 220.0 if is_cancel else 170.0
                    sname = chant_spell.get('name', f's{sn}')
                    reason = f'取消吟唱【{sname}】避免误伤队友' if is_cancel else f'继续吟唱【{sname}】'
                    candidates.append((sc, cmd, None, reason))

    for spell in spells:
        sn = spell.get('index')
        if sn is None or engine._get_cooldown(base, sn) > 0:
            continue
        kind = engine._y17_spell_kind(base, spell)
        if not kind:
            continue
        if chant and kind not in ('guard', 'blade', 'store', 'cape', 'spear'):
            continue
        timing = spell.get('时机', '2')
        sname = spell.get('name', f's{sn}')

        if kind == 'guard':
            if my_acts.get('附加', 0) > 0 and has_timing(timing, '3'):
                options = engine._y17_ai_options(base, spell)
                cmd = _y17_format_cmd('.a ', sn, options)
                reserve = 500 + (0 if blade else rules.get('blade_ml', 100))
                if (cmd not in failed and f'.a s{sn}' not in failed
                        and blood - options.get('blood', 0) >= reserve and min_enemy_dist <= 10):
                    if not engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True):
                        sc = weights['buff_weight'] * 4.5 + 90.0
                        candidates.append((sc, cmd, None, f'施放【{sname}】凝聚血甲'))

        elif kind == 'blade':
            if my_acts.get('附加', 0) > 0 and has_timing(timing, '3'):
                options = engine._y17_ai_options(base, spell)
                cmd = _y17_format_cmd('.a ', sn, options)
                if cmd not in failed and f'.a s{sn}' not in failed:
                    if not engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True):
                        form = options.get('form', 'sword')
                        sc = None
                        if not blade:
                            sc = 195.0
                        elif form == 'sword' and blood >= 600:
                            sc = 190.0
                        elif form == 'bow' and not can_move_now and min_enemy_dist > slash_reach:
                            sc = 145.0
                        if sc is not None:
                            label = '血弓' if form == 'bow' else '血刃'
                            candidates.append((sc, cmd, None, f'施放【{sname}】凝聚{label}'))

        elif kind == 'store':
            if my_acts.get('附加', 0) > 0 and has_timing(timing, '3'):
                options = engine._y17_ai_options(base, spell)
                tgt = options.get('target')
                if tgt:
                    tchar = engine.get_char(tgt)
                    cap = max(1, (tchar.get_attr('体力上限', 1) if tchar else 1) or 1)
                    thp = engine._get_combat_hp(tgt) or 0
                    missing = cap - thp
                    if missing >= rules.get('ball_heal', 1) and thp <= cap * 0.8:
                        cmd = _y17_format_cmd('.a ', sn, options)
                        if cmd not in failed and f'.a s{sn}' not in failed:
                            if not engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True):
                                sc = (225.0 if thp <= cap * 0.65 else 95.0) * st_mults['heal_mult']
                                candidates.append((sc, cmd, None, f'施放【{sname}】治疗友方'))

        elif kind == 'cape':
            if (my_acts.get('附加', 0) > 0 and has_timing(timing, '3')
                    and mp < 8 and blood >= rules.get('cape_ml', 1000) + 500):
                options = engine._y17_ai_options(base, spell)
                cmd = _y17_format_cmd('.a ', sn, options)
                if cmd not in failed and f'.a s{sn}' not in failed:
                    if not engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True):
                        candidates.append((215.0, cmd, None, f'施放【{sname}】血染披风回蓝'))

        elif kind == 'spear':
            if (not spears and my_acts.get('附加', 0) > 0 and has_timing(timing, '3')
                    and min_enemy_dist <= 2 and blood >= rules.get('spear_ml', 1000) + 500):
                create_cmd = f'.a s{sn}'
                if create_cmd not in failed:
                    if not engine._y17_preflight(base, dict(spell, _blood_options={}), ai=True):
                        candidates.append((155.0, create_cmd, None, f'施放【{sname}】凝聚血枪'))
            if spears and not chant and my_acts.get('主动', 0) > 0 and (has_timing(timing, '2') or has_timing(timing, '1')):
                throw_opts = {'mode': 'throw'}
                throw_cmd = _y17_format_cmd('.', sn, throw_opts)
                if throw_cmd not in failed and f'.s{sn}' not in failed:
                    exp_dmg = float(avg_damage(rules.get('spear_throw', '1d10+6')) or 11.5) * 1.15
                    hit_p = _estimate_hit_prob(engine._apply_buff_skill_mod(base, char.get_attr('弓术', 61), '弓术'))
                    spear_range = int(rules.get('spear_range', 8) or 8)
                    best_desired_range = max(best_desired_range, spear_range)
                    for e in enemies:
                        err = engine._y17_preflight(base, dict(spell, _blood_options=throw_opts), ai=True, target=e['userId'])
                        if not err:
                            sc = _enemy_target_score(engine, base, e, exp_dmg, hit_p, weights)
                            dist = grid_dist(cur_coord, e.get('coord', '')) if (cur_coord and e.get('coord')) else 99
                            if spears[0] <= 1 or dist > 2:
                                sc += 12.0
                            ename = e.get('name', e['userId'])
                            candidates.append((sc, throw_cmd, e['userId'], f'投掷血枪【{sname}】打击 {ename}'))
                        elif '射程' in err and e.get('coord'):
                            sc_oor = _enemy_target_score(engine, base, e, exp_dmg, hit_p, weights)
                            if sc_oor > out_of_range_best:
                                out_of_range_best = sc_oor
                                out_of_range_coord = e.get('coord')

        elif kind == 'slash':
            if my_acts.get('主动', 0) > 0 and has_timing(timing, '2'):
                options = engine._y17_ai_options(base, spell)
                cmd = _y17_format_cmd('.', sn, options)
                if cmd not in failed and f'.s{sn}' not in failed:
                    segments = 1 + (options['blood'] - rules['slash_base_ml']) // rules['slash_extra_ml']
                    moon_entry = rules['moon_phases'][options['moon'] - 1]
                    phase_dmg = float(avg_damage(moon_entry[1]) or 10.0)
                    is_leech = bool(moon_entry[2])
                    total_dmg = phase_dmg * segments * 1.15
                    hit_p = _estimate_hit_prob(80)
                    leech_bonus = (
                        min(max_hp - cur_hp, phase_dmg * segments) * 0.7 * weights['dmg_weight'] * hit_p
                        if is_leech else 0.0
                    )
                    for e in enemies:
                        err = engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True, target=e['userId'])
                        if not err:
                            sc = _enemy_target_score(engine, base, e, total_dmg, hit_p, weights) + leech_bonus
                            ename = e.get('name', e['userId'])
                            candidates.append((sc, cmd, e['userId'], f'释放【{sname}】斩击 {ename}'))
                        elif '射程' in err and e.get('coord'):
                            sc_oor = _enemy_target_score(engine, base, e, total_dmg, hit_p, weights) + leech_bonus
                            if sc_oor > out_of_range_best:
                                out_of_range_best = sc_oor
                                out_of_range_coord = e.get('coord')

        elif kind == 'war':
            if my_acts.get('主动', 0) > 0 and has_timing(timing, '2') and cur_hp > max(8, max_hp * 0.3):
                options = engine._y17_ai_options(base, spell)
                cmd = _y17_format_cmd('.', sn, options)
                if cmd not in failed and f'.s{sn}' not in failed:
                    if not engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True):
                        war_rad = int(rules.get('war_radius', 10) or 10)
                        in_rad = [e for e in enemies if not cur_coord or not e.get('coord') or grid_dist(cur_coord, e['coord']) <= war_rad]
                        rep = in_rad[0] if in_rad else enemies[0]
                        est_dmg = float(avg_damage('2d12') or 13.0) * min(3, max(1, len(in_rad)))
                        sc = max(1.0, _enemy_target_score(engine, base, rep, est_dmg, 0.96, weights) - 4.5 * weights['dmg_weight'])
                        candidates.append((sc, cmd, None, f'释放【{sname}】血波冲击'))

        elif kind == 'arcana':
            if my_acts.get('主动', 0) > 0 and has_timing(timing, '2') and cur_hp >= max_hp * 0.45:
                options = engine._y17_ai_options(base, spell)
                cmd = _y17_format_cmd('.', sn, options)
                if cmd not in failed and f'.s{sn}' not in failed:
                    effective_mp = max(1, mp // 2, (char.get_attr('魔力上限', 26) + 3) // 4)
                    raw_dmg = effective_mp * 4.0
                    divisor = (1.0 + 1.3 * 3) * (1.6 if cur_hp <= 11 else 1.0)
                    hit_p = _estimate_hit_prob(80)
                    for e in enemies:
                        err = engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True, target=e['userId'])
                        if not err:
                            ehp = max(1, engine._get_combat_hp(e['userId']) or 10)
                            est_dmg = min(raw_dmg, float(ehp)) / divisor
                            sc = _enemy_target_score(engine, base, e, est_dmg, hit_p, weights) * 0.85
                            ename = e.get('name', e['userId'])
                            candidates.append((sc, cmd, e['userId'], f'吟唱【{sname}】锁定 {ename}'))
                        elif '射程' in err and e.get('coord'):
                            est_dmg = raw_dmg / divisor
                            sc_oor = _enemy_target_score(engine, base, e, est_dmg, hit_p, weights) * 0.85
                            if sc_oor > out_of_range_best:
                                out_of_range_best = sc_oor
                                out_of_range_coord = e.get('coord')

        elif kind == 'sacrifice':
            if my_acts.get('主动', 0) > 0 and has_timing(timing, '2'):
                options = engine._y17_ai_options(base, spell)
                cmd = _y17_format_cmd('.', sn, options)
                if cmd not in failed and f'.s{sn}' not in failed:
                    est_dmg = max_hp * 0.9 / 2.0
                    for e in enemies:
                        if not engine._y17_preflight(base, dict(spell, _blood_options=options), ai=True, target=e['userId']):
                            sc = _enemy_target_score(engine, base, e, est_dmg, 0.96, weights)
                            ename = e.get('name', e['userId'])
                            candidates.append((sc, cmd, e['userId'], f'绝境吟唱【{sname}】锁定 {ename}'))

    return candidates, out_of_range_best, out_of_range_coord, best_desired_range, wants_slash_advance


def _decide_tactical_heuristic(engine, uid, weights=None, *, include_alternatives=False):
    """Return (command, reason) for an AI unit in autochess_mode."""
    from ai.ai_policy import sync_decision_context
    sync_decision_context(engine, uid)
    base = engine._resolve_uid(uid)
    legacy_support = engine._combat_policy_for(base) == 'legacy'
    engine._ai_candidates = []
    engine._ai_threat_cache = {}
    team_code = engine._battle_team_of(base)
    t_profiles = getattr(engine, '_autochess_team_tactics', None)
    tactics_profile = t_profiles.get(team_code) if isinstance(t_profiles, dict) else None
    if weights is None:
        tw = getattr(engine, '_autochess_team_weights', None) or {}
        team_w = tw.get(team_code)
        weights = (
            {**DEFAULT_TACTICS_WEIGHTS, **team_w}
            if isinstance(team_w, dict)
            else load_tactics_weights()
        )
    else:
        weights = {**DEFAULT_TACTICS_WEIGHTS, **weights}
    if isinstance(tactics_profile, dict):
        t_scale = float(tactics_profile.get('terrain_scale', 1.0) or 1.0)
        f_scale = float(tactics_profile.get('focus_scale', 1.0) or 1.0)
        s_scale = float(tactics_profile.get('skill_scale', 1.0) or 1.0)
        for k in ('cover_bonus', 'leyline_bonus', 'hazard_penalty', 'threat_penalty'):
            weights[k] = weights[k] * t_scale
        for k in ('kill_bonus', 'low_hp_focus'):
            weights[k] = weights[k] * f_scale
        for k in ('dmg_weight', 'support_heal_weight', 'cc_weight', 'buff_weight', 'summon_weight'):
            weights[k] = weights[k] * s_scale
    engine._set_autochess_pending_target(base, None)
    my_acts = engine._get_my_actions(base)
    if my_acts.get('主动', 0) <= 0:
        reason = '主动作已用尽，结束回合'
        engine._last_ai_reason = reason
        return '.i end', reason

    failed = getattr(engine, '_ai_failed_commands', set())
    if engine._is_dying(base):
        if my_acts.get('附加', 0) > 0 and engine._has_healing_item(base) and '.a eat' not in failed:
            reason = '濒死使用蛋糕救急'
            engine._last_ai_reason = reason
            return '.a eat', reason
        reason = '濒死且无急救道具，结束回合'
        engine._last_ai_reason = reason
        return '.i end', reason

    char = engine.get_char(base)
    if not char:
        return '.i end', '单位无效'
    spells = char.spells or engine.load_spells(base)
    role = classify_role(char, spells)
    stance = _get_unit_stance(engine, base)
    st_mults = STANCE_WEIGHTS[stance]
    cur_hp = max(1, engine._get_combat_hp(base) or 10)
    max_hp = max(1, char.get_attr('体力上限', cur_hp) or cur_hp)
    hp_ratio = cur_hp / max_hp

    allies = _team_allies(engine, base)
    enemies = engine._enemy_target_entries(base)
    if not enemies:
        reason = '无敌方存活目标，结束回合'
        engine._last_ai_reason = reason
        return '.i end', reason

    # Emergency self-cake or teammate cake gift before risky action
    if my_acts.get('附加', 0) > 0 and engine._has_healing_item(base):
        if hp_ratio < 0.40 and '.a eat' not in failed:
            reason = f'生命偏低({cur_hp}/{max_hp})，先吃回复道具'
            engine._last_ai_reason = reason
            return '.a eat', reason
        wounded_allies = []
        for a_uid, a_entry, is_self in allies:
            if is_self or a_entry.get('isSummon'):
                continue
            ahp = engine._get_combat_hp(a_uid) or 0
            achar = engine.get_char(a_uid)
            amhp = max(1, (achar.get_attr('体力上限', ahp) if achar else ahp) or 1)
            if engine._is_dying(a_uid) or (ahp / amhp) < 0.35:
                wounded_allies.append((ahp / amhp, a_uid, a_entry.get('name', a_uid)))
        if wounded_allies:
            wounded_allies.sort()
            _, target_ally_uid, ally_name = wounded_allies[0]
            give_cmd = f'.a give {target_ally_uid}'
            if give_cmd not in failed and '.a give' not in failed:
                reason = f'救援低血量队友 {ally_name}'
                engine._last_ai_reason = reason
                return give_cmd, reason

    if my_acts.get('附加', 0) > 0:
        cake_action = _bihami_cake_action(engine, char, base, failed)
        if cake_action:
            cmd, reason = cake_action
            engine._last_ai_reason = reason
            return cmd, reason

    if getattr(char, 'serial', '') in ('Y18', 'Y19'):
        zone = engine._season_zone(base) or {}
        if char.serial == 'Y18':
            active = zone.get('spellIndex')
            order = {None: (2, 1, 4), 2: (1, 3, 4), 3: (1, 4), 4: (1,)}[active]
        else:
            marked = any(engine._leaf_marks(e['userId']) >= 2 for e in enemies)
            low_hp = hp_ratio <= 0.35
            if zone:
                order = (4, 2, 1, 3) if low_hp else (2, 1)
            elif marked:
                order = (3, 4, 2, 1) if low_hp else (3, 2, 1)
            else:
                order = (1, 2, 3)
        seasonal = []
        for priority, index in enumerate(order):
            spell = next((s for s in spells if s['index'] == index), None)
            cmd = _can_cast_spell(engine, base, spell, my_acts, failed) if spell else None
            if not cmd:
                continue
            targets = [None]
            if char.serial == 'Y19' and index == 2:
                targets = [e['userId'] for e in enemies if engine._spear_landing(base, e['userId'])]
            seasonal.extend((30.0 - priority * 3.0, cmd, target, spell['name']) for target in targets)
            if seasonal and not include_alternatives:
                break
        if seasonal:
            engine._ai_candidates = seasonal
            _, cmd, target, reason = seasonal[0]
            engine._set_autochess_pending_target(base, target)
            engine._last_ai_reason = reason
            return cmd, reason

    is_y17 = engine._is_y17(base)
    y17_chant = engine._y17_chant(base) if is_y17 else None
    me_entry = engine._unit_il_entry(base, engine._get_initiative())
    cur_coord = me_entry.get('coord', '') if me_entry else ''
    can_move_now = (
        my_acts.get('附加', 0) > 0
        and base not in getattr(engine, '_moved_this_turn', set())
        and engine._can_move(base)
    )
    if y17_chant and cur_coord and cur_coord not in engine._unit_hazard_coords(base):
        can_move_now = False

    # Candidate list: (score, cmd, target_uid, reason)
    candidates = []
    out_of_range_best = 0.0
    out_of_range_coord = None
    best_desired_range = 2

    # 1. Evaluate basic attack (.s0)
    if not y17_chant and '.s0' not in failed and engine._can_basic_attack(base):
        bn, bv = engine._get_attack_skill(base, char)
        bv = engine._apply_buff_skill_mod(base, bv, bn)
        profile = engine._y14_attack_profile(base)
        atk_range = profile[1] if profile else engine._get_attack_range(skill_name=bn, uid=base)
        best_desired_range = max(best_desired_range, atk_range)
        dd = engine._get_damage_dice(base, bn)
        exp_dmg = float(avg_damage(dd) or 3.5)
        hit_p = _estimate_hit_prob(bv)
        if profile:
            atk_range = profile[1]
        for e in enemies:
            can_m, fly_pen = (
                (True, False)
                if engine._y17_ranged(base) or (engine._is_y14(base) and getattr(char, 'phase', 2) == 1)
                else engine._can_melee(base, e['userId'])
            )
            if not can_m:
                continue
            eff_hit_p = hit_p * (0.72 if fly_pen else 1.0)
            eff_hit_p = _basic_hit_probability(engine, base, e['userId'], bn, bv, eff_hit_p)
            sc = _enemy_target_score(engine, base, e, exp_dmg, eff_hit_p, weights)
            if engine._can_reach_attack_range(base, e['userId'], atk_range):
                ename = e.get('name', e['userId'])
                candidates.append((sc, '.s0', e['userId'], f'普攻【{bn}】集火 {ename}'))
            else:
                if sc > out_of_range_best:
                    out_of_range_best = sc
                    out_of_range_coord = e.get('coord')

    # 2. Evaluate castable active / additional spells
    wants_slash_advance = False
    if is_y17:
        y17_cands, y17_oor_best, y17_oor_coord, y17_range, wants_slash_advance = _evaluate_y17_spells(
            engine, base, char, spells, my_acts, failed, enemies,
            weights, st_mults, can_move_now, cur_coord,
        )
        candidates.extend(y17_cands)
        best_desired_range = max(best_desired_range, y17_range)
        if y17_oor_coord and (wants_slash_advance or y17_oor_best > out_of_range_best or not out_of_range_coord):
            out_of_range_best = max(out_of_range_best, y17_oor_best)
            out_of_range_coord = y17_oor_coord
        y17_blade = engine._y17_blade(base)
        if wants_slash_advance or (y17_blade and y17_blade.get('bloodForm', 'sword') == 'sword'):
            role = 'bruiser'
        elif engine._y17_ranged(base):
            role = 'ranged'
            best_desired_range = max(best_desired_range, 8)
    else:
        need_heal_allies = []
        for a_uid, a_entry, _is_self in allies:
            ahp = engine._get_combat_hp(a_uid) or 0
            achar = engine.get_char(a_uid)
            amhp = max(1, (achar.get_attr('体力上限', ahp) if achar else ahp) or 1)
            missing = max(0, amhp - ahp)
            if engine._is_dying(a_uid) or ahp / amhp < 0.82:
                need_heal_allies.append((1.0 - ahp / amhp, missing, a_uid, a_entry.get('name', a_uid)))
        need_heal_allies.sort(reverse=True)

        feast_items = {}
        if char.serial == 'Y8':
            from autochess.autochess_catalog import BIHAMI_FEAST_ITEMS
            feast_items = BIHAMI_FEAST_ITEMS
        for spell in spells:
            feast_item = feast_items.get(spell.get('skill_id'))
            if feast_item:
                if any(not is_self and not entry.get('isSummon')
                       and not engine._find_personal_item(ally_uid, item_name=feast_item)
                       for ally_uid, entry, is_self in allies):
                    cmd = (_can_cast_spell(engine, base, spell, dict(my_acts, 主动=0), failed)
                           or _can_cast_spell(engine, base, spell, my_acts, failed))
                    if cmd:
                        score = (weights['support_heal_weight'] * st_mults['heal_mult']
                                 if feast_item == '蛋糕HP' else weights['buff_weight'] + 6.0)
                        candidates.append((score, cmd, None, f"施放【{spell['name']}】为队友补给"))
                continue
            cmd = _can_cast_spell(engine, base, spell, my_acts, failed)
            if not cmd:
                continue
            effects = _spell_effects(spell)
            if not effects:
                continue
            sname = spell.get('name', cmd)
            cast_skill_name = spell.get('判定技能', spell.get('skill', ''))
            cast_skill_val = char.get_attr(cast_skill_name, 75) if cast_skill_name else 75
            hit_p = _estimate_hit_prob(engine._apply_buff_skill_mod(base, cast_skill_val, cast_skill_name) if cast_skill_name else 85)

            has_dmg = any(e.get('type') == 1 or (e.get('type') == 8 and e.get('每回合伤害骰')) for e in effects)
            has_heal = any(e.get('type') in (2, 18) or (e.get('type') == 8 and e.get('回复hp')) for e in effects)
            has_revive = any(e.get('type') == 19 for e in effects)
            has_morale_cc = any(e.get('type') == 11 for e in effects)
            has_summon = any(e.get('type') == 5 for e in effects)
            has_cc = has_morale_cc or any(e.get('type') == 4 and str(e.get('客体', 4)) in ('5', '124') for e in effects)
            has_buff = any(e.get('type') in (3, 4) and str(e.get('客体', 4)) not in ('5', '124') for e in effects)

            if has_revive:
                candidates.append((weights['support_heal_weight'] * 2.4, cmd, None, f'施放【{sname}】唤醒阵亡队友'))
            elif has_dmg or has_cc:
                sr = _spell_offensive_range(engine, base, spell)
                best_desired_range = max(best_desired_range, sr)
                for e in enemies:
                    est_dmg, is_aoe, effect_cc = _estimate_spell_damage(engine, base, spell, e)
                    # Resolve declared group/radius geometry without sampling
                    # random targets or pretending every AoE hits three units.
                    damage_effects = [ef for ef in effects if ef.get('type') in (1, 8)]
                    random_target = any('R' in str(ef.get('客体', '')).upper() for ef in damage_effects)
                    if is_aoe and not random_target:
                        target_damage = {}
                        for effect in damage_effects:
                            effect_damage = _estimate_spell_damage(engine, base, dict(spell, effects=[effect]), e)[0]
                            for target_id in engine._resolve_effect_targets(base, e['userId'], effect):
                                target_damage[target_id] = target_damage.get(target_id, 0.0) + effect_damage
                        sc = 0.0
                        for target in engine._battle_unit_entries():
                            if target['userId'] not in target_damage:
                                continue
                            value = _enemy_target_score(engine, base, target, target_damage[target['userId']], hit_p, weights)
                            sc += value if target.get('team') != team_code else -value * 1.2
                    else:
                        sc = _enemy_target_score(engine, base, e, est_dmg, hit_p, weights)
                    if has_morale_cc:
                        sc += weights['cc_weight'] * 1.15
                    elif effect_cc or has_cc:
                        sc += weights['cc_weight'] * (0.85 if not e.get('isSummon') else 0.35)
                    if any(ef.get('type') == 8 and ef.get('每回合伤害骰') for ef in effects):
                        sc += weights['zone_weight'] * 0.45
                    if any(ef.get('consume_moon') for ef in effects):
                        sc *= 1.15
                    # If command is pure range-checked (type==1) verify reachability
                    has_type1_enemy = any(
                        ef.get('type') == 1 and str(ef.get('客体', 0)).upper() in ('4', '5', '24', '45', 'R', 'RP')
                        for ef in effects
                    )
                    reachable_ok = (not has_type1_enemy) or engine._can_reach_attack_range(base, e['userId'], sr)
                    if reachable_ok:
                        ename = e.get('name', e['userId'])
                        candidates.append((sc, cmd, e['userId'], f'释放【{sname}】打击 {ename}'))
                    else:
                        if sc > out_of_range_best:
                            out_of_range_best = sc
                            out_of_range_coord = e.get('coord')
            elif has_summon:
                sc = weights['summon_weight']
                if cmd.startswith('.a '):
                    sc += 12.0  # Additional action summon leaves main action free
                candidates.append((sc, cmd, None, f'召唤伙伴【{sname}】增强战力'))
            elif not legacy_support and any(
                ef.get('type') in (2, 3) or (ef.get('type') == 8 and (ef.get('回复hp') or ef.get('回复mp')))
                for ef in effects
            ):
                support_effects = [ef for ef in effects if ef.get('type') in (2, 3, 8)]
                for target, benefit in _support_spell_candidates(engine, base, allies, enemies, support_effects):
                    score = weights['support_heal_weight'] * min(2.3, benefit / 10.0) * st_mults['heal_mult']
                    if cmd.startswith('.a '):
                        score += min(10.0, score * 0.5)
                    candidates.append((score, cmd, target, f'施放【{sname}】支援队伍'))
            elif legacy_support and has_heal:
                if need_heal_allies:
                    urgency, missing, ally_uid, ally_name = need_heal_allies[0]
                    sc = weights['support_heal_weight'] * (0.7 + urgency * 1.6) * st_mults['heal_mult']
                    if missing <= 2 and not any(ef.get('type') == 8 for ef in effects):
                        sc *= 0.45
                    if cmd.startswith('.a '):
                        sc += 10.0
                    candidates.append((sc, cmd, ally_uid, f'施放【{sname}】治疗 {ally_name}'))
            elif has_buff:
                if not _spell_is_already_active(engine, base, spell):
                    # Signature combat enchants stay high priority; minor self-buffs wait behind real attacks
                    is_sig_buff = sname in ('火焰附魔', '幻造兵武', '斗殴精通', '斗殴强化', '猩红眼眸', '辉月女神的祝福')
                    sc = (weights['buff_weight'] + 6.0) if is_sig_buff else (weights['buff_weight'] * 0.55)
                    if cmd.startswith('.a '):
                        sc += 14.0
                    candidates.append((sc, cmd, base, f'开启增益【{sname}】'))

    engine._ai_candidates = list(candidates)
    # 3. Check tactical movement (.a m <coord>) BEFORE burning main action
    if can_move_now and cur_coord:
        best_move_coord, move_gain, move_reason = plan_best_move(
            engine, base, role=role, stance=stance, weights=weights,
            desired_range=best_desired_range, focus_coord=out_of_range_coord,
        )
        if best_move_coord:
            move_cmd = f'.a m {best_move_coord}'
            if move_cmd not in failed:
                # Must move if NO attacks/spells can reach from current tile, OR
                # tile positioning score beats move_threshold significantly for ranged/hazard avoidance.
                enemies_close = any(
                    grid_dist(cur_coord, e.get('coord', '')) <= 1
                    for e in enemies if e.get('coord')
                )
                in_hazard = cur_coord in engine._unit_hazard_coords(base)
                has_good_offense = bool(candidates) and max(c[0] for c in candidates) >= 22.0
                slash_advance_move = (
                    is_y17
                    and wants_slash_advance
                    and out_of_range_coord
                    and grid_dist(best_move_coord, out_of_range_coord) < grid_dist(cur_coord, out_of_range_coord)
                )
                should_reposition = (
                    not candidates
                    or in_hazard
                    or slash_advance_move
                    or (role in ('ranged', 'support', 'summoner') and enemies_close and move_gain > 2.0)
                    or (not has_good_offense and move_gain >= weights['move_threshold'] * 1.75)
                    or move_gain >= weights['move_threshold'] * 2.8
                )
                if should_reposition and move_gain > -2.0:
                    engine._ai_candidates.append((max((c[0] for c in candidates), default=0.0) + 1.0,
                                                  move_cmd, None, move_reason))
                    engine._last_ai_reason = move_reason
                    return move_cmd, move_reason

    if candidates:
        candidates.sort(key=lambda item: (-item[0], item[1]))
        pick_idx = 0
        sub_p = float(tactics_profile.get('suboptimal_prob', 0.0) or 0.0) if isinstance(tactics_profile, dict) else 0.0
        if sub_p > 0.0 and len(candidates) >= 2:
            rng = getattr(engine, '_tactics_rng', None) or random
            if rng.random() < sub_p:
                hi = min(len(candidates) - 1, 3)
                pick_idx = rng.randint(1, hi)
        _best_score, best_cmd, best_tgt, reason = candidates[pick_idx]
        if best_tgt:
            engine._set_autochess_pending_target(base, best_tgt)
        engine._last_ai_reason = reason
        return best_cmd, reason

    # Last fallback: advance even slightly if out of range and movement still available
    if can_move_now and out_of_range_coord:
        best_move_coord, _gain, move_reason = plan_best_move(
            engine, base, role=role, stance=stance, weights=weights,
            desired_range=best_desired_range, focus_coord=out_of_range_coord,
        )
        if best_move_coord and f'.a m {best_move_coord}' not in failed:
            reason = move_reason or f'向敌方推进至 {best_move_coord}'
            engine._last_ai_reason = reason
            return f'.a m {best_move_coord}', reason

    reason = '暂无更优可执行动作，结束回合'
    engine._last_ai_reason = reason
    return '.i end', reason


def decide_tactical_action(engine, uid, weights=None):
    config = getattr(engine, '_ai_config', {})
    if weights is not None or config.get('combat_policy', 'heuristic-v2') in ('legacy', 'heuristic-v2'):
        return _decide_tactical_heuristic(engine, uid, weights)
    from ai.v2.ai_combat import choose_combat_action
    decision = choose_combat_action(engine, uid, config)
    return decision.action.command, decision.reason


def choose_tactical_reaction(engine, atk_uid, def_uid, can_dodge=True, can_counter=True,
                             can_block=False, atk_rank=None, dmg_dice='1d8', restim_mode=None):
    """Unified spatial/tactical reaction picker delegating to CombatEngine EV evaluator."""
    choice = engine._choose_autochess_reaction(
        atk_uid, def_uid, can_dodge, can_counter, can_block,
        atk_rank if atk_rank is not None else 1, dmg_dice, restim_mode=restim_mode,
    )
    if choice:
        return choice
    if can_dodge:
        return 'dodge'
    if can_counter:
        return 'counter'
    if can_block:
        return 'block'
    return 'dodge'
