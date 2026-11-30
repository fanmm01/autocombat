YUCHANGFENG = {'attrs': {'伤害贯穿': 1,
           '体力': 11,
           '体力上限': 11,
           '体型': 60,
           '体格': 1,
           '体质': 55,
           '力量': 60,
           '可反击': 1,
           '外貌': 55,
           '幸运': 50,
           '意志': 60,
           '敏捷': 65,
           '教育': 50,
           '斗殴': 50,
           '智力': 55,
           '状态': 60,
           '理智': 55,
           '等级': 4,
           '行动力': 8,
           '闪避': 62,
           '额外行动数': 0,
           '飞行': 0,
           '魔力': 10,
           '魔力上限': 10,
           '魔法少女序号': 15},
 'inventory': [],
 'name': '葬火',
 'passive_rules': {'cloak': {'high_multiplier': 0.6,
                             'immune_max': 3,
                             'middle_below': 7,
                             'middle_damage': 3,
                             'mp_per_hit': 1}},
 'serial': 'Y15',
 'spells': [{'_once_per_battle': True,
             'category': 1,
             'default_persist': 1,
             'effects': [{'type': 1,
                          '伤害骰': '1d10+1d8',
                          '可反击性': 0,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 6,
                          '成功率': 100,
                          '持续回合': 3,
                          '每回合伤害骰': '1d3'}],
             'name': '爆破圈',
             'timing': '4',
             '消耗mp': 1,
             'skill_id': 'Y15-S001',
             'skill_index': 1},
            {'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '2d6',
                          '可反击性': 0,
                          '可闪避性': 1,
                          '客体': 4,
                          '射程': 6,
                          '成功率': 70,
                          '持续回合': 3,
                          '每回合伤害骰': '1d3'}],
             'name': '瞬爆',
             'timing': '2',
             '消耗mp': 5,
             'skill_id': 'Y15-S002',
             'skill_index': 2},
            {'category': 1,
             'effects': [
                 {'type': 1, '伤害骰': '2d6+1', '可反击性': 0, '可闪避性': 1, '客体': 4, '射程': 6, '成功率': 70},
                 {'type': 1, '伤害骰': '2d6+1', '可反击性': 0, '可闪避性': 1, '客体': 4, '射程': 6, '成功率': 70},
                 # autocombat:disabled-effect
                 # {'type': 1, '伤害骰': '2d6+2', '可反击性': 0, '可闪避性': 1, '客体': 4, '射程': 6, '成功率': 70}
                 # autocombat:end-disabled-effect
             ],
             'name': '余烬',
             'timing': '2',
             '消耗mp': 6,
             'skill_id': 'Y15-S003',
             'skill_index': 3},
            {'category': 3,
             'effects': [{'type': 3, '回复hp': '1d3', '回复san': '1d3', '客体': 1}],
             'name': '燃梦孤灯·自身',
             'phase': 99,
             'timing': '2',
             '消耗mp': 2,
             'skill_id': 'Y15-S004',
             'skill_index': 4},
            {'category': 3,
             'effects': [{'type': 3, '作用半径': 1, '回复hp': '1d3', '回复san': '1d3', '客体': 3}],
             'name': '燃梦孤灯·他人',
             'phase': 99,
             'timing': '2',
             '消耗mp': 4,
             'skill_id': 'Y15-S005',
             'skill_index': 5},
            {'category': 8,
             'effects': [{'type': 8, '作用半径': 10, '客体': 45, '持续回合': 2, '每回合伤害骰': '1d4+1', '领域中心跟随': 1},
                         {'type': 1, '伤害骰': '1d10+1d8', '可反击性': 0, '可闪避性': 0, '客体': 45, '成功率': 90}],
             'name': '葬火流光',
             'timing': '2',
             '消耗mp': 20,
             'skill_id': 'Y15-S006',
             'skill_index': 6},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 12, 'variant': 'fire_rat_cloak', '客体': 1, '持续回合': 999, '消耗mp_per_hit': 1}],
             'name': '火鼠裘',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y15-S007',
             'skill_index': 7},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '飞行', '辅助效果值': '1'},
                         {'type': 4, '客体': 1, '技能加减值': '行动力-3', '持续回合': 99}],
             'name': '焰动力·悬浮',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y15-S008',
             'skill_index': 8},
            {'category': 4,
             'effects': [{'type': 4, '客体': 1, '技能加减值': '行动力+3', '持续回合': 1},
                         {'type': 4, '客体': 1, '持续回合': 1, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'},
                         {'type': 4, '作用半径': 2, '客体': 3, '技能加减值': '行动力+3', '持续回合': 1}],
             'name': '焰动力·疾飞',
             'timing': '3',
             '消耗mp': 2,
             'skill_id': 'Y15-S009',
             'skill_index': 9}],
 'str_attrs': {'db': '1d4', '伤害值': '1d8+1+db'},
 'next_skill_index': 10}


"""Existing y15 rule implementations; state remains engine-owned."""

def _cloak_damage(self, uid, damage):
    rules = self._passive_rules(uid, 'cloak')
    if not rules:
        return damage
    char = self.get_char(uid)
    cost = rules['mp_per_hit']
    mp = char.get_attr('魔力', 0)
    if mp < cost:
        return damage
    char.set_attr('魔力', mp - cost)
    if damage <= rules['immune_max']:
        return 0
    if damage < rules['middle_below']:
        return rules['middle_damage']
    return int(damage * rules['high_multiplier'])


def _hp_loss_reaction(self, base, source):
    for reaction in self.load_spells(base):
        if reaction.get('name') == '爆破圈':
            target = source or self._pick_random_target(base)
            if target and self._hp_safe(target, 0) > 0:
                self._execute_spell(base, target, reaction)




def on_effect_12(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'effects' in _context.values:
        effects = _context.values['effects']
    if 'is_passive_spell' in _context.values:
        is_passive_spell = _context.values['is_passive_spell']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    try:
        effects = self._get_effects()
        effects.append(dict(type='damageModifier', sourceUserId=caster_id, targetUserId=caster_id, variant=eff.get('variant', ''), remainingRounds=eff.get('持续回合', 1), spellName=spell['name'], spellIndex=spell['index'], sourcePassive=bool(is_passive_spell)))
        self._set_effects(effects)
        out += f"  特殊防护已生效：{eff.get('variant', '')}\n"
    finally:
        if 'effects' in locals():
            _context.values['effects'] = effects
        if 'out' in locals():
            _context.values['out'] = out
    return _context


ROLE_ID = 'Y15'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        (('effect.resolve.12', on_effect_12)),
        ('effect.lifecycle.on_combatengine_apply_spell_damage_effect_1', on_combatengine_apply_spell_damage_effect_1),
        ('effect.lifecycle.on_fullbattleengine_coc7_attack_effect_1', on_fullbattleengine_coc7_attack_effect_1),
        ('effect.lifecycle.on_fastbattleengine_fast_coc7_attack_effect_1', on_fastbattleengine_fast_coc7_attack_effect_1),
        ('effect.lifecycle.on_fastbattleengine_fast_basic_attack_effect_1', on_fastbattleengine_fast_basic_attack_effect_1),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


def on_combatengine_apply_spell_damage_effect_1(self, _context):
    if 'dmg_val' in _context.values:
        dmg_val = _context.values['dmg_val']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if e.get('type') == 'damageModifier' and e.get('targetUserId') == target_id and (e.get('variant') == 'fire_rat_cloak') and (e.get('remainingRounds', 0) > 0):
            dmg_val = self._cloak_damage(target_id, dmg_val)
            out += f'  火鼠裘减免：最终伤害 {dmg_val}\n'
            _context.control = 'break'
            return _context
    finally:
        if 'dmg_val' in locals():
            _context.values['dmg_val'] = dmg_val
        if 'out' in locals():
            _context.values['out'] = out
    return _context


def on_fullbattleengine_coc7_attack_effect_1(self, _context):
    if 'dmg_val' in _context.values:
        dmg_val = _context.values['dmg_val']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'lines' in _context.values:
        lines = _context.values['lines']
    if 'loser_uid' in _context.values:
        loser_uid = _context.values['loser_uid']
    try:
        if e.get('type') == 'damageModifier' and e.get('targetUserId') == loser_uid and (e.get('variant') == 'fire_rat_cloak') and (e.get('remainingRounds', 0) > 0):
            dmg_val = self._cloak_damage(loser_uid, dmg_val)
            lines.append(f'  火鼠裘减免：最终伤害 {dmg_val}')
            _context.control = 'break'
            return _context
    finally:
        if 'dmg_val' in locals():
            _context.values['dmg_val'] = dmg_val
    return _context


def on_fastbattleengine_fast_coc7_attack_effect_1(self, _context):
    if 'dmg_val' in _context.values:
        dmg_val = _context.values['dmg_val']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'loser_uid' in _context.values:
        loser_uid = _context.values['loser_uid']
    try:
        if e.get('type') == 'damageModifier' and e.get('targetUserId') == loser_uid and (e.get('variant') == 'fire_rat_cloak') and (e.get('remainingRounds', 0) > 0):
            dmg_val = self._cloak_damage(loser_uid, dmg_val)
            _context.control = 'break'
            return _context
    finally:
        if 'dmg_val' in locals():
            _context.values['dmg_val'] = dmg_val
    return _context


def on_fastbattleengine_fast_basic_attack_effect_1(self, _context):
    if 'dmg_val' in _context.values:
        dmg_val = _context.values['dmg_val']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'tid' in _context.values:
        tid = _context.values['tid']
    try:
        if e.get('type') == 'damageModifier' and e.get('targetUserId') == tid and (e.get('variant') == 'fire_rat_cloak') and (e.get('remainingRounds', 0) > 0):
            dmg_val = self._cloak_damage(tid, dmg_val)
            _context.control = 'break'
            return _context
    finally:
        if 'dmg_val' in locals():
            _context.values['dmg_val'] = dmg_val
    return _context


# Stable data entry for callers that work with one character module.
DATA = YUCHANGFENG
