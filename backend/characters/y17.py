YEZHAOMING = {'attrs': {'伤害贯穿': 1,
           '体力': 9,
           '体力上限': 9,
           '体型': 45,
           '体格': -2,
           '体质': 35,
           '力量': 30,
           '可反击': 1,
           '外貌': 55,
           '幸运': 50,
           '弓术': 61,
           '意志': 60,
           '敏捷': 80,
           '教育': 55,
           '斗殴': 28,
           '智力': 60,
           '状态': 60,
           '理智': 65,
           '等级': 6,
           '行动力': 8,
           '闪避': 85,
           '额外行动数': 0,
           '魔力': 26,
           '魔力上限': 26,
           '魔法少女序号': 17},
 'blood_ml_per_hp': 500,
 'blood_rules': {'arcana_base_blood': 100,
                 'arcana_bonus_dice': 1,
                 'arcana_substitute_ml': 500,
                 'armor_cap': 12,
                 'armor_ml': 300,
                 'armor_per_unit': 2,
                 'ball_heal': 4,
                 'ball_ml': 500,
                 'blade_damage': '1d8+2',
                 'blade_ml': 100,
                 'bow_damage': '1d8+2',
                 'bow_range': 8,
                 'cape_ml': 1000,
                 'cape_mp': 4,
                 'chain_ml': 3000,
                 'corpse_ml': 300,
                 'duration': 10,
                 'heal_max_units': 4,
                 'hp_to_ml': 200,
                 'moon_phases': [['满月', '1d12+3', True],
                                 ['亏凸月', '1d8', True],
                                 ['弦月', '1d12', False],
                                 ['残月', '1d6+4', False],
                                 ['新月', '1d16+12', False],
                                 ['蛾眉月', '8', False],
                                 ['上弦月', '5', True],
                                 ['盈凸月', '10', True]],
                 'slash_base_ml': 500,
                 'slash_extra_ml': 1000,
                 'slash_harvest_cap': 200,
                 'slash_harvest_ml_per_hp': 25,
                 'source_cap': 1000,
                 'spear_cap': 2,
                 'spear_melee': '1d8+6',
                 'spear_ml': 1000,
                 'spear_range': 8,
                 'spear_throw': '1d10+6',
                 'spear_uses': 3,
                 'war_extra_radius': 5,
                 'war_radius': 10},
 'hp_to_blood_ml': 200,
 'initial_weapon': 'bow',
 'inventory': [],
 'name': '夜诏明',
 'serial': 'Y17',
 'spells': [{'category': 4,
             'cost_blood_ml': 100,
             'effects': [{'type': 4, '客体': 1, '持续回合': 3}],
             'name': '猩红眼眸',
             'phase': 99,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y17-S001',
             'skill_index': 1},
            {'blood_kind': 'arcana',
             'category': 1,
             'cost_blood_ml': 100,
             'effects': [{'damage_mp_multiplier': 4,
                          'type': 1,
                          '伤害骰': '1d1',
                          '作用半径': 10,
                          '可反击性': 0,
                          '可贯穿性': 1,
                          '可闪避性': 1,
                          '客体': 4,
                          '射程': 10,
                          '成功率': 80}],
             'mp_cost_formula': 'max_25pct_cur_50pct',
             'name': '阿瑞卡纳律动',
             'timing': '2',
             '吟唱回合': 3,
             '消耗mp': 1,
             'skill_id': 'Y17-S002',
             'skill_index': 2},
            {'blood_kind': 'guard',
             'category': 4,
             'effects': [{'type': 4, '客体': 1, '持续回合': 10, '辅助效果': '受到伤害加值', '辅助效果值': '-1'}],
             'name': '凝血式-守',
             'timing': '3',
             '消耗mp': 1,
             'skill_id': 'Y17-S003',
             'skill_index': 3},
            {'blood_kind': 'sacrifice',
             'category': 1,
             'chant_interrupt_hp_pct': 90,
             'chant_interrupt_mp_pct': 50,
             'chant_interruptible': True,
             'effects': [{'damage_pct_caster_max_hp': 90,
                          'type': 1,
                          '伤害骰': '1d1',
                          '可反击性': 0,
                          '可贯穿性': 1,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 6,
                          '成功率': 100}],
             'name': '祭炼式-破',
             'timing': '2',
             '吟唱回合': 2,
             '消耗mp': 1,
             'skill_id': 'Y17-S004',
             'skill_index': 4},
            {'blood_kind': 'blade',
             'category': 4,
             'cost_blood_ml': 100,
             'effects': [{'type': 4, '客体': 1, '持续回合': 10}],
             'name': '凝血式-幻',
             'timing': '3',
             '消耗mp': 1,
             'skill_id': 'Y17-S005',
             'skill_index': 5},
            {'blood_kind': 'war',
             'category': 1,
             'chain_on_blood_ml': 3000,
             'cost_hp_dice': '1d8',
             'cost_mp_pct_max': 20,
             'effects': [{'type': 1,
                          '伤害骰': '2d12',
                          '作用半径': 10,
                          '可反击性': 0,
                          '可闪避性': 1,
                          '客体': 5,
                          '射程': 0,
                          '成功率': 100}],
             'name': '污血战争',
             'on_kill_heal_hp': 1,
             'on_kill_heal_san': 1,
             'timing': '2',
             '消耗mp': 1,
             '消耗san': '1d8',
             'skill_id': 'Y17-S006',
             'skill_index': 6},
            {'blood_kind': 'store',
             'category': 3,
             'cost_blood_ml': 500,
             'effects': [{'type': 3, '作用半径': 5, '回复hp': '1', '客体': 12, '射程': 5}],
             'heal_limit_not_dying': 1,
             'name': '凝血式-存',
             'timing': '23',
             '消耗mp': 2,
             '消耗san': 1,
             'skill_id': 'Y17-S007',
             'skill_index': 7},
            {'category': 4,
             'effects': [{'type': 4, '客体': 1, '持续回合': 60, '辅助效果': '飞行', '辅助效果值': '1'}],
             'name': '凝血式-浮',
             'phase': 99,
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y17-S008',
             'skill_index': 8},
            {'category': 4,
             'effects': [{'type': 4, '客体': 1, '持续回合': 1}],
             'name': '等价交换',
             'phase': 99,
             'timing': '2',
             '消耗mp': '1d8',
             'skill_id': 'Y17-S009',
             'skill_index': 9},
            {'blood_kind': 'cape',
             'category': 3,
             'cost_blood_ml': 1000,
             'effects': [{'type': 3, '回复mp': '4', '客体': 1}],
             'name': '血染披风',
             'timing': '3',
             '消耗mp': 1,
             'skill_id': 'Y17-S010',
             'skill_index': 10},
            {'blood_kind': 'slash',
             'category': 1,
             'cost_blood_ml': 500,
             'effects': [{'damage_table': 'moon_phase',
                          'type': 1,
                          '伤害骰': '1d6+4',
                          '可贯穿性': 1,
                          '客体': 4,
                          '射程': 3,
                          '成功率': 80}],
             'extra_attack_per_blood': 1000,
             'name': '血月斩击',
             'timing': '2',
             '消耗mp': '1d8',
             'skill_id': 'Y17-S011',
             'skill_index': 11},
            {'blood_kind': 'spear',
             'category': 1,
             'cost_blood_ml': 1000,
             'effects': [{'type': 4, '客体': 1}],
             'name': '血色突刺',
             'timing': '23',
             '消耗mp': 1,
             'skill_id': 'Y17-S012',
             'skill_index': 12}],
 'str_attrs': {'damage_suffix_map': {'剑': 'a', '弓术': 'b'}, 'db': '-2', '伤害值': '1d6+db', '伤害值b': '1d6+db/2'},
 '初始血液': 2000,
 'next_skill_index': 13}


from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from combat.battle_engine import ActionExecutionResult, CN_NUMS, chebyshev_dist, json, math, parse_coord, roll_dice

"""Existing y17 rule implementations; state remains engine-owned."""

def _y17_rules(self, uid):
    return json.loads(self.get_char(uid).get_str('_blood_rules') or '{}')


def _y17_flag(self, uid, name):
    return bool(self.get_char(uid).get_attr('_blood_' + name, 0))


def _y17_disabled(self, uid):
    return self._is_y17(uid) and (self._hp_safe(uid, 0) <= 0 or
        (self._y17_flag(uid, 'unconscious') and self.get_char(uid).get_attr('魔力', 0) <= 0))


def _y17_chant(self, uid):
    base = self._resolve_uid(uid)
    return next((e for e in self._get_effects() if e.get('type') == 'chanting'
        and e.get('targetUserId') == base and e.get('bloodChant')
        and e.get('remainingRounds', 0) > 0), None)


def _y17_spears(self, uid):
    return json.loads(self.get_char(uid).get_str('_blood_spears') or '[]')


def _y17_blade(self, uid):
    return next((e for e in self._get_effects() if e.get('bloodBlade')
        and e.get('targetUserId') == self._resolve_uid(uid)
        and e.get('remainingRounds', 0) > 0), None)


def _y17_attack_profile(self, uid):
    if not self._is_y17(uid):
        return None
    rules = self._y17_rules(uid)
    if self._y17_spears(uid):
        return rules['spear_melee'], 2
    blade = self._y17_blade(uid)
    if blade and blade.get('bloodForm') == 'bow':
        return rules['bow_damage'], rules['bow_range']
    if blade:
        return rules['blade_damage'], 2
    return None


def _y17_ranged(self, uid):
    blade = self._y17_blade(uid) if self._is_y17(uid) else None
    return bool(blade and blade.get('bloodForm') == 'bow' and not self._y17_spears(uid))


def _y17_note(self, uid, key, amount=1):
    """Small serializable counters, also retained by battle persistence."""
    if not self._is_y17(uid):
        return
    char = self.get_char(uid)
    counters = json.loads(char.get_str('_blood_audit') or '{}')
    counters[key] = counters.get(key, 0) + amount
    char.set_str('_blood_audit', json.dumps(counters, ensure_ascii=False))


def _y17_weapon_used(self, uid, blocked=False):
    if not self._is_y17(uid):
        return
    spears = self._y17_spears(uid)
    char = self.get_char(uid)
    if blocked:
        expected = char.get_str('_blood_spear_blockable')
        char.set_str('_blood_spear_blockable', '')
        if not expected or expected != json.dumps(spears):
            return
    else:
        char.set_str('_blood_spear_blockable', '')
    if spears:
        # A successful block damages the held spear as well as normal use.
        spears[0] -= 1
        remaining = [n for n in spears if n > 0]
        char.set_str('_blood_spears', json.dumps(remaining))
        if not blocked and spears[0] > 0:
            char.set_str('_blood_spear_blockable', json.dumps(remaining))
        self._y17_note(uid, 'spear_block_damage' if blocked else 'spear_uses')


def _reset_blood_battle_state(self, uids):
    """Reset battle-local blood ledgers and Y17's carried weapons."""
    for uid in uids:
        char = self.get_char(uid)
        char._once_consumed = set()
        char.set_attr('_blood_extracted', 0)
        char.set_attr('_blood_war_rewarded', 0)
        char.set_attr('_blood_unconscious', 0)
        char.set_attr('_blood_severe', 0)
        char.set_str('_blood_death_target', '')
        if self._is_y17(uid):
            char.set_str('_blood_spears', '[]')
            char.set_str('_blood_spear_blockable', '')
            char.set_str('_blood_audit', '{}')
            char.set_attr('储血ml', char.get_attr('_blood_initial_ml', 2000))


def _y17_options(self, args):
    options = {}
    for token in str(args or '').split():
        if '=' not in token:
            raise ValueError('参数使用 blood=毫升、units=份数、extra_mp=魔力、mode=create/throw、target=用户ID')
        key, value = token.split('=', 1)
        if key in options or key not in ('blood', 'units', 'extra_mp', 'mode', 'target', 'form', 'moon'):
            raise ValueError('未知或重复的血液技能参数')
        if key == 'target':
            if not value:
                raise ValueError('target 需要有效用户ID')
            options[key] = value
        elif key == 'form':
            if value not in ('sword', 'bow'):
                raise ValueError('form 只能为 sword 或 bow')
            options[key] = value
        elif key == 'mode':
            if value not in ('create', 'throw', 'cancel'):
                raise ValueError('mode 只能为 create、throw 或 cancel')
            options[key] = value
        else:
            if not value.isdecimal() or len(value) > 8:
                raise ValueError('投入必须为非负整数')
            options[key] = int(value)
    return options


def _y17_spell_kind(self, uid, spell):
    return spell.get('blood_kind') or self.get_char(uid).get_str(
        f"技能{CN_NUMS[spell['index']]}blood_kind")


def _y17_heal_target(self, uid, selected=None):
    candidates = self._resolve_effect_targets(uid, selected, {'客体': 13, '作用半径': 5})
    def light(u):
        char = self.get_char(u)
        hp = self._hp_safe(u, 0)
        return (char.get_attr('体力上限', 0) / 2 <= hp < char.get_attr('体力上限', 0)
            and hp > 0 and not self._is_dying(u) and not self._y17_disabled(u)
            and not char.get_attr('_blood_severe', 0))
    candidates = [u for u in candidates if light(u)]
    if selected and self._resolve_uid(selected) != self._resolve_uid(uid):
        return selected if selected in candidates else None
    if selected in candidates:
        return selected
    return min(candidates, key=lambda u: self._hp_safe(u) /
        max(1, self.get_char(u).get_attr('体力上限', 1)), default=None)


def _y17_geometry(self, uid, effect):
    origin = parse_coord(effect.get('_blood_origin', '')) or parse_coord(
        (self._unit_il_entry(uid, self._get_initiative()) or {}).get('coord', ''))
    if not origin:
        return []
    direction = effect.get('_blood_direction', (1, 0))
    norm = math.hypot(*direction) or 1
    dx, dy = direction[0] / norm, direction[1] / norm
    result = []
    for entry in self._battle_unit_entries():
        tid = entry['userId']
        if self._resolve_uid(tid) == self._resolve_uid(uid) or self._hp_safe(tid, 0) <= 0:
            continue
        point = parse_coord(entry.get('coord', ''))
        if not point:
            continue
        x, y = point[0] - origin[0], point[1] - origin[1]
        along, across = x * dx + y * dy, -x * dy + y * dx
        inside = (-5 <= x < 5 and -5 <= y < 5) if effect.get('_blood_burst') else (
            0 < along <= 10 and -5 <= across < 5)
        if inside:
            result.append(tid)
    return result


def _y17_plan(self, uid, target, spell, ai=False, roll=False):
    """Pure until roll=True: validate input, targets and all costs before commit."""
    import copy
    uid = self._resolve_uid(uid)
    char = self.get_char(uid)
    rules = self._y17_rules(uid)
    kind = self._y17_spell_kind(uid, spell)
    options = spell.get('_blood_options', {})
    allowed = {'guard': {'blood'}, 'blade': {'form'}, 'store': {'units', 'target'}, 'cape': {'units'},
        'arcana': {'mode'}, 'sacrifice': {'mode'},
        'slash': {'blood', 'moon'}, 'war': {'extra_mp'}, 'spear': {'mode'}}.get(kind, set())
    if set(options) - allowed:
        raise ValueError('该技能不接受此投入参数')
    if not kind:
        raise ValueError('该能力为场外能力')
    if self._y17_disabled(uid) or self._is_dying(uid) or not self._can_cast_active_skill(uid):
        raise ValueError('昏迷、濒死或控制状态下无法操纵血液')
    chant = self._y17_chant(uid)
    if options.get('mode') == 'cancel':
        if chant and chant['spellIndex'] == spell['index']:
            return {'cancel': chant}
        raise ValueError('没有可以取消的同名吟唱')
    if kind in ('arcana', 'sacrifice') and options:
        raise ValueError('吟唱技能仅接受 mode=cancel')
    if chant:
        if chant['spellIndex'] == spell['index'] and not options:
            return {'continue': chant}
        if kind != 'spear' and kind not in ('guard', 'blade', 'store', 'cape'):
            raise ValueError('吟唱中只能续唱或使用附加技能')
    prepared = copy.deepcopy(spell)
    prepared['blood_kind'] = kind
    hp, mp, blood = self._hp_safe(uid, 0), char.get_attr('魔力', 0), self._get_blood(uid)
    bc = hc = mc = sc = 0
    effects = prepared['effects']
    target_option = options.get('target')
    if target_option:
        if target_option not in self._ally_targets(uid, include_self=True):
            raise ValueError('治疗目标不是有效的同队角色')
        target = target_option
    if kind in ('arcana', 'sacrifice', 'slash') or (kind == 'spear' and options.get('mode') == 'throw'):
        if ai and kind == 'arcana' and target is None and self._allies_in_battle(uid, include_self=False):
            # Preflight the same direction the live command will select.
            target = self._smart_target(uid, spell)
        enemies = self._enemy_targets(uid)
        if target is not None and target not in enemies:
            raise ValueError('攻击目标已失效，未消耗资源')
        target = target if target is not None else next(iter(enemies), None)
        if not target:
            raise ValueError('没有合法攻击目标')
        ent = self._unit_il_entry(uid, self._get_initiative()) or {}
        other = self._unit_il_entry(target, self._get_initiative()) or {}
        reach = self._get_attack_range(spell_effect=effects[0])
        if kind == 'spear':
            reach = self._get_attack_range(spell_effect={'射程': rules['spear_range']})
        if chebyshev_dist(ent.get('coord', ''), other.get('coord', '')) > reach:
            raise ValueError('目标超出射程，请先移动')
    if kind == 'arcana':
        mc = max(1, mp // 2)
        effective = max(mc, math.ceil(char.get_attr('魔力上限', 26) / 4))
        bc = rules['arcana_base_blood'] + (effective - mc) * rules['arcana_substitute_ml']
        hc = max(0, math.ceil((bc - blood) / rules['arcana_substitute_ml']))
        bc = min(bc, blood)
        prepared['_actual_mp_cost'] = effective
        point = parse_coord(self._unit_il_entry(uid, self._get_initiative())['coord'])
        tp = parse_coord(self._unit_il_entry(target, self._get_initiative())['coord'])
        effects[0]['_blood_origin'] = self._unit_il_entry(uid, self._get_initiative())['coord']
        effects[0]['_blood_direction'] = [tp[0] - point[0], tp[1] - point[1]]
        effects[0]['客体'] = 135
        effects[0]['作用半径'] = 0
        bonus = rules.get('arcana_bonus_dice', 0)
        if bonus:
            effects[0]['成功率奖惩骰'] = 'b' if bonus == 1 else f'b{bonus}'
        if ai and (hc >= hp or mc >= mp):
            raise ValueError('避免反噬死亡或耗尽魔力中断吟唱')
        if ai and any(self._battle_team_of(t) == self._battle_team_of(uid)
                      for t in self._y17_geometry(uid, effects[0])):
            raise ValueError('吟唱方向存在队友')
    elif kind == 'sacrifice':
        if ai and (hp > char.get_attr('体力上限', hp) * .3 or not self._y17_rescuer(uid)):
            raise ValueError('献祭仅用于有救援队友的绝境')
        prepared['_blood_sacrifice_damage'] = max(1, char.get_attr('体力上限', hp) * 90 // 100)
        effects[0]['damage_fixed'] = prepared['_blood_sacrifice_damage']
        if roll:
            effects[0]['_blood_sacrifice_rolled'] = True
    elif kind == 'guard':
        if any(e.get('bloodGuard') and e.get('targetUserId') == uid and e.get('remainingRounds', 0) > 0
               for e in self._get_effects()):
            raise ValueError('凝血护甲仍在持续')
        bc = options.get('blood', rules['armor_ml'])
        limit = math.ceil(rules['armor_cap'] / rules.get('armor_per_unit', 1)) * rules['armor_ml']
        if bc < rules['armor_ml'] or bc % rules['armor_ml'] or bc > limit:
            raise ValueError(f'护甲投入必须为{rules["armor_ml"]}ml的整数倍，最多{limit}ml')
        if blood < rules['armor_ml'] and 'blood' not in options:
            bc, hc = 0, max(1, hp // 2)
            armor = min(rules['armor_cap'], hc * 2)
            if ai:
                raise ValueError('AI不献血防御')
        else:
            armor = min(rules['armor_cap'], bc // rules['armor_ml'] * rules.get('armor_per_unit', 1))
        prepared['_blood_armor'] = armor
    elif kind == 'blade':
        form = options.get('form', 'sword')
        if form not in ('sword', 'bow'):
            raise ValueError('未知血武器形态')
        blade = self._y17_blade(uid)
        if blade and blade.get('bloodForm', 'sword') == form:
            raise ValueError('同形态血武器仍在持续')
        bc = rules['blade_ml']
        if blood < bc:
            hc = math.ceil((bc - blood) / rules['hp_to_ml'])
            bc = blood
            if hc > hp // 2:
                raise ValueError('献血不能超过当前生命的一半')
    elif kind == 'store':
        target = self._y17_heal_target(uid, target_option or target)
        if target_option and target != target_option:
            raise ValueError('指定目标无法使用血球治疗')
        if not target:
            raise ValueError('范围内没有可以治疗的轻伤目标')
        units = options.get('units', 1)
        if not 1 <= units <= rules['heal_max_units']:
            raise ValueError('治疗一次使用1至4份血球')
        bc, mc, sc = units * rules['ball_ml'], 2, 1
        healing = units * rules.get('ball_heal', 1)
        effects[0]['回复hp'] = str(healing)
        if (units - 1) * rules.get('ball_heal', 1) >= self.get_char(target).get_attr('体力上限') - self._hp_safe(target):
            raise ValueError('投入超过目标缺失生命')
    elif kind == 'cape':
        units = options.get('units', 1)
        if units < 1 or units * rules['cape_mp'] > char.get_attr('魔力上限', mp) - mp:
            raise ValueError('换蓝投入超过实际需要')
        bc = units * rules['cape_ml']
        effects[0]['回复mp'] = str(units * rules['cape_mp'])
    elif kind == 'slash':
        blade = self._y17_blade(uid)
        if not blade or blade.get('bloodForm', 'sword') != 'sword':
            raise ValueError('血月斩击需要持有血刃')
        bc = options.get('blood', rules['slash_base_ml'])
        extra = (bc - rules['slash_base_ml']) // rules['slash_extra_ml']
        if bc < rules['slash_base_ml'] or (bc - rules['slash_base_ml']) % rules['slash_extra_ml'] or not 0 <= extra <= 2:
            raise ValueError('月斩血液投入只能为500、1500或2500ml')
        mc = roll_dice('1d8', rng=self._rng) if roll else (8 if ai else 1)
        prepared['effects'] = [copy.deepcopy(effects[0]) for _ in range(extra + 1)]
        if 'moon' in options:
            if not 1 <= options['moon'] <= len(self._y17_rules(uid)['moon_phases']):
                raise ValueError('moon 月相必须为1至8')
            for effect in prepared['effects']:
                effect['_blood_moon'] = options['moon']
    elif kind == 'war':
        extra = options.get('extra_mp', 0)
        mc = math.ceil(char.get_attr('魔力上限', 26) * .2) + extra
        hc, sc = (roll_dice('1d8', rng=self._rng), roll_dice('1d8', rng=self._rng)) if roll else (8 if ai else 1, 8 if ai else 1)
        effects[0].update(客体=135, 作用半径=rules['war_radius'] + extra * rules['war_extra_radius'], _blood_wave=True)
        prepared['_blood_chain'] = True
        prepared.pop('on_kill_heal_hp', None)
        prepared.pop('on_kill_heal_san', None)
        if not self._resolve_effect_targets(uid, target, effects[0]):
            raise ValueError('冲击范围内没有目标')
        if ai and (hp <= 8 or any(self._battle_team_of(t) == self._battle_team_of(uid)
                for t in self._resolve_effect_targets(uid, target, effects[0]))):
            raise ValueError('避免自伤死亡或波及队友')
    elif kind == 'spear':
        if options.get('mode', 'create') == 'throw':
            if not self._y17_spears(uid):
                raise ValueError('没有可投掷的血枪')
            effects[0].update(type=1, 客体=4, 射程=rules['spear_range'], 成功率=char.get_attr('弓术', 0),
                伤害骰=rules['spear_throw'], 可闪避性=1, 可反击性=0, 可贯穿性=1)
        else:
            if len(self._y17_spears(uid)) >= rules['spear_cap']:
                raise ValueError('最多持有两根血枪')
            bc = rules['spear_ml']
    else:
        raise ValueError('该能力为场外能力')
    mc = max(1, mc)
    if mc:
        mc = max(1, int(mc * self._get_buff_mp_cost_pct(uid)))
        mc = max(1, mc + self._get_buff_mp_cost_flat(uid))
    if bc > blood or mc > mp:
        raise ValueError('血液或魔力不足，未消耗资源')
    if ai and kind == 'sacrifice' and hc >= hp:
        raise ValueError('无法承担代价')
    return dict(spell=prepared, target=target, blood=bc, hp=hc, mp=mc, san=sc)


def _y17_rescuer(self, uid):
    for ally in self._ally_targets(uid, include_self=False):
        if self._hp_safe(ally, 0) <= 0 or self._y17_disabled(ally):
            continue
        char = self.get_char(ally)
        if self._has_healing_item(ally) or any(e.get('回复hp') and e.get('type') in (3, 8)
                for s in (char.spells or self.load_spells(ally)) for e in s.get('effects', [])
                if not s.get('heal_limit_not_dying')):
            return True
    return False


def _y17_preflight(self, uid, spell, ai=False, target=None):
    if not self._is_y17(uid):
        return ''
    try:
        if ai and '_blood_options' not in spell:
            spell = dict(spell, _blood_options=self._y17_ai_options(uid, spell))
        self._y17_plan(uid, target, spell, ai=ai)
        return ''
    except (ValueError, KeyError) as exc:
        return str(exc)


def _y17_execute(self, uid, target, spell):
    import copy
    uid = self._resolve_uid(uid)
    try:
        p = self._y17_plan(uid, target, spell, roll=True)
    except ValueError as exc:
        return ActionExecutionResult(str(exc), False, 'spell_rejected')
    if 'continue' in p:
        return self._y17_continue_chant(uid, p['continue'])
    if 'cancel' in p:
        return self.end_skill_effects(uid, spell['index']) + '（已付费用不返还）\n'
    spell, target = p['spell'], p['target']
    kind = spell['blood_kind']
    char = self.get_char(uid)
    self._y17_note(uid, kind + '_casts')
    for resource in ('blood', 'hp', 'mp', 'san'):
        self._y17_note(uid, kind + '_spent_' + resource, p[resource])
    # All rejection paths above are pure. From here on this action is committed.
    self._consume_blood(uid, p['blood'])
    char.set_attr('魔力', char.get_attr('魔力', 0) - p['mp'])
    char.set_attr('理智', max(0, char.get_attr('理智', 0) - p['san']))
    if p['mp']:
        self._note_inspiration_event(uid)
    out = f'{char.name} 释放【{spell["name"]}】：血液-{p["blood"]}ml MP-{p["mp"]} HP-{p["hp"]} SAN-{p["san"]}\n'
    if p['hp']:
        self._set_combat_hp(uid, self._hp_safe(uid, 0) - p['hp'])
        if self._hp_safe(uid, 0) <= 0:
            self._y17_note(uid, kind + '_cost_downed')
    if kind in ('arcana', 'sacrifice'):
        if kind == 'arcana' and p['hp']:
            # Origin was captured by the pure plan, before lethal backlash.
            spell['effects'][0]['_blood_direction'] = self._rng.choice(
                [(1,0), (1,1), (0,1), (-1,1), (-1,0), (-1,-1), (0,-1), (1,-1)])
        if kind == 'arcana' and self._hp_safe(uid, 0) <= 0:
            spell['effects'][0]['_blood_burst'] = True
            return self._y17_release(uid, target, spell, out + '反噬爆炸！\n')
        if char.get_attr('魔力', 0) == 0 and kind == 'arcana':
            char.set_attr('_blood_unconscious', 1)
            return out + '魔力耗尽，立即昏迷，吟唱中止。\n'
        effects = self._get_effects()
        chant_id = char.get_attr('_blood_chant_seq', 0) + 1
        char.set_attr('_blood_chant_seq', chant_id)
        effects.append(dict(type='chanting', bloodChant=True, bloodChantId=chant_id,
            sourceUserId=uid, targetUserId=uid, remainingRounds=spell['吟唱回合']-1,
            spellName=spell['name'], spellIndex=spell['index'], stored_spell=copy.deepcopy(spell),
            stored_target=target, interruptible=kind == 'sacrifice', persistent=0))
        self._set_effects(effects)
        self._y17_note(uid, kind + '_chant_started')
        return out + f'开始吟唱，还需{spell["吟唱回合"]-1}次主动作。\n'
    if kind == 'guard':
        self._set_effects(self._get_effects() + [dict(type='buff', bloodGuard=True,
            sourceUserId=uid, targetUserId=uid, spellName=spell['name'], spellIndex=spell['index'],
            remainingRounds=self._y17_rules(uid)['duration'], auxCode=2,
            auxType='受到伤害加值', auxVal=str(-spell['_blood_armor']), persistent=0)])
        return out + f'获得{spell["_blood_armor"]}点凝血护甲。\n'
    if kind == 'blade':
        form = spell.get('_blood_options', {}).get('form', 'sword')
        self._set_effects([e for e in self._get_effects() if not (e.get('bloodBlade')
            and e.get('targetUserId') == uid)] + [dict(type='buff', bloodBlade=True, bloodForm=form,
            sourceUserId=uid, targetUserId=uid, spellName=spell['name'], spellIndex=spell['index'],
            remainingRounds=self._y17_rules(uid)['duration'], persistent=0)])
        return out + ('凝聚血弓' if form == 'bow' else '凝聚血刃') + '（魔法武器）。\n'
    if kind == 'spear':
        spears = self._y17_spears(uid)
        if spell.get('_blood_options', {}).get('mode') == 'throw':
            spears.pop(0)
        else:
            spears.append(self._y17_rules(uid)['spear_uses'])
        char.set_str('_blood_spears', json.dumps(spears))
        if spell.get('_blood_options', {}).get('mode', 'create') == 'create':
            return out + '凝聚血枪（魔法武器，无独立行动）。\n'
    before_hp = self._hp_safe(target, 0) if kind == 'store' else 0
    result = self._y17_release(uid, target, spell, out)
    if kind == 'store':
        self._y17_note(uid, 'store_healing', max(0, self._hp_safe(target, 0) - before_hp))
    return result


def _y17_continue_chant(self, uid, chant):
    uid = self._resolve_uid(uid)
    effects = self._get_effects()
    chant_id = chant.get('bloodChantId')
    current = next((e for e in effects if e.get('bloodChant') and
        e.get('targetUserId') == uid and ((chant_id is not None and e.get('bloodChantId') == chant_id) or
         (chant_id is None and e.get('targetUserId') == uid and
          e.get('spellIndex') == chant.get('spellIndex')))), None)
    if current is None:
        return ActionExecutionResult('吟唱状态已结束，未消耗行动。', False, 'chant_missing')
    current['remainingRounds'] = max(0, int(current.get('remainingRounds', 0)) - 1)
    remaining = current['remainingRounds']
    if remaining > 0:
        self._set_effects(effects)
        return f'继续吟唱，还需{remaining}次主动作。\n'

    spell = current.get('stored_spell')
    target = current.get('stored_target')
    self._set_effects([e for e in effects if e is not current])
    if not spell or target is None:
        return ActionExecutionResult('吟唱数据缺失，未发动法术。', False, 'chant_data_missing')
    if spell.get('blood_kind') == 'sacrifice':
        ent = self._unit_il_entry(uid, self._get_initiative()) or {}
        other = self._unit_il_entry(target, self._get_initiative()) or {}
        if self._hp_safe(target, 0) <= 0 or not other or chebyshev_dist(
                ent.get('coord', ''), other.get('coord', '')) > self._get_attack_range(spell_effect=spell['effects'][0]):
            self._y17_note(uid, 'sacrifice_chant_fizzled')
            return '原目标已倒下，祭炼消散。\n'
        self.get_char(uid).set_str('_blood_death_target', target)
        self._set_effects(self._get_effects() + [dict(type='dying', targetUserId=uid,
            remainingRounds=999, dyingRounds=0, excessDamage=0)])
        self._set_combat_hp(uid, 0)
    self._y17_note(uid, spell['blood_kind'] + '_chant_completed')
    return self._y17_release(uid, target, spell, f'吟唱完成【{spell["name"]}】\n')


def _y17_release(self, uid, target, spell, out=''):
    plan = [(i, tid) for i, e in enumerate(spell['effects'])
            for tid in self._resolve_effect_targets(uid, target, e)]
    self._execute_spell_plan(uid, target, spell, plan, False, out)
    return self._spell_plan_output


def _y17_collect_hit(self, caster, target, hp_loss, spell):
    if not spell or not self._is_y17(caster) or hp_loss <= 0:
        return ''
    kind = spell.get('blood_kind')
    if kind == 'slash':
        rules = self._y17_rules(caster)
        recovered = spell.get('_blood_slash_recovered', 0)
        requested = min(hp_loss * rules.get('slash_harvest_ml_per_hp', 0),
                        max(0, rules.get('slash_harvest_cap', 0) - recovered))
        before = self._get_blood(caster)
        out = self._y17_harvest(caster, target, requested)
        spell['_blood_slash_recovered'] = recovered + self._get_blood(caster) - before
        return out
    if kind != 'arcana':
        return ''
    return self._y17_harvest(caster, target, spell['_actual_mp_cost'] * 50)


def _y17_harvest(self, caster, target, requested):
    entry = self._unit_il_entry(target, self._get_initiative())
    if not entry:
        entry = (getattr(self, '_graveyard', {}).get(self._resolve_uid(target)) or {}).get('entry')
    if not entry or entry.get('isSummon'):
        return ''
    char = self.get_char(target)
    extracted = char.get_attr('_blood_extracted', 0)
    amount = min(requested, max(0, self._y17_rules(caster)['source_cap'] - extracted))
    char.set_attr('_blood_extracted', extracted + amount)
    self._add_blood(caster, amount)
    self._y17_note(caster, 'harvested_ml', amount)
    return f'  汲取血液 +{amount}ml\n' if amount else ''


def _y17_war_kill(self, caster, target, spell):
    if not spell or spell.get('blood_kind') != 'war' or not self._is_final_dead(target):
        return ''
    char = self.get_char(target)
    if char.get_attr('_blood_war_rewarded', 0):
        return ''
    entry = self._unit_il_entry(target, self._get_initiative()) or (
        getattr(self, '_graveyard', {}).get(self._resolve_uid(target), {}).get('entry') or {})
    if not entry or entry.get('isSummon'):
        return ''
    char.set_attr('_blood_war_rewarded', 1)
    out = self._y17_harvest(caster, target, self._y17_rules(caster)['corpse_ml'])
    if self._hp_safe(caster, 0) > 0:
        # No overflow energy and no resurrection from the cost of this spell.
        cc = self.get_char(caster)
        self._set_combat_hp(caster, min(cc.get_attr('体力上限'), self._hp_safe(caster) + 1))
        cc.set_attr('理智', min(99, cc.get_attr('理智', 0) + 1))
        out += '  击杀回复1HP、1SAN。\n'
    return out


def _y17_death(self, uid):
    if not self._is_y17(uid):
        return
    self._y17_note(uid, 'deaths')
    char = self.get_char(uid)
    target = char.get_str('_blood_death_target')
    char.set_str('_blood_death_target', '')
    if target and self._hp_safe(target, 0) > 0:
        dmg = max(1, self.get_char(target).get_attr('体力上限', 0) // 10)
        text = self._apply_spell_damage(uid, target, str(dmg), 0, 0, spell_name='祭炼·死亡追加')
        self._pending_battle_events.append(text)


def _get_blood(self, uid):
    """Get current blood (ml) stored on a character."""
    char = self.get_char(uid)
    return char.get_attr('储血ml', getattr(char, '_blood_ml', 0)) or 0


def _add_blood(self, uid, amount):
    """Add blood (ml) to a character. Returns amount added."""
    if amount <= 0: return 0
    char = self.get_char(uid)
    cur = self._get_blood(uid)
    char._blood_ml = cur + amount
    char.set_attr('储血ml', cur + amount)
    return amount


def _consume_blood(self, uid, amount):
    """Consume blood (ml) from a character. Returns True if sufficient."""
    cur = self._get_blood(uid)
    if amount < 0 or cur < amount: return False
    char = self.get_char(uid)
    char._blood_ml = cur - amount
    char.set_attr('储血ml', cur - amount)
    return True


def _check_chant_interrupt(self, uid):
    """Check if uid has interruptible chanting effects. If hit, interrupt them.
    Returns list of interrupt messages."""
    msgs = []
    effects = self._get_effects()
    interrupted = False
    for e in effects:
        if e.get('type') == 'chanting' and e.get('targetUserId') == uid \
           and e.get('interruptible') and e.get('remainingRounds', 0) > 0:
            char = self.get_char(uid)
            spell_name = e.get('spellName', '')
            # Apply interrupt penalty
            hp_pct = 90 if e.get('bloodChant') else (e.get('interrupt_hp_pct', 0) or 0)
            mp_pct = 50 if e.get('bloodChant') else (e.get('interrupt_mp_pct', 0) or 0)
            e['remainingRounds'] = 0
            if e.get('bloodChant'):
                char.set_attr('_blood_severe', 1)
                self._y17_note(uid, 'sacrifice_chant_interrupted')
            if hp_pct > 0:
                cur_hp = self._get_combat_hp(uid) or 0
                hp_loss = max(1, math.ceil(cur_hp * hp_pct / 100))
                self._set_combat_hp(uid, max(0, cur_hp - hp_loss))
                msgs.append(f'{char.name} 吟唱【{spell_name}】被打断！损失 {hp_loss} HP！')
            if mp_pct > 0:
                cur_mp = char.get_attr('魔力', 0) or 0
                mp_loss = max(1, math.ceil(cur_mp * mp_pct / 100))
                char.set_attr('魔力', max(0, cur_mp - mp_loss))
                msgs.append(f'{char.name} 损失 {mp_loss} MP！')
            if not hp_pct and not mp_pct:
                msgs.append(f'{char.name} 吟唱【{spell_name}】被打断！')
            e['remainingRounds'] = 0  # Force expire
            interrupted = True
    if interrupted:
        self._set_effects(effects)
    return msgs



"""Role-owned synchronous event handlers; existing branch ordering is preserved."""

def on_set_combat_hp_2_combatengine(self, _context):
    if 'base' in _context.values:
        base = _context.values['base']
    if 'new_hp' in _context.values:
        new_hp = _context.values['new_hp']
    if 'old_hp' in _context.values:
        old_hp = _context.values['old_hp']
    if 'source_dmg' in _context.values:
        source_dmg = _context.values['source_dmg']
    try:
        if old_hp is not None and new_hp < old_hp and (source_dmg > 0) and self._is_y17(base):
            self._check_chant_interrupt(base)
    finally:
        pass
    return _context


def on_set_combat_hp_3_combatengine(self, _context):
    if 'base' in _context.values:
        base = _context.values['base']
    if 'new_hp' in _context.values:
        new_hp = _context.values['new_hp']
    if 'old_hp' in _context.values:
        old_hp = _context.values['old_hp']
    try:
        if old_hp is not None and new_hp > old_hp and (new_hp > 0) and self._is_y17(base):
            self.get_char(base).set_str('_blood_death_target', '')
    finally:
        pass
    return _context


def on_use_skill_1_combatengine(self, _context):
    if 'args' in _context.values:
        args = _context.values['args']
    if 'exc' in _context.values:
        exc = _context.values['exc']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y17(uid):
            try:
                spell = dict(spell, _blood_options=self._y17_options(args))
            except ValueError as exc:
                return _context.finish(ActionExecutionResult(str(exc), False, 'invalid_options'))
    finally:
        if 'spell' in locals():
            _context.values['spell'] = spell
    return _context


def on_additional_action_1_combatengine(self, _context):
    if 'chant' in _context.values:
        chant = _context.values['chant']
    if 'sn' in _context.values:
        sn = _context.values['sn']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y17(uid):
            chant = self._y17_chant(uid)
            if chant and chant.get('spellIndex') == sn:
                return _context.finish(ActionExecutionResult('吟唱续动需要主动作', False, 'invalid_timing', '附加'))
    finally:
        if 'chant' in locals():
            _context.values['chant'] = chant
    return _context


def on_additional_action_2_combatengine(self, _context):
    if 'exc' in _context.values:
        exc = _context.values['exc']
    if 'options' in _context.values:
        options = _context.values['options']
    if 'parts' in _context.values:
        parts = _context.values['parts']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y17(uid):
            try:
                options = self._y17_options(' '.join(parts[1:]))
            except ValueError as exc:
                return _context.finish(ActionExecutionResult(str(exc), False, 'invalid_options'))
            if options.get('mode') == 'throw':
                return _context.finish(ActionExecutionResult('投掷血枪需要主动作', False, 'invalid_timing'))
            spell = dict(spell, _blood_options=options)
    finally:
        if 'options' in locals():
            _context.values['options'] = options
        if 'spell' in locals():
            _context.values['spell'] = spell
    return _context


def on_execute_spell_2_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if self._is_y17(caster_id):
            return _context.finish(self._y17_execute(caster_id, target_id, spell))
    finally:
        pass
    return _context


def on_execute_spell_4_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'char' in _context.values:
        char = _context.values['char']
    if 'checked_mp' in _context.values:
        checked_mp = _context.values['checked_mp']
    if 'mp_cost' in _context.values:
        mp_cost = _context.values['mp_cost']
    try:
        if self._is_y17(caster_id):
            checked_mp = mp_cost
            if checked_mp > 0:
                checked_mp = max(1, int(checked_mp * self._get_buff_mp_cost_pct(caster_id)))
                checked_mp = max(1, checked_mp + self._get_buff_mp_cost_flat(caster_id))
            if char.get_attr('魔力', 0) < checked_mp:
                return _context.finish(ActionExecutionResult('魔力不足，未消耗血液或生命。', False, 'spell_rejected'))
    finally:
        if 'checked_mp' in locals():
            _context.values['checked_mp'] = checked_mp
    return _context


def on_execute_spell_11_combatengine(self, _context):
    if 'backlash' in _context.values:
        backlash = _context.values['backlash']
    if 'blood_cost' in _context.values:
        blood_cost = _context.values['blood_cost']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'char' in _context.values:
        char = _context.values['char']
    if 'cur_blood' in _context.values:
        cur_blood = _context.values['cur_blood']
    if 'cur_hp_b' in _context.values:
        cur_hp_b = _context.values['cur_hp_b']
    if 'hp_needed' in _context.values:
        hp_needed = _context.values['hp_needed']
    if 'hp_to_ml' in _context.values:
        hp_to_ml = _context.values['hp_to_ml']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'shortfall' in _context.values:
        shortfall = _context.values['shortfall']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    try:
        if self._is_y17(caster_id) and spell['index'] == 2 and (self._get_blood(caster_id) < blood_cost):
            self._consume_blood(caster_id, self._get_blood(caster_id))
            backlash = spell.get('_blood_backlash', 0)
            self._set_combat_hp(caster_id, self._hp_safe(caster_id, 0) - backlash)
            out += f'  血液不足，反噬 {backlash} HP\n'
        elif self._get_blood(caster_id) < blood_cost:
            cur_blood = self._get_blood(caster_id)
            shortfall = blood_cost - cur_blood
            hp_to_ml = getattr(char, '_hp_to_blood_ml', 200) or 200
            hp_needed = max(1, (shortfall + hp_to_ml - 1) // hp_to_ml)
            cur_hp_b = self._get_combat_hp(caster_id) or 0
            if cur_hp_b <= hp_needed:
                return _context.finish(ActionExecutionResult(f'{char.name} 血液不足且HP不足以献祭！需要 {blood_cost}ml 血液。\n', False, 'spell_rejected'))
            self._consume_blood(caster_id, cur_blood)
            self._set_combat_hp(caster_id, cur_hp_b - hp_needed)
            out += f'  血液不足，献祭 {hp_needed} HP 补足 {shortfall}ml 血液\n'
        else:
            self._consume_blood(caster_id, blood_cost)
            out += f'  消耗 {blood_cost}ml 血液\n'
    finally:
        if 'backlash' in locals():
            _context.values['backlash'] = backlash
        if 'cur_blood' in locals():
            _context.values['cur_blood'] = cur_blood
        if 'cur_hp_b' in locals():
            _context.values['cur_hp_b'] = cur_hp_b
        if 'hp_needed' in locals():
            _context.values['hp_needed'] = hp_needed
        if 'hp_to_ml' in locals():
            _context.values['hp_to_ml'] = hp_to_ml
        if 'out' in locals():
            _context.values['out'] = out
        if 'shortfall' in locals():
            _context.values['shortfall'] = shortfall
    return _context


def on_execute_spell_12_combatengine(self, _context):
    if 'burst' in _context.values:
        burst = _context.values['burst']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'plan' in _context.values:
        plan = _context.values['plan']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 't' in _context.values:
        t = _context.values['t']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if self._is_y17(caster_id) and self._hp_safe(caster_id, 0) <= 0:
            burst = dict(spell, 吟唱回合=0, effects=[dict(spell['effects'][0], 客体=135, 作用半径=5)])
            plan = [(0, t) for t in self._resolve_effect_targets(caster_id, target_id, burst['effects'][0]) if self._resolve_uid(t) != self._resolve_uid(caster_id)]
            self._execute_spell_plan(caster_id, target_id, burst, plan, False, out + '反噬爆炸！\n')
            return _context.finish(self._spell_plan_output)
    finally:
        if 'burst' in locals():
            _context.values['burst'] = burst
        if 'plan' in locals():
            _context.values['plan'] = plan
        if 't' in locals():
            _context.values['t'] = t
    return _context


def on_execute_spell_13_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'chant_entry' in _context.values:
        chant_entry = _context.values['chant_entry']
    if 'chant_rounds' in _context.values:
        chant_rounds = _context.values['chant_rounds']
    if 'copy' in _context.values:
        copy = _context.values['copy']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    try:
        if self._is_y17(caster_id):
            import copy
            chant_entry['bloodChant'] = True
            chant_entry['remainingRounds'] = max(1, chant_rounds - 1)
            chant_entry['stored_spell'] = copy.deepcopy(spell)
    finally:
        if 'copy' in locals():
            _context.values['copy'] = copy
    return _context


def on_apply_spell_damage_1_combatengine(self, _context):
    if 'm' in _context.values:
        m = _context.values['m']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if not self._is_y17(target_id):
            for m in self._check_chant_interrupt(target_id):
                out += f'  {m}\n'
    finally:
        if 'm' in locals():
            _context.values['m'] = m
        if 'out' in locals():
            _context.values['out'] = out
    return _context


def on_use_skill_1_fullbattleengine(self, _context):
    if 'args' in _context.values:
        args = _context.values['args']
    if 'exc' in _context.values:
        exc = _context.values['exc']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y17(uid):
            try:
                spell = dict(spell, _blood_options=self._y17_options(args))
            except ValueError as exc:
                return _context.finish(ActionExecutionResult(str(exc), False, 'invalid_options'))
    finally:
        if 'spell' in locals():
            _context.values['spell'] = spell
    return _context


def on_additional_action_1_fullbattleengine(self, _context):
    if 'exc' in _context.values:
        exc = _context.values['exc']
    if 'options' in _context.values:
        options = _context.values['options']
    if 'parts' in _context.values:
        parts = _context.values['parts']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if self._is_y17(uid):
            try:
                options = self._y17_options(' '.join(parts[1:]))
            except ValueError as exc:
                return _context.finish(ActionExecutionResult(str(exc), False, 'invalid_options'))
            if options.get('mode') == 'throw':
                return _context.finish(ActionExecutionResult('投掷血枪需要主动作', False, 'invalid_timing'))
            spell = dict(spell, _blood_options=options)
    finally:
        if 'options' in locals():
            _context.values['options'] = options
        if 'spell' in locals():
            _context.values['spell'] = spell
    return _context



def query_combatengine_process_command_1(self, _context):
    uid = _context.values['uid']
    return _context.finish(['弓术'] if self._is_y17(uid) else [])


def query_fullbattleengine_coc7_attack_2(self, _context):
    loser_uid = _context.values['loser_uid']
    return _context.finish([] if self._is_y17(loser_uid) else self._check_chant_interrupt(loser_uid))


def query_smart_target_has_dmg(self, _context):
    caster_id = _context.values['caster_id']
    spell = _context.values['spell']
    return _context.finish(any((e['type'] == 1 for e in spell.get('effects', []))) or (self._is_y17(caster_id) and self._y17_spell_kind(caster_id, spell) == 'spear' and ((spell.get('_blood_options') or {}).get('mode') == 'throw')))


ROLE_ID = 'Y17'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        (('query.query_smart_target_has_dmg', query_smart_target_has_dmg)),
        (('query.query_fullbattleengine_coc7_attack_2', query_fullbattleengine_coc7_attack_2)),
        (('query.query_combatengine_process_command_1', query_combatengine_process_command_1)),
        (('CombatEngine.set_combat_hp.2', on_set_combat_hp_2_combatengine)),
        (('CombatEngine.set_combat_hp.3', on_set_combat_hp_3_combatengine)),
        (('CombatEngine.use_skill.1', on_use_skill_1_combatengine)),
        (('CombatEngine.additional_action.1', on_additional_action_1_combatengine)),
        (('CombatEngine.additional_action.2', on_additional_action_2_combatengine)),
        (('CombatEngine.execute_spell.2', on_execute_spell_2_combatengine)),
        (('CombatEngine.execute_spell.4', on_execute_spell_4_combatengine)),
        (('CombatEngine.execute_spell.11', on_execute_spell_11_combatengine)),
        (('CombatEngine.execute_spell.12', on_execute_spell_12_combatengine)),
        (('CombatEngine.execute_spell.13', on_execute_spell_13_combatengine)),
        (('CombatEngine.apply_spell_damage.1', on_apply_spell_damage_1_combatengine)),
        (('FullBattleEngine.use_skill.1', on_use_skill_1_fullbattleengine)),
        (('FullBattleEngine.additional_action.1', on_additional_action_1_fullbattleengine)),
        ('effect.lifecycle.on_combatengine_end_skill_effects_effect_1', on_combatengine_end_skill_effects_effect_1),
        ('effect.lifecycle.on_combatengine_execute_spell_plan_effect_1', on_combatengine_execute_spell_plan_effect_1),
        ('effect.lifecycle.on_combatengine_tick_down_effects_impl_effect_4', on_combatengine_tick_down_effects_impl_effect_4),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


def _is_y17(self, uid):
    char = self.characters.get(self._resolve_uid(uid))
    return bool(char and char.serial == 'Y17')


def on_combatengine_end_skill_effects_effect_1(self, _context):
    if 'e' in _context.values:
        e = _context.values['e']
    if 'spell_index' in _context.values:
        spell_index = _context.values['spell_index']
    if 'uid' in _context.values:
        uid = _context.values['uid']
    try:
        if e.get('bloodChant') and e.get('sourceUserId') == self._resolve_uid(uid) and (e.get('spellIndex') == spell_index):
            self._y17_note(uid, 'chant_cancelled')
    finally:
        pass
    return _context


def on_combatengine_execute_spell_plan_effect_1(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'chain_cost' in _context.values:
        chain_cost = _context.values['chain_cost']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'i' in _context.values:
        i = _context.values['i']
    if 'plan' in _context.values:
        plan = _context.values['plan']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 't' in _context.values:
        t = _context.values['t']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    if 'wave' in _context.values:
        wave = _context.values['wave']
    try:
        if spell.get('_blood_chain') and self._hp_safe(caster_id, 0) > 0:
            chain_cost = self._y17_rules(caster_id)['chain_ml']
            if self._get_blood(caster_id) >= chain_cost:
                wave = [(i, t) for i, e in enumerate(spell['effects']) for t in self._resolve_effect_targets(caster_id, target_id, e)]
                if wave:
                    self._consume_blood(caster_id, chain_cost)
                    spell['_chains'] = spell.get('_chains', 0) + 1
                    self._y17_note(caster_id, 'war_chain_spent_blood', chain_cost)
                    self._spell_plan_output += f'  消耗{chain_cost}ml血液，污血冲击再次发动！\n'
                    plan = wave
                    _context.control = 'continue'
                    return _context
    finally:
        if 'chain_cost' in locals():
            _context.values['chain_cost'] = chain_cost
        if 'e' in locals():
            _context.values['e'] = e
        if 'i' in locals():
            _context.values['i'] = i
        if 'plan' in locals():
            _context.values['plan'] = plan
        if 't' in locals():
            _context.values['t'] = t
        if 'wave' in locals():
            _context.values['wave'] = wave
    return _context


def on_combatengine_tick_down_effects_impl_effect_4(self, _context):
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'new_effects' in _context.values:
        new_effects = _context.values['new_effects']
    try:
        if eff.get('bloodChant'):
            if self._hp_safe(eff.get('sourceUserId'), 0) > 0 and eff.get('remainingRounds', 0) > 0:
                new_effects.append(eff)
            _context.control = 'continue'
            return _context
    finally:
        pass
    return _context


# Stable data entry for callers that work with one character module.
DATA = YEZHAOMING


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'血液长枪': {'APP': 1,
 'CON': 30,
 'DEX': 1,
 'EDU': 0,
 'HP': 8,
 'INT': 1,
 'MOV': 3,
 'MP': 0,
 'POW': 1,
 'SAN': 0,
 'SIZ': 15,
 'STR': 30,
 'max_simultaneous': 10,
 'max_total_spawned': None,
 'skills': ['斗殴:70 1d8+6'],
 '不可指定': 1,
 '可反击': 0,
 '可反应': 0,
 '可格挡': 0,
 '闪避': 0,
 '额外行动数': 0}}
