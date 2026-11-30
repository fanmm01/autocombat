LINGNIU = {'attrs': {'伤害贯穿': 1,
           '体力': 13,
           '体力上限': 13,
           '体型': 60,
           '体格': 1,
           '体质': 60,
           '力量': 60,
           '可反击': 1,
           '外貌': 50,
           '幸运': 50,
           '意志': 55,
           '敏捷': 60,
           '教育': 45,
           '斗殴': 85,
           '智力': 50,
           '状态': 60,
           '理智': 65,
           '等级': 7,
           '行动力': 8,
           '闪避': 65,
           '额外行动数': 0,
           '魔力': 12,
           '魔力上限': 12,
           '魔法少女序号': 3},
 'inventory': [],
 'name': '灵牛',
 'serial': 'Y3',
 'spells': [{'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'}],
             'name': '斗殴强化',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y3-S001',
             'skill_index': 1},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害骰加值', '辅助效果值': '1d6+1d4'}],
             'name': '附魔术',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y3-S002',
             'skill_index': 2}],
 'str_attrs': {'伤害值': '2d6'},
 'next_skill_index': 3}



ROLE_ID = 'Y3'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


# Stable data entry for callers that work with one character module.
DATA = LINGNIU
