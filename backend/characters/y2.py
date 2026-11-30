DANIUSI = {'attrs': {'伤害贯穿': 1,
           '体力': 10,
           '体力上限': 10,
           '体型': 55,
           '体格': 0,
           '体质': 55,
           '力量': 50,
           '可反击': 1,
           '外貌': 55,
           '幸运': 50,
           '意志': 55,
           '敏捷': 70,
           '教育': 50,
           '斗殴': 65,
           '智力': 55,
           '状态': 60,
           '理智': 59,
           '等级': 4,
           '行动力': 8,
           '闪避': 50,
           '额外行动数': 0,
           '魔力': 15,
           '魔力上限': 15,
           '魔法少女序号': 2},
 'inventory': [],
 'name': '达尼厄斯',
 'serial': 'Y2',
 'spells': [{'category': 1,
             'effects': [{'type': 1, '伤害骰': '1d8+2', '可反击性': 0, '可闪避性': 0, '客体': 4, '射程': 99, '成功率': 90},
                         {'type': 1, '伤害骰': '1d8+2', '可反击性': 0, '可闪避性': 0, '客体': 4, '射程': 99, '成功率': 90},
                         {'type': 1, '伤害骰': '1d8+2', '可反击性': 0, '可闪避性': 0, '客体': 4, '射程': 99, '成功率': 90}],
             'name': '火球术',
             'timing': '2',
             '消耗mp': 3,
             'skill_id': 'Y2-S001',
             'skill_index': 1},
            {'category': 5,
             'effects': [{'type': 5, '召唤个数': 1, '召唤物模板': '使魔', '客体': 1, '持续回合': 99}],
             'name': '召唤使魔',
             'timing': '23',
             '消耗mp': 4,
             'skill_id': 'Y2-S002',
             'skill_index': 2},
            {'category': 4,
             'default_persist': 1,
             'effects': [{'type': 4, '客体': 1, '技能加减值': '行动力+5', '持续回合': 99}],
             'name': '速攻',
             'timing': '1',
             '消耗mp': 2,
             'skill_id': 'Y2-S003',
             'skill_index': 3}],
 'str_attrs': {'伤害值': '1d8+1d6+1d4'},
 'next_skill_index': 4}



ROLE_ID = 'Y2'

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
DATA = DANIUSI


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'使魔': {'APP': 30,
        'CON': 50,
        'DEX': 70,
        'EDU': 0,
        'HP': 24,
        'INT': 30,
        'MOV': 9,
        'MP': 0,
        'POW': 30,
        'SAN': 0,
        'SIZ': 50,
        'STR': 50,
        'flying': True,
        'max_simultaneous': 12,
        'max_total_spawned': None,
        'skills': ['斗殴:55 1d6+1d4'],
        '可反击': 1,
        '可反应': 1,
        '闪避': 35,
        '额外行动数': 0}}
