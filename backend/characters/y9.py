from typing import TYPE_CHECKING, Any
if TYPE_CHECKING:
    roll_dice: Any = None

MULUO = {'attrs': {'伤害贯穿': 1,
           '体力': 12,
           '体力上限': 12,
           '体型': 70,
           '体格': 2,
           '体质': 75,
           '剑': 55,
           '力量': 70,
           '可反击': 1,
           '外貌': 50,
           '幸运': 50,
           '意志': 50,
           '敏捷': 70,
           '教育': 40,
           '斗殴': 60,
           '智力': 50,
           '状态': 60,
           '理智': 5,
           '等级': 6,
           '行动力': 8,
           '闪避': 50,
           '额外行动数': 0,
           '魔力': 13,
           '魔力上限': 13,
           '魔法少女序号': 9},
 'inventory': [],
 'name': '木落-荣枯',
 'serial': 'Y9',
 'spells': [{'_mp_formula': 'summon_count_ceil_half',
             'category': 5,
             'effects': [{'type': 5, '召唤个数': '2d4+4', '召唤物模板': '生灵', '客体': 1, '持续回合': 99}],
             'name': '召唤生灵',
             'phase': 1,
             'timing': '23',
             '消耗mp': 1,
             'skill_id': 'Y9-S001',
             'skill_index': 1},
            {'_mp_formula': 'ceil_2d6_div_2',
             'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '4d6+7',
                          '友方伤害骰': '2d6',
                          '友方延迟回复公式': 'max_double',
                          '友方延迟回复回合': 3,
                          '友方延迟回复骰': '4d6+3',
                          '友方行为': 'damage_and_heal',
                          '可反击性': 0,
                          '可闪避性': 0,
                          '吸血比例': '0.25',
                          '客体': 24,
                          '射程': 4,
                          '成功率': 85,
                          '敌方回复': 'min_half',
                          '敌方回复骰': '2d6',
                          '敌方延迟回复回合': 3}],
             'name': '生之矛',
             'phase': 1,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y9-S002',
             'skill_index': 2},
            {'category': 8,
             'default_persist': 0,
             'effects': [{'type': 8, '作用半径': 20, '回复hp': '1d8', '客体': 13, '持续回合': 3, '领域中心跟随': 1},
                         {'type': 4, '客体': 13, '技能加减值': '敏捷+10', '持续回合': 3}],
             'name': '领域·生',
             'phase': 1,
             'timing': '2',
             '消耗mp': 5,
             'skill_id': 'Y9-S003',
             'skill_index': 3},
            {'category': 9,
             'effects': [{'hp_thresholds': [{'rate': 40, 'ratio': 0.6666666666666666},
                                            {'rate': 60, 'ratio': 0.5},
                                            {'rate': 80, 'ratio': 0.3333333333333333},
                                            {'rate': 100, 'ratio': 0.16666666666666666}],
                          'target_phase': 2,
                          'type': 9,
                          '客体': 1}],
             'name': '阶段转换',
             'phase': 1,
             'timing': '1',
             '消耗mp': 1,
             '消耗san': '2d6',
             'skill_id': 'Y9-S004',
             'skill_index': 4},
            {'_mp_formula': 'summon_count_ceil_half',
             'category': 5,
             'effects': [{'ignite': True,
                          'ignite_dmg_dice': '1d4+1',
                          'ignite_tick_dmg': 3,
                          'type': 5,
                          '召唤个数': '2d4+4',
                          '召唤物模板': '生灵',
                          '客体': 1,
                          '持续回合': 99}],
             'name': '召唤生灵',
             'phase': 2,
             'timing': '23',
             '消耗mp': 1,
             'skill_id': 'Y9-S005',
             'skill_index': 5},
            {'_mp_formula': 'ceil_2d6_div_2',
             'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '2d8+4',
                          '可反击性': 0,
                          '可闪避性': 0,
                          '吸血比例': '0.25',
                          '客体': 4,
                          '射程': 4,
                          '成功率': 85}],
             'name': '死之矛',
             'phase': 2,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y9-S006',
             'skill_index': 6},
            {'category': 8,
             'default_persist': 0,
             'effects': [{'type': 8, '作用半径': 20, '客体': 135, '持续回合': 99, '每回合伤害骰': '2d4', '领域中心跟随': 1},
                         {'type': 4, '客体': 13, '技能加减值': '敏捷+10', '持续回合': 99},
                         {'type': 4, '客体': 13, '持续回合': 99, '辅助效果': '造成伤害百分比', '辅助效果值': '+10'},
                         {'type': 4, '客体': 13, '持续回合': 99, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'}],
             'name': '领域·灭',
             'phase': 2,
             'timing': '2',
             '消耗mp': 5,
             'skill_id': 'Y9-S007',
             'skill_index': 7}],
 'str_attrs': {'伤害值a': '1d6+1d6', '伤害值b': '1d8+1d6+4'},
 'next_skill_index': 8}



def _check_hp_triggers(self):
    """Check hpTrigger effects against current HP ratios. Return list of messages."""
    effects = self._get_effects()
    msgs = []
    for eff in effects:
        if eff.get('type') != 'hpTrigger' or eff.get('triggered'):
            continue
        uid = eff.get('targetUserId')
        if not uid: continue
        cur_hp = self._get_combat_hp(uid)
        if cur_hp is None or cur_hp <= 0: continue
        char = self.get_char(uid)
        if not char: continue
        max_hp = char.get_attr('体力上限', cur_hp) or cur_hp
        if max_hp <= 0: continue
        ratio = cur_hp / max_hp
        thresholds = eff.get('thresholds', [])
        # Y9-01/B, Y9-01a/C: each crossed band once, highest first.
        if (char.get_attr('魔力', 0) or 0) < eff.get('triggerMpCost', 1):
            continue
        attempted = eff.setdefault('attemptedThresholds', [])
        # Check thresholds in descending order (highest ratio first)
        for t in sorted(thresholds, key=lambda x: x['ratio'], reverse=True):
            if ratio <= t['ratio'] and t['ratio'] not in attempted:
                attempted.append(t['ratio'])
                # Trigger rate is a probability roll, not a skill check;
                # D100-check buffs must not perturb it.
                if self._rng.randint(1, 100) <= t['rate']:
                    eff['triggered'] = True
                    msgs.append(f"HP降至{ratio*100:.0f}%（阈值{t['ratio']*100:.0f}%），触发阶段转换！")
                    char.set_attr('魔力', (char.get_attr('魔力', 0) or 0) - eff.get('triggerMpCost', 1))
                    # Consume SAN cost
                    san_cost_raw = eff.get('triggerSanCost', '2d6')
                    if isinstance(san_cost_raw, str):
                        san_cost = roll_dice(san_cost_raw, rng=self._rng)
                    else:
                        san_cost = int(san_cost_raw) if san_cost_raw else 0
                    cur_san = char.get_attr('理智', 50)
                    char.set_attr('理智', max(0, cur_san - san_cost))
                    msgs.append(f"  消耗 {san_cost} SAN（剩余理智: {char.get_attr('理智', 0)}）")
                    # Transition phase
                    target_phase = eff.get('targetPhase', 2)
                    tmsgs = self._transition_phase(uid, target_phase)
                    msgs.extend(tmsgs)
                    msgs.append(f"  {char.name} 进入阶段{target_phase}！")
                    # Re-fetch effects: _transition_phase may have removed zones
                    effects = self._get_effects()
                    # Re-mark this trigger as triggered in refreshed effects
                    for re in effects:
                        if (re.get('type') == 'hpTrigger'
                            and re.get('sourceUserId') == uid
                            and re.get('spellIndex') == eff.get('spellIndex')
                            and not re.get('triggered')):
                            re['triggered'] = True
                            break
                    break  # Failed bands continue until success.
    self._set_effects(effects)
    return msgs


def _ignite_member(self, sid, dice, tick):
    il = self._get_initiative()
    entry = next((e for e in il if e['userId'] == sid), {})
    member = self._summon_members.get(sid, {})
    import copy
    skills = copy.deepcopy(member.get('skills', entry.get('skills', [])))
    for skill in skills:
        skill['dice'] = dice
    self._set_summon_entry_fields(sid, ignited=True, ignite_dmg_dice=dice,
                                 ignite_tick_dmg=tick, dmg_dice=dice, skills=skills)


def _ignite_summons(self, owner_uid):
    """Ignite all summons owned by owner_uid (Phase 2 effect). Reads ignite params from chData."""
    msgs = []
    il = self._get_initiative()
    # Read ignite parameters from character's loaded spells (Phase 2)
    ignite_dmg_dice = '2d4'
    ignite_tick_dmg = 3
    char = self.get_char(owner_uid)
    spells = char.spells or self.load_spells(owner_uid)
    for s in spells:
        for eff in s.get('effects', []):
            if eff.get('type') == 5 and eff.get('ignite'):
                ignite_dmg_dice = str(eff.get('ignite_dmg_dice', '2d4'))
                ignite_tick_dmg = int(eff.get('ignite_tick_dmg', 3))
                break
    members = set(self._summon_members)
    members.update(e['userId'] for e in il if e.get('isSummon'))
    for sid in sorted(members):
        entry = self._summon_members.get(sid) or self._unit_il_entry(sid, il) or {}
        if (self._resolve_uid(entry.get('ownerId', '')) != self._resolve_uid(owner_uid)
                or (self._get_combat_hp(sid) or 0) <= 0):
            continue
        self._ignite_member(sid, ignite_dmg_dice, ignite_tick_dmg)
        msgs.append(f"  {entry.get('name', sid)} 被点燃！（伤害变为{ignite_dmg_dice}）")
    return msgs


def on_effect_9(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'effects' in _context.values:
        effects = _context.values['effects']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'target_phase' in _context.values:
        target_phase = _context.values['target_phase']
    if 'thresholds' in _context.values:
        thresholds = _context.values['thresholds']
    if 'trigger_san_cost' in _context.values:
        trigger_san_cost = _context.values['trigger_san_cost']
    try:
        thresholds = eff.get('hp_thresholds', [])
        target_phase = eff.get('target_phase', 2)
        trigger_san_cost = eff.get('消耗san', spell.get('消耗san', '2d6'))
        effects = self._get_effects()
        effects.append({'type': 'hpTrigger', 'sourceUserId': caster_id, 'targetUserId': caster_id, 'thresholds': thresholds, 'targetPhase': target_phase, 'triggerSanCost': trigger_san_cost, 'triggerMpCost': spell.get('消耗mp', 1), 'attemptedThresholds': [], 'triggered': False, 'spellName': spell['name'], 'spellIndex': spell['index'], 'persistent': 1, 'remainingRounds': 999})
        self._set_effects(effects)
        out += f'  阶段转换已准备: HP阈值触发 ({len(thresholds)}级)\n'
    finally:
        if 'effects' in locals():
            _context.values['effects'] = effects
        if 'out' in locals():
            _context.values['out'] = out
        if 'target_phase' in locals():
            _context.values['target_phase'] = target_phase
        if 'thresholds' in locals():
            _context.values['thresholds'] = thresholds
        if 'trigger_san_cost' in locals():
            _context.values['trigger_san_cost'] = trigger_san_cost
    return _context


ROLE_ID = 'Y9'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        (('effect.resolve.9', on_effect_9)),
        (('feature.ignite_summons', _ignite_summons)),
        (('feature.ignite_member', _ignite_member)),
        (('feature.check_hp_triggers', _check_hp_triggers)),
        ('effect.lifecycle.on_combatengine_tick_down_effects_impl_effect_2', on_combatengine_tick_down_effects_impl_effect_2),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


def on_combatengine_tick_down_effects_impl_effect_2(self, _context):
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'new_effects' in _context.values:
        new_effects = _context.values['new_effects']
    try:
        if eff.get('type') == 'hpTrigger':
            new_effects.append(eff)
            _context.control = 'continue'
            return _context
    finally:
        pass
    return _context


# Stable data entry for callers that work with one character module.
DATA = MULUO


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'生灵': {'APP': 20,
        'CON': 30,
        'DEX': 85,
        'EDU': 0,
        'HP': 6,
        'INT': 10,
        'MOV': 13,
        'MP': 0,
        'POW': 10,
        'SAN': 0,
        'SIZ': 30,
        'STR': 30,
        'flying': True,
        'max_simultaneous': 12,
        'max_total_spawned': None,
        'skills': ['斗殴:50 1d4+1'],
        '可反击': 1,
        '可反应': 1,
        '闪避': 42,
        '额外行动数': 0}}
