from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from api.battle_http_server import ReactionNeeded, _build_reaction_prompt, _is_human_controlled, _parse_target_index, _pending_reactions, _resolve_ai_reaction_choice, _resolve_enemy_index, _resolve_graveyard_target, _resolve_target_by_serial, _revive_target_arg, action_committed, has_timing, jsonify, rank_text

"""Relocated existing functions; execution uses the original application namespace."""

def _command_skill(ctx):
    """Execute the skill command after common eligibility checks."""
    import re
    action = ctx.action
    args = ctx.args
    battle_id = ctx.battle_id
    count = ctx.count
    data = ctx.data
    effective_uid = ctx.effective_uid
    engine = ctx.engine
    il = ctx.il
    my_acts = ctx.my_acts
    needs_reaction = ctx.needs_reaction
    output = ctx.output
    pending_attack = ctx.pending_attack
    pending_attacks_list = ctx.pending_attacks_list
    restim_mode = ctx.restim_mode
    turn_advanced = ctx.turn_advanced
    try:
        sn = int(action[2:])
        char = engine.get_char(effective_uid)
        spells = char.spells or engine.load_spells(effective_uid)
        spell = next((s for s in spells if s['index'] == sn), None)
        if not spell:
            # Build helpful message listing available skills
            available = sorted(s['index'] for s in spells)
            avail_str = ', '.join(f".s{i}({next((s['name'] for s in spells if s['index']==i), '?')})" for i in available) if available else '无'
            current_phase = getattr(char, 'phase', 1)
            phase_hint = f' [当前阶段: {current_phase}]' if current_phase != 1 else ''
            return jsonify({'error': True,
                'message': f'未找到技能{sn}{phase_hint}。可用技能: {avail_str}'}), 404
        if getattr(engine, '_classic_play', False) and data.get('_ui_spell_options'):
            spell = dict(spell, _blood_options=data['_ui_spell_options'])

        timing = spell.get('时机', '2')
        is_passive = has_timing(timing, '1')
        can_main = has_timing(timing, '2')
        can_extra = has_timing(timing, '3')

        # Determine which action slot to use (附加优先)
        use_extra = False
        classic_throw = getattr(engine, '_classic_play', False) and data.get('_ui_spell_options', {}).get('mode') == 'throw'
        if can_extra and my_acts.get('附加', 0) > 0 and not classic_throw:
            use_extra = True
        elif can_main and my_acts.get('主动', 0) > 0:
            use_extra = False
        elif can_extra and not can_main:
            return jsonify({'error': True, 'message': '附加动作次数已用尽！'}), 400
        elif can_main:
            return jsonify({'error': True, 'message': '主动作次数已用尽！'}), 400
        elif is_passive:
            use_extra = False  # passives don't consume actions
        else:
            return jsonify({'error': True, 'message': f'【{spell["name"]}】不能在主动作阶段使用'}), 400

        action_type = '附加' if use_extra else '主动'

        # Resolve target: graveyard (revive) > serial > numeric index > smart target
        tgt = data.get('_ui_target') if getattr(engine, '_ui_deferred_ai', False) else None
        args_stripped = (args or '').strip()
        revive_arg_uid = None
        if _revive_target_arg(engine, effective_uid, spell):
            revive_arg_uid = tgt or _resolve_graveyard_target(engine, effective_uid, args)
        if revive_arg_uid:
            # Dead allies are not living-enemy targets: bind the revive
            # to the exact graveyard UID resolved for this cast.
            engine._revive_selected_uid = revive_arg_uid
            tgt = revive_arg_uid
        else:
            if _revive_target_arg(engine, effective_uid, spell):
                engine._revive_selected_uid = None
            tgt = tgt or _resolve_target_by_serial(engine, effective_uid, args)
        if not tgt:
            tgt_idx = _parse_target_index(args)
            if tgt_idx is not None:
                tgt = _resolve_enemy_index(engine, effective_uid, tgt_idx)
                if not tgt:
                    return jsonify({'error': True, 'message': f'无效的敌方编号: {tgt_idx}'}), 400
        if not tgt:
            args_stripped_upper = args_stripped.upper()
            if args_stripped_upper in ('R', 'RP'):
                # Force random target selection (R=含召唤物, RP=不含)
                tgt = engine._pick_random_target(effective_uid, include_summons=(args_stripped_upper == 'R'))
                if not tgt:
                    return jsonify({'error': True, 'message': '没有符合条件的随机目标'}), 400
            elif args_stripped:
                return jsonify({'error': True, 'message': '目标不可选中或无效，请重新选择'}), 400
            else:
                tgt = engine._smart_target(effective_uid, spell)
        all_sp_out = []
        actual_sp = 0
        _is_revive_spell = _revive_target_arg(engine, effective_uid, spell)
        for _sc in range(count):
            if my_acts.get(action_type, 0) <= 0: break
            tgt_hp_sp = engine._get_combat_hp(tgt) if tgt else None
            # A revive target is dead by definition; only break when the
            # revive actually brought it back and the next cast has no target.
            if (not _is_revive_spell and tgt_hp_sp is not None
                    and tgt_hp_sp <= 0 and actual_sp > 0): break
            try:
                out = engine._execute_spell(effective_uid, tgt, spell)
                all_sp_out.append(out if isinstance(out, str) else str(out))
                if not action_committed(out):
                    break
                if not is_passive:
                    my_acts = engine._consume_action(effective_uid, action_type)
                actual_sp += 1
            except ReactionNeeded as e:
                e.data['battle_id'] = battle_id
                e.data['target_uid'] = e.data.get('def_uid', '')
                def_uid_sp = e.data.get('def_uid', '')
                if not _is_human_controlled(engine, def_uid_sp):
                    # AI defender -> auto-resolve spell reaction (with .setaiact react override)
                    can_dodge_sp_ai = e.data.get('can_dodge', True)
                    can_counter_sp_ai = e.data.get('can_counter', True)
                    can_block_sp_ai = e.data.get('can_block', False)
                    choice_sp = _resolve_ai_reaction_choice(engine, def_uid_sp, can_dodge_sp_ai, can_counter_sp_ai, can_block_sp_ai, attack_rank=e.data.get('atk_rank'))
                    dodged_sp, countered_sp, lines_sp = engine.resolve_spell_reaction(e.data, choice_sp)
                    all_sp_out.extend(lines_sp)
                    if not is_passive:
                        my_acts = engine._consume_action(effective_uid, action_type)
                    actual_sp += 1
                else:
                    # Human defender: check auto-reaction first
                    def_base_sp2 = def_uid_sp.split('__act')[0] if '__act' in str(def_uid_sp) else def_uid_sp
                    auto_react_sp2 = getattr(engine, '_auto_react', {}).get(def_base_sp2)
                    if auto_react_sp2 and auto_react_sp2.get('remaining', 0) > 0:
                        choice_sp2 = auto_react_sp2['type']
                        can_dodge_sp2 = e.data.get('can_dodge', True)
                        can_counter_sp2 = e.data.get('can_counter', True)
                        can_block_sp2 = e.data.get('can_block', False)
                        is_valid_sp2 = ((choice_sp2 == 'dodge' and can_dodge_sp2) or
                                        (choice_sp2 == 'counter' and can_counter_sp2) or
                                        (choice_sp2 == 'block' and can_block_sp2))
                        if not is_valid_sp2:
                            # Auto-reaction type doesn't apply to this attack
                            auto_retry = getattr(engine, '_auto_react_retry', 0)
                            if auto_retry:
                                # Auto-switch to first available reaction type
                                choice_sp2 = 'dodge' if can_dodge_sp2 else 'counter' if can_counter_sp2 else 'block' if can_block_sp2 else 'dodge'
                                all_sp_out.append(f"（自动反应「{auto_react_sp2['type']}」不适用，已自动切换为{choice_sp2}，剩余 {auto_react_sp2['remaining']} 次）")
                                # Execute the switched reaction (same as valid path below)
                                auto_react_sp2['remaining'] -= 1
                                if auto_react_sp2['remaining'] <= 0:
                                    engine._auto_react.pop(def_base_sp2, None)
                                dodged_sp2, countered_sp2, lines_sp2 = engine.resolve_spell_reaction(e.data, choice_sp2)
                                all_sp_out.extend(lines_sp2)
                                if not is_passive:
                                    my_acts = engine._consume_action(effective_uid, action_type)
                                actual_sp += 1
                                auto_label_sp2 = '闪避' if choice_sp2 == 'dodge' else '格挡' if choice_sp2 == 'block' else '反击'
                                remaining_sp2 = engine._auto_react.get(def_base_sp2, {}).get('remaining', 0)
                                all_sp_out.append(f"（自动反应：{auto_label_sp2}，剩余 {remaining_sp2} 次）")
                            else:
                                # Preserve count, fall back to manual reaction
                                all_sp_out.append(f"（自动反应「{auto_react_sp2['type']}」不适用于本次攻击，剩余 {auto_react_sp2['remaining']} 次未消耗，请手动选择反应）")
                                # Fall through to pending/manual reaction path
                        else:
                            # Valid auto-reaction: decrement and execute
                            auto_react_sp2['remaining'] -= 1
                            if auto_react_sp2['remaining'] <= 0:
                                engine._auto_react.pop(def_base_sp2, None)
                            dodged_sp2, countered_sp2, lines_sp2 = engine.resolve_spell_reaction(e.data, choice_sp2)
                            all_sp_out.extend(lines_sp2)
                            if not is_passive:
                                my_acts = engine._consume_action(effective_uid, action_type)
                            actual_sp += 1
                            auto_label_sp2 = '闪避' if choice_sp2 == 'dodge' else '格挡' if choice_sp2 == 'block' else '反击'
                            remaining_sp2 = engine._auto_react.get(def_base_sp2, {}).get('remaining', 0)
                            all_sp_out.append(f"（自动反应：{auto_label_sp2}，剩余 {remaining_sp2} 次）")
                    else:
                        # Human defender: check if any reaction options exist
                        can_dodge_sp = e.data.get('can_dodge', True)
                        can_counter_sp = e.data.get('can_counter', True)
                        can_block_sp = e.data.get('can_block', False)
                        if not can_dodge_sp and not can_counter_sp and not can_block_sp:
                            # No reaction possible → spell connects without reaction
                            all_sp_out.extend(e.data.get('prefix_lines', []))
                            if not is_passive:
                                my_acts = engine._consume_action(effective_uid, action_type)
                            actual_sp += 1
                        else:
                            # Store pending reaction; only show available options
                            # Consume action now — reaction only changes outcome, not the fact the action was spent
                            if not is_passive:
                                my_acts = engine._consume_action(effective_uid, action_type)
                            actual_sp += 1
                            def_char_sp = engine.get_char(def_uid_sp)
                            defender_serial_sp = getattr(def_char_sp, 'serial', '') if def_char_sp else ''
                            pending_attack = {
                            'attacker_name': e.data['atk_name'],
                            'defender_name': e.data['def_name'],
                            'defender_id': e.data['def_uid'],
                            'defender_serial': defender_serial_sp,
                            'skill_name': e.data.get('spell_name', e.data.get('skill_name', '')),
                            'skill_value': e.data.get('skill_val', 100),
                            'atk_roll': e.data['atk_result'],
                            'atk_rank': e.data['atk_rank'],
                            'atk_rank_text': rank_text(e.data['atk_rank']),
                            'dodge_val': e.data['dodge_val'],
                            'counter_val': e.data.get('counter_val', 0),
                            'damage_dice': e.data['dmg_dice'],
                            'penetration': e.data['pen'],
                            'reaction_type': 'spell',
                            'can_dodge': can_dodge_sp,
                            'can_counter': can_counter_sp,
                            'can_block': can_block_sp,
                        }
                        e.data['restim_mode'] = restim_mode
                        pending_attacks_list.append(e.data)
                        # Build single pending_attack for display
                        pending_attack = {
                            'attacker_name': e.data['atk_name'],
                            'defender_name': e.data['def_name'],
                            'defender_id': e.data['def_uid'],
                            'defender_serial': defender_serial_sp,
                            'skill_name': e.data.get('spell_name', e.data.get('skill_name', '')),
                            'skill_value': e.data.get('skill_val', 100),
                            'atk_roll': e.data['atk_result'],
                            'atk_rank': e.data['atk_rank'],
                            'atk_rank_text': rank_text(e.data['atk_rank']),
                            'dodge_val': e.data['dodge_val'],
                            'counter_val': e.data.get('counter_val', 0),
                            'damage_dice': e.data['dmg_dice'],
                            'penetration': e.data['pen'],
                            'reaction_type': 'spell',
                            'can_dodge': can_dodge_sp,
                            'can_counter': can_counter_sp,
                            'can_block': can_block_sp,
                            'batch_count': 1,
                        }
                        if restim_mode == 1:
                            spell_name_sp = e.data.get('skill_name', '技能')
                            all_sp_out.append(f"{e.data['atk_name']} 释放【{spell_name_sp}】→ {e.data['def_name']}！")
                        else:
                            all_sp_out.extend(e.data.get('prefix_lines', []))
        # ── After loop: handle pending batch reactions ──
        if pending_attacks_list:
            _pending_reactions[battle_id] = pending_attacks_list
            needs_reaction = True
            first_sp = pending_attacks_list[0]
            react_prompt = _build_reaction_prompt(
                first_sp['def_name'],
                can_dodge=first_sp.get('can_dodge', True),
                can_counter=first_sp.get('can_counter', True),
                can_block=first_sp.get('can_block', False))
            all_sp_out.append(react_prompt)
            if actual_sp > 0:
                all_sp_out.append(f'（已执行 {actual_sp} 次技能，剩余 {len(pending_attacks_list)} 次待反应）')
        output = '\n'.join(all_sp_out) if all_sp_out else ''
        if _is_revive_spell:
            engine._revive_selected_uid = None

    finally:
        ctx.il = il
        ctx.my_acts = my_acts
        ctx.needs_reaction = needs_reaction
        ctx.output = output
        ctx.pending_attack = pending_attack
        ctx.pending_attacks_list = pending_attacks_list
        ctx.turn_advanced = turn_advanced

