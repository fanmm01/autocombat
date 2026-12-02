const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  REPO_ROOT,
  launchBrowser,
  startFlaskServer,
  installAudioSpy,
  waitForAudioSpyIdle,
  assertCleanRuntime,
  ensurePrepReadyForCombat,
} = require('./helpers/web_harness.cjs');
const { bootMiniGameDistInPage } = require('./helpers/wx_mock.cjs');

async function runTest(id, name, fn) {
  const start = Date.now();
  try {
    const details = (await fn()) || {};
    if (details && details.__skipped) {
      return {
        id,
        name,
        ok: true,
        status: 'SKIPPED',
        durationMs: Date.now() - start,
        errors: [],
        details: { reason: details.reason },
      };
    }
    return { id, name, ok: true, status: 'PASS', durationMs: Date.now() - start, errors: [], details };
  } catch (err) {
    return {
      id,
      name,
      ok: false,
      status: 'FAIL',
      durationMs: Date.now() - start,
      errors: [err?.message || String(err)],
      details: {},
    };
  }
}

async function run({ baseUrl, withWechatide = false, reportDir } = {}) {
  const tests = [];
  const server = baseUrl
    ? { baseUrl, owned: false, stop: async () => {} }
    : await startFlaskServer({ repoRoot: REPO_ROOT });
  const browser = await launchBrowser({ headless: true });

  try {
    const urlBase = server.baseUrl;

    // T4.1: Web Full Cross-Realm End-to-End User Journey
    tests.push(
      await runTest(
        'T4.1',
        'Web Journey: Classic Home -> Library -> Settings -> AutoChess Lobby -> PvE Prep -> Combat -> Classic',
        async () => {
          const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
          const page = await ctx.newPage();
          const collector = await installAudioSpy(page);
          try {
            await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
            await page.locator('.nav-stack').waitFor({ timeout: 15000 });

            await page.locator('.nav-item', { hasText: '角色图鉴' }).click();
            await page.waitForTimeout(250);
            await page.locator('.nav-item', { hasText: '设置' }).click();
            await page.waitForTimeout(250);
            const settingsText = await page.locator('main, .page, body').first().innerText();
            assert.match(settingsText, /背景音乐|BGM/i);

            await page.locator('button.classic-ac-switch').click();
            await page.locator('.ac-page-lobby').waitFor({ timeout: 15000 });
            await page.locator('button.ac-pve-start-btn').click();
            await page.locator('.ac-page-playing').waitFor({ timeout: 20000 });
            await page.getByRole('button', { name: /刷新商店|免费刷新/ }).click();
            await page.waitForTimeout(200);

            const startBtn = await ensurePrepReadyForCombat(page);
            await startBtn.click();
            await page.waitForTimeout(400);

            await page.locator('button.ac-mode-switch').click();
            await page.locator('.nav-stack').waitFor({ timeout: 15000 });
            await page.waitForTimeout(250);

            const journeySummary = await page.evaluate(() => ({
              bgmPlays: window.__audioEvents.filter((e) => e.op === 'play' && e.src.includes('/bgm/')).length,
              sfxPlays: window.__audioEvents.filter(
                (e) => e.op === 'play' && e.src.includes('autochess-audio') && !e.src.includes('/bgm/')
              ).length,
              audioResponseCount: window.__audioElements.length,
            }));
            assert.ok(journeySummary.bgmPlays >= 1, 'Expected BGM plays during cross-realm journey');
            assert.ok(journeySummary.sfxPlays >= 2, 'Expected menu/shop SFX plays during cross-realm journey');
            await waitForAudioSpyIdle(collector);
            assertCleanRuntime(collector);
            return journeySummary;
          } finally {
            await ctx.close();
          }
        }
      )
    );

    // T4.2: MiniGame Full 4-Scene Journey on dist/game.js
    tests.push(
      await runTest(
        'T4.2',
        'MiniGame Journey: Lobby -> Wiki/Settings -> Rooms -> Match Prep/Combat -> Classic -> Hide/Show -> Lobby',
        async () => {
          const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
          const page = await ctx.newPage();
          try {
            const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT);
            const waitLabel = (label) =>
              page.waitForFunction(
                (lbl) => Boolean(window.__wxMock?.state?.mainCanvasSpy?.findText(lbl)),
                label,
                { timeout: 5000 }
              );
            await waitLabel('百科图鉴');
            await page.evaluate(() => window.__wxMock.tapText('百科图鉴'));
            await waitLabel('✕');
            await page.evaluate(() => window.__wxMock.tapText('✕'));
            await page.waitForTimeout(150);

            await page.evaluate(() => window.__wxMock.tapText('⚙'));
            await waitLabel('完成');
            await page.evaluate(() => window.__wxMock.tapText('完成'));
            await page.waitForTimeout(150);

            await waitLabel('星序棋盘 · 常态局');
            await page.evaluate(() => window.__wxMock.tapText('星序棋盘 · 常态局'));
            await waitLabel('好友联机开黑');
            await page.evaluate(() => window.__wxMock.tapText('好友联机开黑'));
            await waitLabel('← 返回大厅');
            await page.evaluate(() => window.__wxMock.tapText('← 返回大厅'));
            await waitLabel('常态演习局');

            await page.evaluate(() => window.__wxMock.tapText('常态演习局'));
            await waitLabel('4 人局');
            await page.evaluate(() => window.__wxMock.tapText('4 人局'));
            await waitLabel('开启 4 人演习');
            await page.evaluate(() => window.__wxMock.tapText('开启 4 人演习'));
            await waitLabel('开始战斗');
            await page.evaluate(() => window.__wxMock.tapText('开始战斗'));
            await page.waitForFunction(
              () => {
                const s = window.__wxMock?.state?.mainCanvasSpy;
                return Boolean(s && !s.findText('开始战斗') && s.findText('← 大厅'));
              },
              null,
              { timeout: 5000 }
            );
            await page.evaluate(() => window.__wxMock.tapText('← 大厅'));
            await waitLabel('← 返回体系');
            await page.evaluate(() => window.__wxMock.tapText('← 返回体系'));
            await waitLabel('经典战术对决');

            await page.evaluate(() => window.__wxMock.tapText('经典战术对决'));
            await waitLabel('← 返回体系');
            await waitLabel('手动对决');
            await page.evaluate(() => window.__wxMock.tapText('自由对战'));
            await waitLabel('← 大厅');
            await page.evaluate(() => window.__wxMock.emitHide());
            await page.waitForTimeout(120);
            await page.evaluate(() => window.__wxMock.emitShow());
            await waitLabel('← 大厅');
            await page.evaluate(() => window.__wxMock.tapText('← 大厅'));
            await waitLabel('星序自走棋');

            const spy = await page.evaluate(() => {
              const s = window.__wxMock.state.mainCanvasSpy;
              const bgm = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
              return {
                frames: s.frameCount,
                depth: s.depth,
                underflows: s.underflows,
                bgmSrc: bgm?.src || '',
                bgmPlayCount: bgm?.playCount || 0,
                lobbyRendered: Boolean(s.findText('星序自走棋')),
              };
            });
            assert.deepEqual(errors, []);
            assert.equal(spy.underflows, 0);
            assert.equal(spy.depth, 0);
            assert.equal(spy.lobbyRendered, true);
            assert.ok(spy.bgmPlayCount >= 1, 'Expected MiniGame BGM playback during 4-scene journey');
            return spy;
          } finally {
            await ctx.close();
          }
        }
      )
    );

    // T4.3: Responsive Desktop (1280x720) & Mobile Landscape (844x390) Integrity
    tests.push(
      await runTest(
        'T4.3',
        'Web Responsive: Desktop (1280x720) & Mobile Landscape (844x390) zero overflow & audio controls',
        async () => {
          const results = [];
          for (const vp of [
            { name: 'desktop', width: 1280, height: 720, hasTouch: false, expectMobileLandscape: false },
            { name: 'mobile-landscape', width: 844, height: 390, hasTouch: true, expectMobileLandscape: true },
          ]) {
            const ctx = await browser.newContext({
              viewport: { width: vp.width, height: vp.height },
              hasTouch: vp.hasTouch,
            });
            const page = await ctx.newPage();
            const collector = await installAudioSpy(page);
            try {
              await page.goto(`${urlBase}/ui/autochess`, { waitUntil: 'domcontentloaded' });
              await page.locator('.ac-page-lobby').waitFor({ timeout: 15000 });
              const layout = await page.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                clientWidth: document.documentElement.clientWidth,
                mobileAttr: document.querySelector('.ac-shell')?.getAttribute('data-ac-mobile-landscape') || '',
              }));
              assert.ok(
                layout.scrollWidth <= layout.clientWidth + 2,
                `${vp.name} horizontal overflow: scrollWidth=${layout.scrollWidth} > clientWidth=${layout.clientWidth}`
              );
              if (vp.expectMobileLandscape) {
                assert.equal(layout.mobileAttr, 'true');
              }
              await waitForAudioSpyIdle(collector);
              assertCleanRuntime(collector);
              results.push({ viewport: vp.name, ...layout });
            } finally {
              await ctx.close();
            }
          }
          return { viewports: results };
        }
      )
    );

    // T4.4: Regression Coexistence (mode-separation + minigame-motion + minigame-classic-playback)
    tests.push(
      await runTest(
        'T4.4',
        'Regression Coexistence: mode-separation, minigame-motion & minigame-classic-playback pass',
        async () => {
          const testFiles = [
            path.join(REPO_ROOT, 'dev/frontend-tests/mode-separation.test.cjs'),
            path.join(REPO_ROOT, 'dev/frontend-tests/minigame-motion.test.cjs'),
            path.join(REPO_ROOT, 'dev/frontend-tests/minigame-classic-playback.test.cjs'),
          ];
          const env = {
            ...process.env,
            NODE_PATH: [path.join(REPO_ROOT, 'frontend/node_modules'), process.env.NODE_PATH]
              .filter(Boolean)
              .join(path.delimiter),
          };
          const proc = spawnSync(process.execPath, ['--test', ...testFiles], {
            cwd: path.join(REPO_ROOT, 'frontend'),
            env,
            encoding: 'utf8',
          });
          assert.equal(
            proc.status,
            0,
            `Regression suite failed (rc=${proc.status}):\n${proc.stdout}\n${proc.stderr}`
          );
          return { filesChecked: testFiles.length };
        }
      )
    );

    // T4.5: Optional WeChat DevTools (wechatide) Simulator Live Boot & Console Check
    tests.push(
      await runTest(
        'T4.5',
        'Optional WeChat DevTools (wechatide) Simulator Boot & Console Audit',
        async () => {
          if (!withWechatide) {
            return { __skipped: true, reason: '--with-wechatide not specified' };
          }
          const isWin = process.platform === 'win32';
          const statusProc = spawnSync(
            isWin ? 'cmd.exe' : 'wechatide',
            isWin
              ? ['/c', 'wechatide', '-c', 'Antigravity', 'check_wechatide_status', '--skill-version', '0.3.11']
              : ['-c', 'Antigravity', 'check_wechatide_status', '--skill-version', '0.3.11'],
            { cwd: REPO_ROOT, encoding: 'utf8', timeout: 20000 }
          );
          if (statusProc.status !== 0) {
            return {
              __skipped: true,
              reason: `wechatide CLI unavailable (rc=${statusProc.status}): ${(statusProc.stderr || statusProc.stdout || '').trim()}`,
            };
          }
          let statusJson = {};
          try {
            statusJson = JSON.parse(statusProc.stdout);
          } catch {
            return { __skipped: true, reason: 'Non-JSON response from check_wechatide_status' };
          }
          const res = statusJson.result || {};
          if (!statusJson.ok || res.loginExpired || res.versionRelation === 'agent_behind') {
            return {
              __skipped: true,
              reason: `wechatide not ready (ok=${statusJson.ok}, loginExpired=${res.loginExpired}, versionRelation=${res.versionRelation})`,
            };
          }

          const mgDir = path.join(REPO_ROOT, 'minigame');
          const runIde = (args) =>
            spawnSync(
              isWin ? 'cmd.exe' : 'wechatide',
              isWin ? ['/c', 'wechatide', '-c', 'Antigravity', ...args] : ['-c', 'Antigravity', ...args],
              { cwd: REPO_ROOT, encoding: 'utf8', timeout: 60000 }
            );

          const openRes = runIde(['open_project_window', '--project', mgDir]);
          assert.equal(openRes.status, 0, `open_project_window failed: ${openRes.stderr || openRes.stdout}`);
          const refRes = runIde(['simulator_refresh', '--project', mgDir]);
          assert.equal(refRes.status, 0, `simulator_refresh failed: ${refRes.stderr || refRes.stdout}`);

          if (reportDir) {
            fs.mkdirSync(reportDir, { recursive: true });
            const shotPath = path.join(reportDir, 'wechatide-simulator.png');
            runIde(['simulator_screenshot', '--project', mgDir, '--path', shotPath]);
          }
          const conRes = runIde(['get_simulator_console', '--project', mgDir, '--command', 'grep -i error']);
          assert.equal(conRes.status, 0, `get_simulator_console failed: ${conRes.stderr || conRes.stdout}`);
          const rawStdout = String(conRes.stdout || '').trim();
          let matchedErrorLines = [];
          if (rawStdout) {
            try {
              const parsed = JSON.parse(rawStdout);
              assert.notEqual(parsed.ok, false, `get_simulator_console ok=false: ${rawStdout}`);
              const resObj = parsed.result ?? parsed;
              if (Array.isArray(resObj)) {
                matchedErrorLines = resObj.map((x) => String(x).trim()).filter(Boolean);
              } else if (Array.isArray(resObj?.lines)) {
                matchedErrorLines = resObj.lines.map((x) => String(x).trim()).filter(Boolean);
              } else if (
                typeof resObj?.output === 'string' ||
                typeof resObj?.stdout === 'string' ||
                typeof resObj?.content === 'string'
              ) {
                const txt = String(resObj.output ?? resObj.stdout ?? resObj.content ?? '');
                matchedErrorLines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
              } else if (typeof resObj === 'string') {
                matchedErrorLines = resObj.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
              }
            } catch {
              matchedErrorLines = rawStdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            }
          }
          assert.deepEqual(
            matchedErrorLines,
            [],
            `Simulator console reported error line(s): ${JSON.stringify(matchedErrorLines)}`
          );
          return { consoleOutput: rawStdout.slice(0, 500), matchedErrorLines };
        }
      )
    );
  } finally {
    await browser.close();
    await server.stop();
  }

  const failed = tests.filter((t) => !t.ok).length;
  const passed = tests.filter((t) => t.status === 'PASS').length;
  const skipped = tests.filter((t) => t.status === 'SKIPPED').length;
  return {
    tier: 4,
    suite: 'journeys',
    passed,
    failed,
    skipped,
    total: tests.length,
    ok: failed === 0,
    tests,
  };
}

if (require.main === module) {
  run({ withWechatide: process.argv.includes('--with-wechatide') })
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
      process.exitCode = res.ok ? 0 : 1;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = { run };
