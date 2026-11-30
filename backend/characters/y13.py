from typing import TYPE_CHECKING, Any
if TYPE_CHECKING:
    _engine_debug_log: Any = None

GELIYA = {'attrs': {'伤害贯穿': 1,
           '体力': 11,
           '体力上限': 11,
           '体型': 60,
           '体格': 1,
           '体质': 65,
           '力量': 60,
           '可反击': 1,
           '外貌': 55,
           '幸运': 50,
           '意志': 60,
           '敏捷': 55,
           '教育': 50,
           '斗殴': 80,
           '智力': 55,
           '状态': 60,
           '理智': 50,
           '等级': 5,
           '行动力': 8,
           '闪避': 25,
           '额外行动数': 0,
           '飞行': 1,
           '魔力': 17,
           '魔力上限': 17,
           '魔法少女序号': 13},
 'inventory': [],
 'name': '“巨人”',
 'serial': 'Y13',
 'spells': [{'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '魔能消耗百分比', '辅助效果值': '-100'}],
             'name': '魔力永驻',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y13-S001',
             'skill_index': 1},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '技能加减值': '行动力+5', '持续回合': 99}],
             'name': '飞行',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y13-S002',
             'skill_index': 2},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'}],
             'name': '斗殴精通',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y13-S003',
             'skill_index': 3},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '消耗hp转为消耗mp', '辅助效果值': '1'}],
             'name': '魔力护体',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y13-S004',
             'skill_index': 4}],
 'str_attrs': {'伤害值': '1d6+1d4'},
 'next_skill_index': 5}



def on_hp_conversion(self, context):
    uid = context.values['uid']
    base = context.values['base']
    old_hp = context.values['old_hp']
    new_hp = context.values['new_hp']
    bypass_conversion = context.values['bypass_conversion']
    if not bypass_conversion and old_hp is not None and new_hp < old_hp:
        char = self.get_char(uid)
        if char:
            hp_loss = old_hp - new_hp
            has_conversion = any(b.get('auxCode') == 29 for b in self._get_active_buffs(base))
            if has_conversion:
                cur_mp = char.get_attr('魔力', 0) or 0
                mp_consume = min(cur_mp, hp_loss)
                if mp_consume > 0:
                    from combat import presentation
                    if char.serial == 'Y13':
                        presentation.emit(self, 'effect', base, base, skill_id='Y13-S004',
                                          label=f'魔力护体 · MP −{mp_consume}')
                    char.set_attr('魔力', cur_mp - mp_consume)
                    new_hp = old_hp - (hp_loss - mp_consume)
                    _engine_debug_log(f"AUX29 HP→MP: {char.name}({base}) hp_loss={hp_loss} mp_consume={mp_consume} old_hp={old_hp} new_hp={new_hp}")

    context.values['new_hp'] = new_hp
    return context


ROLE_ID = 'Y13'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        ('hp.before_commit.conversion', on_hp_conversion),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


# Stable data entry for callers that work with one character module.
DATA = GELIYA
