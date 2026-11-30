# 后端源码归属

实际实现位于下列目录。根目录 `.py` 文件保留旧导入或命令入口，唯一大型文件 `autocombat_backend.py` 是自动生成的集成产物。

| 目录 | 职责 |
|---|---|
| `api/` | HTTP 接口和旧协议适配 |
| `application/` | 战斗运行、命令上下文和组队校验 |
| `combat/` | 通用战斗引擎、地图导航、竞技场配置 |
| `characters/` | 分角色数据、召唤物属性、专属规则与统一事件注册 |
| `catalog/` | 角色名单与数据汇总、旧 PvP 数据适配、图鉴、技能标识和数据源读写 |
| `config/` | 战斗默认配置、运行设置和队伍表访问 |
| `ai/legacy/` | 原 AI 与训练实现 |
| `ai/v2/` | 第二套 AI 实现 |
| `ai/adapters/` | 旧命令和接口的 AI 适配 |
| `autochess/` | 自走棋对局、目录、排位和训练 |
| `simulation/` | 模拟、并行执行、淘汰赛和后台工作进程 |
| `story/` | 剧情解析、状态、规则及运行 |
| `web/` | 管理端和交互服务 |
| `accounts/` | 认证、权限和账号策略 |
| `infrastructure/` | 路径、存储、缓存、网络和源码快照 |

`module_layout.json` 记录兼容入口到实际实现的对应关系。编辑角色数据时使用 `catalog/character_source.py` 的完整视图；不要直接修改根目录兼容入口。完整迁移及验证说明见 `../docs/代码目录与迁移说明.md` 和 `../docs/REORGANIZATION_VALIDATION.md`。
