# 后端源码归属

实际实现位于下列目录。内部导入统一使用分类后的完整模块路径。根目录只保留 7 个启动／数据快照入口及自动生成的 `autocombat_backend.py`，其余旧兼容壳已移除。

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

`module_layout.json` 记录旧模块名到实际实现的对应关系，供构建和历史任务适配使用；不代表这些旧文件仍然存在。编辑角色数据时使用 `catalog/character_source.py` 的完整视图；不要直接修改根目录兼容入口。完整迁移及验证说明见 `../docs/代码目录与迁移说明.md` 和 `../docs/REORGANIZATION_VALIDATION.md`。

模型位于 `models/`，支持读取旧平铺目录中的模型；默认日志进入运行目录的 `logs/`，模拟输出进入 `results/`。源码项目的运行目录默认为项目根 `.ui-runtime/`，服务可通过 `AUTOCOMBAT_RUNTIME_DIR` 指定；独立任务保持自身运行目录隔离。显式指定的输出路径继续生效。
