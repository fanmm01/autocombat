from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    ReactionNeeded: Any = None
    _ai_decide_action: Any = None
    _battle_setting: Any = None
    _build_reaction_prompt: Any = None
    _build_turn_announcement: Any = None
    _debug_log: Any = None
    _enemy_list_text: Any = None
    _format_summon_attack_block: Any = None
    _format_zone_summary: Any = None
    _get_all_human_player_ids: Any = None
    _is_human_controlled: Any = None
    _pending_reactions: Any = None
    _resolve_ai_reaction_choice: Any = None
    action_committed: Any = None
    has_timing: Any = None
    re: Any = None

def _run_ai_turns(engine, player_uid: str = None, Q=None, start_round: int = 0,
                  max_steps: int = 50, ui_step: bool = False) -> list:
    """Advance battle through all AI turns until a human-controlled character is active or battle ends.
    If an AI attack triggers a reaction from a human player, stops and stores the
    pending reaction (caller must check _pending_reactions afterward).

    When player_uid is None, auto-detects all human players from engine._player_controllers.
    start_round: the last known round number before this function was called.
                 Round display is only emitted when current_round differs from this.
                 Default 0 ensures the first round display is always emitted.
    Returns list of output strings, one per AI action.
    """
    if getattr(engine, '_ui_deferred_ai', False) and not ui_step:
        return []
    outputs = []
    # summon_buf: [{name, display_name, hp, hp_max, alive, round_header, enemy_text, attack_header, attack_details}]
    summon_buf = []

    def _flush_summons():
        nonlocal summon_buf
        if not summon_buf:
            return
        # Group by summon name
        groups = {}
        for entry in summon_buf:
            sname = entry['name']
            groups.setdefault(sname, []).append(entry)
        for sname, entries in groups.items():
            block = _format_summon_attack_block(sname, entries)
            if block:
                outputs.append(block)
        summon_buf = []

    max_steps = max(1, min(max_steps, 50))
    last_round = start_round

    from ai.adapters.ai_trainer_pvp import parse_action, select_target_by_strategy, select_teammate_by_strategy

    def _end_summon_turn(e, uid):
        """End summon action: only advance turn when main actions are exhausted."""
        acts = e._get_my_actions(uid)
        if acts.get('主动', 0) > 0:
            e._consume_action(uid, '主动')
        if acts.get('主动', 0) <= 0:
            e._end_turn(uid)

    # Collect all human player IDs (from _player_controllers dict)
    human_ids = _get_all_human_player_ids(engine)
    # Also include explicit player_uid if provided (for backward compat)
    if player_uid:
        human_ids.add(player_uid)

    failed_attempts = 0
    previous_actor = None
    for _ in range(max_steps):
        outputs.extend(engine._drain_battle_events())
        state = engine._get_state()
        if not state or state.get('phase') != 'active':
            _debug_log(f"_run_ai_turns: BREAK phase={state.get('phase') if state else 'None'}")
            break
        # ── Mutation boundary: reconcile summon-group lifecycle BEFORE reading
        # the active actor. Promotes living reps, retires all-dead groups and
        # keeps the active slot/action pools consistent with the initiative.
        engine._reconcile_summon_groups()
        state = engine._get_state()
        if not state or state.get('phase') != 'active':
            _debug_log("_run_ai_turns: BREAK phase after reconcile")
            break

        il = engine._get_initiative()
        idx = state.get('activeIndex', 0)
        if idx >= len(il):
            _debug_log(f"_run_ai_turns: BREAK idx={idx} >= len(il)={len(il)}")
            break
        entry = il[idx]
        uid = entry['userId']
        base_uid = entry.get('baseUserId', uid)  # resolve __act → base for character operations

        # Check if a human player controls this character
        is_human = _is_human_controlled(engine, uid) or uid in human_ids
        if is_human:
            _flush_summons()
            _debug_log(f"_run_ai_turns: BREAK human turn — {entry.get('name', uid)} team={entry.get('team', '?')}")
            break

        # Round start display + Turn announcement (merged: 非/非)
        current_round = state.get('round', 1)
        _round_header = ''
        if current_round != last_round:
            last_round = current_round
            _round_header = '\n' + engine._get_initiative_display()
            # Merge zone summary into round header (never standalone)
            zone_summary = _format_zone_summary(engine)
            if zone_summary and zone_summary.strip():
                _round_header += '\n' + zone_summary.strip()
        is_summon = entry.get('isSummon', False)

        # Check HP first for summons (to capture HP for consolidated announcement)
        hp = engine._get_combat_hp(uid) or 0
        char_for_hp = engine.get_char(uid)
        hp_max = char_for_hp.get_attr('体力上限', hp) if char_for_hp else hp

        if is_summon:
            # Buffer summon turn info; don't output individual announcements
            _summon_enemy_text = _enemy_list_text(engine, uid)
            if hp <= 0:
                # Unexpected dead representative: run the real lifecycle refresh
                # (promotes a living rep / retires an all-dead group) instead of
                # patching only the local actor, then re-dispatch so the repaired
                # active slot is resolved like a normal turn.
                _dead_uid = uid
                _dead_name = entry.get('name', uid)
                engine._reconcile_summon_groups()
                if not engine._get_alive_summon_group_members(_dead_uid):
                    # Group retired. Reconciliation already advanced the turn if
                    # this slot was the active actor; never _end_turn a removed slot.
                    summon_buf.append({
                        'name': _dead_name,
                        'display_name': _dead_name,
                        'hp': 0, 'hp_max': hp_max, 'alive': False,
                        'round_header': _round_header,
                        'enemy_text': _summon_enemy_text,
                        'attack_header': '已阵亡，跳过回合。', 'attack_details': [],
                    })
                continue
            # Alive summon: capture announcement info, attack processing follows below
        else:
            _flush_summons()
            _turn_ann = _build_turn_announcement(engine, uid)
            outputs.append(_round_header + _turn_ann)
            if hp <= 0:
                engine._end_turn(uid)
                outputs.append(f"{entry.get('displayName', entry.get('name', uid))} 已阵亡，跳过回合。")
                continue

        # Summon: check .setaiact override first, then Q-table, else auto-attack
        if entry.get('isSummon'):
            # ── Compute summon index (1-based) for this owner ──
            owner_id = entry.get('ownerId', '')
            summon_key = None
            _global_summon_idx = 0
            if owner_id:
                owner_char = engine.get_char(owner_id)
                owner_serial = getattr(owner_char, 'serial', '') if owner_char else ''
                if owner_serial:
                    # Count how many summons of this owner appear before/at this one
                    _global_summon_idx = 0
                    for e2 in il:
                        if e2.get('isSummon') and e2.get('ownerId') == owner_id:
                            _global_summon_idx += 1
                            if e2['userId'] == uid:
                                break
                    summon_key = f"{owner_serial}-{_global_summon_idx}"
            # Display label: "生灵 9#" style index
            _summon_label = f"{entry.get('name', uid)} {_global_summon_idx}#" if _global_summon_idx > 0 else entry.get('name', uid)

            # ── Check .setaiact override for this summon ──
            sum_override = None
            if summon_key:
                sum_overrides = getattr(engine, '_ai_overrides', {})
                sum_override = sum_overrides.get(summon_key)

            if sum_override and 'main' in sum_override and sum_override['main']:
                # Use override to pick summon skill
                import random as _random_sov
                main_group = sum_override['main'][0]  # summons: only first and-group (simplified)
                # Filter available summon actions
                summon_skills = entry.get('skills', [])
                avail_sov = []
                for action_str, weight in main_group:
                    # action_str: e.g. "s0", "s1", "sN"
                    # Map to summon skill index
                    a_s = action_str.strip()
                    if a_s.startswith('s') and len(a_s) > 1:
                        try:
                            s_num = int(a_s[1:])
                            if 0 <= s_num < len(summon_skills):
                                w_s = weight if weight is not None else 1
                                avail_sov.append((s_num, w_s))
                        except ValueError:
                            pass
                    elif a_s.startswith('s0') or a_s == 's0':
                        # Basic summon attack (skill[0])
                        if len(summon_skills) > 0:
                            w_s = weight if weight is not None else 1
                            avail_sov.append((0, w_s))
                if avail_sov:
                    s_nums = [s for s, _ in avail_sov]
                    s_weights = [w for _, w in avail_sov]
                    chosen_si = _random_sov.choices(s_nums, weights=s_weights, k=1)[0]
                    # Build action key from summon actions
                    from ai.adapters.ai_trainer_pvp import get_summon_actions, parse_action, select_target_by_strategy, execute_summon_action
                    sav = get_summon_actions(engine, uid)
                    # Find the matching summon action for chosen skill index
                    match_ak = None
                    match_an = None
                    for sak, san in sav:
                        if sak.startswith(f'SUMMON_SKILL_{chosen_si}') or sak.startswith(f'SUMMON_ZONE_{chosen_si}'):
                            match_ak, match_an = sak, san
                            break
                    if match_ak:
                        # Resolve target display name from canonical enemy candidates
                        # (includes hidden summon-group members).
                        enemies_s = engine._enemy_target_entries(uid)
                        if match_an and '→' in match_an:
                            skill_part, _ = match_an.rsplit('→', 1)
                            _, target_strat_s = parse_action(match_ak)
                            target_id_s = select_target_by_strategy(engine, uid, target_strat_s, enemies_s)
                            if target_id_s:
                                tgt_entry = engine._unit_il_entry(target_id_s, il)
                                if tgt_entry:
                                    match_an = f"{skill_part}→{tgt_entry.get('name', target_id_s)}"
                        summon_lines_s = execute_summon_action(engine, uid, match_ak)
                        _end_summon_turn(engine, uid)
                        summon_buf.append({
                            'name': entry.get('name', uid),
                            'display_name': _summon_label,
                            'hp': hp, 'hp_max': hp_max, 'alive': True,
                            'round_header': _round_header, 'enemy_text': _summon_enemy_text,
                            'attack_header': f"【策略】: {match_an}",
                            'attack_details': summon_lines_s or [],
                        })
                        continue
                # If no override actions match, fall through to Q-table / auto-attack

            if Q and Q.get('summon'):
                summon_name = entry.get('name', uid)
                sdict = Q['summon'].get(summon_name, {})
                if sdict:
                    try:
                        from ai.adapters.ai_trainer_pvp import encode_summon_state, get_summon_actions, execute_summon_action, select_target_by_strategy, parse_action
                        st = encode_summon_state(engine, uid)
                        av = get_summon_actions(engine, uid)
                        if av:
                            import random as _random, math
                            q_vals = [sdict.get((st, ak), 0.0) for ak, an in av]
                            zt = engine._rng.randint(_battle_setting('AI_SUMMON_STATUS_MIN'), _battle_setting('AI_SUMMON_STATUS_MAX'))
                            deform_prob = (100 - zt) / 100.0 * _battle_setting('AI_STATE_NOISE')
                            if engine._rng.random() < deform_prob:
                                scale = max(max(abs(q) for q in q_vals), 1.0)
                                q_vals = [q + engine._rng.uniform(-deform_prob, deform_prob) * scale for q in q_vals]
                            if q_vals:
                                max_q = max(q_vals)
                                exp_vals = [math.exp((q - max_q) / _battle_setting('AI_TEMPERATURE')) for q in q_vals]
                                total = sum(exp_vals)
                                probs = [e / total for e in exp_vals] if total > 0 else None
                                idx = engine._rng.choices(range(len(av)), weights=probs, k=1)[0]
                                ak, an = av[idx]
                                # Resolve actual target name from strategy for display
                                # (canonical candidates include hidden group members)
                                enemies = engine._enemy_target_entries(uid)
                                if '→' in an:
                                    skill_part, strat_label = an.rsplit('→', 1)
                                    _, target_strat = parse_action(ak)
                                    target_id = select_target_by_strategy(engine, uid, target_strat, enemies)
                                    if target_id:
                                        target_entry = engine._unit_il_entry(target_id, il)
                                        if target_entry:
                                            an = f"{skill_part}→{target_entry.get('name', target_id)}"
                                summon_lines = execute_summon_action(engine, uid, ak)
                                _end_summon_turn(engine, uid)
                                summon_buf.append({
                                    'name': entry.get('name', uid),
                                    'display_name': _summon_label,
                                    'hp': hp, 'hp_max': hp_max, 'alive': True,
                                    'round_header': _round_header, 'enemy_text': _summon_enemy_text,
                                    'attack_header': f"Q-行动: {an}",
                                    'attack_details': summon_lines or [],
                                })
                                continue
                    except Exception:
                        pass
            try:
                summon_lines = engine._summon_attack(uid)
            except ReactionNeeded as e:
                def_uid_rn = e.data.get('def_uid', '')
                if _is_human_controlled(engine, def_uid_rn):
                    e.data['battle_id'] = engine.group_id
                    _pending_reactions[engine.group_id] = [e.data]
                    _flush_summons()
                    return outputs
                else:
                    choice_rn = _resolve_ai_reaction_choice(engine, def_uid_rn, can_dodge=True, can_counter=True, attack_rank=e.data.get('atk_rank'))
                    _, _, summon_lines = engine.resolve_reaction(e.data, choice_rn)
            _end_summon_turn(engine, uid)
            summon_buf.append({
                'name': entry.get('name', uid),
                'display_name': _summon_label,
                'hp': hp, 'hp_max': hp_max, 'alive': True,
                'round_header': _round_header, 'enemy_text': _summon_enemy_text,
                'attack_header': "自动攻击：" if summon_lines else "自动攻击。",
                'attack_details': summon_lines or [],
            })
            continue

        actor_marker = (state.get('round'), state.get('activeIndex'), uid)
        if actor_marker != previous_actor:
            failed_attempts = 0
            engine._ai_failed_commands = set()
            previous_actor = actor_marker
        actions_before = dict(engine._get_my_actions(uid))
        # AI decides and executes
        try:
            cmd, action_key = _ai_decide_action(engine, base_uid, Q)
        except Exception:
            cmd, action_key = '.s0', None

        structured = getattr(engine, '_ai_structured_action', None)
        engine._ai_structured_action = None
        if action_key == 'STRUCTURED_V2' and structured and cmd != '.i end':
            from ai.ai_policy import execute_battle_action
            action = structured[1]
            try:
                result = execute_battle_action(engine, base_uid, action, charge=True)
                if result:
                    outputs.append(str(result))
            except ReactionNeeded as exc:
                # The attack has committed; charge now, never again on resume.
                engine._consume_action(base_uid, action.slot)
                target = exc.data.get('def_uid', '')
                exc.data.update(battle_id=engine.group_id, target_uid=target)
                if _is_human_controlled(engine, target):
                    target_base = engine._resolve_uid(target)
                    exc.data['restim_mode'] = getattr(engine, '_restim_modes', {}).get(target_base, 0)
                    _pending_reactions[engine.group_id] = exc.data
                    if exc.data['restim_mode'] != 1:
                        outputs.extend(exc.data.get('prefix_lines', []))
                    outputs.append(_build_reaction_prompt(exc.data['def_name'],
                                   can_dodge=exc.data.get('can_dodge', True),
                                   can_counter=exc.data.get('can_counter', True),
                                   can_block=exc.data.get('can_block', False)))
                    _flush_summons()
                    return outputs
                choice = _resolve_ai_reaction_choice(engine, target,
                         exc.data.get('can_dodge', True), exc.data.get('can_counter', True),
                         exc.data.get('can_block', False), attack_rank=exc.data.get('atk_rank'))
                resolver = engine.resolve_spell_reaction if exc.data.get('spell') else engine.resolve_reaction
                outputs.extend(resolver(exc.data, choice)[2])
        elif cmd == '.i end':
            engine._end_turn(uid)
            # Round/turn display will be generated at the start of the next iteration
        elif cmd.startswith('.a '):
            # ── Additional action (.a eat / .a give / .a m) ──
            sub = cmd[3:]
            my_acts = engine._get_my_actions(uid)
            from config.classic_play import item_action_slot
            budget = item_action_slot(engine) if sub.startswith(('eat', 'give')) else '附加'
            if my_acts.get(budget, 0) <= 0:
                outputs.append(f"{entry.get('name', uid)} 附加动作已用尽，结束回合。")
                engine._end_turn(uid)
            elif sub.startswith('eat'):
                # .a eat [target_name] — use healing item
                target_id = None
                parts = sub.split()
                if len(parts) >= 2:
                    target_name = ' '.join(parts[1:])
                    target_entry = next((e for e in il if e.get('name', '') == target_name), None)
                    if target_entry:
                        target_id = target_entry['userId']
                result_text, success = engine._eat_cake(uid, target_id)
                outputs.append(result_text)
                if success:
                    engine._consume_action(uid, budget)
            elif sub.startswith('give'):
                # Strategy-based teammate selection (Q-table) vs name-based (legacy)
                if action_key and action_key.startswith('GIVE_CAKE'):
                    base_gc, target_strat_gc = parse_action(action_key)
                    my_team_g = entry.get('team', 'Y')
                    teammates_give = [e for e in engine._battle_unit_entries() if e.get('team') == my_team_g
                                      and engine._resolve_uid(e['userId']) != engine._resolve_uid(uid)
                                      and not e.get('isSummon')
                                      and ((engine._get_combat_hp(e['userId']) or 0) > 0
                                           or engine._is_dying(e['userId']))]
                    if teammates_give:
                        tm_id = select_teammate_by_strategy(engine, uid, target_strat_gc, teammates_give)
                        if tm_id:
                            result_text, success = engine._eat_cake(uid, tm_id)
                            outputs.append(result_text)
                            if success:
                                engine._consume_action(uid, budget)
                        else:
                            outputs.append(f"{entry.get('name', uid)} 无可给予的队友目标。")
                    else:
                        outputs.append(f"{entry.get('name', uid)} 没有存活的队友来给予蛋糕。")
                else:
                    # Backward compat: name-based target from command string
                    parts = sub.split()
                    if len(parts) >= 2:
                        target_name = ' '.join(parts[1:])
                        target_entry = next(
                            (e for e in il if e.get('name', '') == target_name or e.get('userId') == target_name),
                            None,
                        )
                        if target_entry:
                            result_text, success = engine._eat_cake(uid, target_entry['userId'])
                            outputs.append(result_text)
                            if success:
                                engine._consume_action(uid, budget)
                        else:
                            outputs.append(f"{entry.get('name', uid)} 找不到给予目标: {target_name}")
                    else:
                        outputs.append(f"{entry.get('name', uid)} 用法: .a give <目标名>")
            elif re.match(r'^s\d+$', sub.strip(), re.IGNORECASE):
                # .a sN — additional-action skill (e.g. timing-3 manufacture/buff)
                sn_add = int(sub.strip()[1:])
                spells_add = engine.get_char(uid).spells or engine.load_spells(uid)
                spell_add = next((s for s in spells_add if s['index'] == sn_add), None)
                if not spell_add:
                    outputs.append(f"{entry.get('name', uid)} 未找到技能{sn_add}")
                elif not has_timing(spell_add.get('时机', '2'), '3'):
                    outputs.append(f"【{spell_add['name']}】不能在附加动作阶段使用")
                else:
                    out_add = engine._additional_action(uid, f's{sn_add}')
                    outputs.append(out_add if isinstance(out_add, str) else str(out_add))
                    if action_committed(out_add):
                        engine._consume_action(uid, budget)
            elif sub.startswith('m '):
                out_move = engine._move_explicit(uid, sub[2:])
                outputs.append(str(out_move))
                if action_committed(out_move):
                    engine._consume_action(uid, '附加')
            elif sub == 'none':
                # .setaiact override: consume 1 附加 action slot silently
                if my_acts.get('附加', 0) <= 0:
                    outputs.append(f"{entry.get('name', uid)} 附加动作已用尽（策略: none），结束回合。")
                    engine._end_turn(uid)
                else:
                    engine._consume_action(uid, '附加')
                    outputs.append(f"{entry.get('name', uid)} 【策略】附加动作跳过（none）。")
            else:
                outputs.append(f"{entry.get('name', uid)} 未知附加动作: {sub}")
                engine._end_turn(uid)
        elif cmd.startswith('.s'):
            sn = int(cmd[2:]) if len(cmd) > 2 else 0
            if sn == 0:
                # basic attack
                bn, bv = engine.get_char(uid).get_best_melee()
                dd = engine._get_damage_dice(uid, bn)
                p = engine.get_char(uid).get_attr("伤害贯穿", 1)
                l = engine.get_char(uid).get_attr("致死骰", 1) or 0
                # Find nearest enemy — canonical list includes hidden group members.
                enemies = engine._enemy_target_entries(uid)
                if enemies:
                    try:
                        # Resolve target via strategy (Q-table) or fallback to nearest
                        target_id = enemies[0]['userId']
                        if getattr(engine, 'autochess_mode', False):
                            pt = engine._consume_autochess_pending_target(uid, allow_ally=False, allow_enemy=True)
                            if pt and any(e['userId'] == pt for e in enemies):
                                target_id = pt
                        if action_key and not action_key.startswith('AUTOCHESS'):
                            # Check for .setaiact override action with target spec
                            if action_key.startswith('OVERRIDE:'):
                                ov_action = action_key.split(':', 1)[1]  # e.g. "s0 RP", "s0 Y1", "s0"
                                ov_parts = ov_action.split()
                                if len(ov_parts) >= 2:
                                    tgt_spec = ov_parts[1].upper()
                                    if tgt_spec == 'R':
                                        import random as _rnd_ai
                                        _rnd_ai.choice(enemies) if enemies else None
                                        target_id = _rnd_ai.choice(enemies)['userId'] if enemies else enemies[0]['userId']
                                    elif tgt_spec == 'RP':
                                        import random as _rnd_ai_rp
                                        candidates_rp = [e for e in enemies if not e.get('isSummon')]
                                        if candidates_rp:
                                            target_id = _rnd_ai_rp.choice(candidates_rp)['userId']
                                    else:
                                        # Serial-based target (e.g. "s0 Y1")
                                        for e in enemies:
                                            ec = engine.get_char(e.get('baseUserId', e['userId']))
                                            if ec and getattr(ec, 'serial', '') and ec.serial.upper() == tgt_spec:
                                                target_id = e['userId']
                                                break
                            else:
                                base_act, target_strat = parse_action(action_key)
                                if base_act in ('BASIC_ATTACK', 'MOVE_TOWARD'):
                                    tid = select_target_by_strategy(engine, uid, target_strat, enemies)
                                    if tid:
                                        target_id = tid
                        _, _, lines = engine._coc7_attack(uid, target_id, bn, bv, dd, p, l)
                        outputs.append("\n".join(lines))
                    except ReactionNeeded as e:
                        def_uid = e.data.get('def_uid', '')
                        # Check if defender is human (in human_ids or has controllers)
                        def_base = def_uid.split('__act')[0] if '__act' in str(def_uid) else def_uid
                        def_controllers = getattr(engine, '_player_controllers', {}).get(def_base, [])
                        is_human_defender = def_uid in human_ids or bool(def_controllers)
                        if is_human_defender:
                            # ── Check for auto-reaction preference ──
                            auto_react = getattr(engine, '_auto_react', {}).get(def_base)
                            if auto_react and auto_react.get('remaining', 0) > 0:
                                choice = auto_react['type']
                                # Validate availability for this attack
                                can_dodge = e.data.get('can_dodge', True)
                                can_counter = e.data.get('can_counter', True)
                                can_block = e.data.get('can_block', False)
                                is_valid = ((choice == 'dodge' and can_dodge) or
                                            (choice == 'counter' and can_counter) or
                                            (choice == 'block' and can_block))
                                if not is_valid:
                                    choice = 'counter' if can_counter else 'dodge' if can_dodge else 'dodge'
                                auto_react['remaining'] -= 1
                                if auto_react['remaining'] <= 0:
                                    engine._auto_react.pop(def_base, None)
                                # Show prefix lines + auto-react notice
                                def_restim = getattr(engine, '_restim_modes', {}).get(def_base, 0)
                                if def_restim == 1:
                                    outputs.append(f"{e.data['atk_name']} 对 {e.data['def_name']} 发起攻击！")
                                outputs.append('\n'.join(e.data['prefix_lines']))
                                _, _, lines = engine.resolve_reaction(e.data, choice)
                                outputs.append("\n".join(lines))
                                auto_label = '闪避' if choice == 'dodge' else '格挡' if choice == 'block' else '反击'
                                remaining_auto = engine._auto_react.get(def_base, {}).get('remaining', 0)
                                outputs.append(f"（自动反应：{auto_label}，剩余 {remaining_auto} 次）")
                                # Action consumed at line 2073 below (fall-through)
                            else:
                                # ── Human defender → store pending reaction, stop AI turns ──
                                e.data['battle_id'] = engine.group_id
                                e.data['target_uid'] = def_uid
                                # Look up defender's restim_mode (set via .setrestim)
                                def_restim = getattr(engine, '_restim_modes', {}).get(def_base, 0)
                                e.data['restim_mode'] = def_restim
                                _pending_reactions[engine.group_id] = e.data
                                # Consume action now (attack was committed); then return before line 2073
                                engine._consume_action(uid, '主动')
                                if def_restim == 1:
                                    # Delayed display: only show attack intent
                                    outputs.append(f"{e.data['atk_name']} 对 {e.data['def_name']} 发起攻击！")
                                else:
                                    outputs.append('\n'.join(e.data['prefix_lines']))
                                outputs.append(_build_reaction_prompt(
                                    e.data['def_name'],
                                    can_dodge=True, can_counter=True,
                                    can_block=e.data.get('can_block', False)))
                                _flush_summons()
                                return outputs  # stop and let caller handle the pending reaction
                        else:
                            # ── AI defender → auto-resolve reaction (with .setaiact react override) ──
                            choice = _resolve_ai_reaction_choice(engine, e.data.get('def_uid', ''), can_dodge=True, can_counter=True, attack_rank=e.data.get('atk_rank'))
                            _, _, lines = engine.resolve_reaction(e.data, choice)
                            outputs.append("\n".join(lines))
                    # Decrement main action after basic attack (only if attack was made)
                    engine._consume_action(uid, '主动')
                else:
                    # No reachable enemy targets — log and end turn
                    my_team = entry.get('team', 'Y')
                    all_teams = [(e.get('name', e.get('userId', '?')), e.get('team', '?')) for e in il]
                    _debug_log(f"AI .s0 NO ENEMIES: {entry.get('name', uid)}({uid[:30]}) team={my_team} 全体队伍分布: {all_teams}")
                    outputs.append(f"{entry.get('name', uid)} 找不到可攻击的敌方目标，结束回合。")
                    engine._end_turn(uid)
                    continue
            else:
                # Validate skill timing BEFORE calling _use_skill, so we don't
                # decrement actions when the Q-table picks an invalid skill.
                spells = engine.get_char(uid).spells or engine.load_spells(uid)
                spell = next((s for s in spells if s['index'] == sn), None)
                if not spell:
                    outputs.append(f"未找到技能{sn}")
                elif not has_timing(spell.get('时机', '2'), '2') and not has_timing(spell.get('时机', '2'), '1'):
                    # Skill cannot be used as a main action (timing-3 only e.g. 附加动作)
                    # → don't decrement action, try附加 action instead if possible
                    outputs.append(f"【{spell['name']}】不能在主动作阶段使用")
                    # If spell has timing 3 (附加动作), use附加 action instead
                    if has_timing(spell.get('时机', '2'), '3'):
                        my_acts = engine._get_my_actions(uid)
                        if my_acts.get('附加', 0) > 0:
                            out = engine._execute_spell(uid, engine._smart_target(uid, spell), spell)
                            if isinstance(out, str):
                                outputs.append(out)
                            engine._consume_action(uid, '附加')
                else:
                    # Resolve target: use strategy from Q-table, fall back to _smart_target
                    if action_key and action_key.startswith('OVERRIDE:'):
                        # .setaiact override: check for target spec in action string
                        ov_action_sp = action_key.split(':', 1)[1]  # e.g. "s3 RP", "s3 Y1", "s3"
                        ov_parts_sp = ov_action_sp.split()
                        if len(ov_parts_sp) >= 2:
                            tgt_spec_sp = ov_parts_sp[1].upper()
                            if tgt_spec_sp in ('R', 'RP'):
                                target_id = engine._pick_random_target(uid, include_summons=(tgt_spec_sp == 'R'))
                                if not target_id:
                                    target_id = engine._smart_target(uid, spell)
                            else:
                                # Serial-based target (e.g. "s3 Y1")
                                target_id = engine._smart_target(uid, spell)  # fallback
                                mt5 = entry.get('team', 'Y')
                                for e5 in engine._enemy_target_entries(uid):
                                    ec5 = engine.get_char(e5.get('baseUserId', e5['userId']))
                                    if ec5 and getattr(ec5, 'serial', '') and ec5.serial.upper() == tgt_spec_sp:
                                        target_id = e5['userId']
                                        break
                        else:
                            target_id = engine._smart_target(uid, spell)
                    elif action_key and not action_key.startswith('AUTOCHESS'):
                        base_act_sk, target_strat_sk = parse_action(action_key)
                        if base_act_sk.startswith('SKILL_'):
                            enemies_sk = engine._enemy_target_entries(uid)
                            if enemies_sk:
                                tid = select_target_by_strategy(engine, uid, target_strat_sk, enemies_sk)
                                target_id = tid if tid else engine._smart_target(uid, spell)
                            else:
                                target_id = engine._smart_target(uid, spell)
                        else:
                            target_id = engine._smart_target(uid, spell)
                    else:
                        target_id = engine._smart_target(uid, spell)
                    if any(e.get('type') == 18 for e in spell.get('effects', [])):
                        target_id = engine._smart_target(uid, spell)
                    try:
                        out = engine._execute_spell(uid, target_id, spell)
                    except ReactionNeeded as e:
                        def_uid_rn = e.data.get('def_uid', '')
                        def_base_rn = def_uid_rn.split('__act')[0] if '__act' in str(def_uid_rn) else def_uid_rn
                        def_controllers_rn = getattr(engine, '_player_controllers', {}).get(def_base_rn, [])
                        is_human_defender_rn = def_uid_rn in human_ids or bool(def_controllers_rn)

                        if is_human_defender_rn:
                            # -- Check for auto-reaction preference --
                            auto_react_rn = getattr(engine, '_auto_react', {}).get(def_base_rn)
                            if auto_react_rn and auto_react_rn.get('remaining', 0) > 0:
                                choice_rn = auto_react_rn['type']
                                can_dodge_rn2 = e.data.get('can_dodge', True)
                                can_counter_rn2 = e.data.get('can_counter', True)
                                can_block_rn2 = e.data.get('can_block', False)
                                is_valid_rn = ((choice_rn == 'dodge' and can_dodge_rn2) or
                                               (choice_rn == 'counter' and can_counter_rn2) or
                                               (choice_rn == 'block' and can_block_rn2))
                                if not is_valid_rn:
                                    choice_rn = 'counter' if can_counter_rn2 else 'dodge' if can_dodge_rn2 else 'dodge'
                                auto_react_rn['remaining'] -= 1
                                if auto_react_rn['remaining'] <= 0:
                                    engine._auto_react.pop(def_base_rn, None)
                                def_restim_rn2 = getattr(engine, '_restim_modes', {}).get(def_base_rn, 0)
                                if def_restim_rn2 == 1:
                                    spell_name_rn2 = e.data.get('skill_name', '技能')
                                    outputs.append(f"{e.data['atk_name']} 释放【{spell_name_rn2}】→ {e.data['def_name']}！")
                                outputs.append('\n'.join(e.data.get('prefix_lines', [])))
                                try:
                                    dodged_rn, countered_rn, lines_rn = engine.resolve_spell_reaction(e.data, choice_rn)
                                    outputs.append('\n'.join(lines_rn))
                                except ReactionNeeded as e_chain:
                                    # 后续 effect 仍需人类反应：挂起并停止本轮 AI 推进
                                    e_chain.data['battle_id'] = engine.group_id
                                    _pending_reactions[engine.group_id] = e_chain.data
                                    outputs.append('\n'.join(e_chain.data.get('prefix_lines', [])))
                                    outputs.append('（该技能还有后续效果需要玩家反应）')
                                    return outputs
                                auto_label_rn = '闪避' if choice_rn == 'dodge' else '格挡' if choice_rn == 'block' else '反击'
                                remaining_rn = engine._auto_react.get(def_base_rn, {}).get('remaining', 0)
                                outputs.append(f"（自动反应：{auto_label_rn}，剩余 {remaining_rn} 次）")
                                out = ''
                            else:
                                e.data['battle_id'] = engine.group_id
                                e.data['target_uid'] = def_uid_rn
                                def_restim_rn = getattr(engine, '_restim_modes', {}).get(def_base_rn, 0)
                                e.data['restim_mode'] = def_restim_rn
                                _pending_reactions[engine.group_id] = e.data
                                # Consume action now (attack was committed)
                                engine._consume_action(uid, '主动')
                                if def_restim_rn == 1:
                                    spell_name_rn = e.data.get('skill_name', '技能')
                                    outputs.append(f"{e.data['atk_name']} 释放【{spell_name_rn}】→ {e.data['def_name']}！")
                                else:
                                    outputs.append('\n'.join(e.data.get('prefix_lines', [])))
                                outputs.append(_build_reaction_prompt(
                                    e.data['def_name'],
                                    can_dodge=e.data.get('can_dodge', True),
                                    can_counter=e.data.get('can_counter', True),
                                    can_block=e.data.get('can_block', False)))
                                _flush_summons()
                                return outputs
                        else:
                            # AI defender → auto-resolve spell reaction (with .setaiact react override)
                            def_uid_rn = e.data.get('def_uid', '')
                            can_dodge_rn = e.data.get('can_dodge', True)
                            can_counter_rn = e.data.get('can_counter', True)
                            can_block_rn = e.data.get('can_block', False)
                            choice_rn = _resolve_ai_reaction_choice(engine, def_uid_rn, can_dodge_rn, can_counter_rn, can_block_rn, attack_rank=e.data.get('atk_rank'))
                            dodged_rn, countered_rn, lines_rn = engine.resolve_spell_reaction(e.data, choice_rn)
                            outputs.append('\n'.join(lines_rn))
                        out = ''
                    if isinstance(out, str) and out:
                        outputs.append(out)
                    is_passive_only = has_timing(spell.get('时机', '2'), '1') and not has_timing(spell.get('时机', '2'), '2')
                    if not is_passive_only and action_committed(out):
                        engine._consume_action(uid, '主动')
        else:
            out = engine._end_turn(uid)
            if isinstance(out, str):
                outputs.append(out)

        outputs.extend(engine._drain_battle_events())
        after_state = engine._get_state() or {}
        after_il = engine._get_initiative()
        still_actor = (after_state.get('phase') == 'active' and after_il
                       and (after_state.get('round'), after_state.get('activeIndex'),
                            after_il[after_state['activeIndex']]['userId']) == actor_marker)
        if still_actor and engine._get_my_actions(uid) == actions_before:
            failed_attempts += 1
            engine._ai_failed_commands.add(cmd)
            if failed_attempts >= _battle_setting('AI_MAX_FAILURES'):
                outputs.append('无可执行动作，结束回合。')
                engine._end_turn(uid)
                continue
        else:
            failed_attempts = 0
            engine._ai_failed_commands = set()
        if not still_actor:
            continue

        # After action, check if turn should end
        my_acts = engine._get_my_actions(uid)
        if my_acts.get('主动', 0) <= 0:
            try:
                engine._end_turn(uid)
            except Exception:
                pass

    _flush_summons()
    return outputs
