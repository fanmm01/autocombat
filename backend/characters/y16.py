import json
LINBAI = {'attrs': {'伤害贯穿': 1,
           '体力': 12,
           '体力上限': 12,
           '体型': 55,
           '体格': 0,
           '体质': 55,
           '写作': 70,
           '剑': 55,
           '力量': 50,
           '可反击': 1,
           '外貌': 60,
           '幸运': 50,
           '弓术': 55,
           '意志': 65,
           '敏捷': 70,
           '教育': 60,
           '斗殴': 55,
           '智力': 65,
           '状态': 60,
           '理智': 70,
           '等级': 5,
           '行动力': 8,
           '闪避': 60,
           '额外行动数': 0,
           '魔力': 16,
           '魔力上限': 16,
           '魔法少女序号': 16},
 'initial_weapon': 'staff',
 'inventory': [],
 'name': '罗杰',
 'passive_rules': {'moon': {'bow_extra_mp': 1, 'ultimate_threshold': 20},
                   'phantom': {'1': '1d3', '2': '1d6', '3': '1d6+6', '4': '2d6', '-2': '-1d2'}},
 'serial': 'Y16',
 'spells': [{'category': 4,
             'effects': [{'turn_mp_refund': '2d3', 'type': 4, '可叠加': 2, '客体': 13, '持续回合': '2d3'}],
             'name': '灵感大爆发',
             'timing': '2',
             '消耗mp': '3d3',
             'skill_id': 'Y16-S001',
             'skill_index': 1},
            {'_mp_formula_transformed': '2d3',
             'category': 5,
             'effects': [{'type': 5, '召唤个数': 1, '召唤物模板': '虚假之月', '客体': 1, '持续回合': 99},
                         {'linked_summon': '虚假之月',
                          'type': 4,
                          '客体': 13,
                          '持续回合': 99,
                          '辅助效果': '全D100检定奖励骰',
                          '辅助效果值': 'b'}],
             'name': '虚假之月',
             'timing': '2',
             '消耗mp': '3d4',
             'skill_id': 'Y16-S002',
             'skill_index': 2},
            {'category': 5,
             'effects': [{'type': 5, '召唤个数': 2, '召唤物模板': '影之克隆', '客体': 1, '持续回合': 5}],
             'name': '月中的倒影',
             'timing': '2',
             '消耗mp': '2d3',
             'skill_id': 'Y16-S003',
             'skill_index': 3},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'hp_threshold_grant': {'aux_code': 30, 'cost_moon': 5, 'ratio': 0.5},
                          'type': 4,
                          '客体': 13,
                          '持续回合': 99,
                          '辅助效果': '免疫一次伤害',
                          '辅助效果值': '1'}],
             'name': '辉月女神的祝福',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y16-S004',
             'skill_index': 4},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害骰加值', '辅助效果值': '1d4'}],
             'name': '幻造兵武',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y16-S005',
             'skill_index': 5},
            {'category': 1,
             'effects': [{'bow_volley': 3,
                          'charge_moon': 2,
                          'staff_charge_bonus': 1,
                          'type': 1,
                          '伤害骰': '1d2',
                          '可反击性': 0,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 6,
                          '幻造': True,
                          '成功率': 70}],
             'name': '幻造兵武·即兴短句',
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y16-S006',
             'skill_index': 6},
            {'category': 4,
             'effects': [{'type': 17, 'weapon_state': 'staff', '客体': 1, '持续回合': 99}],
             'name': '切换·法杖',
             'timing': '23',
             '消耗mp': 1,
             'skill_id': 'Y16-S007',
             'skill_index': 7},
            {'category': 4,
             'effects': [{'type': 17, 'weapon_state': 'bow', '客体': 1, '持续回合': 99}],
             'name': '切换·弓',
             'timing': '23',
             '消耗mp': 1,
             'skill_id': 'Y16-S008',
             'skill_index': 8},
            {'category': 4,
             'effects': [{'type': 17, 'weapon_state': 'sword', '客体': 1, '持续回合': 99}],
             'name': '切换·剑',
             'timing': '23',
             '消耗mp': 1,
             'skill_id': 'Y16-S009',
             'skill_index': 9},
            {'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '2d10',
                          '可反击性': 0,
                          '可贯穿性': 1,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 99,
                          '幻造': True,
                          '成功率': 100}],
             'name': '万众瞩目的乌托邦',
             'timing': '2',
             'weapon_required': 'bow',
             '吟唱回合': 1,
             '消耗mp': 10,
             'skill_id': 'Y16-S010',
             'skill_index': 10},
            {'category': 2,
             'effects': [{'shield_absorb_moon_ratio': 1,
                          'type': 2,
                          '作用半径': 20,
                          '客体': 13,
                          '护盾值': '2d6',
                          '持续回合': 3}],
             'name': '已然遥远的理想城',
             'timing': '2',
             'weapon_required': 'staff',
             '消耗mp': 6,
             'skill_id': 'Y16-S011',
             'skill_index': 11},
            {'category': 1,
             'effects': [{'consume_moon': True,
                          'damage_moon_mult': 5,
                          'type': 1,
                          '伤害骰': '1d1',
                          '可反击性': 0,
                          '可贯穿性': 1,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 18,
                          '成功率': 100}],
             'name': '月光王座全额率输出',
             'timing': '2',
             'weapon_required': 'sword',
             '消耗mp': 10,
             'skill_id': 'Y16-S012',
             'skill_index': 12}],
 'str_attrs': {'damage_suffix_map': {'剑': 'a', '弓术': 'b'},
               'db': '0',
               '伤害值': '1d6+1d4+db',
               '伤害值a': '1d8+1d4+db',
               '伤害值b': '1d6+1d2+1+db/2'},
 'next_skill_index': 13}


from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from combat.battle_engine import _calc_net_bp, max_damage, rank_text, roll_d100, roll_dice, success_rank

"""Existing y16 rule implementations; state remains engine-owned."""

def _phantom_rank_bonus(self, uid, rank):
    dice = self._passive_rules(uid, 'phantom').get(str(min(rank, 4)))
    return roll_dice(dice, rng=self._rng) if dice else 0


def _y16_resource_state(self, uid):
    weapon = self.get_char(uid).get_str('_weapon_name') or 'staff'
    moons = self._find_summons_by_field(self._battle_team_of(uid), 'replenish_allies')
    energy = moons[0][1].get_attr('魔力', 0) if moons else 0
    return ({'staff': 0, 'bow': 1, 'sword': 2}.get(weapon, 0),
            int(bool(moons)), 0 if energy <= 0 else (1 if energy <= self._passive_rules(uid, 'moon')['ultimate_threshold'] else 2))


def _y16_preflight(self, uid, spell, *, check_cost=False):
    if not self._is_y16(uid):
        return ''
    char = self.get_char(uid)
    weapon = char.get_str('_weapon_name') or 'staff'
    if spell.get('weapon_required') and spell['weapon_required'] != weapon:
        return '当前武器无法使用该技能'
    for eff in spell.get('effects', []):
        if eff.get('weapon_state') == weapon:
            return '已经装备该武器'
        if eff.get('consume_moon') and self._y16_resource_state(uid)[2] != 2:
            return f"需要存活的虚假之月且月能超过{self._passive_rules(uid, 'moon')['ultimate_threshold']}"
        if eff.get('召唤物模板'):
            remain, reason = self._get_summon_quota(uid, eff['召唤物模板'])
            if remain == 0:
                return reason
    if check_cost:
        cost = spell.get('_mp_formula_transformed') if char.hs_transformed else None
        cost = cost or spell.get('消耗mp', 0)
        cost = max_damage(str(cost)) if isinstance(cost, str) else cost
        if weapon == 'bow' and any(e.get('bow_volley') for e in spell.get('effects', [])):
            cost += self._passive_rules(uid, 'moon')['bow_extra_mp']
        if cost > 0:
            cost = max(1, int(cost * self._get_buff_mp_cost_pct(uid))
                       + self._get_buff_mp_cost_flat(uid))
        if char.get_attr('魔力', 0) < cost:
            return '魔力不足'
    return ''


def _y16_prepare_spell(self, uid, spell):
    if not self._is_y16(uid):
        return spell
    spell = dict(spell, effects=[dict(e) for e in spell.get('effects', [])])
    for key in ('_shared_phantom', '_moon_charge_done', '_moon_dmg'):
        spell.pop(key, None)
    if (self.get_char(uid).get_str('_weapon_name') or 'staff') == 'bow':
        effects = []
        for eff in spell['effects']:
            count = eff.get('bow_volley', 0)
            if count:
                spell['消耗mp'] = int(spell.get('消耗mp', 0)) + self._passive_rules(uid, 'moon')['bow_extra_mp']
                spell['_share_writing'] = True
                bow_dice = self._get_damage_dice(uid, '弓术')
                for hit in range(count):
                    item = dict(eff, 伤害骰=f"{eff['伤害骰']}+{bow_dice}", letter=f'volley{hit}')
                    if hit:
                        item.pop('charge_moon', None)
                    effects.append(item)
            else:
                effects.append(eff)
        spell['effects'] = effects
    return spell


def _note_inspiration_event(self, uid):
    if not any(b.get('turn_mp_refund') for b in self._get_active_buffs(uid)):
        return
    pending = getattr(self, '_inspiration_pending', set())
    pending.add(self._resolve_uid(uid))
    self._inspiration_pending = pending


def _settle_inspiration(self, uid):
    uid = self._resolve_uid(uid)
    pending = getattr(self, '_inspiration_pending', set())
    if uid not in pending:
        return
    pending.discard(uid)
    state = self._get_state() or {}
    marker = (state.get('round'), uid)
    settled = getattr(self, '_inspiration_settled', set())
    if marker in settled or (self._get_combat_hp(uid) or 0) <= 0:
        return
    settled.add(marker)
    self._inspiration_settled = settled
    buffs = [b for b in self._get_active_buffs(uid) if b.get('turn_mp_refund')][:2]
    amount = sum(roll_dice(b['turn_mp_refund'], rng=self._rng) for b in buffs)
    if amount:
        self._restore_resource(uid, amount)
        self._pending_battle_events.append(f'{self.get_char(uid).name} 灵感返蓝 +{amount} MP')


def _phantom_spell_adjustment(self, uid, eff, spell, dice):
    """One shared writing result per volley, with one charge per committed cast."""
    if spell.get('_share_writing') and '_shared_phantom' in spell:
        bonus, output = spell['_shared_phantom']
        output = ''
    else:
        bonus, output = self._roll_phantom_bonus(uid)
        if spell.get('_share_writing'):
            spell['_shared_phantom'] = (bonus, output)
    if bonus:
        dice += f'{bonus:+d}'
    charge = eff.get('charge_moon', 0)
    if charge and not spell.get('_moon_charge_done'):
        amount = roll_dice(charge, rng=self._rng) if isinstance(charge, str) else int(charge)
        amount += bonus
        if (self.get_char(uid).get_str('_weapon_name') or 'staff') == 'staff':
            amount += eff.get('staff_charge_bonus', 0)
        charged = self._charge_moon_energy(self._battle_team_of(uid), max(0, amount))
        spell['_moon_charge_done'] = True
        if charged:
            output += f'  月能充能 ({spell.get("name", "")}): +{charged}\n'
    return dice, output


def _roll_phantom_bonus(self, uid):
    owner = uid
    buffs = self._get_active_buffs(uid)
    if not any(b.get('spellName') == '幻造兵武' for b in buffs):
        entry = self._unit_il_entry(uid, self._get_initiative()) or {}
        owner = entry.get('ownerId', uid)
        buffs = self._get_active_buffs(owner)
    if not any(b.get('spellName') == '幻造兵武' for b in buffs):
        return 0, ''
    char = self.get_char(owner)
    writing = char.get_attr('写作', 0)
    if writing <= 0:
        return 0, ''
    self._note_inspiration_event(uid)
    roll, detail = roll_d100(_calc_net_bp(buffs, '', '写作'), rng=self._rng)
    rank = success_rank(roll, self._apply_buff_skill_mod(owner, writing, '写作'))
    bonus = self._phantom_rank_bonus(owner, rank)
    return bonus, f'  幻造兵武·写作检定: D100={roll}/{writing} {rank_text(rank)} 伤害{bonus:+d}\n'


def _charge_heal_overflow(self, uid, amount):
    """Route actual healing excess once, only through a live matching link."""
    amount = max(0, int(amount or 0))
    if not amount or (self._get_combat_hp(uid) or 0) <= 0:
        return 0
    entry = self._unit_il_entry(uid, self._get_initiative())
    if not entry:
        return 0
    tmpl = (self._get_summon_template(entry.get('name', '')) or {}) if entry.get('isSummon') else {}
    if tmpl.get('replenish_allies'):
        return 0
    for eff in self._get_effects():
        name = eff.get('linked_summon')
        if (eff.get('type') != 'buff' or not name or eff.get('remainingRounds', 0) <= 0
                or self._resolve_uid(eff.get('targetUserId', '')) != self._resolve_uid(uid)):
            continue
        if self._has_status(uid, '隔离'):
            return 0
        for _sid, moon in self._find_summons_by_field(entry.get('team', 'Y'), 'replenish_allies'):
            if (self._get_summon_template(name) or {}).get('replenish_allies'):
                linked = self._get_summon_entry(_sid)
                if linked and linked.get('name') == name:
                    moon.set_attr('魔力', moon.get_attr('魔力', 0) + amount)
                    return amount
    return 0


def _charge_moon_energy(self, team, amount):
    """Add amount to the first replenish_allies summon's MP on the given team."""
    if amount <= 0: return 0
    moons = self._find_summons_by_field(team, 'replenish_allies')
    if not moons: return 0
    moon_char = moons[0][1]
    cur_mp = moon_char.get_attr('魔力', 0) or 0
    moon_char.set_attr('魔力', cur_mp + amount)
    return amount




ROLE_ID = 'Y16'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        ('effect.lifecycle.on_combatengine_passive_rules_effect_1', on_combatengine_passive_rules_effect_1),
        ('effect.lifecycle.on_combatengine_register_summon_member_state_effect_1', on_combatengine_register_summon_member_state_effect_1),
        ('effect.lifecycle.on_combatengine_load_spells_effect_1', on_combatengine_load_spells_effect_1),
        ('effect.lifecycle.on_fullbattleengine_create_summon_effect_1', on_fullbattleengine_create_summon_effect_1),
        ('effect.lifecycle.on_fullbattleengine_create_summon_effect_2', on_fullbattleengine_create_summon_effect_2),
        ('effect.lifecycle.on_fullbattleengine_create_summon_effect_3', on_fullbattleengine_create_summon_effect_3),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


def _is_y16(self, uid):
    return self.get_char(uid).serial == 'Y16'


def on_combatengine_passive_rules_effect_1(self, _context):
    if 'inherited' in _context.values:
        inherited = _context.values['inherited']
    if 'own' in _context.values:
        own = _context.values['own']
    if 'owner_id' in _context.values:
        owner_id = _context.values['owner_id']
    if 'rules' in _context.values:
        rules = _context.values['rules']
    if 'section' in _context.values:
        section = _context.values['section']
    if 'template' in _context.values:
        template = _context.values['template']
    try:
        if template.get('clone_of_owner') and owner_id:
            inherited = json.loads(self.get_char(owner_id).get_str('_passive_rules') or '{}').get(section, {})
            own = rules.get(section, {})
            if isinstance(inherited, dict) and isinstance(own, dict):
                return _context.finish({**inherited, **own})
            return _context.finish(own or inherited)
    finally:
        if 'inherited' in locals():
            _context.values['inherited'] = inherited
        if 'own' in locals():
            _context.values['own'] = own
    return _context

def on_combatengine_register_summon_member_state_effect_1(self, _context):
    if 'char' in _context.values:
        char = _context.values['char']
    if 'copy' in _context.values:
        copy = _context.values['copy']
    if 'data' in _context.values:
        data = _context.values['data']
    if 'dex' in _context.values:
        dex = _context.values['dex']
    if 'il' in _context.values:
        il = _context.values['il']
    if 'key' in _context.values:
        key = _context.values['key']
    if 'owner' in _context.values:
        owner = _context.values['owner']
    if 'owner_id' in _context.values:
        owner_id = _context.values['owner_id']
    if 'row' in _context.values:
        row = _context.values['row']
    if 'sid' in _context.values:
        sid = _context.values['sid']
    if 'template' in _context.values:
        template = _context.values['template']
    if 'value' in _context.values:
        value = _context.values['value']
    try:
        if template.get('clone_of_owner'):
            import copy
            owner = self.get_char(owner_id)
            char.serial = owner.serial
            char.set_str('_passive_rules', owner.get_str('_passive_rules') or '{}')
            for key in ('_weapon_name',):
                char.set_str(key, owner.get_str(key))
            char.set_attr('_weapon_state', owner.get_attr('_weapon_state'))
            char.attrs.update({key: value for key, value in owner.attrs.items() if key.startswith('技能')})
            char.str_attrs.update({key: value for key, value in owner.str_attrs.items() if key.startswith('技能')})
            for key in ('剑', '闪避', '力量', '敏捷', '体质', '体型', '意志', '幸运', '魔力', '魔力上限', 'MOV', '行动力', '写作', '理智'):
                char.set_attr(key, owner.get_attr(key))
            char.spells = copy.deepcopy(self.load_spells(owner_id))
            char.set_str('伤害值', data['skills'][0]['dice'])
            char.set_str('db', owner.get_str('db') or '0')
            dex = owner.get_attr('敏捷')
            data['dex'] = dex
            il = self._get_initiative()
            for row in il:
                if self._resolve_uid(row['userId']) == sid:
                    row['dex'] = dex
                    row['initRank'] = success_rank(row.get('initRoll', 50), dex)
            self._set_initiative(il)
            data['summon_mp'] = char.get_attr('魔力')
    finally:
        if 'dex' in locals():
            _context.values['dex'] = dex
        if 'il' in locals():
            _context.values['il'] = il
        if 'key' in locals():
            _context.values['key'] = key
        if 'owner' in locals():
            _context.values['owner'] = owner
        if 'row' in locals():
            _context.values['row'] = row
        if 'value' in locals():
            _context.values['value'] = value
    return _context

def on_combatengine_load_spells_effect_1(self, _context):
    if 'char' in _context.values:
        char = _context.values['char']
    if 'copy' in _context.values:
        copy = _context.values['copy']
    if 'effect' in _context.values:
        effect = _context.values['effect']
    if 'member' in _context.values:
        member = _context.values['member']
    if 'new' in _context.values:
        new = _context.values['new']
    if 'old' in _context.values:
        old = _context.values['old']
    if 'original' in _context.values:
        original = _context.values['original']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'spells' in _context.values:
        spells = _context.values['spells']
    try:
        if member is not None and (not (self._get_summon_template(member.get('name', '')) or {}).get('clone_of_owner')):
            import copy
            for original in char.spells or []:
                spell = copy.deepcopy(original)
                spell.setdefault('时机', spell.get('timing', '2'))
                spell.setdefault('类别', spell.get('category', 1))
                spell.setdefault('默认延续性', spell.get('default_persist', 0))
                for effect in spell.get('effects', []):
                    for old, new in (('zone_半径', '作用半径'), ('zone_回复hp', '回复hp'), ('zone_回复mp', '回复mp'), ('zone_持续', '持续回合')):
                        if old in effect:
                            effect.setdefault(new, effect[old])
                spells.append(spell)
            return _context.finish(spells)
    finally:
        if 'effect' in locals():
            _context.values['effect'] = effect
        if 'new' in locals():
            _context.values['new'] = new
        if 'old' in locals():
            _context.values['old'] = old
        if 'original' in locals():
            _context.values['original'] = original
        if 'spell' in locals():
            _context.values['spell'] = spell
    return _context

def on_fullbattleengine_create_summon_effect_1(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'dex' in _context.values:
        dex = _context.values['dex']
    if 'tmpl' in _context.values:
        tmpl = _context.values['tmpl']
    try:
        if tmpl.get('clone_of_owner'):
            dex = self.get_char(caster_id).get_attr('敏捷')
    finally:
        if 'dex' in locals():
            _context.values['dex'] = dex
    return _context

def on_fullbattleengine_create_summon_effect_2(self, _context):
    if '_k' in _context.values:
        _k = _context.values['_k']
    if '_v' in _context.values:
        _v = _context.values['_v']
    if 'caster' in _context.values:
        caster = _context.values['caster']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'summon_char' in _context.values:
        summon_char = _context.values['summon_char']
    if 'tmpl' in _context.values:
        tmpl = _context.values['tmpl']
    try:
        if tmpl.get('clone_of_owner'):
            caster = self.get_char(caster_id)
            if caster and caster.spells:
                summon_char.spells = list(caster.spells)
            for _k in ['剑', '闪避', '力量', '敏捷', '体质', '体型', '意志', '幸运', '魔力', '魔力上限', 'MOV', '行动力']:
                _v = caster.get_attr(_k) if caster else None
                if _v is not None:
                    summon_char.set_attr(_k, _v)
            if caster:
                summon_char.set_str('伤害值', caster.get_str('伤害值') or '1d4')
                summon_char.set_str('db', caster.get_str('db') or '0')
    finally:
        if '_k' in locals():
            _context.values['_k'] = _k
        if '_v' in locals():
            _context.values['_v'] = _v
        if 'caster' in locals():
            _context.values['caster'] = caster
    return _context

def on_fullbattleengine_create_summon_effect_3(self, _context):
    if '_k' in _context.values:
        _k = _context.values['_k']
    if '_v' in _context.values:
        _v = _context.values['_v']
    if 'caster' in _context.values:
        caster = _context.values['caster']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'summon_char2' in _context.values:
        summon_char2 = _context.values['summon_char2']
    if 'tmpl' in _context.values:
        tmpl = _context.values['tmpl']
    try:
        if tmpl.get('clone_of_owner'):
            caster = self.get_char(caster_id)
            if caster and caster.spells:
                summon_char2.spells = list(caster.spells)
            for _k in ['剑', '闪避', '力量', '敏捷', '体质', '体型', '意志', '幸运', '魔力', '魔力上限', 'MOV', '行动力']:
                _v = caster.get_attr(_k) if caster else None
                if _v is not None:
                    summon_char2.set_attr(_k, _v)
            if caster:
                summon_char2.set_str('伤害值', caster.get_str('伤害值') or '1d4')
                summon_char2.set_str('db', caster.get_str('db') or '0')
    finally:
        if '_k' in locals():
            _context.values['_k'] = _k
        if '_v' in locals():
            _context.values['_v'] = _v
        if 'caster' in locals():
            _context.values['caster'] = caster
    return _context


# Stable data entry for callers that work with one character module.
DATA = LINBAI


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'虚假之月': {'APP': 1,
 'CON': 50,
 'DEX': 1,
 'EDU': 0,
 'HP': 9999,
 'INT': 1,
 'MOV': 3,
 'MP': 0,
 'POW': 1,
 'SAN': 0,
 'SIZ': 10,
 'STR': 1,
 'flying': True,
 'keep_on_empty': True,
 'maintenance_mp': 1,
 'max_simultaneous': 1,
 'max_total_spawned': 1,
 'receives_round_mp_regen': False,
 'replenish_allies': True,
 'skills': ['斗殴:1 0d1'],
 'spells': [{'category': 8,
             'effects': [{'type': 8,
                          '作用半径': 20,
                          '回复hp': '1d4',
                          '回复mp': '1d4',
                          '客体': 3,
                          '持续回合': 99,
                          '领域中心跟随': 1}],
             'index': 1,
             'name': '月能馈赠',
             'phase': 0,
             'timing': '1',
             '消耗mp': 1}],
 'unlimited_mp': True,
 '不可指定': 1,
 '可反击': 0,
 '可反应': 0,
 '无主动行动': True,
 '闪避': 0,
 '额外行动数': 0},
'影之克隆': {'APP': 1,
 'CON': 10,
 'DEX': 50,
 'EDU': 0,
 'HP': 3,
 'INT': 1,
 'MOV': 11,
 'MP': 0,
 'POW': 1,
 'SAN': 0,
 'SIZ': 10,
 'STR': 1,
 'clone_of_owner': True,
 'max_simultaneous': 2,
 'max_total_spawned': None,
 'protect_allies_on_hit': True,
 'skills': ['斗殴:75 1d8+2+db'],
 '可反击': 0,
 '可反应': 0,
 '斗殴': 75,
 '闪避': 20,
 '额外行动数': 0}}
