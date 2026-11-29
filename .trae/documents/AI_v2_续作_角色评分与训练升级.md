# AI v2 续作（修订版）：角色评分、训练目标与实验协议

## Context

`docs/AI_V2_VALIDATION.md` 的结论是：实现与训练链路已跑通，但角色策略未过发布门槛。冻结快照对 `legacy` 的成绩：

| 模式 | heuristic-v2 | 门槛 |
| --- | --- | --- |
| 经典 | 61.11%（27 块 / 54 场，区间 3.5%–100%） | 点估计 ≥55%，区间下界 >50% |
| 标准自走棋 | 51.85%（54 块 / 108 场，20.85%–82.86%） | 同上 |
| 半变身自走棋 | 49.07%（54 块 / 108 场，17.73%–80.42%） | 同上 |

`network-v2` 约 48.1%（标准）/61.1%（半变身，27 块），`search-v2` 约 51.9%/46.3%。后续方向是改进局面价值与训练质量，再在独立种子上标定。

本修订版已吸收两轮评审意见，关键调整：
- 训练保持 `gamma=1` 的原有胜负目标，`0.99` 只作独立实验；明确终端势函数与价值为 0。
- 最终确认样本量在开跑前固定，评测器新增最小块数门槛，禁止按结果扩样。
- 快速闭环不再要求“2pp 不劣”这类当前样本量必然失败的结论；只判定 `improved / regressed / unresolved`，`unresolved` 允许进入预注册确认。
- 保留被模型和续跑引用的 `source/`、`runtime/`，不再计划清理。
- 射程先复用 `_y14_attack_profile`，再回退到带 `skill_name`/`uid` 的引擎射程接口；威胁分改为“本次行动能消除多少威胁”，击杀奖励按命中概率折算。
- 旧训练兼容模式关闭优势标准化，并增加等价性测试；不再加入 `--value-clip`。
- 改前改后、旧网络新网络一律按相同种子块做配对差与区间；配对工具同时校验基线策略、规则设置、非允许变更的源码摘要和块完整性。

## 已核实的关键事实

- `combat_value`（backend/ai_combat.py:L17-L55）只看血量、普攻期望、魔力、击晕与护盾，忽略行动点、接敌距离；终端返回 ±1000。
- `_enemy_target_score`（backend/ai_tactics.py:L626-L655）的 v2 分数 = 有效伤害 + 击杀奖励 + 残血聚焦 + 远程/辅助 +7；把威胁直接加分会奖励“打不中/零伤害”的目标。
- 候选评分的普攻射程顺序是 `profile = engine._y14_attack_profile(uid)`，非空取 `profile[1]`，否则 `engine._get_attack_range(skill_name=<普攻名>, uid=...)`（backend/ai_tactics.py:L1166-L1169）；`_y14_attack_profile` 委托 `_basic_attack_profile`，覆盖 Y14 阶段/模式与 Y17 武器形态（backend/battle_engine.py:L1661-L1677）。
- `engine._get_attack_range(spell_effect=None, skill_name=None, spell_name=None, uid=None)`（backend/battle_engine.py:L726-L754）是方法版；只传 `uid` 无法选出普攻射程，必须先用 `engine._get_attack_skill(uid, char)`（L5751 起）取普攻名，或传法术效果。
- `promotion_passed` 目前只要求独立块数 ≥20（scripts/analysis/evaluate_ai_v2.py:L297-L303）；`--blocks` 是按规则集的种子块数（L463-L487）；`--resume-eval` 比较完整 manifest，改 `--blocks` 会被拒绝（L517-L525）。
- `run_in_snapshot` 依赖输出目录的 `source/` 与 `runtime/settings.json`（backend/ai_snapshot.py:L11-L26）；修改 backend 后旧模型会被 `engine_fingerprint` 拒绝，这是预期行为。
- 训练当前用 `advantages = 终端回报 - old_value`，无折扣、无 GAE、无中间奖励（scripts/train_ai_v2.py:L200-L245）。

## 实验协议（先固定，后运行）

### A. 方向性 A/B（本轮主实验）
- 赛程：`--blocks 300`，每规则 300 个种子块（每块镜像两场），种子段 `930000`。
- 改前：用冻结源码目录中的评测脚本重跑同一赛程，输出到 `.tmpwork/ai-eval/g2-before-*`，不修改旧结果目录。
- 改后：用当前源码跑同一种子段到 `.tmpwork/ai-eval/g2-after-*`。
- 使用新增的配对工具按 `(ruleset, seed)` 计算逐块差与经验 Bernstein 区间；分层的块数只有约 11 个，仅标记“待复查”，不作任何回退依据。

**样本量现实（必须先承认）**：当前 `bounded_interval` 在 n=300、配对差全为 0 时区间约 `[-6.84pp, +6.84pp]`；n=120 时约 `[-17.18pp, +17.18pp]`。因此：
- 快速闭环**不认证**“2pp 不劣”或任何窄区间非劣性；这类认证需要另行预注册更大的样本量或经过论证的更紧区间方法，不能靠降低置信度或截取观测范围实现。
- 方向性判定只用配对差的符号与区间位置：
  - `improved`：区间下界 > 0；
  - `regressed`：区间上界 < 0；
  - `unresolved`：其余情况。
- 决策规则：`regressed` 时回退对应阶段；`improved` 或 `unresolved` 且点估计 ≥ 0 时允许进入预注册确认；点估计 < 0 且 `unresolved` 时不进入确认，也不宣称改进。
- 分层的少量块只用于提示复查位置，不参与回退或发布判定。

### B. 最终确认（仅当 A 通过后启动）
- 启动前把赛程写入 `.tmpwork/ai-eval/g2-confirm-protocol.json`（种子段 `950000`、块数、门槛、评测源码指纹），随后启动。
- 固定样本量：自走棋两规则各 1200 块，经典 600 块；评测器传 `--promotion-min-blocks 1200` 或 `600`。按现有速度预计合计约 45 分钟，属于一次性确认成本。
- 运行期间只监控进程是否报错/退出，不读取 block 胜率；不因中途结果扩样、缩样或换种子。
- 若确认未过门槛，结论写“未认证”，不追加第二批；后续要用新种子重新预注册，而不是在同一批上续跑。

### C. 训练 A/B
- 在新源码下用同一训练种子、同一局数分别训练两套模型：旧目标（`--gamma 1 --gae-lambda 1 --shaping-mode none --shaping-scale 0 --advantage-norm none`）与新目标（`--gamma 1 --gae-lambda 0.95 --shaping-mode potential --shaping-scale 0.05 --advantage-norm batch`）。
- 两套模型都只在新源码下评测，避免旧模型被新 `engine_fingerprint` 拒绝；归档的旧网络只作历史参考，不参与验收比较。
- 评测赛程固定 120 块、种子段 `930000`，均以 `legacy` 为基线；再用 `heuristic-v2` 作次要对照。
- 训练 A/B 沿用同一套 `improved / regressed / unresolved` 判定，不要求 120 块的区间下界 > -2pp；`unresolved` 只说明“本轮不能证明训练升级更好或更差”，不据此回退，也不宣称提升。

## 决策与假设

- 目标仍是“角色策略强度 + 训练质量”，不处理运营曲线；不替换排位默认策略，不安装权重。
- 训练默认 `gamma=1`，保持原胜负目标；`0.99` 只作为显式实验参数。
- 所有新评分项只在 `heuristic-v2`/`search-v2`/`network-v2` 分支生效，`legacy` 的候选分数与行为保持不变，保证改前基线可配对。
- 阶段 1 的威胁分不引入“控制成功概率”这一需要逐动作解析的复杂项；控制能力只作为目标固有威胁的一部分计入，避免改动过深。
- 最终确认是单独的预注册研究；方向性 A/B 只用于筛选是否值得进入确认，不直接宣称发布通过。

## 阶段 1：目标选择评分（backend/ai_tactics.py）

只改 `_enemy_target_score()` 的 v2 分支与默认权重，不改 `legal_actions` 排序。

1. 新增 `_enemy_threat(engine, uid)`：估算目标每回合的威胁，单位为“等效生命输出”：
   - 普攻：复用 `_get_attack_skill` + `avg_damage`，并按现有 buff 折算；
   - 治疗：法术效果中 `type in (3,18,19)` 或 `回复hp` 的期望回复；
   - 控制：目标带硬控/关键区域技能时加 `cc_threat_weight`。
   - 只读、期望值、禁止掷骰；在 `_decide_tactical_heuristic` 开头清空 `engine._ai_threat_cache`，按 `(uid, target_uid)` 缓存一次决策。
2. 威胁分改为“本次行动消除的威胁”：
   - `p = hit_probability`；
   - 致命：`removed = p * threat`；
   - 非致命：`removed = p * min(1, effective_damage / max(1, hp)) * threat`；
   - 最终加 `threat_weight * removed`，单项封顶 30；零伤害或低命中时自然接近 0。
3. 击杀优先：`effective >= hp` 时加 `p * lethal_bonus`（默认 60，仅 v2）；击杀远程/辅助再额外加 `p * support_kill_bonus`（默认 18）。两项都按命中概率折算，低命中攻击不能白拿击杀奖励。`lethal_bonus` 不参与“单项 ≤30”的封顶，它是独立的一次性奖励；过量伤害已由 `min(effective, hp)` 截断，不再额外扣分。
4. 新增权重键：`threat_weight=0.35`、`lethal_bonus=60`、`support_kill_bonus=18`、`cc_threat_weight=8`、`heal_threat_weight=0.4`，全部加入 `DEFAULT_TACTICS_WEIGHTS`；`load_tactics_weights` 的旧键行为不变。
5. 测试（加入 `dev/tests/test_ai_v2.py`）：
   - 零有效伤害时威胁项为 0，不高于普通低伤害目标；
   - 同一目标高命中致命攻击分数高于非致命大伤害；
   - 低命中致命攻击的击杀奖励按概率缩小，不得压过高命中的有效非致命攻击；
   - 低命中率的威胁项小于高命中率；
   - 同局面两次评分完全相等，且不消费/推进 RNG。

## 阶段 2：战斗局面价值（backend/ai_combat.py）

只改 `combat_value`，为搜索与训练 shaping 提供更合理的信号；不改 `FEATURE_SIZE`、`FEATURE_VERSION`。

1. 行动节奏：对非召唤单位，`power` 乘以 `min(1.0, 0.8 + 0.1*min(2,主动) + 0.05*min(2,附加))`，行动耗尽时威胁下降；召唤物保持原 0.55 缩放。
2. 接敌距离：
   - 普攻射程必须复用候选评分的顺序：`profile = engine._y14_attack_profile(uid)`；`basic = profile[1] if profile else engine._get_attack_range(skill_name=engine._get_attack_skill(uid, char)[0], uid=uid)`。这样 Y14 阶段/模式与 Y17 武器形态的特殊普攻和 `_decide_tactical_heuristic` 使用同一射程。
   - 仅当最近敌方距离 > `basic` 时，才检查可施放且有伤害效果的法术，用 `_spell_offensive_range`（从 ai_tactics 惰性导入）取最大射程；
   - 距离惩罚因子 `max(0.5, 1 - 0.08 * (dist - range))`；若 `dist > range` 且 `engine._can_reach_attack_range(uid, 最近敌方, range)` 为假（被禁锢、移动力不足或障碍不可达），直接取下限 0.5。无坐标/无敌人/召唤物时跳过。
   - 单元内用局部缓存保存最近敌方距离、射程与可达性，避免重复计算；可达性只在超出射程时查询。
3. 尺度：终端仍 ±1000；单位价值增量相对原值封顶 ±30%；`combat_features` 的 `/300` 与 search 阈值不变。
4. 测试：
   - 满血 > 残血、击晕 < 正常、行动耗尽 < 可行动；
   - 远程单位在射程内不衰减，超出射程衰减；
   - 武器切换后 `_get_attack_skill` 的名称变化会反映到射程；
   - Y14 阶段 1/2/3 或模式切换时 `_y14_attack_profile` 的非空射程优先于通用接口；
   - 被禁锢、移动力不足或障碍不可达时因子取 0.5 且不崩溃；无坐标时跳过距离项；
   - 固定节点复现、同局面评分一致性保持通过。

## 阶段 3：训练目标（ai_environment.py、train_ai_v2.py）

1. 势函数：战斗域 `phi = tanh(combat_value(engine, side) / 300)`；运营域 `phi = 0`。在 `collect_episode` 每步记录 `phi`、`next_phi`、`done`。
2. 终端边界：`done=True` 时强制 `next_phi=0`、`next_value=0`；覆盖胜、负、平、规则内超时四种 done。非 done 的 `next_phi` 取转移后的势函数。
3. 奖励与 GAE：
   - `r_shaped = r + shaping_scale * (gamma * next_phi - phi)`；
   - `delta = r_shaped + gamma * next_value - value`；
   - `gae = delta + gamma * lambda * (1-done) * gae_next`；
   - `return = gae + value`。
   - 截断轨迹整条丢弃，不进入训练。
4. 默认值：`gamma=1.0`（保持原胜负目标）、`gae_lambda=0.95`、`shaping_scale=0.05`、`shaping_mode='potential'`、`advantage_norm='batch'`。`gamma=0.99` 只通过显式参数做独立实验，不设为默认。
5. 优势与 PPO：
   - 每轮 rollout 结束后一次性计算全部样本的 `return - old_value`，按 `advantage_norm` 计算一次均值/标准差并冻结；各 epoch 只 shuffle，不重新标准化；
   - critic 做 `MSE(return)`；保留现有 clip、熵项、梯度裁剪；
   - 不新增 `--value-clip`。
6. 旧行为兼容：`--gamma 1 --gae-lambda 1 --shaping-mode none --shaping-scale 0 --advantage-norm none` 应精确复现旧的“终端回报 - old_value”。新增测试：同一模型、同一批样本、同一 minibatch 下，兼容模式与旧公式的 loss 和一次参数更新一致。
7. CLI 新增：`--gamma`、`--gae-lambda`、`--shaping-scale`、`--shaping-mode {potential,none}`、`--advantage-norm {batch,none}`；旧命令不传新参数仍可运行。
8. 训练测试（加入 `dev/tests/test_ai_v2.py` 或训练相关测试）：
   - 构造 3 条轨迹（胜/负/平/超时），断言终端 `next_value=next_phi=0`、GAE 递推、shaping 望远镜求和、截断轨迹被丢弃；
   - 完整兼容参数 `gamma=1, lambda=1, shaping=none, scale=0, advantage_norm=none` 时，两步轨迹的两步 return 都等于终端回报；
   - 仅 `shaping_mode=none` 而 `lambda=0.95, gamma=1` 时，两步轨迹（critic 全 0、终端 1）的 return 应为 `0.95` 与 `1`，用此测试把“关闭 shaping”和“关闭 GAE”区分开；
   - 兼容模式的 loss 与一次参数更新和旧实现一致。

## 阶段 4：评测门槛与配对统计

1. `scripts/analysis/evaluate_ai_v2.py`：
   - 新增 `--promotion-min-blocks`（默认 20，保持旧行为）；`summarize()` 接收该值，`promotion_passed` 使用 `len(complete) >= min_blocks`；
   - manifest 自动记录该参数；`--resume-eval` 的相等校验保留（改变块数或门槛仍拒绝）；
   - 在 `AiStatisticsTests` 增加测试：块数为 100 时 `--promotion-min-blocks 120` 不得通过，120 块且其余条件满足时才通过。
2. 新增只读工具 `scripts/analysis/compare_ai_v2.py`：
   - **配对键与块完整性**：按 `(ruleset, seed)` 配对，要求两侧 `size/preset/stars` 相同、每个块 `score` 非空且 `truncated=false`；缺失或不兼容的块列入 `unmatched`/`invalid` 并排除，不补零、不静默配对。
   - **对照内容校验**：比较两个 manifest 的 `method/version/kind/domain/baseline`、`ruleset`、`seed`、`blocks`、`mode`、`search_ms`、`search_nodes`；基线模型存在时比较其 sha256，基线策略名称必须相同。`runtime/settings.json` 比较时排除 `combat_settings.READONLY` 与所有绝对路径值（运行目录必然不同），其余战斗/AI 设置必须相等。
   - **旧权重文件**：`source_manifest()` 不记录 `ai_weights.json` 与 `ai_weights_autochess.json`，因此要直接比较两侧冻结快照中的这两个文件摘要；区分“缺失”和“空内容”，任何不一致都判 `incompatible`。
   - **源码允许变更范围**：允许不同的文件仅限 `backend/ai_combat.py`、`backend/ai_tactics.py`、`backend/ai_environment.py`、`scripts/train_ai_v2.py`、`scripts/analysis/evaluate_ai_v2.py`、`scripts/analysis/compare_ai_v2.py`；其余 `manifest.sources` 条目必须完全一致，缺失/新增非允许文件即判 `incompatible`。`engine_fingerprint` 与 `evaluator_sha256` 允许不同，但要在输出中列出。
   - **候选模型**：默认要求两侧候选模型 sha256 相同；训练 A/B 显式传 `--allow-candidate-model-change` 才允许候选模型不同，且仍要求基线模型相同。
   - 复用 `evaluate_ai_v2.bounded_interval(..., bounds=(-1,1))` 计算总体配对差与区间；分层结果标注 `exploratory` 与块数；输出 `improved / regressed / unresolved / incompatible`。
   - 测试：用两份合成 block 数据验证配对键、缺失块排除、允许/禁止的源码变更、区间与方向判定。
3. 不再用“新旧点估计直接相减”作结论；所有改前改后、旧网络新网络的比较都走该工具。

## 阶段 5：快速闭环执行顺序

1. 定向回归：`python scripts/run_tests.py dev.tests.test_ai_v2 -v`（若模块路径不可用用 `tests.test_ai_v2`）。
2. 改前基线：从 `.tmpwork/ai-v2-verified/combat-deterministic/source/scripts/analysis/evaluate_ai_v2.py` 以 300 块、种子 930000 跑到 `.tmpwork/ai-eval/g2-before-heuristic`；classic 同理。保留其 `source/`。
3. 阶段 1 改后 A/B：300 块，跑 `g2-after-s1`；用 `compare_ai_v2.py` 与改前配对。通过标准见协议 A。
4. 阶段 2 改后 A/B：在阶段 1 基础上 300 块 `g2-after-s2`；与阶段 1 配对，确认不回退。
5. 训练 A/B：用 `.tmpwork/ai-venv/Scripts/python.exe` 跑两套 4 轮 × 6 局小训练（约 5–8 分钟/套），再各跑 120 块网络评测；用配对工具比较新目标 vs 旧目标，不用旧 heuristic 点估计作网络验收。
6. 最终确认：仅当 A 通过，按协议 B 预注册并跑到结束；`--promotion-min-blocks` 与固定块数一致。
7. 最终全量：`python scripts/run_tests.py`（约 9 分钟）。

## 验收与结论口径

| 项目 | 判定 |
| --- | --- |
| 阶段内部 | 任一步出现 `unresolved` 都允许继续收集证据；只有 `regressed` 才回退。阶段 1 的 `unresolved` 不再单独要求点估计 ≥ 0 |
| 阶段 2 | 相对阶段 1 不得 `regressed`；`improved`/`unresolved` 均可继续，且方向性测试全过 |
| 训练 | 小训练完整无截断；新旧目标的配对结果不得 `regressed`；`unresolved` 只记录“本轮证据不足”，不宣称提升 |
| 进入最终确认 | 统一使用“最终候选 vs 改前基线”的同一种子配对结果：不得 `regressed`，且至少一个规则点估计 ≥ 0；不再混用阶段内结果 |
| 最终确认 | 固定块数、固定门槛；未过则写“未认证”，不扩样 |
| 回归 | `test_ai_v2` 与全量测试通过；固定节点复现、同局面评分一致、动作只扣一次不破坏 |

不使用“2pp 不劣”作为本轮通过条件；该结论需要单独预注册更大样本或更紧区间方法。任何 `unresolved` 都不得写成“已证明不劣”。

## 文档与产物

- 更新 `docs/AI_V2_VALIDATION.md`：新增“续作与协议”小节，先写预注册赛程/门槛，结束后追加结果；明确未认证项与失败方向。
- 更新 `docs/AI_V2.md`：新训练参数（gamma/lambda/shaping/advantage-norm）、终端边界、种子段、评测门槛参数与配对工具用法。
- **保留** 所有被引用的 `.tmpwork/ai-v2-verified/*/source`、`runtime`、`manifest.json`、`model.json`、`training.json`、`block-*.json`、`report.json`；本轮不删除 `source/`。
- 只清理临时调参脚本；如空间紧张，整目录压缩归档而不是删除。不新建其他 md。

## 风险与回退

- 确定性：威胁/距离/势函数均为纯期望值，禁止掷骰；每阶段先跑固定节点与同局面一致性测试。
- 性能：威胁缓存、距离项按需计算；300 块报告的 P50/P95 相对改前恶化 >50% 时先降权重/缓存，再决定是否保留。
- 指纹：修改 backend 会导致旧模型被拒；本轮不安装权重，排位默认和旧存档不变。
- 统计：小样本分层只作复查线索；300 块的配对区间在零差时仍约 ±6.84pp，120 块约 ±17.18pp，因此本轮不宣称窄区间非劣；最终结论只认预注册赛程与配对区间。
- 回退：阶段 1 按新增权重键逐项回退；阶段 2 回退 `combat_value` 增量；阶段 3 用兼容参数复现旧训练；不删除旧冻结快照。
