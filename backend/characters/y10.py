CHUNSHANG = {'attrs': {'不可指定': 1,
           '伤害贯穿': 1,
           '体力': 11,
           '体力上限': 11,
           '体型': 55,
           '体格': 0,
           '体质': 55,
           '力量': 50,
           '可反击': 1,
           '外貌': 55,
           '幸运': 50,
           '意志': 55,
           '敏捷': 75,
           '教育': 50,
           '斗殴': 65,
           '智力': 55,
           '状态': 60,
           '理智': 20,
           '等级': 7,
           '行动力': 8,
           '闪避': 60,
           '额外行动数': 0,
           '魔力': 14,
           '魔力上限': 14,
           '魔法少女序号': 10},
 'inventory': [],
 'name': '春晌',
 'serial': 'Y10',
 'spells': [{'category': 2,
             'effects': [{'type': 2, '作用半径': 4, '客体': 13, '护盾值': '3d6+4', '持续回合': 5}],
             'name': '屏障术',
             'timing': '2',
             '消耗mp': 8,
             'skill_id': 'Y10-S001',
             'skill_index': 1},
            {'category': 3,
             'effects': [{'type': 3, '作用半径': 8, '回复hp': '2d4+4', '客体': 13}],
             'name': '治疗术',
             'timing': '2',
             '消耗mp': 3,
             'skill_id': 'Y10-S002',
             'skill_index': 2},
            {'category': 5,
             'effects': [{'type': 5, '召唤个数': 1, '召唤物模板': '藤蔓', '客体': 1, '持续回合': 5}],
             'name': '藤蔓术',
             'timing': '23',
             '消耗mp': 4,
             'skill_id': 'Y10-S003',
             'skill_index': 3},
            {'category': 5,
             'effects': [{'type': 5, '召唤个数': '1d3+1', '召唤物模板': '蜂鸟', '客体': 1, '持续回合': 99}],
             'name': '召唤蜂鸟',
             'timing': '23',
             '消耗mp': 6,
             'skill_id': 'Y10-S004',
             'skill_index': 4}],
 'str_attrs': {'不可指定召唤物': '藤蔓', '伤害值': '1d6+1d4'},
 'next_skill_index': 5}



ROLE_ID = 'Y10'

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
DATA = CHUNSHANG


# Summon definitions owned by this character.
SUMMON_TEMPLATES = {'藤蔓': {'APP': 10,
        'CON': 50,
        'DEX': 15,
        'EDU': 0,
        'HP': 24,
        'INT': 1,
        'MOV': 11,
        'MP': 0,
        'POW': 10,
        'SAN': 0,
        'SIZ': 60,
        'STR': 60,
        'max_simultaneous': 2,
        'max_total_spawned': 3,
        'permanent_statuses': ['禁锢'],
        'skills': [{'dice': '1d8+1d6', 'mp_cost': 0, 'name': '鞭', 'val': 60}],
        '可反击': 1,
        '可反应': 1,
        '闪避': 7,
        '额外行动数': 0},
'蜂鸟': {'APP': 30,
        'CON': 30,
        'DEX': 90,
        'EDU': 0,
        'HP': 12,
        'INT': 20,
        'MOV': 14,
        'MP': 0,
        'POW': 10,
        'SAN': 0,
        'SIZ': 10,
        'STR': 20,
        'flying': True,
        'max_simultaneous': 12,
        'max_total_spawned': None,
        'skills': [{'dice': '1d4+1d4', 'mp_cost': 0, 'name': '爪击', 'val': 65}],
        '可反击': 1,
        '可反应': 1,
        '闪避': 65,
        '额外行动数': 0}}
