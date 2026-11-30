LAN = {'attrs': {'伤害贯穿': 1,
           '体力': 11,
           '体力上限': 11,
           '体型': 55,
           '体格': 1,
           '体质': 60,
           '力量': 60,
           '可反击': 1,
           '外貌': 55,
           '幸运': 50,
           '意志': 55,
           '敏捷': 70,
           '教育': 50,
           '斗殴': 75,
           '智力': 55,
           '状态': 60,
           '理智': 10,
           '等级': 9,
           '行动力': 8,
           '闪避': 70,
           '额外行动数': 0,
           '魔力': 12,
           '魔力上限': 12,
           '魔法少女序号': 11},
 'inventory': [],
 'name': '蓝',
 'serial': 'Y11',
 'spells': [{'category': 1,
             'effects': [{'type': 1,
                          '伤害骰': '1d10+1d8+6',
                          '可反击性': 1,
                          '可闪避性': 0,
                          '吸血比例': '0.65',
                          '客体': 4,
                          '射程': 2,
                          '成功率': 80,
                          '辅助效果': '反应惩罚骰',
                          '辅助效果值': 'p'},
                         {'type': 4, '客体': 5, '持续回合': 5, '辅助效果': '致死骰优势', '辅助效果值': 'p'}],
             'name': '挥动镰刀',
             'timing': '2',
             '消耗mp': 2,
             'skill_id': 'Y11-S001',
             'skill_index': 1},
            {'category': 8,
             'effects': [{'on_enter_attr_debuff': '闪避-10',
                          'on_enter_mp_drain_pct': 0.4,
                          'on_enter_trigger_rate': 0.5,
                          'type': 8,
                          '作用半径': 8,
                          '客体': 45,
                          '属性削减': '闪避-20',
                          '持续回合': 5,
                          '领域中心跟随': 1},
                         {'type': 4, '客体': 1, '持续回合': 5, '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'},
                         {'type': 4, '客体': 1, '技能加减值': 'MOV+5', '持续回合': 8}],
             'name': '黑雾笼罩',
             'timing': '2',
             '消耗mp': 3,
             'skill_id': 'Y11-S002',
             'skill_index': 2},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '持续回合': 999, '辅助效果': '伤害骰加值', '辅助效果值': '+3'}],
             'name': '镰刃余势',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y11-S003',
             'skill_index': 3}],
 'str_attrs': {'伤害值': '2d4+4'},
 'next_skill_index': 4}



ROLE_ID = 'Y11'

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
DATA = LAN
