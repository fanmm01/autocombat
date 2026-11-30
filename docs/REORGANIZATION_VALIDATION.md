# 目录整理验证记录 · 2026-11-16

目录整理保留了进入任务时的未提交修改。角色数据、训练权重、战斗引擎和插件逻辑与备份内容一致；运行模块仅调整资源和运行数据路径。全部备份文件中，除持续变化的运行数据外，迁移后未发现缺失文件。

## 已执行验证

| 验证 | 结果 |
| --- | --- |
| 项目外完整备份与 ZIP CRC | 通过；约 2.11 GB，排除可重建依赖与缓存 |
| Python unittest 完整回归 | 452 项，449 通过、3 项失败，见下表 |
| 前端 Node 单元测试 | 52 项通过；整理前同样为 52 项通过 |
| SealDice 插件纯函数回归 | 48 项通过 |
| TypeScript 检查与 Vite 生产构建 | 通过；存在超过 500 kB 的分包体积提示 |
| `scripts/merge_backend.py --check` | 通过 |
| 发布包暂存目录 API、页面与中文字体 | 通过 |
| 发布 ZIP 解压后独立启动 | 通过；从其他工作目录运行 `start_ui.py`，无需 Node 构建 |
| 发布包 HTTP 页面、角色目录 API 与 TCP 转发 | 通过 |
| 发布 ZIP CRC 与逐文件 SHA256 清单 | 通过 |

完整 Python 日志存于源码工作区 `archive/validation/reorganization-python.log`。发布包不包含这些开发日志。

## 整理前已存在的失败

三项均使用项目外备份还原的原始源码和测试单独复验，重现同样的断言失败；没有通过修改角色数值、战斗行为或测试预期来掩盖失败。

| 测试 | 当前失败 | 整理前复验 |
| --- | --- | --- |
| `test_five_balance.FiveBalanceTests.test_attributes_and_unselected_characters_unchanged` | Y2 当前卡片与早期平衡基线不同，包含伤害 `1d8+2` 与历史 `1d8` 等差异 | 同样失败 |
| `test_skill_mp_minimum.SkillMpTests.test_summon_skill_payment_and_ai_filtering` | 测试预期召唤物 MP 耗尽后没有动作，当前返回 8 个动作 | 同样失败 |
| `test_y12_summons.SummonRulesTests.test_y12_02_turtle_hp_and_block_pool_are_independent` | 测试预期 HP 120，当前数据为 101 | 同样失败 |

复验日志存于源码工作区 `archive/validation/original-baseline.log` 与 `archive/validation/original-y12-baseline.log`。
因此当前构建可启动、可打包分发，但完整回归未全绿。发布稳定版本前，应单独确认这三处当前规则与测试基线的预期。

本次未上传或公开发布，也未重启用户已有服务。项目当前未附统一许可证，资源分发授权需由维护者确认。


## 2026-11-29：业务包与跨端目录整理

本轮基线为 `832159b`。源码按业务包归置，原导入及启动入口保留。原角色数据和权重未修改；通用引擎保留分派衔接，专属方法按角色归置；legacy/Q 表和 v2 两套 AI 均保留。没有重启现有服务。

详细结构见 [代码目录与迁移说明](代码目录与迁移说明.md)及[角色机制归属](角色机制归属.md)。机器可读结果见 [本轮验证记录](validation/reorganization-2026-11-29.json)。

| 检查 | 结果 |
| --- | --- |
| Python 完整发现与执行 | 723 项：初次 720 通过、2 失败、1 跳过；失败及跳过均已补验，无未解决失败 |
| 两个冷启动子进程测试 | 诊断脚本未导出 PYTHONPATH，子进程找不到 merge_backend；改用项目标准测试入口复跑，两项通过。保留初次失败日志，不将其记为单次全绿 |
| PyTorch 损失及 Adam 更新 | 在现有 AI 虚拟环境补验通过；未训练或安装新模型 |
| 前端 Node / 剧情单元测试 | 59 / 12 项通过 |
| Full / Fast 技能前后对照 | 186 个用例的输出、异常、角色属性、存储和 RNG JSON 字节完全相同 |
| 迁出函数体 | 106 个原始 AST 摘要保持一致；新旧引擎/设置/策略/存储模块身份检查通过 |
| 浏览器 | 图鉴 40 个布局用例、模拟、AI 难度、真实双波剧情续接通过 |
| 构建 | 主站、WebGAL 和微信小游戏构建通过；小游戏类型检查通过 |
| 样式 | 主站 CSS 内容构建标识保持 index-ckQC4wq-.css |
| 质量与生成 | Ruff、采用模块格式、前端格式、生成后端 --check、diff 空白检查通过 |
| 发布包 | 398 个文件；独立暂存目录冷启动/API/页面/字体/工作进程/剧情冒烟通过；349 个源码及前端产物与当前工作区逐字节匹配 |

本地原始记录位于 `.tmpwork/reorganization/`：`python-suite-verified.log`、`cold-import-standard.log`、`torch-equivalence.log`、`replay-comparison.json`、浏览器日志和 `release-verified.log`。初次诊断期间的 Windows 多进程入口保护及路径环境问题已修正；没有据此修改战斗、AI 或测试行为预期。

本轮源码指纹因文件布局变化而变化。原模型与标定校验继续执行，未伪造旧指纹或修改模型元数据。Docker 已适配脚本目录复制路径，本轮没有执行 Docker 镜像构建。

## 2026-11-30：角色事件、角色数据与召唤物归属

本阶段把角色分支迁入统一事件接口，并将角色数据与专属规则合在角色文件。随后按用户确认，将 15 份召唤物模板移入 9 个定义者文件，统一表仅保留引用。没有修改角色、召唤物、物品数值或两套 AI 的行为。

| 检查 | 结果 |
|---|---|
| Full / Fast 回放 | 186 个用例；输出、异常、属性、存储和 RNG 与迁移前一致 |
| 数据快照 | 全角色、召唤物、物品和全局范围配置与迁移前一致 |
| 事件、后端契约及技能标识 | 召唤物拆分后 24 项通过 |
| 召唤、管理端、设置、任务、图鉴及 Y17 | 118 项兼容测试通过 |
| 实际编辑器保存与备份恢复 | 角色数据及召唤物数值变动后均可恢复，规则代码保留；补充用例通过 |
| 目录契约 | 5 项通过 |
| 浏览器图鉴 | 40 个布局用例，错误列表为空 |
| 可选 PyTorch 等价检查 | 1 项通过 |
| 生成与质量 | 后端已重新生成，`--check`、Ruff 与 76 个采用文件的格式检查通过 |

完整 Python 套件在中间版本运行了 734 项，出现 5 个失败和 4 个错误（另跳过 1 项）：设置及任务消费者、技能标识测试仍直接解析旧单文件数据。相关消费者和夹具已改用展开视图，对应 28 项重跑通过，事件和契约另 15 项通过；不把该次完整运行记为全绿。另有两个耗时敏感用例在组合运行中失败，单独重跑均通过，未放宽时限或更改预期。

本地原始记录在 `.tmpwork/character-events/`，包括 `full-suite.log`、`failures-rerun.log`、`summon-tests.log`、`summon-editor.log`、`final-layout.log`、`final-quality.log`、`replay-comparison.json`、`data-before.json` 与 `data-summons.json`。本阶段未部署、重启服务或修改模型权重。

### 后端根目录补充归类

将数据汇总和旧 PvP 数据适配移入 `catalog/`，队伍表访问移入 `config/`，旧 PvP 训练入口移入 `ai/adapters/`。根目录 68 个兼容入口均登记了实际归属，另外仅保留自动生成的集成后端。新目录说明位于 `backend/README.md`。

- 角色事件、模块身份和后端契约 22 项通过；新增目录覆盖断言后，5 项目录检查再次通过。
- 分类后数据源保存／恢复、设置、任务和管理端 46 项通过；确认保存不覆盖根目录兼容入口。
- 并行模拟及真实锦标赛工作进程 4 项通过。
- 全角色、召唤物、物品及范围设置再次与迁移前快照比对一致。
- 后端生成 `--check`、Ruff、76 个采用文件的格式检查与修改文件空白检查通过。

记录：`catalog-layout-tests.log`、`catalog-consumers.log`、`catalog-workers.log`、`catalog-quality.log` 和 `data-catalog.json`，均位于上述本地验证目录。本次补充分组后没有重新运行完整 Python 套件。
