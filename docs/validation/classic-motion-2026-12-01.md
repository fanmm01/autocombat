# 小游戏经典战斗演出验证（2026-12-01）

## 交付行为

- 经典模式分别保存服务端最新状态和演出状态，按事件 ID 播放长轮询及操作响应中的所有事件；重叠响应去重，缺失前序事件从房间历史恢复。历史仍不完整、超过 8 个事件或压缩后延迟超过 1.5 秒时同步最新战况。
- 逐步展示移动、攻击、多段命中、反应、伤害／治疗、护盾、资源、吟唱／释放、道具、召唤、保护、变身、濒死、阵亡、复活、领域、夕阳及回合切换。保留 38 个技能映射。
- 手动操作交接最多 800ms，结算收尾最多 1 秒，均使用真实时间计时。暂停、倍速、设置及退出不受演出锁定影响。
- 两种小游戏模式共享独立的 Canvas 增强模块：移动残影、蓄力、弹道拖尾、局部冲击、粒子、受击形变和关键时刻最多 50ms 的演出停顿。流畅档减少装饰并关闭停顿；极简档保留信息反馈；4 倍速关闭停顿。
- 特效裁剪到棋盘，绘制顺序为棋子、技能形状、战术标签、飘字。经典模式大型召唤物按 2×2 占地显示及响应触摸。
- 小游戏不加载或播放 `cast`、`hit`、`summon` 音效，战斗操作点击静音；保留备战、菜单、开场和结算。开场复用 `augment` 音色，加入进行中的对局和恢复前台不补播。既有声音、震动和闪光设置保留；首次设置默认轻震开启、闪光关闭。
- 网页运行逻辑保持原样；共享类型仅补充后端已经发送的 `impact` 与 `crit`。

## 已通过

| 检查 | 结果 |
|---|---|
| 播放、生命周期、音频、拖拽及场景回归 | 40 项通过，包含新增 14 项经典小游戏检查 |
| 后端动效协议、38 个技能真实事件、经典对局回归 | 21 项通过 |
| 小游戏 TypeScript 与 Vite 构建 | 通过 |
| 网页 TypeScript 与 Vite 构建 | 通过；仍有既有的依赖指令及大包提示 |
| 经典与自走棋 Canvas 矩阵 | 两种模式 × 三档画质 × 1／2／4 倍速，共 18 组；每组顺序播放 11 个事件 |
| 小游戏技能 Canvas 检查 | 38 个技能映射均实际进入经典场景并绘制 |
| 既有小游戏 Canvas 检查 | 路径／飞行、元素、生命与护盾、合星拖拽出售、回合与排位结算五类场景通过 |
| 网页经典浏览器回归 | SSE 移动、历史回顾、减少动态效果、4 倍速 3v3 及房间清理通过 |
| 网页自走棋浏览器回归 | 12 帧有序播放、每次预取 4 帧、Canvas/SVG 共存、设置持久化、减少动态效果及运行错误检查通过 |

Canvas 矩阵使用真实 Edge Canvas 和实际小游戏场景，微信网络、音频及触摸桥接由测试替身提供。矩阵检查没有逐动作音频调用，画质粒子上限符合 160／64／0，离开场景后没有残留动态提示。它不代表微信真机性能验收。

## 本地证据与复现

```powershell
node --test dev/frontend-tests/combat-playback.test.cjs dev/frontend-tests/minigame-motion.test.cjs dev/frontend-tests/classic-playback.test.cjs dev/frontend-tests/minigame-classic-playback.test.cjs
python scripts/testing/run_tests.py tests.test_autochess_motion tests.test_autochess_signatures tests.test_classic_play -q
npm run build --prefix minigame
npm run build:app --prefix frontend
node dev/frontend-tests/browser/minigame-classic-motion.cjs
node dev/frontend-tests/browser/minigame-motion.cjs
python scripts/testing/run_browser_tests.py --suite classic-vfx
python scripts/testing/run_browser_tests.py --suite motion
```

新矩阵及演出证据位于 Git 忽略的 `.tmpwork/classic-motion-validation/`：

- `report.json`：模式、画质、倍速、事件顺序、技能、音频及清理检查。
- `classic-combat.webm`：真实经典场景 Canvas 演出录屏。
- `classic-projectile.png`、`classic-summon.png`、`classic-settled.png`：弹道、召唤及收尾截图，已查看并据此调整飘字和角色名称的间距。
- `wechat-lobby.jpg`、`wechat-classic-setup.jpg`：微信模拟器入口及经典编队页面截图。

## 联调与真机待验收

微信开发者工具 0.3.11 门禁通过，模拟器刷新成功，点击经典入口进入了经典页面；当时错误日志过滤无匹配。当前配置连接的服务在经典页面显示“接口不存在”，阻止在线经典对局验证。尝试通过运行时评估接入隔离本机服务时，工具又返回 `APPID_ERROR: Client network socket disconnected before secure TLS connection was established`；隔离服务已停止，没有修改项目连接配置、部署后端或上传小游戏。

因此尚不能确认微信原生战斗全流程、原生音频听感及后台恢复行为。发布前还需使用包含现有经典接口的后端，在一台中低端 Android 和一台 iPhone 上记录微信与基础库版本、标准档平均帧率（目标 ≥50fps）、连续十轮内存趋势、首次触摸、音频中断与前后台恢复。若标准档未达标，应记录流畅档结果。
