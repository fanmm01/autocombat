XUETIANSHI = {'attrs': {'伤害贯穿': 1,
           '体力': 8,
           '体力上限': 8,
           '体型': 50,
           '体格': 1,
           '体质': 50,
           '力量': 55,
           '可反击': 1,
           '外貌': 65,
           '幸运': 50,
           '意志': 55,
           '敏捷': 80,
           '教育': 50,
           '斗殴': 70,
           '智力': 50,
           '状态': 60,
           '理智': 55,
           '等级': 6,
           '行动力': 8,
           '闪避': 75,
           '额外行动数': 0,
           '飞行': 1,
           '魔力': 14,
           '魔力上限': 14,
           '魔法少女序号': 5},
 'inventory': [{'count': 1, 'item': '蛋糕HP'}],
 'name': '血天使',
 'serial': 'Y5',
 'spells': [{'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '技能加减值': '行动力+5', '持续回合': 99},
                         {'type': 4, '客体': 1, '持续回合': 99, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'}],
             'name': '飞行',
             'timing': '1',
             '消耗mp': 2,
             'skill_id': 'Y5-S001',
             'skill_index': 1},
            {'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '2d4+1d6+1',
                          '可反击性': 1,
                          '可闪避性': 0,
                          '吸血比例': '1.0',
                          '客体': 4,
                          '射程': 2}],
             'name': '吸血',
             'timing': '2',
             '消耗mp': 1,
             'skill_id': 'Y5-S002',
             'skill_index': 2}],
 'str_attrs': {'伤害值': '2d3+1d4'},
 'next_skill_index': 3}



ROLE_ID = 'Y5'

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
DATA = XUETIANSHI
