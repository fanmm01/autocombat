# autocombat · 星序战术平台

> **当前版本**：`v0.9.0beta1` ｜ **开源协议**：[MIT License](LICENSE)

基于 **CoC 7 版（Call of Cthulhu）** 规则构建的魔法少女半自动战斗引擎与多模式战术平台。项目以单一战斗引擎与统一角色数据源（`backend/characters_data.py`）为核心，同时提供 **浏览器战术室（WebUI）**、**星序自走棋**、**WebGAL 剧情创作与播放系统**、**多进程 AI 模拟／训练／锦标赛**、**SealDice（海豹骰）插件** 以及 **微信小游戏客户端**。

---

## 目录

- [核心模块](#核心模块)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
  - [1. 源码或发布包一键启动（推荐）](#1-源码或发布包一键启动推荐)
  - [2. Windows 双实例一键重启](#2-windows-双实例一键重启)
  - [3. Docker 容器化部署](#3-docker-容器化部署)
  - [4. 接入 SealDice（海豹骰）插件](#4-接入-sealdice海豹骰插件)
  - [5. 微信小游戏前端构建](#5-微信小游戏前端构建)
- [账号、权限与常用环境变量](#账号权限与常用环境变量)
- [命令行模拟、AI 训练与锦标赛](#命令行模拟ai-训练与锦标赛)
- [AI v2 策略与难度](docs/AI_V2.md)
- [SealDice 插件命令参考](#sealdice-插件命令参考)
- [角色与内容扩展](#角色与内容扩展)
- [开发、测试与发布](#开发测试与发布)
- [项目结构](#项目结构)
- [文档导航](#文档导航)
- [许可证与第三方声明](#许可证与第三方声明)

---

## 核心模块

| 模块 | 访问入口 / 位置 | 核心特性 |
|------|-----------------|----------|
| **经典模式 · 星序浏览器战术室** | `/ui/` (`frontend/`) | 20 位魔法少女角色（`Y1–Y19`、`Y60`）；明亮卡牌棋盘界面；本地对战、局域网房间、观众席与掉线恢复；AI 播放／暂停／单步／倍速、随时接管角色与召唤组；行动范围与隔离副本预览；自动反应预设；完整时间线与战后回顾；角色图鉴与词条释义；可视化角色／技能／效果编辑器与自动备份。 |
| **星序自走棋（AutoChess）** | `/ui/autochess` (`backend/autochess_*.py`) | 与经典模式严格双轨并行（零侵入经典规则）；支持**标准模式**与**半变身模式**；19 位独立棋子（`Y1–Y19`）有限公共牌库与三合一升星；8 组双轴羁绊与 15 项星序祝福；4 张镜像对称地形棋盘（墙体／掩体／灵脉）与 8 向 Dijkstra 寻路；4 人／8 人排位赛、12 波 PvE、多人房间及独立空间战术 AI。 |
| **剧情模式与创作室** | `/ui/story` (`backend/story_*.py`, `webgal-adv/`) | 支持自然文本剧情（`.txt`/`.flow`/`.chos`/`.gmf`/`.rule`）与图形流程图双向编辑；内置改版 WebGAL 独立播放引擎；最多 5 人同屏立绘；`__LOCK` 初始锁定与 `UNLOCK`/`LOCK` 玩家档案权限；多 `START`/`CONTINUE` 入口继承；无缝衔接连续 AI 战斗与战斗中途检查点；内置示例项目 `story-projects/demo/`。 |
| **AI 模拟、训练与锦标赛** | `/ui/sim`、`/ui/tournament`、`backend/sim.py` | 多进程批量对战（`single` / `verbose` / `table` / `prelim`），按场次分配独立种子确保跨并发复现；全量或指定角色 Q-Learning 训练与自走棋进化训练；1v1／2v2／3v3 单循环预赛 + BoN 淘汰赛，支持逐回合血量／日志回放与随时进场观战接管。 |
| **SealDice（海豹骰）插件** | `plugins/autocombat.js` | 默认且仅支持 Python 后端模式（`setab 2`），旧本地模式 `0/1` 已停用并兼容迁移；支持 `@玩家` 代骰操控、文字／图片双模式战报（`pictmode`）、群内 `.sim` 模拟、`.train` 训练与 `.jour` 锦标赛。 |
| **微信小游戏客户端** | `minigame/` | 同一大厅提供星序自走棋与经典战斗。经典支持 1–4 人编队、自由对战、锦标赛、沙盒和角色百科。自走棋排位与经典战斗共享账号金币，可用于永久解锁经典角色。兼容微信云托管与直连 HTTP。 |

---

## 环境要求

- **Python**：3.10+（运行依赖见 [requirements.txt](requirements.txt)：`Flask`、`Pillow`）
- **Node.js & npm**（仅源码构建前端／小游戏时需要）：Node.js `20.19+` 或 `22.12+`；发布包已内置静态构建产物，运行无需 Node.js
- **SealDice**（仅使用骰娘插件时需要）：SealDice `1.4.0+`、`coc7` 扩展、`loganalyser/logutil` `v5.0+`

---

## 快速开始

### 1. 源码或发布包一键启动（推荐）

```powershell
python -m pip install -r requirements.txt
# 首次启动或从旧版升级时，创建独立主管理员（替换为自己的账号与口令）
$env:AUTOCOMBAT_PRIMARY_ADMIN_USERNAME = "deployment_admin"
$env:AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD = "<自设的6至128位口令>"
python start_ui.py
```

- 默认访问地址：`http://127.0.0.1:8889/ui/`（服务监听 `0.0.0.0:8889`，局域网设备可直接通过主机 IP 访问）。
- 同时在 `0.0.0.0:8892` 启动 WebUI TCP 字节流转发入口（转发至本机 HTTP 端口），便于通过 TCP 隧道映射到外部。
- 常用启动参数：
  ```powershell
  python start_ui.py --port 8890 --tcp-port 8893   # 自定义 HTTP 与 TCP 转发端口
  python start_ui.py --skip-build                   # 复用已有前端与整合后端产物，直接启动
  ```

详细界面交互、局域网建房、自定义立绘与设置中心说明，请参阅 [前端界面使用说明](frontend/README.md)。

### 2. Windows 双实例一键重启

根目录提供 `restart_services.bat`，适用于同时运行 **8889 战斗服务**、**8890 集成服务** 以及 **8892 → 8890 TCP 隧道** 的双实例场景：

```powershell
# 双击 restart_services.bat，或在 PowerShell 中运行：
.\scripts\restart_services.ps1

# 跳过前端重新构建（仍会重新生成整合后端）：
.\scripts\restart_services.ps1 -SkipBuild
```

- 构建失败时不会停止正在运行的服务；重启前会校验目标端口进程归属，避免误杀其他程序。
- 普通内存对局会清空；角色数据、AI 权重、设置、备份、模拟任务及锦标赛进度均保留（运行中赛事自动转为暂停）。
- 日志输出至 `.ui-runtime/restart-<端口>-<时间戳>.*.log`，按 `Ctrl+C` 可一并停止本次拉起的全部子进程。

### 3. Docker 容器化部署

仓库内置 [Dockerfile](Dockerfile)，默认基于 `python:3.12-slim` 生成整合后端并暴露 `8889` 端口：

```bash
docker build -t autocombat:latest .
docker run -d --name autocombat \
  -p 8889:8889 -p 8892:8892 \
  -v autocombat-data:/data/.ui-runtime \
  -e AUTOCOMBAT_PRIMARY_ADMIN_USERNAME \
  -e AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD \
  -e AUTOCOMBAT_PLUGIN_API_TOKEN \
  autocombat:latest
```

可通过环境变量调整 `PORT`（默认 `8889`）、`TCP_PORT`（默认 `8892`）及 `AUTOCOMBAT_RUNTIME_DIR`（容器内默认 `/data/.ui-runtime`）。

运行前在宿主机环境中设置上述三个变量；镜像会构建并包含主前端、WebGAL 播放器与示例素材。按当前部署需求，镜像继续保留微信身份头信任设置，SEC-02 来源校验留作待实现项。

### 4. 接入 SealDice（海豹骰）插件

1. 确保 Python 后端已启动（默认 `http://127.0.0.1:8889`）。
2. 将 `plugins/autocombat.js` 复制到 SealDice 插件目录并重载插件。
   同步升级插件与后端，在插件配置的“PvP战斗后端密钥”中填写与后端 `AUTOCOMBAT_PLUGIN_API_TOKEN` 相同的值。不要在群消息中发送密钥。未配置的受保护接口返回 503，缺失或错误密钥返回 401。
3. 在群内启用规则：
   ```text
   .set autocombat
   ```
   也支持别名 `.set mg` 或 `.set magicgirl`。默认使用后端模式，也可发送 `.setab 2` 确认设置。

### 5. 微信小游戏前端构建

```powershell
# 生成轻量化矢量徽记与资源（如图标有更新）
python scripts/build_minigame_assets.py

# 安装依赖并构建至 minigame/dist/
npm --prefix minigame ci
npm --prefix minigame run build
```

构建完成后使用微信开发者工具打开仓库根目录（[project.config.json](project.config.json) 已指向 `minigame/dist/`）。传输模式与后端地址可在构建环境变量 `VITE_MG_TRANSPORT`（`cloud` / `http`）、`VITE_MG_CLOUD_ENV`、`VITE_MG_CLOUD_SERVICE`、`VITE_MG_API_BASE` 中配置。

---

## 账号、权限与常用环境变量

### 统一账号与权限管理

系统已从早期 IP 白名单全面切换为 **统一账号登录与细粒度权限管理**（存储在 `.ui-runtime/` SQLite 数据库中），同时支持自走棋跨端登录、自定义头像／棋子令牌与微信账号绑定：

- **角色级别**：普通用户（`user`）、管理员（`admin`）、主管理员（`super_admin`）。
- **主管理员初始化**：不再提供内置口令。首次启动须设置独立账号名和口令；初始化完成后移除环境变量不会覆盖数据库中的口令。原 `fanmm01` 账号保留口令与游戏数据，迁移为普通用户并撤销旧令牌，不能重新提升。改密会撤销既有登录令牌。
- **四项可分配管理权限**：
  - `player_manage`（玩家管理）：查看注册用户列表与管理普通账户。
  - `story_manage`（剧情创作管理）：访问剧情创作室、编辑源码／流程图与发布版本。
  - `server_manage`（服务器管理）：修改服务器设置及查看本地运行路径。
  - `character_manage`（角色管理）：编辑角色数据、备份恢复、触发 AI 重训及全局规则。

### 常用环境变量

| 环境变量 | 说明 |
|----------|------|
| `AUTOCOMBAT_RUNTIME_DIR` | 指定运行数据目录（SQLite、设置、备份、日志等），默认使用根目录 `.ui-runtime/` |
| `AUTOCOMBAT_PRIMARY_ADMIN_USERNAME` / `AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD` | 首次初始化或旧库升级时创建独立主管理员；口令 6–128 位；账号名不得与现有账号冲突 |
| `AUTOCOMBAT_PLUGIN_API_TOKEN` | 后端与 SealDice 插件的共享 Bearer 密钥 |
| `AUTOCOMBAT_STORY_WORKSPACE_ROOTS` | 除 `story-projects` 外的创作根目录，JSON 路径数组；不允许源码或运行数据目录 |
| `AUTOCOMBAT_STORY_EXEC_ALLOWLIST` | 允许剧情规则执行的完整 argv 数组的 JSON 数组；默认 `[]`，仅由部署端配置 |
| `AUTOCOMBAT_CACHE_LIMIT` | 单人对局和房间缓存总数上限，默认 128 |
| `AUTOCOMBAT_CACHE_FINISHED_TTL` / `AUTOCOMBAT_CACHE_IDLE_TTL` | 已结束／可恢复闲置实体的回收秒数，默认 900／1800 |
| `AUTOCOMBAT_WEB_WORKERS` | 限制 WebUI 模拟／训练／预赛的最大并发子进程数（默认 `max(1, min(8, CPU数 - 2))`） |
| `AUTOCOMBAT_UI_INSTANCE` | 指定多实例配置标识（默认 `8889`，对应 `.ui-runtime/settings[-实例].json`） |
| `AUTOCOMBAT_TRUSTED_PROXIES` | 可信反向代理 IP／CIDR，用于安全解析 `X-Forwarded-For` |
| `AUTOCOMBAT_TRUST_WX_CLOUD_HEADERS` | 设为 `1` 时信任微信云托管注入的客户端头信息 |
| `AUTOCOMBAT_DB_SYNC_PEER` | 跨节点双向同步对端后端地址（配合令牌认证同步账号、对局与剧情记录） |

---

## 命令行模拟、AI 训练与锦标赛

### 批量战斗模拟（`backend/sim.py`）

支持经典模式与自走棋模式（`--autochess`），多进程按场次分配独立种子，相同种子跨并发数结果可复现：

```powershell
# 经典模式：两队批量对战（8 进程，400 场）
python backend/sim.py Y1+Y2 vs Y3+Y4 -n 400 -s 31415 --workers 8

# 经典模式：全赛制多轮预赛
python backend/sim.py --mode prelim --format all -n 10 -s 31415 --workers 8

# 经典模式：单场详细回放（--fast 跳过等待并保留完整日志）
python backend/sim.py Y1+Y2 vs Y3+Y4 --verbose -s 31415 --fast

# 经典模式：胜率矩阵（支持 1v1 / 2v2 / 3v3）
python backend/sim.py --mode table --format 1v1 -n 50 --workers 8

# 自走棋模式：指定镜像战场进行批量或单场模拟
python backend/sim.py Y1+Y7 vs Y2+Y4 -n 20 --autochess --arena autochess_standard
python backend/sim.py Y12+Y9+Y10 vs Y16+Y4+Y8 -n 10 --autochess --arena autochess_citadel -v
```

> 同一后端实例内，WebUI 模拟实验室、网页训练、锦标赛常规赛和 `.jour` 锦标赛共用单一调度队列，按提交顺序依次执行，避免资源争抢。

### AI 权重训练

```powershell
# 经典模式：训练全部已启用角色及关联召唤物（完成后原子替换 backend/models/ai_weights.json）
python backend/ai_trainer.py

# 经典模式：仅重训指定角色（未选角色作为陪练且权重保持原值）
python backend/ai_trainer.py --characters Y2 Y6 Y8
python backend/ai_trainer.py --character Y2

# 自走棋模式：进化训练战术权重 & 平衡性评估
python backend/autochess_trainer.py --generations 4 --pop 8 --matches 6 --workers 4
python scripts/analysis/autochess_balance.py
```

---

## SealDice 插件命令参考

> 完整公共战斗机制（行动额度、MOV 公式、奖惩骰净额结算、领域、濒死自救、复活与召唤组规则等）见 [游戏总机制](docs/游戏总机制.md) 与 [MOV 规则参考](docs/MOV规则参考.md)；各角色专属被动与技能参数见 WebUI **角色百科**。

### 模式与检定公布

| 命令 | 说明 |
|------|------|
| `.setab 2` | 默认且仅支持 Python 后端（PvP/PvE）；旧配置和 `.setab 0/1` 输入自动按 `2` 处理 |
| `.setrestim 0` / `.setrestim 1` | 检定公布时机：`0`=攻击时立即公布、`1`=反应后一并公布 |

旧本地引擎已注释停用。旧模式值会在使用战斗指令时迁移为 `2`，历史角色和本地战斗数据保留；无后端战斗或请求失败时不会回落到本地结算。`.btastart` / `.btastartfull` 兼容为后端开始命令，请使用 `Y1 vs Y2` 等后端参数。旧本地专用的 `.btaint`、`.stb`、`.g` 及 `.bta map/add/new/save/import/setreaction` 仅返回迁移提示。

自然结束或发送 `.btaend` 时，插件先从本次后端战斗取得并冻结最终 HP／MP／SAN，按后端角色控制绑定写入 SealDice 人物卡并读回核验，再确认清理战斗。单角色写入普通属性；多角色分别写入 `Y1_体力`、`Y2_魔力` 等带序号属性，当前 `.as` 绑定的角色同时写入普通属性。共享控制会同步各控制者的人物卡，召唤物不覆盖主体人物卡。同步失败保留战斗和快照，可用 `.btaend` 重试；同步期间不能更换绑定或开始新战斗。此流程需要同步更新插件与 `battle_http_server.py`，重载插件并重启后端；旧后端缺少同步接口时会停止清理并提示失败。`.stsave` 仍只保存人物卡现有数据。

### 攻击与反应

| 命令 | 说明 |
|------|------|
| `.bta <技能> [伤害骰] [贯穿] [致死] @目标` | 普通攻击 |
| `.btab` / `.btab2` / `.btab3` | 附带 1 / 2 / 3 个奖励骰的攻击 |
| `.btap` / `.btap2` / `.btap3` | 附带 1 / 2 / 3 个惩罚骰的攻击 |
| `.e d` / `.e c` / `.e b` | 反应：闪避（`.e 闪避`）／反击（`.e 反击`）／格挡（`.e 格挡`，需可格挡属性） |
| `.eb` / `.ep` / `.eb2` / `.eb3` / `.ep2` / `.ep3` | 附带奖惩骰的反应 |
| `.e d 99#` | 预设自动反应（例：自动闪避 99 次） |
| `.e stop [角色编号]` / `.e 停止 [角色编号]` | 清除预设自动反应 |

> 所有来源的奖惩骰（命令、效果自带、施法者增益、全 D100 奖励骰、反应惩罚骰）按净额抵消结算，合计上限 `±3`。

### 技能、附加动作与变身

| 命令 | 说明 |
|------|------|
| `.s0` / `.s1` ~ `.s9` | 使用基础近战攻击（`.s0`）或固定编号技能（`.sN`） |
| `.sN end` | 手动结束对应技能的持续效果 |
| `.a m <坐标>` | 显式移动（消耗 1 次附加动作及对应移动力，非法移动不扣费） |
| `.a s<序号>` | 使用附加动作释放允许附加时机的技能 |
| `.a eat [目标]` / `.a give <目标>` | 食用或给予蛋糕等恢复／增益道具 |
| `.hs` / `.unh` | 独立人物卡工具：变身（henshin）／解除变身，不修改后端战斗角色 |

> 主动作耗尽后立即结束当前行动者回合；`timing=23` 技能在主动作尚有余量时优先消耗附加动作槽。

### 战斗管理、绑定、队伍与物品

| 命令 | 说明 |
|------|------|
| `.btastart` / `.btaend` / `.i end` | 开始后端战斗（兼容别名）／最终 HP、MP、SAN 写入人物卡后清理战斗／手动结束当前回合 |
| `.tlist` / `.m <坐标>` | 查看后端先攻表／移动当前角色 |
| `.stsave` / `.pr save\|restore` | 保存人物卡属性／后端战斗状态持久化与恢复 |
| `.btast Y1 Y2 vs Y3 Y4` / `.btastartfullai <对手> as <自己> [with <队友>]` | `setab=2` PvP 多人战斗／PvE 对战 |
| `.as <编号>` / `.asfull <编号>` / `.unbind [编号\|all]` | 绑定角色／绑定角色含召唤物／解除绑定 |
| `.alist` / `.clist` / `.cm` | 查看可用操作列表／战斗人物列表／战斗地图 |
| `.bteam new <名> <成员...>` / `.bteam list` / `.bteam delete <名>` | 固定战队管理 |
| `.setaiact <目标> [clear] [main ...] [addi ...] [react ...]` | 为 `setab=2` AI 角色设定固定策略 |
| `.a eat [目标]` / `.a give <目标>` / `.u <物品名>` | 后端物品操作；`.u` 保留为人物卡物品文字展示工具 |
| `.chreload` | 手动重载后端角色卡数据 |

### 训练、锦标赛与 `.sim` 快速模拟

| 命令 | 说明 |
|------|------|
| `.train` | 后台触发一次全量 PVP AI 训练，完成后自动重载统一 Q 表 |
| `.jour [3\|2\|1]` / `.jour stop` | 启动（默认全赛制 1v1+2v2+3v3）或停止 AI 锦标赛（输出格式受 `pictmode` 控制） |
| `.sim TEAM_A vs TEAM_B [-n 场数] [-m 宽x高] [-s 种子] [season 状态]` | 批量对战模拟（多角色以 `+` 连接，支持 `verbose` 详细单场回放） |
| `.sim mode table format <1v1\|2v2\|3v3> [teams "..."] [-n 场数]` | 胜率矩阵模式（输出 ASCII 矩阵、CSV/JSON 与积分排行） |

> `.sim` 的参数与 `backend/sim.py` 一致，长参数去掉前导 `--` 即可（如 `--mode` 写作 `mode`）。

### 代骰（代理操控）

所有 `setab=2` 命令均支持在末尾附加 `@另一玩家`，代替对方操控其绑定角色：

```text
.bta 斗殴 @玩家B    # 代为攻击
.e d @玩家B         # 代为闪避
.s3 @玩家B          # 代为施放技能 3
.i end @玩家B       # 代为结束回合
.as Y1 @玩家B       # 代为绑定角色
```

### 插件配置项

| 配置项 | 类型 | 默认值 | 说明 |
|--------|------|--------|------|
| `PvP战斗后端地址` | string | `http://127.0.0.1:8889` | Python 后端服务地址 |
| `pictmode` | int | `1` | 战斗与锦标赛消息模式（`0`=纯文本，`1`=图片） |
| `自动战斗模式` | int | `2` | 仅支持 Python 后端；保留配置名兼容旧安装，旧值 `0/1` 自动按 `2` 处理 |
| `检定公布时机` | int | `0` | 默认 `setrestim` 模式 |
| `失败攻击允许反应` | int | `1` | 失败攻击是否允许防御方反应 |
| `AI回合延迟` | bool | `true` | AI 回合间是否启用随机延迟 |
| `AI暂停时长下限` / `上限` | int | `1` / `5` | AI 回合间延迟秒数范围 |

---

## 角色与内容扩展

`backend/characters_data.py` 是全项目唯一的角色数据源（`characters_data_pvp.py` 与 `ai_trainer_pvp.py` 仅作兼容入口保留）。推荐直接通过 WebUI 的 **角色管理** 页面可视化编辑角色、技能、效果（支持单独启停角色／效果、版本冲突检测、自动备份与恢复），也可直接编辑源文件。

> 每个技能均拥有持久的只读身份字段 `skill_id` 与固定战斗编号 `skill_index`（1–30），禁用、改名或调序均不会改变原有编号，请勿手工篡改。

<details>
<summary><strong>展开查看：角色数据结构、客体目标码与效果类型速查</strong></summary>

### 1. 角色字典结构示例（`ALL_CHARACTERS`）

```python
{
    'name': '角色名',
    'serial': 'Y20',
    'pre_transformed': False,
    'attrs': {
        '等级': 3, '体力': 12, '体力上限': 12, '魔力': 14, '魔力上限': 14,
        '敏捷': 60, '闪避': 25, '斗殴': 50, '行动力': 3, '回合行动数': 1,
        '力量': 50, '体质': 50, '体型': 50, '外貌': 50, '教育': 50,
        '智力': 50, '意志': 50, '幸运': 50, '伤害贯穿': 0, '可反击': 1,
        '状态': 60, '体格': 0, '可格挡': 0,
    },
    'str_attrs': {'伤害值': '2d6'},
    'inventory': [{'item': '蛋糕HP', 'count': 3}, {'item': '蛋糕MP', 'count': 3}],
    'spells': [
        {
            'name': '技能名',
            'timing': '2',       # 1=被动 2=主动 3=附加 '23'=主动+附加
            'category': 1,       # 1=攻击 2=护盾 3=治疗 4=增益 5=召唤 8=领域
            'phase': 0,          # 0=通用 1=阶段1 2=阶段2
            '消耗mp': 4, '消耗san': 0,
            'effects': [
                {
                    'type': 1, '客体': 4, '伤害骰': '3d6',
                    '成功率': 70, '成功率奖惩骰': 0, '可闪避性': 1,
                },
            ],
        },
    ],
}
```

召唤物与物品模板分别定义在同文件的 `SUMMON_TEMPLATES` 与 `ITEM_TEMPLATES` 中；修改后可通过 `.chreload`、重启后端或 WebUI 保存生效，并用 `python backend/sim.py <新角色> vs Y1 -n 20` 快速验证。

### 2. 客体（目标）速查

| 码 | 含义 | 码 | 含义 |
|----|------|----|------|
| `1` | 自身 | `13` | 自身 + 其他友方群体 |
| `2` | 其他己方单体 | `14` | 自身 + 敌方单体 |
| `3` | 其他友方群体（不含自身） | `15` | 自身 + 敌方群体 |
| `4` | 敌方单体 | `25` | 友方单体 + 敌方群体 |
| `5` | 敌方群体 | `35` | 领域内全体 |
| `12` | 任意己方单体（含自身） | `45` | 敌方单体 + 敌方群体（不含自身） |
| `24` | 友方单体或敌方单体 | `124` | 任意单体 |
| `125` | 自身／友方单体 + 敌方群体 | `135` | 全场所有人 |
| `R` / `RP` | 随机目标（含／不含召唤物） | | |

- 同一技能下各 `effect` 独立按自身 `客体` 选目标；群体效果仅在声明 `作用半径` 时按施法者中心限距。
- 领域（`type: 8`）支持实时生效的 `属性削减`、`技能加减值` 与部分 `辅助效果`（进入即得、离开或过期自动移除）；`ally_safe: 1` 可防止领域伤害误伤友方。

### 3. 技能效果类型（`type`）

| `type` | 说明 | 常用字段 |
|--------|------|----------|
| `1` | 伤害 | `伤害骰`, `成功率`, `可闪避性`, `贯穿` |
| `2` | 护盾 | `护盾值`, `护盾目标` |
| `3` | 治疗 | `回复hp`, `回复mp` |
| `4` | 增益／减益 | `技能加减值`, `属性削减`, `辅助效果` |
| `5` | 召唤 | `召唤物模板`, `召唤个数` |
| `6` | 制造物品 | `制造物`, `制造物计数` |
| `8` | 领域（Zone） | `作用半径`, `持续回合`, `属性削减`, `技能加减值`, `ally_safe` |
| `9` | 阶段切换 | `切换阶段` |
| `10` | 延迟治疗 | `延迟回合`, `回复hp` |
| `11` | 战斗意志 | `辅助效果值` |

</details>

---

## 开发、测试与发布

### 开发模式

```powershell
# 1. 安装开发依赖（含 pytest / coverage 等）
python -m pip install -r requirements-dev.txt

# 2. 启动 Python 后端（8889）
python start_ui.py --skip-build

# 3. 另开终端启动前端 Vite 热更新服务（自动代理 /api 至 8889）
npm --prefix frontend run dev
```

修改 `backend/` 源码后，需重新生成整合后端（`backend/autocombat_backend.py` 为自动生成产物，请勿手工修改）：

```powershell
python scripts/merge_backend.py
python scripts/merge_backend.py --check
```

### 验证与测试

```powershell
# Python 战斗引擎、UI、自走棋与契约回归测试（自动使用隔离运行目录，不污染 .ui-runtime/）
python scripts/run_tests.py

# 剧情后端测试与覆盖率
python scripts/test_story.py --coverage

# SealDice JS 插件规则校验
node dev/tests/js_rules_check.js

# 前端单元测试（含百科引用校验与剧情核心单测）
npm --prefix frontend test
npm --prefix frontend run test:story:coverage

# 前端完整构建（主界面 + WebGAL 剧情播放器）
npm --prefix frontend run build

# 独立端口、临时数据与测试账号的六组浏览器回归（先完成构建）
python scripts/run_browser_tests.py

# 代码质量；加 --write 或运行 format:write 才会改写
python scripts/check_quality.py
npm --prefix frontend run format:check

# 浏览器端到端回归测试（需先启动独立测试服务）
npm --prefix frontend run test:browser
```

### 打包发布

```powershell
# 完整构建前端、生成整合后端、执行包内冒烟校验，输出 releases/autocombat-<VERSION>.zip 与 .sha256
python scripts/build_release.py

# 复用已验证的 frontend/dist/
python scripts/build_release.py --skip-frontend-build
```

---

## 项目结构

```text
autocombat/
├── start_ui.py               # 源码与发布包统一启动入口
├── restart_services.bat      # Windows 双实例一键构建与重启脚本
├── Dockerfile                # 容器镜像构建定义
├── VERSION                   # 项目版本号
├── LICENSE                   # MIT 开源协议
├── requirements.txt          # Python 运行依赖
├── requirements-dev.txt      # Python 开发与测试依赖
├── project.config.json       # 微信小游戏项目配置（指向 minigame/dist/）
├── backend/                  # 核心引擎、HTTP/WebUI 适配、自走棋、剧情运行时、角色数据、AI 权重与字体
├── frontend/                 # 星序浏览器战术室 React + TypeScript 源码与构建配置
├── minigame/                 # 星序自走棋微信小游戏客户端（TypeScript + Vite）
├── webgal-adv/               # 内置修改版 WebGAL 剧情播放引擎源码
├── story-projects/           # 剧情创作工程（含默认示例 demo/）
├── plugins/                  # SealDice JS 插件（autocombat.js）
├── scripts/                  # 前端／小游戏构建、后端合并、服务重启、测试、打包与平衡性分析脚本
├── dev/                      # Python / 插件回归测试（tests/）与前端测试夹具（frontend-tests/）
├── docs/                     # 规则手册、自走棋／剧情规范、平衡报告与发布文档
├── archive/                  # 历史资料、旧版 README 备份、实验脚本与验证归档
├── .ui-runtime/              # 本地运行时数据（SQLite、设置、备份、日志，Git 忽略）
└── releases/                 # 发布 ZIP 与 SHA256 校验文件（Git 忽略）
```

---

## 文档导航

| 文档 | 内容说明 |
|------|----------|
| [前端界面使用说明](frontend/README.md) | 战术室交互、局域网建房、角色管理、模拟／锦标赛、自定义立绘与设置中心详解 |
| [游戏总机制](docs/游戏总机制.md) | 公共战斗术语、行动时机、先攻、检定、领域与状态完整规则 |
| [MOV 规则参考](docs/MOV规则参考.md) | 有效 MOV、主动作数公式、变身与飞行结算规则 |
| [自走棋与战场规则](docs/自走棋与战场规则.md) | 8 向寻路、4 张对称战场、地形效果、牌库升星、半变身规则、8 羁绊与星序祝福 |
| [剧情创作说明](docs/STORY_AUTHORING.md) | 自然剧情语法、立绘／媒体控制、选择与 `LOCK`/`UNLOCK` 权限、多入口接续 |
| [剧情运行接口](docs/STORY_RUNTIME.md) | 剧情运行时协议、检查点存档、连续战斗衔接与接口约定 |
| [WebGAL 兼容说明](docs/STORY_WEBGAL_COMPATIBILITY.md) | 原生 WebGAL 指令混写与引擎兼容边界 |
| [目录与发布流程](docs/PROJECT_STRUCTURE.md) | 仓库目录规范、开发验证细节与构建发布说明 |
| [平衡性测试总报告 (0.6.0.4.1)](docs/平衡性测试总报告_0.6.0.4.1.md) | 经典模式与自走棋双模式平衡性实测报告 |
| [当前强度评测方法](docs/RATING_V3.md) | 时间与资源上限、缓存、三类背景、分层验证、综合成本分与配对比较 |
| [v2 强度评测方法](docs/RATING_V2.md) | 历史配对替换评分、时间档位与原始结果复核 |
| [审查修复与验证记录](docs/reviews/2026-11-28/06_修复实施与验证.md) | 本轮改动、部署迁移、验证证据与待实现事项 |
| [发布包说明](docs/RELEASE_README.md) | 独立便携发布包的解压运行与升级指南 |

---

## 许可证与第三方声明

- 本项目源码采用 [MIT License](LICENSE) 开源（Copyright © 2026 `@fanmm01`）。
- 剧情模式内置的修改版 **WebGAL** 引擎遵循 Mozilla Public License 2.0，其余第三方依赖与媒体资源授权详见 [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md)。


## 源码目录整理

后端业务实现按 combat、application、characters、ai、story、web 等二级包归置；旧命令和导入入口保留。网页与微信小游戏也按现有职责归置，不调整功能和规则。详见 [代码目录与迁移说明](docs/代码目录与迁移说明.md)及[角色机制归属](docs/角色机制归属.md)。
