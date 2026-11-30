from typing import TYPE_CHECKING, Any
if TYPE_CHECKING:
    ActionExecutionResult: Any = None

MAIZHIXIA = {'attrs': {'伤害贯穿': 1,
           '体力': 13,
           '体力上限': 13,
           '体型': 60,
           '体格': 1,
           '体质': 55,
           '力量': 55,
           '可反击': 1,
           '外貌': 60,
           '幸运': 50,
           '意志': 60,
           '敏捷': 65,
           '教育': 55,
           '斗殴': 70,
           '智力': 60,
           '状态': 60,
           '理智': 60,
           '等级': 5,
           '行动力': 7,
           '闪避': 60,
           '额外行动数': 0,
           '飞行': 0,
           '魔力': 10,
           '魔力上限': 10,
           '魔法少女序号': 14},
 'initial_phase': 2,
 'inventory': [],
 'name': '余烬',
 'passive_rules': {'cartridge': {'cooldown': 3,
                                 'dash_distance': 8,
                                 'event_gain': 1,
                                 'limit_cap': 5,
                                 'ring_cap': 3}},
 'serial': 'Y14',
 'spells': [{'category': 4,
             'cooldown_rounds': 3,
             'effects': [{'target_phase': 1, 'type': 17, '客体': 1, '持续回合': 1}],
             'name': '卡带切换·魂斗罗',
             'phase': 0,
             'timing': '3',
             '消耗mp': 2,
             'skill_id': 'Y14-S001',
             'skill_index': 1},
            {'category': 4,
             'cooldown_rounds': 3,
             'effects': [{'target_phase': 2, 'type': 17, '客体': 1, '持续回合': 1}],
             'name': '卡带切换·最终幻想',
             'phase': 0,
             'timing': '3',
             '消耗mp': 2,
             'skill_id': 'Y14-S002',
             'skill_index': 2},
            {'category': 4,
             'cooldown_rounds': 3,
             'effects': [{'target_phase': 3, 'type': 17, '客体': 1, '持续回合': 1}],
             'name': '卡带切换·音速索尼克',
             'phase': 0,
             'timing': '3',
             '消耗mp': 2,
             'skill_id': 'Y14-S003',
             'skill_index': 3},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '2d6', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 6, '成功率': 70}],
             'name': '像素射击',
             'phase': 1,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y14-S004',
             'skill_index': 4},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '2d6', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 8, '成功率': 70},
                         {'type': 1, '伤害骰': '2d6', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 8, '成功率': 70},
                         {'type': 1, '伤害骰': '2d6', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 8, '成功率': 70}],
             'name': 'S弹幕·散射',
             'phase': 1,
             'timing': '2',
             '消耗mp': 4,
             'skill_id': 'Y14-S005',
             'skill_index': 5},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '2d10+1d6', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 8, '成功率': 70}],
             'name': 'S弹幕·集中',
             'phase': 1,
             'timing': '2',
             '消耗mp': 4,
             'skill_id': 'Y14-S006',
             'skill_index': 6},
            {'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '3d8',
                          '可反击性': 0,
                          '可贯穿性': 1,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 8,
                          '成功率': 70}],
             'name': 'L型贯穿激光',
             'phase': 1,
             'timing': '2',
             '消耗mp': 7,
             'skill_id': 'Y14-S007',
             'skill_index': 7},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'eject_phases': [1],
                          'once_per_transform': True,
                          'respawn_hp': 1,
                          'respawn_radius': 3,
                          'type': 13,
                          '客体': 1,
                          '持续回合': 999}],
             'name': '残机替身',
             'phase': 1,
             'timing': '1',
             '消耗mp': 8,
             'skill_id': 'Y14-S008',
             'skill_index': 8},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '1d8+1d6+db', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 2, '成功率': 70}],
             'name': '重剑·迅捷',
             'phase': 2,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y14-S009',
             'skill_index': 9},
            {'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '1d8+1d6+4+db',
                          '可反击性': 1,
                          '可闪避性': 1,
                          '客体': 4,
                          '射程': 2,
                          '成功率': 70}],
             'name': '重剑·勇气',
             'phase': 2,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y14-S010',
             'skill_index': 10},
            {'category': 4,
             'effects': [{'type': 4, '客体': 1, '技能加减值': '行动力+5', '持续回合': 99},
                         {'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'}],
             'name': '模式切换·迅捷',
             'phase': 2,
             'timing': '3',
             '消耗mp': 2,
             'skill_id': 'Y14-S011',
             'skill_index': 11},
            {'category': 4,
             'effects': [{'type': 4, '客体': 1, '技能加减值': '行动力-2', '持续回合': 99},
                         {'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害骰优势', '辅助效果值': '1'}],
             'name': '模式切换·勇气',
             'phase': 2,
             'timing': '3',
             '消耗mp': 2,
             'skill_id': 'Y14-S012',
             'skill_index': 12},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'counter_type': 'limit_gauge', 'max_value': 5, 'type': 14, '客体': 1, '持续回合': 999}],
             'name': '极限槽',
             'phase': 2,
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y14-S013',
             'skill_index': 13},
            {'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '1d8+2+1d4+db',
                          '可反击性': 1,
                          '可闪避性': 1,
                          '客体': 4,
                          '射程': 6,
                          '成功率': 70},
                         {'type': 1, '伤害骰': '1d8+2+db', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 6, '成功率': 70},
                         {'type': 1,
                          '伤害骰': '1d8+2+1d6+db',
                          '可反击性': 1,
                          '可闪避性': 1,
                          '客体': 4,
                          '射程': 6,
                          '成功率': 70}],
             'name': '三连斩·散',
             'phase': 2,
             'timing': '2',
             '消耗mp': 6,
             'skill_id': 'Y14-S014',
             'skill_index': 14},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '3d8+2+db', '可反击性': 0, '可闪避性': 0, '客体': 4, '射程': 6, '成功率': 70}],
             'name': '三连斩·聚',
             'phase': 2,
             'timing': '2',
             '消耗mp': 6,
             'skill_id': 'Y14-S015',
             'skill_index': 15},
            {'_once_per_battle': True,
             'category': 1,
             'counter_required': ['limit_gauge', 5],
             'effects': [{'type': 1, '伤害骰': '3d10+db', '可反击性': 0, '可闪避性': 0, '客体': 4, '射程': 5, '成功率': 100}],
             'name': '极限技·凶斩',
             'phase': 2,
             'timing': '2',
             '消耗mp': 10,
             'skill_id': 'Y14-S016',
             'skill_index': 16},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'counter_type': 'rings', 'max_value': 3, 'type': 14, '客体': 1, '持续回合': 999}],
             'name': '金环',
             'phase': 3,
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y14-S017',
             'skill_index': 17},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '1d4+2+db', '可反击性': 1, '可闪避性': 1, '客体': 4, '射程': 2, '成功率': 70}],
             'name': '回旋踢',
             'phase': 3,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y14-S018',
             'skill_index': 18},
            {'category': 4,
             'effects': [{'type': 4, '客体': 1, '技能加减值': '行动力+4', '持续回合': 1},
                         {'type': 4, '客体': 1, '持续回合': 1, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'},
                         {'type': 4, '客体': 1, '持续回合': 1, '辅助效果': '飞行', '辅助效果值': '1'}],
             'name': '音速冲刺',
             'phase': 3,
             'timing': '3',
             '消耗mp': 3,
             'skill_id': 'Y14-S019',
             'skill_index': 19},
            {'category': 2,
             'effects': [{'type': 18, '客体': 3, '射程': 8},
                         {'type': 2, '作用半径': 1, '客体': 135, '护盾值': '1d10', '持续回合': 2}],
             'name': '光速救援',
             'phase': 3,
             'timing': '2',
             '消耗mp': 5,
             'skill_id': 'Y14-S020',
             'skill_index': 20},
            {'category': 3,
             'cost_counter_amount': 1,
             'cost_counter_type': 'rings',
             'effects': [{'type': 3, '回复hp': '1d8+2', '客体': 1, '射程': 3}],
             'name': '金环回收·壹',
             'phase': 3,
             'timing': '2',
             '消耗mp': 4,
             'skill_id': 'Y14-S021',
             'skill_index': 21},
            {'category': 3,
             'cost_counter_amount': 2,
             'cost_counter_type': 'rings',
             'effects': [{'type': 3, '回复hp': '1d8+2', '客体': 1, '射程': 3},
                         {'type': 2, '客体': 1, '护盾值': '1d8', '持续回合': 2}],
             'name': '金环回收·贰',
             'phase': 3,
             'timing': '2',
             '消耗mp': 4,
             'skill_id': 'Y14-S022',
             'skill_index': 22}],
 'str_attrs': {'db': '1d4', '伤害值': '1d4+db'},
 'next_skill_index': 23}


"""Existing y14 rule implementations; state remains engine-owned."""

def _y14_preflight(self, uid, spell):
    """Read-only cartridge checks shared by commands, policy and training."""
    if not self._is_y14(uid):
        return ''
    uid = self._resolve_uid(uid)
    char = self.get_char(uid)
    index = spell.get('index', 0)
    phase = getattr(char, 'phase', 2)
    if index not in {s['index'] for s in (char.spells or [])}:
        return '当前形态无法使用该技能'
    if self._get_cooldown(uid, index) > 0:
        return '技能冷却中'
    target_phase = next((e.get('target_phase') for e in spell.get('effects', [])
                         if e.get('type') == 17), None)
    if target_phase:
        if target_phase == phase:
            return '已经处于该卡带形态'
        if (char.get_attr('永久移除阶段') or 0) & (1 << target_phase):
            return '该卡带已弹出，无法再次加载'
    mode = getattr(char, '_y14_mode', 'swift')
    if index in (9, 10) and mode != ('swift' if index == 9 else 'brave'):
        return '该攻击属于另一重剑模式'
    if index in (11, 12) and mode == ('swift' if index == 11 else 'brave'):
        return '已经处于该模式'
    if spell.get('_once_per_battle') and (
            spell.get('name') in getattr(char, '_once_consumed', set()) or
            (uid, index) in getattr(self, '_revive_use_ledger', set())):
        return '本场战斗已使用过'
    cost = spell.get('消耗mp', 0) or 0
    if isinstance(cost, (int, float)) and cost > 0 and index != 8:
        cost = max(1, int(cost * self._get_buff_mp_cost_pct(uid)))
        cost = max(1, cost + self._get_buff_mp_cost_flat(uid))
        if char.get_attr('魔力', 0) < cost:
            return '魔力不足'
    needed = {}
    if spell.get('cost_counter_type'):
        needed[spell['cost_counter_type']] = spell.get('cost_counter_amount', 0)
    if spell.get('counter_required'):
        kind, amount = spell['counter_required']
        needed[kind] = needed.get(kind, 0) + amount
    if any(self._get_counter(uid, kind) < amount for kind, amount in needed.items()):
        return '资源不足'
    if any(e.get('type') == 1 and str(e.get('客体', 4)).upper() in ('4', '5', '24', '45', 'R', 'RP')
           for e in spell.get('effects', [])) and not self._enemy_target_entries(uid):
        return '没有可攻击的目标'
    return ''


def _y14_start_cooldown(self, uid):
    uid = self._resolve_uid(uid)
    effects = [e for e in self._get_effects() if not (
        e.get('type') == 'cooldown' and e.get('sourceUserId') == uid
        and e.get('spellIndex') in (1, 2, 3))]
    cd_val = self._autochess_effective_cd(uid, self._passive_rules(uid, 'cartridge')['cooldown'])
    for index in (1, 2, 3):
        effects.append(dict(type='cooldown', sourceUserId=uid, targetUserId=uid,
                            spellIndex=index, spellName='卡带切换',
                            remainingRounds=cd_val, persistent=0))
    self._set_effects(effects)


def _y14_event(self, uid, event):
    """Each resource trigger is counted once per physical unit and round."""
    if not self._is_y14(uid):
        return
    uid = self._resolve_uid(uid)
    char = self.get_char(uid)
    phase = getattr(char, 'phase', 2)
    ring_event = event in ('dodge', 'dash')
    if ring_event and phase != 3:
        return
    if not ring_event and (phase != 2 or (event == 'counter' and
                                         getattr(char, '_y14_mode', 'swift') != 'brave')):
        return
    kind = 'rings' if ring_event else 'limit_gauge'
    if not any(e.get('type') == 'resourceCounter' and e.get('counter_type') == kind
               and e.get('targetUserId') == uid for e in self._get_effects()):
        return
    key = 'ring_gain' if ring_event else event
    round_num = (self._get_state() or {}).get('round', 1)
    ledger = getattr(char, '_y14_events', {})
    if ledger.get(key) == round_num:
        return
    char._y14_events = dict(ledger, **{key: round_num})
    rules = self._passive_rules(uid, 'cartridge')
    self._mod_counter(uid, kind, rules['event_gain'], rules['ring_cap'] if ring_event else rules['limit_cap'])


def _y14_damage(self, source, target, old_hp, *, counter=False):
    """Called after damage resolution, never for HP costs or healing."""
    if not self._is_y14(source) or self._battle_team_of(source) == self._battle_team_of(target):
        return
    if counter:
        # Winning the counter check is a separate trigger, even if a shield
        # subsequently absorbs its damage.
        self._y14_event(source, 'counter')
    actual = max(0, (old_hp or 0) - (self._get_combat_hp(target) or 0))
    # A substitute can restore 1 HP after an otherwise lethal hit.
    if actual <= 0:
        return
    self._y14_event(source, 'damage_dealt')


def _y14_set_mode(self, uid, mode):
    uid = self._resolve_uid(uid)
    char = self.get_char(uid)
    self._set_effects([e for e in self._get_effects() if not (
        e.get('sourceUserId') == uid and e.get('spellIndex') in (11, 12))])
    char._y14_mode = mode
    index = 11 if mode == 'swift' else 12
    spell = next((s for s in self.load_spells(uid) if s['index'] == index), None)
    if not spell:
        return
    for i, eff in enumerate(spell['effects']):
        self._apply_target_effect(uid, uid, eff, spell, False, i)


def _y14_initialize_phase(self, uid):
    """Install only Y14's phase passives; do not recast unrelated passives."""
    uid = self._resolve_uid(uid)
    char = self.get_char(uid)
    phase = getattr(char, 'phase', 2)
    index = {1: 8, 2: 13, 3: 17}.get(phase)
    if index:
        spell = next((s for s in self.load_spells(uid) if s['index'] == index), None)
        exists = any(e.get('sourceUserId') == uid and e.get('spellIndex') == index
                     and e.get('remainingRounds', 0) > 0 for e in self._get_effects())
        if spell and not exists and not (index == 8 and getattr(char, '_y14_substitute_used', False)):
            self._execute_spell(uid, uid, spell)
    if phase == 2 and not any(e.get('sourceUserId') == uid and e.get('spellIndex') in (11, 12)
                              for e in self._get_effects()):
        self._y14_set_mode(uid, 'swift')


def _y14_attack_profile(self, uid):
    return self._basic_attack_profile(uid)



"""Role-owned synchronous event handlers; existing branch ordering is preserved."""

def on_basic_attack_profile_1_combatengine(self, _context):
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if not self._is_y14(uid):
            return _context.finish(None)
    finally:
        pass
    return _context


def on_set_combat_hp_4_combatengine(self, _context):
    if 'base' in _context.values:
        base = _context.values['base']
    try:
        if self._is_y14(base):
            self._y14_event(base, 'damage_taken')
            if getattr(self.get_char(base), 'phase', 2) == 3:
                self._mod_counter(base, 'rings', -1, 3)
    finally:
        pass
    return _context


def on_enter_dying_or_die_1_combatengine(self, _context):
    if 'effects' in _context.values:
        effects = _context.values['effects']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if not self._is_y14(uid):
            self._set_effects(effects)
    finally:
        pass
    return _context


def on_consume_move_power_1_combatengine(self, _context):
    if 'char' in _context.values:
        char = _context.values['char']
    if 'consumed' in _context.values:
        consumed = _context.values['consumed']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if consumed > 0 and self._is_y14(uid):
            char = self.get_char(self._resolve_uid(uid))
            if getattr(char, '_y14_dash_round', None) == (self._get_state() or {}).get('round', 1):
                char._y14_dash_distance = getattr(char, '_y14_dash_distance', 0) + consumed
                if char._y14_dash_distance >= self._passive_rules(uid, 'cartridge')['dash_distance']:
                    self._y14_event(uid, 'dash')
    finally:
        if 'char' in locals():
            _context.values['char'] = char
    return _context


def on_execute_spell_3_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'index' in _context.values:
        index = _context.values['index']
    if 'reason' in _context.values:
        reason = _context.values['reason']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if self._is_y14(caster_id):
            caster_id = self._resolve_uid(caster_id)
            if target_id is not None:
                target_id = self._resolve_uid(target_id)
            reason = self._y14_preflight(caster_id, spell)
            if reason:
                return _context.finish(ActionExecutionResult(reason, False, 'spell_rejected'))
            index = spell.get('index')
            if index in (8, 13, 17):
                if any((e.get('sourceUserId') == self._resolve_uid(caster_id) and e.get('spellIndex') == index and (e.get('remainingRounds', 0) > 0) for e in self._get_effects())):
                    return _context.finish(ActionExecutionResult('被动已经初始化', False, 'spell_rejected'))
                if index == 8:
                    if getattr(self.get_char(caster_id), '_y14_substitute_used', False):
                        return _context.finish(ActionExecutionResult('残机替身已消耗', False, 'spell_rejected'))
                    spell = dict(spell, 消耗mp=0, _registration_only=True)
    finally:
        if 'caster_id' in locals():
            _context.values['caster_id'] = caster_id
        if 'e' in locals():
            _context.values['e'] = e
        if 'index' in locals():
            _context.values['index'] = index
        if 'reason' in locals():
            _context.values['reason'] = reason
        if 'spell' in locals():
            _context.values['spell'] = spell
        if 'target_id' in locals():
            _context.values['target_id'] = target_id
    return _context


def on_execute_spell_9_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    try:
        if self._is_y14(caster_id) and spell['index'] in (11, 12):
            self._set_effects([e for e in self._get_effects() if not (e.get('sourceUserId') == self._resolve_uid(caster_id) and e.get('spellIndex') in (11, 12))])
            self.get_char(caster_id)._y14_mode = 'swift' if spell['index'] == 11 else 'brave'
    finally:
        if 'e' in locals():
            _context.values['e'] = e
    return _context


def on_execute_spell_10_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'char' in _context.values:
        char = _context.values['char']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    try:
        if self._is_y14(caster_id):
            if spell['index'] in (1, 2, 3):
                self._y14_start_cooldown(caster_id)
            elif spell['index'] == 19:
                char._y14_dash_round = (self._get_state() or {}).get('round', 1)
                char._y14_dash_distance = 0
    finally:
        pass
    return _context


def on_transition_phase_1_combatengine(self, _context):
    if 'char' in _context.values:
        char = _context.values['char']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'msgs' in _context.values:
        msgs = _context.values['msgs']
    if 'new_phase' in _context.values:
        new_phase = _context.values['new_phase']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y14(uid):
            if (char.get_attr('永久移除阶段') or 0) & 1 << new_phase:
                return _context.finish(msgs)
            self._set_effects([e for e in self._get_effects() if not (e.get('sourceUserId') == self._resolve_uid(uid) and e.get('spellIndex') in (8, 11, 12, 19))])
            self._mod_counter(self._resolve_uid(uid), 'rings', -3, 3)
            char._y14_dash_round = None
            char.phase = new_phase
            self.load_spells(uid)
            self._y14_initialize_phase(uid)
            return _context.finish(msgs)
    finally:
        if 'e' in locals():
            _context.values['e'] = e
    return _context


def on_setup_battle_1_fullbattleengine(self, _context):
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y14(uid):
            self._y14_initialize_phase(uid)
    finally:
        pass
    return _context


def on_setup_battle_1_fastbattleengine(self, _context):
    if 'acts' in _context.values:
        acts = _context.values['acts']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y14(uid):
            self._y14_initialize_phase(uid)
            acts = self._get_actions()
            acts[uid] = {'主动': self._calc_main_actions(uid), '附加': 3}
            self._set_actions(acts)
    finally:
        if 'acts' in locals():
            _context.values['acts'] = acts
    return _context



def query_combatengine_reset_round_actions_1(self, _context):
    character_main = _context.values['character_main']
    entry = _context.values['entry']
    uid = _context.values['uid']
    return _context.finish(self._calc_main_actions(uid) if entry.get('isSummon') or character_main is None or self._is_y14(uid) else character_main)


def on_effect_13(self, _context):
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
        effects.append({'type': 'deathPrevention', 'sourceUserId': caster_id, 'targetUserId': caster_id, 'respawn_hp': eff.get('respawn_hp', 1), 'respawn_radius': eff.get('respawn_radius', 3), 'eject_phases': eff.get('eject_phases', []), 'once_per_transform': eff.get('once_per_transform', True), 'remainingRounds': eff.get('持续回合', 999), 'persistent': spell.get('默认延续性', 0), 'spellName': spell['name'], 'spellIndex': spell['index']})
        if is_passive_spell:
            effects[-1]['sourcePassive'] = True
        self._set_effects(effects)
        out += f'  获得残机替身（死亡时以1HP重生）\n'
    finally:
        if 'effects' in locals():
            _context.values['effects'] = effects
        if 'out' in locals():
            _context.values['out'] = out
    return _context


def on_effect_14(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'effects' in _context.values:
        effects = _context.values['effects']
    if 'existing' in _context.values:
        existing = _context.values['existing']
    if 'is_passive_spell' in _context.values:
        is_passive_spell = _context.values['is_passive_spell']
    if 'mod_delta' in _context.values:
        mod_delta = _context.values['mod_delta']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        effects = self._get_effects()
        existing = None
        for e in effects:
            if e.get('type') == 'resourceCounter' and e.get('targetUserId') == (target_id or caster_id) and (e.get('counter_type') == eff.get('counter_type', '')):
                existing = e
                break
        if existing:
            existing['max_value'] = max(existing.get('max_value', 0), eff.get('max_value', 999))
            mod_delta = eff.get('mod_delta', 0)
            if mod_delta:
                existing['current_value'] = min(existing['max_value'], existing.get('current_value', 0) + mod_delta)
        else:
            effects.append({'type': 'resourceCounter', 'counter_type': eff.get('counter_type', ''), 'sourceUserId': caster_id, 'targetUserId': target_id or caster_id, 'max_value': eff.get('max_value', 999), 'current_value': eff.get('current_value', 0), 'remainingRounds': eff.get('持续回合', 999), 'persistent': spell.get('默认延续性', 0), 'spellName': spell['name'], 'spellIndex': spell['index']})
            if is_passive_spell:
                effects[-1]['sourcePassive'] = True
        self._set_effects(effects)
        out += f"  初始化 {eff.get('counter_type', '')} 计数器 (max={eff.get('max_value', 999)})\n"
    finally:
        if 'e' in locals():
            _context.values['e'] = e
        if 'effects' in locals():
            _context.values['effects'] = effects
        if 'existing' in locals():
            _context.values['existing'] = existing
        if 'mod_delta' in locals():
            _context.values['mod_delta'] = mod_delta
        if 'out' in locals():
            _context.values['out'] = out
    return _context


def on_effect_18(self, _context):
    if 'base' in _context.values:
        base = _context.values['base']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'coord' in _context.values:
        coord = _context.values['coord']
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'il' in _context.values:
        il = _context.values['il']
    if 'landing' in _context.values:
        landing = _context.values['landing']
    if 'md' in _context.values:
        md = _context.values['md']
    if 'occupant' in _context.values:
        occupant = _context.values['occupant']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'row' in _context.values:
        row = _context.values['row']
    try:
        landing = eff['_landing']
        base = self._resolve_uid(caster_id)
        md = self._get_map()
        md['occupants'] = {coord: occupant for coord, occupant in md.get('occupants', {}).items() if self._resolve_uid(occupant) != base}
        md['occupants'][landing] = base
        il = self._get_initiative()
        for row in il:
            if self._resolve_uid(row['userId']) == base:
                row['coord'] = landing
                row['_anchor_coord'] = landing
        self._set_map(md)
        self._set_initiative(il)
        if base in getattr(self, '_summon_members', {}):
            self._set_summon_entry_fields(base, coord=landing)
        out += f'  传送至 {landing}\n'
    finally:
        if 'base' in locals():
            _context.values['base'] = base
        if 'coord' in locals():
            _context.values['coord'] = coord
        if 'il' in locals():
            _context.values['il'] = il
        if 'landing' in locals():
            _context.values['landing'] = landing
        if 'md' in locals():
            _context.values['md'] = md
        if 'occupant' in locals():
            _context.values['occupant'] = occupant
        if 'out' in locals():
            _context.values['out'] = out
        if 'row' in locals():
            _context.values['row'] = row
    return _context


def query_fullbattleengine_coc7_attack_1(self, _context):
    achar = _context.values['achar']
    atk_uid = _context.values['atk_uid']
    def_uid = _context.values['def_uid']
    return _context.finish((True, False) if self._y17_ranged(atk_uid) or (self._is_y14(atk_uid) and getattr(achar, 'phase', 2) == 1) else self._can_melee(atk_uid, def_uid))


def query_fullbattleengine_coc7_attack_3(self, _context):
    aeff = _context.values['aeff']
    atk_uid = _context.values['atk_uid']
    def_uid = _context.values['def_uid']
    return _context.finish(aeff if self._is_y14(def_uid) or self._is_y14(atk_uid) else 0)


def query_fullbattleengine_coc7_attack_4(self, _context):
    atk_uid = _context.values['atk_uid']
    def_uid = _context.values['def_uid']
    deff = _context.values['deff']
    return _context.finish(deff if self._is_y14(def_uid) or self._is_y14(atk_uid) else 0)


def query_fullbattleengine_basic_attack_1(self, _context):
    char = _context.values['char']
    e = _context.values['e']
    uid = _context.values['uid']
    return _context.finish((True, False) if self._y17_ranged(uid) or (self._is_y14(uid) and getattr(char, 'phase', 2) == 1) else self._can_melee(uid, e['userId']))


def query_fastbattleengine_fast_coc7_attack_1(self, _context):
    achar = _context.values['achar']
    atk_uid = _context.values['atk_uid']
    def_uid = _context.values['def_uid']
    return _context.finish((True, False) if self._y17_ranged(atk_uid) or (self._is_y14(atk_uid) and getattr(achar, 'phase', 2) == 1) else self._can_melee(atk_uid, def_uid))


def query_fastbattleengine_fast_basic_attack_1(self, _context):
    char = _context.values['char']
    e = _context.values['e']
    uid = _context.values['uid']
    return _context.finish((True, False) if self._is_y14(uid) and getattr(char, 'phase', 2) == 1 else self._can_melee(uid, e['userId']))


def query_fastbattleengine_fast_basic_attack_2(self, _context):
    char = _context.values['char']
    e = _context.values['e']
    uid = _context.values['uid']
    return _context.finish((True, False) if self._is_y14(uid) and getattr(char, 'phase', 2) == 1 else self._can_melee(uid, e['userId']))


def allow_enter_dying_or_die(self, _context):
    uid = _context.values.get("uid")
    e = _context.values["e"]
    effects = _context.values["effects"]
    dying_uid = _context.values.get("dying_uid")
    if self._is_y14(uid):
        char = self.get_char(uid)
        if getattr(char, 'phase', 2) != 1 or getattr(char, '_y14_substitute_used', False):
            return _context.finish(False)
        if char.get_attr('魔力', 0) < 8:
            return _context.finish(False)
        char.set_attr('魔力', char.get_attr('魔力') - 8)
        char._y14_substitute_used = True
        e['remainingRounds'] = 0
        self._set_effects(effects)
    return _context.finish(True)


def allow_on_ally_dying(self, _context):
    uid = _context.values.get("uid")
    e = _context.values["e"]
    effects = _context.values["effects"]
    dying_uid = _context.values.get("dying_uid")
    if self._is_y14(e['userId']):
        char = self.get_char(e['userId'])
        seen = getattr(char, '_y14_dying_allies', set())
        base = self._resolve_uid(dying_uid)
        if self._resolve_uid(e['userId']) == base or base in seen:
            return _context.finish(False)
        char._y14_dying_allies = set(seen) | {base}
    return _context.finish(True)


def query_execute_spell_defer_counters(self, _context):
    caster_id = _context.values['caster_id']
    return _context.finish(self._is_y14(caster_id))


ROLE_ID = 'Y14'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        ('query.query_execute_spell_defer_counters', query_execute_spell_defer_counters),
        ('query.allow_on_ally_dying', allow_on_ally_dying),
        ('query.allow_enter_dying_or_die', allow_enter_dying_or_die),
        ('query.query_fastbattleengine_fast_basic_attack_2', query_fastbattleengine_fast_basic_attack_2),
        ('query.query_fastbattleengine_fast_basic_attack_1', query_fastbattleengine_fast_basic_attack_1),
        ('query.query_fastbattleengine_fast_coc7_attack_1', query_fastbattleengine_fast_coc7_attack_1),
        ('query.query_fullbattleengine_basic_attack_1', query_fullbattleengine_basic_attack_1),
        ('query.query_fullbattleengine_coc7_attack_4', query_fullbattleengine_coc7_attack_4),
        ('query.query_fullbattleengine_coc7_attack_3', query_fullbattleengine_coc7_attack_3),
        ('query.query_fullbattleengine_coc7_attack_1', query_fullbattleengine_coc7_attack_1),
        ('effect.resolve.18', on_effect_18),
        ('effect.resolve.14', on_effect_14),
        ('effect.resolve.13', on_effect_13),
        ('query.query_combatengine_reset_round_actions_1', query_combatengine_reset_round_actions_1),
        ('CombatEngine.basic_attack_profile.1', on_basic_attack_profile_1_combatengine),
        ('CombatEngine.set_combat_hp.4', on_set_combat_hp_4_combatengine),
        ('CombatEngine.enter_dying_or_die.1', on_enter_dying_or_die_1_combatengine),
        ('CombatEngine.consume_move_power.1', on_consume_move_power_1_combatengine),
        ('CombatEngine.execute_spell.3', on_execute_spell_3_combatengine),
        ('CombatEngine.execute_spell.9', on_execute_spell_9_combatengine),
        ('CombatEngine.execute_spell.10', on_execute_spell_10_combatengine),
        ('CombatEngine.transition_phase.1', on_transition_phase_1_combatengine),
        ('FullBattleEngine.setup_battle.1', on_setup_battle_1_fullbattleengine),
        ('FastBattleEngine.setup_battle.1', on_setup_battle_1_fastbattleengine),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


def _is_y14(self, uid):
    char = self.characters.get(self._resolve_uid(uid))
    return bool(char and char.serial == 'Y14')


# Stable data entry for callers that work with one character module.
DATA = MAIZHIXIA
