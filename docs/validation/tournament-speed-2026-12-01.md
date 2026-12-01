# 锦标赛速度与战斗默认倍速（2026-12-01）

## 行为

- 网页与小游戏复用同一组直接／逐回合操作映射，以及 1／2／4 倍速选项。小游戏锦标赛总览新增选择器，可在运行过程中调整逐回合速度；暂停的逐回合模拟可继续。
- 常规赛沿用网页的并行直接模拟；逐回合模式用于季后赛的选中场次和沙盒余下赛事。直接模拟没有逐回合播放延时，倍速选择控制逐回合展示节奏，不宣称加倍服务器算力。
- 常规赛调度由整批等待改为空闲槽位补位。并发仍受 `PRELIM_WORKERS` 和共享计算队列上限约束，每个槽独占持久子进程，前瞻及未提交结果最多两倍槽数。比赛种子、计算规则及赛果提交顺序保持一致。
- 暂停后停止派发新任务，已派发的原子比赛收尾并按赛程提交；继续模拟从已提交位置开始，避免重复统计。工作进程失败仍交由原有错误处理暂停赛事。
- 新建经典房间的服务端默认速度为 2×；网页和小游戏自走棋的标准／半变身模式默认均为 2×。已有房间和手动选择的 1×／4× 不强制覆盖。

## 检查

- 新增调度测试证明：慢场被挂起时，空闲槽能够接下一场；并发不越界、同一子进程不会重入、提交顺序及种子一致；暂停／继续不重算已提交结果；失败不计入赛果。
- 小游戏 UI 测试覆盖运行中选择 4×、切换逐回合模式后发送网页相同的 `turn_game` 操作、常规赛保持直接模拟、离开页面后的旧响应隔离，以及两种自走棋模式默认 2×。
- 经典接口回归检查新建房间返回速度 2；既有锦标赛启动与退役的 `fast` 参数检查保留。
- Edge Canvas 脚本增加实际触摸选择 4×、逐回合模式及开始选中场次的检查，截图位于 `.tmpwork/classic-ui-validation/tournament-speed-4x.png` 和 `tournament-turn-mode.png`。

```powershell
python scripts/testing/run_tests.py tests.test_tournament_scheduling tests.test_classic_play tests.test_ui_tournaments -q
node --test dev/frontend-tests/minigame-classic-ui.test.cjs dev/frontend-tests/minigame-classic-playback.test.cjs dev/frontend-tests/minigame-motion.test.cjs dev/frontend-tests/combat-playback.test.cjs
node dev/frontend-tests/browser/minigame-classic-ui.cjs
npm run build --prefix minigame
npm run build:app --prefix frontend
```

调度测试使用受控比赛任务验证槽位利用及顺序，不等同于线上赛季耗时基准。本轮没有部署后端或上传小游戏；服务器调度和经典房间默认值需在后端部署后生效。
