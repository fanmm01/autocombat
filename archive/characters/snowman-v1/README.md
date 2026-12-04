# 雪人1版（`Y60` / `XUEREN_V1`）归档

2026-12-04 起暂时下线并归档雪人1版，使其不可在任何玩家视角被找到；`Y6`（原「雪人v2」）统一更名为「雪人」。

## 归档内容

- `y60.py`：原 `backend/characters/y60.py` 角色定义与技能数据。
- `portraits/`：`Y60.webp`、`Y60-avatar.webp`（原 `frontend/public/portraits/`）及 `Y60.jpg`（原 `minigame/static/subpkg-portraits/`）。
- `icons/`：`Y60-s1.svg`、`Y60-s2.svg`、`Y60-s3.svg`、`snowman.svg`（原 `frontend/public/icons/`）。
- `encyclopedia_y60.json`：原 `frontend/src/data/encyclopedia.json` 中的 `"Y60"` 词条。
- `y60-approved.json`：原 `dev/frontend-tests/fixtures/y17-y60-approved.json` 中的 `"Y60"` 核准文案基线。
- `ai_weights_y60.json`：原 `backend/models/ai_weights.json` 中的 `Q_solo["Y60"]` 与 `Q_team["Y60"]` 权重。
- `test_y60_encyclopedia_rules.py`：原 `dev/tests/test_y60_encyclopedia_rules.py` 回归测试。

## 其他代码片段备份（便于日后恢复）

- `backend/catalog/characters_data.py`：
  - `XUEREN_V1 = _load_character_definition('y60.py', __file__)`
  - 加入 `ALL_CHARACTERS`
- `backend/characters/registry.py`：
  - `CHARACTER_MODULES = tuple('characters.y' + str(i) for i in (*range(1, 20), 60))`
- `backend/catalog/character_encyclopedia.py`：
  - `PROFILES['Y60'] = ('snowman', '#84a9b2', [('领域', '旧版雪带以固定区域削弱敌人。'), ('减伤', '随身雪幕保护范围内友军。')])`
  - `ARTICLES` 与 `ARTICLE_ORDER` 对应 `'Y60'` 三条技能（`制造雪带`、`雪幕`、`发送雪球`）
- `frontend/src/knowledge/knowledge.ts`：
  - `dedicated`: `Y60:['雪带','雪球']`
  - `traitSkills`: `Y60:{'领域':['制造雪带'],'减伤':['雪幕']}`
  - `dedicatedSections`: `Y60:[5,6]`
  - `summaries`: `Y60:'以雪带领域与雪幕提供持续压制和减伤。'`
- `frontend/src/shared/ultimates.ts`：
  - `{ skillId: 'Y60-S001', serial: 'Y60', name: '制造雪带', tagline: '凛冬初雪 · 霜原展开', accent: '#84c5d6', tier: 'ultimate', triggerChance: 0.45 }`
- `frontend/src/classic/skillVfx.ts`：
  - `'Y60-S001': ['frost', '#49969d', 7, 'area']`
- `backend/config/combat_defaults.py` 原含 `Y60` 预设：
  - `2v2`: `['Y5', 'Y60']`, `['Y16', 'Y60']`, `['Y15', 'Y60']`
  - `3v3`: `['Y4', 'Y6', 'Y60']`, `['Y19', 'Y17', 'Y60']`, `['Y11', 'Y12', 'Y60']`, `['Y15', 'Y16', 'Y60']`
