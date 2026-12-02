from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    __conditional_annotations__: Any = None

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    PvPFullBattleEngine: Any = None
    ReactionNeeded: Any = None
    USE_DYING_SYSTEM: Any = None
    _battle_setting: Any = None
    _battles: Any = None
    _build_turn_announcement: Any = None
    _char_summary: Any = None
    _command_payload: Any = None
    _debug_log: Any = None
    _find_chdata_by_serial: Any = None
    _get_player_controlled_characters: Any = None
    _initiative_list_text: Any = None
    _is_human_controlled: Any = None
    _load_q_table_pvp: Any = None
    _lock: Any = None
    _pending_reactions: Any = None
    _run_ai_turns: Any = None
    _serialize_battle_state: Any = None
    characters_data_pvp: Any = None
    format_coord: Any = None
    has_timing: Any = None
    math: Any = None
    merge_character: Any = None
    rank_text: Any = None
    success_rank: Any = None
    uuid: Any = None

"""Existing battle workflows with request parsing and Flask responses removed."""

def create_battle(data):
    if not data:
        return _command_payload({'error': True, 'message': '无效的请求数据'}), 400

    group_id = data.get('group_id', str(uuid.uuid4())[:8])
    mode = data.get('mode', 'pvp')  # 'pvp' or 'pve' or 'multi_pvp'

    _debug_log(f'=== /api/pvp/create ENTRY === group={group_id} mode={mode!r}')
    _debug_log(f'  request keys: {sorted(data.keys())}')
    if mode == 'multi_pvp':
        _debug_log(f'  team_a={data.get("team_a", [])} team_b={data.get("team_b", [])}')
        _debug_log(f'  player_bindings keys={list(data.get("player_bindings", {}).keys())}')
    if data.get('characters'):
        _debug_log(f'  js_characters uids={list(data["characters"].keys())}')

    with _lock:
        if group_id in _battles:
            if getattr(_battles[group_id], '_sealdice_settlement', None):
                return _command_payload(error=True, code='card_sync_pending',
                               message='旧战斗尚未同步人物卡，请先使用 .btaend'), 409
            return _command_payload(error=True, message='该群已有对局，请先显式结束旧对局'), 409

        engine = PvPFullBattleEngine()
        seed = data.get('seed')
        if seed is not None:
            if type(seed) is not int or not 0 <= seed < 2**63:
                return _command_payload(error=True, message='种子必须是非负整数'), 400
            engine._rng.seed(seed)
        engine.group_id = group_id
        engine.team_label_mode = 'neutral' if mode in ('multi_pvp', 'classic_melee') else 'friendly'
        engine.use_dying_system = USE_DYING_SYSTEM  # apply backend config toggle
        all_uids = []

        # ── Load characters ──
        js_characters = data.get('characters', {})
        for uid, js_data in js_characters.items():
            merge_character(engine, uid, js_data)
            all_uids.append(uid)

        # ── PvE mode: self (from chData) + allies vs opponents ──
        human_uid = None  # which uid the human player controls
        if mode == 'pve':
            opponent_serials = data.get('opponent_serials', [])
            self_serial = data.get('self_serial', '')
            ally_serials = data.get('ally_serials', [])
            player_uid = data.get('player_uid', '')

            from catalog.characters_data_pvp import load_character_to_engine

            # ── Load self character entirely from chData (the human player) ──
            self_data = _find_chdata_by_serial(self_serial)
            if not self_data:
                return _command_payload({'error': True, 'message': f'未找到角色: {self_serial}'}), 400
            self_uid = player_uid or f"self_{self_serial}_{engine._rng.randint(1000, 9999)}"
            load_character_to_engine(engine, self_data, self_uid)
            engine.get_char(self_uid).name = self_data.get('name', self_serial)
            if not self_data.get('pre_transformed'):
                engine.process_command(self_uid, '.hs')
            all_uids.append(self_uid)
            human_uid = self_uid

            # ── Load ally characters (from chData) ──
            for a_serial in ally_serials:
                a_data = _find_chdata_by_serial(a_serial)
                if a_data:
                    a_uid = f"ally_{a_serial}_{engine._rng.randint(1000, 9999)}"
                    load_character_to_engine(engine, a_data, a_uid)
                    engine.get_char(a_uid).name = a_data.get('name', 'AI队友')
                    if not a_data.get('pre_transformed'):
                        engine.process_command(a_uid, '.hs')
                    all_uids.append(a_uid)

            # ── Load opponent characters from specified serials (or random if empty) ──
            if opponent_serials:
                for o_serial in opponent_serials:
                    o_data = _find_chdata_by_serial(o_serial)
                    if o_data:
                        o_uid = f"opp_{o_serial}_{engine._rng.randint(1000, 9999)}"
                        load_character_to_engine(engine, o_data, o_uid)
                        engine.get_char(o_uid).name = o_data.get('name', o_serial)
                        if not o_data.get('pre_transformed'):
                            engine.process_command(o_uid, '.hs')
                        all_uids.append(o_uid)
            else:
                # No opponents specified → generate random opponents (same size as player team)
                player_team_size = 1 + len(ally_serials)  # self + allies
                team_serials = {self_serial} | set(ally_serials)
                ai_candidates = [c for c in characters_data_pvp.ALL_CHARACTERS
                                 if c.get('serial', '') not in team_serials]
                if len(ai_candidates) < player_team_size:
                    team_prefixes = {s[0] for s in team_serials if s}
                    ai_candidates = [c for c in characters_data_pvp.ALL_CHARACTERS
                                     if c.get('serial', '')[:1] not in team_prefixes]
                engine._rng.shuffle(ai_candidates)
                for i in range(min(player_team_size, len(ai_candidates))):
                    ai_data = ai_candidates[i]
                    ai_uid = f"opp_{ai_data.get('serial', '')}_{engine._rng.randint(1000, 9999)}"
                    load_character_to_engine(engine, ai_data, ai_uid)
                    engine.get_char(ai_uid).name = ai_data.get('name', 'AI对手')
                    engine.get_char(ai_uid).serial = ai_data.get('serial', '')
                    if not ai_data.get('pre_transformed'):
                        engine.process_command(ai_uid, '.hs')
                    all_uids.append(ai_uid)

            engine._human_uid = human_uid  # deprecated: kept for backward compat, prefer _player_controllers
            # Register human player via unified _player_controllers
            if not hasattr(engine, '_player_controllers'):
                engine._player_controllers = {}
            if not hasattr(engine, '_ai_overrides'):
                engine._ai_overrides = {}
            if not hasattr(engine, '_ai_override_state'):
                engine._ai_override_state = {}
            engine._player_controllers[human_uid] = [player_uid]

        # ── Multi-PvP mode: team_a vs team_b with optional player bindings ──
        if mode == 'multi_pvp':
            from catalog.characters_data_pvp import load_character_to_engine

            team_a_serials = data.get('team_a', [])
            team_b_serials = data.get('team_b', [])
            player_bindings = data.get('player_bindings', {})

            if not team_a_serials or not team_b_serials:
                return _command_payload({'error': True, 'message': 'multi_pvp模式需要 team_a 和 team_b'}), 400

            # Clear existing characters (from js_characters merge above, if any)
            engine.characters.clear()
            all_uids.clear()

            # Initialize player controllers
            if not hasattr(engine, '_player_controllers'):
                engine._player_controllers = {}
            if not hasattr(engine, '_ai_overrides'):
                engine._ai_overrides = {}
            if not hasattr(engine, '_ai_override_state'):
                engine._ai_override_state = {}

            # ── Load team_a characters (Team Y) ──
            for serial in team_a_serials:
                cdata = _find_chdata_by_serial(serial.upper())
                if not cdata:
                    return _command_payload({'error': True, 'message': f'未找到角色: {serial}'}), 400
                uid = f"y_{serial}_{engine._rng.randint(1000, 9999)}"
                load_character_to_engine(engine, cdata, uid)
                engine.get_char(uid).name = cdata.get('name', serial)
                engine.get_char(uid).serial = serial.upper()
                if not cdata.get('pre_transformed'):
                    engine.process_command(uid, '.hs')
                all_uids.append(uid)

            # ── Load team_b characters (Team X) ──
            for serial in team_b_serials:
                cdata = _find_chdata_by_serial(serial.upper())
                if not cdata:
                    return _command_payload({'error': True, 'message': f'未找到角色: {serial}'}), 400
                uid = f"x_{serial}_{engine._rng.randint(1000, 9999)}"
                load_character_to_engine(engine, cdata, uid)
                engine.get_char(uid).name = cdata.get('name', serial)
                engine.get_char(uid).serial = serial.upper()
                if not cdata.get('pre_transformed'):
                    engine.process_command(uid, '.hs')
                all_uids.append(uid)

            # ── Set player bindings ──
            for player_id, serials in player_bindings.items():
                if not isinstance(serials, list):
                    serials = [serials]
                for serial in serials:
                    target_uid = None
                    for uid in all_uids:
                        char = engine.get_char(uid)
                        if char.serial and char.serial.upper() == serial.upper():
                            target_uid = uid
                            break
                    if target_uid:
                        base_uid = target_uid.split('__act')[0] if '__act' in str(target_uid) else target_uid
                        if base_uid not in engine._player_controllers:
                            engine._player_controllers[base_uid] = []
                        if player_id not in engine._player_controllers[base_uid]:
                            engine._player_controllers[base_uid].append(player_id)

            # Get map_size
            map_size_str = data.get('map_size', _battle_setting('DEFAULT_MAP_SIZE'))
            try:
                w_str, h_str = map_size_str.split('x')
                w, h = int(w_str), int(h_str)
            except Exception:
                w, h = map(int, _battle_setting('DEFAULT_MAP_SIZE').split('x'))
            map_data = {'width': w, 'height': h, 'entryRow': math.ceil(h / 2),
                        'obstacles': {}, 'occupants': {}}

            # ── Setup initiative ──
            engine._set_map(map_data)
            team_a_uids = [u for u in all_uids if u.startswith('y_')]
            team_b_uids = [u for u in all_uids if u.startswith('x_')]
            il = []
            for i, uid in enumerate(team_a_uids):
                char = engine.get_char(uid)
                for ai in [0]:  # single entry per character (was MAX_DYNAMIC_ACTIONS)
                    entry_id = uid if ai == 0 else f"{uid}__act{ai}"
                    row = min(h - 1, math.ceil(h / 2) + i - len(team_a_uids) // 2)
                    coord = format_coord(1, row)
                    label = f" (行动{ai+1})"
                    dex_val = char.get_attr('敏捷', 50)
                    init_roll = engine._rng.randint(1, 100)
                    il.append({'userId': entry_id, 'baseUserId': uid,
                               'name': char.name + label, 'actionIdx': ai, 'team': 'Y',
                               'dex': dex_val, 'initRoll': init_roll,
                               'initRank': success_rank(init_roll, dex_val),
                               'coord': coord, 'serial': char.serial})
                    if ai == 0:
                        map_data['occupants'][coord] = uid
            for i, uid in enumerate(team_b_uids):
                char = engine.get_char(uid)
                for ai in [0]:  # single entry per character (was MAX_DYNAMIC_ACTIONS)
                    entry_id = uid if ai == 0 else f"{uid}__act{ai}"
                    row = min(h - 1, math.ceil(h / 2) + i - len(team_b_uids) // 2)
                    coord = format_coord(w - 2, row)
                    label = f" (行动{ai+1})"
                    dex_val = char.get_attr('敏捷', 50)
                    init_roll = engine._rng.randint(1, 100)
                    il.append({'userId': entry_id, 'baseUserId': uid,
                               'name': char.name + label, 'actionIdx': ai, 'team': 'X',
                               'dex': dex_val, 'initRoll': init_roll,
                               'initRank': success_rank(init_roll, dex_val),
                               'coord': coord, 'serial': char.serial})
                    if ai == 0:
                        map_data['occupants'][coord] = uid
            il.sort(key=lambda e: (-e['initRank'], -e['dex'], e['initRoll']))
            engine._set_map(map_data)
            engine._set_initiative(il)
            # 初始化动态行动槽抑制状态（multi_pvp模式）
            for uid in all_uids:
                pass  # single-slot: no sync needed
            # 施放被动技能（timing=1），然后重新同步（buff可能改变行动力）
            for uid in all_uids:
                spells = engine.get_char(uid).spells or engine.load_spells(uid)
                for s in spells:
                    if has_timing(s.get('时机', '2'), '1'):
                        try:
                            target = engine._smart_target(uid, s)
                            engine._execute_spell(uid, target, s)
                        except ReactionNeeded:
                            pass
            engine._sync_all_initiative_slots()
            init_list = il
            # ── DEBUG: log team assignments for multi_pvp ──
            _debug_log(f"multi_pvp CREATED: team_a={team_a_serials} team_b={team_b_serials}")
            _debug_log(f"  all_uids={all_uids}")
            _debug_log(f"  initiative teams: {[(e['name'], e['team'], e['userId'][:20]) for e in il]}")
            _debug_log(f"  player_controllers: {getattr(engine, '_player_controllers', {})}")
            for uid in all_uids:
                c = engine.get_char(uid)
                _debug_log(f"  char uid={uid[:30]} name={c.name} serial={c.serial} hp={engine._get_combat_hp(uid)}")
        # ── Classic multi-team melee mode (3 or 5 teams; isolated from 2-team multi_pvp) ──
        if mode == 'classic_melee':
            from catalog.characters_data_pvp import load_character_to_engine
            from combat.melee_rules import (
                MELEE_ALLOWED_TEAM_COUNTS,
                MELEE_DEFAULT_MAP_SIZE,
                MELEE_MAX_ROUNDS,
                MELEE_OVERTIME_START_ROUND,
                compute_melee_spawns,
                melee_team_meta,
            )

            raw_teams = data.get('teams') or []
            if not isinstance(raw_teams, list) or len(raw_teams) not in MELEE_ALLOWED_TEAM_COUNTS:
                return _command_payload({'error': True, 'message': 'classic_melee模式需要 3 或 5 支队伍'}), 400

            engine.characters.clear()
            all_uids.clear()
            engine._player_controllers = {}
            engine._ai_overrides = {}
            engine._ai_override_state = {}
            engine._is_melee_battle = True
            engine._eliminated_teams = []

            team_uid_pairs = []
            team_meta_map = {}
            for t_idx, spec in enumerate(raw_teams):
                tid = str(spec.get('id', '')).strip().upper()
                serials = spec.get('serials') or []
                if not tid or not serials:
                    return _command_payload({'error': True, 'message': f'第 {t_idx + 1} 支队伍缺少有效阵容'}), 400
                meta = melee_team_meta(tid, t_idx)
                if spec.get('name'):
                    meta['name'] = str(spec['name'])[:24]
                team_meta_map[tid] = meta
                team_uids = []
                for s_idx, serial in enumerate(serials):
                    ser = str(serial).upper()
                    cdata = _find_chdata_by_serial(ser)
                    if not cdata:
                        return _command_payload({'error': True, 'message': f'未找到角色: {serial}'}), 400
                    uid = f"{tid.lower()}_{s_idx}_{ser}_{engine._rng.randint(1000, 9999)}"
                    load_character_to_engine(engine, cdata, uid)
                    engine.get_char(uid).name = cdata.get('name', ser)
                    engine.get_char(uid).serial = ser
                    if not cdata.get('pre_transformed'):
                        engine.process_command(uid, '.hs')
                    all_uids.append(uid)
                    team_uids.append(uid)
                team_uid_pairs.append((tid, team_uids))

            engine._team_order = [tid for tid, _ in team_uid_pairs]
            engine._team_meta = team_meta_map
            engine._team_roster = [(uid, tid) for tid, uids in team_uid_pairs for uid in uids]
            engine.overtime_start_round = int(
                data.get('overtime_start_round')
                or MELEE_OVERTIME_START_ROUND.get(len(team_uid_pairs), 15)
            )
            engine.max_rounds = int(
                data.get('max_rounds')
                or MELEE_MAX_ROUNDS.get(len(team_uid_pairs), 30)
            )

            default_ms = MELEE_DEFAULT_MAP_SIZE.get(len(team_uid_pairs), '14x14')
            map_size_str = data.get('map_size', default_ms)
            try:
                w_str, h_str = str(map_size_str).split('x')
                w, h = int(w_str), int(h_str)
            except Exception:
                w, h = map(int, default_ms.split('x'))
            map_data = {'width': w, 'height': h, 'entryRow': math.ceil(h / 2),
                        'obstacles': {}, 'occupants': {}}
            engine._set_map(map_data)

            spawns = compute_melee_spawns(
                w, h, [(tid, len(uids)) for tid, uids in team_uid_pairs], map_data=map_data,
            )
            il = []
            for tid, uids in team_uid_pairs:
                coords = spawns.get(tid, [])
                for i, uid in enumerate(uids):
                    char = engine.get_char(uid)
                    coord = coords[i]
                    dex_val = char.get_attr('敏捷', 50)
                    init_roll = engine._rng.randint(1, 100)
                    il.append({
                        'userId': uid, 'baseUserId': uid,
                        'name': char.name + ' (行动1)', 'actionIdx': 0, 'team': tid,
                        'dex': dex_val, 'initRoll': init_roll,
                        'initRank': success_rank(init_roll, dex_val),
                        'coord': coord, 'serial': char.serial,
                    })
                    map_data['occupants'][coord] = uid
            il.sort(key=lambda e: (-e['initRank'], -e['dex'], e['initRoll']))
            engine._set_map(map_data)
            engine._set_initiative(il)

            for uid in all_uids:
                spells = engine.get_char(uid).spells or engine.load_spells(uid)
                for s in spells:
                    if has_timing(s.get('时机', '2'), '1'):
                        try:
                            target = engine._smart_target(uid, s)
                            engine._execute_spell(uid, target, s)
                        except ReactionNeeded:
                            pass
            engine._sync_all_initiative_slots()
            init_list = il

        # ── Setup map & initiative for non-multi_pvp modes ──
        # (multi_pvp and classic_melee already handle their own map & initiative above)
        if mode not in ('multi_pvp', 'classic_melee'):
            map_data = data.get('map')
            if not map_data:
                w, h = map(int, _battle_setting('DEFAULT_MAP_SIZE').split('x'))
                map_data = {'width': w, 'height': h, 'entryRow': math.ceil(h / 2), 'obstacles': {}, 'occupants': {}}

            init_list = data.get('initiative', [])
            if not init_list:
                # Auto-generate initiative
                # Team Y: self + allies (uids not starting with 'opp_')
                # Team X: opponents (uids starting with 'opp_')
                team_a = [u for u in all_uids if not u.startswith('opp_')]
                team_b = [u for u in all_uids if u.startswith('opp_')]

                engine._set_map(map_data)
                il = []
                w, h = map_data.get('width', 10), map_data.get('height', 10)
                for i, uid in enumerate(team_a):
                    char = engine.get_char(uid)
                    for ai in [0]:  # single entry per character (was MAX_DYNAMIC_ACTIONS)
                        entry_id = uid if ai == 0 else f"{uid}__act{ai}"
                        row = min(h - 1, math.ceil(h / 2) + i - len(team_a) // 2)
                        coord = format_coord(1, row)
                        label = f" (行动{ai+1})"
                        dex_val = char.get_attr('敏捷', 50)
                        init_roll = engine._rng.randint(1, 100)
                        il.append({'userId': entry_id, 'baseUserId': uid,
                                   'name': char.name + label, 'actionIdx': ai, 'team': 'Y',
                                   'dex': dex_val, 'initRoll': init_roll,
                                   'initRank': success_rank(init_roll, dex_val),
                                   'coord': coord})
                        if ai == 0:
                            map_data['occupants'][coord] = uid
                for i, uid in enumerate(team_b):
                    char = engine.get_char(uid)
                    for ai in [0]:  # single entry per character (was MAX_DYNAMIC_ACTIONS)
                        entry_id = uid if ai == 0 else f"{uid}__act{ai}"
                        row = min(h - 1, math.ceil(h / 2) + i - len(team_b) // 2)
                        coord = format_coord(w - 2, row)
                        label = f" (行动{ai+1})"
                        dex_val = char.get_attr('敏捷', 50)
                        init_roll = engine._rng.randint(1, 100)
                        il.append({'userId': entry_id, 'baseUserId': uid,
                                   'name': char.name + label, 'actionIdx': ai, 'team': 'X',
                                   'dex': dex_val, 'initRoll': init_roll,
                                   'initRank': success_rank(init_roll, dex_val),
                                   'coord': coord})
                        if ai == 0:
                            map_data['occupants'][coord] = uid
                il.sort(key=lambda e: (-e['initRank'], -e['dex'], e['initRoll']))
                engine._set_map(map_data)
                engine._set_initiative(il)
                # 初始化动态行动槽抑制状态
                for uid in all_uids:
                    pass  # single-slot: no sync needed
                init_list = il
            else:
                engine._set_map(map_data)
                engine._set_initiative(init_list)
                il = init_list

        # ── Player controllers for pvp mode (each character's userId is the player) ──
        if mode == 'pvp' and not getattr(engine, '_player_controllers', None):
            engine._player_controllers = {}
        if not hasattr(engine, '_ai_overrides'):
            engine._ai_overrides = {}
        if not hasattr(engine, '_ai_override_state'):
            engine._ai_override_state = {}
            for uid in all_uids:
                engine._player_controllers[uid] = [uid]

        # ── Store battle (preparation phase by default) ──
        _battles[group_id] = engine
        _pending_reactions.pop(group_id, None)

        # ── Apply pre-configured AI overrides (from .setaiact outside battle) ──
        ai_overrides = data.get('ai_overrides', {})
        if ai_overrides and isinstance(ai_overrides, dict):
            if not hasattr(engine, '_ai_overrides'):
                engine._ai_overrides = {}
            engine._ai_overrides.update(ai_overrides)
            _debug_log(f"Applied {len(ai_overrides)} pre-configured AI override(s): {list(ai_overrides.keys())}")

        # ── Apply pre-configured full bindings (from .asfull outside battle) ──
        full_bindings = data.get('full_bindings', {})
        if full_bindings and isinstance(full_bindings, dict):
            if not hasattr(engine, '_full_controllers'):
                engine._full_controllers = {}
            if not hasattr(engine, '_player_controllers'):
                engine._player_controllers = {}
            for player_id, serials in full_bindings.items():
                if not isinstance(serials, list):
                    serials = [serials]
                for serial in serials:
                    for uid in all_uids:
                        char = engine.get_char(uid)
                        if char and getattr(char, 'serial', '') and char.serial.upper() == serial.upper():
                            base_uid = uid.split('__act')[0] if '__act' in str(uid) else uid
                            if base_uid not in engine._full_controllers:
                                engine._full_controllers[base_uid] = []
                            if player_id not in engine._full_controllers[base_uid]:
                                engine._full_controllers[base_uid].append(player_id)
                            if base_uid not in engine._player_controllers:
                                engine._player_controllers[base_uid] = []
                            if player_id not in engine._player_controllers[base_uid]:
                                engine._player_controllers[base_uid].append(player_id)
                            break
            _debug_log(f"Applied full_bindings for {len(full_bindings)} player(s): "
                       f"{list(engine._full_controllers.keys())}")

        # Start in preparation phase; .pr activates combat
        engine._set_state({'phase': 'preparation', 'round': 0, 'activeIndex': 0})
        # Init actions for prep-phase movement (free movement, no cost)
        engine._set_actions({uid: {'主动': 0, '附加': 999} for uid in all_uids})

        # ── Build response ──
        state_info = _serialize_battle_state(engine)
        chars_info = {}
        for uid in all_uids:
            chars_info[uid] = _char_summary(engine, uid)

        il = engine._get_initiative()
        active_entry = il[0] if il else None
        output_lines = [f"=== 战斗准备阶段 ==="]
        # Initiative order with global numbering
        init_text = _initiative_list_text(engine)
        output_lines.append(init_text)
        output_lines.append("\n准备阶段 — 可以 .as/.unbind 绑定解绑，.a m 移动位置，.app <序号> <Y|X> 添加角色，.rem <序号> 移除角色。")
        output_lines.append("输入 .pr 正式开始战斗。")

        result = {
            'battle_id': group_id,
            'human_uid': human_uid,
            'state': state_info['state'],
            'map': state_info['map'],
            'initiative': state_info['initiative'],
            'characters': chars_info,
            'current_turn': state_info['current_turn'],
            'output': '\n'.join(output_lines),
            'phase': 'preparation',
        }

        # ── Compute player bindings for display ──
        if getattr(engine, '_player_controllers', None):
            controlled = _get_player_controlled_characters(engine)
            result['controlled_characters'] = controlled
            if active_entry:
                active_base = active_entry.get('baseUserId', active_entry['userId'])
                controllers = getattr(engine, '_player_controllers', {}).get(active_base, [])
                result['next_player_ids'] = controllers
        else:
            result['next_player_ids'] = []

        # ── Final debug summary ──
        il_final = engine._get_initiative()
        _debug_log(f'=== create_battle RESPONSE === battle_id={group_id} mode={mode!r} phase=preparation')
        _debug_log(f'  final il teams: {[(e.get("name","?"), e.get("team","?")) for e in il_final]}')
        _debug_log(f'  player_controllers: {getattr(engine, "_player_controllers", {})}')
        _debug_log(f'  output length: {len(result.get("output", ""))} chars')
        _debug_log(f'  output preview: {(result.get("output", "") or "")[:300]}')
        return _command_payload(result)


def prepare_ready(battle_id):
    """Transition battle from preparation phase to active combat."""
    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return _command_payload({'error': True, 'message': '战斗不存在'}), 404

        state = engine._get_state()
        if not state or state.get('phase') != 'preparation':
            return _command_payload({'error': True, 'message': '战斗不在准备阶段'}), 400

        il = engine._get_initiative()
        all_uids = [e['userId'] for e in il]
        base_uids = list({e.get('baseUserId', e['userId']) for e in il})

        # ── Activate combat HP ──
        for uid in base_uids:
            char = engine.get_char(uid)
            hp = char.get_attr('体力', 10)
            engine._init_combat_hp(uid, hp)

        # ── Set real actions (per base uid only, multi-action slots share) ──
        base_actions = {}
        for e in il:
            base = e.get('baseUserId', e['userId'])
            if base not in base_actions:
                base_actions[base] = {'主动': engine._calc_main_actions(base), '附加': 3}
        engine._set_actions(base_actions)

        # ── Init status ──
        for uid in base_uids:
            char = engine.get_char(uid)
            char.set_attr('状态', engine._rng.randint(0, 100))

        # ── Set active phase ──
        engine._set_state({'phase': 'active', 'round': 1, 'activeIndex': 0})

        # ── Auto-cast passive spells ──
        for uid in base_uids:
            spells = engine.get_char(uid).spells or engine.load_spells(uid)
            for s in spells:
                if has_timing(s.get('时机', '2'), '1'):
                    try:
                        target = engine._smart_target(uid, s)
                        engine._execute_spell(uid, target, s)
                    except ReactionNeeded:
                        pass

        # ── Classic-mode human-controlled temporary passives ──
        from config.classic_play import on_battle_start as classic_battle_start, on_turn_start as classic_turn_start
        classic_battle_start(engine)

        # ── Re-sync dynamic action slots after passives (buffs may change AP) ──
        engine._sync_all_initiative_slots()

        # ── Skip to first valid (non-suppressed, alive) entry ──
        engine._skip_to_valid_active()

        # ── Build response ──
        # Use current state + fresh initiative (not stale local il from before _sync)
        st_for_active = engine._get_state()
        il_for_active = engine._get_initiative()
        active_idx = st_for_active.get('activeIndex', 0) if st_for_active else 0
        active_entry = il_for_active[active_idx] if 0 <= active_idx < len(il_for_active) else None
        if active_entry:
            classic_turn_start(engine, active_entry['userId'])
        output_lines = [f"=== 战斗正式开始！==="]
        output_lines.append(engine._get_initiative_display())
        output_lines.append(_initiative_list_text(engine))

        if active_entry:
            announcement = _build_turn_announcement(engine, active_entry['userId'])
            if announcement:
                output_lines.append(announcement)

        result = {
            'output': '\n'.join(output_lines),
            'state': engine._get_state(),
            'map': engine._get_map(),
            'phase': 'active',
        }

        # ── Player controllers info ──
        if getattr(engine, '_player_controllers', None):
            result['controlled_characters'] = _get_player_controlled_characters(engine)
            if active_entry:
                active_base = active_entry.get('baseUserId', active_entry['userId'])
                controllers = getattr(engine, '_player_controllers', {}).get(active_base, [])
                result['next_player_ids'] = controllers

        # ── Run AI turns if first character is AI ──
        if active_entry and not _is_human_controlled(engine, active_entry['userId']):
            Q = _load_q_table_pvp()
            ai_outputs = _run_ai_turns(engine, player_uid=None, Q=Q, start_round=1)
            if ai_outputs:
                result['output'] += '\n\n[AI回合]\n' + '\n'.join(ai_outputs)
            result['state'] = engine._get_state()
            if getattr(engine, '_player_controllers', None):
                il2 = engine._get_initiative()
                st2 = engine._get_state()
                if st2 and il2 and st2.get('phase') == 'active':
                    idx2 = st2.get('activeIndex', 0)
                    if idx2 < len(il2):
                        active_entry2 = il2[idx2]
                        active_base2 = active_entry2.get('baseUserId', active_entry2['userId'])
                        controllers2 = getattr(engine, '_player_controllers', {}).get(active_base2, [])
                        result['next_player_ids'] = controllers2
                        if _is_human_controlled(engine, active_entry2['userId']):
                            result['turn_info'] = _build_turn_announcement(engine, active_entry2['userId'])

        # ── Check for pending reactions ──
        pending = _pending_reactions.get(battle_id)
        if isinstance(pending, list):
            pending = pending[0] if pending else None
        if pending:
            result['needs_reaction'] = True
            result['pending_attack'] = {
                'attacker_name': pending.get('atk_name', ''),
                'defender_name': pending.get('def_name', ''),
                'defender_id': pending.get('def_uid', ''),
                'defender_serial': getattr(engine.get_char(pending.get('def_uid', '')), 'serial', '') if pending.get('def_uid') else '',
                'skill_name': pending.get('skill_name', ''),
                'skill_value': pending.get('skill_val', 0),
                'atk_roll': pending.get('atk_result', 0),
                'atk_rank': pending.get('atk_rank', 0),
                'atk_rank_text': rank_text(pending.get('atk_rank', 0)),
                'dodge_val': pending.get('dodge_val', 0),
                'counter_val': pending.get('counter_val', 0),
                'damage_dice': pending.get('dmg_dice', ''),
                'penetration': pending.get('pen', 0),
            }

        return _command_payload(result)
