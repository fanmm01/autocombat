from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from api.battle_http_server import ReactionNeeded, _is_human_controlled, _parse_target_index, _pending_reactions, _resolve_ai_reaction_choice, _resolve_enemy_index, _resolve_target_by_serial, action_committed, has_timing, jsonify, rank_text

"""Relocated existing functions; execution uses the original application namespace."""

def _command_additional(ctx):
    """Execute the additional command after common eligibility checks."""
    import re
    action = ctx.action
    args = ctx.args
    battle_id = ctx.battle_id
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
        from config.classic_play import item_action_slot
        budget = item_action_slot(engine) if action[3:].startswith(('eat', 'give')) else '附加'
        if my_acts.get(budget, 0) <= 0:
            return jsonify({'error': True, 'message': '附加动作次数已用尽！'}), 400

        sub = action[3:]
        if sub.startswith('m '):
            out_move = engine._move_explicit(effective_uid, sub[2:])
            output = str(out_move)
            if action_committed(out_move):
                engine._consume_action(effective_uid, '附加')
                if getattr(engine, '_classic_play', False):
                    from config.classic_play import on_after_move as classic_after_move
                    classic_after_move(engine, effective_uid)
        elif sub.startswith('s'):
            sn = int(sub[1:])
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
            timing = spell.get('时机', '2')
            if getattr(engine, '_classic_play', False) and data.get('_ui_spell_options'):
                spell = dict(spell, _blood_options=data['_ui_spell_options'])
            if not has_timing(timing, '3'):
                return jsonify({'error': True, 'message': f'【{spell["name"]}】不能在附加动作阶段使用'}), 400
            # Resolve target: serial from args > numeric index from args > smart target
            tgt = data.get('_ui_target') if getattr(engine, '_ui_deferred_ai', False) else None
            args_stripped_extra = (args or '').strip()
            tgt = tgt or _resolve_target_by_serial(engine, effective_uid, args)
            if not tgt:
                tgt_idx = _parse_target_index(args)
                if tgt_idx is not None:
                    tgt = _resolve_enemy_index(engine, effective_uid, tgt_idx)
                    if not tgt:
                        return jsonify({'error': True, 'message': f'无效的敌方编号: {tgt_idx}'}), 400
            if not tgt:
                if args_stripped_extra:
                    return jsonify({'error': True, 'message': '目标不可选中或无效，请重新选择'}), 400
                tgt = engine._smart_target(effective_uid, spell)
            try:
                out = engine._execute_spell(effective_uid, tgt, spell)
                output = out if isinstance(out, str) else str(out)
                if action_committed(out):
                    engine._consume_action(effective_uid, '附加')
            except ReactionNeeded as e:
                e.data['battle_id'] = battle_id
                def_uid_as = e.data.get('def_uid', '')
                if not _is_human_controlled(engine, def_uid_as):
                    # AI defender -> auto-resolve spell reaction (with .setaiact react override)
                    can_dodge_as_ai = e.data.get('can_dodge', True)
                    can_counter_as_ai = e.data.get('can_counter', True)
                    can_block_as_ai = e.data.get('can_block', False)
                    choice_as = _resolve_ai_reaction_choice(engine, def_uid_as, can_dodge_as_ai, can_counter_as_ai, can_block_as_ai, attack_rank=e.data.get('atk_rank'))
                    dodged_as, countered_as, lines_as = engine.resolve_spell_reaction(e.data, choice_as)
                    output = '\n'.join(lines_as)
                    engine._consume_action(effective_uid, '附加')
                else:
                    # Human defender → check auto-reaction first
                    def_base_as2 = def_uid_as.split('__act')[0] if '__act' in str(def_uid_as) else def_uid_as
                    auto_react_as2 = getattr(engine, '_auto_react', {}).get(def_base_as2)
                    if auto_react_as2 and auto_react_as2.get('remaining', 0) > 0:
                        choice_as2 = auto_react_as2['type']
                        can_dodge_as2 = e.data.get('can_dodge', True)
                        can_counter_as2 = e.data.get('can_counter', True)
                        can_block_as2 = e.data.get('can_block', False)
                        is_valid_as2 = ((choice_as2 == 'dodge' and can_dodge_as2) or
                                        (choice_as2 == 'counter' and can_counter_as2) or
                                        (choice_as2 == 'block' and can_block_as2))
                        if not is_valid_as2:
                            choice_as2 = 'dodge' if can_dodge_as2 else 'counter' if can_counter_as2 else 'dodge'
                        auto_react_as2['remaining'] -= 1
                        if auto_react_as2['remaining'] <= 0:
                            engine._auto_react.pop(def_base_as2, None)
                        dodged_as2, countered_as2, lines_as2 = engine.resolve_spell_reaction(e.data, choice_as2)
                        output = '\n'.join(lines_as2)
                        engine._consume_action(effective_uid, '附加')
                        auto_label_as2 = '闪避' if choice_as2 == 'dodge' else '格挡' if choice_as2 == 'block' else '反击'
                        remaining_as2 = engine._auto_react.get(def_base_as2, {}).get('remaining', 0)
                        output += f"\n（自动反应：{auto_label_as2}，剩余 {remaining_as2} 次）"
                    else:
                        # Human defender -> store pending reaction
                        # Consume action now — reaction only affects outcome, not the fact the action was spent
                        engine._consume_action(effective_uid, '附加')
                        def_char_as = engine.get_char(def_uid_as)
                        defender_serial_as = getattr(def_char_as, 'serial', '') if def_char_as else ''
                        pending_attack = {
                            'attacker_name': e.data['atk_name'],
                            'defender_name': e.data['def_name'],
                            'defender_id': e.data['def_uid'],
                            'defender_serial': defender_serial_as,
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
                            'can_dodge': e.data.get('can_dodge', True),
                            'can_counter': e.data.get('can_counter', True),
                        }
                        e.data['restim_mode'] = restim_mode
                        _pending_reactions[battle_id] = e.data
                        needs_reaction = True
                        opts_prompt_as = []
                        if e.data.get('can_dodge', True):
                            opts_prompt_as.append('.e 闪避 / .e d')
                        if e.data.get('can_counter', True):
                            opts_prompt_as.append('.e 反击 / .e c')
                        if e.data.get('can_block', False):
                            opts_prompt_as.append('.e 格挡 / .e b')
                        react_prompt_as = '\n' + '  '.join(opts_prompt_as)
                        if restim_mode == 1:
                            spell_name_as = e.data.get('skill_name', '技能')
                            output = f"{e.data['atk_name']} 释放【{spell_name_as}】→ {e.data['def_name']}！"
                        else:
                            output = '\n'.join(e.data.get('prefix_lines', []))
                        output += f"\n@{e.data['def_name']} 请做出反应：\n{react_prompt_as}"
                        # needs_reaction is set; action NOT decremented; falls through
                        # to save actions & return pending_attack to caller
        elif sub.startswith('eat'):
            # .a eat [目标名] — 使用物品（给自己）或给出物品（给目标）
            target_name = sub[3:].strip()
            target_id = None
            if target_name:
                il = engine._get_initiative()
                target_entry = next((e for e in il if e.get('name', '') == target_name), None)
                if target_entry:
                    target_id = target_entry['userId']
                else:
                    return jsonify({'error': True, 'message': f'未找到目标: {target_name}'}), 404
            item = data.get('_ui_cake_item') if getattr(engine, '_ui_deferred_ai', False) else None
            if item is not None:
                out, success = engine._eat_cake(effective_uid, target_id, item_name=item,
                                                source=data.get('_ui_cake_source'))
                if not success:
                    return jsonify({'error': True, 'message': out}), 400
            else:
                out, success = engine._eat_cake(effective_uid, target_id)
            output = out if isinstance(out, str) else str(out)
            if success:
                engine._consume_action(effective_uid, budget)
        elif sub.startswith('give '):
            # .a give <目标名> — 给出物品给队友
            target_name = sub[5:].strip()
            if not target_name:
                return jsonify({'error': True, 'message': '用法: .a give <目标名>'}), 400
            il = engine._get_initiative()
            ui_target = data.get('_ui_target') if getattr(engine, '_ui_deferred_ai', False) else None
            target_entry = (engine._unit_il_entry(ui_target, il) if ui_target else
                            next((e for e in il if e.get('name', '') == target_name), None))
            if not target_entry:
                return jsonify({'error': True, 'message': f'未找到目标: {target_name}'}), 404
            out, success = engine._eat_cake(effective_uid, target_entry['userId'])
            output = out if isinstance(out, str) else str(out)
            if success:
                engine._consume_action(effective_uid, budget)
        else:
            return jsonify({'error': True, 'message': f'不支持的附加动作: {sub}'}), 400

    finally:
        ctx.il = il
        ctx.my_acts = my_acts
        ctx.needs_reaction = needs_reaction
        ctx.output = output
        ctx.pending_attack = pending_attack
        ctx.pending_attacks_list = pending_attacks_list
        ctx.turn_advanced = turn_advanced

