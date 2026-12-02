from infrastructure.project_paths import model_path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from api.battle_http_server import SOURCE_ROOT, _Q_TABLE_PVP_CACHE, _battle_setting, choose_tactical_reaction, decide_tactical_action, has_timing, json, logging, os

"""Relocated existing functions; execution uses the original application namespace."""

def _load_q_table_pvp(path=None):
    """Try to load PvP Q-learning weights for AI opponents.
    Returns dict: {'solo': Q_solo, 'team': Q_team, 'summon': Q_summon}
    Result is cached by content hash so identical pinned tournament snapshots
    reuse the shared immutable table instead of allocating ~150 MB per room."""
    global _Q_TABLE_PVP_CACHE
    if path is None and _Q_TABLE_PVP_CACHE is not None:
        return _Q_TABLE_PVP_CACHE
    try:
        from collections import OrderedDict, defaultdict
        import hashlib

        weight_path = path or str(model_path(SOURCE_ROOT))
        if not os.path.exists(weight_path):
            if path is None:
                _Q_TABLE_PVP_CACHE = None  # cache the negative result too
            return None

        by_hash = globals().setdefault('_Q_TABLE_PVP_BY_HASH', OrderedDict())
        stat_keys = globals().setdefault('_Q_TABLE_PVP_STAT_KEYS', OrderedDict())
        st = os.stat(weight_path)
        stat_sig = (os.path.abspath(weight_path), st.st_size, st.st_mtime_ns)
        cached_key = stat_keys.get(stat_sig)
        if cached_key is not None and cached_key in by_hash:
            by_hash.move_to_end(cached_key)
            result = by_hash[cached_key]
            if path is None:
                _Q_TABLE_PVP_CACHE = result
            return result

        with open(weight_path, 'rb') as f:
            raw = f.read()
        content_key = (len(raw), hashlib.sha256(raw).hexdigest())
        if content_key in by_hash:
            by_hash.move_to_end(content_key)
            stat_keys[stat_sig] = content_key
            while len(stat_keys) > 32:
                stat_keys.popitem(last=False)
            result = by_hash[content_key]
            if path is None:
                _Q_TABLE_PVP_CACHE = result
            return result

        data = json.loads(raw.decode('utf-8'))

        def parse_qdict(qdict):
            Q = defaultdict(lambda: defaultdict(float))
            for ck, entries in qdict.items():
                for key, val in entries.items():
                    parts = key.split('__')
                    state_str = parts[0]
                    action = '__'.join(parts[1:])  # preserve e.g. "SKILL_2__T0" not just "SKILL_2"
                    state = tuple(int(v) for v in state_str.split('|'))
                    if len(state) < 16:
                        padding_needed = 16 - len(state)
                        state = state + (0,) * padding_needed
                    Q[ck][(state, action)] = val
            return Q

        if 'Q_solo' in data and 'Q_team' in data:
            result = {
                'solo': parse_qdict(data['Q_solo']),
                'team': parse_qdict(data['Q_team']),
                'summon': parse_qdict(data.get('Q_summon', {})),
            }
        elif 'Q' in data:
            Q = parse_qdict(data['Q'])
            result = {'solo': Q, 'team': Q, 'summon': defaultdict(lambda: defaultdict(float))}
        else:
            result = None
        if result is not None:
            by_hash[content_key] = result
            by_hash.move_to_end(content_key)
            while len(by_hash) > 3:
                by_hash.popitem(last=False)
            stat_keys[stat_sig] = content_key
            while len(stat_keys) > 32:
                stat_keys.popitem(last=False)
        if path is None:
            _Q_TABLE_PVP_CACHE = result
        return result
    except Exception:
        if path is None:
            _Q_TABLE_PVP_CACHE = None
        return None


def _is_override_action_available(engine, uid, action_str):
    """Check if an override action string is currently usable by the AI character.
    Returns (is_available: bool, reason: str).
    """
    char = engine.get_char(uid)
    if not char: return (False, '角色不存在')
    il = engine._get_initiative()
    my_entry = engine._unit_il_entry(uid, il)
    if not my_entry: return (False, '不在先攻列表中')

    a = action_str.strip()

    # ── none / NONE ──
    if a.lower() == 'none':
        return (True, '')

    # ── s0 [target] ──
    if a.startswith('s0') or a == 's0':
        bn, bv = char.get_best_melee()
        if bv <= 0:
            return (False, '没有可用的近战技能')
        # Check range: any enemy within move+range reach (includes hidden members)
        my_coord = my_entry.get('coord', '')
        my_team = my_entry.get('team', 'Y')
        enemies = engine._enemy_target_entries(uid)
        if not enemies:
            return (False, '没有存活的敌方目标')
        # If target specified (e.g. "s0 Y1", "s0 R", "s0 RP"), check target exists
        parts = a.split()
        if len(parts) >= 2:
            tgt_serial = parts[1].upper()
            if tgt_serial in ('R', 'RP'):
                # Random target: check pool availability
                if tgt_serial == 'RP':
                    candidates_rp_s0 = [e for e in enemies if not e.get('isSummon')]
                    if not candidates_rp_s0:
                        return (False, '没有存活的敌方玩家目标（RP）')
                # R: always ok as long as there are enemies (already checked above)
                return (True, '')
            found = False
            for e in enemies:
                ec = engine.get_char(e.get('baseUserId', e['userId']))
                if ec and getattr(ec, 'serial', '') and ec.serial.upper() == tgt_serial:
                    if (engine._get_combat_hp(e['userId']) or 0) > 0:
                        found = True
                        break
            if not found:
                return (False, f'目标 {tgt_serial} 不存在或已阵亡')
        return (True, '')

    # ── sN [target] (skill, N >= 1) ──
    import re as _re
    sm = _re.match(r'^s(\d+)$', a.split()[0] if ' ' in a else a)
    if sm:
        sn = int(sm.group(1))
        spells = char.spells or engine.load_spells(uid)
        spell = next((s for s in spells if s['index'] == sn), None)
        if not spell:
            return (False, f'技能 s{sn} 不存在')
        reason = engine._revive_preflight(uid, spell)
        if reason:
            return (False, reason)
        timing = spell.get('时机', '2')
        if not has_timing(timing, '2'):
            return (False, f'技能 {spell.get("name", sn)} 不能作为主动作')
        # MP check
        cur_mp = char.get_attr('魔力', 0) or 0
        mp_cost = spell.get('消耗mp', 0)
        mp_formula = spell.get('_mp_formula', '')
        if mp_formula == 'ceil_2d6_div_2':
            mp_cost = 1
        elif mp_formula == 'summon_count_ceil_half':
            mp_cost = 4
        if isinstance(mp_cost, str):
            try: mp_cost = int(mp_cost)
            except: mp_cost = 0
        if mp_cost > cur_mp:
            return (False, f'MP不足（需要{mp_cost}，当前{cur_mp}）')
        # Check same-name active effect
        effects = engine._get_effects()
        for e in effects:
            if (e.get('remainingRounds', 0) > 0 or e.get('persistent', 0)):
                if e.get('spellName', '') == spell.get('name', ''):
                    return (False, f'同名效果 {spell.get("name", "")} 仍在持续')
        # Check same-template summon alive
        my_summons = set()
        for e in il:
            if e.get('isSummon') and e.get('ownerId') == uid and (engine._get_combat_hp(e['userId']) or 0) > 0:
                my_summons.add(e.get('name', ''))
        for eff in spell.get('effects', []):
            if eff.get('type') == 5:
                tmpl = eff.get('召唤物模板', '')
                if tmpl and any(sn == tmpl or sn.endswith(f"的{tmpl}") for sn in my_summons):
                    return (False, f'召唤物 {tmpl} 已达到上限')
        # If target specified, check it
        parts2 = a.split()
        if len(parts2) >= 2:
            tgt_serial2 = parts2[1].upper()
            if tgt_serial2 in ('R', 'RP'):
                # Random target: always available for skills (pool checked at execution time)
                return (True, '')
            my_team2 = my_entry.get('team', 'Y')
            enemies2 = engine._enemy_target_entries(uid)
            found2 = False
            for e in enemies2:
                ec = engine.get_char(e.get('baseUserId', e['userId']))
                if ec and getattr(ec, 'serial', '') and ec.serial.upper() == tgt_serial2:
                    if (engine._get_combat_hp(e['userId']) or 0) > 0:
                        found2 = True
                        break
            if not found2:
                return (False, f'目标 {tgt_serial2} 不存在或已阵亡')
        return (True, '')

    # ── bta xxx ── (custom attack, treat as s0)
    if a.startswith('bta'):
        bn, bv = char.get_best_melee()
        if bv <= 0:
            return (False, '没有可用的近战技能')
        my_team3 = my_entry.get('team', 'Y')
        enemies3 = engine._enemy_target_entries(uid)
        if not enemies3:
            return (False, '没有存活的敌方目标')
        return (True, '')

    # ── g / u (give item, use item) ──
    if a.lower() in ('g', 'u'):
        if not hasattr(engine, '_has_healing_item') or not engine._has_healing_item(uid):
            return (False, '没有可用的物品')
        return (True, '')

    # ── eat / give (蛋糕) ──
    if a.lower() == 'eat':
        if not hasattr(engine, '_has_ready_cake') or not engine._has_ready_cake(uid):
            return (False, '没有可用的蛋糕')
        return (True, '')
    if a.lower() == 'give':
        if not hasattr(engine, '_has_ready_cake') or not engine._has_ready_cake(uid):
            return (False, '没有可用的蛋糕')
        my_team4 = my_entry.get('team', 'Y')
        teammates = [e for e in il if e.get('team') == my_team4
                     and e['userId'] != uid
                     and not e.get('isSummon')
                     and ((engine._get_combat_hp(e['userId']) or 0) > 0
                          or engine._is_dying(e['userId']))]
        if not teammates:
            return (False, '没有存活的队友可以给予')
        return (True, '')

    # ── m [coord] (move) ──
    if a.lower().startswith('m'):
        if hasattr(engine, '_get_move_power') and engine._get_move_power(uid) <= 0:
            return (False, '移动力不足')
        return (True, '')

    # Unknown action: assume unavailable
    return (False, f'未知动作: {a}')


def _resolve_override_main(engine, uid, override):
    """Resolve the next action from an override config for a character.
    Returns (command, action_key) tuple, or (None, None) on fallback-needed,
    or ('.i end', None) when all groups exhausted.
    """
    import random as _random
    state = engine._get_state()
    current_round = state.get('round', 1) if state else 1

    # Init/refresh override state
    if not hasattr(engine, '_ai_override_state'):
        engine._ai_override_state = {}
    ost = engine._ai_override_state.get(uid)
    if not ost or ost.get('last_round', 0) != current_round:
        ost = {'main_group': 0, 'addi_group': 0, 'last_round': current_round}
        engine._ai_override_state[uid] = ost

    main_groups = override.get('main', [])
    addi_groups = override.get('addi', [])

    # Check if ALL groups are exhausted first (so we know this at the start)
    total_main = ost['main_group'] >= len(main_groups) if main_groups else True
    total_addi = ost['addi_group'] >= len(addi_groups) if addi_groups else True

    # ── Try main groups first ──
    while ost['main_group'] < len(main_groups):
        gidx = ost['main_group']
        group = main_groups[gidx]
        # Filter available
        avail = []
        for action_str, weight in group:
            ok, _ = _is_override_action_available(engine, uid, action_str)
            if ok:
                w = weight if weight is not None else 1
                avail.append((action_str, w))
        if avail:
            # Weighted random selection
            actions_list = [a for a, _ in avail]
            weights_list = [w for _, w in avail]
            chosen = engine._rng.choices(actions_list, weights=weights_list, k=1)[0]
            ost['main_group'] = gidx + 1
            engine._ai_override_state[uid] = ost
            return _override_action_to_cmd(engine, uid, chosen)
        else:
            # All actions in this group unavailable — skip group, try next
            ost['main_group'] = gidx + 1
            engine._ai_override_state[uid] = ost

    # ── Then try addi groups ──
    while ost['addi_group'] < len(addi_groups):
        aidx = ost['addi_group']
        group = addi_groups[aidx]
        avail = []
        for action_str, weight in group:
            ok, _ = _is_override_action_available(engine, uid, action_str)
            if ok:
                w = weight if weight is not None else 1
                avail.append((action_str, w))
        if avail:
            actions_list = [a for a, _ in avail]
            weights_list = [w for _, w in avail]
            chosen = engine._rng.choices(actions_list, weights=weights_list, k=1)[0]
            ost['addi_group'] = aidx + 1
            engine._ai_override_state[uid] = ost
            return _override_action_to_cmd(engine, uid, chosen)
        else:
            ost['addi_group'] = aidx + 1
            engine._ai_override_state[uid] = ost

    # All groups exhausted
    return ('.i end', None)


def _override_action_to_cmd(engine, uid, action_str):
    """Convert an override action string to a (command, action_key) tuple."""
    a = action_str.strip()

    if a.lower() == 'none':
        # Consume 1 附加 action silently, do nothing visible
        return ('.a none', 'OVERRIDE:none')

    if a.startswith('bta'):
        # Custom attack: parse bta args and treat as .s0
        return ('.s0', f'OVERRIDE:{a}')

    if a.startswith('s0') or a == 's0':
        return ('.s0', f'OVERRIDE:{a}')

    if a.startswith('s'):
        # sN [target]
        parts = a.split()
        sn = parts[0][1:]  # extract N from 'sN'
        return (f'.s{sn}', f'OVERRIDE:{a}')

    if a.lower() == 'eat':
        return ('.a eat', f'OVERRIDE:{a}')
    if a.lower() == 'give':
        return ('.a give', f'OVERRIDE:{a}')
    if a.lower().startswith('m'):
        return ('.a m', f'OVERRIDE:{a}')
    if a.lower() in ('g', 'u'):
        return ('.a eat', f'OVERRIDE:{a}')  # treat as item use

    # Unknown — end turn safely
    return ('.i end', None)


def _resolve_ai_reaction_choice(engine, def_uid, can_dodge=True, can_counter=True, can_block=False, attack_rank=None):
    """Select an AI reaction choice (dodge/counter/block) respecting .setaiact react override.
    Returns the choice string: 'dodge', 'counter', or 'block'.
    """
    import random as _random_rc

    # Check for react override
    def_char = engine.get_char(def_uid) if def_uid else None
    def_serial = getattr(def_char, 'serial', '') if def_char else ''
    react_override = None
    if def_serial:
        overrides = getattr(engine, '_ai_overrides', {})
        ov = overrides.get(def_serial)
        if ov and 'react' in ov and ov['react']:
            react_override = ov['react']

    if react_override:
        # react format: [[choice, weight|null], ...] — only first or-group
        candidates = react_override[0]
        # Map choice characters to internal names
        choice_map = {'d': 'dodge', 'c': 'counter', 'b': 'block'}
        avail = []
        for ch, weight in candidates:
            ch_lower = ch.lower()
            mapped = choice_map.get(ch_lower, ch_lower)
            # Check if this reaction type is allowed for the current attack
            if mapped == 'dodge' and not can_dodge: continue
            if mapped == 'counter' and not can_counter: continue
            if mapped == 'block' and not can_block: continue
            w = weight if weight is not None else 1
            avail.append((mapped, w))
        if avail:
            choices_list = [c for c, _ in avail]
            weights_list = [w for _, w in avail]
            return _random_rc.choices(choices_list, weights=weights_list, k=1)[0]
        # Fall through if no valid choices in override

    if (getattr(engine, 'autochess_mode', False)
            or getattr(engine, '_ai_config', {}).get('combat_policy', 'legacy') != 'legacy'):
        return choose_tactical_reaction(
            engine, None, def_uid,
            can_dodge=can_dodge, can_counter=can_counter,
            can_block=can_block, atk_rank=attack_rank,
        )

    # Default: random between dodge and counter (existing behavior)
    opts = []
    if can_dodge: opts.append('dodge')
    if can_counter: opts.append('counter')
    if can_block: opts.append('block')
    if engine._is_y17(def_uid) and opts:
        dodge = engine._apply_buff_skill_mod(def_uid, def_char.get_attr('闪避', 25), '闪避')
        skill, counter = def_char.get_best_melee()
        counter = engine._apply_buff_skill_mod(def_uid, counter, skill)
        dw, cw = engine._y17_reaction_weights(def_uid, 1, 1, dodge, counter, attack_rank)
        return _random_rc.choices(opts, weights=[{'dodge': dw, 'counter': cw, 'block': 1}[o] for o in opts], k=1)[0]
    return _random_rc.choice(opts) if opts else 'dodge'


def _ai_decide_action(engine, uid: str, Q=None):
    """Decide an AI action for the given character. Returns (command, action_key) tuple.
    command: e.g. '.s0', '.s2', '.a eat', '.i end'
    action_key: full Q-table key (e.g. 'BASIC_ATTACK__T0'), or None if no Q-table used.
    Q should be dict: {'solo': Q_solo, 'team': Q_team, 'summon': Q_summon}
    """
    if engine._get_my_actions(uid).get('主动', 0) <= 0:
        return ('.i end', None)
    char = engine.get_char(uid)
    spells = char.spells or engine.load_spells(uid) if char else []

    # ── Check .setaiact override (priority > Q-table) ──
    if char:
        overrides = getattr(engine, '_ai_overrides', {})
        override = overrides.get(char.serial) if char.serial else None
        if override and 'main' in override:
            cmd, ak = _resolve_override_main(engine, uid, override)
            if cmd is not None:
                return (cmd, ak)
            # cmd is None → all actions unavailable this turn, fall through to Q-table

    if getattr(engine, 'autochess_mode', False):
        cmd, reason = decide_tactical_action(engine, uid)
        return (cmd, f'AUTOCHESS:{reason}' if reason else 'AUTOCHESS')

    config = getattr(engine, '_ai_config', {})
    if config.get('combat_policy', 'legacy') != 'legacy':
        from ai.v2.ai_combat import choose_combat_action
        decision = choose_combat_action(engine, uid, config)
        # The structured executor below owns target and parameter semantics.
        engine._ai_structured_action = (uid, decision.action)
        return decision.action.command, 'STRUCTURED_V2'

    if not char or not spells:
        return ('.i end', None)

    # Gather available actions
    available = []
    # .s0 (basic melee)
    bn, bv = char.get_best_melee()
    if bv > 0:
        available.append('.s0')
    # .sN for each spell with timing 2 (主动作)
    for s in spells:
        timing = s.get('时机', '2')
        if has_timing(timing, '2') and not engine._revive_preflight(uid, s):
            available.append(f".s{s['index']}")

    available = [cmd for cmd in available if cmd not in engine._ai_failed_commands]
    if not available:
        return ('.i end', None)

    # Use Q-table if available, otherwise random weighted
    if Q:
        try:
            from ai.adapters.ai_trainer_pvp import encode_state, get_available_actions
            st = encode_state(engine, uid)
            from ai.adapters.ai_trainer_pvp import affordable_actions
            avail = affordable_actions(engine, uid, get_available_actions(engine, uid))
            def candidate_command(key):
                base = key.split('__')[0]
                if base == 'BASIC_ATTACK':
                    return '.s0'
                if base == 'MOVE_TOWARD':
                    return f'.a m {engine._next_move_coord(uid)}'
                if base in ('EAT_CAKE', 'GIVE_CAKE'):
                    return '.a eat' if base == 'EAT_CAKE' else '.a give'
                if base.startswith('SKILL_'):
                    number = int(base.split('_')[1])
                    spell = next((s for s in spells if s['index'] == number), None)
                    extra = spell and has_timing(spell.get('时机', '2'), '3') and (
                        not has_timing(spell.get('时机', '2'), '2')
                        or engine._get_my_actions(uid).get('附加', 0) > 0)
                    return f'.a s{number}' if extra else f'.s{number}'
                return '.i end'
            avail = [(key, name) for key, name in avail
                     if candidate_command(key) not in engine._ai_failed_commands]
            if avail:
                # Route to solo or team table based on living allies
                il = engine._get_initiative()
                my_entry = next((e for e in il if e['userId'] == uid), None)
                my_team = my_entry.get('team', 'Y') if my_entry else 'Y'
                living_allies = [e for e in il if e.get('team') == my_team
                                 and e['userId'] != uid
                                 and not e.get('isSummon')
                                 and (engine._get_combat_hp(e['userId']) or 0) > 0]
                qtable = Q['solo'] if not living_allies else Q['team']
                ck = char.serial or uid
                qdict = qtable.get(ck, {})
                if qdict:
                    import random as _random
                    q_vals = [qdict.get((st, ak), 0.0) for ak, an in avail]
                    # deformation
                    zt = char.get_attr('状态', _battle_setting('AI_DEFAULT_STATUS'))
                    deform_prob = (100 - zt) / 100.0 * _battle_setting('AI_STATE_NOISE')
                    if engine._rng.random() < deform_prob:
                        scale = max(max(abs(q) for q in q_vals), 1.0)
                        q_vals = [q + engine._rng.uniform(-deform_prob, deform_prob) * scale for q in q_vals]
                    if q_vals:
                        import math
                        max_q = max(q_vals)
                        exp_vals = [math.exp((q - max_q) / _battle_setting('AI_TEMPERATURE')) for q in q_vals]
                        total = sum(exp_vals)
                        probs = [e / total for e in exp_vals] if total > 0 else None
                        idx = engine._rng.choices(range(len(avail)), weights=probs, k=1)[0]
                        ak, an = avail[idx]
                        # Map action key to command
                        base_ak = ak.split('__')[0] if '__' in ak else ak
                        if base_ak == 'BASIC_ATTACK': return ('.s0', ak)
                        if base_ak == 'MOVE_TOWARD':
                            coord = engine._next_move_coord(uid)
                            if coord:
                                return (f'.a m {coord}', ak)
                            return ('.i end', ak)
                        if base_ak == 'EAT_CAKE':
                            # Any ready cake (HP/MP/buff) can be eaten.
                            if engine._has_ready_cake(uid):
                                return ('.a eat', ak)
                        if base_ak == 'GIVE_CAKE':
                            # Any ready cake can be given to a teammate.
                            if engine._has_ready_cake(uid):
                                return ('.a give', ak)
                        if base_ak.startswith('SKILL_'):
                            sn = int(base_ak.split('_')[1])
                            spell = next((s for s in spells if s['index'] == sn), None)
                            if spell:
                                timing = spell.get('时机', '2')
                                my_acts_now = engine._get_my_actions(uid)
                                # Dual-timing skills use the additional slot while
                                # available; timing-3-only skills always do.
                                if has_timing(timing, '3') and (
                                        not has_timing(timing, '2')
                                        or my_acts_now.get('附加', 0) > 0):
                                    return (f'.a s{sn}', ak)
                                if has_timing(timing, '2'):
                                    return (f'.s{sn}', ak)
                            # Invalid for main action → fall through to random fallback
        except Exception:
            logging.getLogger(__name__).exception('HTTP AI policy failed; explicitly falling back to random commands')

    # Fallback: random among available (no Q-table, so no action_key)
    cmd = engine._rng.choice(available)
    return (cmd, None)

