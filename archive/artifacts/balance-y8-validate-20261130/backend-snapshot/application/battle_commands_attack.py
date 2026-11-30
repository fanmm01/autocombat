from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from battle_http_server import (
        ReactionNeeded,
        _build_reaction_prompt,
        _enemy_list_text,
        _format_summon_attack_block,
        _is_human_controlled,
        _parse_target_index,
        _pending_reactions,
        _resolve_ai_reaction_choice,
        _resolve_enemy_index,
        _resolve_target_by_serial,
        jsonify,
        rank_text,
    )

"""Relocated existing functions; execution uses the original application namespace."""

def _command_basic_attack(ctx):
    """Execute the basic_attack command after common eligibility checks."""
    import re
    active_entry = ctx.active_entry
    args = ctx.args
    batch_summons = ctx.batch_summons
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
    target = ctx.target
    turn_advanced = ctx.turn_advanced
    try:
        if batch_summons:
            sum_enemy_text = _enemy_list_text(engine, batch_summons[0]['userId'])
            sum_name = active_entry.get('name', '召唤物')

            # Determine common enemy and reaction choice (used for all summons)
            enemies_s = engine._enemy_target_entries(batch_summons[0]['userId'])
            if not enemies_s:
                return jsonify({'error': True, 'message': '没有可攻击的敌人'}), 400
            requested = data.get('_ui_target') or target
            common_tid = requested if any(e['userId'] == requested for e in enemies_s) else enemies_s[0]['userId']
            tgt_entry_common = engine._unit_il_entry(common_tid, il)
            tgt_name = (tgt_entry_common or {}).get('name', common_tid)

            # Determine if defender is human and pre-compute AI reaction choice
            is_human_defender = _is_human_controlled(engine, common_tid)
            ai_choice = None
            if not is_human_defender:
                ai_choice = _resolve_ai_reaction_choice(engine, common_tid, can_dodge=True, can_counter=True)
            # Now process all summons for count iterations
            batch_entries = []
            actual_s0_count = 0
            for act_num in range(count):
                if my_acts.get('主动', 0) <= 0:
                    break
                for i, sum_entry in enumerate(batch_summons, 1):
                    sum_uid = sum_entry['userId']
                    sum_char = engine.get_char(sum_uid)
                    sum_hp = engine._get_combat_hp(sum_uid) or 0
                    sum_hp_max = sum_char.get_attr('体力上限', sum_hp) if sum_char else sum_hp
                    sum_skills = sum_entry.get('skills', [])
                    if sum_skills:
                        sum_sk = sum_skills[0]
                        sum_bn = sum_sk.get('name', '斗殴')
                        sum_bv = sum_sk.get('val', 25)
                    # ── Override with .bta custom skill / dice / pen / leth if provided ──
                    _custom_sv2 = data.get('skill_value')
                    if _custom_sv2 is not None:
                        sum_bv = int(_custom_sv2)
                    dd_s = engine._get_damage_dice(sum_uid, sum_bn)
                    p_s = sum_char.get_attr('伤害贯穿', 1)
                    l_s = sum_char.get_attr('致死骰', 1) or 0
                    _custom_dd = data.get('damage_dice', '')
                    if _custom_dd:
                        dd_s = _custom_dd
                    _custom_pen = data.get('penetration')
                    if _custom_pen is not None:
                        p_s = int(_custom_pen)
                    _custom_leth = data.get('lethality')
                    if _custom_leth is not None:
                        l_s = int(_custom_leth)
                    header_s = f"斗殴→{tgt_name}"
                    lines_s = []
                    try:
                        _, _, lines_s = engine._coc7_attack(sum_uid, common_tid, sum_bn, sum_bv, dd_s, p_s, l_s, bp_suffix=data.get('bp_suffix', ''))
                    except ReactionNeeded as e_s:
                        e_s.data['battle_id'] = battle_id
                        if not is_human_defender:
                            # Use pre-computed AI choice
                            _, _, lines_s = engine.resolve_reaction(e_s.data, ai_choice)
                        else:
                            def_base_s = e_s.data.get('def_uid', '').split('__act')[0] if '__act' in str(e_s.data.get('def_uid', '')) else e_s.data.get('def_uid', '')
                            auto_react = getattr(engine, '_auto_react', {}).get(def_base_s)
                            if auto_react and auto_react.get('remaining', 0) > 0:
                                choice_auto = auto_react['type']
                                # Validate applicability
                                can_dodge_s = e_s.data.get('can_dodge', True)
                                can_counter_s = e_s.data.get('can_counter', True)
                                can_block_s = e_s.data.get('can_block', False)
                                is_valid_s = ((choice_auto == 'dodge' and can_dodge_s) or
                                              (choice_auto == 'counter' and can_counter_s) or
                                              (choice_auto == 'block' and can_block_s))
                                if not is_valid_s:
                                    choice_auto = 'dodge' if can_dodge_s else 'counter' if can_counter_s else 'block' if can_block_s else 'dodge'
                                    lines_s = [f"（自动反应不适用，已自动切换为{choice_auto}）"]
                                else:
                                    lines_s = []
                                auto_react['remaining'] -= 1
                                if auto_react['remaining'] <= 0:
                                    engine._auto_react.pop(def_base_s, None)
                                _, _, react_lines_s = engine.resolve_reaction(e_s.data, choice_auto)
                                lines_s.extend(react_lines_s)
                                lines_s.append(f"（自动反应：{choice_auto}，剩余 {auto_react.get('remaining', 0)} 次）")
                            else:
                                e_s.data['restim_mode'] = restim_mode
                                pending_attacks_list.append(e_s.data)
                                lines_s = e_s.data.get('prefix_lines', [])
                    # Consume action once per count iteration (not per summon)
                    if i == len(batch_summons):
                        my_acts = engine._consume_action(effective_uid, '主动')
                        actual_s0_count += 1
                    # Refresh HP after attack (counter-attack may have damaged summon)
                    sum_hp_after = engine._get_combat_hp(sum_uid) or 0
                    batch_entries.append({
                        'name': sum_name,
                        'display_name': f"{sum_name} {i}#",
                        'hp': sum_hp_after, 'hp_max': sum_hp_max, 'alive': sum_hp_after > 0,
                        'round_header': '', 'enemy_text': sum_enemy_text if i == 1 and act_num == 0 else '',
                        'attack_header': header_s,
                        'attack_details': lines_s,
                    })
            if pending_attacks_list:
                first = pending_attacks_list[0]
                pending_attack = {
                    'attacker_name': first['atk_name'],
                    'defender_name': first['def_name'],
                    'defender_id': first['def_uid'],
                    'defender_serial': '',
                    'skill_name': first['skill_name'],
                    'skill_value': first['skill_val'],
                    'batch_count': len(pending_attacks_list),
                }
                _pending_reactions[battle_id] = pending_attacks_list
                needs_reaction = True
            if batch_entries:
                output = _format_summon_attack_block(sum_name, batch_entries)
                if pending_attacks_list:
                    first = pending_attacks_list[0]
                    output += _build_reaction_prompt(
                        first['def_name'],
                        can_dodge=True, can_counter=True,
                        can_block=first.get('can_block', False))
                    if actual_s0_count > 0:
                        output += f'\n（已执行 {actual_s0_count} 次攻击，剩余 {len(pending_attacks_list)} 次待反应）'
            # Skip the regular .s0 handler
        else:
            # ── Regular single-character .s0 ──
            if my_acts.get('主动', 0) <= 0:
                return jsonify({'error': True, 'message': '主动作次数已用尽！'}), 400
            char = engine.get_char(effective_uid)
            # For summons, skills are on the initiative entry, not character attrs
            if active_entry.get('isSummon'):
                sum_skills_reg = active_entry.get('skills', [])
                if sum_skills_reg:
                    bn = sum_skills_reg[0].get('name', '斗殴')
                    bv = sum_skills_reg[0].get('val', 25)
                else:
                    bn, bv = char.get_best_melee()
            else:
                bn, bv = char.get_best_melee()
            enemies = [e for e in engine._enemy_target_entries(effective_uid)
                       if e.get('team') != active_entry.get('team', 'Y')]
            if not enemies:
                return jsonify({'error': True, 'message': '没有可攻击的敌人'}), 400

            tid = None
            if target and any(e['userId'] == target for e in enemies):
                tid = target
            if not tid:
                tid = _resolve_target_by_serial(engine, effective_uid, args)
            if not tid:
                tgt_idx = _parse_target_index(args)
                if tgt_idx is not None:
                    tid = _resolve_enemy_index(engine, effective_uid, tgt_idx)
                    if not tid:
                        return jsonify({'error': True, 'message': f'无效的敌方编号: {tgt_idx}'}), 400
            if not tid:
                args_stripped_s0 = (args or '').strip().upper()
                if args_stripped_s0 in ('R', 'RP'):
                    import random as _rnd_s0
                    candidates_s0 = [e['userId'] for e in enemies]
                    if args_stripped_s0 == 'RP':
                        candidates_s0 = [e['userId'] for e in enemies if not e.get('isSummon')]
                    if candidates_s0:
                        tid = _rnd_s0.choice(candidates_s0)
                    else:
                        return jsonify({'error': True, 'message': '没有符合条件的随机目标（RP=不含召唤物）'}), 400
                elif args and args.strip():
                    return jsonify({'error': True, 'message': '目标不可选中或无效，请重新选择'}), 400
                else:
                    tid = enemies[0]['userId']

            # ── Override with .bta custom skill / dice / pen / leth if provided ──
            _custom_sv = data.get('skill_value')
            if _custom_sv is not None:
                bv = int(_custom_sv)
            _custom_sn = data.get('skill_name', '')
            if _custom_sn:
                bn = _custom_sn
            dd = engine._get_damage_dice(effective_uid, bn)
            p = char.get_attr('伤害贯穿', 1)
            l = char.get_attr('致死骰', 1) or 0
            _custom_dd = data.get('damage_dice', '')
            if _custom_dd:
                dd = _custom_dd
            _custom_pen = data.get('penetration')
            if _custom_pen is not None:
                p = int(_custom_pen)
            _custom_leth = data.get('lethality')
            if _custom_leth is not None:
                l = int(_custom_leth)
            bp = data.get('bp_suffix', '') or ''

            all_s0_lines = []
            actual_s0_count = 0
            for _c in range(count):
                if my_acts.get('主动', 0) <= 0:
                    break
                # Check target still alive
                tgt_hp = engine._get_combat_hp(tid) or 0
                if tgt_hp <= 0:
                    break
                try:
                    _, _, lines = engine._coc7_attack(effective_uid, tid, bn, bv, dd, p, l, bp_suffix=bp)
                    all_s0_lines.extend(lines)
                    my_acts = engine._consume_action(effective_uid, '主动')
                    actual_s0_count += 1
                except ReactionNeeded as e:
                    e.data['battle_id'] = battle_id
                    e.data['target_uid'] = tid
                    def_uid = e.data.get('def_uid', '')
                    if not _is_human_controlled(engine, def_uid):
                        # AI defender → auto-resolve (with .setaiact react override)
                        choice = _resolve_ai_reaction_choice(engine, def_uid, can_dodge=True, can_counter=True, attack_rank=e.data.get('atk_rank'))
                        _, _, lines = engine.resolve_reaction(e.data, choice)
                        all_s0_lines.extend(lines)
                        my_acts = engine._consume_action(effective_uid, '主动')
                        actual_s0_count += 1
                    else:
                        # ── Human defender → check auto-reaction first ──
                        def_base_s0 = def_uid.split('__act')[0] if '__act' in str(def_uid) else def_uid
                        auto_react_s0 = getattr(engine, '_auto_react', {}).get(def_base_s0)
                        if auto_react_s0 and auto_react_s0.get('remaining', 0) > 0:
                            choice_s0 = auto_react_s0['type']
                            auto_react_s0['remaining'] -= 1
                            if auto_react_s0['remaining'] <= 0:
                                engine._auto_react.pop(def_base_s0, None)
                            _, _, lines = engine.resolve_reaction(e.data, choice_s0)
                            all_s0_lines.extend(lines)
                            my_acts = engine._consume_action(effective_uid, '主动')
                            actual_s0_count += 1
                            auto_label_s0 = '闪避' if choice_s0 == 'dodge' else '格挡' if choice_s0 == 'block' else '反击'
                            remaining_s0 = engine._auto_react.get(def_base_s0, {}).get('remaining', 0)
                            all_s0_lines.append(f"（自动反应：{auto_label_s0}，剩余 {remaining_s0} 次）")
                        else:
                            # ── Collect into batch list (don't break) ──
                            e.data['restim_mode'] = restim_mode
                            pending_attacks_list.append(e.data)
                            my_acts = engine._consume_action(effective_uid, '主动')
                            actual_s0_count += 1
                            if restim_mode == 1:
                                all_s0_lines.append(f"{e.data['atk_name']} 对 {e.data['def_name']} 发起攻击！")
                            else:
                                all_s0_lines.extend(e.data['prefix_lines'])
            # ── After loop: handle pending batch reactions ──
            if pending_attacks_list:
                # Build consolidated pending_attack info from first entry
                first = pending_attacks_list[0]
                def_char2 = engine.get_char(first.get('def_uid', ''))
                pending_attack = {
                    'attacker_name': first['atk_name'],
                    'defender_name': first['def_name'],
                    'defender_id': first['def_uid'],
                    'defender_serial': getattr(def_char2, 'serial', '') if def_char2 else '',
                    'skill_name': first['skill_name'],
                    'skill_value': first['skill_val'],
                    'atk_roll': first['atk_result'],
                    'atk_rank': first['atk_rank'],
                    'atk_rank_text': rank_text(first['atk_rank']),
                    'dodge_val': first['dodge_val'],
                    'counter_val': first['counter_val'],
                    'damage_dice': first['dmg_dice'],
                    'penetration': first['pen'],
                    'batch_count': len(pending_attacks_list),
                }
                _pending_reactions[battle_id] = pending_attacks_list
                needs_reaction = True
                react_prompt = _build_reaction_prompt(
                    first['def_name'],
                    can_dodge=True, can_counter=True,
                    can_block=first.get('can_block', False))
                all_s0_lines.append(react_prompt)
                if actual_s0_count > 0:
                    all_s0_lines.append(f'（已执行 {actual_s0_count} 次攻击，剩余 {len(pending_attacks_list)} 次待反应）')
            output = '\n'.join(all_s0_lines) if all_s0_lines else output

    finally:
        ctx.il = il
        ctx.my_acts = my_acts
        ctx.needs_reaction = needs_reaction
        ctx.output = output
        ctx.pending_attack = pending_attack
        ctx.pending_attacks_list = pending_attacks_list
        ctx.turn_advanced = turn_advanced

