# 交接状态报告、Todo-list 与后文详细实施方案

> **交接时间**：2026-12-02 02:11 (+08:00)  
> **控制状态**：已立即终止全部 Teamwork 后台子智能体，当前**零后台智能体运行**，工作区控制权已完全交还主会话。  
> **安全边界**：`M1` 已完整交付并通过独立评审；`M2`（`frontend/src/`）与 `M3`（`minigame/src/`、`minigame/static/game.json`）**尚未做任何源码修改**；仓库原有未提交变更完整保留。

---

## 一、当前已完成状态总览

### 1. M1：音乐创作、菜单音效与专辑另存 — **已完成（独立评审 Gate PASS）**

- **评审与自动校验结论**：
  - 独立 Reviewer：`APPROVE` ｜ Challenger：`PASS` ｜ Forensic Auditor：`CLEAN`（0 违规）
  - 实时重跑 [verify_audio_assets.py](file:///d:/Datastruct/logai/autocombat/scripts/assets/verify_audio_assets.py)：**`ALL AUDIO ASSET CHECKS PASSED!`**
- **五首并集纯音乐成品**（Pure-Python MusicXML 4.0 → `MuseScore4.exe` (`MS Basic.sf3`) → 纯 NumPy `float32` OLA 母带 → MP3，元数据见 [manifest.json](file:///d:/Datastruct/logai/autocombat/frontend/public/autochess-audio/bgm/manifest.json)）：

| Track ID | 专辑曲目 | 风格定位 | 默认场景上下文 | 时长 | RMS / Peak | Web 大小 |
|---|---|---|---|---:|---:|---:|
| `overture` | 0. 《序曲（Inst.）》 | 梦幻逐步升维（浪漫主义圆舞曲） | `lobby`, `home` | 109.42s | -17.13 / -0.90 dBFS | 1.67 MB |
| `paradise_dance` | 6. 《天堂漫游舞》 | 迷幻流行 | `prep`, `shop`, `rooms` | 117.33s | -15.98 / -0.78 dBFS | 1.79 MB |
| `birds_fish_scherzo` | 10. 《花鸟鱼谐谑曲（Inst.）》 | 欢快室内乐谐谑曲 | `victory`, `casual`, `library` | 109.09s | -16.26 / -1.28 dBFS | 1.67 MB |
| `life_development` | 11. 《生命展开部（Inst.）》 | 小调抒情 | `story`, `setup`, `midgame` | 118.62s | -17.12 / -0.67 dBFS | 1.81 MB |
| `doomed_earth` | 16. 《在濒临毁灭的大地上（Inst.）》 | 迷幻/黑色摇滚 | `combat`, `battle`, `boss` | 131.07s | -16.23 / -1.13 dBFS | 2.00 MB |

- **专辑另存目录与 `(inst.)` 硬性规则合规（15/15 通过）**：
  - 目录：`D:\Datastruct\luoguc\The100daysFinale\如梦人生的百日finale_纯音乐与天堂漫游舞\`
  - 每首曲目均存有 `.mp3`、`.mscz`、`.musicxml` 三种文件，共 **15 个文件**，**100% 携带半角小写 `(inst.)`**（如 `06-天堂漫游舞(inst.).mp3`、`06-天堂漫游舞(inst.).mscz`、`06-天堂漫游舞(inst.).musicxml`）。
- **菜单交互音效（已双端同步落盘）**：
  - 新增 4 个菜单 cue：`menu_hover.wav` (2,028 B)、`menu_tab.wav` (4,012 B)、`menu_open.wav` (7,100 B)、`menu_close.wav` (5,776 B) + `manifest.json`，与既有 12 个核心 SFX 共计 `154,077 B`（远低于 `200 KB` 预算）。
  - 位置：`frontend/public/autochess-audio/menu/` 与 `minigame/static/assets/audio/menu/`。
- **微信小游戏 BGM 分包资产（已切分就绪，尚未注册至 `game.json`）**：
  - `minigame/static/subpkg-bgm-1/` (`1,815,121 B < 2 MB`)：`00_overture.mp3` + `06_paradise_dance.mp3` + `game.js`
  - `minigame/static/subpkg-bgm-2/` (`1,822,853 B < 2 MB`)：`10_birds_fish_scherzo.mp3` + `11_life_development.mp3` + `game.js`
  - `minigame/static/subpkg-bgm-3/` (`1,573,708 B < 2 MB`)：`16_doomed_earth.mp3` + `game.js`
  - 主包 `minigame/static/`（不含分包）：`218,863 B < 1 MB`。
- **编曲与校验源码**：
  - [bgm_engine.py](file:///d:/Datastruct/logai/autocombat/scripts/assets/bgm_engine.py)、[compose_bgm.py](file:///d:/Datastruct/logai/autocombat/scripts/assets/compose_bgm.py)、[generate_menu_audio.py](file:///d:/Datastruct/logai/autocombat/scripts/assets/generate_menu_audio.py)、[verify_audio_assets.py](file:///d:/Datastruct/logai/autocombat/scripts/assets/verify_audio_assets.py) 及 `scripts/assets/tracks/` 下 5 首曲目脚本。

### 2. E2E 自动化测试套件 — **42 用例骨架已完成，停在 R2 缺陷修复起点**

- 位置：`dev/frontend-tests/e2e-menu-music/`（11 个文件，含 `run_e2e.cjs`、`self_check.cjs`、`tier1_assets.py`、`tier1_web_minigame.cjs`、`tier2_boundaries.cjs`、`tier3_pairwise.cjs`、`tier4_journeys.cjs` 及 4 个 `helpers/`）。
- 已通过 R1 独立 Forensic Audit（`CLEAN`）与 `--mode self-check`（5/5）；R1 Reviewer 与 Challenger 定位了若干明确的假阳性/竞态问题（详见下方 Todo-list Phase A），在本次交接停止时尚未修改，文件保持在干净的 R1 基线状态。

---

## 二、剩余 Todo-list

### Phase A：收尾 E2E 测试套件（R2 缺陷修复）
- [ ] **A1.** 修复 [wx_mock.cjs](file:///d:/Datastruct/logai/autocombat/dev/frontend-tests/e2e-menu-music/helpers/wx_mock.cjs)：`/api/ui/autochess/auth/me` 返回补齐 `authenticated: true`，并补全 `state.rooms[0]` 的 `host_name`、`member_count`、`max_players`、`prep_duration`、`fill_bots`、`is_member`、`members[].account_id` 字段（消除 `T2.C.2`/`T3.5`/`T4.2` 卡登录弹窗问题）。
- [ ] **A2.** 修复 [web_harness.cjs](file:///d:/Datastruct/logai/autocombat/dev/frontend-tests/e2e-menu-music/helpers/web_harness.cjs)：追踪并等待 `page.on('response')` 中异步 `res.body()` 完成；将 `<audio>` 中止 `206` range 请求导致的 `res.body()` 异常区分为非致命状态，避免后续误报 `magic='unread'`。
- [ ] **A3.** 补强 [audio_probe.py](file:///d:/Datastruct/logai/autocombat/dev/frontend-tests/e2e-menu-music/helpers/audio_probe.py)：补充针对 MP3 有损编码后削波衰减的检测（如平顶采样/波峰因数校验），并在 `pkg_root == mg_dist` 时正确计入未拷贝分包体积。
- [ ] **A4.** 堵住 Tiers 1–3 断言漏洞：
  - `T1.C.3` 补充 60fps 突发帧率断言（`activeFps >= 45`）；
  - `T1.C.5` 补充点击小游戏设置中 BGM 开关/切曲并校验存储持久化；
  - `T1.C.2` 明确断言 `menu/` 菜单音效触发而非宽泛匹配 `audio/`；
  - `T2.B.2` 在测试 `prefers-reduced-motion: reduce` 前隔离清除 `localStorage['combat-reduced']`；
  - `T2.C.1` 补充非菜单战斗点击不触发战斗 SFX 的负向断言；
  - `T3.3` 在 `selectOption` 前触发真实 `click`/`pointerdown` 解锁浏览器音频；
  - `T3.6` 增加**静音态**下 `onHide/onShow` 与音频中断恢复后仍保持 `paused === true` 的校验。

### Phase B（M2）：共享契约 + Web 前端菜单动效、音效与 BGM 接入
- [ ] **B1.** 新增跨端共享目录文件 `frontend/src/shared/bgm.ts`（定义 5 首曲目目录、默认场景映射、状态机及读写持久化逻辑）。
- [ ] **B2.** 新增 Web 音频服务 `frontend/src/shared/browserAudio.ts`（统一管理菜单 4 音 + BGM 淡入淡出/切曲/手势解锁/静音持久化）。
- [ ] **B3.** 在 `frontend/src/app/RootApp.tsx` 挂载共享音频 Provider，并在 `SettingsPage.tsx` 默认 `'个人偏好'` 面板暴露 BGM 开关、模式（跟随场景/手动）、选曲下拉与音量滑块（改动即生效并自动持久化）。
- [ ] **B4.** 改良 `ClassicApp.tsx`（侧边栏/顶栏/首页卡片）与 `AutoChessApp.tsx` / `AutoChessPage.tsx`（顶栏/大厅/备战/战斗切换）菜单动效（`styles.css`、`autochess.css`，严格受 `data-reduced` / `data-motion="minimal"` / `prefers-reduced-motion` 门控）并绑定 `menu_hover` / `menu_tab` / `menu_open` / `menu_close` 音效及场景自动切曲。
- [ ] **B5.** 补充 Web 单元测试并验证 `npm --prefix frontend run build`、`npm --prefix frontend test` 及 `mode-separation.test.cjs` 全部通过。

### Phase C（M3）：微信小游戏菜单动效、60fps、音效与 BGM 分包接入
- [ ] **C1.** 更新 `minigame/static/game.json` 注册 3 个 BGM 分包（`bgm1`、`bgm2`、`bgm3`），确认小游戏构建脚本会将 `subpkg-bgm-*` 复制进 `minigame/dist/`。
- [ ] **C2.** 新增 `minigame/src/rendering/bgm.ts`（`WxBgmPlayer`）：单 `InnerAudioContext` 管理、按需 `wx.loadSubpackage` + HTTPS `/ui/autochess-audio/bgm/<file>` 回退、`wx.onHide`/`onShow` 与 `wx.onAudioInterruptionBegin`/`End` 生命周期联动（严格尊重静音态）、`wx.getStorageSync/setStorageSync` 持久化。
- [ ] **C3.** 改良 `minigame/src/rendering/feedback.ts`（`WxFeedback`）：在**严格保持 `this.audio.size === 9`** 的前提下，独立管理 4 个 `menu_*.wav` cue（独立 `menuAudio` Map 或 `playMenuCue()` 方法），不破坏 `minigame-classic-motion.cjs:152` 断言。
- [ ] **C4.** 增强 `minigame/src/rendering/ui.ts`（`Stage`）与 `motionPrimitives.ts` + `MiniGameApp.ts`：菜单按钮弹簧按压回弹、Tab 指示条滑动过渡、弹窗缩放淡入淡出、顶栏微光动效；过渡期触发 `needs60` 拉升至 60fps、静止回落至 30fps，`minimal` 品质关闭动效；保证 `ctx.save()`/`ctx.restore()` 严格配平。
- [ ] **C5.** 全场景接入：在 `LobbyScene.ts`、`RoomScene.ts`、`MatchScene.ts`、`ClassicScene.ts` 的顶栏/菜单按钮 wired `menuFeedback: true` 与对应菜单音效、场景自动 BGM 上下文切换，并在 `Stage.renderSettings()` 中增加 BGM 开关、选曲与音量交互行。
- [ ] **C6.** 执行小游戏类型检查、构建及既有测试（`minigame-classic-ui.test.cjs`、`minigame-motion.test.cjs`、`minigame-classic-playback.test.cjs` 等）。

### Phase D（M4）：全量端到端验收与独立听感/视觉复核
- [ ] **D1.** 顺序运行 E2E Tiers 1 → 2 → 3 → 4（`node dev/frontend-tests/e2e-menu-music/run_e2e.cjs --mode full`）全部通过。
- [ ] **D2.** 可选：在微信开发者工具中执行 `--with-wechatide` 真机/模拟器启动与控制台零报错核验。
- [ ] **D3.** 人工/独立评审听感与界面抽检：确认 5 首曲目听感完整自然、无断层，双端菜单动效与音效协调无卡顿。

---

## 三、详细后文技术方案

### 1. 核心架构与不可打破的红线契约

在实现 M2 与 M3 时，必须严格遵守以下 4 条项目既有不变量：

1. **双端 Realm 隔离（`dev/frontend-tests/mode-separation.test.cjs`）**：
   - `frontend/src/classic/` 与 `frontend/src/autochess/` **严禁互相 import**，且两端各自只能保留一个模式切换按钮。
   - 所有跨模式共享的 BGM 目录、状态机与 Web Audio 管理器必须放在 `frontend/src/shared/`（小游戏通过 `@shared/*` 别名复用 `bgm.ts`），并在 `frontend/src/app/RootApp.tsx` 顶层挂载。
2. **小游戏 `WxFeedback.audio.size === 9` 契约**：
   - `dev/frontend-tests/browser/minigame-classic-motion.cjs:152` 硬断言 `stage.feedback.audio.size === 9`（即排除 `cast`/`hit`/`summon` 后的 9 个预加载上下文）。
   - **方案**：`WxFeedback` 保留原有的 `readonly audio = new Map<SoundKey, WxInnerAudioContext>()`（精确 9 个），新增独立的 `private readonly menuAudio = new Map<MenuCue, WxInnerAudioContext>()` 与 `playMenu(cue: MenuCue)` 方法，懒加载或独立预加载 `assets/audio/menu/menu_*.wav`。
3. **存储键向前兼容**：
   - `localStorage['autochess-motion-v1']`（以及小游戏同名 storage key）必须保持 `{ quality, sound, volume, vibration, shake, flash }` 字段结构不变。
   - BGM 设置使用独立键 `'autocombat-bgm-v1'`，结构为：
     ```ts
     export interface BgmPreferences {
       enabled: boolean;          // 默认 true
       volume: number;            // 0..1，默认 0.45
       mode: 'auto' | 'manual';   // 默认 'auto'
       trackId: BgmTrackId;       // 默认 'overture'
     }
     ```
4. **已知基线问题（勿误判为回归）**：
   - `npm --prefix frontend run format:check` 既有失败于 `src/autochess/api.ts` 和 `../minigame/src/net/autochessApi.ts`。
   - `vitest.story.config.ts` 既有失败于 `../dev/frontend-tests/story/*.test.ts`。
   - `python scripts/check_quality.py` 既有 `ruff format` 失败于 `backend/ai/ai_policy.py` 与 `scripts/analysis/finalize_decision_report.py`。

---

### 2. M2 详细方案：Shared 契约与 Web 前端实现

#### 2.1 `frontend/src/shared/bgm.ts`（平台无关，Web 与 MiniGame 共用）
- 导出 `BgmTrackId = 'overture' | 'paradise_dance' | 'birds_fish_scherzo' | 'life_development' | 'doomed_earth'`。
- 导出 `BgmSceneContext = 'lobby' | 'home' | 'prep' | 'shop' | 'rooms' | 'victory' | 'casual' | 'library' | 'story' | 'setup' | 'midgame' | 'combat' | 'battle' | 'boss'`。
- 导出常量 `BGM_TRACKS`（包含 `id`、`title`、`albumTrack`、`style`、`file`、`webUrl`、`subpackageName`、`subpackagePath`、`defaultContexts`）以及 `MENU_SFX_CUES = ['menu_hover', 'menu_tab', 'menu_open', 'menu_close'] as const`。
- 导出纯函数：
  - `resolveTrackForContext(ctx: BgmSceneContext, prefs: BgmPreferences): BgmTrackId`（`manual` 返回 `prefs.trackId`，`auto` 按场景映射表返回对应曲目）。
  - `normalizeBgmPreferences(raw: unknown): BgmPreferences`（防御越界音量、非法 `trackId`、损坏 JSON）。

#### 2.2 `frontend/src/shared/browserAudio.ts`（Web 端音频服务）
- **交互解锁**：在 `window` 上注册一次性 `pointerdown` / `keydown` / `click` 监听；在解锁前若收到 `setContext()` / `playBgm()`，记录待播放意图，解锁瞬间自动启动当前目标曲目（捕获 `NotAllowedError` 不向控制台抛错）。
- **BGM 播放与平滑切换**：
  - 使用 `HTMLAudioElement`（`loop = true`、`preload = 'auto'`），切曲时执行短促淡出/淡入（如 240ms，reduced-motion 下直接切换），避免爆音和双轨重叠。
  - 若 `prefs.enabled === false` 或 `prefs.volume <= 0`，立即暂停并保持静默；若当前曲目已在播放则不重复重置 `currentTime`。
- **菜单音效播放**：
  - `playMenuCue(cue: MenuCue)`：复用 `autochess-motion-v1` 的 `sound` 开关与 `volume`，使用轻量音频池播放 `/ui/autochess-audio/menu/${cue}.wav`；为 `menu_hover` 加 `70ms` 节流防抖，避免快速滑过菜单时音效堆叠刺耳。
- **React 接入**：通过 `AudioProvider` + `useAppAudio()` 挂载于 `frontend/src/app/RootApp.tsx`，保证在 Classic ↔ AutoChess 之间切换页面时 BGM 连续衔接不销毁重建。

#### 2.3 Web 菜单动效与 UI 接入点
- **样式层（`frontend/src/app/styles.css` & `frontend/src/autochess/autochess.css`）**：
  - Classic 侧边栏导航项、顶栏操作按钮、首页入口卡片与 AutoChess 顶栏/大厅菜单新增丝滑微动效：悬停微抬升 + 渐变光晕扫过（sheen）、激活项滑块/下划线伸缩、按压弹性回缩（`scale(0.97)`）、弹窗/抽屉缩放淡入。
  - 所有新增动画统一在 `[data-reduced="true"]`、`[data-motion="minimal"]` 及 `@media (prefers-reduced-motion: reduce)` 下降级为 `transition-duration: 0.01ms` / `animation: none`，确保零眩晕。
- **组件绑定**：
  - `ClassicApp.tsx`：导航点击触发 `menu_tab`，悬停触发 `menu_hover`，切页同步 `setSceneContext('home' | 'library' | 'story' | 'battle' | 'victory')`；顶栏增加紧凑型 BGM 快捷静音/切曲控件。
  - `AutoChessApp.tsx` / `AutoChessPage.tsx`：大厅/备战/战斗/结算状态自动同步 `setSceneContext('lobby' | 'prep' | 'combat' | 'victory')`；顶栏菜单按钮与弹窗开关绑定 `menu_tab` / `menu_open` / `menu_close`。
  - `SettingsPage.tsx`（**默认 `'个人偏好'` 面板**）：新增“背景音乐（BGM）”配置卡片，包含开关、播放模式（跟随场景 / 手动指定）、曲目下拉框、带明确无障碍标签（含“音量”字样，如 `背景音乐音量`）的音量滑块；**所有控件变更立即生效并自动持久化至 `'autocombat-bgm-v1'`**（无需额外点击表单保存按钮）。

---

### 3. M3 详细方案：微信小游戏实现

#### 3.1 分包配置与构建（`minigame/static/game.json` & 构建脚本）
- 在 `minigame/static/game.json` 增加：
  ```json
  "subpackages": [
    { "name": "bgm1", "root": "subpkg-bgm-1/" },
    { "name": "bgm2", "root": "subpkg-bgm-2/" },
    { "name": "bgm3", "root": "subpkg-bgm-3/" }
  ]
  ```
- 核查 `minigame` 构建配置（如 `esbuild`/copy 脚本），确保 `subpkg-bgm-1/2/3` 及 `assets/audio/menu/` 完整输出到 `minigame/dist/`，同时主包仍 `< 1 MB`。

#### 3.2 `minigame/src/rendering/bgm.ts`（`WxBgmPlayer`）
- 持有单个长期复用的 `InnerAudioContext`（`loop = true`、`obeyMuteSwitch = true`），避免在微信小游戏中频繁创建导致 iOS 音频通道耗尽。
- **按需加载分包 + 远端回退**：
  - 缓存已加载分包 `Set<'bgm1' | 'bgm2' | 'bgm3'>` 与进行中的加载 Promise（防重复并发调用 `wx.loadSubpackage`）。
  - 切曲前调用 `wx.loadSubpackage({ name })`；若成功则设置 `src = track.subpackagePath`；若失败（或分包不可用）且存在 `apiOrigin`，自动回退至 `${apiOrigin}/ui/autochess-audio/bgm/${track.file}`。
- **微信前后台与系统中断生命周期**：
  - 在 `MiniGameApp.ts` 绑定 `wx.onHide` / `wx.onShow` 与 `wx.onAudioInterruptionBegin` / `wx.onAudioInterruptionEnd` 到 `bgmPlayer.handleSystemPause()` / `bgmPlayer.handleSystemResume()`。
  - `handleSystemResume()` **必须先检查 `!prefs.enabled || prefs.volume <= 0 || userPaused`**，静音状态下绝不自动恢复播放。

#### 3.3 `Stage` 动效、`needs60` 与菜单音效（`ui.ts` / `feedback.ts` / `MiniGameApp.ts`）
- **Canvas 2D 菜单动效（`minigame/src/rendering/ui.ts`）**：
  - 为按钮按压/释放引入弹簧插值状态（`pressProgress`），为 Tab 导航栏增加滑动指示胶囊（`tabIndicatorX`），为设置/百科等弹窗增加开合缩放与背景遮罩淡入淡出（`modalProgress`），为顶栏增加轻量微光扫频。
  - 当任意菜单动效处于过渡态且 `quality !== 'minimal'` 时，向 `MiniGameApp.ts` 返回 `needs60 = true`（短时拉升至 60fps），动效收敛（`< 0.002`）后自动回到 `false`（回落 30fps 省电）。
  - 所有带 `scale`/`globalAlpha`/`translate` 的绘制块严格采用 `ctx.save(); try { ... } finally { ctx.restore(); }` 保障栈平衡。
- **菜单交互音效（`feedback.ts` + 4 大场景）**：
  - 保留 `WxFeedback.audio` 精确 9 个战斗/通用音效实例；新增 `menuAudio` 承载 `menu_tab`、`menu_open`、`menu_close`、`menu_hover` 并提供 `playMenu(cue)`。
  - 在 `LobbyScene.ts`、`RoomScene.ts`、`MatchScene.ts`、`ClassicScene.ts` 的顶栏与菜单按钮统一标记 `menuFeedback: true`（保证战斗中点击菜单按钮仍可播放菜单音效，而普通战斗点击仍受过滤规则保护），在弹窗开合调用 `menu_open`/`menu_close`，在切页调用 `menu_tab` 并更新 `bgmPlayer.setSceneContext(...)`。
- **设置面板扩展（`Stage.renderSettings()`）**：
  - 新增 BGM 开关行、播放模式/切曲行、BGM 音量调节行，点击立即应用并写入 `wx.setStorageSync('autocombat-bgm-v1', ...)`。

---

### 4. 分阶段验收命令清单

每完成一个阶段，按顺序执行以下命令验证无回归：

```powershell
# 1. M1 音频资产与 (inst.) 另存校验（当前已 100% PASS）
python scripts/assets/verify_audio_assets.py

# 2. Phase A：E2E 测试套件自检（R2 修复后复跑）
node dev/frontend-tests/e2e-menu-music/run_e2e.cjs --mode self-check

# 3. Phase B (M2)：Web 前端构建与单测
npm --prefix frontend run build
npm --prefix frontend test
node dev/frontend-tests/mode-separation.test.cjs

# 4. Phase C (M3)：微信小游戏类型检查、构建与既有测试
npm --prefix minigame run typecheck
npm --prefix minigame run build
node dev/frontend-tests/minigame-classic-ui.test.cjs
node dev/frontend-tests/minigame-motion.test.cjs
node dev/frontend-tests/minigame-classic-playback.test.cjs

# 5. Phase D (M4)：全量 E2E 验收（按 Tier 1 -> 4 顺序执行）
node dev/frontend-tests/e2e-menu-music/run_e2e.cjs --mode full --tier 1
node dev/frontend-tests/e2e-menu-music/run_e2e.cjs --mode full --tier 2
node dev/frontend-tests/e2e-menu-music/run_e2e.cjs --mode full --tier 3
node dev/frontend-tests/e2e-menu-music/run_e2e.cjs --mode full --tier 4
```
