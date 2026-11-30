# 自走棋动效续作验证记录（2026-11-30）

本轮承接旧聊天的小游戏与网页动效改造。代码和本地自动化检查已完成；真机性能门槛仍待验收。本轮未部署服务端或上传小游戏。

## 本轮补齐

- 旧响应缺少 `ui_events` 时，两端从同一棋子的星级变化生成基础合星反馈。只确认最终星级，不补造来源棋子和中间合成次序；新协议明确返回空事件列表时不触发兜底。
- 连锁合星的后续来源棋子保留在原位，轮到对应阶段再汇聚；保留棋子不会重复绘制。
- 切换观战目标后，旧操作响应不会覆盖新视图或播放旧视图的操作反馈。
- 切换极简画质时立即释放备战演出对静态棋子的隐藏；网页极简模式保留合星音效。
- 羁绊只在激活档位增加时提示；拖拽回弹从实际松手点开始，出售区高亮采用完整区域边界。

## 已通过的检查

| 检查 | 结果 |
|---|---|
| 播放、合星、触摸、音频生命周期及旧响应测试 | 18 项通过 |
| 动效协议、标准模式、联机、半变身及排位后端回归 | 45 项通过 |
| 小游戏 TypeScript 与 Vite 构建 | 通过；`game.js` 129,087 字节 |
| 网页 TypeScript 与 Vite 构建 | 通过；仍有现有的大包体提示 |
| 网页浏览器动效检查 | 12 帧顺序播放、每次预取 4 帧、Canvas/SVG 共存、设置持久化、减少动态效果、无运行错误 |
| 原生场景浏览器 Canvas 检查 | 5 类场景通过；前 3 类分别检查标准／半变身 × 1／2／4 倍速，共 18 组；帧序列无遗漏 |
| 截图检查 | 已查看路径场景、技能命中、拖拽出售及排位结算画面 |

Canvas 检查直接打包 `MatchScene` 与 `Stage`，使用真实浏览器 Canvas；微信桥接、网络与音频为测试替身。它验证场景渲染与事件衔接，不代表微信真机或线上服务已验收。合星与出售场景以确认的操作事件和落点调用验证，不等同于真机触摸全流程。

复现命令（项目根目录）：

```powershell
node --test dev/frontend-tests/combat-playback.test.cjs dev/frontend-tests/minigame-motion.test.cjs
python scripts/testing/run_tests.py tests.test_autochess_motion tests.test_autochess_mode tests.test_autochess_multiplayer tests.test_autochess_half_hs tests.test_autochess_ranked -q
npm run build --prefix minigame
npm run build:app --prefix frontend
python scripts/testing/run_browser_tests.py --suite motion
node dev/frontend-tests/browser/minigame-motion.cjs
```

录屏需要 Playwright 的 FFmpeg 组件；缺少时运行 `node frontend/node_modules/playwright/cli.js install ffmpeg`。默认使用已安装的 Edge；可用 `UI_BROWSER_CHANNEL` 指定浏览器渠道。

## 本地产物

录屏和截图保存在 Git 忽略的 `.tmpwork/motion-validation/`，再次运行 Canvas 检查可重新生成：

- `path-flight.webm`：逐格路径、飞行、闪现。
- `elements.webm`：11 类元素／技能形态连续播放。
- `health-shield.webm`：护盾、伤害、治疗、阵亡、复活。
- `merge-drag-sell.webm`：两次有序合星、拖拽出售。
- `round-ranked.webm`：回合结算、排位晋升。
- `minigame-motion-report.json`：每组模式、倍速与帧数检查记录。

网页检查截图保存在 `.tmpwork/review-browser-artifacts/motion-browser.png`。

## 尚待完成的发布验收

- 一台中低端 Android 与一台 iPhone 的机型、微信及基础库版本记录。
- 满人口及召唤混战的帧率；标准档目标平均不低于 50fps，未达标时记录流畅档结果。
- 连续十轮的内存趋势、队列、粒子与原生音频句柄观察，以及真机首次触摸、切后台与音频中断检查。
- 部署后确认服务端返回 `motion_protocol: 1`，成功购买返回本次请求的 `ui_events`，并支持指定备战槽位。兼容模式只能提供基础反馈。
