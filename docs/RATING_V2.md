# 强度评测 v2

当前经典与自走棋入口默认使用 [v3](RATING_V3.md)，`--v2` 显式保留本页方法；直接运行 `rating_v2.py` 也保持原行为。原始综合公式仍可通过 `--legacy` 执行。历史不同公式分数不能直接比较。v3 不修改本评测器及既有结果。

## 主分的含义

在相同队友、对手、地图、随机种子和站位生成规则下，仅替换候选角色，分别测量团队结果。胜、平、负记为 1、0.5、0；每种候选都镜像换边，并使用多个战斗种子。对照差 `delta` 是候选团队结果减去参考角色团队结果。

主分为 `50 + 50 × E(delta)`，范围 0–100；50 表示在本参考分布中没有平均替换优势。贡献差另以百分点显示。它不是胜率，不代表任意阵容的绝对战力。实际参战胜率、伤害、治疗、承伤、护盾、击杀、存活和超时率独立报告，不混入主分。

每个独立块随机打乱角色，组成环形替换对照。每个角色在每一分层中出现两次，背景阵容排除本组两个候选，避免重复角色。经典模式的 2v2、3v3 等权构成主分，1v1 单列。自走棋按四张地图与 2／3／5 人阵容等权分层，1／2／3 星分别评分；标准与半变身使用完全相同的背景和种子。

主分衡量角色在当前 AI、阵容分布与规则下的平均团队贡献。克制、协同和地图分项仍应查看 JSON；单个排序不能完整描述角色定位。附加的团队 Bradley–Terry 系数及留出组 Brier 误差只作为模型诊断，不参与主分。

## 区间与停止条件

镜像、重复种子和同一角色在环中的两次比较都折叠到“独立块 × 地图 × 人数”，不当作独立样本。采用有界均值的经验 Bernstein 区间，并按角色、星级、分层和观察次数分配错误概率。它允许按精度停止，但较为保守；区间重叠时不会宣布可靠高低，也不会自动给出“超模”结论。Bootstrap 仅为诊断，不控制停止。

每个分层至少有两个完整角色对照块，才输出正式主分。中断、失败和未完成的对照不会补成零分；原始结果保留以供续跑。预算截断可能影响完成样本分布，因此短跑主要检查执行链路，平衡结论应优先使用完整预先指定赛程。超时按引擎结果计分，同时给出不含超时组的敏感性诊断。

升级收益使用固定二星背景直接比较 1→2、2→3，每块轮换一个地图／人数层；完整覆盖各层后等权汇总并显示区间。单挑也按完整环中角色的两次比较折叠到独立块。费用、静态成型费用 `cost × 3^(star−1)`、同费组诊断与点估计前沿独立呈现；没有将战力除以金币，也没有把静态费用等同于抽卡概率或完整运营价值。

## 运行与续跑

```powershell
# 全部三套模式：约 20 分钟／1 小时／10 小时
python scripts/analysis/rating_v2.py --profile quick --output archive/artifacts/v2-quick
python scripts/analysis/rating_v2.py --profile standard --output archive/artifacts/v2-standard
python scripts/analysis/rating_v2.py --profile full --output archive/artifacts/v2-full

# 以约五小时为一个评测单位；按时间结束，保留在途组
python scripts/analysis/rating_v2.py --profile full --budget-minutes 300 --workers 8 --output archive/artifacts/v2-5h

# 自定义：最长 90 分钟，争取贡献区间半宽 5 个百分点
python scripts/analysis/rating_v2.py --profile custom --budget-minutes 90 --target-half-width 5 --workers 8 --output archive/artifacts/v2-custom

# 同版本续跑，增加 60 分钟；无需更换参考池
python scripts/analysis/rating_v2.py --resume --budget-minutes 60 --output archive/artifacts/v2-custom

# 只运行经典；自走棋旧入口默认运行两套规则，可用 --ruleset standard 筛选
python scripts/analysis/classic_balance_rating.py --profile quick --output archive/artifacts/classic-v2
python scripts/analysis/autochess_power_rating.py --profile quick --output archive/artifacts/autochess-v2
```

`--focus Y5,Y8` 只调度与关注角色有关的对照并检查其精度，不缩小参考池。`--seed` 固定调度，`--repeats` 控制组内战斗种子数；它增加组内稳定性，不增加独立块数量。自定义档达到目标精度或时间预算时停止；其他档主要按预算停止。预留约 5% 时间生成报告，已开始的组会完成，因此实际耗时可能超出预算。

输出目录包含 manifest、后端源码／权重快照、逐组结果及 Markdown／JSON 报告。运行进程使用自己的源码快照与临时状态，不连接现有对局。续跑严格核对源码、方法、角色数据、权重、费用、设置和赛程；不兼容时拒绝。输出不含管理员或插件密钥。

工作进程先导入战斗模块，再为每场设置种子，避免模块级初始化消耗首场随机流。此初始化修正改变了分析程序哈希，旧运行不能直接续跑到新程序；需保留原评测器或使用独立输出目录。对历史结果重放时，应固定 `PYTHONHASHSEED=0`，同时检查冷启动、调度顺序和进程数。

## 复用赛程和跨版本比较

```powershell
# 在基线版本导出两个完整块的固定赛程；按预算运行，可继续续跑直至完成
python scripts/analysis/rating_v2.py --schedule-out archive/artifacts/fixtures.json --schedule-blocks 2 --profile full --output archive/artifacts/before

# 切换到候选代码后使用同一赛程，输出到另一个目录
python scripts/analysis/rating_v2.py --schedule-in archive/artifacts/fixtures.json --profile full --output archive/artifacts/after

python scripts/analysis/compare_rating_v2.py --baseline archive/artifacts/before --candidate archive/artifacts/after --out-json archive/artifacts/change.json --out-md archive/artifacts/change.md
```

赛程导入允许源码、权重、费用和设置改变，要求方法、调度种子、重复数、角色池、分层及分析程序一致，并重新校验每个任务。比较仅使用两边共同完成、背景与种子完全相同的组，再按配对独立块计算贡献变化区间；未配对组单列。这里测量的是相对各自版本参考角色池的贡献变化；若整个角色池一起变强，不能据此宣称其绝对战力没有变化。

```powershell
# 同版本多目录聚合：去重，拒绝不同版本或同任务不同结果
python scripts/analysis/aggregate_classic_balance.py --v2-dir archive/artifacts/run-a archive/artifacts/run-b --out-md archive/artifacts/merged.md --out-json archive/artifacts/merged.json

# 仅重算经济分项，沿用原战斗结果；报告会明确标注
python scripts/analysis/rating_v2.py --reprice-from archive/artifacts/before --output archive/artifacts/repriced
```

20 分钟试跑是可运行性与吞吐证据，不保证所有角色达到目标精度；1 小时和 10 小时档也不承诺在任意硬件上得到窄区间。先看独立块、覆盖度、超时和区间，再决定是否增加样本或开展特定协同／克制实验。
