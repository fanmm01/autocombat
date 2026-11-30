from typing import TYPE_CHECKING, Any
if TYPE_CHECKING:
    _SUMMON_TEMPLATES: Any = None
    _summon_skill_mp_cost: Any = None
    success_rank: Any = None

SIRUITIKA = {'attrs': {'不可指定': 1,
           '伤害贯穿': 0,
           '体力': 8,
           '体力上限': 8,
           '体型': 50,
           '体格': 0,
           '体质': 45,
           '力量': 40,
           '召唤物HP单独显示': 1,
           '可反击': 1,
           '可格挡': 1,
           '外貌': 60,
           '幸运': 50,
           '意志': 60,
           '敏捷': 75,
           '教育': 60,
           '斗殴': 45,
           '智力': 65,
           '格挡': 85,
           '状态': 60,
           '理智': 60,
           '等级': 12,
           '行动力': 8,
           '闪避': 80,
           '额外行动数': 0,
           '魔力': 18,
           '魔力上限': 18,
           '魔法少女序号': 12},
 'inventory': [],
 'name': '斯瑞提卡',
 'serial': 'Y12',
 'spells': [{'category': 4,
             'effects': [{'type': 4, '客体': 5, '持续回合': 2, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'p'}],
             'name': '空间扭曲',
             'timing': '2',
             '消耗mp': 3,
             'skill_id': 'Y12-S001',
             'skill_index': 1},
            {'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '1d6+3',
                          '可反击性': 0,
                          '可贯穿性': 0,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 5,
                          '成功率': 75}],
             'name': '空间压缩',
             'timing': '2',
             '消耗mp': 3,
             'skill_id': 'Y12-S002',
             'skill_index': 2},
            {'category': 4,
             'effects': [{'type': 4, '客体': 13, '持续回合': 2, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'}],
             'name': '空间扩张',
             'timing': '2',
             '消耗mp': 3,
             'skill_id': 'Y12-S003',
             'skill_index': 3},
            {'category': 5,
             'effects': [{'cooldown_rounds': 2, 'type': 5, '召唤个数': 1, '召唤物模板': '随机召唤物', '客体': 1, '持续回合': 99}],
             'name': '空间引入',
             'timing': '2',
             '消耗mp': 8,
             'skill_id': 'Y12-S004',
             'skill_index': 4}],
 'str_attrs': {'block_redirect': '三合一', '伤害值': '1d3+1d4'},
 'next_skill_index': 5}








def _random_summon_candidates(self, owner, template):
    used = self._summoned_once.get(owner, set()) if template.get('unique_per_caster') else set()
    return [name for name in template.get('options', []) if name not in used
            and self._get_summon_template(name)
            and self._get_summon_quota(owner, name)[0] != 0]


def _check_trinity_merge(self):
    """Generic summon merge: summons with same merge_group merge when only one survives."""
    tmpls = getattr(self, '_summon_templates_snapshot', _SUMMON_TEMPLATES)
    if tmpls is None:
        from catalog.characters_data import SUMMON_TEMPLATES as tmpls
    if tmpls is None:
        return
    il = self._get_initiative()
    summons = [e for e in il if e.get("isSummon")]
    # Group summons by merge_group
    groups = {}
    for s in summons:
        tmpl = tmpls.get(s.get("name", ""), {})
        mg = tmpl.get("merge_group", "")
        if not mg: continue
        key = (self._resolve_uid(s.get('ownerId', '')), mg)
        if key not in groups:
            groups[key] = []
        groups[key].append(s)
    for (owner_id, mg), members in groups.items():
        alive = [m for m in members if (self._get_combat_hp(m["userId"]) or 0) > 0]
        if len(alive) != 1: continue
        # Require all templates in this merge_group to have been summoned
        all_templates = {name for name, t in tmpls.items()
                         if not t.get('_meta') and t.get('merge_group') == mg}
        owner_id = members[0].get('ownerId', '')
        summoned = getattr(self, '_summoned_templates', {}).get(owner_id, {}).get(mg, set())
        if not all_templates or not all_templates.issubset(summoned):
            continue
        # Ensure merge happens at most once per owner per merge_group
        merge_key = mg + '_merged'
        st_owner = getattr(self, '_summoned_templates', {}).get(owner_id, {})
        if st_owner.get(merge_key):
            continue
        st_owner[merge_key] = True
        merged = alive[0]
        # Look up merge_result template from characters_data
        member_tmpl = tmpls.get(members[0].get("name", ""), {})
        result_name = member_tmpl.get("merge_result", "")
        result_tmpl = tmpls.get(result_name, {})
        if not result_tmpl:
            continue
        # Y12-05: remove survivor-specific character/effect state.
        uid = merged['userId']
        char = self.get_char(uid)
        char.attrs.clear()
        char.str_attrs.clear()
        char._once_consumed = set()
        char._round_consumed = set()
        char.spells = list(result_tmpl.get('spells', []))
        display_name = f'{self.get_char(owner_id).name} 的 {result_name}'
        char.name = display_name
        for key, value in result_tmpl.items():
            if isinstance(value, (int, float)):
                char.set_attr(key, value)
        char.set_attr('体力上限', result_tmpl['HP'])
        char.set_attr('魔力', result_tmpl.get('MP', 0))
        char.set_attr('魔力上限', result_tmpl.get('MP', 0))
        self._set_effects([e for e in self._get_effects() if e.get('targetUserId') != uid])
        # Apply full stats from merge_result template
        merged["name"] = result_name
        merged['displayName'] = display_name
        merged['ignore_unreactable_block'] = result_tmpl.get('ignore_unreactable_block', 0)
        merged["_merged"] = True
        trinity_hp = result_tmpl.get("HP", 200)
        if getattr(self, 'autochess_mode', False):
            trinity_hp = max(1, int(round(trinity_hp * self._autochess_summon_hp_mult(owner_id))))
            char.set_attr('体力上限', trinity_hp)
            char.set_attr('体力', trinity_hp)
        self._set_combat_hp(merged["userId"], trinity_hp)
        merged["dex"] = result_tmpl.get("DEX", 50)
        merged['initRank'] = success_rank(merged.get('initRoll', 50), merged['dex'])
        merged["flying"] = result_tmpl.get("flying", False)
        merged["react_dodge_w"] = result_tmpl.get("react_dodge", 50)
        merged["react_counter_w"] = result_tmpl.get("react_counter", 50)
        merged["react_block_w"] = result_tmpl.get("react_block", 0)
        trinity_sb = self._autochess_scale_shield_block(owner_id, result_tmpl.get("shield_block", 0))
        merged["shield_block"] = trinity_sb
        merged["shield_block_hp"] = trinity_sb
        merged["shield_block_rate"] = result_tmpl.get("shield_block_rate", 0.70)
        # Parse skills from merge_result template
        skills_raw = result_tmpl.get("skills", [])
        parsed = []
        for sk_raw in skills_raw:
            if isinstance(sk_raw, dict):
                parsed.append({
                    "name": sk_raw.get("name", ""),
                    "val": sk_raw.get("val", 50),
                    "dice": sk_raw.get("dice", "1d4"),
                    "hits": sk_raw.get("hits", 1),
                    "on_whiff_aoe_dmg": sk_raw.get("on_whiff_aoe_dmg", ""),
                    "on_whiff_mp_cost": sk_raw.get("on_whiff_mp_cost", 0),
                    "mp_cost": _summon_skill_mp_cost(sk_raw),
                })
            else:
                parts = str(sk_raw).split(); nv = parts[0].split(":")
                parsed.append({"name":nv[0],"val":int(nv[1]) if len(nv)>1 else 50,"dice":parts[1] if len(parts)>1 else "1d4",
                               "hits":1,"on_whiff_aoe_dmg":"","on_whiff_mp_cost":0})
        parsed = [dict(sk, mp_cost=_summon_skill_mp_cost(sk)) for sk in parsed]
        if getattr(self, 'autochess_mode', False):
            sk_bonus = self._autochess_summon_skill_bonus(owner_id)
            if sk_bonus:
                parsed = [
                    dict(sk, val=int(sk.get('val', 50)) + sk_bonus)
                    if sk.get('skill_type', 'attack') == 'attack' else sk
                    for sk in parsed
                ]
        merged["skills"] = parsed
        if parsed:
            merged["skill_name"] = parsed[0]["name"]
            merged["skill_val"] = parsed[0]["val"]
            merged["dmg_dice"] = parsed[0]["dice"]
        merged["zone_skills"] = [sk for sk in parsed if sk.get("skill_type") == "zone_heal"]
        merged["zone_cooldown"] = 0
        merged["summon_mp"] = result_tmpl.get("MP", 0)
        group_key = self._summon_group_key(merged['userId'])
        group = self._summon_groups.setdefault(group_key, {
            'members': [], 'template_name': result_name, 'ownerId': owner_id,
            'representative_uid': merged['userId'],
        })
        group['template_name'] = result_name
        group['ownerId'] = owner_id
        group['representative_uid'] = merged['userId']
        if merged['userId'] not in group.setdefault('members', []):
            group['members'].append(merged['userId'])
        group['initiative_entry'] = dict(merged)
        data = self._summon_members.setdefault(merged['userId'], {})
        data.clear()
        data.update(userId=uid, ownerId=owner_id, coord=merged['coord'], team=merged['team'],
                    display_name=display_name, name=result_name, skills=parsed, dex=merged['dex'],
                    flying=result_tmpl.get('flying', False), ignited=False,
                    ignite_dmg_dice='', ignite_tick_dmg=0,
                    summon_mp=result_tmpl.get('MP', 0),
                    shield_block=trinity_sb,
                    shield_block_hp=trinity_sb,
                    ignore_unreactable_block=result_tmpl.get('ignore_unreactable_block', 0),
                    summonGroupKey=group_key)
        self._register_summon_member_state(merged['userId'], result_tmpl, owner_id)
        # Update action count
        # Set character attrs needed for main-action formula
        merged_char = self.get_char(merged["userId"])
        merged_char.set_attr('MOV', result_tmpl.get('MOV', 6))
        merged_char.set_attr('额外行动数', result_tmpl.get('额外行动数', result_tmpl.get('回合行动数', result_tmpl.get('行动次数', 0))))
        # Update action count using formula
        acts = self._get_actions()
        merged["baseUserId"] = merged["userId"]
        merged["actionIdx"] = 0
        md = self._get_map()
        if md and not result_tmpl.get('size_2x2'):
            md['occupants'] = {cell: occupant for cell, occupant in md.get('occupants', {}).items()
                               if occupant != uid or cell == merged['coord']}
            self._set_map(md)
        for row in il:
            if self._resolve_uid(row['userId']) == uid and row is not merged:
                slot_id, slot_index = row['userId'], row.get('actionIdx', 0)
                row.update(merged, userId=slot_id, actionIdx=slot_index)
        self._set_initiative(il)
        from combat import presentation
        presentation.emit(self, 'summon', owner_id, uid, label='三合一', skill_id='Y12-S004',
                          size=self._unit_size(uid), change='merge')
        self._ensure_dynamic_slots(merged["userId"])
        acts[merged["userId"]] = {"主动": self._calc_main_actions(merged["userId"]), "附加": 1}
        self._set_actions(acts)



def simultaneous_limit(self, template):
    return template.get('max_simultaneous')


ROLE_ID = 'Y12'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        ('feature.simultaneous_limit', simultaneous_limit),
        ('feature.random_summon_candidates', _random_summon_candidates),
        ('feature.check_trinity_merge', _check_trinity_merge),
        ('effect.lifecycle.on_combatengine_register_summon_member_state_effect_2', on_combatengine_register_summon_member_state_effect_2),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)






def on_combatengine_register_summon_member_state_effect_2(self, _context):
    if 'attribute' in _context.values:
        attribute = _context.values['attribute']
    if 'char' in _context.values:
        char = _context.values['char']
    if 'data' in _context.values:
        data = _context.values['data']
    if 'key' in _context.values:
        key = _context.values['key']
    if 'template' in _context.values:
        template = _context.values['template']
    try:
        if key in template and (template.get('merge_group') == 'trinity' or template.get('clone_of_owner') or data.get('name') == '三合一'):
            char.set_attr(attribute, template[key])
    finally:
        pass
    return _context










# Stable data entry for callers that work with one character module.
DATA = SIRUITIKA


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'三合一': {'APP': 40,
         'CON': 90,
         'DEX': 80,
         'EDU': 0,
         'HP': 200,
         'INT': 40,
         'MOV': 13,
         'MP': 50,
         'POW': 40,
         'SAN': 0,
         'SIZ': 90,
         'STR': 90,
         '_is_merge_result': True,
         'flying': True,
         'ignore_unreactable_block': True,
         'max_simultaneous': 1,
         'max_total_spawned': 1,
         'react_block': 50,
         'shield_block': 50,
         'shield_block_rate': 0.7,
         'skills': [{'dice': '1d4+3d6+4', 'mp_cost': 0, 'name': '盾击', 'val': 70},
                    {'dice': '2d6+6', 'mp_cost': 0, 'name': '爪击', 'val': 75},
                    {'dice': '1d4+2d6+2',
                     'hits': 2,
                     'mp_cost': 0,
                     'name': '水火弹',
                     'on_whiff_aoe_dmg': '4d10',
                     'on_whiff_mp_cost': 10,
                     'val': 70}],
         '可反击': 1,
         '可反应': 1,
         '可格挡': 1,
         '格挡': 75,
         '闪避': 60,
         '额外行动数': 0},
'朱雀': {'APP': 40,
        'CON': 50,
        'DEX': 90,
        'EDU': 0,
        'HP': 75,
        'INT': 30,
        'MOV': 14,
        'MP': 0,
        'POW': 30,
        'SAN': 0,
        'SIZ': 40,
        'STR': 50,
        'flying': True,
        'max_simultaneous': 1,
        'max_total_spawned': 1,
        'merge_group': 'trinity',
        'merge_result': '三合一',
        'skills': [{'dice': '2d6+4', 'mp_cost': 0, 'name': '爪击', 'val': 75},
                   {'dice': '2d8+1d6+4', 'mp_cost': 0, 'name': '俯冲', 'val': 70}],
        'spells': [{'category': 1,
                    'effects': [{'type': 1,
                                 '伤害骰': '2d8+1d6+4',
                                 '可反击性': 1,
                                 '可贯穿性': 0,
                                 '可闪避性': 1,
                                 '客体': 4,
                                 '射程': 1,
                                 '成功率': 70,
                                 '致死值': 0}],
                    'index': 1,
                    'name': '俯冲',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1}],
        '可反击': 1,
        '可反应': 1,
        '闪避': 85,
        '额外行动数': 0},
'玄武': {'APP': 20,
        'CON': 75,
        'DEX': 30,
        'EDU': 0,
        'HP': 101,
        'INT': 20,
        'MOV': 6,
        'MP': 0,
        'POW': 20,
        'SAN': 0,
        'SIZ': 80,
        'STR': 70,
        'ignore_unreactable_block': True,
        'max_simultaneous': 1,
        'max_total_spawned': 1,
        'merge_group': 'trinity',
        'merge_result': '三合一',
        'react_block': 64,
        'react_counter': 10,
        'react_dodge': 10,
        'shield_block': 120,
        'shield_block_rate': 0.8,
        'size_2x2': True,
        'skills': [{'dice': '1d4+3d6+3', 'mp_cost': 0, 'name': '盾击', 'val': 50},
                   {'dice': '3d6+3', 'mp_cost': 0, 'name': '盾牌冲撞', 'val': 50}],
        'spells': [{'category': 1,
                    'effects': [{'type': 1,
                                 '伤害骰': '3d6',
                                 '可反击性': 1,
                                 '可贯穿性': 0,
                                 '可闪避性': 1,
                                 '客体': 4,
                                 '射程': 1,
                                 '成功率': 50,
                                 '致死值': 0}],
                    'index': 1,
                    'name': '盾牌冲撞',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1}],
        '可反击': 1,
        '可反应': 1,
        '可格挡': 1,
        '格挡': 75,
        '闪避': 15,
        '额外行动数': 1},
'随机召唤物': {'_meta': True, 'options': ['玄武', '朱雀', '龙虎'], 'unique_per_caster': True},
'龙虎': {'APP': 30,
        'CON': 80,
        'DEX': 60,
        'EDU': 0,
        'HP': 125,
        'INT': 30,
        'MOV': 11,
        'MP': 50,
        'POW': 30,
        'SAN': 0,
        'SIZ': 80,
        'STR': 80,
        'max_simultaneous': 1,
        'max_total_spawned': 1,
        'merge_group': 'trinity',
        'merge_result': '三合一',
        'skills': [{'dice': '2d6', 'name': '斗殴', 'val': 80}],
        'spells': [{'category': 1,
                    'effects': [{'type': 1,
                                 '伤害骰': '1d4+2d6+2',
                                 '可反击性': 1,
                                 '可贯穿性': 0,
                                 '可闪避性': 1,
                                 '客体': 4,
                                 '射程': 4,
                                 '成功率': 70,
                                 '致死值': 0}],
                    'index': 1,
                    'name': '水火弹',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1},
                   {'category': 8,
                    'effects': [{'cooldown_rounds': 3,
                                 'type': 8,
                                 'zone_半径': 8,
                                 'zone_回复hp': '2d6',
                                 'zone_持续': 3,
                                 '客体': 12}],
                    'index': 2,
                    'name': '治愈领域',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1}],
        '可反击': 1,
        '可反应': 1,
        '闪避': 40,
        '额外行动数': 1}}
