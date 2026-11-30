XUEREN_V1 = {'attrs': {'伤害贯穿': 1,
           '体力': 7,
           '体力上限': 7,
           '体型': 55,
           '体格': 0,
           '体质': 50,
           '力量': 45,
           '可反击': 1,
           '外貌': 50,
           '幸运': 50,
           '意志': 60,
           '敏捷': 65,
           '教育': 55,
           '斗殴': 50,
           '智力': 60,
           '状态': 60,
           '理智': 70,
           '等级': 6,
           '行动力': 8,
           '闪避': 65,
           '额外行动数': 0,
           '魔力': 13,
           '魔力上限': 13,
           '魔法少女序号': 60},
 'inventory': [{'count': 1, 'item': '蛋糕HP'}],
 'name': '雪人',
 'serial': 'Y60',
 'spells': [{'category': 8,
             'effects': [{'type': 8,
                          '作用半径': 5,
                          '客体': 45,
                          '属性削减': '行动力-5;斗殴-10',
                          '持续回合': 3,
                          '每回合伤害骰': '1d6',
                          '领域中心跟随': 0,
                          '领域同时上限': 1},
                         {'type': 1, '伤害骰': '1d6+1d4', '可反击性': 0, '可闪避性': 1, '客体': 45, '射程': 99, '成功率': 70}],
             'name': '制造雪带',
             'timing': '2',
             '消耗mp': 4,
             'skill_id': 'Y60-S001',
             'skill_index': 1},
            {'category': 8,
             'default_persist': 1,
             'effects': [{'type': 8,
                          '作用半径': 5,
                          '客体': 13,
                          '持续回合': 999,
                          '来源存活绑定': 1,
                          '辅助效果': '受到伤害百分比',
                          '辅助效果值': '-10',
                          '领域中心跟随': 1}],
             'name': '雪幕',
             'timing': '1',
             '消耗mp': 2,
             'skill_id': 'Y60-S002',
             'skill_index': 2},
            {'category': 1,
             'effects': [{'type': 1, '伤害骰': '1d6+1d4+2', '可反击性': 0, '可闪避性': 1, '客体': 4, '射程': 99, '成功率': 75}],
             'name': '发送雪球',
             'timing': '2',
             '消耗mp': 2,
             'skill_id': 'Y60-S003',
             'skill_index': 3}],
 'str_attrs': {'伤害值': '1d8+1d4'},
 'next_skill_index': 4}



ROLE_ID = 'Y60'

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
DATA = XUEREN_V1
