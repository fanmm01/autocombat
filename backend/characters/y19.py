MULUO_FENQIU = {'serial': 'Y19',
 'name': '木落-焚秋',
 'attrs': {'等级': 6,
           '体力': 11,
           '体力上限': 11,
           '魔力': 18,
           '魔力上限': 18,
           '行动力': 8,
           '敏捷': 80,
           '闪避': 80,
           '斗殴': 75,
           '力量': 75,
           '体质': 55,
           '体型': 65,
           '体格': 1,
           '外貌': 30,
           '教育': 50,
           '智力': 75,
           '意志': 75,
           '幸运': 30,
           '理智': 50,
           '状态': 60,
           '伤害贯穿': 1,
           '可反击': 1,
           '魔法少女序号': 19,
           '剑': 78},
 'str_attrs': {'伤害值': '2d6+2+db', 'db': '1d4'},
 'passive_rules': {'burn_autumn': {'mark_cap': 4.0,
                                   'blade_mark_gain': 0.5,
                                   'spear_mark_gain': 1.0,
                                   'bloom_mp_reset_ratio': 0.4,
                                   'bloom_mp_reset_min': 12,
                                   'bloom_upkeep_mp': '1d3',
                                   'bloom_self_base_mult': 1.15,
                                   'bloom_self_mark_mult': 0.15,
                                   'bloom_self_vuln_pct': 25,
                                   'bloom_ally_dmg_pct': 35,
                                   'bloom_ally_vuln_pct': 15,
                                   'bloom_enemy_hp_threshold': 20,
                                   'bloom_enemy_pct': 0.06,
                                   'bloom_enemy_small_dice': '1d3',
                                   'bloom_self_pct': 0.03,
                                   'bloom_self_floor_ratio': 0.15,
                                   'bloom_self_floor_min': 5,
                                   'bloom_summon_dice': '1d6',
                                   'sunset_min_mark': 2,
                                   'sunset_self_hp_ratio': 0.1,
                                   'sunset_heal_cap_ratio': 0.25,
                                   'sunset_exec_hp_ratio': 0.1,
                                   'sunset_exec_hp_min': 6,
                                   'sunset_stalk_base_pct': 0.12,
                                   'sunset_stalk_mark_pct': 0.04,
                                   'sunset_stalk_cap_ratio': 0.4,
                                   'sunset_burst_base_dice': '3d6+4',
                                   'sunset_burst_mp_ratio': 0.35,
                                   'sunset_burst_mp_cap': 24}},
 'spells': [{'skill_id': 'Y19-S001',
             'skill_index': 1,
             'name': '落叶的尖锐',
             'category': 5,
             'timing': '23',
             '消耗mp': '1d6',
             'effects': [{'type': 5, '召唤物模板': '锋叶魔物', '召唤个数': 1, '持续回合': 3, '客体': 1, 'cooldown_rounds': 2}]},
            {'skill_id': 'Y19-S002',
             'skill_index': 2,
             'name': '秋风矛',
             'category': 1,
             'timing': '2',
             '消耗mp': '1d4+1',
             'effects': [{'type': 1,
                          '射程': 6,
                          '伤害骰': '2d6+2+db',
                          '成功率': 78,
                          '成功率奖惩骰': 'b',
                          '可闪避性': 1,
                          '可反击性': 1,
                          '可贯穿性': 1,
                          '客体': 4},
                         {'type': 1,
                          '射程': 6,
                          '伤害骰': '2d6+2+db',
                          '成功率': 78,
                          '成功率奖惩骰': 'b',
                          '可闪避性': 1,
                          '可反击性': 1,
                          '可贯穿性': 1,
                          '客体': 4}]},
            {'skill_id': 'Y19-S003',
             'skill_index': 3,
             'name': '而彼落叶，将最后再绽放一次',
             'category': 8,
             'timing': '2',
             '消耗mp': 6,
             'effects': [{'type': 8,
                          '作用半径': 6,
                          '客体': 1,
                          '持续回合': 5,
                          '领域中心跟随': 1,
                          '技能加减值': '剑+15;斗殴+15;行动力+3',
                          '辅助效果': '受到伤害百分比',
                          '辅助效果值': '25',
                          'cooldown_rounds': 6},
                         {'type': 8,
                          '作用半径': 6,
                          '客体': 3,
                          '持续回合': 5,
                          '领域中心跟随': 1,
                          '辅助效果': '造成伤害百分比',
                          '辅助效果值': '35'},
                         {'type': 8,
                          '作用半径': 6,
                          '客体': 3,
                          '持续回合': 5,
                          '领域中心跟随': 1,
                          '辅助效果': '受到伤害百分比',
                          '辅助效果值': '15'}]},
            {'skill_id': 'Y19-S004',
             'skill_index': 4,
             'name': '在绚丽的秋日夕阳下',
             'category': 1,
             'timing': '2',
             '消耗mp': 1,
             'effects': [{'type': 1, '客体': 1, '作用半径': 8, '伤害骰': '3d6+4'}],
             '_once_per_battle': True}],
 'next_skill_index': 5}


from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from combat.battle_engine import chebyshev_dist, format_coord, is_footprint_valid, parse_coord, roll_dice

"""Existing y19 rule implementations; state remains engine-owned."""

def _spear_landing(self, uid, target):
    if not target or not self._in_range_of(uid, target, 6):
        return None
    il = self._get_initiative()
    origin = (self._unit_il_entry(uid, il) or {}).get('coord')
    end = (self._unit_il_entry(target, il) or {}).get('coord')
    if not origin or not end or self._battle_team_of(target) == self._battle_team_of(uid):
        return None
    if chebyshev_dist(origin, end) == 1:
        return origin
    col, row = parse_coord(end)
    md = self._get_map()
    spots = [format_coord(x, y) for x in range(max(0,col-1), min(md['width'],col+2))
             for y in range(max(0,row-1), min(md['height'],row+2)) if (x,y) != (col,row)]
    return min((s for s in spots if is_footprint_valid(md, s, size=self._unit_size(uid))),
               key=lambda s: chebyshev_dist(origin, s), default=None)


def _leaf_marks(self, uid):
    return int(self.get_char(self._resolve_uid(uid)).get_attr('leaf_marks', 0))


def _leaf_hit(self, source, target, gain, rules):
    if self._battle_team_of(source) == self._battle_team_of(target):
        return
    char = self.get_char(self._resolve_uid(target))
    char.set_attr('leaf_marks', min(rules['mark_cap'], char.get_attr('leaf_marks', 0) + gain))


def _sunset_round_start(self, rnd):
    sunsets = self.get_json('sunset_casts', {})
    for uid, cast in list(sunsets.items()):
        if cast['lastRound'] >= rnd:
            continue
        cast['lastRound'] = rnd
        r = cast['rules']
        burst = rnd - cast['start'] >= 3
        if burst:
            damage = roll_dice(r['sunset_burst_base_dice'], rng=self._rng) + min(r['sunset_burst_mp_cap'],
                        int(cast['spent'] * r['sunset_burst_mp_ratio']))
            del sunsets[uid]
        self.set_json('sunset_casts', sunsets)
        caster_entry = self._unit_il_entry(uid, self._get_initiative()) or {}
        center = cast['center'] if burst else caster_entry.get('coord', cast['center'])
        from combat import presentation
        presentation.emit(self, 'sunset', uid, coord=center, radius=8, value=rnd - cast['start'],
                          skill_id='Y19-S004', action_id=cast.get('presentation_action_id'),
                          change='burst' if burst else 'hunt')
        for entry in self._season_targets(center, 8):
            tid = entry['userId']
            if burst:
                if getattr(self, 'autochess_mode', False) and entry['team'] == cast['team']:
                    continue
            else:
                marks = self._leaf_marks(tid)
                if entry['team'] == cast['team'] or not marks:
                    continue
                hp = self._hp_safe(tid)
                maximum = self.get_char(tid).get_attr('体力上限', hp)
                damage = hp if hp <= max(r['sunset_exec_hp_min'], int(maximum*r['sunset_exec_hp_ratio'])) else min(
                    int(maximum*r['sunset_stalk_cap_ratio']),
                    int(hp*(r['sunset_stalk_base_pct'] + marks*r['sunset_stalk_mark_pct'])) + roll_dice('1d6', rng=self._rng))
            if not burst:
                presentation.emit(self, 'sunset', uid, tid, coord=center, skill_id='Y19-S004',
                                  action_id=cast.get('presentation_action_id'),
                                  change='execute' if damage >= self._hp_safe(tid) else 'marked')
            with presentation.resume_action(self, cast.get('presentation_action_id'), 'Y19-S004'):
                self._season_damage(uid, tid, damage, execute=not burst and damage >= self._hp_safe(tid))
        if burst and self._unit_il_entry(uid, self._get_initiative()):
            before = self._get_combat_hp(uid)
            # Untransform briefly restores HP as an implementation detail of final cleanup.
            with presentation.suspend(self):
                self.process_command(uid, '.unh')
                self._init_combat_hp(uid, 0)
            if before and before > 0:
                with presentation.resume_action(self, cast.get('presentation_action_id'), 'Y19-S004'):
                    presentation.emit(self, 'resource', uid, resource='hp', before=before, after=0)
                    presentation.emit(self, 'defeat', uid)
            self._set_effects([e for e in self._get_effects()
                               if not (e.get('type') == 'dying' and e.get('targetUserId') == uid)])
            self._remove_summons_of_owner(uid)



"""Role-owned synchronous event handlers; existing branch ordering is preserved."""

def on_apply_autochess_damage_mods_1_combatengine(self, _context):
    if 'attacker_uid' in _context.values:
        attacker_uid = _context.values['attacker_uid']
    if 'defender_uid' in _context.values:
        defender_uid = _context.values['defender_uid']
    if 'dmg_val' in _context.values:
        dmg_val = _context.values['dmg_val']
    if 'rules' in _context.values:
        rules = _context.values['rules']
    try:
        if attacker_uid and getattr(self.get_char(attacker_uid), 'serial', '') == 'Y19' and self._season_zone(attacker_uid):
            rules = self._passive_rules(attacker_uid, 'burn_autumn')
            dmg_val = round(dmg_val * (rules['bloom_self_base_mult'] + rules['bloom_self_mark_mult'] * self._leaf_marks(defender_uid)), 8)
    finally:
        if 'dmg_val' in locals():
            _context.values['dmg_val'] = dmg_val
        if 'rules' in locals():
            _context.values['rules'] = rules
    return _context


def on_setup_battle_board_1_combatengine(self, _context):
    if 'fighter' in _context.values:
        fighter = _context.values['fighter']
    try:
        if fighter.serial == 'Y19':
            fighter.phase = 1
    finally:
        pass
    return _context


def on_set_combat_hp_1_combatengine(self, _context):
    if 'base' in _context.values:
        base = _context.values['base']
    if 'cast' in _context.values:
        cast = _context.values['cast']
    if 'hp' in _context.values:
        hp = _context.values['hp']
    if 'new_hp' in _context.values:
        new_hp = _context.values['new_hp']
    if 'old_hp' in _context.values:
        old_hp = _context.values['old_hp']
    try:
        if old_hp is not None and hp > old_hp and (getattr(self.get_char(base), 'serial', '') == 'Y19'):
            cast = self.get_json('sunset_casts', {}).get(base)
            if cast:
                new_hp = min(new_hp, int(self.get_char(base).get_attr('体力上限') * cast['rules']['sunset_heal_cap_ratio']))
    finally:
        if 'cast' in locals():
            _context.values['cast'] = cast
        if 'new_hp' in locals():
            _context.values['new_hp'] = new_hp
    return _context


def on_execute_spell_5_combatengine(self, _context):
    if 'index' in _context.values:
        index = _context.values['index']
    if 'mp_cost' in _context.values:
        mp_cost = _context.values['mp_cost']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    try:
        if serial == 'Y19' and index == 1:
            mp_cost = min(6, max(1, mp_cost))
    finally:
        if 'mp_cost' in locals():
            _context.values['mp_cost'] = mp_cost
    return _context


def on_execute_spell_8_combatengine(self, _context):
    if '_' in _context.values:
        _ = _context.values['_']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'casts' in _context.values:
        casts = _context.values['casts']
    if 'char' in _context.values:
        char = _context.values['char']
    if 'entry' in _context.values:
        entry = _context.values['entry']
    if 'index' in _context.values:
        index = _context.values['index']
    if 'mp_cost' in _context.values:
        mp_cost = _context.values['mp_cost']
    if 'once_key' in _context.values:
        once_key = _context.values['once_key']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'r' in _context.values:
        r = _context.values['r']
    if 'remaining' in _context.values:
        remaining = _context.values['remaining']
    if 'rnd' in _context.values:
        rnd = _context.values['rnd']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'summon_plan' in _context.values:
        summon_plan = _context.values['summon_plan']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if serial == 'Y19':
            r = self._passive_rules(caster_id, 'burn_autumn')
            if index == 1:
                remaining, _ = self._get_summon_quota(caster_id, '锋叶魔物')
                summon_plan[0] = min(mp_cost, remaining, 6)
                summon_plan['_requested'][0] = mp_cost
            elif index == 2:
                self._commit_unit_position(caster_id, self._spear_landing(caster_id, target_id), reason='秋风矛')
            elif index == 3:
                char.phase = 2
                char.set_attr('魔力', max(r['bloom_mp_reset_min'], int(char.get_attr('魔力上限') * r['bloom_mp_reset_ratio'])))
            elif index == 4:
                rnd = (self._get_state() or {}).get('round', 1)
                entry = self._unit_il_entry(caster_id, self._get_initiative())
                casts = self.get_json('sunset_casts', {})
                casts[caster_id] = dict(start=rnd, lastRound=rnd, center=entry['coord'], team=entry['team'], spent=char.get_attr('魔力'), rules=r)
                from combat import presentation
                current = presentation.recording(self)
                if current and current.action:
                    casts[caster_id]['presentation_action_id'] = current.action['action_id']
                    presentation.emit(self, 'sunset', caster_id, coord=entry['coord'], radius=8,
                                      change='prepare', value=casts[caster_id]['spent'])
                self.set_json('sunset_casts', casts)
                char.set_attr('魔力', 0)
                self._set_combat_hp(caster_id, min(self._hp_safe(caster_id), max(1, int(char.get_attr('体力上限') * r['sunset_self_hp_ratio']))), bypass_conversion=True)
                self._revive_use_ledger.add(once_key)
                char._once_consumed = getattr(char, '_once_consumed', set()) | {spell['name']}
                return _context.finish(out + '夕阳追猎开始')
    finally:
        if '_' in locals():
            _context.values['_'] = _
        if 'casts' in locals():
            _context.values['casts'] = casts
        if 'entry' in locals():
            _context.values['entry'] = entry
        if 'r' in locals():
            _context.values['r'] = r
        if 'remaining' in locals():
            _context.values['remaining'] = remaining
        if 'rnd' in locals():
            _context.values['rnd'] = rnd
    return _context


def on_execute_misc_effect_2_combatengine(self, _context):
    if 'aux_code' in _context.values:
        aux_code = _context.values['aux_code']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'of' in _context.values:
        of = _context.values['of']
    if 'rule' in _context.values:
        rule = _context.values['rule']
    if 'rules' in _context.values:
        rules = _context.values['rules']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'zone_entry' in _context.values:
        zone_entry = _context.values['zone_entry']
    try:
        if serial == 'Y19' and spell['index'] == 3 and (aux_code in (1, 3)):
            rules = self._passive_rules(caster_id, 'burn_autumn')
            rule = 'bloom_self_vuln_pct' if str(of) == '1' else 'bloom_ally_dmg_pct' if aux_code == 3 else 'bloom_ally_vuln_pct'
            zone_entry['auxVal'] = str(rules[rule])
    finally:
        if 'rule' in locals():
            _context.values['rule'] = rule
        if 'rules' in locals():
            _context.values['rules'] = rules
    return _context


def on_apply_spell_damage_2_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'rules' in _context.values:
        rules = _context.values['rules']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'spell_name' in _context.values:
        spell_name = _context.values['spell_name']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if spell_name == '秋风矛' and getattr(self.get_char(caster_id), 'serial', '') == 'Y19':
            rules = self._passive_rules(caster_id, 'burn_autumn')
            self._leaf_hit(caster_id, target_id, rules['spear_mark_gain'], rules)
            if spell is not None and (not spell.get('_spear_healed')) and (self._hp_safe(caster_id, 0) > 0):
                spell['_spear_healed'] = True
                self._apply_hp_heal_amount(caster_id, roll_dice('1d8+2', rng=self._rng), allow_dying=False, healer_uid=caster_id)
    finally:
        if 'rules' in locals():
            _context.values['rules'] = rules
    return _context



def query_check_con_save_bloom(self, _context):
    char = _context.values['char']
    uid = _context.values['uid']
    return _context.finish(getattr(char, 'serial', '') == 'Y19' and self._season_zone(uid))


ROLE_ID = 'Y19'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        ('query.query_check_con_save_bloom', query_check_con_save_bloom),
        ('CombatEngine.apply_autochess_damage_mods.1', on_apply_autochess_damage_mods_1_combatengine),
        ('CombatEngine.setup_battle_board.1', on_setup_battle_board_1_combatengine),
        ('CombatEngine.set_combat_hp.1', on_set_combat_hp_1_combatengine),
        ('CombatEngine.execute_spell.5', on_execute_spell_5_combatengine),
        ('CombatEngine.execute_spell.8', on_execute_spell_8_combatengine),
        ('CombatEngine.execute_misc_effect.2', on_execute_misc_effect_2_combatengine),
        ('CombatEngine.apply_spell_damage.2', on_apply_spell_damage_2_combatengine),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


# Stable data entry for callers that work with one character module.
DATA = MULUO_FENQIU


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'锋叶魔物': {'HP': 10,
 'MP': 0,
 'MOV': 8,
 'DEX': 70,
 '闪避': 40,
 '斗殴': 55,
 'skills': ['斗殴:55 1d6+1'],
 'max_simultaneous': 8,
 '可反击': 1,
 '可反应': 1}}
