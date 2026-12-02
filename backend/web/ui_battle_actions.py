from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    __conditional_annotations__: Any = None

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    BadRequest: Any = None
    Conflict: Any = None
    Forbidden: Any = None
    active: Any = None
    app: Any = None
    body: Any = None
    cake_unavailable_reason: Any = None
    cell_skill_options: Any = None
    clean: Any = None
    clone_engine: Any = None
    controller: Any = None
    emit: Any = None
    engine_for: Any = None
    guard: Any = None
    invoke: Any = None
    jsonify: Any = None
    ns: Any = None
    pending_for: Any = None
    public: Any = None
    re: Any = None
    reactions: Any = None
    room_for: Any = None
    room_random: Any = None
    secrets: Any = None
    session_id: Any = None
    spell_info: Any = None
    spell_target_uids: Any = None
    time: Any = None

"""Existing UI functions lifted from registration without changing their bodies."""

def action_payload(room, eng, data):
    if room.get('classic') and not room['classic']['started']:
        raise Conflict('请先确认开战设置')
    entry = active(eng)
    if not entry:
        raise Conflict('当前没有行动角色')
    uid = data.get('actor') if (eng._get_state() or {}).get('phase') == 'preparation' else entry['userId']
    if uid not in eng.characters and not eng._unit_il_entry(uid, eng._get_initiative()):
        raise BadRequest('行动角色不存在')
    who = controller(room, eng, uid)
    if who != session_id():
        raise Forbidden('该角色由其他玩家或 AI 控制')
    cmd, target = data.get('command', ''), data.get('target', '')
    if not isinstance(cmd, str) or not isinstance(target, str):
        raise BadRequest('行动和目标必须为字符串')
    physical_ids = {eng._resolve_uid(e['userId']) for e in eng._battle_unit_entries()}
    grave_ids = set(getattr(eng, '_graveyard', {}))
    target_mode = target if target in ('R', 'RP') else ''
    if target_mode:
        target = ''
    if target and target not in physical_ids | grave_ids:
        raise BadRequest('目标单位不存在')
    if not re.fullmatch(r'\.s\d+|\.a s\d+|\.a m [A-P](?:[1-9]|1[0-6])|\.a eat|\.a give|\.i end', cmd):
        raise BadRequest('无效的行动')
    if pending_for(room):
        raise Conflict('请先处理当前防御反应')
    slot_uid = entry['userId']
    payload = dict(player_id=who, action=cmd, target=target, args=target_mode, _ui_target=target or None,
                   restim_mode=room['settings']['DEFAULT_RESTIM_MODE'],
                   allow_failed_reaction=int(room['settings']['ALLOW_FAILED_REACTION']))
    for key in ('skill_name', 'skill_value', 'damage_dice', 'penetration', 'lethality',
                'count', 'bp_suffix', 'restim_mode', 'allow_failed_reaction'):
        if key in data and not (room.get('classic') or room.get('classic_melee')):
            payload[key] = data[key]
    if 'cake_item' in data or 'cake_source' in data:
        item, source = data.get('cake_item'), data.get('cake_source')
        if cmd != '.a eat' or not isinstance(item, str) or not item or source not in ('personal', 'shared'):
            raise BadRequest('请选择蛋糕种类和库存来源')
        payload.update(_ui_cake_item=item, _ui_cake_source=source)
    if cmd == '.a give':
        if not target or eng._battle_team_of(target) != eng._battle_team_of(uid) or eng._resolve_uid(target) == eng._resolve_uid(uid):
            raise BadRequest('请选择其他同队角色')
        payload['action'] += ' ' + (eng._unit_il_entry(target, eng._get_initiative()) or {}).get('name', eng.get_char(target).name)
    if cmd.startswith('.s') or cmd.startswith('.a s'):
        sn = int(cmd.split('s')[-1])
        if sn:
            if getattr(eng, '_classic_play', False):
                from config.classic_play import hidden_passive_spell_indices
                if sn in hidden_passive_spell_indices(eng, uid):
                    raise BadRequest('该技能在经典手动模式下已转为自动被动')
            spell = next((s for s in eng.load_spells(uid) if s['index'] == sn), None)
            if not spell:
                raise BadRequest('技能不存在')
            info = spell_info(eng, uid, spell)
            if not info['available']:
                raise BadRequest(info['reason'])
            params = data.get('params') if (room.get('classic') or room.get('classic_melee')) else None
            if params is not None:
                choices = info.get('inputs', {})
                if not isinstance(params, dict) or set(params) - set(choices):
                    raise BadRequest('该技能不接受这些参数')
                for key, value in params.items():
                    allowed = choices[key]
                    if (allowed and value not in allowed) or (not allowed and (type(value) is not int or not 0 <= value <= 99999999)):
                        raise BadRequest('技能参数无效')
                payload['_ui_spell_options'] = params
                if params.get('mode') == 'throw':
                    payload['action'] = f'.s{sn}'
            valid = spell_target_uids(eng, uid, spell, info, target or uid)
            specialized = eng._is_y17(uid) and params and (params.get('mode') == 'throw' or eng._y17_spell_kind(uid, spell) == 'store')
            if target and target not in (eng._enemy_targets(uid) if specialized and params.get('mode') == 'throw' else
                    eng._ally_targets(uid, include_self=True) if specialized else valid):
                raise BadRequest('该技能不能作用于所选目标')
        elif target and target not in eng._enemy_targets(uid):
            raise BadRequest('请选择可攻击的敌方单位')
    return uid, slot_uid, payload


def execute(room, eng, data, bid):
    uid, slot_uid, payload = action_payload(room, eng, data)
    if (eng._get_state() or {}).get('phase') == 'preparation':
        if not payload['action'].startswith('.a m '):
            raise BadRequest('准备阶段仅能调整站位')
        coord = payload['action'][5:]
        md = eng._get_map()
        pt = ns['parse_coord'](coord)
        if not pt or not (0 <= pt[0] < md['width'] and 0 <= pt[1] < md['height']):
            raise BadRequest('位置超出地图')
        if coord in md.get('occupants', {}) or md.get('obstacles', {}).get(coord):
            raise BadRequest('该位置已被占用')
        md['occupants'] = {k: v for k, v in md['occupants'].items() if eng._resolve_uid(v) != eng._resolve_uid(uid)}
        md['occupants'][coord] = eng._resolve_uid(uid)
        eng._set_map(md)
        il = eng._get_initiative()
        for e in il:
            if eng._resolve_uid(e['userId']) == eng._resolve_uid(uid):
                e.update(coord=coord, _anchor_coord=coord)
        eng._set_initiative(il)
        return {'output': f'{eng.get_char(uid).name} 调整站位至 {coord}'}
    if data['command'] in ('.a eat', '.a give'):
        reason = cake_unavailable_reason(eng, slot_uid)
        if reason:
            raise BadRequest(reason)
    before = dict(eng._get_my_actions(slot_uid)) if (room.get('classic') or room.get('classic_melee')) else None
    eng._manual_attack_bp = payload.get('bp_suffix', '')
    try:
        result = invoke('submit_action', bid, payload)
        if before is not None:
            after = eng._get_my_actions(slot_uid)
            result['classic_committed'] = bool(result.get('needs_reaction') or
                (eng._get_state() or {}).get('phase') == 'ended' or
                active(eng) is None or active(eng)['userId'] != slot_uid or
                any(after.get(key, 0) < val for key, val in before.items()))
            if not result['classic_committed'] and data['command'] != '.i end':
                raise BadRequest(result.get('output') or '该行动不可执行')
        return result
    finally:
        eng._manual_attack_bp = ''


def preview_action(code):
    data = body()
    with guard, ns['_lock']:
        room = room_for(code)
        eng = engine_for(room)
        if data.get('revision') != room['revision']:
            raise Conflict('战况已更新，请重新选择行动')
        # Run the actual handler on an isolated engine and restore random state.
        # Thus previews cannot charge resources, reveal future dice, or drift rules.
        clone = clone_engine(eng)
        temp = 'preview_' + secrets.token_hex(8)
        ns['_battles'][temp] = clone
        rng = clone._rng.getstate()
        clone._rng.setstate(room.get('rng', rng))
        before = clean((clone._get_actions(), clone.storage, clone.characters))
        try:
            result = execute(room, clone, data, temp)
            changed = before != clean((clone._get_actions(), clone.storage, clone.characters)) or bool(ns['_pending_reactions'].get(temp))
            if not changed:
                raise BadRequest(result.get('output', '该行动不可执行'))
            # Dice and outcomes intentionally never leave this dry run.
            return jsonify(valid=True, message='行动可执行；检定与随机费用将在确认后结算',
                           revision=room['revision'])
        finally:
            clone._rng.setstate(rng)
            ns['_battles'].pop(temp, None)
            ns['_pending_reactions'].pop(temp, None)


def action_options(code):
    data = body()
    with guard, ns['_lock']:
        room = room_for(code)
        eng = engine_for(room)
        if data.get('revision') != room['revision']:
            raise Conflict('战况已更新，请重新选择行动')
        entry = active(eng)
        if not entry:
            return jsonify(targets=[], cells=[])
        phase = (eng._get_state() or {}).get('phase')
        prep = phase == 'preparation'
        uid = data.get('actor') if prep else entry['userId']
        if not uid or controller(room, eng, uid) != session_id():
            raise Forbidden('不能操作此角色')
        command = data.get('command', '')
        if command == 'cell_skills':
            if phase != 'active' or pending_for(room):
                raise Conflict('当前无法选择技能')
            md, coord = eng._get_map(), data.get('coord')
            point = ns['parse_coord'](coord) if isinstance(coord, str) and len(coord) <= 3 else None
            if not point or not (0 <= point[0] < md['width'] and 0 <= point[1] < md['height']):
                raise BadRequest('位置超出地图')
            coord = ns['format_coord'](*point)
            return jsonify(skills=cell_skill_options(room, eng, uid, coord), revision=room['revision'])
        if command == 'move':
            md, cells = eng._get_map(), []
            # Use exactly the engine's validator on throwaway copies. No path
            # or movement-distance rules are reimplemented in the browser.
            for y in range(md['height']):
                for x in range(md['width']):
                    coord = ns['format_coord'](x, y)
                    if prep:
                        valid = coord not in md['occupants'] and not md.get('obstacles', {}).get(coord)
                    else:
                        clone = clone_engine(eng)
                        rng = eng._rng.getstate()
                        try:
                            valid = clone._get_my_actions(uid).get('附加', 0) > 0 and clone._get_my_actions(uid).get('主动', 0) > 0 and ns['action_committed'](clone._move_explicit(uid, coord))
                        finally:
                            eng._rng.setstate(rng)
                    if valid:
                        cells.append(coord)
            return jsonify(cells=cells, targets=[], revision=room['revision'])
        if command == '.a give':
            targets = [] if prep or cake_unavailable_reason(eng, uid) else eng._ally_targets(uid, include_self=False)
        elif command == '.s0':
            targets = eng._enemy_targets(uid)
        else:
            match = re.fullmatch(r'\.(?:a )?s(\d+)', command)
            spell = next((s for s in eng.load_spells(uid) if match and s['index'] == int(match.group(1))), None)
            if not spell:
                raise BadRequest('技能不存在')
            effects = spell.get('effects', [])
            targets = [g['uid'] for e in effects if e.get('type') == 19 for g in eng._revive_candidates(uid, e)]
            if not targets:
                candidates = [e['userId'] for e in eng._battle_unit_entries()]
                rng = eng._rng.getstate()
                try:
                    targets = [t for t in candidates if any(t in eng._resolve_effect_targets(uid, t, e) for e in effects)]
                finally:
                    eng._rng.setstate(rng)
        return jsonify(cells=[], targets=targets, revision=room['revision'])


def submit_ui_action(code):
    data = body()
    with guard, ns['_lock']:
        room = room_for(code)
        rid = str(data.get('request_id', ''))
        if not rid or len(rid) > 100:
            raise BadRequest('缺少有效请求 ID')
        key = session_id() + ':' + rid
        if key in room['requests']:
            return jsonify(public(room))
        if data.get('revision') != room['revision']:
            raise Conflict('战况已更新，请重新选择行动')
        eng = engine_for(room)
        with room_random(room):
            if data.get('choice'):
                if room.get('classic') or room.get('classic_melee'):
                    raise BadRequest('经典战斗的防御反应由设置的策略处理')
                p = pending_for(room)
                if not p:
                    raise Conflict('当前没有待处理的反应')
                if controller(room, eng, p.get('def_uid', '')) != session_id():
                    raise Forbidden('此防御反应需要由对应角色的玩家处理')
                choice = data['choice']
                if choice not in ('dodge', 'counter', 'block') or not p.get('can_' + choice, choice != 'block'):
                    raise BadRequest('该反应方式不可用')
                result = {'output': reactions.resolve(room, choice, data.get('bp_suffix', ''))}
                kind = 'reaction'
            else:
                result = execute(room, eng, data, room['battle_id'])
                kind = 'action'
                if room.get('classic') and result.get('classic_committed') and data.get('command') != '.i end' and not room['classic']['participated']:
                    room['classic']['participated'] = True
                    room['_classic_first_action'] = True
                if room.get('classic_melee') and result.get('classic_committed') and data.get('command') != '.i end':
                    app.extensions['combat_ui']['classic_melee'].mark_participated(room, session_id())
            eng._check_and_mark_end(eng._get_state())
        emit(room, kind, result.get('output', ''))
        response = public(room)
        room['requests'][key] = True
        while len(room['requests']) > 200:
            room['requests'].popitem(last=False)
        room['touched'] = time.time()
        return jsonify(response)

