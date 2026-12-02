"""Auto-Chess unit catalog, pool counts, star scaling, synergies, augments, and PvE waves."""

import copy
import math

from catalog.characters_data import ALL_CHARACTERS, load_character_to_engine
from autochess.autochess_lore import get_unit_lore, list_story_index
from autochess.autochess_ranked import ranked_rules_summary

RULESETS = ('standard', 'half_hs')
DEFAULT_RULESET = 'standard'

AUTOCHESS_RANGE_OVERRIDES = {
    '火球术': 7,
    '星闪攻击': 8,
    '发送雪球': 7,
    '制造雪带': 5,
    '火焰附魔': 2,
    '万众瞩目的乌托邦': 8,
    '月光王座全额率输出': 12,
}

# Canonical character lookup excluding legacy Y60 (kept only in classic mode).
CHAR_DATA_BY_SERIAL = {
    c['serial']: c for c in ALL_CHARACTERS
    if isinstance(c, dict) and c.get('serial') and c.get('serial') != 'Y60'
}

LOBBY_PLAYER_COUNTS = (4, 6, 8, 10)
POOL_COUNTS = {1: 18, 2: 15, 3: 12, 4: 9, 5: 9, 6: 9}
POOL_COUNTS_6P = {1: 24, 2: 19, 3: 15, 4: 12, 5: 10, 6: 9}
POOL_COUNTS_8P = {1: 29, 2: 22, 3: 18, 4: 14, 5: 11, 6: 9}
POOL_COUNTS_10P = {1: 35, 2: 26, 3: 21, 4: 17, 5: 13, 6: 11}
POOL_COUNTS_BY_PLAYERS = {
    4: POOL_COUNTS,
    6: POOL_COUNTS_6P,
    8: POOL_COUNTS_8P,
    10: POOL_COUNTS_10P,
}


def get_pool_counts(player_count=4):
    """Return a mutable copy of the unit pool counts scaled for the lobby size."""
    try:
        n = int(player_count)
    except (TypeError, ValueError):
        n = 4
    if n in POOL_COUNTS_BY_PLAYERS:
        return dict(POOL_COUNTS_BY_PLAYERS[n])
    if n >= 10:
        return dict(POOL_COUNTS_10P)
    if n >= 8:
        return dict(POOL_COUNTS_8P)
    if n >= 6:
        return dict(POOL_COUNTS_6P)
    return dict(POOL_COUNTS)

LEVEL_TABLE = {
    1: {'max_pop': 2, 'xp_to_next': 2, 'odds': {1: 75, 2: 25, 3: 0, 4: 0, 5: 0, 6: 0}},
    2: {'max_pop': 3, 'xp_to_next': 6, 'odds': {1: 55, 2: 35, 3: 10, 4: 0, 5: 0, 6: 0}},
    3: {'max_pop': 4, 'xp_to_next': 10, 'odds': {1: 30, 2: 40, 3: 25, 4: 5, 5: 0, 6: 0}},
    4: {'max_pop': 5, 'xp_to_next': 16, 'odds': {1: 18, 2: 34, 3: 33, 4: 15, 5: 0, 6: 0}},
    5: {'max_pop': 6, 'xp_to_next': 24, 'odds': {1: 15, 2: 23, 3: 36, 4: 24, 5: 0, 6: 2}},
    6: {'max_pop': 7, 'xp_to_next': 32, 'odds': {1: 10, 2: 18, 3: 34, 4: 30, 5: 0, 6: 8}},
    7: {'max_pop': 8, 'xp_to_next': 0, 'odds': {1: 5, 2: 15, 3: 30, 4: 35, 5: 0, 6: 15}},
}

HALF_HS_FIVE_COST_SERIALS = ('Y6', 'Y12')
HALF_HS_FIVE_COST_SWAP_SERIALS = ('Y12', 'Y14')
HALF_HS_REPRICED_SERIALS = ('Y2', 'Y3', 'Y7', 'Y18')

HALF_HS_COST_OVERRIDES = {
    # 1G (4张)
    'Y17': 1, 'Y10': 1, 'Y11': 1, 'Y3': 1,
    # 2G (4张)
    'Y8': 2, 'Y2': 2, 'Y13': 2, 'Y7': 2,
    # 3G (5张)
    'Y19': 3, 'Y15': 3, 'Y5': 3, 'Y9': 3, 'Y18': 3,
    # 4G (4张)
    'Y4': 4, 'Y14': 4, 'Y16': 4, 'Y1': 4,
    **dict.fromkeys(HALF_HS_FIVE_COST_SERIALS, 5),
}

LEVEL_TABLE_HALF_HS = {
    1: {'max_pop': 2, 'xp_to_next': 2,  'odds': {1: 75, 2: 25, 3: 0,  4: 0,  5: 0, 6: 0}},
    2: {'max_pop': 3, 'xp_to_next': 6,  'odds': {1: 55, 2: 35, 3: 10, 4: 0,  5: 0, 6: 0}},
    3: {'max_pop': 4, 'xp_to_next': 10, 'odds': {1: 30, 2: 40, 3: 25, 4: 5,  5: 0, 6: 0}},
    4: {'max_pop': 5, 'xp_to_next': 16, 'odds': {1: 18, 2: 34, 3: 33, 4: 15, 5: 0, 6: 0}},
    5: {'max_pop': 6, 'xp_to_next': 24, 'odds': {1: 15, 2: 23, 3: 36, 4: 22, 5: 4,  6: 0}},
    6: {'max_pop': 7, 'xp_to_next': 32, 'odds': {1: 10, 2: 18, 3: 34, 4: 28, 5: 10, 6: 0}},
    7: {'max_pop': 8, 'xp_to_next': 0,  'odds': {1: 5,  2: 15, 3: 30, 4: 34, 5: 16, 6: 0}},
}

STAR_SCALING = {
    1: {
        'hp_mult': 1.0,
        'mp_mult': 1.0,
        'skill_bonus': 0,
        'flat_dmg': 0,
        'flat_dr': 0,
        'summon_hp_mult': 1.0,
        'summon_skill_bonus': 0,
    },
    2: {
        'hp_mult': 1.65,
        'mp_mult': 1.25,
        'skill_bonus': 10,
        'flat_dmg': 1,
        'flat_dr': 0,
        'summon_hp_mult': 1.5,
        'summon_skill_bonus': 8,
    },
    3: {
        'hp_mult': 2.6,
        'mp_mult': 1.55,
        'skill_bonus': 20,
        'flat_dmg': 3,
        'flat_dr': 1,
        'summon_hp_mult': 2.2,
        'summon_skill_bonus': 16,
    },
}

BIHAMI_CAKE_SCALING = {
    2: {'recovery_mult': 1.75, 'combat_bonus': 20, 'combat_rounds': 2,
        'move_bonus': 6, 'utility_rounds': 6},
    3: {'recovery_mult': 2.5, 'combat_bonus': 25, 'combat_rounds': 3,
        'move_bonus': 7, 'utility_rounds': 7},
}
HALF_HS_BIHAMI_CAKE_OVERRIDES = {
    2: {'recovery_mult': 1.0},
    3: {'recovery_mult': 1.2},
}
BIHAMI_FEAST_ITEMS = {'Y8-S004': '蛋糕HP', 'Y8-S007': '蛋糕幸运'}

# The two-star diagnostic is opt-in in the targeted evaluator.
Y8_SCREEN_VARIANTS = ('control', 'nerf2')
Y8_SCREEN_VARIANT = 'control'
HALF_HS_Y8_STAR1_FEAST_OVERRIDES = {
    '制造个数': 2,
    '分发自留': 1,
    '分发队友每人': 1,
    '分发给总数上限': 3,
    '分发给总数公式': {'加': -1, '每人': 1},
    '分发人数覆盖': {'1': {'分发自留': 2}, '2': {'分发自留': 1, '分发队友每人': 1}},
}

# Shared per-unit star scaling overrides (active in both standard and future half_hs rulesets).
# Strictly monotonic across 1★ <= 2★ <= 3★.
SHARED_STAR_OVERRIDES = {
    'Y1': {
        3: {'hp_mult': 2.75},
    },
    'Y17': {
        2: {
            'hp_mult': 2.05,
            'extra_dmg_pct': 22,
            'extra_flat_dmg': 2,
            'extra_flat_dr': 1,
            'extra_bloodmoon_leech_pct': 12,
            'guard_dr': -2,
        },
        3: {
            'hp_mult': 3.15,
            'extra_dmg_pct': 32,
            'extra_flat_dmg': 3,
            'extra_flat_dr': 1,
            'extra_bloodmoon_leech_pct': 15,
            'guard_dr': -3,
        },
    },
    'Y11': {
        2: {
            'hp_mult': 1.45,
            'skill_bonus': 6,
        },
        3: {
            'extra_dmg_pct': 12,
            'extra_flat_dmg': 1,
            'extra_bloodmoon_leech_pct': 8,
        },
    },
    'Y6': {
        1: {
            'staff_dmg': '+1d4',
            'staff_shield': None,
            'disable_veil': True,
        },
        2: {
            'staff_shield': '1d6',
            'disable_veil': True,
        },
        3: {
            'hp_mult': 2.20,
            'summon_hp_mult': 1.85,
            'skill_bonus': 14,
            'flat_dmg': 2,
            'flat_dr': 0,
        },
    },
    'Y12': {
        3: {
            'summon_hp_mult': 2.65,
            'summon_skill_bonus': 22,
            'flat_dr': 2,
        },
    },
    'Y7': {
        2: {
            'zone_heal_hp_mult': 1.65,
            'zone_heal_mp_mult': 1.5,
            'revive_hp_ratio': 0.55,
        },
        3: {
            'zone_heal_hp_mult': 2.5,
            'zone_heal_mp_mult': 2.0,
            'revive_hp_ratio': 0.75,
        },
    },
}

UNIT_CATALOG = {
    'Y1': {
        'serial': 'Y1', 'name': '炎焱', 'cost': 2, 'role': 'bruiser',
        'traits': ['炎域', '重盾'], 'range': 2,
        'tag': '烈焰前锋', 'blurb': '高血量火焰斗士，开火附魔后近战爆发极强。',
    },
    'Y2': {
        'serial': 'Y2', 'name': '达尼厄斯', 'cost': 4, 'role': 'ranged',
        'traits': ['炎域', '星祈'], 'range': 7, 'dmg_pct_offset': -10,
        'tag': '火球魔导', 'blurb': '稳定远程火球输出并可召唤使魔牵制敌方。',
    },
    'Y3': {
        'serial': 'Y3', 'name': '灵牛', 'cost': 1, 'role': 'bruiser',
        'traits': ['重盾', '武斗'], 'range': 2,
        'tag': '附魔拳师', 'blurb': '稳健体魄与附魔近战兼备的前排战力。',
    },
    'Y8': {
        'serial': 'Y8', 'name': '比哈米', 'cost': 1, 'role': 'support',
        'traits': ['秘愈', '星祈'], 'range': 5, 'hp_offset': 3,
        'tag': '甜点支援', 'blurb': '为队友供应回复与增益道具的百搭团队辅助。',
    },
    'Y10': {
        'serial': 'Y10', 'name': '春晌', 'cost': 1, 'role': 'support',
        'traits': ['秘愈', '灵召'], 'range': 5, 'hp_offset': 2,
        'tag': '护盾治愈', 'blurb': '兼顾护盾、治疗、藤蔓控场与蜂鸟召唤。',
    },
    'Y4': {
        'serial': 'Y4', 'name': '星闪', 'cost': 3, 'role': 'ranged',
        'traits': ['星祈', '破空'], 'range': 8,
        'tag': '远程星炮', 'blurb': '超远距离星闪火力，适合在掩体与后排持续压制。',
    },
    'Y5': {
        'serial': 'Y5', 'name': '血天使', 'cost': 3, 'role': 'assassin',
        'traits': ['血月', '破空'], 'range': 2, 'hp_offset': 1,
        'tag': '空袭吸血', 'blurb': '飞行越障切入后排，攻击附带吸血续航。',
    },
    'Y6': {
        'serial': 'Y6', 'name': '雪人', 'cost': 4, 'role': 'ranged',
        'traits': ['破空', '秘愈'], 'range': 7,
        'tag': '霜雪控场', 'blurb': '远程雪球与雪带限制敌方走位与节奏。',
    },
    'Y11': {
        'serial': 'Y11', 'name': '蓝', 'cost': 1, 'role': 'assassin',
        'traits': ['血月', '武斗'], 'range': 2,
        'tag': '死神镰刃', 'blurb': '黑雾突进与高爆发镰刀收割。',
    },
    'Y14': {
        'serial': 'Y14', 'name': '余烬', 'cost': 4, 'role': 'ranged',
        'traits': ['炎域', '破空'], 'range': 6,
        'tag': '街机切卡', 'blurb': '多卡带切换兼顾散射压制与高机动反打。',
    },
    'Y7': {
        'serial': 'Y7', 'name': '环花暖', 'cost': 2, 'role': 'support',
        'traits': ['星祈', '秘愈'], 'range': 6, 'hp_offset': 3,
        'tag': '花咏治愈', 'blurb': '大范围治愈领域、战意削弱与返生核心辅助。',
    },
    'Y9': {
        'serial': 'Y9', 'name': '木落-荣枯', 'cost': 3, 'role': 'summoner',
        'traits': ['灵召', '秘愈'], 'range': 5, 'hp_offset': 3, 'dmg_pct_offset': 12,
        'tag': '生灵统御', 'blurb': '召唤生灵并展开生命领域，越打越厚的阵地核心。',
    },
    'Y13': {
        'serial': 'Y13', 'name': '“巨人”', 'cost': 3, 'role': 'bruiser',
        'traits': ['重盾', '武斗'], 'range': 2,
        'tag': '飞行重装', 'blurb': '可越墙突入的魔力护体战士，承伤与爆发兼备。',
    },
    'Y15': {
        'serial': 'Y15', 'name': '葬火', 'cost': 2, 'role': 'ranged',
        'traits': ['炎域', '秘愈'], 'range': 6, 'dmg_pct_offset': 12,
        'tag': '爆破焦土', 'blurb': '爆破圈叠加瞬爆造成毁灭性范围伤害。',
    },
    'Y12': {
        'serial': 'Y12', 'name': '斯瑞提卡', 'cost': 6, 'role': 'tank',
        'traits': ['重盾', '灵召'], 'range': 2, 'summon_hp_mult_offset': 0.55,
        'tag': '四象空间盾', 'blurb': '四灵召唤与高额格挡减伤，三位一体合体毁天灭地。',
    },
    'Y16': {
        'serial': 'Y16', 'name': '罗杰', 'cost': 2, 'role': 'summoner',
        'traits': ['星祈', '灵召'], 'range': 12, 'hp_offset': 2,
        'tag': '幻月王座', 'blurb': '虚假之月充能配合远距毁灭光束的主宰核心。',
    },
    'Y18': {
        'serial': 'Y18', 'name': '夕歌谣梦', 'cost': 3, 'role': 'summoner',
        'traits': ['灵召', '星祈'], 'range': 6,
        'tag': '四季咏唱', 'blurb': '召唤仙境生灵，在随身领域中治疗、强化或发动终曲。',
    },
    'Y19': {
        'serial': 'Y19', 'name': '木落-焚秋', 'cost': 3, 'role': 'assassin',
        'traits': ['炎域', '血月'], 'range': 3,
        'tag': '焚羽追猎', 'blurb': '突进连击累积木落印记，展开燃域并发动夕阳终爆。',
    },
    'Y17': {
        'serial': 'Y17', 'name': '夜诏明', 'cost': 2, 'role': 'bruiser',
        'traits': ['血月', '武斗'], 'range': 3, 'hp_offset': 3, 'dmg_pct_offset': 15, 'flat_dmg_offset': 1,
        'tag': '血律宗师', 'blurb': '庞大魔力与血池体系加持的多面手主C。',
    },
}

UNIT_TOKEN_DEFAULTS = {
    'Y1': ('flame', '#db775a'),
    'Y2': ('meteor', '#b07958'),
    'Y3': ('horn', '#5b9b91'),
    'Y4': ('microphone', '#c88c45'),
    'Y5': ('bat', '#c56785'),
    'Y6': ('snow', '#6694bc'),
    'Y7': ('flower', '#9a80b1'),
    'Y8': ('cake', '#cb8b9e'),
    'Y9': ('branch', '#658878'),
    'Y10': ('hummingbird', '#c29b52'),
    'Y11': ('scythe', '#688ab6'),
    'Y12': ('portal', '#847fc0'),
    'Y13': ('giant', '#a07b59'),
    'Y14': ('cartridge', '#ab7fbd'),
    'Y15': ('cloak', '#c26742'),
    'Y16': ('quill', '#6686b6'),
    'Y18': ('sunflower', '#d89b3c'),
    'Y19': ('phoenixleaf', '#d95b38'),
    'Y17': ('bloodmoon', '#ae566e'),
}

# Apply the mode-specific name on a copy of the shared character definition.
CHAR_DATA_BY_SERIAL['Y6'] = dict(CHAR_DATA_BY_SERIAL['Y6'], name=UNIT_CATALOG['Y6']['name'])

for _s, _meta in UNIT_CATALOG.items():
    _em, _ac = UNIT_TOKEN_DEFAULTS.get(_s, ('star', '#847fc0'))
    _meta['emblem'] = _em
    _meta['accent'] = _ac
    _meta['emblem_url'] = f'/ui/icons/{_em}.svg'
    _meta['default_token_url'] = f'/ui/portraits/{_s}-avatar.webp'

SYNERGIES = {
    '炎域': {
        'id': '炎域', 'name': '炎域', 'icon': '🔥',
        'desc': '炎域单位造成额外伤害，对残血敌人触发斩杀增伤。',
        'tiers': [
            {'count': 2, 'label': '全伤害+12%', 'dmg_pct': 12, 'low_hp_bonus': None},
            {'count': 4, 'label': '全伤害+25%，对<50%HP目标再+15%', 'dmg_pct': 25, 'low_hp_bonus': (0.5, 15)},
        ],
    },
    '星祈': {
        'id': '星祈', 'name': '星祈', 'icon': '✨',
        'desc': '全队每回合恢复额外MP；4星祈缩短主动技能冷却。',
        'tiers': [
            {'count': 2, 'label': '全队每轮+1 MP', 'round_mp_regen': 1, 'cd_reduction': 0},
            {'count': 4, 'label': '全队每轮+2 MP，星祈冷却-1', 'round_mp_regen': 2, 'cd_reduction': 1},
        ],
    },
    '重盾': {
        'id': '重盾', 'name': '重盾', 'icon': '🛡️',
        'desc': '在前排或掩体获得百分比与固定伤害减免，开局获得护盾。',
        'tiers': [
            {'count': 2, 'label': '前排/掩体减伤14%，开局+4盾', 'front_cover_dr_pct': 14, 'flat_dr': 1, 'shield': 4},
            {'count': 4, 'label': '全队前排/掩体减伤26%，固定减伤+2，+8盾', 'front_cover_dr_pct': 26, 'flat_dr': 2, 'shield': 8},
        ],
    },
    '血月': {
        'id': '血月', 'name': '血月', 'icon': '🩸',
        'desc': '血月棋子造成伤害时按比例回复体力，溢出转为护盾。',
        'tiers': [
            {'count': 2, 'label': '18% 伤害汲取为生命/护盾', 'bloodmoon_leech_pct': 18},
            {'count': 3, 'label': '34% 伤害汲取为生命/护盾', 'bloodmoon_leech_pct': 34},
        ],
    },
    '武斗': {
        'id': '武斗', 'name': '武斗', 'icon': '⚔️',
        'desc': '提升武斗棋子的攻击/闪避技能成功率并附加固定穿透伤害。',
        'tiers': [
            {'count': 2, 'label': '战斗技能+7，基础伤害+1', 'skill_bonus': 7, 'flat_dmg': 1},
            {'count': 4, 'label': '战斗技能+15，基础伤害+2', 'skill_bonus': 15, 'flat_dmg': 2},
        ],
    },
    '灵召': {
        'id': '灵召', 'name': '灵召', 'icon': '🐾',
        'desc': '大幅强化召唤物生命值与攻击检定技能。',
        'tiers': [
            {'count': 2, 'label': '召唤物HP×1.25、技能+8', 'summon_hp_mult': 1.25, 'summon_skill_bonus': 8},
            {'count': 4, 'label': '召唤物HP×1.55、技能+16', 'summon_hp_mult': 1.55, 'summon_skill_bonus': 16},
        ],
    },
    '破空': {
        'id': '破空', 'name': '破空', 'icon': '🕊️',
        'desc': '提升敏捷、移动预算与远程攻击射程。',
        'tiers': [
            {'count': 2, 'label': '移动+1格，远射程+1，敏捷+6', 'move_bonus': 1, 'range_bonus': 1, 'dex_bonus': 6},
            {'count': 4, 'label': '移动+2格，远射程+2，敏捷+12', 'move_bonus': 2, 'range_bonus': 2, 'dex_bonus': 12},
        ],
    },
    '秘愈': {
        'id': '秘愈', 'name': '秘愈', 'icon': '🌿',
        'desc': '扩展阵法范围并在战斗开始为全队提供守护屏障。',
        'tiers': [
            {'count': 2, 'label': '阵法半径+1，全队开局+4护盾', 'zone_radius_bonus': 1, 'team_shield': 4, 'flat_hp': 2},
            {'count': 4, 'label': '全队+6护盾、最大体力+4、每轮+1 MP', 'zone_radius_bonus': 1, 'team_shield': 6, 'flat_hp': 4, 'round_mp_regen': 1},
        ],
    },
}

AUGMENTS = [
    {'id': 'aug_reserves', 'name': '后备扩编', 'tier': '备战', 'desc': '本局永久解锁 2 个额外备战席，最多可用 12 格。'},
    {'id': 'aug_econ', 'name': '星辉投资', 'tier': '经济', 'desc': '立即获得 8 金币，且你的利息上限由 +5 提升至 +7。', 'instant_gold': 8, 'max_interest': 7},
    {'id': 'aug_xp', 'name': '秘典研习', 'tier': '经验', 'desc': '立即获得 6 点经验与 2 次免费商店刷新。', 'instant_xp': 6, 'free_rerolls': 2},
    {'id': 'aug_reroll', 'name': '黄金牌库', 'tier': '商店', 'desc': '立即获得 3 次免费刷新与 3 金币，刷新时更易搜到高费棋子。', 'instant_gold': 3, 'free_rerolls': 3},
    {'id': 'aug_pop', 'name': '星核扩容', 'tier': '人口', 'desc': '你的最大上阵人口永久 +1（7 级时最多可上阵 9 人）。', 'pop_bonus': 1},
    {'id': 'aug_bastion', 'name': '钢铁前线', 'tier': '防御', 'desc': '全队前排或掩体格减伤 +18%，开局获得 6 点护盾。', 'front_cover_dr_pct': 18, 'team_shield': 6},
    {'id': 'aug_execute', 'name': '绝地斩魄', 'tier': '输出', 'desc': '全队对体力低于 50% 的敌人伤害 +20%，低于 30% 时再 +20%。', 'low_hp_bonuses': [(0.5, 20), (0.3, 20)]},
    {'id': 'aug_blood', 'name': '血月盛宴', 'tier': '续航', 'desc': '所有友方单位获得 16% 全能汲取，溢出血量转为护盾。', 'bloodmoon_leech_pct': 16},
    {'id': 'aug_swift', 'name': '极速机动', 'tier': '空间', 'desc': '全队移动力 +2 格，远程射程 +1 格，闪避 +8。', 'move_bonus': 2, 'range_bonus': 1, 'dodge_bonus': 8},
    {'id': 'aug_mana', 'name': '法力洪流', 'tier': '魔力', 'desc': '全队每轮恢复 +2 MP，初始魔力上限与当前魔力 +4。', 'round_mp_regen': 2, 'flat_mp': 4},
    {'id': 'aug_zone', 'name': '阵域扩展', 'tier': '阵法', 'desc': '全队领域半径 +1，主动技能冷却缩短 1 回合。', 'zone_radius_bonus': 1, 'cd_reduction': 1},
    {'id': 'aug_summon', 'name': '英灵统御', 'tier': '召唤', 'desc': '我方所有召唤物体力×1.35，攻击技能命中 +12。', 'summon_hp_mult': 1.35, 'summon_skill_bonus': 12},
    {'id': 'aug_precision', 'name': '精密准则', 'tier': '技巧', 'desc': '全队所有攻击技能 +10，基础伤害 +2。', 'skill_bonus': 10, 'flat_dmg': 2},
    {'id': 'aug_titan', 'name': '不屈意志', 'tier': '体魄', 'desc': '全队最大体力 +25% 且受到任何伤害固定减免 1 点。', 'hp_pct': 25, 'flat_dr': 1},
    {'id': 'aug_pair', 'name': '双星奇点', 'tier': '奇遇', 'desc': '立刻为你招募 1 位随机 2 费核心棋子（优先凑对），并返还 3 金币。', 'instant_gold': 3, 'gift_cost': 2},
]

PVE_WAVES = [
    {'wave': 1, 'name': '星屑巡逻兵', 'arena': 'autochess_compact', 'units': [('Y1', 1), ('Y8', 1)]},
    {'wave': 2, 'name': '火焰与星光', 'arena': 'autochess_standard', 'units': [('Y2', 1), ('Y4', 1), ('Y3', 1)]},
    {'wave': 3, 'name': '甜点守卫阵', 'arena': 'autochess_standard', 'units': [('Y3', 1), ('Y10', 1), ('Y8', 2)]},
    {'wave': 4, 'name': '霜雪拦截网', 'arena': 'autochess_standard', 'units': [('Y1', 2), ('Y6', 1), ('Y2', 2)]},
    {'wave': 5, 'name': '血月游猎团', 'arena': 'autochess_standard', 'units': [('Y5', 2), ('Y11', 2), ('Y8', 1)]},
    {'wave': 6, 'name': '像素轰炸队', 'arena': 'autochess_citadel', 'units': [('Y14', 2), ('Y15', 1), ('Y13', 1), ('Y10', 2)]},
    {'wave': 7, 'name': '生灵圣愈阵', 'arena': 'autochess_citadel', 'units': [('Y9', 2), ('Y18', 2), ('Y3', 2), ('Y4', 2)]},
    {'wave': 8, 'name': '空天强袭队', 'arena': 'autochess_standard', 'units': [('Y13', 2), ('Y5', 2), ('Y14', 2), ('Y6', 2), ('Y7', 1)]},
    {'wave': 9, 'name': '四象空间壁', 'arena': 'autochess_citadel', 'units': [('Y12', 2), ('Y9', 2), ('Y15', 2), ('Y10', 2), ('Y4', 2)]},
    {'wave': 10, 'name': '血律统御者', 'arena': 'autochess_citadel', 'units': [('Y17', 2), ('Y19', 2), ('Y5', 2), ('Y7', 2), ('Y1', 2)]},
    {'wave': 11, 'name': '幻月星辰议会', 'arena': 'autochess_citadel', 'units': [('Y16', 2), ('Y12', 2), ('Y4', 3), ('Y7', 2), ('Y15', 2)]},
    {'wave': 12, 'name': '终焉星序共鸣', 'arena': 'autochess_citadel', 'units': [('Y12', 3), ('Y16', 2), ('Y17', 2), ('Y7', 2), ('Y13', 2), ('Y15', 2)]},
]


HALF_HS_STAR_OVERRIDES = {
    'Y16': {1: {'hp_mult': 0.80}},
    'Y6': {
        1: {'staff_dmg': '+1d6', 'staff_shield': None, 'disable_veil': False, 'veil_dr': -5},
        2: {'staff_shield': '1d4', 'disable_veil': False, 'veil_dr': -8},
    },
}


def normalize_ruleset(ruleset=None):
    return 'half_hs' if ruleset == 'half_hs' else DEFAULT_RULESET


def get_unit_cost(serial, ruleset=DEFAULT_RULESET):
    if ruleset == 'half_hs' and serial in HALF_HS_COST_OVERRIDES:
        return HALF_HS_COST_OVERRIDES[serial]
    return UNIT_CATALOG[serial]['cost']


def get_bihami_cake_scaling(star, ruleset=DEFAULT_RULESET):
    base = BIHAMI_CAKE_SCALING.get(star)
    if base is None:
        return None
    if ruleset == 'half_hs':
        scaling = {**base, **HALF_HS_BIHAMI_CAKE_OVERRIDES.get(star, {})}
        if star == 2 and Y8_SCREEN_VARIANT == 'nerf2':
            scaling['combat_bonus'] = 12
        return scaling
    return dict(base)


def get_level_table(ruleset=DEFAULT_RULESET):
    return LEVEL_TABLE_HALF_HS if ruleset == 'half_hs' else LEVEL_TABLE


def get_catalog_units(ruleset=DEFAULT_RULESET):
    return {serial: dict(meta, cost=get_unit_cost(serial, ruleset))
            for serial, meta in UNIT_CATALOG.items()}


def _effective_star_override(serial, star, ruleset):
    shared = SHARED_STAR_OVERRIDES.get(serial, {}).get(star, {})
    if ruleset == 'half_hs':
        return {**shared, **HALF_HS_STAR_OVERRIDES.get(serial, {}).get(star, {})}
    return shared


def _summon_hp_offset(meta, ruleset):
    return 1.0 if ruleset == 'half_hs' else float(meta.get('summon_hp_mult_offset', 1.0) or 1.0)


def _half_hs_attributes(get_attr, serial):
    from combat.battle_engine import ALL_COMBAT_SKILLS

    level = get_attr('等级', 1) or 1
    hp = get_attr('体力上限', get_attr('体力', 10))
    mp = get_attr('魔力上限', get_attr('魔力', 10))
    dodge = get_attr('闪避', 25)

    def boost(value):
        return max(value, min(value + 20, 80))

    combat_skills = ALL_COMBAT_SKILLS + (['弓术'] if serial == 'Y17' else [])
    skills = {skill: boost(get_attr(skill, 0)) for skill in combat_skills if get_attr(skill, 0) > 0}
    return {
        '体力上限': max(1, int(hp * (5 + level) / 2)),
        '魔力上限': max(0, int(mp * (2 + 0.5 * level) / 2)),
        '闪避': boost(dodge),
        '体格': get_attr('体格', 0) + 1,
        '行动力': get_attr('行动力', 8) + 3,
    }, skills


def apply_half_hs_transform(engine, uid, serial):
    from combat.battle_engine import _DB_TABLE

    char = engine.get_char(uid)
    stats, skills = _half_hs_attributes(char.get_attr, serial)
    stats.update({'体力': stats['体力上限'], '魔力': stats['魔力上限']})
    char.hs_orig = {key: char.get_attr(key) for key in stats}
    char.hs_orig['skills'] = {key: char.get_attr(key) for key in skills}
    char.hs_transformed = True
    for key, value in {**stats, **skills}.items():
        char.set_attr(key, value)
    char.set_str('db', _DB_TABLE.get(int(stats['体格']), '0'))


def build_half_hs_summon_templates():
    from catalog.characters_data import SUMMON_TEMPLATES

    snapshot = copy.deepcopy(SUMMON_TEMPLATES)
    for name, template in snapshot.items():
        if not isinstance(template, dict) or template.get('_meta') or name == '虚假之月':
            continue
        for field in ('HP', 'MP', 'shield_block'):
            value = template.get(field)
            if isinstance(value, (int, float)) and value > 0:
                template[field] = max(1, round(value * 0.5))
    return snapshot


def _star_mp(serial, base_mp, scale):
    value = base_mp * scale
    return int(value + 0.5) if serial in ('Y18', 'Y19') else round(value)


def _pick_tier(syn_def, count):
    active = None
    for tier in syn_def['tiers']:
        if count >= tier['count']:
            active = tier
    return active


def compute_active_synergies(board_units):
    """Count distinct champion serials on board and compute active synergy tiers."""
    distinct = set()
    for u in board_units or ():
        serial = u.get('serial') if isinstance(u, dict) else getattr(u, 'serial', '')
        if serial in UNIT_CATALOG:
            distinct.add(serial)

    counts = {syn_id: 0 for syn_id in SYNERGIES}
    for serial in distinct:
        for trait in UNIT_CATALOG[serial]['traits']:
            if trait in counts:
                counts[trait] += 1

    active = {}
    for syn_id, syn_def in SYNERGIES.items():
        cnt = counts[syn_id]
        tier = _pick_tier(syn_def, cnt)
        if cnt > 0 or tier is not None:
            active[syn_id] = {
                'id': syn_id,
                'name': syn_def['name'],
                'icon': syn_def['icon'],
                'count': cnt,
                'next_tier': next((t['count'] for t in syn_def['tiers'] if t['count'] > cnt), None),
                'max_tier': syn_def['tiers'][-1]['count'],
                'active_tier': tier,
                'desc': syn_def['desc'],
            }
    return active


def apply_autochess_modifiers(engine, team_code, unit_configs, active_synergies, augments=None,
                             ruleset=DEFAULT_RULESET):
    """Instantiate board units onto ``engine`` with star, synergy, and augment scaling.

    Never mutates global ALL_CHARACTERS or engine defaults outside autochess dicts.
    """
    ruleset = normalize_ruleset(ruleset)
    if ruleset == 'half_hs' and getattr(engine, '_summon_templates_snapshot', None) is None:
        engine._summon_templates_snapshot = build_half_hs_summon_templates()
    augments = list(augments or ())
    aug_defs = {a['id']: a for a in AUGMENTS}
    resolved_augs = [aug_defs[a] if isinstance(a, str) and a in aug_defs else a for a in augments]

    team_mod = getattr(engine, '_autochess_team_mods', None)
    if team_mod is None:
        team_mod = {}
        engine._autochess_team_mods = team_mod
    t_cfg = team_mod.setdefault(team_code, {'round_mp_regen': 0})

    unit_mods = getattr(engine, '_autochess_unit_mods', None)
    if unit_mods is None:
        unit_mods = {}
        engine._autochess_unit_mods = unit_mods

    range_bonus = getattr(engine, '_autochess_range_bonus', None)
    if range_bonus is None:
        range_bonus = {}
        engine._autochess_range_bonus = range_bonus

    move_bonus = getattr(engine, '_autochess_move_bonus', None)
    if move_bonus is None:
        move_bonus = {}
        engine._autochess_move_bonus = move_bonus

    if not getattr(engine, '_autochess_range_overrides', None):
        engine._autochess_range_overrides = dict(AUTOCHESS_RANGE_OVERRIDES)

    team_shield_total = 0
    team_flat_hp = 0
    team_hp_pct = 0
    team_flat_mp = 0
    team_dodge_bonus = 0
    team_skill_bonus = 0
    team_flat_dmg = 0
    team_flat_dr = 0
    team_front_cover_dr = 0
    team_bloodmoon = 0
    team_cd_red = 0
    team_summon_hp_mult = 1.0
    team_summon_skill_bonus = 0
    team_zone_radius_bonus = 0
    team_move_bonus = 0
    team_range_bonus = 0
    team_low_hp_bonuses = []

    for syn_id, info in (active_synergies or {}).items():
        tier = info.get('active_tier')
        if not tier:
            continue
        t_cfg['round_mp_regen'] += int(tier.get('round_mp_regen', 0) or 0)
        team_shield_total += int(tier.get('team_shield', 0) or 0)
        team_flat_hp += int(tier.get('flat_hp', 0) or 0)

    for aug in resolved_augs:
        if not isinstance(aug, dict):
            continue
        t_cfg['round_mp_regen'] += int(aug.get('round_mp_regen', 0) or 0)
        team_shield_total += int(aug.get('team_shield', 0) or 0)
        team_hp_pct += int(aug.get('hp_pct', 0) or 0)
        team_flat_mp += int(aug.get('flat_mp', 0) or 0)
        team_dodge_bonus += int(aug.get('dodge_bonus', 0) or 0)
        team_skill_bonus += int(aug.get('skill_bonus', 0) or 0)
        team_flat_dmg += int(aug.get('flat_dmg', 0) or 0)
        team_flat_dr += int(aug.get('flat_dr', 0) or 0)
        team_front_cover_dr += int(aug.get('front_cover_dr_pct', 0) or 0)
        team_bloodmoon += int(aug.get('bloodmoon_leech_pct', 0) or 0)
        team_cd_red += int(aug.get('cd_reduction', 0) or 0)
        if aug.get('summon_hp_mult'):
            team_summon_hp_mult *= float(aug['summon_hp_mult'])
        team_summon_skill_bonus += int(aug.get('summon_skill_bonus', 0) or 0)
        team_zone_radius_bonus += int(aug.get('zone_radius_bonus', 0) or 0)
        team_move_bonus += int(aug.get('move_bonus', 0) or 0)
        team_range_bonus += int(aug.get('range_bonus', 0) or 0)
        for pair in (aug.get('low_hp_bonuses') or ()):
            team_low_hp_bonuses.append(tuple(pair))

    spawned_uids = []
    unit_shields = {}
    for cfg in unit_configs:
        uid = cfg['uid']
        serial = cfg['serial']
        star = max(1, min(3, int(cfg.get('star', 1) or 1)))
        raw = CHAR_DATA_BY_SERIAL[serial]
        cdata = copy.deepcopy(raw)
        cdata['name'] = f"{raw['name']}{'★' * star if star > 1 else ''}"
        if serial == 'Y8':
            for spell in cdata['spells']:
                feast_item = BIHAMI_FEAST_ITEMS.get(spell.get('skill_id'))
                if not feast_item:
                    continue
                if star == 1:
                    if ruleset != 'half_hs' or feast_item != '蛋糕HP':
                        spell['_disabled'] = True
                        continue
                    for effect in spell.get('effects', []):
                        effect.update(copy.deepcopy(HALF_HS_Y8_STAR1_FEAST_OVERRIDES))
                spell['_once_per_battle'] = True
                if star == 2 and feast_item == '蛋糕幸运':
                    spell['effects'] = [e for e in spell['effects'] if e.get('制造物模板') == feast_item]
        star_ov = _effective_star_override(serial, star, ruleset)
        if serial == 'Y17' and star_ov.get('guard_dr') is not None:
            guard_val = str(star_ov['guard_dr'])
            for spell in cdata.get('spells', []):
                if spell.get('skill_id') == 'Y17-S003':
                    for eff in spell.get('effects', []):
                        if eff.get('辅助效果') == '受到伤害加值':
                            eff['辅助效果值'] = guard_val
        if serial == 'Y7' and star_ov.get('revive_hp_ratio') is not None:
            revive_ratio = float(star_ov['revive_hp_ratio'])
            for spell in cdata.get('spells', []):
                if spell.get('skill_id') == 'Y7-S003':
                    for eff in spell.get('effects', []):
                        if '复活回复比例' in eff:
                            eff['复活回复比例'] = revive_ratio
        if serial == 'Y6':
            for spell in cdata.get('spells', []):
                sid = spell.get('skill_id')
                if sid == 'Y6-S004':
                    if 'staff_dmg' in star_ov:
                        dmg_val = star_ov['staff_dmg']
                        if dmg_val is None:
                            spell['effects'] = [e for e in spell.get('effects', []) if e.get('辅助效果') != '伤害骰加值']
                        else:
                            for eff in spell.get('effects', []):
                                if eff.get('辅助效果') == '伤害骰加值':
                                    eff['辅助效果值'] = str(dmg_val)
                    if 'staff_shield' in star_ov:
                        shield_val = star_ov['staff_shield']
                        if shield_val is None:
                            spell['effects'] = [e for e in spell.get('effects', []) if '护盾值' not in e]
                        else:
                            for eff in spell.get('effects', []):
                                if '护盾值' in eff:
                                    eff['护盾值'] = str(shield_val)
                elif sid == 'Y6-S002':
                    if star_ov.get('disable_veil'):
                        spell['_disabled'] = True
                    elif star_ov.get('veil_dr') is not None:
                        veil_val = str(int(star_ov['veil_dr']))
                        for eff in spell.get('effects', []):
                            if eff.get('辅助效果') == '受到伤害百分比':
                                eff['辅助效果值'] = veil_val
        load_character_to_engine(engine, cdata, uid)
        if ruleset == 'half_hs':
            apply_half_hs_transform(engine, uid, serial)
        char = engine.get_char(uid)
        sc = STAR_SCALING[star]
        meta = UNIT_CATALOG.get(serial, {})
        traits = set(meta.get('traits', ()))

        # Compute effective HP/MP scaling (plus optional Auto-Chess-only per-unit offsets)
        hp_mult = float(star_ov.get('hp_mult', sc['hp_mult']))
        base_hp = char.get_attr('体力上限', char.get_attr('体力', 10)) + int(meta.get('hp_offset', 0) or 0)
        scaled_hp = max(1, int(round(base_hp * hp_mult * (1.0 + team_hp_pct / 100.0))) + team_flat_hp)
        char.set_attr('体力上限', scaled_hp)
        char.set_attr('体力', scaled_hp)

        base_mp = char.get_attr('魔力上限', char.get_attr('魔力', 10))
        scaled_mp = max(0, _star_mp(serial, base_mp, star_ov.get('mp_mult', sc['mp_mult'])) + team_flat_mp)
        char.set_attr('魔力上限', scaled_mp)
        char.set_attr('魔力', scaled_mp)

        # Trait-specific synergy modifiers
        syn_skill = team_skill_bonus + int(star_ov.get('skill_bonus', sc['skill_bonus']))
        syn_dmg_pct = int(meta.get('dmg_pct_offset', 0) or 0) + int(star_ov.get('extra_dmg_pct', 0) or 0)
        syn_flat_dmg = (
            team_flat_dmg
            + int(star_ov.get('flat_dmg', sc['flat_dmg']))
            + int(meta.get('flat_dmg_offset', 0) or 0)
            + int(star_ov.get('extra_flat_dmg', 0) or 0)
        )
        syn_flat_dr = team_flat_dr + int(star_ov.get('flat_dr', sc['flat_dr'])) + int(star_ov.get('extra_flat_dr', 0) or 0)
        syn_front_cover = team_front_cover_dr
        syn_bloodmoon = team_bloodmoon + int(star_ov.get('extra_bloodmoon_leech_pct', 0) or 0)
        syn_cd = team_cd_red
        syn_sum_hp = star_ov.get('summon_hp_mult', sc['summon_hp_mult']) * team_summon_hp_mult * _summon_hp_offset(meta, ruleset)
        syn_sum_sk = star_ov.get('summon_skill_bonus', sc['summon_skill_bonus']) + team_summon_skill_bonus
        syn_zone_r = team_zone_radius_bonus
        syn_mv = team_move_bonus
        syn_rng = team_range_bonus
        syn_low_hp = list(team_low_hp_bonuses)
        u_shield = team_shield_total
        dex_bonus = 0
        dodge_bonus = team_dodge_bonus + (4 if star == 2 else 8 if star == 3 else 0)

        for syn_id in traits:
            tier = (active_synergies or {}).get(syn_id, {}).get('active_tier')
            if not tier:
                continue
            syn_dmg_pct += int(tier.get('dmg_pct', 0) or 0)
            if tier.get('low_hp_bonus'):
                syn_low_hp.append(tuple(tier['low_hp_bonus']))
            syn_cd += int(tier.get('cd_reduction', 0) or 0)
            syn_front_cover += int(tier.get('front_cover_dr_pct', 0) or 0)
            syn_flat_dr += int(tier.get('flat_dr', 0) or 0)
            u_shield += int(tier.get('shield', 0) or 0)
            syn_bloodmoon += int(tier.get('bloodmoon_leech_pct', 0) or 0)
            syn_skill += int(tier.get('skill_bonus', 0) or 0)
            syn_flat_dmg += int(tier.get('flat_dmg', 0) or 0)
            if tier.get('summon_hp_mult'):
                syn_sum_hp *= float(tier['summon_hp_mult'])
            syn_sum_sk += int(tier.get('summon_skill_bonus', 0) or 0)
            syn_mv += int(tier.get('move_bonus', 0) or 0)
            syn_rng += int(tier.get('range_bonus', 0) or 0)
            dex_bonus += int(tier.get('dex_bonus', 0) or 0)
            syn_zone_r += int(tier.get('zone_radius_bonus', 0) or 0)

        if dex_bonus:
            char.set_attr('敏捷', min(92, char.get_attr('敏捷', 50) + dex_bonus))
        if dodge_bonus:
            char.set_attr('闪避', min(85, char.get_attr('闪避', 25) + dodge_bonus))
        if syn_skill:
            for attr_key, val in list(char.attrs.items()):
                if (serial == 'Y19' and attr_key == '剑') or attr_key in ('斗殴', '剑术', '武术', '射击:弓', '弓术', '魔法', '施法', '灵感', '格挡', '盾击', '神秘学', '技艺:演唱', '写作'):
                    if val > 0:
                        char.set_attr(attr_key, min(92, int(val) + syn_skill))

        unit_mods[uid] = {
            'dmg_pct': syn_dmg_pct,
            'flat_dmg': syn_flat_dmg,
            'flat_dr': syn_flat_dr,
            'front_cover_dr_pct': syn_front_cover,
            'bloodmoon_leech_pct': syn_bloodmoon,
            'cd_reduction': syn_cd,
            'summon_hp_mult': syn_sum_hp,
            'summon_skill_bonus': syn_sum_sk,
            'zone_radius_bonus': syn_zone_r,
            'low_hp_bonuses': syn_low_hp,
        }
        if serial == 'Y8':
            cake = get_bihami_cake_scaling(star, ruleset)
            if cake:
                unit_mods[uid].update(cake_star=star, cake_scaling=cake)
        if star_ov.get('zone_heal_hp_mult') is not None:
            unit_mods[uid]['zone_heal_hp_mult'] = float(star_ov['zone_heal_hp_mult'])
        if star_ov.get('zone_heal_mp_mult') is not None:
            unit_mods[uid]['zone_heal_mp_mult'] = float(star_ov['zone_heal_mp_mult'])
        if syn_rng:
            range_bonus[uid] = syn_rng
        if syn_mv:
            move_bonus[uid] = syn_mv
        if u_shield > 0:
            unit_shields[uid] = u_shield
        spawned_uids.append(uid)

    return spawned_uids, unit_shields


def apply_opening_shields(engine, unit_shields):
    """Apply starting barrier effects cleanly after engine.setup_battle initializes storage."""
    if not unit_shields:
        return
    effs = list(engine._get_effects() or [])
    for uid, val in unit_shields.items():
        if val <= 0:
            continue
        effs.append({
            'type': 'shield',
            'value': int(val),
            'remainingRounds': 4,
            'sourceUserId': uid,
            'targetUserId': uid,
            'spellName': '星序护盾',
            'spellIndex': 0,
            'persistent': 0,
        })
    engine._set_effects(effs)


_TIMING_LABELS = {
    '1': '准备/被动',
    '2': '主动作',
    '3': '附加动作',
    '4': '反应',
    '23': '主/附加',
}

_Y14_PHASE_LABELS = {
    0: '切卡',
    1: '魂斗罗',
    2: '最终幻想',
    3: '音速索尼克',
}


def _summarize_wiki_spell_effects(effects):
    parts = []
    seen = set()

    def _add(txt):
        if txt and txt not in seen:
            seen.add(txt)
            parts.append(txt)

    for eff in effects or ():
        et = int(eff.get('type', 0) or 0)
        if eff.get('伤害骰'):
            _add(f"伤害 {eff['伤害骰']}")
        elif eff.get('damage_pct_caster_max_hp'):
            _add(f"按最大体力百分比伤害({eff['damage_pct_caster_max_hp']}%)")
        elif eff.get('damage_table'):
            _add('按命中阶次分级伤害')
        if eff.get('每回合伤害骰'):
            _add(f"持续伤害 {eff['每回合伤害骰']}")
        if eff.get('ignite'):
            _add(f"点燃({eff.get('ignite_dmg_dice') or eff.get('ignite_tick_dmg') or '灼烧'})")
        if eff.get('吸血比例'):
            _add(f"吸血 {int(float(eff['吸血比例']) * 100)}%")
        if eff.get('回复hp'):
            _add(f"回复HP {eff['回复hp']}")
        if eff.get('回复mp'):
            _add(f"回魔 {eff['回复mp']}")
        if eff.get('回复san'):
            _add(f"恢复SAN {eff['回复san']}")
        if eff.get('护盾值'):
            _add(f"护盾 {eff['护盾值']}")
        if et == 5 or eff.get('召唤物模板'):
            tmpl = eff.get('召唤物模板') or '使魔'
            cnt = '实际消耗MP' if tmpl == '锋叶魔物' else eff.get('召唤个数', 1)
            _add(f"召唤 {tmpl}×{cnt}")
        if et == 6 or eff.get('制造物模板'):
            _add(f"制作 {eff.get('制造物模板') or '道具'}")
        if et == 8 or eff.get('作用半径'):
            r = eff.get('作用半径', 0)
            _add(f"半径 {r} 格领域" if r else '触发领域')
        if et == 11 or eff.get('战意削弱概率'):
            _add('削弱敌方战意/输出')
        if et == 18:
            _add('队友濒死救援/急救')
        if et == 19 or eff.get('复活回复比例'):
            _add('复活阵亡友军')
        if eff.get('target_phase') is not None:
            _add(f"切换至形态 {eff['target_phase']}")
        if eff.get('辅助效果'):
            val = eff.get('辅助效果值')
            _add(f"{eff['辅助效果']}" + (f"({val})" if val not in (None, '') else ''))
        if eff.get('冰冻每轮层数'):
            _add('叠加寒霜/冰冻')
        dur = eff.get('持续回合')
        if isinstance(dur, (int, float)):
            if int(dur) > 0 and int(dur) < 90:
                _add(f"持续{int(dur)}轮")
        elif dur:
            _add(f"持续{dur}轮")
    return ' · '.join(parts) if parts else '强化或状态联动技能'


def _build_autochess_skill_spell(sp, eff_range, ruleset):
    spell_copy = copy.deepcopy(sp)
    sp_name = spell_copy.get('name', '')
    if ruleset == 'half_hs' and spell_copy.get('_mp_formula_transformed'):
        spell_copy['消耗mp'] = spell_copy['_mp_formula_transformed']
    if eff_range is not None and sp_name in AUTOCHESS_RANGE_OVERRIDES:
        for eff in spell_copy.get('effects', ()) or ():
            if '射程' in eff or int(eff.get('type', 0) or 0) == 1:
                eff['射程'] = eff_range
    return spell_copy


def _build_autochess_skill_notes(serial, sp, eff_range, ruleset):
    from catalog.characters_data import SUMMON_TEMPLATES

    notes = []
    sp_name = sp.get('name', '')
    effs = sp.get('effects', ()) or ()
    if sp_name in AUTOCHESS_RANGE_OVERRIDES and eff_range is not None:
        notes.append(f'自走棋射程适配为 {eff_range} 格。')
    if ruleset == 'half_hs' and sp.get('_mp_formula_transformed'):
        notes.append(f"觉醒（半变身）模式魔力消耗调整为 {sp['_mp_formula_transformed']} MP。")
    summon_names = [
        e.get('召唤物模板') for e in effs
        if e.get('召唤物模板') and e.get('召唤物模板') != '虚假之月'
    ]
    if serial in ('Y18', 'Y19') and summon_names:
        sname = summon_names[0]
        base_tmpl = SUMMON_TEMPLATES.get(sname) or {}
        base_hp = int(base_tmpl.get('HP', 0) or 0)
        base_mp = int(base_tmpl.get('MP', 0) or 0)
        if base_hp > 0:
            if ruleset == 'half_hs':
                half_hp = max(1, round(base_hp * 0.5))
                if base_mp > 0:
                    half_mp = max(1, round(base_mp * 0.5))
                    notes.append(f'半变身模式召唤物采用半量模板属性：{sname} 生命 {half_hp} / 魔力 {half_mp}（常规 {base_hp} / {base_mp}）。')
                else:
                    notes.append(f'半变身模式召唤物采用半量模板属性：{sname} 生命 {half_hp}（常规 {base_hp}）。')
            else:
                if base_mp > 0:
                    notes.append(f'常规模式召唤物模板：{sname} 生命 {base_hp} / 魔力 {base_mp}。')
                else:
                    notes.append(f'常规模式召唤物模板：{sname} 生命 {base_hp}。')
    elif ruleset == 'half_hs' and summon_names:
        notes.append('半变身模式召唤物采用半量模板属性（见上方召唤物参数）。')

    if serial == 'Y12' and sp_name == '空间引入':
        if ruleset == 'half_hs':
            notes.append('觉醒模式取消常规 ×0.55 召唤物折减（1★/2★/3★ 召唤物生命倍率 ×1 / ×1.5 / ×2.65）。')
        else:
            notes.append('常规模式召唤物生命与盾牌耐久折减 ×0.55（1★/2★/3★ 召唤物生命倍率 ×0.55 / ×0.825 / ×1.4575）。')

    if serial == 'Y6' and sp_name in ('雪之法杖', '雪幕'):
        for star in (1, 2, 3):
            ov = _effective_star_override('Y6', star, ruleset)
            parts = []
            if sp_name == '雪之法杖':
                if 'staff_dmg' in ov:
                    parts.append('不提供伤害附魔' if ov['staff_dmg'] is None else f"伤害附魔 {ov['staff_dmg']}")
                if 'staff_shield' in ov:
                    parts.append('不提供护盾' if ov['staff_shield'] is None else f"护盾 {ov['staff_shield']}")
            elif sp_name == '雪幕':
                if ov.get('disable_veil'):
                    parts.append('未解锁（3★ 解锁）')
                elif ov.get('veil_dr') is not None:
                    parts.append(f"减伤 {int(ov['veil_dr'])}%")
            if parts:
                notes.append(f"{star}★：{'，'.join(parts)}。")
    elif serial == 'Y7' and sp_name in ('治愈领域', '返生之花'):
        for star in (1, 2, 3):
            ov = _effective_star_override('Y7', star, ruleset)
            if sp_name == '治愈领域':
                parts = []
                if 'zone_heal_hp_mult' in ov:
                    parts.append(f"HP 回复 ×{ov['zone_heal_hp_mult']:g}")
                if 'zone_heal_mp_mult' in ov:
                    parts.append(f"MP 回复 ×{ov['zone_heal_mp_mult']:g}")
                if parts:
                    notes.append(f"{star}★：{'，'.join(parts)}。")
            elif sp_name == '返生之花' and 'revive_hp_ratio' in ov:
                notes.append(f"{star}★：复活生命比例 {int(round(float(ov['revive_hp_ratio']) * 100))}%。")
    elif serial == 'Y8':
        if sp_name == '最后的款待-恢复':
            if ruleset == 'half_hs':
                notes.append('1★ 解锁弱化恢复款待（每场一次，HP/MP 蛋糕各最多 3 份）；2★ 及以上强化为完整恢复款待（每场一次）。')
            else:
                notes.append('2★ 解锁恢复款待，每场可施放一次。')
        elif sp_name == '最后的款待-进攻':
            notes.append('2★ 解锁进攻款待（分发幸运蛋糕），3★ 额外分发轻盈蛋糕；每场可施放一次。')
        elif sp_name in ('美味的蛋糕', '甜甜的蛋糕', '轻盈蛋糕', '幸运蛋糕'):
            for star in BIHAMI_CAKE_SCALING:
                cake = get_bihami_cake_scaling(star, ruleset)
                if sp_name in ('美味的蛋糕', '甜甜的蛋糕'):
                    notes.append(f"{star}★：蛋糕回复 ×{cake['recovery_mult']:g}，附带闪避或斗殴 +{cake['combat_bonus']}（{cake['combat_rounds']} 回合）。")
                elif sp_name == '轻盈蛋糕':
                    notes.append(f"{star}★：轻盈行动力 +{cake['move_bonus']}（{cake['utility_rounds']} 回合）。")
                elif sp_name == '幸运蛋糕':
                    notes.append(f"{star}★：幸运奖励骰 +1（{cake['utility_rounds']} 回合）。")
    elif serial == 'Y17' and 'Y17' in SHARED_STAR_OVERRIDES:
        if sp_name == '凝血式-守':
            for star, ov in SHARED_STAR_OVERRIDES['Y17'].items():
                if 'guard_dr' in ov:
                    notes.append(f"{star}★：凝血护甲减伤固定为 {ov['guard_dr']}。")
        elif sp_name == '血月斩击':
            for star, ov in SHARED_STAR_OVERRIDES['Y17'].items():
                if ov.get('extra_bloodmoon_leech_pct'):
                    notes.append(f"{star}★：血月斩击额外吸血 +{ov['extra_bloodmoon_leech_pct']}%。")
    elif serial == 'Y18' and sp_name == '四季之歌·夏':
        notes.append('自走棋模式中，后排队友受近战攻击后可跃迁至夏域内安全格。')
    return notes


def _build_wiki_passives(passive_rules):
    if not isinstance(passive_rules, dict) or not passive_rules:
        return []
    out = []
    if 'seasons' in passive_rules:
        out.append('夏秋强化春之召唤。夏域开启时光通道，秋域凋零，冬域第三轮消耗剩余魔力引爆。')
    if 'burn_autumn' in passive_rules:
        out.append('锋叶与秋风矛累积印记。焚羽按完整层数增伤，夕阳启动后在施放位置引爆。')
    if 'frost' in passive_rules:
        fr = passive_rules['frost']
        out.append(
            f"寒霜机制：命中叠加寒霜，引爆造成 {fr.get('burst', '1d10+1d6+2')} 伤害与 "
            f"{fr.get('dot', '1d4+2')} 持续冻伤，附带目标闪避/移速惩罚及友方周期回复。"
        )
    if 'cartridge' in passive_rules:
        cr = passive_rules['cartridge']
        out.append(
            f"街机三卡带：可切换魂斗罗 / 最终幻想 / 音速索尼克三形态（基础切换冷却 "
            f"{cr.get('cooldown', 3)} 回合），累计充能达 {cr.get('limit_cap', 5)} / "
            f"冲刺 {cr.get('dash_distance', 8)} 格解锁高阶技能。"
        )
    if 'cloak' in passive_rules:
        ck = passive_rules['cloak']
        out.append(
            f"魔导披风：免疫 <= {ck.get('immune_max', 3)} 点微伤，中等伤害减至 "
            f"{ck.get('middle_damage', 3)}，高伤倍率 ×{ck.get('high_multiplier', 0.6)}，受击 +{ck.get('mp_per_hit', 1)} MP。"
        )
    if 'moon' in passive_rules:
        mn = passive_rules['moon']
        out.append(
            f"虚假之月：技能积攒月能层数（满 {mn.get('ultimate_threshold', 20)} 层释放全额月光炮），"
            f"弓术攻击额外 +{mn.get('bow_extra_mp', 1)} MP。"
        )
    if 'phantom' in passive_rules:
        out.append('幻影秘术：按幻影检定阶次获得额外增伤/回蓝等辅助修正。')
    return out


def build_unit_wiki(serial, ruleset=DEFAULT_RULESET):
    """Build Auto-Chess-specific wiki data strictly matching Auto-Chess mechanics and stats."""
    ruleset = normalize_ruleset(ruleset)
    meta = UNIT_CATALOG[serial]
    cost = get_unit_cost(serial, ruleset)
    raw = CHAR_DATA_BY_SERIAL[serial]
    attrs = raw.get('attrs', {}) or {}
    str_attrs = raw.get('str_attrs', {}) or {}
    passive_rules = raw.get('passive_rules') or {}
    if ruleset == 'half_hs':
        stats, skills = _half_hs_attributes(attrs.get, serial)
        attrs = {**attrs, **stats, **skills}

    base_hp = int(attrs.get('体力上限', attrs.get('体力', 10)) or 10) + int(meta.get('hp_offset', 0) or 0)
    base_mp = int(attrs.get('魔力上限', attrs.get('魔力', 10)) or 0)
    mov = int(attrs.get('行动力', 8) or 0)
    extra_acts = int(attrs.get('额外行动数', 0) or 0)
    tactical_move = 0 if mov <= 0 else min(8, max(2, math.ceil(mov / 2)))
    main_actions = max(1, (mov + 1) // 5 + extra_acts)
    dex = int(attrs.get('敏捷', 50) or 50)
    base_dodge = int(attrs.get('闪避', 25) or 25)
    can_block = bool(attrs.get('可格挡'))
    block_val = int(attrs.get('格挡', 0) or 0) if can_block else 0
    flying = serial in ('Y5', 'Y13')

    sum_hp_off = _summon_hp_offset(meta, ruleset)
    tuning_notes = []
    if ruleset == 'half_hs':
        tuning_notes.append('半变身：开局使用 1/2 经典变身和半量召唤物模板')
    if serial == 'Y8':
        tuning_notes.append('1★ 使用基础蛋糕效果')
        for star in BIHAMI_CAKE_SCALING:
            cake = get_bihami_cake_scaling(star, ruleset)
            tuning_notes.append(
                f"{star}★ 蛋糕回复 ×{cake['recovery_mult']:g}，闪避或斗殴 +{cake['combat_bonus']}"
                f"（{cake['combat_rounds']} 回合），轻盈 MOV +{cake['move_bonus']}、"
                f"幸运奖励骰 +1（各 {cake['utility_rounds']} 回合）"
            )
        if ruleset == 'half_hs':
            tuning_notes.append('1★ 解锁弱化恢复款待，每场一次。生命和魔力蛋糕分别分发，每种最多 3 份。')
            tuning_notes.append('2★ 强化恢复款待并解锁进攻款待。进攻款待分发幸运蛋糕，3★ 额外分发轻盈蛋糕。各款待每场可施放一次。')
        else:
            tuning_notes.append('2★ 解锁恢复款待和进攻款待。进攻款待分发幸运蛋糕，3★ 额外分发轻盈蛋糕。各款待每场可施放一次。')
    if serial == 'Y17' and 'Y17' in SHARED_STAR_OVERRIDES:
        for star, ov in SHARED_STAR_OVERRIDES['Y17'].items():
            total_pct = int(meta.get('dmg_pct_offset', 0) or 0) + int(ov.get('extra_dmg_pct', 0) or 0)
            total_fd = (
                STAR_SCALING[star]['flat_dmg']
                + int(meta.get('flat_dmg_offset', 0) or 0)
                + int(ov.get('extra_flat_dmg', 0) or 0)
            )
            total_dr = STAR_SCALING[star]['flat_dr'] + int(ov.get('extra_flat_dr', 0) or 0)
            tuning_notes.append(
                f"{star}★ 血律强化：体力倍率 ×{ov['hp_mult']:g}，总输出倍率 +{total_pct}%，"
                f"附加伤害 +{total_fd}，固定减伤 {total_dr}，额外吸血 +{ov['extra_bloodmoon_leech_pct']}%，"
                f"凝血式-守减伤 {ov['guard_dr']}"
            )
    if meta.get('hp_offset'):
        hp_off = int(meta['hp_offset'])
        tuning_notes.append(f"自走棋基础体力 {'+' if hp_off > 0 else ''}{hp_off}")
    if meta.get('dmg_pct_offset'):
        pct_off = int(meta['dmg_pct_offset'])
        tuning_notes.append(f"自走棋输出倍率 {'+' if pct_off > 0 else ''}{pct_off}%")
    if meta.get('flat_dmg_offset'):
        fd_off = int(meta['flat_dmg_offset'])
        tuning_notes.append(f"自走棋附加伤害 {'+' if fd_off > 0 else ''}{fd_off}")
    if abs(sum_hp_off - 1.0) > 1e-9:
        tuning_notes.append(f"自走棋召唤物生命/格挡盾 ×{sum_hp_off:g}")

    star_stats = {}
    for star in (1, 2, 3):
        sc = STAR_SCALING[star]
        ov = _effective_star_override(serial, star, ruleset)
        hp_mult = float(ov.get('hp_mult', sc['hp_mult']))
        if serial != 'Y17':
            labels = {
                'hp_mult': ('体力倍率', '×'),
                'skill_bonus': ('技能', '+'),
                'flat_dmg': ('附加伤害', '+'),
                'flat_dr': ('固定减伤', ''),
                'summon_hp_mult': ('召唤物体力倍率', '×'),
                'summon_skill_bonus': ('召唤物技能', '+'),
                'extra_dmg_pct': ('额外伤害百分比', '+'),
                'extra_flat_dmg': ('额外附伤', '+'),
                'extra_bloodmoon_leech_pct': ('额外吸血百分比', '+'),
                'zone_heal_hp_mult': ('治愈领域HP回复', '×'),
                'zone_heal_mp_mult': ('治愈领域MP回复', '×'),
            }
            changes = [f'{label} {prefix}{ov[key]:g}' for key, (label, prefix) in labels.items() if key in ov]
            if 'revive_hp_ratio' in ov:
                changes.append(f"返生之花复活生命 {int(round(float(ov['revive_hp_ratio']) * 100))}%")
            if 'staff_dmg' in ov and ov['staff_dmg'] != '+1d6':
                dmg_val = ov['staff_dmg']
                changes.append('雪之法杖不提供伤害附魔' if dmg_val is None else f'雪之法杖伤害附魔 {dmg_val}')
            if 'staff_shield' in ov:
                shield_val = ov['staff_shield']
                changes.append('雪之法杖不提供护盾' if shield_val is None else f'雪之法杖护盾 {shield_val}')
            if ov.get('disable_veil'):
                changes.append('雪幕未解锁（3★ 解锁）')
            elif ov.get('veil_dr') is not None:
                changes.append(f"雪幕减伤 {int(ov['veil_dr'])}%")
            if changes:
                tuning_notes.append(f'{star}★ ' + '，'.join(changes))
        star_stats[str(star)] = {
            'star': star,
            'hp': max(1, int(round(base_hp * hp_mult))),
            'mp': max(0, _star_mp(serial, base_mp, ov.get('mp_mult', sc['mp_mult']))),
            'skill_bonus': int(ov.get('skill_bonus', sc['skill_bonus'])),
            'flat_dmg': int(ov.get('flat_dmg', sc['flat_dmg'])) + int(meta.get('flat_dmg_offset', 0) or 0) + int(ov.get('extra_flat_dmg', 0) or 0),
            'flat_dr': int(ov.get('flat_dr', sc['flat_dr'])) + int(ov.get('extra_flat_dr', 0) or 0),
            'dodge': min(85, base_dodge + (4 if star == 2 else 8 if star == 3 else 0)),
            'summon_hp_mult': round(float(ov.get('summon_hp_mult', sc['summon_hp_mult'])) * sum_hp_off, 4),
            'summon_skill_bonus': int(ov.get('summon_skill_bonus', sc['summon_skill_bonus'])),
        }

    skill_candidates = [
        (k, int(attrs[k]))
        for k in ('斗殴', '剑', '剑术', '武术', '射击:弓', '弓术')
        if int(attrs.get(k, 0) or 0) > 0
    ]
    best_skill_name, best_skill_val = max(skill_candidates, key=lambda x: x[1], default=('斗殴', 50))

    skills_wiki = []
    for sp in raw.get('spells', ()):
        sp_name = sp.get('name', '未命名技能')
        effs = sp.get('effects', ()) or ()
        phase = int(sp.get('phase', 0) or 0)
        if serial == 'Y14':
            phase_label = _Y14_PHASE_LABELS.get(phase, f'形态{phase}')
        else:
            phase_label = f'形态{phase}' if phase > 0 else ''

        if sp_name in AUTOCHESS_RANGE_OVERRIDES:
            eff_range = AUTOCHESS_RANGE_OVERRIDES[sp_name]
        else:
            raw_ranges = [int(e['射程']) for e in effs if isinstance(e.get('射程'), (int, float)) and e['射程'] > 0]
            if not raw_ranges:
                eff_range = None
            else:
                mr = max(raw_ranges)
                eff_range = meta['range'] if mr >= 90 else mr

        cd_vals = [
            int(v)
            for v in ([sp.get('cooldown_rounds', 0)] + [e.get('cooldown_rounds', 0) for e in effs])
            if isinstance(v, (int, float)) or (isinstance(v, str) and v.isdigit())
        ] or [0]
        cooldown = max(cd_vals)
        if serial == 'Y14' and sp_name.startswith('卡带切换'):
            cooldown = int((passive_rules.get('cartridge') or {}).get('cooldown', 3) or 3)

        skills_wiki.append({
            'name': sp_name,
            'timing': _TIMING_LABELS.get(str(sp.get('timing', '2')), str(sp.get('timing', '主动作'))),
            'phase': phase,
            'phase_label': phase_label,
            'mp_cost': ((sp.get('_mp_formula_transformed') if ruleset == 'half_hs' else None)
                        or sp.get('消耗mp', 0)),
            'range': eff_range,
            'cooldown': cooldown,
            'summary': _summarize_wiki_spell_effects(effs),
            'spell': _build_autochess_skill_spell(sp, eff_range, ruleset),
            'autochess_notes': _build_autochess_skill_notes(serial, sp, eff_range, ruleset),
        })

    return {
        'serial': serial,
        'name': meta['name'],
        'cost': cost,
        'pool_count': POOL_COUNTS[cost],
        'role': meta['role'],
        'traits': list(meta['traits']),
        'range': meta['range'],
        'tag': meta['tag'],
        'blurb': meta['blurb'],
        'emblem': meta['emblem'],
        'accent': meta['accent'],
        'emblem_url': meta['emblem_url'],
        'default_token_url': meta['default_token_url'],
        'mov': mov,
        'tactical_move': tactical_move,
        'main_actions': main_actions,
        'dex': dex,
        'dodge': base_dodge,
        'can_block': can_block,
        'block_val': block_val,
        'flying': flying,
        'tuning_notes': tuning_notes,
        'star_stats': star_stats,
        'attrs': copy.deepcopy(attrs),
        'str_attrs': copy.deepcopy(str_attrs),
        'passive_rules': copy.deepcopy(passive_rules),
        'blood_rules': copy.deepcopy(raw.get('blood_rules') or {}),
        'initial_phase': raw.get('initial_phase', 0),
        'initial_weapon': raw.get('initial_weapon', ''),
        '初始血液': raw.get('初始血液', 0),
        'basic_attack': {
            'skill_name': best_skill_name,
            'skill_val': best_skill_val,
            'dice': str_attrs.get('伤害值') or '1d4',
            'pierce': bool(attrs.get('伤害贯穿')),
        },
        'passives': _build_wiki_passives(passive_rules),
        'skills': skills_wiki,
        'lore': get_unit_lore(serial),
    }


def catalog_summary(ruleset=DEFAULT_RULESET):
    """Return UI-friendly catalog metadata dictionary."""
    from catalog.characters_data import ITEM_TEMPLATES, SUMMON_TEMPLATES

    ruleset = normalize_ruleset(ruleset)
    levels = get_level_table(ruleset)
    summon_templates = (
        build_half_hs_summon_templates()
        if ruleset == 'half_hs'
        else copy.deepcopy(SUMMON_TEMPLATES)
    )
    return {
        'ruleset': ruleset,
        'units': sorted(get_catalog_units(ruleset).values(), key=lambda u: (u['cost'], u['serial'])),
        'wiki_units': {s: build_unit_wiki(s, ruleset) for s in sorted(UNIT_CATALOG, key=lambda x: int(x[1:]))},
        'summon_templates': summon_templates,
        'item_templates': copy.deepcopy(ITEM_TEMPLATES),
        'story_index': list_story_index(),
        'synergies': list(SYNERGIES.values()),
        'augments': AUGMENTS,
        'levels': levels,
        'level_table': levels,
        'pool_counts': POOL_COUNTS,
        'pool_counts_8p': dict(POOL_COUNTS_8P),
        'lobby_player_counts': list(LOBBY_PLAYER_COUNTS),
        'pool_counts_by_players': {str(k): dict(v) for k, v in POOL_COUNTS_BY_PLAYERS.items()},
        'ranked_rules': ranked_rules_summary(),
        'pve_waves': PVE_WAVES,
        'star_scaling': STAR_SCALING,
        'range_overrides': AUTOCHESS_RANGE_OVERRIDES,
        'available_emblems': [
            {
                'emblem': em,
                'url': f'/ui/icons/{em}.svg',
                'label': UNIT_CATALOG[s]['name'],
                'serial': s,
            }
            for s, (em, _) in sorted(UNIT_TOKEN_DEFAULTS.items(), key=lambda kv: int(kv[0][1:]))
        ],
    }
