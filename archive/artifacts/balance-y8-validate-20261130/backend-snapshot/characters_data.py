#!/usr/bin/env python3
"""
12角色数据定义 — 基于characters.txt，使用正确的COC7奖励骰/惩罚骰语义。

关键规则:
- 奖励骰(Bonus Die): AUX 16 (伤害成功率奖励惩罚), auxVal='b'/'b2'等
- 惩罚骰(Penalty Die): AUX 16 (伤害成功率奖励惩罚), auxVal='p'/'p2'等
- 技能数值加减: AUX 15 (伤害成功率加减), auxVal='+10'/'-5'等
- MOV/属性修改: 通过技能加减值字段 (如'行动力+4')
- 属性削减: 通过属性削减字段 (如'行动力-3')

================================================================================
  【新角色定义助手 — 完整参数速查表】
  用法: 复制下方 chData = {...} 模板，按需填写/删减字段即可。
================================================================================

chData = {
    # ========== 顶层字段 ==========
    'name': '角色名',               # str  — 显示名称
    'serial': 'Y13',                # str  — 唯一编号 (Y1~Y12已用)
    'pre_transformed': False,       # bool — 是否以"变身前"状态入场 (可选, 默认False)

    # passive_rules: 角色专属被动参数，按 frost/cloak/cartridge/phantom/moon 分区。
    # initial_weapon: 初始武器 staff/bow/sword；不再由加载器按角色编号指定。
    # 图鉴文案集中存放在 character_encyclopedia.py；战斗数值只在此维护。
    # ========== 基础属性 attrs (全部 int) ==========
    'attrs': {
        # -- 战斗核心 --
        '等级': 1,                  # int — 角色等级
        '体力': 10,                 # int — 当前HP
        '体力上限': 10,             # int — HP上限
        '魔力': 10,                 # int — 当前MP
        '魔力上限': 10,             # int — MP上限
        '行动力': 8,               # int — MOV (移动力)
        '额外行动数': 0,           # int — 每回合可行动次数 (通常1~2)
        '敏捷': 50,                 # int — DEX, 决定行动顺序
        '闪避': 50,                 # int — 基础闪避率
        '体格': 0,                  # int — COC7体格 (Build)

        # -- 攻击属性 --
        '斗殴': 50,                 # int — 基础斗殴技能值 (普攻命中率)
        '伤害贯穿': 1,             # int — 0=不可贯穿, 1=可贯穿 (穿透护盾/召唤物阻挡)
        '可反击': 1,               # int — 0=不可反击, 1=可反击

        # -- COC7 八维属性 --
        '力量': 50,                 # int — STR
        '体质': 50,                 # int — CON
        '体型': 50,                 # int — SIZ
        '外貌': 50,                 # int — APP
        '教育': 50,                 # int — EDU
        '智力': 50,                 # int — INT
        '意志': 50,                 # int — POW
        '幸运': 50,                 # int — LUCK

        # -- 特殊状态 --
        '理智': 50,                 # int — SAN值 (部分技能消耗SAN)
        '状态': 60,                 # int — 状态抗性 (抵抗debuff的基准值)
        '魔法少女序号': 13,        # int — 唯一序号 (Y1=1, Y2=2, ...)
        '飞行': 0,                  # int — 1=飞行 (非飞行单位无法近战攻击飞行单位) (可选)
        '不可指定': 0,             # int — 1=有存活的非三合一召唤物时不可被敌方指定 (可选)
        '召唤物HP单独显示': 0,     # int — 1=召唤物HP在状态栏单独展示 (可选)

        # -- 额外武器技能 (可选, 除斗殴外可定义其他武器) --
        # '剑': 75,                # int — 例: 木落有"剑"技能75 (可选)
    },

    # ========== 字符串属性 str_attrs (骰子/文本) ==========
    'str_attrs': {
        '伤害值': '1d6',            # str — 普攻伤害骰 (必填)
        # '伤害值a': '1d6+1d6',     # str — 变身前普攻伤害骰 (pre_transformed角色用)
        # '伤害值b': '1d8+1d6+4',   # str — 变身后普攻伤害骰 (pre_transformed角色用)
    },

    # ========== 物品栏 inventory (可选) ==========
    'inventory': [
        # {'item': '蛋糕HP', 'count': 3},   # 物品模板名 + 数量
        # {'item': '蛋糕MP', 'count': 1},
    ],

    # ========== 技能列表 spells ==========
    'spells': [
        # ====== 技能顶层字段 ======
        {
            'name': '技能名称',          # str  — 显示名称 (必填)
            'timing': '2',               # str  — 时机: '1'=被动 '2'=主动作 '3'=附加动作
                                         #         可组合 '12'/'23'/'123', 默认'2'
            'category': 1,               # int  — 技能大类 (见下方【category速查】)
            'phase': 0,                  # int  — 0=全阶段通用 1=仅阶段1 2=仅阶段2 (可选,默认0)
            '消耗mp': 0,                 # int|str — MP消耗: 整数 或 骰子字符串如'2d6' (可选)
            '消耗san': 0,                # int|str — SAN消耗: 整数 或 骰子字符串 (可选)
            'default_persist': 0,        # int  — 0=默认不持续 1=默认持续施法 (可选)
            '吟唱回合': 0,               # int  — 吟唱延迟回合数 (可选)
            '_mp_formula': '',           # str  — 特殊MP公式: 'summon_count_ceil_half' | 'ceil_2d6_div_2' (可选)

            # ====== 效果列表 effects[] ======
            'effects': [
                {
                    # ====== 效果基础字段 ======
                    'type': 1,               # int — 效果类型 (见下方【type速查】), 1~8标准, 9+特殊
                    '客体': 4,               # int — 目标码（见【客体速查】）: 1自身 2友方单体
                                              #        3其他友方群体(不含自身) 4敌方单体 5敌方群体
                                              #        12任意己方 13自身+友方 14/15自身+敌方
                                              #        35领域全体 45敌方群体 124任意单体 135全场
                                              #        每个 effect 按自己的客体独立选目标

                    # ====== 伤害类 (type=1) ======
                    '伤害骰': '2d6',         # str — 伤害骰表达式
                    '成功率': 75,            # int — 命中率 (默认使用斗殴值) (可选)
                    '成功率奖惩骰': 1,       # int — 正数=奖励骰个数, 负数=惩罚骰个数 (可选)
                    '忽略全局奖惩骰': 0,     # int — 1=本 effect 不读取施法者buff的奖惩骰 (可选)
                    '辅助效果': '反应惩罚骰', # str — AUX33: 仅本次攻击中防御方反应的惩罚骰 (可选)
                    '辅助效果值': 'p',       # str — 'p'/'p2'/'2p'
                    '可闪避性':1, '可反击性':1,           # int — 0=不可闪避/反击 1=可 (可选,默认1)
                    '可贯穿性': 0,           # int — 0=不可贯穿 1=可贯穿 (可选,默认1)
                    '每回合伤害骰': '1d4',   # str — DOT每回合伤害 (可选)
                    '吸血比例': '0.35',      # str — 伤害转回复比例, 如'1.0'=100%吸血 (可选)

                    # ====== 护盾类 (type=2) ======
                    '护盾值': '2d6',         # str — 护盾值骰子 (可选)
                    '作用半径': 4,           # int — 护盾覆盖半径 (可选, 需配合客体=3等)

                    # ====== 治疗类 (type=3) ======
                    '回复hp': '1d8',         # str — HP回复骰 (可选)
                    '回复mp': '1d6',         # str — MP回复骰 (可选)

                    # ====== BUFF/DEBUFF类 (type=4) ======
                    '技能加减值': '行动力+4', # str — 属性加减: '属性名+值'/'属性名-值' (可选)
                    '属性削减': '行动力-5',  # str — 属性削减 (不同于加减值, 叠加方式不同) (可选)
                    '辅助效果': '伤害成功率奖励惩罚',  # str — AUX类型 (可选)
                        # 可选值: '伤害成功率奖励惩罚' | '伤害成功率加减' | '伤害骰优势'
                    '辅助效果值': 'b',       # str — AUX值 (可选)
                        # 若其他辅助效果a='伤害成功率奖励惩罚': 'b'=1奖励骰 'b2'=2奖励骰 'p'=1惩罚骰 'p2'=2惩罚骰
                        # 若其他辅助效果a='伤害成功率加减': '+10'/'-5' 等
                        # 若其他辅助效果a='伤害骰优势': 任意非空值即生效

                    # ====== 召唤类 (type=5) ======
                    '召唤个数': 1,            # int|str — 固定数量 或 骰子如'1d6'/'2d4+4'
                    '召唤物模板': '使魔',     # str — SUMMON_TEMPLATES中的模板名
                    'cooldown_rounds': 3,     # int — 冷却回合数 (可选)
                    # -- 点燃版本召唤 (可选) --
                    'ignite': True,           # bool — 召唤物为点燃版本 (可选)
                    'ignite_dmg_dice': '1d4+1',  # str — 点燃爆炸伤害骰 (可选)
                    'ignite_tick_dmg': 3,     # int — 点燃每回合自伤 (可选)

                    # ====== 制造类 (type=6) ======
                    '制造个数': 1,            # int — 制造物品数量
                    '制造花费回合数': 0,      # int — 制造所需回合 (0=即时)
                    '制造物模板': '蛋糕HP',   # str — ITEM_TEMPLATES中的模板名

                    # ====== 领域类 (type=8) ======
                    '领域中心跟随': 1,        # int — 0=固定位置 1=跟随施法者移动
                    # 领域常用组合: type=8, 客体配合作用半径
                    #   客体=3  → 友方领域 (治疗/增益)
                    #   客体=45 → 敌方领域 (伤害/减益)
                    #   客体=35 → 无视敌我领域
                    #   配合 每回合伤害骰/回复hp/回复mp/属性削减/技能加减值 等
                    # 领域内实时加成 (可选，进入/离开立即生效，轮首不叠层):
                    #   '技能加减值': 'MOV+5;闪避+10'
                    #   '辅助效果': '伤害成功率奖励惩罚', '辅助效果值': 'b'
                    # 非叠加领域按 (技能名, effect类别, 辅助类型) 去重；可叠加时逐实例生效。
                    # 领域伤害遵守客体；ally_safe=1 可让伤害不误伤友方。
                    # 控制状态/免疫一次伤害/反应惩罚骰等不支持写在领域上。

                    # -- 黑雾/领域enter触发效果 (可选) --
                    'on_enter_mp_drain_pct': 0.4,     # float — 进入时MP吸取比例 (可选)
                    'on_enter_attr_debuff': '闪避-10', # str  — 进入时属性削减 (可选)
                    'on_enter_trigger_rate': 0.5,      # float — 进入触发概率 (可选)

                    # ====== 阶段转换类 (type=9, 特殊) ======
                    'hp_thresholds': [         # list — HP阈值检定表 (可选)
                        {'ratio': 2/3, 'rate': 40},   # ratio=HP比例 rate=触发概率%
                        {'ratio': 1/2, 'rate': 60},
                        {'ratio': 1/3, 'rate': 80},
                        {'ratio': 1/6, 'rate': 100},
                    ],
                    'target_phase': 2,         # int — 转换目标阶段号

                    # ====== 生之矛 友敌分化效果 (type=1 特殊扩展) ======
                    '友方行为': 'damage_and_heal', # str — 对友方的行为模式 (可选)
                    '友方伤害骰': '2d6',        # str — 对友方造成的伤害骰
                    '友方延迟回复骰': '4d6',    # str — 友方后续回复骰
                    '友方延迟回复公式': 'max_double', # str — 回复量计算公式
                    '友方延迟回复回合': 3,      # int — 延迟回复回合数
                    '敌方回复': 'min_half',     # str — 敌方回复公式
                    '敌方回复骰': '2d6',        # str — 敌方回复骰
                    '敌方延迟回复回合': 3,      # int — 敌方延迟回复回合数

                    # ====== 其他 ======
                    '持续回合': 99,             # int — 效果持续时间 (回合数)
                },
                # ... 更多效果 (按a, b, c, ... 字母顺序存储)
            ],
        },
        # ... 更多技能 (按一, 二, 三, ... 数字顺序存储)
    ],
}

================================================================================
  【category — 技能大类速查】
================================================================================
  1 = 攻击/附魔类 (damage/buff-attack)
  2 = 护盾类     (shield/barrier)
  3 = 治疗类     (heal)
  4 = BUFF/DEBUFF (属性增减/奖励骰/惩罚骰)
  5 = 召唤类     (summon)
  6 = 制造类     (craft items)
  8 = 领域类     (zone — 可含伤害/治疗/debuff/属性修改)
  9 = 阶段转换   (phase transition — HP阈值触发)

================================================================================
  【type — 效果类型速查】
================================================================================
  1  = 直接伤害/附魔伤害 (damage)
  2  = 护盾             (shield)
  3  = 治疗             (heal)
  4  = BUFF/DEBUFF      (属性修改/奖励骰/惩罚骰/伤害骰优势)
  5  = 召唤             (summon)
  6  = 制造物品         (craft)
  8  = 领域             (zone — 范围持续效果)
  --- 以下为特殊/扩展类型 (存储在引擎内部) ---
  9  = HP阈值阶段转换   (hpTrigger — 用于木落)
  10 = 延迟治疗         (delayedHeal — 引擎内部)
  11 = 战意值削弱       (battleSpirit — 用于环花暖)

================================================================================
  【timing — 技能时机速查】
================================================================================
  '1'  = 被动/常驻 (回合开始时自动生效)
  '2'  = 主动作   (消耗主行动次数)
  '3'  = 附加动作 (消耗附加行动次数)
  '12' = 被动+主动作
  '23' = 主动作+附加动作
  '123'= 全时机通用
  '4'  = 反应动作 (如雪人的制造雪带 — 受击时触发)

================================================================================
  【客体 — 目标类型速查】
================================================================================
  1   = 自身 (self)
  2   = 其他己方单体
  3   = 其他友方群体（不含自身；要含自身请用 13）
  4   = 敌方单体 (enemy — 指定目标)
  5   = 敌方群体 (all enemies)
  12  = 任意己方单体（含自身）
  13  = 自身 + 其他友方群体
  14  = 自身 + 敌方单体
  15  = 自身 + 敌方群体
  25  = 友方单体 + 敌方群体
  35  = 领域内全体（无视敌我）
  45  = 敌方单体 + 敌方群体（不含自身）
  24  = 友方单体 或 敌方单体（尊重显式目标；未指定时优先敌方）
  124 = 任意单体
  125 = 自身/友方单体 + 敌方群体
  135 = 全场所有人
  数字可组合使用；每个 effect 独立按自己的客体选择目标，互不继承。
  群体效果声明了 作用半径 时才按半径筛选（以施法者为中心）。

================================================================================
  【辅助效果 / 辅助效果值 — AUX系统速查】
================================================================================
  字段: '辅助效果' (原名'其他辅助效果a'), '辅助效果值' (原名'辅助效果值a')
  引擎兼容新旧字段名, 推荐使用新名称.

  —— 伤害 (百分比 + 加值) ——
  #1  '受到伤害百分比'  + '+10' = 受到的伤害+10%, '-5' = -5%
  #2  '受到伤害加值'    + '+5'或'1d3' = 受到伤害+5点 或 +1d3 (支持骰子表达式)
  #3  '造成伤害百分比'  + '+10' = 造成的伤害+10%, '-5' = -5%
  #4  '伤害骰加值'      + '1d3' = 伤害骰追加1d3

  —— 回复 (百分比 + 加值) ——
  #5  'mp回复百分比'    + '+20' = MP回复+20%, '-10' = -10%
  #6  'mp回复加值'      + '+5'或'1d3' = MP回复+5点 或 +1d3
  #7  'hp回复百分比'    + '+20' = HP回复+20%, '-10' = -10%
  #8  'hp回复加值'      + '+5'或'1d3' = HP回复+5点 或 +1d3

  —— 魔能消耗 (百分比 + 加值) ——
  #9  '魔能消耗百分比'  + '+10' = MP消耗+10%, '-5' = -5%
  #10 '魔能消耗加值'    + '5'或'1d3' = MP消耗+5点 或 +1d3

  —— 伤害骰优势/劣势 ——
  #13 '伤害骰优势'    + (任意)= 伤害骰取优势 (roll twice, take better)
  #14 '伤害骰劣势'    + (任意)= 伤害骰取劣势 (roll twice, take worse)

  —— 成功率 ——
  #15 '伤害成功率加减'     + '+10' = 成功率+10%, '-5' = -5%
  #16 '伤害成功率奖励惩罚' + 'b'   = 1奖励骰 (Bonus Die)
      '伤害成功率奖励惩罚' + 'b2'  = 2奖励骰
      '伤害成功率奖励惩罚' + 'p'   = 1惩罚骰 (Penalty Die)
      '伤害成功率奖励惩罚' + 'p2'  = 2惩罚骰

  —— 致死骰 & 技能骰 ——
  #11 '致死骰优势'    + (任意)= 致死骰取优势
  #12 '致死骰劣势'    + (任意)= 致死骰取劣势
  #17 '技能奖励骰'    + '斗殴' = 指定技能获得1奖励骰
      '技能奖励骰'    + 'b'/'b2'/'2b' = 所有技能获得对应数量奖励骰
  #18 '技能惩罚骰'    + '斗殴' = 指定技能获得1惩罚骰
      '技能惩罚骰'    + 'p'/'p2'/'2p' = 所有技能获得对应数量惩罚骰
  #33 '反应惩罚骰'    + 'p'/'p2' = 仅本次攻击中，防御方闪避/反击/格挡的惩罚骰
      (不生成持久 buff，只作用于这一击)
  #34 '全D100检定奖励骰' + 'b'/'b2' = 该单位所有D100检定 +n 奖励骰
      (攻击/法术/闪避/反击/格挡/体质豁免/技能检定等；伤害、治疗、
       制造数量、MP/SAN费用、致死骰等非D100数值骰不受影响)

  —— 奖惩骰结算 ——
  b 与 p 互相抵消（p+b=无奖惩，p2+b=p），全部来源合并后上限 ±3。
  来源：命令后缀、effect 自带 成功率奖惩骰、施法者活跃 buff(AUX16/17/18)。
  effect 的 '忽略全局奖惩骰': 1 时只保留自身奖惩骰，不读取施法者 buff 的奖惩骰。

  —— 倍率与暴击 ——
  #19 '伤害骰倍增/倍减'    + '1.5' = 伤害骰结果×1.5 (乘数叠加)
      '伤害骰倍增/倍减'    + '0.5' = 伤害骰结果×0.5 (乘数叠加)
  #20 '技能值倍增/倍减'    + '1.2' = 技能值×1.2 (乘数叠加)
      '技能值倍增/倍减'    + '0.8' = 技能值×0.8 (乘数叠加)
  #21 '暴击率'       + '+10' = 极难成功阈值+10% (skill百分比加成)
  #22 '暴击值'       + '+5'  = 极难成功阈值+5 (d100出目直接加成)

  极难成功阈值公式: skill_val × clamp(0.20 + Σ#21/100, 0.01, 0.50) + Σ#22

  —— 特殊 ——
  '飞行'  (无auxCode,作为auxType字符串直接检查)
         效果: 赋予飞行能力,非飞行单位无法近战攻击飞行单位

================================================================================
  【SUMMON_TEMPLATES — 召唤物模板速查】
================================================================================
  已定义模板: '使魔' | '生灵' | '藤蔓' | '蜂鸟' | '玄武' | '朱雀' | '龙虎' | '三合一'
  特殊模板: '随机召唤物' — 从options中随机选取, unique_per_caster=True

  模板字段 (以dict存储, 非chData格式):
  {
      'HP': 24, 'MP': 0, 'SAN': 0,          # 基础三维
      'STR':50,'CON':50,'SIZ':50,'DEX':70,   # COC7八维
      'APP':30,'INT':30,'POW':30,'EDU':0,
      '闪避': 35, 'MOV': 6,                   # 战斗属性
      '额外行动数': 0, '可反击': 1, '可反应': 1,
      'skills': ['斗殴:65 1d6+1d4'],          # 技能列表 (str或dict)
      # -- 可选字段 --
      'flying': True,                          # bool — 飞行 (非飞行无法近战)
      'size_2x2': True,                        # bool — 2×2大体积占据
      'shield_block': 100,                     # int  — 护盾格挡值 (HP池)
      'shield_block_rate': 0.70,               # float — 被动格挡触发率 (非反应场景)
      'react_dodge': 10,                       # int  — AI闪避倾向权重 (默认50)
      'react_counter': 90,                     # int  — AI反击倾向权重 (默认50)
      'react_block': 30,                       # int  — AI格挡倾向权重 (默认0=不格挡)
      '可格挡': 1,                             # int  — 是否可使用格挡反应 (默认0,非通用)
      'merge_group': 'trinity',                # str  — 合体组名 (同组召唤物可融合)
      'merge_result': '三合一',               # str  — 合体结果模板名
      'max_simultaneous': 12,                  # int|None — 同时可存在数量上限 (None=无上限)
      'max_total_spawned': None,               # int|None — 总生成数量上限 (None=无上限)
      '_meta': True,                           # bool — 元模板 (如随机召唤物池)
      '_is_merge_result': True,                # bool — 标记为合体结果 (不可直接召唤)
  }

================================================================================
  【ITEM_TEMPLATES — 制造物模板速查】
================================================================================
  已定义模板: '蛋糕HP' | '蛋糕MP' | '蛋糕SAN'
  模板字段: {'回复hp': '2d8+4'} | {'回复mp': '2d8+4'} | {'回复san': '1d3'}

================================================================================
  【存储映射 — chData → 引擎字段名】
================================================================================
  技能N (N=一,二,三...):  {prefix} = "技能{N}"
  效果M (M=a,b,c...):     {prefix} = "技能{N}类别{M}"
  召唤物模板K (K=一,二):  {prefix} = "召唤物模板{K}"

  引擎存储:
    int/bool/float → char.set_attr(key, value)
    str            → char.set_str(key, value)
    list/dict      → char.set_str(key, json.dumps(value))
    type <= 8      → 不单独存储, 由category隐式推导 (type > 8才单独存储)
"""

from catalog.character_source import load_definition as _load_character_definition
import json

from battle_engine import CN_NUMS, CAT_LETTERS
from skill_identity import identify_skills

# ── 调试开关：设为 1 时，所有技能射程强制变为 99（无视原始射程限制）──
GLOBAL_RANGE_OVERRIDE = 1

# ============================================================
#  召唤物模板数据 (summon templates)
#  以 character attributes 形式存储: 召唤物模板{N}名称, HP, DEX, 技能1-3等
# ============================================================

SUMMON_TEMPLATES = {'三合一': {'APP': 40,
         'CON': 90,
         'DEX': 80,
         'EDU': 0,
         'HP': 200,
         'INT': 40,
         'MOV': 13,
         'MP': 50,
         'POW': 40,
         'SAN': 0,
         'SIZ': 90,
         'STR': 90,
         '_is_merge_result': True,
         'flying': True,
         'ignore_unreactable_block': True,
         'max_simultaneous': 1,
         'max_total_spawned': 1,
         'react_block': 50,
         'shield_block': 50,
         'shield_block_rate': 0.7,
         'skills': [{'dice': '1d4+3d6+4', 'mp_cost': 0, 'name': '盾击', 'val': 70},
                    {'dice': '2d6+6', 'mp_cost': 0, 'name': '爪击', 'val': 75},
                    {'dice': '1d4+2d6+2',
                     'hits': 2,
                     'mp_cost': 0,
                     'name': '水火弹',
                     'on_whiff_aoe_dmg': '4d10',
                     'on_whiff_mp_cost': 10,
                     'val': 70}],
         '可反击': 1,
         '可反应': 1,
         '可格挡': 1,
         '格挡': 75,
         '闪避': 60,
         '额外行动数': 0},
 '使魔': {'APP': 30,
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
        '额外行动数': 0},
 '朱雀': {'APP': 40,
        'CON': 50,
        'DEX': 90,
        'EDU': 0,
        'HP': 75,
        'INT': 30,
        'MOV': 14,
        'MP': 0,
        'POW': 30,
        'SAN': 0,
        'SIZ': 40,
        'STR': 50,
        'flying': True,
        'max_simultaneous': 1,
        'max_total_spawned': 1,
        'merge_group': 'trinity',
        'merge_result': '三合一',
        'skills': [{'dice': '2d6+4', 'mp_cost': 0, 'name': '爪击', 'val': 75},
                   {'dice': '2d8+1d6+4', 'mp_cost': 0, 'name': '俯冲', 'val': 70}],
        'spells': [{'category': 1,
                    'effects': [{'type': 1,
                                 '伤害骰': '2d8+1d6+4',
                                 '可反击性': 1,
                                 '可贯穿性': 0,
                                 '可闪避性': 1,
                                 '客体': 4,
                                 '射程': 1,
                                 '成功率': 70,
                                 '致死值': 0}],
                    'index': 1,
                    'name': '俯冲',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1}],
        '可反击': 1,
        '可反应': 1,
        '闪避': 85,
        '额外行动数': 0},
 '玄武': {'APP': 20,
        'CON': 75,
        'DEX': 30,
        'EDU': 0,
        'HP': 101,
        'INT': 20,
        'MOV': 6,
        'MP': 0,
        'POW': 20,
        'SAN': 0,
        'SIZ': 80,
        'STR': 70,
        'ignore_unreactable_block': True,
        'max_simultaneous': 1,
        'max_total_spawned': 1,
        'merge_group': 'trinity',
        'merge_result': '三合一',
        'react_block': 64,
        'react_counter': 10,
        'react_dodge': 10,
        'shield_block': 120,
        'shield_block_rate': 0.8,
        'size_2x2': True,
        'skills': [{'dice': '1d4+3d6+3', 'mp_cost': 0, 'name': '盾击', 'val': 50},
                   {'dice': '3d6+3', 'mp_cost': 0, 'name': '盾牌冲撞', 'val': 50}],
        'spells': [{'category': 1,
                    'effects': [{'type': 1,
                                 '伤害骰': '3d6',
                                 '可反击性': 1,
                                 '可贯穿性': 0,
                                 '可闪避性': 1,
                                 '客体': 4,
                                 '射程': 1,
                                 '成功率': 50,
                                 '致死值': 0}],
                    'index': 1,
                    'name': '盾牌冲撞',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1}],
        '可反击': 1,
        '可反应': 1,
        '可格挡': 1,
        '格挡': 75,
        '闪避': 15,
        '额外行动数': 1},
 '生灵': {'APP': 20,
        'CON': 30,
        'DEX': 85,
        'EDU': 0,
        'HP': 6,
        'INT': 10,
        'MOV': 13,
        'MP': 0,
        'POW': 10,
        'SAN': 0,
        'SIZ': 30,
        'STR': 30,
        'flying': True,
        'max_simultaneous': 12,
        'max_total_spawned': None,
        'skills': ['斗殴:50 1d4+1'],
        '可反击': 1,
        '可反应': 1,
        '闪避': 42,
        '额外行动数': 0},
 '藤蔓': {'APP': 10,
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
        '额外行动数': 0},
 '随机召唤物': {'_meta': True, 'options': ['玄武', '朱雀', '龙虎'], 'unique_per_caster': True},
 '龙虎': {'APP': 30,
        'CON': 80,
        'DEX': 60,
        'EDU': 0,
        'HP': 125,
        'INT': 30,
        'MOV': 11,
        'MP': 50,
        'POW': 30,
        'SAN': 0,
        'SIZ': 80,
        'STR': 80,
        'max_simultaneous': 1,
        'max_total_spawned': 1,
        'merge_group': 'trinity',
        'merge_result': '三合一',
        'skills': [{'dice': '2d6', 'name': '斗殴', 'val': 80}],
        'spells': [{'category': 1,
                    'effects': [{'type': 1,
                                 '伤害骰': '1d4+2d6+2',
                                 '可反击性': 1,
                                 '可贯穿性': 0,
                                 '可闪避性': 1,
                                 '客体': 4,
                                 '射程': 4,
                                 '成功率': 70,
                                 '致死值': 0}],
                    'index': 1,
                    'name': '水火弹',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1},
                   {'category': 8,
                    'effects': [{'cooldown_rounds': 3,
                                 'type': 8,
                                 'zone_半径': 8,
                                 'zone_回复hp': '2d6',
                                 'zone_持续': 3,
                                 '客体': 12}],
                    'index': 2,
                    'name': '治愈领域',
                    'phase': 1,
                    'timing': '2',
                    '消耗mp': 1}],
        '可反击': 1,
        '可反应': 1,
        '闪避': 40,
        '额外行动数': 1}}

# ============================================================
#  制造物模板数据 (crafted item templates)
#  以 dict 形式存储: '模板名': {'回复hp':'...', '回复mp':'...', ...}
#  食用/使用时由 _eat_cake 读取效果值
# ============================================================

ITEM_TEMPLATES = {'蛋糕HP': {'buff持续回合': 1, '回复hp': '2d8+4', '技能加减值': '闪避+10'},
 '蛋糕MP': {'buff持续回合': 1, '回复mp': '2d8+4', '技能加减值': '斗殴+10'},
 '蛋糕SAN': {'回复san': '1d3'},
 '蛋糕幸运': {'buff持续回合': 5, '辅助效果': '全D100检定奖励骰', '辅助效果值': 'b'},
 '蛋糕轻盈': {'buff持续回合': 5, '技能加减值': 'MOV+5'}}

# ============================================================
#  角色1: 炎焱 (Y1) — 斗殴奖励骰 + 火焰附魔DOT
# ============================================================
YANYAN = _load_character_definition('y1.py', __file__)

# ============================================================
#  角色2: 达尼厄斯 (Y2) — 3火球 + 召唤使魔
# ============================================================
DANIUSI = _load_character_definition('y2.py', __file__)

# ============================================================
#  角色3: 灵牛 (Y3) — 斗殴奖励骰 + 附魔(伤害+1d4)
# ============================================================
LINGNIU = _load_character_definition('y3.py', __file__)

# ============================================================
#  角色4: 星闪 (Y4) — 星闪攻击(奖励骰) + 演唱(敌方惩罚骰)
# ============================================================
XINGSHAN = _load_character_definition('y4.py', __file__)

# ============================================================
#  角色5: 血天使 (Y5) — 飞行(MOV+5, 奖励骰) + 吸血
# ============================================================
XUETIANSHI = _load_character_definition('y5.py', __file__)

# ============================================================
#  角色6: 雪人 (Y6) — 雪带/雪幕/雪球 + 雪之法杖被动增伤
# ============================================================
XUEREN = _load_character_definition('y6.py', __file__)

SUMMON_TEMPLATES['小雪人'] = {'APP': 30,
 'CON': 50,
 'DEX': 50,
 'EDU': 30,
 'HP': 35,
 'INT': 30,
 'MOV': 8,
 'MP': 12,
 'POW': 50,
 'SAN': 0,
 'SIZ': 50,
 'STR': 50,
 'frost_ball': {'dice': '1d8+2', 'mp_cost': 1, 'range': 8, 'success': 65},
 'frost_melee': {'dice': '1d4', 'success': 45},
 'frost_summon': True,
 'frost_zone': {'duration': 4, 'mp_cost': 3, 'radius': 3, 'stacks': 2},
 'max_simultaneous': 1,
 'max_total_spawned': None,
 'skills': [{'dice': '1d8+2', 'mp_cost': 0, 'name': '发送雪球', 'val': 65}],
 '可反击': 0,
 '可反应': 1,
 '闪避': 35,
 '额外行动数': 0}

# ============================================================
#  角色7: 环花暖 (Y7) — 治愈领域 + 战意值(召唤物撤离、敌方主体压制)
# ============================================================
# 战意值：敌方召唤物初始5层，每回合50%概率削弱1层
#   4层→1惩罚骰, 2层→2惩罚骰, 0层→脱战
#   削弱至3层后判定增加1奖励骰
# 敌方主体独立初始4层、每轮65%减1层；4/2层攻击p1/p2，1层伤害-30%，
#   0层沉默4级但不撤离。来源阵亡/离场/隔离时压制停止，不改主体基础属性。
HUANHUANUAN = _load_character_definition('y7.py', __file__)

# ============================================================
#  角色8: 比哈米 (Y8) — 制造蛋糕(HP+MP回复)
# ============================================================
BIHAMI = _load_character_definition('y8.py', __file__)

# ============================================================
#  角色9: 木落(决战版) (Y9) — 双阶段: 木·荣(1)→木·枯(2)
# ============================================================
# Phase 1 (木·荣): 召唤生灵(2d4+4), 生之矛(友敌分化+延迟回复), 领域·生(治疗+敏捷+10), 阶段转换(HP阈值)
# Phase 2 (木·枯): 召唤生灵(点燃), 生之矛(2d8纯伤), 领域·灭(全场伤害+友方敏捷+10+伤害骰优势)
MULUO = _load_character_definition('y9.py', __file__)

# ============================================================
#  角色10: 春晌 (Y10) — 屏障+治疗+藤蔓+蜂鸟
# ============================================================
CHUNSHANG = _load_character_definition('y10.py', __file__)

# ============================================================
#  角色11: 蓝 (Y11) — 挥镰刀 + 黑雾(领域+敌方惩罚骰+闪避削减)
# ============================================================
LAN = _load_character_definition('y11.py', __file__)

# ============================================================
#  角色12: 斯瑞提卡 (Y12) — 空间扭曲+压缩+扩张+引入
# ============================================================
SIRUITIKA = _load_character_definition('y12.py', __file__)


# ============================================================
#  角色13: 歌莉娅 (Y13) — 飞行 + MP永不消耗 + 普攻3d6
# ============================================================
GELIYA = _load_character_definition('y13.py', __file__)

# ============================================================
#  新增召唤物模板（林白用）
# ============================================================
SUMMON_TEMPLATES['虚假之月'] = {'APP': 1,
 'CON': 50,
 'DEX': 1,
 'EDU': 0,
 'HP': 9999,
 'INT': 1,
 'MOV': 3,
 'MP': 0,
 'POW': 1,
 'SAN': 0,
 'SIZ': 10,
 'STR': 1,
 'flying': True,
 'keep_on_empty': True,
 'maintenance_mp': 1,
 'max_simultaneous': 1,
 'max_total_spawned': 1,
 'receives_round_mp_regen': False,
 'replenish_allies': True,
 'skills': ['斗殴:1 0d1'],
 'spells': [{'category': 8,
             'effects': [{'type': 8,
                          '作用半径': 20,
                          '回复hp': '1d4',
                          '回复mp': '1d4',
                          '客体': 3,
                          '持续回合': 99,
                          '领域中心跟随': 1}],
             'index': 1,
             'name': '月能馈赠',
             'phase': 0,
             'timing': '1',
             '消耗mp': 1}],
 'unlimited_mp': True,
 '不可指定': 1,
 '可反击': 0,
 '可反应': 0,
 '无主动行动': True,
 '闪避': 0,
 '额外行动数': 0}
SUMMON_TEMPLATES['影之克隆'] = {'APP': 1,
 'CON': 10,
 'DEX': 50,
 'EDU': 0,
 'HP': 3,
 'INT': 1,
 'MOV': 11,
 'MP': 0,
 'POW': 1,
 'SAN': 0,
 'SIZ': 10,
 'STR': 1,
 'clone_of_owner': True,
 'max_simultaneous': 2,
 'max_total_spawned': None,
 'protect_allies_on_hit': True,
 'skills': ['斗殴:75 1d8+2+db'],
 '可反击': 0,
 '可反应': 0,
 '斗殴': 75,
 '闪避': 20,
 '额外行动数': 0}

SUMMON_TEMPLATES['血液长枪'] = {'APP': 1,
 'CON': 30,
 'DEX': 1,
 'EDU': 0,
 'HP': 8,
 'INT': 1,
 'MOV': 3,
 'MP': 0,
 'POW': 1,
 'SAN': 0,
 'SIZ': 15,
 'STR': 30,
 'max_simultaneous': 10,
 'max_total_spawned': None,
 'skills': ['斗殴:70 1d8+6'],
 '不可指定': 1,
 '可反击': 0,
 '可反应': 0,
 '可格挡': 0,
 '闪避': 0,
 '额外行动数': 0}

# ============================================================
#  角色14: 麦知夏 (Y14) — 卡带系统（阶段=卡带）
#  阶段1=魂斗罗, 阶段2=最终幻想, 阶段3=音速索尼克, 阶段4=空白
# ============================================================
MAIZHIXIA = _load_character_definition('y14.py', __file__)

# ============================================================
#  角色15: 于长风 (Y15) — 火焰魔法 + 爆破圈 + 火鼠裘
# ============================================================
YUCHANGFENG = _load_character_definition('y15.py', __file__)

# ============================================================
#  角色16: 林白 (Y16) — 虚假之月/月能/幻造兵武/武器切换/吟唱
# ============================================================
LINBAI = _load_character_definition('y16.py', __file__)

# ============================================================
#  角色17: 夜诏明 (Y17) — 血液魔法使
# ============================================================
YEZHAOMING = _load_character_definition('y17.py', __file__)

# ============================================================
#  X1 — Y10底子(全技能) + Y11双技能，HP=80
# ============================================================
X1 = _load_character_definition('x1.py', __file__)

# ============================================================
#  所有角色列表
# ============================================================






















































# ============================================================
#  Snowman 1.0 (Y60) - preserved from 0.1.6-fixY17+Accel (9bddc17)
# ============================================================
XUEREN_V1 = _load_character_definition('y60.py', __file__)








































SUMMON_TEMPLATES['仙境生灵'] = {'HP': 18,
 'MP': 6,
 'MOV': 9,
 'DEX': 70,
 '闪避': 50,
 '斗殴': 62,
 'skills': ['斗殴:62 1d6+2'],
 'max_simultaneous': 4,
 '可反击': 1,
 '可反应': 1}

SUMMON_TEMPLATES['锋叶魔物'] = {'HP': 10,
 'MP': 0,
 'MOV': 8,
 'DEX': 70,
 '闪避': 40,
 '斗殴': 55,
 'skills': ['斗殴:55 1d6+1'],
 'max_simultaneous': 8,
 '可反击': 1,
 '可反应': 1}

ZHANGSHIYAO = _load_character_definition('y18.py', __file__)

MULUO_FENQIU = _load_character_definition('y19.py', __file__)

ALL_CHARACTERS = [DANIUSI, LINGNIU, XINGSHAN, XUETIANSHI, XUEREN, XUEREN_V1, HUANHUANUAN, BIHAMI, MULUO, CHUNSHANG, LAN, SIRUITIKA, GELIYA, YANYAN, MAIZHIXIA, LINBAI, YUCHANGFENG, YEZHAOMING, ZHANGSHIYAO, MULUO_FENQIU]

# ============================================================
#  加载角色到 CombatEngine
# ============================================================

def load_character_to_engine(engine, char_data: dict, user_id: str):
    """Load a character definition into the CombatEngine."""
    char_data = identify_skills(char_data)
    char = engine.get_char(user_id)
    # Reloading a definition must also remove disabled/deleted skill attributes.
    skill_prefixes = tuple(f'技能{number}' for number in CN_NUMS[1:])
    for attributes in (char.attrs, char.str_attrs):
        for key in list(attributes):
            if key.startswith(skill_prefixes):
                del attributes[key]
    char.spells = []
    char.name = char_data['name']
    char.serial = char_data.get('serial', '')
    for k, v in char_data.get('attrs', {}).items():
        char.set_attr(k, v)
    for k, v in char_data.get('str_attrs', {}).items():
        char.set_str(k, v)
    # Character-owned passive balance data; JSON survives room save/restore.
    char.set_str('_passive_rules', json.dumps(char_data.get('passive_rules', {}), ensure_ascii=False))
    char.set_str('_weapon_name', char_data.get('initial_weapon', ''))
    # Initial phase (for cartridge-based characters like 麦知夏)
    init_phase = char_data.get('initial_phase', 0)
    if init_phase:
        char.phase = init_phase

    # Load summon templates referenced by this character's spells
    summon_names = set()
    for spell in char_data.get('spells', []):
        for eff in spell.get('effects', []):
            tmpl = eff.get('召唤物模板', '')
            if tmpl and tmpl in SUMMON_TEMPLATES:
                summon_names.add(tmpl)
    for ti, tmpl_name in enumerate(sorted(summon_names), 1):
        tmpl = SUMMON_TEMPLATES[tmpl_name]
        prefix = f"召唤物模板{CN_NUMS[ti]}"
        char.set_str(f"{prefix}名称", tmpl_name)
        for k in ['HP','MP','SAN','STR','CON','SIZ','DEX','APP','INT','POW','EDU',
                  '闪避','MOV','额外行动数','可反击','可反应','可格挡','格挡',
                  'max_simultaneous', 'max_total_spawned']:
            if k in tmpl and tmpl[k] is not None:
                char.set_attr(f"{prefix}{k}", tmpl[k])
        for si, sk in enumerate(tmpl.get('skills', []), 1):
            char.set_str(f"{prefix}技能{si}", sk)

    for spell in char_data.get('spells', []):
        if spell.get('_disabled', False):
            continue
        si = spell['skill_index']
        prefix = f"技能{CN_NUMS[si]}"
        char.set_str(f"{prefix}skill_id", spell['skill_id'])
        char.set_str(f"{prefix}名称", spell['name'])
        char.set_str(f"{prefix}时机", spell.get('timing', '2'))
        char.set_attr(f"{prefix}类别", spell.get('category', 1))
        # MP cost: could be int or dice string
        mp_val = spell.get('消耗mp', 0)
        if isinstance(mp_val, str):
            char.set_str(f"{prefix}消耗mp", mp_val)
        else:
            char.set_attr(f"{prefix}消耗mp", mp_val)
        # SAN cost: could be int or dice string
        san_val = spell.get('消耗san', 0)
        if isinstance(san_val, str):
            char.set_str(f"{prefix}消耗san", san_val)
        else:
            char.set_attr(f"{prefix}消耗san", san_val)
        char.set_attr(f"{prefix}默认延续性", spell.get('default_persist', 0))
        char.set_attr(f"{prefix}吟唱回合", spell.get('吟唱回合', 0))
        # Phase (0=universal, 1=phase1, 2=phase2)
        char.set_attr(f"{prefix}阶段", spell.get('phase', 0))
        # MP formula
        mpf = spell.get('_mp_formula', '')
        if mpf: char.set_str(f"{prefix}_mp_formula", mpf)
        mpft = spell.get('_mp_formula_transformed', '')
        if mpft: char.set_str(f"{prefix}_mp_formula_transformed", mpft)
        cm = spell.get('charge_moon', None)
        if cm is not None:
            if isinstance(cm, str): char.set_str(f"{prefix}charge_moon", cm)
            else: char.set_attr(f"{prefix}charge_moon", int(cm))
        # Extended fields for new mechanics
        wr = spell.get('weapon_required', '')
        if wr: char.set_str(f"{prefix}weapon_required", wr)
        cr = spell.get('counter_required')
        if cr: char.set_str(f"{prefix}counter_required", json.dumps(cr))
        cct = spell.get('cost_counter_type', '')
        if cct: char.set_str(f"{prefix}cost_counter_type", cct)
        cca = spell.get('cost_counter_amount', 0)
        if cca: char.set_attr(f"{prefix}cost_counter_amount", cca)
        ob = spell.get('_once_per_battle', False)
        if ob: char.set_attr(f"{prefix}_once_per_battle", 1)
        cd_rounds = spell.get('cooldown_rounds', 0)
        if cd_rounds:
            char.set_attr(f"{prefix}cooldown_rounds", int(cd_rounds))
        if spell.get('blood_kind'):
            char.set_str(f"{prefix}blood_kind", spell['blood_kind'])
        # Blood and HP cost fields
        cbl = spell.get('cost_blood_ml', 0)
        if cbl: char.set_attr(f"{prefix}cost_blood_ml", cbl)
        hpct = spell.get('cost_hp_pct_current', 0)
        if hpct: char.set_attr(f"{prefix}cost_hp_pct_current", hpct)
        hpd = spell.get('cost_hp_dice', '')
        if hpd: char.set_str(f"{prefix}cost_hp_dice", hpd)
        mpctm = spell.get('cost_mp_pct_max', 0)
        if mpctm: char.set_attr(f"{prefix}cost_mp_pct_max", mpctm)
        mpctc = spell.get('cost_mp_pct_current', 0)
        if mpctc: char.set_attr(f"{prefix}cost_mp_pct_current", mpctc)
        mpcf = spell.get('mp_cost_formula', '')
        if mpcf: char.set_str(f"{prefix}mp_cost_formula", mpcf)
        ci = spell.get('chant_interruptible', False)
        if ci: char.set_attr(f"{prefix}chant_interruptible", 1)
        cihp = spell.get('chant_interrupt_hp_pct', 0)
        if cihp: char.set_attr(f"{prefix}chant_interrupt_hp_pct", cihp)
        cimp = spell.get('chant_interrupt_mp_pct', 0)
        if cimp: char.set_attr(f"{prefix}chant_interrupt_mp_pct", cimp)
        pf = spell.get('prep_free', False)
        if pf: char.set_attr(f"{prefix}prep_free", 1)
        # Spell-level blood/on-kill fields
        for sk in ['on_kill_heal_hp','on_kill_heal_san','on_kill_blood_ml',
                   'blood_per_hit_ml','chain_on_blood_ml',
                   'extra_attack_per_blood','blood_ml_per_hp','heal_limit_not_dying']:
            sv = spell.get(sk, 0) or 0
            if sv: char.set_attr(f"{prefix}{sk}", sv)
        char.set_attr(f"{prefix}效果数量", len(spell.get('effects', [])))
        for ei, eff in enumerate(spell.get('effects', [])):
            letter = CAT_LETTERS[ei]
            prefix_l = f"{prefix}类别{letter}"
            for k, v in eff.items():
                if k == 'type':
                    if v > 0:  # Preserve explicit effect types, including mixed standard effects.
                        char.set_attr(f"{prefix_l}type", v)
                    continue
                if isinstance(v, bool):
                    char.set_attr(f"{prefix_l}{k}", 1 if v else 0)
                elif isinstance(v, int):
                    char.set_attr(f"{prefix_l}{k}", v)
                elif isinstance(v, float):
                    char.set_attr(f"{prefix_l}{k}", v)
                elif isinstance(v, (list, dict)):
                    # Serialize complex types to JSON string
                    char.set_str(f"{prefix_l}{k}", json.dumps(v, ensure_ascii=False))
                elif isinstance(v, str):
                    char.set_str(f"{prefix_l}{k}", v)
    # Initialize blood resource (血液资源)
    char._blood_ml = char_data.get('初始血液', 0) or 0
    char.set_attr('储血ml', char._blood_ml)
    char.set_attr('_blood_initial_ml', char._blood_ml)
    if char_data.get('blood_rules'):
        char.set_str('_blood_rules', json.dumps(char_data['blood_rules'], ensure_ascii=False))
    # chData-level conversion rates (blood ↔ HP/MP)
    char._blood_ml_per_hp = char_data.get('blood_ml_per_hp', 250)
    char._blood_ml_per_mp = char_data.get('blood_ml_per_mp', 0)
    char._hp_to_blood_ml = char_data.get('hp_to_blood_ml', 200)
    engine.load_spells(user_id)
    # Load inventory items (物品栏)
    inv_meta_keys = ('sourceTeam', 'sourceUserId',
                     '消费追加回复hp', 'tasteBonusOwnerSerial')
    for inv_entry in char_data.get('inventory', []):
        item_name = inv_entry.get('item', '')
        count = inv_entry.get('count', 1)
        if item_name and count > 0:
            meta = {k: inv_entry[k] for k in inv_meta_keys if k in inv_entry}
            if meta.get('sourceTeam') == 'auto':
                meta['sourceTeam'] = None   # resolved when the battle starts
            if meta.get('sourceUserId') == 'auto':
                meta['sourceUserId'] = user_id
            engine.add_item_to_inventory(user_id, item_name, count, metadata=meta)
    # Handle pre-transformed characters (变身前：——)
    if char_data.get('pre_transformed'):
        char.hs_transformed = True
        char.combat_active = True
        engine._init_combat_hp(user_id, char.get_attr('体力', 10))
    return char
