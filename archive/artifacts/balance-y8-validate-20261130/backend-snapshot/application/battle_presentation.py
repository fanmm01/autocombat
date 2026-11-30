from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from battle_http_server import (
        _debug_log,
        has_timing,
        re,
    )

"""Relocated existing functions; execution uses the original application namespace."""

def _char_summary(engine, uid: str) -> dict:
    """Return a summary of a character's HP/MP/SAN for display."""
    char = engine.get_char(uid)
    hp = engine._get_combat_hp(uid)
    if hp is None:
        hp = char.get_attr('体力', 10)
    hp_max = char.get_attr('体力上限', hp)
    mp = char.get_attr('魔力', 0) or 0
    mp_max = char.get_attr('魔力上限', mp)
    san = char.get_attr('理智', 50)
    return {
        'name': char.name,
        'hp': hp, 'hp_max': hp_max,
        'mp': mp, 'mp_max': mp_max,
        'san': san,
    }


def _get_all_human_player_ids(engine) -> set:
    """Collect all player_ids registered as controllers across all characters."""
    controllers = getattr(engine, '_player_controllers', {})
    result = set()
    for player_list in controllers.values():
        if isinstance(player_list, list):
            result.update(player_list)
    return result


def _is_human_controlled(engine, uid: str) -> bool:
    """Return True if any human player controls this character."""
    base = uid.split('__act')[0] if '__act' in str(uid) else uid
    controllers = getattr(engine, '_player_controllers', {}).get(base, [])
    return bool(controllers)


def _get_player_controlled_characters(engine) -> dict:
    """Return {player_id: [{uid, name, serial, count}, ...]} mapping for all human controllers.
    Duplicate same-name entries (e.g. summons) are deduplicated with a count field."""
    controllers = getattr(engine, '_player_controllers', {})
    result: dict = {}
    for base_uid, player_list in controllers.items():
        if not isinstance(player_list, list):
            continue
        char = engine.get_char(base_uid)
        name = char.name if char else base_uid
        serial = getattr(char, 'serial', '') if char else ''
        for pid in player_list:
            if pid not in result:
                result[pid] = []
            # Deduplicate by name
            existing = next((e for e in result[pid] if e['name'] == name), None)
            if existing:
                existing['count'] = existing.get('count', 1) + 1
            else:
                result[pid].append({'uid': base_uid, 'name': name, 'serial': serial, 'count': 1})
    return result


def _serialize_battle_state(engine) -> dict:
    """Full battle state serialization for JS display."""
    state = engine._get_state()
    il = engine._get_initiative()
    actions = engine._get_actions()
    effects = engine._get_effects()
    mp = engine._get_map()
    chars = {}
    for e in il:
        uid = e['userId']
        chars[uid] = _char_summary(engine, uid)

    active_uid = None
    active_entry = None
    if state and il:
        idx = state.get('activeIndex', 0)
        if 0 <= idx < len(il):
            active_entry = il[idx]
            active_uid = active_entry['userId']

    current_turn = None
    if active_entry:
        current_turn = {
            'userId': active_uid,
            'name': active_entry.get('name', '?'),
            'actions': engine._get_my_actions(active_uid),
        }

    return {
        'state': state,
        'initiative': il,
        'map': mp,
        'characters': chars,
        'effects': effects,
        'current_turn': current_turn,
    }


def _format_zone_summary(engine) -> str:
    """Generate a summary of all active zone effects and their tick results."""
    effects = engine._get_effects()
    zones = [e for e in effects if e.get("type") == "zone" and e.get("radius", 0) > 0]
    if not zones:
        return "── 活跃领域 ──\n  （无活跃领域）"
    lines = ["── 活跃领域 ──"]
    for z in zones:
        spell_name = z.get("spellName", "未知领域")
        radius = z.get("radius", 0)
        remaining = z.get("remainingRounds", 0)
        center = z.get("center", "?")
        src_uid = z.get("sourceUserId", "")
        src_name = ""
        if src_uid:
            src_char = engine.get_char(src_uid)
            src_name = src_char.name if src_char else src_uid
        parts = [f"【{spell_name}】"]
        if src_name:
            parts.append(f"施放者: {src_name}")
        parts.append(f"中心: {center}  半径: {radius}  剩余: {remaining}回合")
        lines.append("  " + "  ".join(parts))
    lines.append("")
    return "\n".join(lines)


def _extract_summon_damage_info(attack_details):
    """Robustly extract structured damage info from summon attack text lines.
    Returns dict with: hit, dmg_dice, dmg_result, eff_dmg, target_hp, summon_hp, summon_hp_max
    """
    info = {'hit': False, 'dmg_dice': '', 'dmg_result': 0, 'eff_dmg': 0,
            'target_hp': 0, 'summon_hp': 0, 'summon_hp_max': 0, 'reaction_lines': []}
    d100_count = 0
    for ld in attack_details:
        s = ld.strip()
        if not s:
            continue
        if 'D100=' in s:
            if d100_count == 0:
                if '失败' not in s and '大失败' not in s:
                    info['hit'] = True
            else:
                info['reaction_lines'].append(s)
            d100_count += 1
        elif 'HP:' in s and 'D100' not in s:
            m = re.search(r'HP:\s*(-?\d+)', s)
            if m:
                hp_val = int(m.group(1))
                # First HP line after damage is usually target HP;
                # later HP lines could be summon HP from counter damage
                if info['target_hp'] == 0:
                    info['target_hp'] = hp_val
                else:
                    info['summon_hp'] = hp_val
        elif '伤害:' in s or '造成' in s:
            # "伤害: 贯穿!满值12×2=24 → 24点" or "  造成 24 点伤害"
            # Extract dice expression and result
            dice_m = re.search(r'(\d+d\d+(?:[+\-×x]\d+)?(?:[+\-×x]\d+d\d+)?)', s)
            if dice_m:
                info['dmg_dice'] = dice_m.group(1)
            # Extract raw result before →
            result_m = re.search(r'=(\d+)\s*→', s)
            if result_m:
                info['dmg_result'] = int(result_m.group(1))
            # Extract effective damage after →
            eff_m = re.search(r'→\s*(\d+)\s*点', s)
            if eff_m:
                info['eff_dmg'] = int(eff_m.group(1))
            # Alternative: "造成 X 点伤害"
            alt_m = re.search(r'造成\s+(\d+)\s+点伤害', s)
            if alt_m:
                info['eff_dmg'] = int(alt_m.group(1))
    return info


def _format_summon_attack_block(sname, entries):
    """Format a batch of same-name summon attacks into structured display.
    Module-level function, usable from both _run_ai_turns and submit_action.
    entries: list of {name, display_name, hp, hp_max, alive, round_header,
                      enemy_text, attack_header, attack_details}
    Returns formatted string.
    """
    alive = [e for e in entries if e['alive']]
    dead_count = sum(1 for e in entries if not e['alive'])
    if not alive and dead_count == 0:
        return ''

    lines = []
    first = entries[0]
    if first.get('round_header'):
        lines.append(first['round_header'])

    display_name = first.get('display_name', sname)
    if dead_count > 0 and alive:
        lines.append(f"现在是{display_name}（{len(alive)}个存活，{dead_count}个已阵亡）的回合了。")
    elif dead_count > 0:
        lines.append(f"（{dead_count}个{display_name}已阵亡，跳过回合）")
        return '\n'.join(lines)
    else:
        lines.append(f"现在是{display_name}（{len(alive)}个存活）的回合了。")

    hp_parts = [f"{e['hp']}/{e['hp_max']}" for e in entries]
    total_hp = sum(e['hp'] for e in entries)
    total_max = sum(e['hp_max'] for e in entries)
    lines.append(f"hp：{' '.join(hp_parts)}，总 {total_hp}/{total_max}")
    if first.get('enemy_text'):
        lines.append(first['enemy_text'])

    lines.append(f"召唤物 {sname} ×{len(alive)}：")

    parsed_attacks = []
    for i, e in enumerate(alive, 1):
        details = e.get('attack_details', [])
        # Use structured extractor if available, otherwise fall back to text parsing
        dmg_info = e.get('damage_info')
        if dmg_info:
            pa = {'idx': i, 'skill': '', 'target': '', 'roll_line': '',
                  'dmg_dice': dmg_info.get('dmg_dice', ''),
                  'dmg_result': dmg_info.get('dmg_result', 0),
                  'eff_dmg': dmg_info.get('eff_dmg', 0),
                  'target_hp': dmg_info.get('target_hp', 0),
                  'reaction_lines': dmg_info.get('reaction_lines', []),
                  'hit': dmg_info.get('hit', False),
                  'attacker_dmg': 0, 'attacker_hp': e['hp'],
                  'summon_hp': dmg_info.get('summon_hp', 0),
                  'summon_hp_max': dmg_info.get('summon_hp_max', 0)}
        else:
            info = _extract_summon_damage_info(details)
            pa = {'idx': i, 'skill': '', 'target': '', 'roll_line': '',
                  'dmg_dice': info['dmg_dice'], 'dmg_result': info['dmg_result'],
                  'eff_dmg': info['eff_dmg'], 'target_hp': info['target_hp'],
                  'reaction_lines': info['reaction_lines'], 'hit': info['hit'],
                  'attacker_dmg': 0, 'attacker_hp': e['hp'],
                  'summon_hp': info['summon_hp'], 'summon_hp_max': info['summon_hp_max']}
            # Also capture the first D100 line as roll_line
            for ld in details:
                s = ld.strip()
                if 'D100=' in s and not pa['roll_line']:
                    pa['roll_line'] = s
                    break
        parsed_attacks.append(pa)

    # ── Action line: extract target from attack_header ──
    target_groups = {}
    for i, e in enumerate(alive):
        pa = parsed_attacks[i]
        hdr = e.get('attack_header', '')
        # Extract target from header: "斗殴→歌莉娅" → "歌莉娅"
        target = '敌方目标'
        if '→' in hdr:
            target = hdr.rsplit('→', 1)[-1].strip()
        if target not in target_groups:
            target_groups[target] = []
        target_groups[target].append(pa)

    action_parts = []
    for tgt, pas in target_groups.items():
        idxs = [pa['idx'] for pa in pas]
        if len(idxs) > 1 and idxs == list(range(idxs[0], idxs[-1]+1)):
            action_parts.append(f"#{idxs[0]}~#{idxs[-1]} 斗殴→{tgt}")
        else:
            for pa in pas:
                action_parts.append(f"#{pa['idx']} 斗殴→{tgt}")
    lines.append('  ' + '；'.join(action_parts))

    # ── Roll section ──
    lines.append('检定:')
    for pa in parsed_attacks:
        if pa['roll_line']:
            lines.append(f"  {pa['roll_line']}")

    # ── Reaction section: group by type+skill ──
    has_reaction = any(pa['reaction_lines'] for pa in parsed_attacks)
    if has_reaction:
        lines.append('反应：')
        # Collect all reaction entries: (type, skill, d100_line, other_lines)
        react_entries = []  # [{type, skill, d100, others}]
        for pa in parsed_attacks:
            cur = None
            for rl in pa['reaction_lines']:
                s = rl.strip()
                if 'D100=' in s:
                    cur = {'d100': s, 'others': [], 'type': '?', 'skill': '?'}
                    react_entries.append(cur)
                elif cur is not None:
                    # Determine type/skill from line
                    if '反击' in s or 'counter' in s.lower():
                        cur['type'] = '反击'
                    elif '闪避' in s or 'dodge' in s.lower():
                        cur['type'] = '闪避'
                    elif '格挡' in s or 'block' in s.lower():
                        cur['type'] = '格挡'
                    m = re.search(r'【(.+?)】', s)
                    if m:
                        cur['skill'] = m.group(1)
                    cur['others'].append(s)
        # Group by (type, skill)
        react_groups = {}
        for r in react_entries:
            key = (r['type'], r['skill'])
            react_groups.setdefault(key, []).append(r)
        for (rtype, rskill), entries in react_groups.items():
            lines.append(f"  {rtype}:{rskill}:")
            for r in entries:
                extra = ' ' + ' '.join(r['others']) if r['others'] else ''
                lines.append(f"    {r['d100']}{extra}")

    # ── Settlement ──
    success_count = sum(1 for pa in parsed_attacks if pa['hit'])
    fail_count = len(parsed_attacks) - success_count
    lines.append('---')
    parts = [f"{sname} 检定成功 {success_count} 次"]
    if fail_count > 0:
        parts.append(f"失败 {fail_count} 次")
    lines.append('，'.join(parts))

    # Damage dealt to enemy — per-target summary with dice expression + calculation
    enemy_dmg_by_target = {}  # {target_name: [(dmg_dice, dmg_result, eff_dmg, target_hp), ...]}
    for i, e in enumerate(alive):
        pa = parsed_attacks[i]
        hdr = e.get('attack_header', '')
        target = '敌方目标'
        if '→' in hdr:
            target = hdr.rsplit('→', 1)[-1].strip()
        if target not in enemy_dmg_by_target:
            enemy_dmg_by_target[target] = []
        enemy_dmg_by_target[target].append((pa.get('dmg_dice', ''), pa.get('dmg_result', 0),
                                             pa.get('eff_dmg', 0), pa.get('target_hp', 0)))
    for tgt_name, dmg_list in enemy_dmg_by_target.items():
        dice_exprs = [d[0] for d in dmg_list if d[0]]
        if not dice_exprs:
            # Even without parsed dice, show total effective damage
            total_tgt_dmg = sum(d[2] for d in dmg_list)
            if total_tgt_dmg > 0:
                lines.append(f"{tgt_name}受到的伤害: {total_tgt_dmg} 点")
            elif success_count == 0:
                lines.append(f"{tgt_name}受到的伤害: 0 点（全部未命中）")
            continue
        all_dice = '+'.join(dice_exprs)
        results = '+'.join(str(d[1]) for d in dmg_list if d[0])
        total_tgt_dmg = sum(d[2] for d in dmg_list)
        # Show final HP after damage
        final_hp = dmg_list[-1][3] if dmg_list[-1][3] > 0 else None
        hp_text = f" → HP:{final_hp}" if final_hp else ""
        if total_tgt_dmg > 0:
            lines.append(f"{tgt_name}受到的伤害: {all_dice} = {results} = {total_tgt_dmg} 点{hp_text}")
        else:
            lines.append(f"{tgt_name}受到的伤害: {all_dice} = 0 点（未命中/被闪避）{hp_text}")

    # Damage taken by summons (from counter-attacks) — use structured data when available
    summon_dmg_entries = []
    for i, e in enumerate(alive):
        pa = parsed_attacks[i]
        hp_before = e['hp']
        # Use structured summon_hp if available
        if pa.get('summon_hp', 0) > 0:
            hp_after = pa['summon_hp']
        else:
            # Fallback: scan details for HP changes
            hp_after = hp_before
            details = e.get('attack_details', [])
            for ld in details:
                if 'HP:' in ld and 'D100' not in ld:
                    m = re.search(r'HP:\s*(-?\d+)', ld)
                    if m:
                        hp_after = max(0, int(m.group(1)))
        dmg_taken = hp_before - hp_after
        if dmg_taken > 0:
            summon_dmg_entries.append((pa['idx'], dmg_taken, hp_after, e['hp_max']))
    if summon_dmg_entries:
        lines.append('召唤物受到的伤害:')
        for idx, dmg, hp, hpmax in summon_dmg_entries:
            lines.append(f"  {sname}{idx}# 受到 {dmg} 点伤害 HP: {hp}/{hpmax}")

    return '\n'.join(lines)


def _build_reaction_prompt(def_name, can_dodge=True, can_counter=True, can_block=False):
    """Build the reaction prompt string showing available reaction options."""
    opts = []
    if can_dodge: opts.append('.e 闪避 / .e d')
    if can_counter: opts.append('.e 反击 / .e c')
    if can_block: opts.append('.e 格挡 / .e b')
    return f"\n@{def_name} 请做出反应：\n{'  '.join(opts)}"


def _build_global_list(engine) -> list:
    """Return ALL living characters in initiative order, each with a global index.

    Deduplicates multi-action slots (by baseUserId) and skips suppressed entries.
    Visible (initiative-scheduled) entries keep their existing order and index
    mapping; hidden summon-group members (which share their group's single
    initiative slot) are appended deterministically after them with UID dedup.
    Each entry: {index, userId, name, serial, team, hp, hpMax, mp, mpMax, san,
                 isSummon, initRoll, dex, isActive}
    """
    import re
    il = engine._get_initiative()
    state = engine._get_state()
    active_idx = state.get('activeIndex', 0) if state else 0
    # Determine which base character is currently active
    active_base = None
    if 0 <= active_idx < len(il):
        active_base = il[active_idx].get('baseUserId', il[active_idx]['userId'])

    _group_key_fn = getattr(engine, '_summon_group_key', None)

    def _group_key(uid):
        if not uid:
            return None
        if callable(_group_key_fn):
            try:
                return _group_key_fn(uid)
            except Exception:
                return uid
        return uid

    result = []
    visible_bases = set()
    for i, e in enumerate(il):
        # Skip suppressed entries (inactive dynamic action slots)
        if e.get('_suppressed', False):
            continue
        uid = e['userId']
        base = e.get('baseUserId', uid)
        hp = engine._get_combat_hp(uid)
        if hp is None:
            continue
        if hp <= 0 and not engine._is_dying(uid):
            continue
        char = engine.get_char(uid)
        # Strip " (行动N)" suffix from display name
        display_name = e.get('name', uid)
        display_name = re.sub(r'\s*\(行动\d+\)\s*', '', display_name)
        visible_bases.add(engine._resolve_uid(uid))
        result.append({
            'index': len(result) + 1,
            'origIndex': i,
            'userId': uid,
            'name': display_name,
            'serial': getattr(char, 'serial', '') or e.get('serial', ''),
            'team': e.get('team', '?'),
            'hp': hp,
            'hpMax': char.get_attr('体力上限', hp) if char else hp,
            'mp': char.get_attr('魔力', 0) if char else 0,
            'mpMax': char.get_attr('魔力上限', 0) if char else 0,
            'san': char.get_attr('理智', 50) if char else 50,
            'isSummon': e.get('isSummon', False),
            'initRoll': e.get('initRoll', 0),
            'dex': e.get('dex', 50),
            'isActive': (base == active_base),
            'shield_hp': e.get('shield_block_hp', 0) or 0,
        })

    # ── Hidden summon-group members: no initiative slot, still physical units ──
    for unit in engine._battle_unit_entries():
        uid = unit.get('userId', '')
        if not uid:
            continue
        base = engine._resolve_uid(uid)
        if base in visible_bases:
            continue
        hp = engine._get_combat_hp(uid)
        if hp is None or hp <= 0:
            continue
        char = engine.get_char(uid)
        display_name = unit.get('displayName') or unit.get('name', uid)
        display_name = re.sub(r'\s*\(行动\d+\)\s*', '', str(display_name))
        group_key = _group_key(uid)
        grp = getattr(engine, '_summon_groups', {}).get(group_key) if group_key else None
        rep_entry = None
        if grp:
            rep_uid = grp.get('representative_uid')
            rep_entry = next((e for e in il if e.get('userId') == rep_uid), None)
        if rep_entry is None and group_key:
            rep_entry = next((e for e in il
                              if engine._resolve_uid(e.get('userId', '')) == group_key), None)
        orig_index = next((i for i, e in enumerate(il) if e is rep_entry), 0)
        visible_bases.add(base)
        result.append({
            'index': len(result) + 1,
            'origIndex': orig_index,
            'userId': uid,
            'name': display_name,
            'serial': getattr(char, 'serial', '') or '',
            'team': unit.get('team', (rep_entry or {}).get('team', '?')),
            'hp': hp,
            'hpMax': char.get_attr('体力上限', hp) if char else hp,
            'mp': char.get_attr('魔力', 0) if char else 0,
            'mpMax': char.get_attr('魔力上限', 0) if char else 0,
            'san': char.get_attr('理智', 50) if char else 50,
            'isSummon': True,
            'initRoll': (rep_entry or {}).get('initRoll', 0),
            'dex': unit.get('dex', (rep_entry or {}).get('dex', 50)),
            'isActive': False,  # hidden members never occupy the active slot themselves
            'shield_hp': unit.get('shield_block_hp', 0) or 0,
            # Hidden members are display/target-only; scheduling stays one entry per group.
            'isHidden': True,
            'baseUserId': uid,
            'ownerId': unit.get('ownerId', ''),
        })
    return result


def _fmt_char_name(engine, entry: dict) -> str:
    """Format a character as 【序号】名称.  Falls back to bare name if no serial."""
    import re
    uid = entry.get('userId', '')
    if uid:
        char = engine.get_char(uid)
        serial = getattr(char, 'serial', '') if char else ''
        if serial:
            display_name = re.sub(r'\s*\(行动\d+\)\s*', '', entry.get('name', uid))
            return f"【{serial}】{display_name}"
    display_name = re.sub(r'\s*\(行动\d+\)\s*', '', entry.get('name', '?'))
    return display_name


def _initiative_list_text(engine) -> str:
    """Formatted initiative order with global numbers (all characters).

    Uses engine.team_label_mode to decide team tag style:
      'neutral' → [Y队]/[X队]   (multi_pvp)
      'friendly' → [己方]/[敌方]  (PvE, legacy pvp)
    """
    entries = _build_global_list(engine)
    if not entries:
        return '\n（无存活角色）'
    lines = ['\n── 先攻顺序 ──']
    label_mode = getattr(engine, 'team_label_mode', 'friendly')
    _debug_log(f"_initiative_list_text: label_mode={label_mode!r} "
          f"teams={[(e['name'], e['team']) for e in entries]}")
    for e in entries:
        if label_mode == 'neutral':
            team_tag = '[Y队]' if e['team'] == 'Y' else '[X队]'
        else:
            team_tag = '[己方]' if e['team'] == 'Y' else '[敌方]'
        summon_tag = ' [召唤]' if e['isSummon'] else ''
        active_mark = ' ◀当前行动' if e['isActive'] else ''
        serial = e.get('serial', '')
        name_part = f"【{serial}】{e['name']}" if serial else e['name']
        lines.append(
            f"  [{e['index']}] {team_tag} {name_part}{summon_tag}  "
            f"HP:{e['hp']}/{e['hpMax']}  先攻:{e['initRoll']}{active_mark}"
        )
    return '\n'.join(lines)


def _ally_list_text(engine, player_uid: str) -> str:
    """Ally list (same team, excluding self) with HP/MP/shield."""
    entries = _build_global_list(engine)
    player_entry = engine._unit_il_entry(player_uid, engine._get_initiative())
    player_team = player_entry.get('team', 'Y') if player_entry else 'Y'
    allies = [e for e in entries if e['team'] == player_team and e['userId'] != player_uid]
    if not allies:
        return ''
    lines = ['\n── 友方目标 ──']
    for e in allies:
        tag = ' [召唤]' if e['isSummon'] else ''
        serial = e.get('serial', '')
        name_part = f"【{serial}】{e['name']}" if serial else e['name']
        mp_str = f"  MP:{e.get('mp', '?')}/{e.get('mpMax', '?')}" if e.get('mp') is not None else ''
        shield = e.get('shield_hp', 0)
        shield_str = f'  🛡{shield}' if shield > 0 else ''
        lines.append(f"  [{e['index']}] {name_part}{tag}  HP:{e['hp']}/{e['hpMax']}{mp_str}{shield_str}")
    return '\n'.join(lines)


def _enemy_list_text(engine, player_uid: str) -> str:
    """Enemy-only list using the same global initiative numbers.
    Filters out untargetable characters (不可指定) and shows MP/shield."""
    entries = _build_global_list(engine)
    player_entry = engine._unit_il_entry(player_uid, engine._get_initiative())
    player_team = player_entry.get('team', 'Y') if player_entry else 'Y'
    # Filter: different team AND not untargetable
    enemies = [e for e in entries if e['team'] != player_team
               and not engine._is_untargetable(e['userId'])]
    untargetable = [e for e in entries if e['team'] != player_team
                    and engine._is_untargetable(e['userId'])]
    # Use neutral labels ('敌方' vs '对方') for multi_pvp; friendly for PvE
    label_mode = getattr(engine, 'team_label_mode', 'friendly')
    enemy_label = '对方' if label_mode == 'neutral' else '敌方'
    lines = []
    if not enemies and not untargetable:
        return f'\n── {enemy_label}已全部阵亡 ──'
    if enemies:
        lines.append(f'\n── {enemy_label}目标 ──')
        for e in enemies:
            tag = ' [召唤]' if e['isSummon'] else ''
            serial = e.get('serial', '')
            name_part = f"【{serial}】{e['name']}" if serial else e['name']
            mp_str = f"  MP:{e.get('mp', '?')}/{e.get('mpMax', '?')}" if e.get('mp') is not None else ''
            shield = e.get('shield_hp', 0)
            shield_str = f'  🛡{shield}' if shield > 0 else ''
            lines.append(f"  [{e['index']}] {name_part}{tag}  HP:{e['hp']}/{e['hpMax']}{mp_str}{shield_str}")
    if untargetable:
        lines.append('\n── 不可选中 ──')
        for e in untargetable:
            serial = e.get('serial', '')
            name_part = f"【{serial}】{e['name']}" if serial else e['name']
            lines.append(f"  [{e['index']}] {name_part} （召唤物存活中，无法指定为目标）")
    return '\n'.join(lines)


def _build_turn_announcement(engine, uid: str) -> str:
    """Generate '现在是xxx的回合了' announcement with HP/MP, actions, and enemies.

    For human-controlled characters: includes full action list + enemy targets.
    For AI characters: brief HP/MP summary only.
    """
    entry = next((e for e in engine._get_initiative() if e['userId'] == uid), None)
    if not entry:
        return ''
    char = engine.get_char(uid)
    my_acts = engine._get_my_actions(uid)

    hp = engine._get_combat_hp(uid) or 0
    hp_max = char.get_attr('体力上限', hp)
    mp = char.get_attr('魔力', 0) or 0
    mp_max = char.get_attr('魔力上限', mp)

    lines = []
    lines.append(f"现在是{_fmt_char_name(engine, entry)}的回合了。")
    lines.append(f"HP: {hp}/{hp_max}  MP: {mp}/{mp_max}")

    # ── 活跃控制状态显示 ──
    statuses = engine._get_active_statuses(uid)
    if statuses:
        status_strs = []
        for st in statuses:
            st_name = st.get('auxType', '?')
            st_rounds = st.get('remainingRounds', 0)
            st_detail = f"{st_name}({st_rounds}回合)"
            if st_name == '击晕':
                prot = st.get('auxVal', '1')
                st_detail += f" [保护:{'不可攻击' if str(prot)=='0' else '可攻击'}]"
            status_strs.append(st_detail)
        lines.append(f"状态: {' | '.join(status_strs)}")
        # Status-driven action warnings
        if not engine._can_basic_attack(uid):
            lines.append("⚠ 无法普通攻击（缴械/击晕中）")
        if not engine._can_cast_active_skill(uid):
            lines.append("⚠ 无法释放技能（沉默/击晕中）")
        if not engine._can_move(uid):
            lines.append("⚠ 无法移动（禁锢/击晕中）")

    is_human = _is_human_controlled(engine, uid)
    if is_human:
        # ── Full action list for human players ──
        base = uid.split('__act')[0] if '__act' in str(uid) else uid
        controllers = getattr(engine, '_player_controllers', {}).get(base, [])
        if controllers:
            lines.append(f"控制者: {'/'.join(controllers)}")

        lines.append('')
        lines.append('── 可用行动 ──')

        # Main actions
        main_remaining = my_acts.get('主动', 0)
        lines.append(f"主动作（剩余 {main_remaining}）:")
        bn, bv = char.get_best_melee()
        if bv > 0:
            lines.append(f"  .s0 基本攻击 [{bn}={bv}]")
        spells = char.spells or engine.load_spells(uid)
        for s in spells:
            timing = s.get('时机', '2')
            # Only show spells that are exclusively main-action (timing='2' without '3')
            if has_timing(timing, '2') and not has_timing(timing, '3'):
                mp_cost = sum(int(e.get('消耗mp', 0) or 0) for e in s.get('effects', []))
                mp_str = f"  MP:{mp_cost}" if mp_cost > 0 else ""
                lines.append(f"  .s{s['index']} {s['name']}{mp_str}")

        # Additional actions
        extra_remaining = my_acts.get('附加', 0)
        lines.append(f"附加动作（剩余 {extra_remaining}）:")
        lines.append(f"  .m <坐标> — 移动")
        for s in spells:
            timing = s.get('时机', '2')
            # Show all spells with additional-action timing (including dual-timing spells)
            if has_timing(timing, '3'):
                lines.append(f"  .s{s['index']} {s['name']}")
        if engine._has_healing_item(uid) if hasattr(engine, '_has_healing_item') else False:
            lines.append(f"  .a eat [目标]")

        # Other
        lines.append(f"其他:")
        lines.append(f"  .i end — 结束回合")

    # Ally list (before enemy list)
    ally_text = _ally_list_text(engine, uid)
    if ally_text:
        lines.append(ally_text)

    # Enemy list (always show for both human and AI)
    enemy_text = _enemy_list_text(engine, uid)
    if enemy_text:
        lines.append(enemy_text)

    # For AI characters: insert page break after enemy list, before action result.
    # This separates the "before action" info (HP/MP + enemy list) from the action execution.
    if not is_human:
        lines.append('【分页符】')

    return '\n'.join(lines)


def _resolve_global_index(engine, idx: int) -> str | None:
    """Resolve a global initiative index to a userId. Returns None if invalid."""
    entries = _build_global_list(engine)
    for e in entries:
        if e['index'] == idx:
            return e['userId']
    return None


def _resolve_enemy_index(engine, player_uid: str, idx: int) -> str | None:
    """Resolve a global index to an enemy userId (validates team mismatch)."""
    uid = _resolve_global_index(engine, idx)
    if not uid:
        return None
    il = engine._get_initiative()
    player_entry = engine._unit_il_entry(player_uid, il)
    player_team = player_entry.get('team', 'Y') if player_entry else 'Y'
    # Hidden summon-group members have no initiative slot — resolve metadata via
    # the canonical unit-entry helper instead of scanning initiative only.
    target_entry = engine._unit_il_entry(uid, il)
    if target_entry and target_entry.get('team') != player_team \
            and not engine._is_untargetable(uid):
        return uid
    return None  # same team or untargetable → not a valid enemy target


def _parse_target_index(args: str) -> int | None:
    """Extract a numeric target index from command args (e.g. '1', ' 2 ')."""
    if not args:
        return None
    for part in args.strip().split():
        try:
            return int(part)
        except ValueError:
            pass
    return None


def _resolve_graveyard_target(engine, player_uid: str, args: str):
    """Resolve a revive target from the graveyard by serial or name.

    Returns the graveyard UID, or None when the token does not name a dead
    unit. Mirrors are distinguished by the actual physical UID, not by the
    living-enemy serial resolver.
    """
    if not args:
        return None
    token = args.strip().split()[0].upper()
    if not token:
        return None
    grave = getattr(engine, '_graveyard', {}) or {}
    for g in grave.values():
        if g.get('revived'):
            continue
        serial = (g.get('serial') or '').upper()
        name = (g.get('name') or '').upper()
        if token in (serial, name):
            return g.get('uid')
    return None


def _revive_target_arg(engine, player_uid, spell):
    """Whether this spell has a revive effect (so args may name the dead)."""
    if not spell:
        return False
    return any(e.get('type') == 19 for e in spell.get('effects', []))


def _resolve_target_by_serial(engine, player_uid: str, args: str) -> str | None:
    """Resolve a target from args by serial number (e.g. 'Y4', 'Y5').

    Searches the initiative list for a character whose serial (or name) matches
    the first token in args. Only returns enemies (different team from player_uid).
    Returns userId if found, None otherwise.
    """
    if not args:
        return None
    token = args.strip().split()[0].upper()
    il = engine._get_initiative()
    player_entry = engine._unit_il_entry(player_uid, il)
    player_team = player_entry.get('team', 'Y') if player_entry else 'Y'
    # Include hidden summon-group members (they have no initiative slot but are
    # valid physical targets).
    for e in engine._battle_unit_entries():
        if e.get('team', player_team) == player_team:
            continue  # skip same-team
        uid = e.get('userId', '')
        if (engine._get_combat_hp(uid) or 0) <= 0:
            continue  # skip dead
        if engine._is_untargetable(uid):
            continue  # skip untargetable
        # Match by serial (stored in initiative entry)
        if (e.get('serial') or '').upper() == token:
            return uid
        # Match by name (case-insensitive)
        if (e.get('name') or '').upper() == token:
            return uid
    return None

