from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    __conditional_annotations__: Any = None

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    active: Any = None
    clean: Any = None
    clone_engine: Any = None
    controller: Any = None
    copy: Any = None
    engine_for: Any = None
    lan_ips: Any = None
    ns: Any = None
    pending_for: Any = None
    reactions: Any = None
    request: Any = None
    session_id: Any = None
    tournaments: Any = None

"""Existing UI functions lifted from registration without changing their bodies."""

def catalog():
    return [dict(serial=c['serial'], name=c['name'], attrs=c.get('attrs', {}), str_attrs=c.get('str_attrs', {}),
                 spells=c.get('spells', []),
                 passive_rules=c.get('passive_rules', {}), blood_rules=c.get('blood_rules', {}),
                 inventory=c.get('inventory', []), initial_phase=c.get('initial_phase', 0),
                 initial_weapon=c.get('initial_weapon', ''), 初始血液=c.get('初始血液', 0),
                 portrait=f"/ui/portraits/{c['serial']}.webp",
                 avatar=f"/ui/portraits/{c['serial']}-avatar.webp")
            for c in ns['characters_data_pvp'].ALL_CHARACTERS]


def basic_attack_available(eng, uid):
    return eng._get_my_actions(uid).get('主动', 0) > 0 and eng._can_basic_attack(uid)


def cake_unavailable_reason(eng, uid):
    if not eng._has_ready_cake(uid):
        return '无可用的蛋糕'
    actions = eng._get_my_actions(uid)
    if actions.get('主动', 0) <= 0:
        return '主动作已用尽，请结束回合'
    if not getattr(eng, '_classic_play', False) and actions.get('附加', 0) <= 0:
        return '附加动作次数已用尽！'
    return ''


def cake_options(eng, uid):
    counts = {}
    inventory = eng.get_inventory(uid)
    for name, index in eng._usable_personal_items(uid, target_id=uid):
        key = (name, 'personal')
        counts[key] = counts.get(key, 0) + inventory[index]['count']
    for _, effect in eng._ready_shared_cakes(uid):
        key = (effect['template'], 'shared')
        counts[key] = counts.get(key, 0) + 1
    return [dict(item=name, source=source, count=count) for (name, source), count in counts.items()]


def spell_info(eng, uid, s):
    timing = str(s.get('时机', s.get('timing', '2')))
    acts = eng._get_my_actions(uid)
    extra = '3' in timing and acts.get('附加', 0) > 0
    command = f".a s{s['index']}" if extra else f".s{s['index']}"
    reason = ''
    if '2' not in timing and '3' not in timing:
        reason = '被动技能'
    elif eng._get_cooldown(uid, s['index']):
        reason = f"冷却 {eng._get_cooldown(uid, s['index'])} 回合"
    elif not eng._can_cast_active_skill(uid):
        reason = '当前状态无法施法'
    elif acts.get('主动', 0) <= 0 or (not extra and '2' not in timing):
        reason = '行动次数不足'
    elif s.get('_once_per_battle') and s['name'] in getattr(eng.get_char(uid), '_once_consumed', set()):
        reason = '本场已使用'
    else:
        reason = eng._revive_preflight(uid, s)
    cost = s.get('消耗mp', 1) or 1
    if not reason and isinstance(cost, (int, float)) and eng.get_char(uid).get_attr('魔力', 0) < cost:
        reason = '魔力不足'
    cands = []
    for eff in s.get('effects', []):
        if eff.get('type') == 19:
            cands.extend(g['uid'] for g in eng._revive_candidates(uid, eff))
    info = dict(index=s['index'], skill_id=s.get('skill_id', ''), name=s['name'], command=command, timing=timing,
                mp_cost=cost, san_cost=s.get('消耗san', 0), formula=s.get('_mp_formula', ''),
                effects=s.get('effects', []), available=not reason, reason=reason,
                cooldown=eng._get_cooldown(uid, s['index']), revive_candidates=cands,
                once=bool(s.get('_once_per_battle')))
    if getattr(eng, '_classic_play', False) and eng._is_y17(uid):
        from config.classic_play import BLOOD_INPUTS
        info['inputs'] = BLOOD_INPUTS.get(eng._y17_spell_kind(uid, s), {})
    return info


def spell_target_uids(eng, uid, spell, info, target):
    if info['revive_candidates']:
        return set(info['revive_candidates'])
    return {eng._resolve_uid(t)
            for effect in spell.get('effects', []) if effect.get('type') != 19
            for t in eng._resolve_effect_targets(uid, target, effect)}


def cell_skill_options(room, eng, slot_uid, coord):
    uid = eng._resolve_uid(slot_uid)
    if not eng._can_take_active_action(uid):
        return []
    units = [eng._resolve_uid(entry['userId']) for entry in eng._battle_unit_entries()
             if entry.get('coord') == coord]
    graves = [g['uid'] for g in getattr(eng, '_graveyard', {}).values()
              if not g.get('revived') and (g.get('entry') or g.get('member') or {}).get('coord') == coord]
    if not units and not graves:
        return []

    eng = clone_engine(eng)
    options = []
    if units and basic_attack_available(eng, slot_uid):
        enemies = eng._enemy_targets(uid)
        profile = eng._basic_attack_profile(uid)
        for target in units:
            if target in enemies:
                reason = clone_engine(eng)._prepare_basic_attack(uid, target, profile[1])[0] if profile else ''
                if not reason:
                    options.append(dict(index=0, target=target))

    # Check each cast from the same starting state, as a single confirmed
    # action would. Only return eligibility, and never advance battle dice.
    rng = eng._rng.getstate()
    try:
        for spell in eng.load_spells(uid):
            info = spell_info(eng, slot_uid, spell)
            if not info['available']:
                continue
            for target in graves if info['revive_candidates'] else units:
                eng._rng.setstate(room.get('rng', rng))
                if target not in spell_target_uids(eng, slot_uid, spell, info, target):
                    continue
                clone = clone_engine(eng)
                if info['revive_candidates']:
                    clone._revive_selected_uid = target
                try:
                    valid = ns['action_committed'](clone._execute_spell(uid, target, copy.deepcopy(spell)))
                except ns['ReactionNeeded']:
                    valid = True
                if valid:
                    options.append(dict(index=spell['index'], target=target))
    finally:
        eng._rng.setstate(rng)
    return options


def snapshot(room):
    eng = engine_for(room)
    st = eng._get_state() or {}
    il = eng._get_initiative()
    current = active(eng)
    units, seen = [], set()
    # The targeting view excludes defeated units. Presentation must retain
    # zero-HP initiative entries until lifecycle cleanup moves them to grave.
    entries = eng._battle_unit_entries() + il
    for entry in entries:
        uid = eng._resolve_uid(entry['userId'])
        if uid in seen:
            continue
        seen.add(uid)
        ch = eng.get_char(uid)
        hp = eng._get_combat_hp(uid)
        group = eng._get_summon_group(uid) or {}
        rep = group.get('representative_uid', uid)
        units.append(dict(
            uid=uid, serial=getattr(ch, 'serial', ''), name=ch.name,
            team=entry.get('team', 'Y'), coord=entry.get('coord', ''),
            hp=hp if hp is not None else ch.get_attr('体力', 0), hp_max=ch.get_attr('体力上限', 1),
            life_state='dying' if eng._is_dying(uid) else 'defeated' if hp is not None and hp <= 0 else 'active',
            transformed=ch.hs_transformed, mode=getattr(ch, '_y14_mode', None),
            weapon=ch.get_str('_weapon_name'), size=eng._unit_size(uid),
            protected=eng._is_untargetable(uid),
            mp=ch.get_attr('魔力', 0), mp_max=ch.get_attr('魔力上限', 1), san=ch.get_attr('理智', 0),
            summon=bool(entry.get('isSummon')), owner=entry.get('ownerId'), representative=rep,
            group_count=len(eng._get_alive_summon_group_members(uid)) if group else 1,
            spirit=group.get('battle_spirit', group.get('battleSpirit')),
            statuses=eng._get_active_statuses(uid), buffs=eng._get_active_buffs(uid),
            inventory=getattr(ch, 'inventory', []), controller=controller(room, eng, uid),
            auto_reaction=reactions.state(room, eng, uid),
            reaction_choices=['dodge', 'counter'] + (['block'] if ch.get_attr('可格挡', 0) else []),
            move_remaining=max(0, eng._get_move_power(uid) - entry.get('_move_used', 0)),
            actions=eng._get_my_actions(uid), phase=getattr(ch, 'phase', 1),
        ))
    turn = None
    if current:
        uid = current['userId']
        ch = eng.get_char(uid)
        skills = [dict(index=0, name='基本攻击', command='.s0', timing='2', mp_cost=0,
                       effects=[], available=basic_attack_available(eng, uid),
                       reason='', cooldown=0, revive_candidates=[], once=False)]
        skills += [spell_info(eng, uid, s) for s in (ch.spells or eng.load_spells(uid) or [])]
        if getattr(eng, '_classic_play', False):
            from config.classic_play import classic_turn_skills
            skills = classic_turn_skills(eng, uid, skills)
        cakes = cake_options(eng, uid)
        next_cake = {key: cakes[0][key] for key in ('item', 'source')} if cakes else None
        turn = dict(uid=eng._resolve_uid(uid), slot_uid=uid, skills=skills,
                    controller=controller(room, eng, uid), actions=eng._get_my_actions(uid),
                    cake_unavailable_reason=cake_unavailable_reason(eng, uid),
                    shared_cake_count=sum(cake['count'] for cake in cakes if cake['source'] == 'shared'),
                    next_cake=next_cake, cake_options=cakes)
    p = pending_for(room)
    reaction = None
    if p:
        defender = p.get('def_uid', p.get('target_uid', ''))
        reaction = dict(defender=eng._resolve_uid(defender), attacker=p.get('atk_name', ''),
                        attacker_uid=eng._resolve_uid(p.get('atk_uid') or p.get('caster_id') or ''),
                        defender_name=p.get('def_name', ''), skill=p.get('skill_name', ''),
                        damage=p.get('dmg_dice', ''), roll=None if p.get('restim_mode') == 1 else p.get('atk_result', p.get('atk_roll')),
                        controller=controller(room, eng, defender),
                        choices=[k for k in ('dodge', 'counter', 'block') if p.get('can_' + k, k != 'block')])
    grave = list(getattr(eng, '_graveyard', {}).values())
    effects = copy.deepcopy(eng._get_effects())
    for effect in effects:
        if effect.get('type') == 'zone':
            effect['center'] = eng._zone_caster_coord(effect, il)
            effect['affected'] = [u['uid'] for u in units if eng._zone_covers_uid(effect, u['uid'], il)]
    snap = dict(state=st, map=eng._get_map(), initiative=il, units=units, turn=turn,
                effects=effects, graveyard=grave, reaction=reaction,
                sunset=[dict(uid=uid, center=cast['center'], round=cast['start'])
                        for uid, cast in eng.get_json('sunset_casts', {}).items()],
                chants=[dict(uid=e['sourceUserId'], target=e.get('stored_target'),
                             name=e.get('spellName'), remaining=e.get('remainingRounds'))
                        for e in effects if e.get('type') == 'chanting'],
                result=getattr(eng, '_battle_result', None), revision=room['revision'])
    if getattr(eng, '_is_melee_battle', False):
        from combat.melee_rules import melee_team_meta
        melee_meta = room.get('classic_melee') or {}
        team_specs_by_id = {t['id']: t for t in (melee_meta.get('params') or {}).get('teams', [])}
        elim_by_team = {rec['team']: rec for rec in (getattr(eng, '_eliminated_teams', None) or [])}
        placements_by_team = {
            p['team']: p['rank']
            for p in ((getattr(eng, '_battle_result', None) or {}).get('placements') or [])
        }
        roster = getattr(eng, '_team_roster', None) or []
        team_summaries = []
        for idx, tid in enumerate(eng._all_team_ids()):
            base_meta = (getattr(eng, '_team_meta', None) or {}).get(tid) or melee_team_meta(tid, idx)
            spec = team_specs_by_id.get(tid) or {}
            members = [uid for uid, t in roster if t == tid]
            total_cnt = len(members)
            alive_cnt = 0
            hp_sum = 0
            max_hp_sum = 0
            for uid in members:
                ch = eng.get_char(uid)
                hp = max(0, eng._get_combat_hp(uid) or 0)
                mhp = max(1, ch.get_attr('体力上限', hp) if ch else max(1, hp))
                hp_sum += hp
                max_hp_sum += mhp
                if hp > 0 or eng._is_dying(uid):
                    alive_cnt += 1
            team_summaries.append(dict(
                id=tid,
                name=base_meta.get('name', f'{tid}队'),
                short=base_meta.get('short', f'{tid}队'),
                color=base_meta.get('color', '#5ce1d0'),
                bar_color=base_meta.get('bar_color', base_meta.get('color', '#48d68d')),
                zone_fill=base_meta.get('zone_fill', 'rgba(92, 225, 208, 0.16)'),
                zone_stroke=base_meta.get('zone_stroke', base_meta.get('color', '#5ce1d0')),
                owner_name=spec.get('owner_name', 'AI'),
                is_ai=bool(spec.get('is_ai', True)),
                alive=alive_cnt,
                total=total_cnt,
                hp=hp_sum,
                max_hp=max(1, max_hp_sum),
                eliminated=tid in elim_by_team or alive_cnt == 0,
                eliminated_round=(elim_by_team.get(tid) or {}).get('round'),
                placement=placements_by_team.get(tid),
            ))
        snap['teams'] = team_summaries
        if melee_meta.get('turn_deadline'):
            snap['turn_deadline'] = melee_meta['turn_deadline']
    return clean(snap)


def public(room, history=False):
    port = request.host.rsplit(':', 1)[1] if ':' in request.host else '80'
    invite_urls = [f'http://{ip}:{port}/ui/?room={room["code"]}' for ip in lan_ips]
    classic = room.get('classic')
    if classic:
        classic = {key: value for key, value in classic.items() if key != 'settlement_replay'}
    out = dict(code=room['code'], name=room['name'], local=room['local'], host=room['host'],
               me=session_id(), members=list(room['members'].values()), revision=room['revision'],
               running=room['running'], speed=room['speed'], controls=room['controls'],
               snapshot=snapshot(room), history=room['history'] if history else [], invite_urls=invite_urls,
               tournament=tournaments.room_context(room), story=room.get('story'),
               classic=classic,
               latest_event=room['history'][-1] if room['history'] and not history else None)
    if room.get('classic_melee'):
        out['classic_melee'] = room['classic_melee']
    return out

