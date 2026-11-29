# AI v2 使用与验证

AI v2 将角色行动策略与自走棋运营水平分开：角色可使用启发式、短程搜索或小模型，运营者通过经济、选牌、阵容与布阵决策体现水平差异。训练、搜索和实战共享结构化动作及引擎执行入口。

新建四人练习局默认启用 v2；网页提供 0–100 的运营参数。这个参数控制候选计划的容许损失，目前属于实验设置，不能解释为胜率、玩家段位或已经验证的实力百分比。排位默认与旧存档保留兼容策略；独立评测通过前，不自动替换排位策略或安装新权重。

## 策略与配置

| 配置 | 可选值或范围 | 用途 |
| --- | --- | --- |
| `combat_policy` | `legacy`、`heuristic-v2`、`search-v2`、`network-v2` | 角色行动策略 |
| `commander_policy` | `legacy`、`planner-v2`、`network-v2` | 自走棋运营策略 |
| `strength` | 0–100，空值使用段位配置 | 对同一观察和评估器，调高数值只会持平或提高所选方案评分；100 选择最高分方案 |
| `style` | `balanced`、`econ`、`reroll`、`fast_lv` | 接近等价方案之间的偏好 |
| `search_ms` | 默认 20 毫秒 | 在线角色搜索的软时间预算 |
| `search_nodes` | 默认 0，最大 512 | 大于零时改用固定节点预算，适合离线复现 |
| `commander_ms` | 默认 200 毫秒；0 为固定动作上限 | 单个运营者备战的软时间预算 |
| `combat_model_path` | 本机 JSON 模型路径 | 角色模型 |
| `commander_model_path` | 本机 JSON 模型路径 | 运营模型 |
| `calibration_path` | 已通过评测的 JSON 曲线 | 将请求强度映射到实测锚点 |

`model_path` 保留为单模型兼容字段；同时启用两类网络时，分别设置两个模型路径。网页创建接口仅接受运营 `strength` 和 `style`，模型与搜索预算由服务器或离线 Python 调用配置。排位接口不接受玩家自选难度。

经典模式在设置页面的“AI 行为”中选择 `AI_COMBAT_POLICY`；`AI_SEARCH_MS` 与 `AI_MODEL_PATH` 控制搜索预算和模型。配置应用于新建引擎，已开始的战斗保留原配置。默认仍为 `legacy`。

Python 调用示例：

```python
from autochess_match import AutoChessMatch

match = AutoChessMatch(
    mode='lobby4', seed=42, ruleset='half_hs',
    ai_config={
        'combat_policy': 'search-v2',
        'search_ms': 20,
        'commander_policy': 'planner-v2',
        'strength': 80,
    },
)
```

v2 各运营档位共用相同的角色战术参数。金币、收入、抽卡概率、属性与信息权限不随运营难度加成。旧段位模板中的战斗弱化仅保留在兼容策略中。

## 决策实现

`BattleAction` 保存命令、目标、稳定技能 ID、位置、动作槽与参数；执行时按技能 ID 重新解析编号。`execute_battle_action` 负责目标传递，`step` 在成功提交后扣一次动作，拒绝时不扣费。HTTP 人类反应暂停时，在攻击提交处扣费，恢复反应时不再扣除。

经典 Q 表的目标策略不再在转换为命令时丢失。并行 Q 训练在每代向工作进程下发当前策略和探索率，按固定任务顺序合并更新，并把终局回报给实际采取过的最后动作。已有 Q 权重文件不会在普通游戏运行中被自动重训。

角色候选覆盖攻击目标、主动与附加技能、救援和移动。v2 评分考虑有效伤害、护盾、范围技能的实际目标、友伤和有效治疗；领域上限、召唤配额、武器状态与复活条件采用引擎预检。反应评估使用精确 D100 成功等级概率，并用近似伤害效用比较闪避、反击和格挡；它不是所有技能交互的精确期望解算器。

短程搜索使用最多四个根候选、两组随机样本、宽度三的束搜索，比较剩余动作组合，并在实际先攻到达敌人时检查其响应。模拟复制状态后重新生成未来随机数，不消费真实战斗 RNG。毫秒预算是软上限，单次候选生成或引擎执行可能越过截止时间；部署时应查看目标机器的 P95。固定节点模式用于重放与离线示范。

运营规划允许买牌、卖牌、升级、刷新、锁店与保留经济交错执行，购买不再消耗刷新次数额度。阵容采用多起点替换搜索；布阵在合法初始格之间局部换位。估值结合血量风险、利息、对子、羁绊、角色互补、公开对手阵容及一轮采样前瞻。战力与下一回合的预测目前以启发式近似，完整名次目标由离线学习补充；没有在线模拟所有八名玩家的完整未来操作。

运营观测不包含真实牌池、其他人的商店与候补席、未来配对或 RNG 状态。未来商店从初始公开数量减去可见持有量构造的分布采样。联机房间不能侦察的阵容也不提供给运营策略。每个根计划在多个样本上汇总后才被选择。

## 离线训练

服务器推理仅需标准 Python 库。GPU 训练单独安装 PyTorch；本机环境位于 `.tmpwork/ai-venv`，普通部署不需要携带它。

```powershell
python -m venv .tmpwork/ai-venv
.tmpwork/ai-venv/Scripts/python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cu128
.tmpwork/ai-venv/Scripts/python.exe -m pip install numpy

# 自走棋角色：搜索示范、模仿学习，然后 PPO
.tmpwork/ai-venv/Scripts/python.exe scripts/train_ai_v2.py --domain autochess --ruleset both --iterations 12 --imitation-iterations 4 --episodes 8 --teacher-nodes 64 --workers 4 --output .tmpwork/ai-runs/autochess

# 经典角色
.tmpwork/ai-venv/Scripts/python.exe scripts/train_ai_v2.py --domain classic --iterations 12 --imitation-iterations 4 --episodes 8 --teacher-nodes 64 --workers 4 --output .tmpwork/ai-runs/classic

# 八人共享牌池的运营策略
.tmpwork/ai-venv/Scripts/python.exe scripts/train_ai_v2.py --domain commander --ruleset both --iterations 12 --imitation-iterations 4 --episodes 8 --workers 4 --output .tmpwork/ai-runs/commander
```

训练入口自动复制源码、原有权重和战斗设置到输出目录中的 `source` 与 `runtime`，随后从副本执行。每次使用新输出目录；`--resume <model.json>` 在同规则版本下继续训练模型，优化器和历史对手池重新初始化。模型宽度需与 `--hidden` 一致。旧示例参数 `--teacher-ms` 是 `--teacher-nodes` 的兼容别名，含义为节点数。

模型是两个宽度默认 32 的单隐层网络，分别学习候选动作偏好与局面价值。PPO 使用完整合法候选掩码、冻结采样时的概率与价值，以及团队终局胜负或归一化名次回报。当前学习不额外发放“施法”“伤害量”“持有金币”的奖励。对手从启发式和最近十二个冻结检查点组成的池中抽取，避免只适应最新自身；这是简化联赛，并非完整的对抗者种群算法。

训练回报默认在终端胜负之外加入势函数塑形：战斗域使用 `tanh(combat_value / 300)` 的势函数差分，运营域不塑形；随后用 GAE 分配逐步优势。默认 `--gamma 1` 保持原有“只看胜负”的目标，`--gae-lambda 0.95`、`--shaping-scale 0.05`、`--shaping-mode potential`、`--advantage-norm batch`。优势在每轮 rollout 上一次性计算并冻结，多个 PPO epoch 只做 shuffle，不重新标准化。`--shaping-mode none` 只关闭塑形，不关闭 GAE；要复现旧训练请同时使用 `--gamma 1 --gae-lambda 1 --shaping-mode none --shaping-scale 0 --advantage-norm none`。终端 `done` 时势函数与下一状态价值都按 0 处理，截断轨迹整条丢弃。`--gamma 0.99` 只作为独立实验，不是默认目标。训练种子使用 `3xxxxx`，评测种子使用 `93xxxx`/`95xxxx`，不要用评测种子调参。

输出包括 `manifest.json`、每轮轨迹、训练日志、检查点和 `model.json`。模型包含特征版本、领域、规则集和引擎／旧权重指纹，版本不匹配时线上会记录原因并回退到启发式。模型及轨迹均保存在输出目录，不自动安装进服务。

当前游戏采样与搜索在 CPU 上运行，GPU 负责小网络更新。整桌战斗较重，CUDA 不会直接加速寻路与战斗结算；可按可用 CPU 和内存调整 `--workers`。

## 独立评测与难度标定

```powershell
# 自走棋两套规则，共 27 个地图 × 人数 × 星级组合的首轮覆盖
python scripts/analysis/evaluate_ai_v2.py --kind combat --domain autochess --candidate heuristic-v2 --baseline legacy --blocks 27 --ruleset both --workers 4 --output .tmpwork/ai-tests/autochess

# 可复现的固定节点搜索对照
python scripts/analysis/evaluate_ai_v2.py --kind combat --domain classic --candidate search-v2 --baseline legacy --search-nodes 64 --blocks 60 --workers 4 --output .tmpwork/ai-tests/classic-search

# 评测训练模型；网络基线另用 --baseline-model-path
python scripts/analysis/evaluate_ai_v2.py --kind combat --domain autochess --candidate network-v2 --model-path .tmpwork/ai-runs/autochess/model.json --blocks 54 --ruleset both --workers 4 --output .tmpwork/ai-tests/model

# 完整八人运营，逐个强度替换一个座位并轮换全部八个座位
python scripts/analysis/evaluate_ai_v2.py --kind commander --mode ranked --strengths 0,25,50,75,100 --reference-strength 60 --blocks 8 --ruleset both --workers 4 --output .tmpwork/ai-tests/commander

# 运营网络与固定规划器对照；两个座位策略共享相同角色行动配置
python scripts/analysis/evaluate_ai_v2.py --kind commander --commander-candidate network-v2 --model-path .tmpwork/ai-runs/commander/model.json --commander-reference planner-v2 --strengths 100 --reference-strength 100 --blocks 8 --ruleset both --workers 4 --output .tmpwork/ai-tests/commander-model
```

这里的场次参数是计算预算，不保证达到置信区间精度。战斗报告同时显示胜平负得分、动作拒绝率、超时和 P50／P95；经典按人数，标准／半变身按地图、人数和星级报告。对照冻结角色、星级、初始阵容与规则，只替换策略。运营评测冻结棋子行动策略，保留真实共享牌池、八人战斗与完整淘汰结算，报告平均名次、前四率与吃鸡率，并保留整局结束回合。

运营任务按座位并行，每场比赛结算后保存。报告以同一个种子的完整座位轮换为统计单位，还记录候选存活轮数、运营动作分布与平均决策评分损失。选择 `--commander-reference legacy` 时使用原铂金运营模板，角色行动仍与候选共用同一策略。

中断后，在原命令上加入 `--resume-eval` 和原输出路径，即可使用冻结源码、设置和已完成结果继续。可调 `--workers`。种子、规则、预算、模型等评测参数和文件内容须匹配原始清单。旧版创建的、缺少续跑入口的快照仍可独立查阅。

八人运营的实际整桌比赛数为“独立块数 × 强度设置数 × 规则集数 × 8 个座位”。上述五档、两套规则、八块的命令会运行 640 场；首次检查链路可使用 `--strengths 0,100 --blocks 1`，共 32 场，但不能用它认证强度曲线。

镜像战斗或同种子的全部座位轮换折叠为一个独立块。区间使用固定样本的经验 Bernstein 双侧界，上下两侧各分配一半误差预算，不把同局多个排名关系当作独立样本。依据为 [Maurer 与 Pontil（2009）定理 11](https://arxiv.org/abs/0907.3740)。截断与未完成块单独计数，不补成输局；报告不自动按中途观察结果停止。

`--promotion-min-blocks` 控制 `promotion_passed` 所需的最小独立块数（默认 20，旧行为不变）。最终确认应在启动前把块数、种子段和门槛写入协议文件，并用该参数固定下来；不要先看 300 块再按结果扩到 900 块。当前区间在 300 个零差配对块上仍约 ±6.84 个百分点，120 块约 ±17.18 个百分点，因此方向性实验只能判定 `improved / regressed / unresolved`，不能据此宣称“2 个百分点不劣”。

两个评测目录的配对比较使用：

```powershell
python scripts/analysis/compare_ai_v2.py --before .tmpwork/ai-eval/g2-before-autochess --after .tmpwork/ai-eval/g2-after-autochess --output .tmpwork/ai-eval/g2-compare-autochess.json
```

工具按 `(ruleset, seed)` 配对，校验块完整性、基线策略、规则设置、非允许变更的源码摘要、旧权重文件（`ai_weights.json`、`ai_weights_autochess.json`）和基线模型摘要；候选模型默认也必须一致，训练 A/B 才使用 `--allow-candidate-model-change`。缺失或不兼容的块会列出并排除，不补零。`unresolved` 可以继续收集证据，但只有预先指定的比较对象点估计 ≥ 0 且未 `regressed` 时才进入最终确认。

角色发布要求点估计至少 55%、区间下界超过 50%、候选执行率至少 99.5%、完成分层覆盖且没有截断。运营曲线要求相邻设置的配对差异区间下界均大于零，比较数量分配错误概率，并且全部计划块完整。Plackett–Luce 相对评分只为锚点映射提供尺度，与玩家 LP 分开。

只有 `calibration.json` 中对应规则的状态为 `validated`，且引擎指纹与策略指纹匹配、锚点强度和评分均严格递增，运行时才接受该曲线。引擎指纹还覆盖会影响对局的运行设置；策略指纹绑定角色／运营策略、网络文件内容、风格、计算预算、四人／八人模式和地图。更换模型、修改预算、改变对局环境或使用缺少绑定字段的旧曲线都会被拒绝。当前运营评测使用 `commander_ms=0`，应用对应曲线时也需设置为 0。

未经验证的曲线不能用于宣称青铜至王者的实测强度顺序。角色策略、规则、模型或原有权重更新后，应重新评测运营曲线。

## 验证与交付状态

自动测试覆盖结构化目标传递、动作仅扣一次、HTTP 人类反应暂停、稳定技能 ID、领域与混合召唤预检、隐藏信息隔离、模拟 RNG 隔离、固定节点复现、存档兼容和未认证曲线拒绝。网页测试覆盖滑杆、创建请求、保存恢复与参数校验。

本轮检查记录见 [AI v2 验证记录](AI_V2_VALIDATION.md)。实验训练证明采样、GPU 更新、导出与加载链路可运行；是否替换默认策略，仍由独立对局报告和发布门槛决定。


### 原方案补齐的完整性与兼容检查

`compare_ai_v2.py` 现在按 manifest 的规则集、起始种子和固定块数检查完整赛程，拒绝重复种子键、两侧共同缺失的块、意外种子、无效分数和缺失镜像。每块必须包含 X/Y 两场完整记录，块得分必须等于镜像得分均值；缺失设置或配置了模型却缺少摘要也不能视为内容相等。不完整结果仍列出可配对统计，但总体结论为 `incompatible`，不能进入最终确认。分层结果统一标为探索性。

生产训练 loss 已提取为 `minibatch_loss`，训练参数与更新公式不变。补充测试以旧公式独立计算 loss，核对模仿学习及 PPO 的 loss、梯度裁剪后的一次 Adam 更新；PyTorch 测试使用 `.tmpwork/ai-venv/Scripts/python.exe scripts/run_tests.py tests.test_ai_v2_remainder -v` 执行。没有 PyTorch 的常规环境会明确跳过该项。

本轮补齐赛程保存在 `.tmpwork/ai-eval/g2-remainder-protocol.json`；结果追加到 `AI_V2_VALIDATION.md`。阶段 1 快照只恢复原 `ai_combat.py`，阶段 2 复用已完成的相同赛程冻结结果。启发式对照用于满足分阶段检查，不能衡量局面价值对搜索的收益。
