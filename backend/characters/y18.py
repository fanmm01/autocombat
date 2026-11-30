ZHANGSHIYAO = {'serial': 'Y18',
 'name': '夕歌谣梦',
 'attrs': {'等级': 7,
           '体力': 9,
           '体力上限': 9,
           '魔力': 18,
           '魔力上限': 18,
           '行动力': 8,
           '敏捷': 65,
           '闪避': 66,
           '斗殴': 50,
           '力量': 45,
           '体质': 50,
           '体型': 45,
           '体格': -1,
           '外貌': 60,
           '教育': 55,
           '智力': 60,
           '意志': 75,
           '幸运': 50,
           '理智': 65,
           '状态': 60,
           '伤害贯穿': 0,
           '可反击': 1,
           '魔法少女序号': 18,
           '技艺:演唱': 75,
           '灵感': 90},
 'str_attrs': {'伤害值': '1d6+1d4'},
 'passive_rules': {'seasons': {'spring_summer_mp_discount': 1,
                               'spring_summer_extra_count': 1,
                               'spring_summer_skill_bonus': 15,
                               'summer_upkeep_mp': '1d3',
                               'summer_portal_charges': 4,
                               'summer_portal_per_round': 1,
                               'summer_portal_dr': 4,
                               'autumn_upkeep_mp': '1d4',
                               'autumn_human_dot': '1d4+1',
                               'autumn_human_floor_ratio': 0.3,
                               'autumn_human_floor_min': 4,
                               'autumn_summon_dot': '2d6',
                               'winter_upkeep_mp': '1d3',
                               'winter_burst_base_dice': '2d8+4',
                               'winter_burst_mp_ratio': 0.45,
                               'winter_burst_mp_cap': 30,
                               'winter_ally_dodge_bonus': 1,
                               'winter_ally_fail_ratio': 0.5}},
 'spells': [{'skill_id': 'Y18-S001',
             'skill_index': 1,
             'name': '四季之歌·春',
             'category': 5,
             'timing': '23',
             '消耗mp': '1d4+1',
             'effects': [{'type': 5,
                          '召唤物模板': '仙境生灵',
                          '召唤个数': '1d3',
                          '持续回合': 4,
                          '客体': 1,
                          'cooldown_rounds': 2}]},
            {'skill_id': 'Y18-S002',
             'skill_index': 2,
             'name': '四季之歌·夏',
             'category': 8,
             'timing': '2',
             '消耗mp': 6,
             'effects': [{'type': 8,
                          '作用半径': 6,
                          '客体': 13,
                          '持续回合': 5,
                          '领域中心跟随': 1,
                          '技能加减值': '斗殴+10;闪避+10;行动力+1',
                          '辅助效果': '暴击率',
                          '辅助效果值': '10',
                          '回复hp': '1d8+1',
                          '回复mp': '1d3+1',
                          '领域立即结算': 1,
                          'cooldown_rounds': 2}]},
            {'skill_id': 'Y18-S003',
             'skill_index': 3,
             'name': '四季之歌·秋',
             'category': 8,
             'timing': '2',
             '消耗mp': 7,
             'effects': [{'type': 8,
                          '作用半径': 6,
                          '客体': 13,
                          '持续回合': 3,
                          '领域中心跟随': 1,
                          '技能加减值': '斗殴+12;闪避+8;行动力+1',
                          '辅助效果': '造成伤害百分比',
                          '辅助效果值': '20',
                          'cooldown_rounds': 3},
                         {'type': 8,
                          '作用半径': 6,
                          '客体': 13,
                          '持续回合': 3,
                          '领域中心跟随': 1,
                          '辅助效果': '受到伤害百分比',
                          '辅助效果值': '15'},
                         {'type': 8,
                          '作用半径': 6,
                          '客体': 13,
                          '持续回合': 3,
                          '领域中心跟随': 1,
                          '辅助效果': '伤害成功率奖励惩罚',
                          '辅助效果值': 'b'}]},
            {'skill_id': 'Y18-S004',
             'skill_index': 4,
             'name': '四季之歌·冬',
             'category': 8,
             'timing': '2',
             '消耗mp': '1d6+1',
             'effects': [{'type': 8,
                          '作用半径': 6,
                          '客体': 45,
                          '持续回合': 3,
                          '领域中心跟随': 1,
                          '属性削减': '行动力-3;闪避-10',
                          '辅助效果': '伤害成功率奖励惩罚',
                          '辅助效果值': 'p',
                          'cooldown_rounds': 4},
                         {'type': 8,
                          '作用半径': 6,
                          '客体': 13,
                          '持续回合': 3,
                          '领域中心跟随': 1,
                          '属性削减': '闪避-8',
                          '辅助效果': '暴击率',
                          '辅助效果值': '12'},
                         {'type': 8,
                          '作用半径': 6,
                          '客体': 13,
                          '持续回合': 3,
                          '领域中心跟随': 1,
                          '辅助效果': '伤害成功率加减',
                          '辅助效果值': '8'}]}],
 'next_skill_index': 5}


from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from combat.battle_engine import chebyshev_dist, format_coord, is_footprint_valid, row_band, terrain_type

"""Existing y18 rule implementations; state remains engine-owned."""

def _begin_portal_hit(self, attacker, defender):
    rnd = (self._get_state() or {}).get('round', 1)
    for zone in self._get_effects():
        if (zone.get('portalCharges', 0) <= 0 or self._battle_team_of(attacker) == zone['sourceTeam']
                or not self._zone_covers_uid(zone, defender)):
            continue
        source = zone['sourceUserId']
        rules = self._passive_rules(source, 'seasons')
        uses = zone.get('portalUses', 0) if zone.get('portalRound') == rnd else 0
        if uses >= rules['summer_portal_per_round']:
            continue
        zone['portalUses'] = uses + 1
        zone['portalCharges'] -= 1
        zone['portalRound'] = rnd
        self._portal_hit = (attacker, self._resolve_uid(defender), zone, rules['summer_portal_dr'])
        from combat import presentation
        presentation.emit(self, 'effect', source, defender, skill_id='Y18-S002',
                          label=f"时光通道 · 剩余 {zone['portalCharges']} 次")
        self._set_effects(self._get_effects())
        break


def _portal_escape(self, attacker, defender, zone, reduction):
    if self._hp_safe(defender, 0) <= 0 or not self._in_range_of(attacker, defender, 2):
        return
    il = self._get_initiative()
    entry = self._unit_il_entry(defender, il)
    if not entry or row_band(self._get_map(), entry['team'], entry['coord']) != 'back':
        return
    origin = (self._unit_il_entry(attacker, il) or {}).get('coord')
    center = self._zone_caster_coord(zone, il)
    md = self._get_map()
    if not origin or not center or not md:
        return
    cells = (format_coord(x,y) for x in range(md['width']) for y in range(md['height']))
    valid = [cell for cell in cells if chebyshev_dist(cell, center) <= zone['radius']
             and chebyshev_dist(cell, origin) >= 3 and is_footprint_valid(md, cell, size=self._unit_size(defender))]
    if valid:
        spot = max(valid, key=lambda cell: (terrain_type(md, cell) in ('cover','leyline'), chebyshev_dist(cell, origin)))
        self._commit_unit_position(defender, spot, reason='时光通道')



"""Role-owned synchronous event handlers; existing branch ordering is preserved."""

def on_execute_spell_6_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'index' in _context.values:
        index = _context.values['index']
    if 'mp_cost' in _context.values:
        mp_cost = _context.values['mp_cost']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    try:
        if serial == 'Y18' and index == 1 and ((self._season_zone(caster_id) or {}).get('spellIndex') in (2, 3)):
            mp_cost = max(1, mp_cost)
    finally:
        if 'mp_cost' in locals():
            _context.values['mp_cost'] = mp_cost
    return _context


def on_execute_spell_7_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'index' in _context.values:
        index = _context.values['index']
    if 'previous' in _context.values:
        previous = _context.values['previous']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    try:
        if serial == 'Y18' and index > 1:
            previous = self._season_zone(caster_id)
            if previous:
                self.end_skill_effects(caster_id, previous['spellIndex'])
    finally:
        if 'previous' in locals():
            _context.values['previous'] = previous
    return _context


def on_execute_misc_effect_3_combatengine(self, _context):
    if 'aux_code' in _context.values:
        aux_code = _context.values['aux_code']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    if 'zone_entry' in _context.values:
        zone_entry = _context.values['zone_entry']
    try:
        if serial == 'Y18' and aux_code in (15, 16):
            zone_entry['seasonAttackOnly'] = True
    finally:
        pass
    return _context



ROLE_ID = 'Y18'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        ('CombatEngine.execute_spell.6', on_execute_spell_6_combatengine),
        ('CombatEngine.execute_spell.7', on_execute_spell_7_combatengine),
        ('CombatEngine.execute_misc_effect.3', on_execute_misc_effect_3_combatengine),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


# Stable data entry for callers that work with one character module.
DATA = ZHANGSHIYAO


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'仙境生灵': {'HP': 18,
 'MP': 6,
 'MOV': 9,
 'DEX': 70,
 '闪避': 50,
 '斗殴': 62,
 'skills': ['斗殴:62 1d6+2'],
 'max_simultaneous': 4,
 '可反击': 1,
 '可反应': 1}}
