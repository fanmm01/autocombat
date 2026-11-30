from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    BadRequest: Any = None
    Conflict: Any = None
    __conditional_annotations__: Any = None

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    ReactionNeeded: Any = None
    _battles: Any = None
    _build_turn_announcement: Any = None
    _calc_net_bp: Any = None
    _command_payload: Any = None
    _get_player_controlled_characters: Any = None
    _is_human_controlled: Any = None
    _load_q_table_pvp: Any = None
    _lock: Any = None
    _pending_reactions: Any = None
    _run_ai_turns: Any = None
    _serialize_battle_state: Any = None
    rank_text: Any = None

"""Existing battle workflows with request parsing and Flask responses removed."""

def submit_reaction(battle_id, data):
    """Submit a reaction choice (dodge/counter/block) or set auto-reaction preference."""
    if not data:
        return _command_payload({'error': True, 'message': '无效的请求数据'}), 400

    player_id = data.get('player_id', '')
    choice = data.get('choice', 'dodge')

    if data.get('stop_auto'):
        # Cancellation is visible to the next reaction even while a legacy
        # action holds _lock for an AI batch. An in-flight single reaction finishes.
        engine = _battles.get(battle_id)
        if not engine:
            return _command_payload(error=True, message='战斗不存在'), 404
        serial = str(data.get('serial', '')).upper()
        controlled = [uid for uid, owners in getattr(engine, '_player_controllers', {}).items()
                      if player_id in owners and (not serial or getattr(engine.get_char(uid), 'serial', '').upper() == serial)]
        if not controlled:
            return _command_payload(error=True, message='只能停止自己控制单位的自动反应'), 403
        for uid in controlled:
            getattr(engine, '_auto_react', {}).pop(engine._resolve_uid(uid), None)
        return _command_payload(ok=True, message='已停止自动反应，后续反应请手动选择')

    if choice not in ('dodge', 'counter', 'block'):
        return _command_payload({'error': True, 'message': '选择无效，请使用 dodge、counter 或 block'}), 400

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return _command_payload({'error': True, 'message': '战斗不存在'}), 404

        # ── set_auto_only mode: 仅设置自动反应偏好，不处理当前待反应 ──
        set_auto_only = data.get('set_auto_only', False)
        if set_auto_only:
            react_count = data.get('react_count', 0)
            react_type = data.get('react_type', '')
            serial = data.get('serial', '')
            if react_count <= 0 or react_type not in ('dodge', 'counter', 'block') or not serial:
                return _command_payload({'error': True, 'message': '参数不完整'}), 400
            # Find the character by serial to get its base_uid
            il = engine._get_initiative()
            found_base = None
            for e in il:
                if e.get('isSummon'): continue
                c = engine.get_char(e.get('baseUserId', e['userId']))
                if c and getattr(c, 'serial', '') and c.serial.upper() == serial.upper():
                    found_base = e.get('baseUserId', e['userId'])
                    break
            if not found_base:
                return _command_payload({'error': True, 'message': f'未在战斗中找到角色 {serial}'}), 404
            if not hasattr(engine, '_auto_react'):
                engine._auto_react = {}
            engine._auto_react[found_base] = {'type': react_type, 'remaining': react_count}
            # Store auto-react retry config on engine
            auto_react_retry = data.get('auto_react_retry', 0)
            engine._auto_react_retry = auto_react_retry
            lab_map = {'dodge': '闪避', 'counter': '反击', 'block': '格挡'}
            return _command_payload({
                'status': 'ok',
                'message': f'已为 {serial} 设定自动反应：{lab_map.get(react_type, react_type)} ×{react_count}',
                'auto_react_set': True,
            })

        pending = _pending_reactions.get(battle_id)
        if not pending:
            return _command_payload({'error': True, 'message': '没有待处理的反应'}), 400

        # ── Batch mode: pending is a list of reaction data dicts ──
        if isinstance(pending, list):
            _pending_reactions.pop(battle_id, None)
            first_p = pending[0]
            is_spell_batch = first_p.get('reaction_type') == 'spell'
            # Build structured entries per attack
            reaction_entries = []
            for p in pending:
                if is_spell_batch:
                    _, _, lines = engine.resolve_spell_reaction(p, choice)
                else:
                    _, _, lines = engine.resolve_reaction(p, choice)
                prefix = p.get('prefix_lines', [])
                if p.get('restim_mode') == 1 and prefix:
                    lines = list(prefix) + list(lines)
                # Extract attacker info
                atk_name = p.get('atk_name', '召唤物')
                def_name = p.get('def_name', '防御')
                reaction_entries.append({
                    'attacker': atk_name, 'defender': def_name,
                    'lines': lines,
                })
            # Group by defender
            def_groups = {}
            for r in reaction_entries:
                k = r['defender']
                def_groups.setdefault(k, []).append(r)
            out_lines = []
            for def_name, res in def_groups.items():
                out_lines.append(f"反应结果（{def_name}，{len(res)}次）：")
                for i, r in enumerate(res, 1):
                    out_lines.append(f"  #{i} {r['attacker']}:")
                    for ld in r['lines']:
                        out_lines.append(f"    {ld}")
            output = '\n'.join(out_lines)
            # Auto-react storage
            react_count = data.get('react_count', 0)
            react_type = data.get('react_type', '')
            if react_count > 0 and react_type in ('dodge', 'counter', 'block'):
                def_uid_batch = first_p.get('def_uid', '')
                def_base_batch = def_uid_batch.split('__act')[0] if '__act' in str(def_uid_batch) else def_uid_batch
                if not hasattr(engine, '_auto_react'):
                    engine._auto_react = {}
                engine._auto_react[def_base_batch] = {'type': react_type, 'remaining': react_count}
                engine._auto_react_retry = data.get('auto_react_retry', 0)

            # ── Post-reaction processing (mirrors single-reaction path) ──
            # Action was already consumed at attack time (in .s0 / _run_ai_turns).
            # Just check if turn should advance (attacker out of main actions).
            round_before_batch = 0
            st_before_batch = engine._get_state()
            if st_before_batch and st_before_batch.get('phase') == 'active':
                round_before_batch = st_before_batch.get('round', 1)

            il_batch = engine._get_initiative()
            st_batch = engine._get_state()
            idx_batch = st_batch.get('activeIndex', 0) if st_batch else 0
            if idx_batch < len(il_batch):
                atk_entry_batch = il_batch[idx_batch]
                atk_uid_batch = atk_entry_batch['userId']
                my_acts_batch = engine._get_my_actions(atk_uid_batch)

                # Check if turn should advance (attacker out of main actions)
                if my_acts_batch.get('主动', 0) <= 0:
                    try:
                        end_out_batch = engine._end_turn(atk_uid_batch)
                        if isinstance(end_out_batch, str) and len(end_out_batch) > 0:
                            output += '\n' + end_out_batch
                    except Exception:
                        pass

            # Collect HP
            hp_changes_batch = {}
            for e in engine._get_initiative():
                uid = e['userId']
                hp_changes_batch[uid] = engine._get_combat_hp(uid) or 0

            # ── Continue AI turns if it's now an AI character's turn ──
            auto_turns_batch = []
            needs_reaction_batch = False
            pending_attack_batch = None
            st2 = engine._get_state()
            if st2 and st2.get('phase') == 'active':
                il2 = engine._get_initiative()
                idx2 = st2.get('activeIndex', 0)
                if idx2 < len(il2):
                    next_entry_batch = il2[idx2]

                    if not _is_human_controlled(engine, next_entry_batch['userId']):
                        Q = _load_q_table_pvp()
                        auto_turns_batch = _run_ai_turns(engine, None, Q)
                        # Check if AI turns triggered another reaction
                        pending2_batch = _pending_reactions.get(battle_id)
                        if pending2_batch:
                            def_uid2_batch = (pending2_batch.get('def_uid', '') if isinstance(pending2_batch, dict) else
                                             pending2_batch[0].get('def_uid', '') if isinstance(pending2_batch, list) and pending2_batch else '')
                            if _is_human_controlled(engine, def_uid2_batch):
                                needs_reaction_batch = True
                                p2 = pending2_batch if isinstance(pending2_batch, dict) else pending2_batch[0]
                                def_char3 = engine.get_char(def_uid2_batch)
                                defender_serial3 = getattr(def_char3, 'serial', '') if def_char3 else ''
                                pending_attack_batch = {
                                    'attacker_name': p2['atk_name'],
                                    'defender_name': p2['def_name'],
                                    'defender_id': p2['def_uid'],
                                    'defender_serial': defender_serial3,
                                    'skill_name': p2['skill_name'],
                                    'skill_value': p2['skill_val'],
                                    'atk_roll': p2['atk_result'],
                                    'atk_rank': p2['atk_rank'],
                                    'atk_rank_text': rank_text(p2['atk_rank']),
                                    'dodge_val': p2['dodge_val'],
                                    'counter_val': p2['counter_val'],
                                    'damage_dice': p2['dmg_dice'],
                                    'penetration': p2['pen'],
                                }

            refreshed_batch = _serialize_battle_state(engine)
            result = {
                'output': output,
                'map': refreshed_batch['map'],
                'hp_changes': hp_changes_batch,
                'current_turn': refreshed_batch['current_turn'],
                'state': refreshed_batch['state'],
                'needs_reaction': needs_reaction_batch,
            }
            if needs_reaction_batch and pending_attack_batch:
                result['pending_attack'] = pending_attack_batch
            if auto_turns_batch:
                result['auto_turns'] = auto_turns_batch

            # ── Add next_player_ids for multi-player modes ──
            if getattr(engine, '_player_controllers', None):
                il3 = engine._get_initiative()
                st3 = engine._get_state()
                if st3 and il3 and st3.get('phase') == 'active':
                    idx3 = st3.get('activeIndex', 0)
                    if idx3 < len(il3):
                        active3 = il3[idx3]
                        active_base3 = active3.get('baseUserId', active3['userId'])
                        result['next_player_ids'] = getattr(engine, '_player_controllers', {}).get(active_base3, [])

            # ── Controlled characters ──
            if getattr(engine, '_player_controllers', None):
                result['controlled_characters'] = _get_player_controlled_characters(engine)

            # ── Show turn announcement if current active character is human-controlled ──
            il_final = engine._get_initiative()
            st_final = engine._get_state()
            if st_final and il_final and st_final.get('phase') == 'active':
                idx_final = st_final.get('activeIndex', 0)
                if idx_final < len(il_final):
                    active_final = il_final[idx_final]
                    active_final_uid = active_final['userId']
                    if _is_human_controlled(engine, active_final_uid):
                        round_after = st_final.get('round', 1)
                        turn_info_r = ''
                        _init_shown_r = any('DEX=' in t for t in (auto_turns_batch or []))
                        if round_after != round_before_batch and not _init_shown_r:
                            turn_info_r += engine._get_initiative_display() + '\n\n'
                        turn_info_r += _build_turn_announcement(engine, active_final_uid)
                        result['turn_info'] = turn_info_r

            return _command_payload(result)

        # Track round before reaction resolution (for turn announcement)
        state_before = engine._get_state()
        round_before = state_before.get('round', 1) if state_before and state_before.get('phase') == 'active' else 0

        is_spell_reaction = pending.get('reaction_type') == 'spell'

        # ── Validate choice; do NOT consume reaction on invalid input ──
        can_dodge = pending.get('can_dodge', True)
        can_counter = pending.get('can_counter', True)
        can_block = pending.get('can_block', False)

        # Check if chosen option is valid
        choice_invalid = False
        if is_spell_reaction:
            if choice == 'counter' and not can_counter: choice_invalid = True
            elif choice == 'dodge' and not can_dodge: choice_invalid = True
            elif choice == 'block' and not can_block: choice_invalid = True
        elif not is_spell_reaction and choice == 'block' and not can_block:
            choice_invalid = True

        if choice_invalid:
            # Show only available options (don't auto-select)
            valid_opts = []
            if can_dodge: valid_opts.append('.e 闪避 / .e d')
            if can_counter: valid_opts.append('.e 反击 / .e c')
            if can_block: valid_opts.append('.e 格挡 / .e b')
            if not valid_opts:
                return _command_payload({'error': True, 'message': '该攻击不可反应（无可用反应方式）'}), 400
            opts_str = '  '.join(valid_opts)
            return _command_payload({'error': True, 'message': f'请指定反应类型：\n{opts_str}'}), 400

        def_uid_check = pending.get('def_uid', '')
        controllers_check = getattr(engine, '_player_controllers', {}).get(engine._resolve_uid(def_uid_check), [])
        if def_uid_check != player_id and player_id not in controllers_check:
            return _command_payload(error=True, message='这个反应不是你的'), 403
        suffix = data.get('bp_suffix', '')
        if suffix not in ('', 'b', 'b2', 'b3', 'p', 'p2', 'p3'):
            return _command_payload(error=True, message='无效的反应奖惩骰'), 400
        for key in ('def_bp_dodge', 'def_bp_counter', 'def_bp_block'):
            pending[key] = _calc_net_bp([], '', None, [pending.get(key, pending.get('def_bp', '')), suffix])
        engine._manual_reaction_bp = suffix
        # ── Now consume the pending reaction (validation passed) ──
        _pending_reactions.pop(battle_id, None)

        def_uid = pending.get('def_uid', '')
        def_base = def_uid.split('__act')[0] if '__act' in str(def_uid) else def_uid

        # ── Store auto-reaction preference for future attacks on this defender ──
        react_count = data.get('react_count', 0)
        react_type = data.get('react_type', '')
        if react_count > 0 and react_type in ('dodge', 'counter', 'block'):
            if not hasattr(engine, '_auto_react'):
                engine._auto_react = {}
            engine._auto_react[def_base] = {'type': react_type, 'remaining': react_count}
            engine._auto_react_retry = data.get('auto_react_retry', 0)
        controllers = getattr(engine, '_player_controllers', {}).get(def_base, [])
        if def_uid != player_id and player_id not in controllers:
            return _command_payload({'error': True, 'message': '这个反应不是你的'}), 403

        try:
            chained_pending = None
            if is_spell_reaction:
                try:
                    dodged_sp, countered_sp, lines_sp = engine.resolve_spell_reaction(pending, choice)
                except ReactionNeeded as e_next:
                    # 该法术的后续 effect 又需要对另一名玩家反应：先把本次结果发出，
                    # 再把剩余计划挂起，等待下一次 .e。
                    e_next.data['battle_id'] = battle_id
                    e_next.data['restim_mode'] = pending.get('restim_mode', 0)
                    chained_pending = e_next.data
                    _pending_reactions[battle_id] = chained_pending
                    lines_sp = list(chained_pending.get('prefix_lines') or [])
                    lines_sp.append('\n（该技能还有后续效果需要反应）')
                # ── .setrestim=1: prepend withheld attack roll ──
                if pending.get('restim_mode') == 1:
                    withheld = '\n'.join(pending.get('prefix_lines', []))
                    if withheld:
                        output = withheld + '\n' + '\n'.join(lines_sp)
                    else:
                        output = '\n'.join(lines_sp)
                else:
                    output = '\n'.join(lines_sp)

                # 伤害已在 engine.resolve_spell_reaction 内部结算一次（AI/PvP 同路径），
                # 此处不再重复结算——此前这里会双倍结算伤害/吸血/DOT（旧 bug，已修）。

                # ── Action was consumed at attack time; just check if turn should advance ──
                il = engine._get_initiative()
                state = engine._get_state()
                idx = state.get('activeIndex', 0) if state else 0
                if idx < len(il):
                    atk_entry = il[idx]
                    atk_uid = atk_entry['userId']
                    my_acts = engine._get_my_actions(atk_uid)

                    # Check if turn should advance (AI attacker out of actions)
                    if my_acts.get('主动', 0) <= 0:
                        try:
                            end_out = engine._end_turn(atk_uid)
                            if isinstance(end_out, str) and len(end_out) > 0:
                                output += '\n' + end_out
                        except Exception:
                            pass
            else:
                winner_uid, loser_uid, lines = engine.resolve_reaction(pending, choice)
                # ── .setrestim=1: prepend withheld attack roll ──
                if pending.get('restim_mode') == 1:
                    withheld = '\n'.join(pending.get('prefix_lines', []))
                    if withheld:
                        output = withheld + '\n' + '\n'.join(lines)
                    else:
                        output = '\n'.join(lines)
                else:
                    output = '\n'.join(lines)

                # ── Action was consumed at attack time; just check if turn should advance ──
                il = engine._get_initiative()
                state = engine._get_state()
                idx = state.get('activeIndex', 0) if state else 0
                if idx < len(il):
                    atk_entry = il[idx]
                    atk_uid = atk_entry['userId']
                    my_acts = engine._get_my_actions(atk_uid)

                    # Check if turn should advance (AI attacker out of actions)
                    if my_acts.get('主动', 0) <= 0:
                        try:
                            end_out = engine._end_turn(atk_uid)
                            if isinstance(end_out, str) and len(end_out) > 0:
                                output += '\n' + end_out
                        except Exception:
                            pass
    
            # Collect HP
            hp_changes = {}
            for e in engine._get_initiative():
                uid = e['userId']
                hp_changes[uid] = engine._get_combat_hp(uid) or 0

            # ── Continue AI turns if it's now an AI character's turn ──
            auto_turns = []
            needs_reaction = False
            pending_attack = None
            if chained_pending:
                # 同一法术的后续 effect 仍在等待反应 — 不要再跑 AI 回合
                needs_reaction = True
                p_ch = chained_pending
                def_ch = engine.get_char(p_ch.get('def_uid', ''))
                pending_attack = {
                    'attacker_name': p_ch.get('atk_name', ''),
                    'defender_name': p_ch.get('def_name', ''),
                    'defender_id': p_ch.get('def_uid', ''),
                    'defender_serial': getattr(def_ch, 'serial', '') if def_ch else '',
                    'skill_name': p_ch.get('spell_name', p_ch.get('skill_name', '')),
                    'skill_value': p_ch.get('skill_val', 100),
                    'atk_roll': p_ch.get('atk_result', 1),
                    'atk_rank': p_ch.get('atk_rank', 1),
                    'atk_rank_text': rank_text(p_ch.get('atk_rank', 1)),
                    'dodge_val': p_ch.get('dodge_val', 0),
                    'counter_val': p_ch.get('counter_val', 0),
                    'damage_dice': p_ch.get('dmg_dice', '1d4'),
                    'penetration': p_ch.get('pen', 0),
                    'reaction_type': 'spell',
                    'can_dodge': p_ch.get('can_dodge', True),
                    'can_counter': p_ch.get('can_counter', True),
                    'can_block': p_ch.get('can_block', False),
                }
            st = engine._get_state()
            if not chained_pending and st and st.get('phase') == 'active':
                il2 = engine._get_initiative()
                idx2 = st.get('activeIndex', 0)
                if idx2 < len(il2):
                    next_entry = il2[idx2]

                    if not _is_human_controlled(engine, next_entry['userId']):
                        Q = _load_q_table_pvp()
                        auto_turns = _run_ai_turns(engine, None, Q)
                        # Check if AI turns triggered another reaction (AI attacked human again)
                        pending2 = _pending_reactions.get(battle_id)
                        if pending2:
                            def_uid2 = pending2.get('def_uid', '')
                            if _is_human_controlled(engine, def_uid2):
                                needs_reaction = True
                                def_char3 = engine.get_char(def_uid2)
                                defender_serial3 = getattr(def_char3, 'serial', '') if def_char3 else ''
                                pending_attack = {
                                    'attacker_name': pending2['atk_name'],
                                    'defender_name': pending2['def_name'],
                                    'defender_id': pending2['def_uid'],
                                    'defender_serial': defender_serial3,
                                    'skill_name': pending2['skill_name'],
                                    'skill_value': pending2['skill_val'],
                                    'atk_roll': pending2['atk_result'],
                                    'atk_rank': pending2['atk_rank'],
                                    'atk_rank_text': rank_text(pending2['atk_rank']),
                                    'dodge_val': pending2['dodge_val'],
                                    'counter_val': pending2['counter_val'],
                                    'damage_dice': pending2['dmg_dice'],
                                    'penetration': pending2['pen'],
                                }

            refreshed = _serialize_battle_state(engine)
            result = {
                'output': output,
                'map': refreshed['map'],
                'hp_changes': hp_changes,
                'current_turn': refreshed['current_turn'],
                'state': refreshed['state'],
                'needs_reaction': needs_reaction,
            }
            if needs_reaction and pending_attack:
                result['pending_attack'] = pending_attack
            if auto_turns:
                result['auto_turns'] = auto_turns

            # ── Add next_player_ids for multi-player modes ──
            if getattr(engine, '_player_controllers', None):
                il3 = engine._get_initiative()
                st3 = engine._get_state()
                if st3 and il3 and st3.get('phase') == 'active':
                    idx3 = st3.get('activeIndex', 0)
                    if idx3 < len(il3):
                        active3 = il3[idx3]
                        active_base3 = active3.get('baseUserId', active3['userId'])
                        result['next_player_ids'] = getattr(engine, '_player_controllers', {}).get(active_base3, [])

            # ── Show turn announcement if current active character is human-controlled ──
            il_final = engine._get_initiative()
            st_final = engine._get_state()
            if st_final and il_final and st_final.get('phase') == 'active':
                idx_final = st_final.get('activeIndex', 0)
                if idx_final < len(il_final):
                    active_final = il_final[idx_final]
                    active_final_uid = active_final['userId']
                    if _is_human_controlled(engine, active_final_uid):
                        round_after = st_final.get('round', 1)
                        turn_info_r = ''
                        _init_shown_r = any('DEX=' in t for t in (auto_turns or []))
                        if round_after != round_before and not _init_shown_r:
                            turn_info_r += engine._get_initiative_display() + '\n\n'
                        turn_info_r += _build_turn_announcement(engine, active_final_uid)
                        result['turn_info'] = turn_info_r

            return _command_payload(result)

        except Exception as e:
            return _command_payload({'error': True, 'message': f'反应处理错误: {str(e)}'}), 500
        finally:
            engine._manual_reaction_bp = ''


def resolve_ui_reaction(self, room, choice, bp=''):
    c = self.c
    eng, bid = c['engine_for'](room), room['battle_id']
    original = c['ns']['_pending_reactions'].get(bid)
    queue = list(original) if isinstance(original, list) else [original]
    p, rest = queue[0], queue[1:]
    if not p:
        raise Conflict('没有待处理反应')
    defeated = (eng._get_combat_hp(p.get('def_uid', '')) or 0) <= 0
    if not defeated and (choice not in ('dodge', 'counter', 'block') or not p.get('can_' + choice, choice != 'block')):
        raise BadRequest('该反应不可用')
    actor = c['active'](eng)
    slot = actor['userId'] if actor else None
    lines = list(p.get('prefix_lines', [])) if p.get('restim_mode') == 1 and p.get('reaction_type') == 'spell' else []
    if bp:
        if bp not in ('b', 'b2', 'b3', 'p', 'p2', 'p3'):
            raise BadRequest('无效的反应奖惩骰')
        for key in ('def_bp_dodge', 'def_bp_counter', 'def_bp_block'):
            p[key] = c['ns']['_calc_net_bp']([], '', None, [p.get(key, p.get('def_bp', '')), bp])
    c['ns']['_pending_reactions'].pop(bid, None)
    eng._manual_reaction_bp = bp
    try:
        try:
            resolver = eng.resolve_spell_reaction if p.get('reaction_type') == 'spell' else eng.resolve_reaction
            if (eng._get_combat_hp(p.get('def_uid', '')) or 0) <= 0:
                rows = ['目标已阵亡，剩余攻击不再重复结算']
            else:
                _, _, rows = resolver(p, choice)
            lines.extend(rows)
        except c['ns']['ReactionNeeded'] as nxt:
            nxt.data.update(battle_id=bid, restim_mode=p.get('restim_mode', 0))
            rest.insert(0, nxt.data)
            lines.extend(nxt.data.get('prefix_lines', []))
    except Exception:
        c['ns']['_pending_reactions'][bid] = original
        raise
    finally:
        eng._manual_reaction_bp = ''
    if rest:
        c['ns']['_pending_reactions'][bid] = rest
    else:
        current = c['active'](eng)
        if current and current['userId'] == slot and eng._get_my_actions(slot).get('主动', 0) <= 0:
            out = eng._end_turn(slot)
            if isinstance(out, str):
                lines.append(out)
    eng._check_and_mark_end(eng._get_state())
    return '\n'.join(lines)
