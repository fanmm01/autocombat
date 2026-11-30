from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    __conditional_annotations__: Any = None

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    CommandContext: Any = None
    ReactionNeeded: Any = None
    _battles: Any = None
    _build_turn_announcement: Any = None
    _command_additional: Any = None
    _command_basic_attack: Any = None
    _command_end_effect: Any = None
    _command_end_turn: Any = None
    _command_item: Any = None
    _command_payload: Any = None
    _command_preparation: Any = None
    _command_skill: Any = None
    _fmt_char_name: Any = None
    _is_human_controlled: Any = None
    _load_q_table_pvp: Any = None
    _lock: Any = None
    _pending_reactions: Any = None
    _run_ai_turns: Any = None
    _serialize_battle_state: Any = None
    rank_text: Any = None

"""Existing battle workflows with request parsing and Flask responses removed."""

def submit_action(battle_id, data):
    """Submit a player action to an active battle."""
    if not data:
        return _command_payload({'error': True, 'message': '无效的请求数据'}), 400

    player_id = data.get('player_id', '')
    action = data.get('action', '')
    target = data.get('target', '')
    args = data.get('args', '')
    count = int(data.get('count', '1') or '1')
    restim_mode = int(data.get('restim_mode', '0') or '0')
    # Also parse n# from args for backward compatibility
    import re
    m_count = re.search(r'\b(\d+)#\b', str(args))
    if m_count and count == 1:
        count = max(1, min(20, int(m_count.group(1))))
        args = re.sub(r'\b\d+#\b', '', str(args)).strip()

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return _command_payload({'error': True, 'message': '战斗不存在，请重新开始'}), 404
        # Sync failed-attack reaction config from JS
        _afr_val = data.get('allow_failed_reaction')
        if _afr_val is not None:
            try:
                engine._allow_failed_reaction = (int(_afr_val) != 0)
            except (ValueError, TypeError):
                pass

        # Check pending reaction
        pending = _pending_reactions.get(battle_id)
        if isinstance(pending, list):
            pending = pending[0] if pending else None
        if pending:
            def_uid = pending.get('def_uid', '')
            target_uid = pending.get('target_uid', '')
            def_base_pa = def_uid.split('__act')[0] if '__act' in str(def_uid) else def_uid
            controllers = getattr(engine, '_player_controllers', {}).get(def_base_pa, [])
            if target_uid == player_id or player_id in controllers:
                return _command_payload({'error': True, 'message': '请先处理待反应的动作（使用 .e d 或 .e c）',
                               'needs_reaction': True, 'pending_attack': pending}), 409

        state = engine._get_state()
        if not state or state.get('phase') not in ('active', 'preparation'):
            return _command_payload({'error': True, 'message': '当前不在战斗中'}), 400

        is_prep = (state.get('phase') == 'preparation')
        round_before = state.get('round', 1) if not is_prep else 0

        # ── Mutation boundary: reconcile summon groups before dispatching the
        # player's action so the active slot is always a living representative.
        # Skip when a reaction is pending so the paused attack context is stable.
        if not is_prep and not _pending_reactions.get(battle_id):
            engine._reconcile_summon_groups()
            state = engine._get_state()
            if not state or state.get('phase') not in ('active', 'preparation'):
                return _command_payload({'error': True, 'message': '当前不在战斗中'}), 400
            is_prep = (state.get('phase') == 'preparation')

        il = engine._get_initiative()
        idx = state.get('activeIndex', 0)
        if idx >= len(il):
            return _command_payload({'error': True, 'message': '无效的先攻索引'}), 500

        active_entry = il[idx]
        entry_uid = active_entry['userId']          # may have __act suffix; used for per-entry action tracking
        base_uid = active_entry.get('baseUserId', active_entry['userId'])
        controllers = getattr(engine, '_player_controllers', {}).get(base_uid, [])
        if not is_prep and active_entry['userId'] != player_id and player_id not in controllers:
            return _command_payload({'error': True, 'message': f"不是你的回合！当前行动: {_fmt_char_name(engine, active_entry)}"}), 403

        # ── Resolve effective character uid ──
        # In multi-PvP mode, player_id is a QQ number / user ID, not the
        # character's engine userId (e.g. "y_Y4_1234").  When the player is
        # listed in _player_controllers for the active character we use the
        # base_uid; otherwise player_id IS the character uid (PvE / legacy).
        if player_id in controllers:
            effective_uid = base_uid
        else:
            effective_uid = player_id

        # Store restim_mode for this character
        if not hasattr(engine, '_restim_modes'):
            engine._restim_modes = {}
        engine._restim_modes[effective_uid] = restim_mode

        my_acts = engine._get_my_actions(entry_uid)
        if not is_prep and my_acts.get('主动', 0) <= 0 and action != '.i end':
            return _command_payload({'error': True, 'message': '主动作已用尽，请结束回合'}), 400

        # ── 状态限制：击晕只允许 eat/give/end ──
        if not engine._can_take_active_action(effective_uid):
            if action not in ('.a eat', '.a give', '.i end'):
                statuses = [b.get('auxType','') for b in engine._get_active_statuses(effective_uid)]
                return _command_payload({'error': True,
                    'message': f"无法执行此操作（{'/'.join(statuses)}中，仅允许 .a eat / .a give / .i end）"}), 400

        # ── Batch summon mode: find controlled summons via _summon_groups or ownerId ──
        batch_summons = []
        if active_entry.get('isSummon') and player_id in controllers:
            active_base = active_entry.get('baseUserId', active_entry['userId'])
            grp = engine._get_summon_group(active_base) if hasattr(engine, '_get_summon_group') else None
            if not grp:
                grp = getattr(engine, '_summon_groups', {}).get(active_base)
            if not grp:
                # Fallback: check if active_base is a member of any group
                for rep_uid, g in getattr(engine, '_summon_groups', {}).items():
                    if active_base in g.get('members', []):
                        grp = g; break
            if grp:
                # ── Use group members (same-template summons share one initiative slot) ──
                members = getattr(engine, '_summon_members', {})
                for m_uid in grp.get('members', []):
                    hp = engine._get_combat_hp(m_uid) or 0
                    if hp <= 0: continue
                    if engine._is_untargetable(m_uid): continue
                    if player_id not in getattr(engine, '_player_controllers', {}).get(m_uid, []): continue
                    # Build a pseudo-entry from _summon_members or initiative
                    mdata = members.get(m_uid, {})
                    m_entry = next((e for e in il if e['userId'] == m_uid), None)
                    if m_entry:
                        batch_summons.append(m_entry)
                    elif mdata:
                        batch_summons.append({
                            'userId': m_uid, 'name': mdata.get('name', '召唤物'),
                            'skills': mdata.get('skills', []), 'team': mdata.get('team', 'Y'),
                            'isSummon': True, 'ownerId': grp.get('ownerId', ''),
                        })
                if len(batch_summons) <= 1:
                    batch_summons = []  # only one summon → no batch needed
            else:
                # ── Legacy: filter by ownerId (for summons not yet in group system) ──
                owner_id = active_entry.get('ownerId', '')
                if owner_id:
                    batch_summons = [e for e in il
                        if e.get('isSummon') and e.get('ownerId') == owner_id
                        and (engine._get_combat_hp(e['userId']) or 0) > 0
                        and not engine._is_untargetable(e['userId'])
                        and player_id in getattr(engine, '_player_controllers', {}).get(e['userId'], [])]
                    if len(batch_summons) <= 1:
                        batch_summons = []  # only one summon → no batch needed

        output = ''
        needs_reaction = False
        pending_attack = None
        pending_attacks_list = []  # for batch mode: list of reaction data dicts
        hp_changes = {}
        mp_changes = {}
        turn_advanced = False

        command = CommandContext(action=action, active_entry=active_entry, args=args, batch_summons=batch_summons, battle_id=battle_id, count=count, data=data, effective_uid=effective_uid, engine=engine, entry_uid=entry_uid, il=il, my_acts=my_acts, restim_mode=restim_mode, target=target)

        try:
            # ── Preparation phase: only allow movement ──
            if is_prep:
                try:
                    command_response = _command_preparation(command)
                finally:
                    il = command.il
                    my_acts = command.my_acts
                    needs_reaction = command.needs_reaction
                    output = command.output
                    pending_attack = command.pending_attack
                    pending_attacks_list = command.pending_attacks_list
                    turn_advanced = command.turn_advanced
                if command_response is not None:
                    return command_response
            elif re.fullmatch(r'\.s\d+ end', action):
                try:
                    command_response = _command_end_effect(command)
                finally:
                    il = command.il
                    my_acts = command.my_acts
                    needs_reaction = command.needs_reaction
                    output = command.output
                    pending_attack = command.pending_attack
                    pending_attacks_list = command.pending_attacks_list
                    turn_advanced = command.turn_advanced
                if command_response is not None:
                    return command_response
            elif action == '.i end':
                # ── End turn ──
                try:
                    command_response = _command_end_turn(command)
                finally:
                    il = command.il
                    my_acts = command.my_acts
                    needs_reaction = command.needs_reaction
                    output = command.output
                    pending_attack = command.pending_attack
                    pending_attacks_list = command.pending_attacks_list
                    turn_advanced = command.turn_advanced
                if command_response is not None:
                    return command_response

            elif action == '.s0':
                # ── Basic melee attack (supports count for multi-attack) ──
                # ── Batch summon mode: process all controlled summons ──
                try:
                    command_response = _command_basic_attack(command)
                finally:
                    il = command.il
                    my_acts = command.my_acts
                    needs_reaction = command.needs_reaction
                    output = command.output
                    pending_attack = command.pending_attack
                    pending_attacks_list = command.pending_attacks_list
                    turn_advanced = command.turn_advanced
                if command_response is not None:
                    return command_response

            elif action.startswith('.s') and len(action) > 2:
                # ── Use skill ──
                try:
                    command_response = _command_skill(command)
                finally:
                    il = command.il
                    my_acts = command.my_acts
                    needs_reaction = command.needs_reaction
                    output = command.output
                    pending_attack = command.pending_attack
                    pending_attacks_list = command.pending_attacks_list
                    turn_advanced = command.turn_advanced
                if command_response is not None:
                    return command_response
            elif action.startswith('.a '):
                # ── Additional action ──
                try:
                    command_response = _command_additional(command)
                finally:
                    il = command.il
                    my_acts = command.my_acts
                    needs_reaction = command.needs_reaction
                    output = command.output
                    pending_attack = command.pending_attack
                    pending_attacks_list = command.pending_attacks_list
                    turn_advanced = command.turn_advanced
                if command_response is not None:
                    return command_response

            elif action.startswith('.g '):
                # ── Transfer craft item ──
                try:
                    command_response = _command_item(command)
                finally:
                    il = command.il
                    my_acts = command.my_acts
                    needs_reaction = command.needs_reaction
                    output = command.output
                    pending_attack = command.pending_attack
                    pending_attacks_list = command.pending_attacks_list
                    turn_advanced = command.turn_advanced
                if command_response is not None:
                    return command_response

            else:
                return _command_payload({'error': True, 'message': f'不支持的动作: {action}'}), 400

            # ── Collect HP/MP changes ──
            for e in il:
                uid = e['userId']
                hp = engine._get_combat_hp(uid) or 0
                hp_changes[uid] = hp
                mp_changes[uid] = engine.get_char(uid).get_attr('魔力', 0)

            # ── Check if turn should advance ──
            # Skip for .i end (already called _end_turn above) and .a actions (附加动作)
            if not needs_reaction and my_acts.get('主动', 0) <= 0 and not action.startswith('.a ') and action != '.i end':
                try:
                    end_out = engine._end_turn(entry_uid)
                    if isinstance(end_out, str) and len(end_out) > 0:
                        output += '\n' + end_out
                except Exception:
                    pass
                turn_advanced = True

        except Exception as e:
            if not isinstance(e, ReactionNeeded):
                return _command_payload({'error': True, 'message': f'服务器错误: {str(e)}'}), 500

        # ── PvE / Multi-PvP: run AI turns after player action ──
        auto_turns = []
        if not needs_reaction:
            # Check if next character is not human-controlled → auto-play AI turns
            state = engine._get_state()
            if state and state.get('phase') == 'active':
                il = engine._get_initiative()
                idx = state.get('activeIndex', 0)
                if idx < len(il):
                    next_entry = il[idx]

                    if not _is_human_controlled(engine, next_entry['userId']):
                        Q = _load_q_table_pvp()
                        auto_turns = _run_ai_turns(engine, None, Q)
                        # Check if _run_ai_turns stored a pending reaction (AI attacked a human)
                        pending = _pending_reactions.get(battle_id)
                        # Normalize: pending can be a dict or a list of dicts
                        if isinstance(pending, list):
                            pending = pending[0] if pending else None
                        if pending:
                            def_uid = pending.get('def_uid', '')
                            if _is_human_controlled(engine, def_uid):
                                needs_reaction = True
                                def_char2 = engine.get_char(def_uid)
                                defender_serial2 = getattr(def_char2, 'serial', '') if def_char2 else ''
                                pending_attack = {
                                    'attacker_name': pending['atk_name'],
                                    'defender_name': pending['def_name'],
                                    'defender_id': pending['def_uid'],
                                    'defender_serial': defender_serial2,
                                    'skill_name': pending['skill_name'],
                                    'skill_value': pending['skill_val'],
                                    'atk_roll': pending['atk_result'],
                                    'atk_rank': pending['atk_rank'],
                                    'atk_rank_text': rank_text(pending['atk_rank']),
                                    'dodge_val': pending['dodge_val'],
                                    'counter_val': pending['counter_val'],
                                    'damage_dice': pending['dmg_dice'],
                                    'penetration': pending['pen'],
                                }

        pending_events = engine._drain_battle_events()
        if pending_events:
            output += '\n' + '\n'.join(pending_events)
        # ── Build response ──
        refreshed = _serialize_battle_state(engine)
        result = {
            'output': output,
            'map': refreshed['map'],
            'hp_changes': hp_changes,
            'mp_changes': mp_changes,
            'effects': refreshed['effects'],
            'current_turn': refreshed['current_turn'],
            'state': refreshed['state'],
            'turn_advanced': turn_advanced,
            'needs_reaction': needs_reaction,
        }
        if needs_reaction and pending_attack:
            result['pending_attack'] = pending_attack
        if auto_turns:
            result['auto_turns'] = auto_turns
            # NOTE: JS side appends auto_turns to output — do NOT add to result['output'] here
            # to prevent double-display.  auto_turns is passed separately for JS to use.
            # Refresh again after AI turns
            refreshed2 = _serialize_battle_state(engine)
            result['current_turn'] = refreshed2['current_turn']
            result['state'] = refreshed2['state']

        # ── Add next_player_ids for multi-player modes ──
        if getattr(engine, '_player_controllers', None):
            il = engine._get_initiative()
            st = engine._get_state()
            if st and il and st.get('phase') == 'active':
                idx = st.get('activeIndex', 0)
                if idx < len(il):
                    active_entry = il[idx]
                    active_base = active_entry.get('baseUserId', active_entry['userId'])
                    result['next_player_ids'] = getattr(engine, '_player_controllers', {}).get(active_base, [])


        # Show turn announcement if current active character is human-controlled
        if not needs_reaction:
            il_final = engine._get_initiative()
            st_final = engine._get_state()
            if st_final and il_final and st_final.get('phase') == 'active':
                idx_final = st_final.get('activeIndex', 0)
                if idx_final < len(il_final):
                    active_final = il_final[idx_final]
                    active_final_uid = active_final['userId']
                    if _is_human_controlled(engine, active_final_uid):
                        # Show round start display if round changed since action began.
                        # Note: _run_ai_turns never includes the round display when the next
                        # character is human (it breaks before adding), so we always need to
                        # add it here when the round changed, regardless of auto_turns.
                        round_after = st_final.get('round', 1)
                        turn_info = ''
                        # Only add initiative if not already shown in auto_turns
                        _init_shown = any('DEX=' in t for t in (auto_turns or []))
                        if round_after != round_before and not _init_shown:
                            turn_info += engine._get_initiative_display() + '\n\n'
                        turn_info += _build_turn_announcement(engine, active_final_uid)
                        result['turn_info'] = turn_info

        return _command_payload(result)
