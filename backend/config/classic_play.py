"""Room-local rules, never global settings or a change to batch simulation."""

from __future__ import annotations


def _chebyshev_dist(c1: str, c2: str) -> int:
    from combat.battle_engine import chebyshev_dist
    return chebyshev_dist(c1, c2)


def item_action_slot(engine):
    return '主动' if getattr(engine, '_classic_play', False) else '附加'


BLOOD_INPUTS = {
    'guard': {'blood': []}, 'blade': {'form': ['sword', 'bow']},
    'store': {'units': []}, 'cape': {'units': []},
    'arcana': {'mode': ['cancel']}, 'sacrifice': {'mode': ['cancel']},
    'slash': {'blood': [], 'moon': []}, 'war': {'extra_mp': []},
    'spear': {'mode': ['create', 'throw']},
}

# Spells temporarily converted to automatic passives for human-controlled units
# in the minigame classic mode (Y8 intentionally keeps all 6 original skills).
_CLASSIC_PASSIVE_INDICES = {
    'Y14': frozenset({11, 12, 19}),
    'Y16': frozenset({1}),
    'Y17': frozenset({3, 4, 5, 7, 10}),
}

_Y14_CARTRIDGE_LABELS = {
    1: '魂斗罗',
    2: '最终幻想',
    3: '音速索尼克',
}

_Y16_WEAPON_LABELS = {
    7: ('staff', '法杖'),
    8: ('bow', '弓'),
    9: ('sword', '剑'),
}


def is_classic_human_unit(engine, uid) -> bool:
    """True only for human-controlled units inside a minigame classic room."""
    if not engine or not uid or not getattr(engine, '_classic_play', False):
        return False
    base = engine._resolve_uid(uid)
    return bool(getattr(engine, '_player_controllers', {}).get(base))


def _unit_serial(engine, uid) -> str:
    base = engine._resolve_uid(uid)
    char = engine.characters.get(base)
    return getattr(char, 'serial', '') if char else ''


def _is_summon_unit(engine, uid) -> bool:
    base = engine._resolve_uid(uid)
    entry = engine._unit_il_entry(base, engine._get_initiative())
    return bool(entry and entry.get('isSummon'))


def hidden_passive_spell_indices(engine, uid) -> frozenset[int]:
    if not is_classic_human_unit(engine, uid):
        return frozenset()
    return _CLASSIC_PASSIVE_INDICES.get(_unit_serial(engine, uid), frozenset())


def _emit_classic_event(engine, message: str):
    if not message:
        return
    if not hasattr(engine, '_pending_battle_events') or engine._pending_battle_events is None:
        engine._pending_battle_events = []
    engine._pending_battle_events.append(message)


def _find_spell(engine, uid, index: int):
    char = engine.get_char(uid)
    spells = char.spells or engine.load_spells(uid)
    return next((s for s in spells if s.get('index') == index), None)


def _nearest_enemy_dist(engine, uid):
    base = engine._resolve_uid(uid)
    il = engine._get_initiative()
    own = engine._unit_il_entry(base, il) or {}
    own_coord = own.get('coord', '')
    if not own_coord:
        return None
    dists = []
    for enemy in engine._enemy_targets(base):
        if (engine._get_combat_hp(enemy) or 0) <= 0:
            continue
        ent = engine._unit_il_entry(enemy, il) or {}
        if ent.get('coord'):
            dists.append(_chebyshev_dist(own_coord, ent['coord']))
    return min(dists) if dists else None


def _sync_y14_auto_stance(engine, uid, *, announce=True):
    base = engine._resolve_uid(uid)
    char = engine.get_char(base)
    if not char or getattr(char, 'phase', 2) != 2:
        return
    if (engine._get_combat_hp(base) or 0) <= 0 or engine._is_dying(base):
        return
    dist = _nearest_enemy_dist(engine, base)
    desired = 'brave' if dist is not None and dist <= 2 else 'swift'
    current = getattr(char, '_y14_mode', None)
    has_mode_buff = any(
        e.get('sourceUserId') == base and e.get('spellIndex') in (11, 12)
        for e in engine._get_effects()
    )
    if current == desired and has_mode_buff:
        return
    engine._y14_set_mode(base, desired)
    if announce:
        label = '勇气' if desired == 'brave' else '迅捷'
        _emit_classic_event(engine, f'【经典被动】{char.name} 自动切换至{label}架势')


def _ensure_y16_inspiration(engine, uid):
    base = engine._resolve_uid(uid)
    char = engine.get_char(base)
    if not char or (engine._get_combat_hp(base) or 0) <= 0 or engine._is_dying(base):
        return
    effects = engine._get_effects()
    if any(
        e.get('targetUserId') == base
        and e.get('classicPassive') == 'y16_inspiration'
        and e.get('remainingRounds', 0) > 0
        for e in effects
    ):
        return
    effects.append({
        'type': 'buff',
        'remainingRounds': 99,
        'skillMod': '',
        'auxType': '灵感涌动',
        'auxVal': '1d3',
        'auxCode': 0,
        'sourceUserId': base,
        'targetUserId': base,
        'spellName': '灵感涌动',
        'spellIndex': 1,
        'effectKey': 'classic_y16_inspiration',
        'persistent': 1,
        'stackable': 1,
        'exclude': [],
        'sourcePassive': True,
        'turn_mp_refund': '1d3',
        'classicPassive': 'y16_inspiration',
    })
    engine._set_effects(effects)
    _emit_classic_event(engine, f'【经典被动】{char.name} 激活「灵感涌动」（施法后每回合自动返还 1d3 MP）')


def _run_y17_passives(engine, uid, *, allow_sustain: bool):
    base = engine._resolve_uid(uid)
    char = engine.get_char(base)
    if not char or (engine._get_combat_hp(base) or 0) <= 0 or engine._is_dying(base):
        return
    if engine._y17_disabled(base) or not engine._can_cast_active_skill(base):
        return
    rules = engine._y17_rules(base)
    if not rules:
        return

    # 1. 自动凝血兵刃（血刃，使血月斩击可直接施放）
    if (
        not engine._y17_blade(base)
        and engine._get_blood(base) >= rules.get('blade_ml', 100)
        and char.get_attr('魔力', 0) >= 1
    ):
        spell5 = _find_spell(engine, base, 5)
        if spell5:
            res = engine._y17_execute(base, base, dict(spell5, _blood_options={'form': 'sword'}))
            if getattr(res, 'committed', True):
                _emit_classic_event(engine, f'【经典被动】{char.name} 自动凝聚血刃')

    # 2. 自动凝血护甲（保留血液余量，避免断输出）
    has_guard = any(
        e.get('bloodGuard') and e.get('targetUserId') == base and e.get('remainingRounds', 0) > 0
        for e in engine._get_effects()
    )
    armor_ml = rules.get('armor_ml', 300)
    if (
        not has_guard
        and engine._get_blood(base) >= armor_ml * 2
        and char.get_attr('魔力', 0) >= 1
    ):
        spell3 = _find_spell(engine, base, 3)
        if spell3:
            res = engine._y17_execute(base, base, dict(spell3, _blood_options={'blood': armor_ml}))
            if getattr(res, 'committed', True):
                armor = min(rules.get('armor_cap', 12), rules.get('armor_per_unit', 2))
                _emit_classic_event(engine, f'【经典被动】{char.name} 自动凝聚 {armor} 点凝血护甲')

    if not allow_sustain:
        return

    # 3. 自动血染回蓝（低魔力且高储血时触发）
    mp = char.get_attr('魔力', 0)
    mp_max = char.get_attr('魔力上限', mp) or mp
    cape_ml = rules.get('cape_ml', 1000)
    cape_mp = rules.get('cape_mp', 4)
    slash_reserve = rules.get('slash_base_ml', 500)
    if (
        mp <= mp_max // 2
        and (mp_max - mp) >= cape_mp
        and engine._get_blood(base) >= cape_ml + slash_reserve
        and mp >= 1
    ):
        spell10 = _find_spell(engine, base, 10)
        if spell10:
            res = engine._y17_execute(base, base, dict(spell10, _blood_options={'units': 1}))
            if getattr(res, 'committed', True):
                _emit_classic_event(engine, f'【经典被动】{char.name} 触发「血染披风」（消耗 {cape_ml}ml 血液回复 {cape_mp} MP）')

    # 4. 自动血球疗愈（范围内存在明显轻伤的友方/自身时触发）
    ball_ml = rules.get('ball_ml', 500)
    ball_heal = rules.get('ball_heal', 4)
    if (
        engine._get_blood(base) >= ball_ml * 2
        and char.get_attr('魔力', 0) >= 4
        and char.get_attr('理智', 0) >= 5
    ):
        heal_target = engine._y17_heal_target(base)
        if heal_target:
            t_char = engine.get_char(heal_target)
            t_hp = engine._hp_safe(heal_target, 0)
            t_max = t_char.get_attr('体力上限', t_hp) if t_char else t_hp
            missing = max(0, t_max - t_hp)
            if missing >= min(ball_heal, max(2, t_max // 3)):
                spell7 = _find_spell(engine, base, 7)
                if spell7:
                    res = engine._y17_execute(
                        base,
                        heal_target,
                        dict(spell7, _blood_options={'units': 1, 'target': heal_target}),
                    )
                    if getattr(res, 'committed', True):
                        t_name = t_char.name if t_char else heal_target
                        _emit_classic_event(engine, f'【经典被动】{char.name} 触发「凝血式-存」为 {t_name} 治疗')


def on_battle_start(engine):
    """Install initial classic-human temporary passives right after battle start."""
    if not engine or not getattr(engine, '_classic_play', False):
        return
    seen = set()
    for entry in engine._get_initiative():
        if entry.get('isSummon'):
            continue
        base = engine._resolve_uid(entry['userId'])
        if base in seen or not is_classic_human_unit(engine, base):
            continue
        seen.add(base)
        serial = _unit_serial(engine, base)
        if serial == 'Y14':
            _sync_y14_auto_stance(engine, base, announce=True)
        elif serial == 'Y16':
            _ensure_y16_inspiration(engine, base)
        elif serial == 'Y17':
            _run_y17_passives(engine, base, allow_sustain=False)


def on_turn_start(engine, uid):
    """Run idempotent per-round turn-start passives for classic-human units."""
    if not is_classic_human_unit(engine, uid) or _is_summon_unit(engine, uid):
        return
    base = engine._resolve_uid(uid)
    char = engine.get_char(base)
    if not char or (engine._get_combat_hp(base) or 0) <= 0 or engine._is_dying(base):
        return
    round_num = (engine._get_state() or {}).get('round', 1)
    serial = getattr(char, 'serial', '')
    if serial == 'Y14':
        _sync_y14_auto_stance(engine, base, announce=True)
        if getattr(char, 'phase', 2) == 3:
            last = getattr(char, '_classic_y14_dash_round', None)
            has_dash = any(
                e.get('sourceUserId') == base and e.get('spellIndex') == 19 and e.get('remainingRounds', 0) > 0
                for e in engine._get_effects()
            )
            if (
                last != round_num
                and not has_dash
                and char.get_attr('魔力', 0) >= 5
                and engine._can_cast_active_skill(base)
            ):
                spell19 = _find_spell(engine, base, 19)
                if spell19:
                    char._classic_y14_dash_round = round_num
                    res = engine._execute_spell(base, base, spell19)
                    if getattr(res, 'committed', True):
                        _emit_classic_event(engine, f'【经典被动】{char.name} 自动触发「音速冲刺」')
    elif serial == 'Y16':
        _ensure_y16_inspiration(engine, base)
    elif serial == 'Y17':
        last = getattr(char, '_classic_y17_turn_round', None)
        if last != round_num:
            char._classic_y17_turn_round = round_num
            _run_y17_passives(engine, base, allow_sustain=True)


def on_after_move(engine, uid):
    """After a human-controlled Y14 moves in Phase 2, update auto stance immediately."""
    if not is_classic_human_unit(engine, uid) or _is_summon_unit(engine, uid):
        return
    if _unit_serial(engine, uid) == 'Y14':
        _sync_y14_auto_stance(engine, uid, announce=True)


def on_unit_downed(engine, uid, damage_source=None):
    """Y17 classic-human passive: once per battle death/dying blood retaliation."""
    if not is_classic_human_unit(engine, uid) or _is_summon_unit(engine, uid):
        return
    if getattr(engine, '_in_classic_downed', False):
        return
    base = engine._resolve_uid(uid)
    char = engine.get_char(base)
    if not char or getattr(char, 'serial', '') != 'Y17':
        return
    if getattr(char, '_classic_sacrifice_used', False):
        return
    enemies = [
        t for t in engine._enemy_targets(base)
        if (engine._get_combat_hp(t) or 0) > 0
    ]
    if not enemies:
        return
    target = None
    if damage_source:
        src_base = engine._resolve_uid(damage_source)
        if src_base in enemies:
            target = src_base
    if not target:
        il = engine._get_initiative()
        own_coord = (engine._unit_il_entry(base, il) or {}).get('coord', '')
        if own_coord:
            target = min(
                enemies,
                key=lambda t: _chebyshev_dist(own_coord, (engine._unit_il_entry(t, il) or {}).get('coord', '') or own_coord),
            )
        else:
            target = enemies[0]
    char._classic_sacrifice_used = True
    dmg = max(1, (char.get_attr('体力上限', 9) or 9) // 2)
    engine._in_classic_downed = True
    try:
        text = engine._apply_spell_damage(base, target, str(dmg), 0, 0, spell_name='祭炼遗愿')
        _emit_classic_event(engine, f'【经典被动】{char.name} 触发「祭炼遗愿」：{text.strip()}')
    finally:
        engine._in_classic_downed = False


def _merge_skill_group(base_skill: dict, name: str, options: list[dict], *, targeted: bool = False) -> dict:
    available_opts = [o for o in options if o.get('available')]
    rep = available_opts[0] if available_opts else (options[0] if options else base_skill)
    merged = dict(base_skill)
    merged['name'] = name
    merged['command'] = rep['command']
    merged['index'] = rep['index']
    merged['available'] = bool(available_opts)
    merged['reason'] = '' if available_opts else (rep.get('reason') or '当前无法使用')
    merged['cooldown'] = min((int(o.get('cooldown') or 0) for o in options), default=int(base_skill.get('cooldown') or 0))
    merged['merged_targeted'] = targeted
    merged['merged_options'] = [
        {
            'index': o['index'],
            'label': o['label'],
            'command': o['command'],
            'available': bool(o['available']),
            'reason': o.get('reason', ''),
            'mp_cost': o.get('mp_cost', 0),
        }
        for o in options
    ]
    return merged


def classic_turn_skills(engine, uid, raw_skills: list[dict]) -> list[dict]:
    """Streamline active skills for human-controlled units in minigame classic mode (<=4 active + basic <=5)."""
    if not is_classic_human_unit(engine, uid):
        return raw_skills
    base = engine._resolve_uid(uid)
    char = engine.get_char(base)
    serial = getattr(char, 'serial', '') if char else ''
    if serial not in ('Y14', 'Y16', 'Y17'):
        return raw_skills

    hidden = _CLASSIC_PASSIVE_INDICES.get(serial, frozenset())
    by_idx = {s['index']: s for s in raw_skills}

    if serial == 'Y17':
        return [s for s in raw_skills if s['index'] not in hidden]

    if serial == 'Y16':
        current_wpn = char.get_str('_weapon_name') or 'staff'
        result = []
        switch_inserted = False
        summon_inserted = False
        for s in raw_skills:
            idx = s['index']
            if idx in hidden:
                continue
            if idx in (7, 8, 9):
                if not switch_inserted:
                    switch_inserted = True
                    opts = []
                    for wi in (7, 8, 9):
                        ws = by_idx.get(wi)
                        wpn_key, wpn_label = _Y16_WEAPON_LABELS[wi]
                        if not ws or wpn_key == current_wpn:
                            continue
                        opts.append(dict(ws, label=f'切换·{wpn_label}'))
                    if opts:
                        result.append(_merge_skill_group(opts[0], '切换兵武', opts, targeted=False))
                continue
            if idx in (2, 3):
                if not summon_inserted:
                    summon_inserted = True
                    opts = []
                    for si in (2, 3):
                        ss = by_idx.get(si)
                        if not ss:
                            continue
                        spell_obj = _find_spell(engine, base, si)
                        preflight = engine._y16_preflight(base, spell_obj, check_cost=False) if spell_obj else ''
                        opt_avail = bool(ss['available']) and not preflight
                        opts.append(dict(
                            ss,
                            label=ss['name'],
                            available=opt_avail,
                            reason=ss['reason'] or preflight,
                        ))
                    if opts:
                        result.append(_merge_skill_group(opts[0], '月影召唤', opts, targeted=False))
                continue
            result.append(s)
        return result

    # Y14 (three cartridge phases)
    phase = getattr(char, 'phase', 2)
    ejected_mask = char.get_attr('永久移除阶段') or 0
    mode = getattr(char, '_y14_mode', 'swift')
    rings = engine._get_counter(base, 'rings')
    result = []
    cart_inserted = False
    barrage_inserted = False
    slash3_inserted = False
    ring_inserted = False
    for s in raw_skills:
        idx = s['index']
        if idx in hidden:
            continue
        if idx in (1, 2, 3):
            if not cart_inserted:
                cart_inserted = True
                opts = []
                for ci in (1, 2, 3):
                    cs = by_idx.get(ci)
                    if not cs or ci == phase or (ejected_mask & (1 << ci)):
                        continue
                    opts.append(dict(cs, label=f'切至 {_Y14_CARTRIDGE_LABELS[ci]}'))
                if opts:
                    result.append(_merge_skill_group(opts[0], '卡带切换', opts, targeted=False))
            continue
        if idx in (5, 6):
            if not barrage_inserted:
                barrage_inserted = True
                opts = [
                    dict(by_idx[bi], label=by_idx[bi]['name'])
                    for bi in (5, 6) if bi in by_idx
                ]
                if opts:
                    result.append(_merge_skill_group(opts[0], 'S弹幕', opts, targeted=True))
            continue
        if idx in (9, 10):
            active_sword_idx = 9 if mode == 'swift' else 10
            if idx == active_sword_idx:
                result.append(s)
            continue
        if idx in (14, 15):
            if not slash3_inserted:
                slash3_inserted = True
                opts = [
                    dict(by_idx[si], label=by_idx[si]['name'])
                    for si in (14, 15) if si in by_idx
                ]
                if opts:
                    result.append(_merge_skill_group(opts[0], '三连斩', opts, targeted=True))
            continue
        if idx in (21, 22):
            if not ring_inserted:
                ring_inserted = True
                chosen_idx = 22 if rings >= 2 and 22 in by_idx else (21 if 21 in by_idx else idx)
                chosen = dict(by_idx[chosen_idx])
                chosen['name'] = '金环回收'
                if rings < 1:
                    chosen['available'] = False
                    chosen['reason'] = chosen['reason'] or '资源不足'
                result.append(chosen)
            continue
        result.append(s)
    return result


def smart_blood_param_candidates(engine, uid, spell: dict) -> list[dict]:
    """Ordered parameter candidates for one-click smart casting Y17 spells."""
    if not engine or not spell or not engine._is_y17(uid):
        return [{}]
    base = engine._resolve_uid(uid)
    kind = engine._y17_spell_kind(base, spell)
    allowed = set(BLOOD_INPUTS.get(kind, {}))
    if not allowed:
        return [{}]
    if kind == 'spear':
        spears = engine._y17_spears(base)
        acts = engine._get_my_actions(uid)
        if spears and acts.get('主动', 0) > 0:
            return [{'mode': 'throw'}, {'mode': 'create'}]
        return [{'mode': 'create'}, {'mode': 'throw'}]
    if kind in ('arcana', 'sacrifice', 'war'):
        return [{}]
    try:
        raw = engine._y17_ai_options(base, spell) or {}
    except Exception:
        raw = {}
    filtered = {k: v for k, v in raw.items() if k in allowed}
    if filtered:
        return [filtered, {}]
    return [{}]


def smart_merged_option_order(engine, uid, skill_name: str, options: list[dict]) -> list[dict]:
    """Order merged sub-options so index 0 is the smartest one-click default."""
    if len(options) <= 1:
        return options
    base = engine._resolve_uid(uid)
    char = engine.get_char(base)
    serial = getattr(char, 'serial', '') if char else ''
    preferred_index = None

    if serial == 'Y14':
        if skill_name == '卡带切换':
            phase = getattr(char, 'phase', 2)
            dist = _nearest_enemy_dist(engine, base)
            hp = engine._get_combat_hp(base) or 0
            hp_max = max(1, char.get_attr('体力上限', hp) or hp)
            if phase == 2:
                preferred_index = 3 if hp * 2 <= hp_max else 1
            elif phase == 1:
                preferred_index = 2 if (dist is not None and dist <= 3) else 3
            else:
                preferred_index = 2 if (dist is not None and dist <= 3) else 1
        elif skill_name == 'S弹幕':
            rec = options[0].get('recommended')
            tgt = engine.characters.get(engine._resolve_uid(rec)) if rec else None
            dodge = tgt.get_attr('闪避', 50) if tgt else 50
            preferred_index = 6 if dodge >= 65 else 5
        elif skill_name == '三连斩':
            rec = options[0].get('recommended')
            tgt = engine.characters.get(engine._resolve_uid(rec)) if rec else None
            dodge = tgt.get_attr('闪避', 50) if tgt else 50
            can_counter = tgt.get_attr('可反击', 0) if tgt else 0
            preferred_index = 15 if (dodge >= 60 or can_counter) else 14
    elif serial == 'Y16':
        if skill_name == '切换兵武':
            _, _, energy_tier = engine._y16_resource_state(base)
            dist = _nearest_enemy_dist(engine, base)
            if energy_tier == 2:
                preferred_index = 9  # 剑 -> 月光王座
            elif dist is not None and dist > 6:
                preferred_index = 8  # 弓 -> 远程
            else:
                preferred_index = 7  # 法杖 -> 充能/护盾
        elif skill_name == '月影召唤':
            _, moon_alive, _ = engine._y16_resource_state(base)
            preferred_index = 3 if moon_alive else 2

    if preferred_index is None:
        return options
    return sorted(options, key=lambda opt: 0 if opt.get('index') == preferred_index else 1)

