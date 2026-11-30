YANYAN = {'attrs': {'伤害贯穿': 1,
           '体力': 15,
           '体力上限': 15,
           '体型': 60,
           '体格': 1,
           '体质': 55,
           '力量': 55,
           '可反击': 1,
           '外貌': 60,
           '幸运': 50,
           '意志': 55,
           '敏捷': 65,
           '教育': 50,
           '斗殴': 70,
           '智力': 55,
           '状态': 60,
           '理智': 50,
           '等级': 8,
           '行动力': 8,
           '闪避': 70,
           '额外行动数': 0,
           '魔力': 16,
           '魔力上限': 16,
           '魔法少女序号': 1},
 'inventory': [],
 'name': '炎焱',
 'serial': 'Y1',
 'spells': [{'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'}],
             'name': '斗殴精通',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y1-S001',
             'skill_index': 1},
            {'category': 1,
             'default_persist': 1,
             'effects': [{'type': 1,
                          '伤害骰': '2d6+1d8',
                          '可反击性': 1,
                          '可闪避性': 1,
                          '客体': 4,
                          '射程': 99,
                          '持续回合': 4,
                          '每回合伤害骰': '2d4+2'}],
             'name': '火焰附魔',
             'timing': '2',
             '消耗mp': 2,
             'skill_id': 'Y1-S002',
             'skill_index': 2}],
 'str_attrs': {'伤害值': '2d6'},
 'next_skill_index': 3}



ROLE_ID = 'Y1'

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
DATA = YANYAN
