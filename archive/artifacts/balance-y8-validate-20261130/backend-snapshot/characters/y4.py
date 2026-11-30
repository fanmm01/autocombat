XINGSHAN = {'attrs': {'伤害贯穿': 1,
           '体力': 11,
           '体力上限': 11,
           '体型': 55,
           '体格': 0,
           '体质': 55,
           '力量': 50,
           '可反击': 1,
           '外貌': 60,
           '幸运': 50,
           '意志': 55,
           '敏捷': 70,
           '教育': 55,
           '斗殴': 60,
           '智力': 60,
           '状态': 60,
           '理智': 75,
           '等级': 6,
           '行动力': 8,
           '闪避': 75,
           '额外行动数': 0,
           '魔力': 17,
           '魔力上限': 17,
           '魔法少女序号': 4},
 'inventory': [],
 'name': '星闪',
 'serial': 'Y4',
 'spells': [{'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '1d12+4+1d3',
                          '可反击性': 0,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 99,
                          '成功率': 75,
                          '成功率奖惩骰': 1},
                         {'type': 1,
                          '伤害骰': '1d12+4+1d3',
                          '可反击性': 0,
                          '可闪避性': 0,
                          '客体': 4,
                          '射程': 99,
                          '成功率': 75,
                          '成功率奖惩骰': 1}],
             'name': '星闪攻击',
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y4-S001',
             'skill_index': 1},
            {'category': 4,
             'effects': [{'type': 4, '客体': 5, '持续回合': 3, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'p'}],
             'name': '演唱',
             'timing': '3',
             '消耗mp': 2,
             'skill_id': 'Y4-S002',
             'skill_index': 2}],
 'str_attrs': {'伤害值': '1d4+1d3'},
 'next_skill_index': 3}



ROLE_ID = 'Y4'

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
DATA = XINGSHAN
