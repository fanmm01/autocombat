XUEREN = {'attrs': {'伤害贯穿': 1,
           '体力': 10,
           '体力上限': 10,
           '体型': 55,
           '体格': 0,
           '体质': 50,
           '冰冻即时回复层数': 3,
           '冰冻命中层数': 2,
           '冰冻跨循环叠加': 1,
           '冰冻雪球命中层数': 1,
           '力量': 45,
           '可反击': 1,
           '外貌': 50,
           '幸运': 50,
           '意志': 60,
           '敏捷': 65,
           '教育': 55,
           '斗殴': 50,
           '智力': 60,
           '状态': 60,
           '理智': 70,
           '等级': 6,
           '行动力': 8,
           '闪避': 65,
           '额外行动数': 0,
           '魔力': 13,
           '魔力上限': 13,
           '魔法少女序号': 6},
 'inventory': [{'count': 1, 'item': '蛋糕HP'}],
 'name': '雪人v2',
 'passive_rules': {'frost': {'burst': '1d10+1d6+2',
                             'decay': 1,
                             'dodge_penalty': 20,
                             'dot': '1d4+2',
                             'instant_heal': '2d10',
                             'move_penalty': 5,
                             'regen_hp': '1d6+2',
                             'regen_mp': '1d10',
                             'skill_penalty': 10,
                             'vulnerability_pct': 18}},
 'serial': 'Y6',
 'spells': [{'category': 8,
             'effects': [{'type': 8, '作用半径': 5, '冰冻每轮层数': 2, '客体': 45, '持续回合': 6, '领域中心跟随': 0, '领域同时上限': 1}],
             'name': '制造雪带',
             'timing': '2',
             '消耗mp': 4,
             'skill_id': 'Y6-S001',
             'skill_index': 1},
            {'category': 8,
             'default_persist': 1,
             'effects': [{'type': 8,
                          '作用半径': 5,
                          '客体': 13,
                          '持续回合': 999,
                          '来源存活绑定': 1,
                          '辅助效果': '受到伤害百分比',
                          '辅助效果值': '-10',
                          '领域中心跟随': 1}],
             'name': '雪幕',
             'timing': '1',
             '消耗mp': 2,
             'skill_id': 'Y6-S002',
             'skill_index': 2},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '1d8+2', '可反击性': 0, '可闪避性': 1, '客体': 4, '射程': 99, '成功率': 80},
                         {'type': 1, '伤害骰': '1d8+2', '可反击性': 0, '可闪避性': 1, '客体': 4, '射程': 99, '成功率': 80}],
             'name': '发送雪球',
             'timing': '2',
             '消耗mp': 2,
             'skill_id': 'Y6-S003',
             'skill_index': 3},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 13, '持续回合': 5, '辅助效果': '伤害骰加值', '辅助效果值': '+1d6', '默认延续性': 0},
                         {'type': 2, '客体': 13, '护盾值': '1d8+4', '持续回合': 5}],
             'name': '雪之法杖',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y6-S004',
             'skill_index': 4},
            {'category': 5,
             'cooldown_rounds': 4,
             'effects': [{'type': 5, '召唤个数': 1, '召唤物模板': '小雪人', '客体': 1, '持续回合': 999}],
             'name': '堆雪人',
             'timing': '2',
             '消耗mp': 5,
             'skill_id': 'Y6-S005',
             'skill_index': 5}],
 'str_attrs': {'伤害值': '1d6+1d4'},
 'next_skill_index': 6}


from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from combat.battle_engine import _get_summon_template, chebyshev_dist, roll_dice

"""Existing y6 rule implementations; state remains engine-owned."""

def _frost_owner(self, uid):
    uid = self._resolve_uid(uid)
    entry = self._unit_il_entry(uid, self._get_initiative()) or {}
    if entry.get('isSummon'):
        template = self._get_summon_template(entry.get('name', '')) or {}
        if not template.get('frost_summon'):
            return None
        uid = self._resolve_uid(entry.get('ownerId', ''))
    return uid if uid and self.get_char(uid).get_attr('冰冻命中层数', 0) else None


def _frost_components(self, effect):
    """Return vulnerability count, DOT/skill count and slow count.

    Cleanup flags survive downward crossings until stacks reach zero.
    Cycle identities are absolute eight-stack intervals, not hit counts.
    """
    n = effect.get('stacks', 0)
    if n <= 0:
        return 0, 0, 0
    stacking = self.get_char(effect['sourceUserId']).get_attr('冰冻跨循环叠加', 0)
    cleared = set(effect.get('cleared', []))
    vuln = dots = slows = 0
    for cycle in range((n - 1) // 8 + 1):
        phase = min(8, n - cycle * 8)
        if cycle not in cleared:
            vuln += int(phase >= 1) + int(phase >= 5)
        dots += int(phase >= 2) + int(phase >= 7 and cycle not in cleared)
        slows += int(phase >= 3)
    if not stacking:
        # Only the current cycle's extra seventh-layer penalty stacks
        # with the single retained second-layer baseline.
        cycle = (n - 1) // 8
        phase = (n - 1) % 8 + 1
        dots = int(n >= 2) + int(phase >= 7 and cycle not in cleared)
        slows = int(n >= 3)
    return vuln, dots, slows


def _frost_views(self, uid):
    uid = self._resolve_uid(uid)
    views = []
    for effect in self._get_effects():
        if effect.get('type') != 'frost' or effect.get('targetUserId') != uid:
            continue
        _, dots, slows = self._frost_components(effect)
        rules = self._passive_rules(effect['sourceUserId'], 'frost')
        common = dict(type='debuff', targetUserId=uid, sourceUserId=effect['sourceUserId'],
                      spellName=f'冰冻值 {effect["stacks"]}层', remainingRounds=0, frostStacks=effect['stacks'])
        views.append(dict(common))
        if dots:
            views.append(dict(common, auxCode=15, auxVal=str(-rules['skill_penalty'] * dots)))
        if slows:
            views.append(dict(common, auxCode=3, auxVal=str(-rules['dodge_penalty'] * slows), skillMod=f"MOV{-rules['move_penalty'] * slows:+d}"))
    return views


def _frost_frozen(self, uid):
    uid = self._resolve_uid(uid)
    rnd = int((self._get_state() or {}).get('round', 1))
    return any(e.get('type') == 'frostBurst' and e.get('targetUserId') == uid
               and e.get('dueRound') == rnd for e in self._get_effects())


def _frost_heal(self, owner, dice):
    if self._hp_safe(owner, 0) <= 0:
        return 0
    old = self._hp_safe(owner, 0)
    amount = int(roll_dice(dice, rng=self._rng) * self._get_buff_heal_pct(owner, 'hp'))
    maximum = self.get_char(owner).get_attr('体力上限', old)
    self._set_combat_hp(owner, min(maximum, old + amount))
    self._charge_heal_overflow(owner, max(0, old + amount - maximum))
    return max(0, self._hp_safe(owner, 0) - old)


def _add_frost(self, source, target, amount=1):
    owner = self._frost_owner(source)
    target = self._resolve_uid(target)
    if not owner or self._hp_safe(target, 0) <= 0 or self._battle_team_of(owner) == self._battle_team_of(target):
        return ''
    old_max = self._calc_main_actions(target, include_zone=False)
    effects = self._get_effects()
    effect = next((e for e in effects if e.get('type') == 'frost'
                   and e.get('sourceUserId') == owner and e.get('targetUserId') == target), None)
    if effect is None:
        effect = dict(type='frost', sourceUserId=owner, sourceTeam=self._battle_team_of(owner),
                      targetUserId=target, stacks=0, triggered=[], cleared=[],
                      remainingRounds=999999, spellName='冰冻值')
        effects.append(effect)
    rnd = int((self._get_state() or {}).get('round', 1))
    messages = []
    heal_phase = int(self.get_char(owner).get_attr('冰冻即时回复层数', 6))
    if not 1 <= heal_phase <= 8:
        heal_phase = 6
    for _ in range(max(0, int(amount))):
        effect['stacks'] += 1
        n = effect['stacks']; cycle, phase = divmod(n - 1, 8); phase += 1
        token = f'{cycle}:{phase}'
        if phase not in (4, 6, 8, heal_phase) or token in effect['triggered']:
            continue
        effect['triggered'].append(token)
        if phase in (4, 8):
            effects.append(dict(type='frostBurst', sourceUserId=owner, targetUserId=target,
                                dueRound=rnd + 1, remainingRounds=999999, spellName='冰冻爆发'))
            messages.append(f"冰冻爆发：下一轮MOV=0，并受到{self._passive_rules(owner, 'frost')['burst']}不可闪避伤害")
        if phase == 8:
            effect['cleared'].append(cycle)
            messages.append('冰冻第8层：退还本循环第1、5、7层减益')
        if phase == heal_phase:
            # Publish state before HP callbacks can add/remove effects.
            self._set_effects(effects)
            healed = self._frost_heal(owner, self._passive_rules(owner, 'frost')['instant_heal'])
            effects = self._get_effects()
            messages.append(f'冰冻第{heal_phase}层：雪人回复{healed} HP')
        if phase == 6:
            regen = next((e for e in effects if e.get('type') == 'frostRegen'
                          and e.get('sourceUserId') == owner), None)
            stacking = self.get_char(owner).get_attr('冰冻跨循环叠加', 0)
            if regen is None:
                regen = dict(type='frostRegen', sourceUserId=owner, targetUserId=owner,
                             activations=[], remainingRounds=999999, spellName='冰冻回复')
                effects.append(regen)
            if stacking or not regen['activations']:
                regen['activations'].append(rnd + 1)
            messages.append('冰冻第6层：下一轮起持续回复')
    self._set_effects(effects)
    new_max = self._calc_main_actions(target, include_zone=False)
    if new_max != old_max:
        self._sync_actions_from_mov(target, old_max=old_max, new_max=new_max)
    messages.insert(0, f'{self.get_char(target).name} 冰冻值→{effect["stacks"]}层')
    return '\n'.join(messages) + '\n'


def _frost_on_hit(self, source, target, spell_name=None):
    member = getattr(self, '_summon_members', {}).get(self._resolve_uid(source), {})
    if member.get('name') == '锋叶魔物':
        entry = self._get_summon_entry(source)
        rules = self._passive_rules(entry['ownerId'], 'burn_autumn')
        if rules:
            self._leaf_hit(source, target, rules['blade_mark_gain'], rules)
    if spell_name is not None and spell_name != '发送雪球':
        return ''
    owner = self._frost_owner(source)
    if not owner:
        return ''
    layers = self.get_char(owner).get_attr('冰冻命中层数', 1)
    if spell_name == '发送雪球':
        # Per-caster override: the owner's two projectiles each add one;
        # summons retain their existing hit stacks unless configured too.
        layers = self.get_char(self._resolve_uid(source)).get_attr('冰冻雪球命中层数', layers)
    return self._add_frost(source, target, layers)


def _frost_round_start(self):
    rnd = int((self._get_state() or {}).get('round', 1))
    marker = f'frost_round_{self.group_id}'
    if self.get_json(marker) == rnd:
        return ''
    self.set_json(marker, rnd)
    effects = self._get_effects()
    if not any(e.get('type') in ('frost', 'frostBurst', 'frostRegen') or e.get('frostStacks') for e in effects):
        return ''
    messages = []
    kept = []
    for effect in effects:
        if effect.get('type') == 'frost':
            effect['stacks'] = max(0, effect['stacks'] - self._passive_rules(effect['sourceUserId'], 'frost')['decay'])
            messages.append(f'{self.get_char(effect["targetUserId"]).name} 冰冻值衰减→{effect["stacks"]}层')
            if effect['stacks'] == 0 or self._hp_safe(effect['targetUserId'], 0) <= 0:
                continue
        if effect.get('type') == 'frostBurst' and effect['dueRound'] < rnd:
            continue
        kept.append(effect)
    self._set_effects(kept)
    # Settle before ordinary zone duration decrement: a six-round field
    # supplies exactly six pulses, with no pulse on its creation action.
    for zone in list(kept):
        if zone.get('type') != 'zone' or not zone.get('frostStacks') or zone.get('remainingRounds', 0) <= 0:
            continue
        if zone.get('creationRound', 0) >= rnd:
            continue
        for entry in self._battle_unit_entries():
            uid = entry['userId']
            if self._zone_covers_uid(zone, uid):
                text = self._add_frost(zone['sourceUserId'], uid, zone['frostStacks'])
                if text:
                    messages.extend(text.rstrip().splitlines())
    for effect in list(self._get_effects()):
        kind = effect.get('type')
        uid = effect.get('targetUserId')
        if kind == 'frost':
            _, dots, _ = self._frost_components(effect)
            for _ in range(dots):
                messages.extend(self._frost_tick_damage(effect, self._passive_rules(effect['sourceUserId'], 'frost')['dot']))
        elif kind == 'frostBurst' and effect['dueRound'] == rnd and not effect.get('dealt'):
            effect['dealt'] = True
            messages.extend(self._frost_tick_damage(effect, self._passive_rules(effect['sourceUserId'], 'frost')['burst']))
    for effect in list(self._get_effects()):
        if effect.get('type') != 'frostRegen':
            continue
        owner = effect['sourceUserId']
        if self._hp_safe(owner, 0) <= 0:
            continue
        for start in effect['activations']:
            if start <= rnd:
                hp = self._frost_heal(owner, self._passive_rules(owner, 'frost')['regen_hp'])
                mp = self._restore_resource(owner, int(roll_dice(self._passive_rules(owner, 'frost')['regen_mp'], rng=self._rng) * self._get_buff_heal_pct(owner, 'mp')))
                messages.append(f'冰冻回复：{self.get_char(owner).name} HP+{hp} MP+{mp}')
    self._set_effects(self._get_effects())
    return '\n'.join(messages)


def _frost_tick_damage(self, effect, dice):
    uid = effect['targetUserId']
    if self._hp_safe(uid, 0) <= 0:
        return []
    damage = roll_dice(dice, rng=self._rng)
    damage = max(0, int(damage * self._get_buff_dmg_mult(effect['sourceUserId'], uid)) + self._get_buff_dmg_flat(uid))
    remaining, _, rows = self._absorb_damage_with_shield(uid, damage, hit_event=False)
    self._set_combat_hp(uid, self._hp_safe(uid, 0) - remaining,
                        source_dmg=remaining, damage_source=effect['sourceUserId'])
    return list(rows) + [f'{effect["spellName"]}→{self.get_char(uid).name} {dice}，伤害{remaining}']


def _snow_summon_template(self, uid):
    entry = self._unit_il_entry(uid, self._get_initiative()) or {}
    template = (self._get_summon_template(entry.get('name', '')) or {}) if entry.get('isSummon') else {}
    return template if template.get('frost_summon') else None


def _snow_summon_action(self, uid):
    entry = self._get_summon_entry(uid)
    template = self._snow_summon_template(uid)
    if not entry or not template or not self._can_cast_active_skill(uid):
        return []
    enemies = self._enemy_target_entries(uid)
    if not enemies:
        return ['无可用目标']
    zone = template['frost_zone']; ball = template['frost_ball']
    mp = entry.get('summon_mp', 0)
    distance = lambda e: chebyshev_dist(entry.get('coord', ''), e.get('coord', ''))
    active_zone = any(e.get('type') == 'zone' and e.get('sourceUserId') == uid
                      and e.get('frostStacks') and e.get('remainingRounds', 0) > 0 for e in self._get_effects())
    if mp >= zone['mp_cost'] and not active_zone and any(distance(e) <= zone['radius'] for e in enemies):
        self._set_summon_entry_fields(uid, summon_mp=mp - zone['mp_cost'])
        eff = {'type': 8, '客体': 45, '作用半径': zone['radius'], '持续回合': zone['duration'],
               '冰冻每轮层数': zone['stacks'], '领域同时上限': 1}
        return [self._execute_misc_effect(uid, uid, eff, {'name': '制造雪带', 'index': -1}, False)]
    target = min(enemies, key=distance)['userId']
    if mp >= ball['mp_cost']:
        self._move_to_attack_range(uid, target, ball['range'])
        if not self._in_range_of(uid, target, ball['range']):
            return ['小雪人移动接近目标']
        self._set_summon_entry_fields(uid, summon_mp=mp - ball['mp_cost'])
        eff = {'type': 1, '伤害骰': ball['dice'], '成功率': ball['success'], '可闪避性': 1,
               '可反击性': 0, '射程': ball['range'], '客体': 4}
        return [self._handle_spell_damage_effect(uid, target, eff, {'name': '发送雪球', 'index': -1})]
    self._move_to_attack_range(uid, target, 1)
    if not self._in_range_of(uid, target, 1):
        return ['小雪人移动接近目标']
    # Older saved template snapshots inherit the current data definition.
    melee = template.get('frost_melee') or _get_summon_template('小雪人')['frost_melee']
    if hasattr(self, '_fast_coc7_attack'):
        result = self._fast_coc7_attack(uid, target, '斗殴', melee['success'], melee['dice'], 0, 0)
        return [result[-1]]
    return self._coc7_attack(uid, target, '斗殴', melee['success'], melee['dice'], 0, 0)[-1]




ROLE_ID = 'Y6'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        ('effect.lifecycle.on_combatengine_get_buff_dmg_mult_effect_1', on_combatengine_get_buff_dmg_mult_effect_1),
        ('effect.lifecycle.on_combatengine_tick_down_effects_impl_effect_1', on_combatengine_tick_down_effects_impl_effect_1),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


def on_combatengine_get_buff_dmg_mult_effect_1(self, _context):
    if 'attacker_uid' in _context.values:
        attacker_uid = _context.values['attacker_uid']
    if 'defender_uid' in _context.values:
        defender_uid = _context.values['defender_uid']
    if 'effect' in _context.values:
        effect = _context.values['effect']
    if 'net_pct' in _context.values:
        net_pct = _context.values['net_pct']
    try:
        if effect.get('type') == 'frost' and effect.get('targetUserId') == self._resolve_uid(defender_uid) and (effect.get('sourceTeam') == self._battle_team_of(attacker_uid)):
            net_pct += self._passive_rules(effect['sourceUserId'], 'frost')['vulnerability_pct'] * self._frost_components(effect)[0]
    finally:
        if 'net_pct' in locals():
            _context.values['net_pct'] = net_pct
    return _context


def on_combatengine_tick_down_effects_impl_effect_1(self, _context):
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'new_effects' in _context.values:
        new_effects = _context.values['new_effects']
    try:
        if eff.get('type') in ('frost', 'frostBurst', 'frostRegen'):
            new_effects.append(eff)
            _context.control = 'continue'
            return _context
    finally:
        pass
    return _context


# Stable data entry for callers that work with one character module.
DATA = XUEREN


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'小雪人': {'APP': 30,
 'CON': 50,
 'DEX': 50,
 'EDU': 30,
 'HP': 35,
 'INT': 30,
 'MOV': 8,
 'MP': 12,
 'POW': 50,
 'SAN': 0,
 'SIZ': 50,
 'STR': 50,
 'frost_ball': {'dice': '1d8+2', 'mp_cost': 1, 'range': 8, 'success': 65},
 'frost_melee': {'dice': '1d4', 'success': 45},
 'frost_summon': True,
 'frost_zone': {'duration': 4, 'mp_cost': 3, 'radius': 3, 'stacks': 2},
 'max_simultaneous': 1,
 'max_total_spawned': None,
 'skills': [{'dice': '1d8+2', 'mp_cost': 0, 'name': '发送雪球', 'val': 65}],
 '可反击': 0,
 '可反应': 1,
 '闪避': 35,
 '额外行动数': 0}}
