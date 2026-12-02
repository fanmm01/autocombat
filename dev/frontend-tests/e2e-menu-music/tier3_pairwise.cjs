const assert = require('node:assert/strict');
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

async function run({ baseUrl } = {}) {
  const tests = [];
  const server = baseUrl
    ? { baseUrl, owned: false, stop: async () => {} }
    : await startFlaskServer({ repoRoot: REPO_ROOT });
  const browser = await launchBrowser({ headless: true });

  try {
    const urlBase = server.baseUrl;

    // T3.1: Web Realm Switch (Classic <-> AutoChess) + Active BGM Continuity
    tests.push(
      await runTest('T3.1', 'Web Pairwise: Classic <-> AutoChess realm switch preserves single BGM stream', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          await page.locator('.nav-item', { hasText: '战术大厅' }).click();
          await page.waitForTimeout(350);

          await page.locator('button.classic-ac-switch').click();
          await page.locator('.ac-page-lobby').waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);

          await page.locator('button.ac-mode-switch').click();
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);

          const bgmStats = await page.evaluate(() => {
            const bgmEls = window.__audioElements.filter((el) =>
              (el.currentSrc || el.src || '').includes('/bgm/')
            );
            const active = bgmEls.filter((el) => !el.paused);
            const plays = window.__audioEvents.filter(
              (e) => e.op === 'play' && e.src.includes('/bgm/')
            );
            return { totalBgmElements: bgmEls.length, activeCount: active.length, playEvents: plays.length };
          });
          assert.ok(bgmStats.playEvents >= 1, 'Expected BGM playback to start during session');
          assert.ok(bgmStats.activeCount <= 1, `Overlapping BGM elements detected: ${bgmStats.activeCount}`);
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return bgmStats;
        } finally {
          await ctx.close();
        }
      })
    );

    // T3.2: Web Auto-Scene BGM Switching across Classic + AutoChess scenes
    tests.push(
      await runTest('T3.2', 'Web Pairwise: Auto-scene BGM switches across home -> library -> setup -> lobby -> combat', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          await page.locator('.nav-item', { hasText: '战术大厅' }).click();
          await page.waitForTimeout(300);

          await page.locator('.nav-item', { hasText: '角色图鉴' }).click();
          await page.waitForTimeout(350);

          await page.locator('.nav-item', { hasText: '自由对战' }).click();
          await page.waitForTimeout(350);

          await page.locator('button.classic-ac-switch').click();
          await page.locator('.ac-page-lobby').waitFor({ timeout: 15000 });
          await page.waitForTimeout(350);

          await page.locator('button.ac-pve-start-btn').click();
          await page.locator('.ac-page-playing').waitFor({ timeout: 20000 });
          await page.waitForTimeout(350);

          const startBtn = await ensurePrepReadyForCombat(page);
          await startBtn.click();
          await page.waitForTimeout(450);

          const playedTracks = await page.evaluate(() =>
            window.__audioEvents
              .filter((e) => e.op === 'play' && e.src.includes('/bgm/'))
              .map((e) => e.src.split('/').pop())
          );
          const uniqueTracks = [...new Set(playedTracks)];
          assert.ok(
            uniqueTracks.includes('00_overture.mp3'),
            `Expected 00_overture.mp3 for home/lobby, got ${JSON.stringify(uniqueTracks)}`
          );
          assert.ok(
            uniqueTracks.includes('10_birds_fish_scherzo.mp3'),
            `Expected 10_birds_fish_scherzo.mp3 for library, got ${JSON.stringify(uniqueTracks)}`
          );
          assert.ok(
            uniqueTracks.includes('16_doomed_earth.mp3'),
            `Expected 16_doomed_earth.mp3 for combat, got ${JSON.stringify(uniqueTracks)}`
          );
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { playedTracks: uniqueTracks };
        } finally {
          await ctx.close();
        }
      })
    );

    // T3.3: Web Manual Track Override + Volume + Mute + Reload Persistence
    tests.push(
      await runTest('T3.3', 'Web Pairwise: Manual BGM track override, volume, mute & reload persistence', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/settings`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          // Trigger a real pointer gesture before selectOption so browser autoplay unlock runs reliably.
          await page.locator('main, .page').first().click({ position: { x: 16, y: 16 } });
          await page.waitForTimeout(100);

          // Select manual mode (do not swallow failures)
          const modeSelect = page.getByLabel(/切歌模式|播放模式|BGM模式|音乐模式/i).first();
          if ((await modeSelect.count()) > 0) {
            await modeSelect.selectOption('manual');
            assert.equal(await modeSelect.inputValue(), 'manual', 'Expected BGM mode selector to switch to manual');
          } else {
            const manualBtn = page.getByRole('button', { name: /手动/ }).first();
            assert.ok((await manualBtn.count()) > 0, 'Expected manual BGM mode selector or button in Settings');
            await manualBtn.click();
          }

          // Select track 6 (paradise_dance)
          const trackSelect = page.getByLabel(/当前曲目|选择曲目|背景曲目|曲目/i).first();
          assert.ok((await trackSelect.count()) > 0, 'Expected BGM track selector in Settings');
          await trackSelect.selectOption('paradise_dance');
          await page.waitForTimeout(300);

          const volSlider = page.getByLabel(/背景音乐音量|音乐音量|BGM.*音量/i).first();
          assert.ok((await volSlider.count()) > 0, 'Expected BGM volume slider in Settings');
          const sliderMax = Number((await volSlider.getAttribute('max')) || '1');
          const targetFill = sliderMax > 1 ? '55' : '0.55';
          await volSlider.fill(targetFill);
          await volSlider.dispatchEvent('change').catch(() => {});
          await page.waitForTimeout(250);

          const audioCheck = await page.evaluate(() => {
            const bgmPlays = window.__audioEvents
              .filter((e) => e.op === 'play' && e.src.includes('/bgm/'))
              .map((e) => e.src);
            const bgms = window.__audioElements.filter((el) =>
              (el.currentSrc || el.src || '').includes('/bgm/')
            );
            const bgmVolumes = bgms.map((el) => el.volume);
            const activeUnmutedCount = bgms.filter((el) => !el.paused && !el.muted && el.volume > 0).length;
            return { bgmPlays, bgmVolumes, bgmCount: bgms.length, activeUnmutedCount };
          });
          assert.ok(
            audioCheck.bgmPlays.some((s) => s.includes('06_paradise_dance.mp3')),
            `Expected manual track 06_paradise_dance.mp3 to play, got ${JSON.stringify(audioCheck.bgmPlays)}`
          );
          assert.ok(
            audioCheck.bgmVolumes.some((v) => Math.abs(v - 0.55) < 0.08),
            `Expected HTMLAudioElement.volume ~0.55 after slider fill(${targetFill}), got ${JSON.stringify(audioCheck.bgmVolumes)}`
          );
          assert.ok(
            audioCheck.bgmCount >= 1 && audioCheck.activeUnmutedCount >= 1,
            `Expected >= 1 actively playing unmuted BGM element before mute toggle, got ${JSON.stringify(audioCheck)}`
          );

          // Test BGM mute & unmute toggle against actively playing BGM (before reload)
          const bgmCheckbox = page.getByRole('checkbox', { name: /背景音乐|BGM|启用音乐/i }).first();
          const bgmToggleBtn = page.getByRole('button', { name: /背景音乐|静音|BGM/i }).first();
          const hasCheckbox = (await bgmCheckbox.count()) > 0;
          const hasToggleBtn = !hasCheckbox && (await bgmToggleBtn.count()) > 0;
          assert.ok(hasCheckbox || hasToggleBtn, 'Expected BGM mute/enable toggle control in Settings');

          if (hasCheckbox) {
            if (await bgmCheckbox.isChecked()) {
              await bgmCheckbox.uncheck();
            } else {
              await bgmCheckbox.check();
              await page.waitForTimeout(150);
              await bgmCheckbox.uncheck();
            }
          } else {
            await bgmToggleBtn.click();
          }
          await page.waitForTimeout(250);

          const mutedCheck = await page.evaluate(() => {
            const bgms = window.__audioElements.filter((el) => (el.currentSrc || el.src || '').includes('/bgm/'));
            return {
              bgmCount: bgms.length,
              allMutedOrPaused: bgms.length >= 1 && bgms.every((el) => el.paused || el.muted || el.volume === 0),
            };
          });
          assert.ok(mutedCheck.bgmCount >= 1, 'Expected >= 1 BGM element when checking mute toggle');
          assert.equal(mutedCheck.allMutedOrPaused, true, 'Expected BGM elements to pause/mute when BGM mute toggle is off');

          // Re-enable BGM and verify unmuted/playing BGM state is restored
          if (hasCheckbox) {
            await bgmCheckbox.check();
          } else {
            await bgmToggleBtn.click();
          }
          await page.waitForTimeout(250);

          const resumedCheck = await page.evaluate(() => {
            const bgms = window.__audioElements.filter((el) => (el.currentSrc || el.src || '').includes('/bgm/'));
            return {
              bgmCount: bgms.length,
              hasActiveUnmuted: bgms.some((el) => !el.paused && !el.muted && el.volume > 0),
            };
          });
          assert.ok(
            resumedCheck.bgmCount >= 1 && resumedCheck.hasActiveUnmuted,
            `Expected re-enabling BGM toggle to restore active unmuted playback, got ${JSON.stringify(resumedCheck)}`
          );

          const savePrefsBtn = page.getByRole('button', { name: '保存个人偏好' });
          if ((await savePrefsBtn.count()) > 0 && (await savePrefsBtn.isEnabled().catch(() => false))) {
            await savePrefsBtn.click();
            await page.waitForTimeout(200);
          }

          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          const persisted = await page.evaluate(() => ({
            bgm: localStorage.getItem('autocombat-bgm-v1'),
            motion: localStorage.getItem('autochess-motion-v1'),
          }));
          assert.ok(
            (persisted.bgm && persisted.bgm.includes('paradise_dance')) ||
              (persisted.motion && persisted.motion.includes('paradise_dance')),
            `Expected paradise_dance persisted across reload, got ${JSON.stringify(persisted)}`
          );

          const reloadedSlider = page.getByLabel(/背景音乐音量|音乐音量|BGM.*音量/i).first();
          const reloadedSliderMax = Number((await reloadedSlider.getAttribute('max')) || '1');
          const reloadedVolRaw = Number(await reloadedSlider.inputValue());
          const reloadedVolNorm = reloadedSliderMax > 1 ? reloadedVolRaw / 100 : reloadedVolRaw;
          assert.ok(
            Math.abs(reloadedVolNorm - 0.55) < 0.08,
            `Expected BGM volume ~0.55 persisted across reload, got slider=${reloadedVolRaw} (max=${reloadedSliderMax})`
          );

          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return {
            persisted,
            targetFill,
            bgmVolumes: audioCheck.bgmVolumes,
            mutedOk: mutedCheck.allMutedOrPaused,
            resumedOk: resumedCheck.hasActiveUnmuted,
            reloadedVolNorm,
          };
        } finally {
          await ctx.close();
        }
      })
    );

    // T3.4: Web Pairwise Matrix: (Reduced Motion + Sound On + BGM On) vs (Standard Motion + Sound Off + BGM Off)
    tests.push(
      await runTest('T3.4', 'Web Pairwise: Motion x Sound x BGM independence matrix', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          // Case A: Reduced motion ON, Sound ON, BGM ON
          await page.goto(`${urlBase}/ui/autochess`, { waitUntil: 'domcontentloaded' });
          await page.locator('button.ac-pve-start-btn').click();
          await page.locator('.ac-page-playing').waitFor({ timeout: 20000 });
          await page.getByLabel('动效品质').selectOption('minimal');
          await page.waitForTimeout(200);
          await page.getByRole('button', { name: /刷新商店|免费刷新/ }).click();
          await page.waitForTimeout(250);

          const caseA = await page.evaluate(() => ({
            motion: document.querySelector('.ac-page-playing')?.dataset.motion,
            sfxPlays: window.__audioEvents.filter(
              (e) => e.op === 'play' && e.src.includes('autochess-audio') && !e.src.includes('/bgm/')
            ).length,
            bgmPlays: window.__audioEvents.filter((e) => e.op === 'play' && e.src.includes('/bgm/')).length,
          }));
          assert.equal(caseA.motion, 'minimal');
          assert.ok(caseA.sfxPlays >= 1, 'Sound ON must still play SFX even when motion is minimal');
          assert.ok(caseA.bgmPlays >= 1, 'BGM ON must still play BGM even when motion is minimal');

          // Case B: Motion Standard, Sound OFF, BGM OFF
          await page.getByLabel('动效品质').selectOption('standard');
          await page.getByRole('button', { name: '音效：开', exact: true }).click();

          // Turn BGM OFF via in-page BGM toggle if present, or via Settings page
          let bgmTurnedOffInHud = false;
          const hudBgmBtn = page
            .locator('button')
            .filter({ hasText: /背景音乐：开|音乐：开|BGM：开/i })
            .first();
          if ((await hudBgmBtn.count()) > 0 && (await hudBgmBtn.isVisible().catch(() => false))) {
            await hudBgmBtn.click();
            await page.waitForTimeout(200);
            bgmTurnedOffInHud = true;
          }

          const idxAfterMute = await page.evaluate(() => window.__audioEvents.length);
          await page.getByRole('button', { name: /刷新商店|免费刷新/ }).click();
          await page.waitForTimeout(250);
          const caseB = await page.evaluate((idx) => ({
            motion: document.querySelector('.ac-page-playing')?.dataset.motion,
            newSfxPlays: window.__audioEvents
              .slice(idx)
              .filter((e) => e.op === 'play' && e.src.includes('autochess-audio') && !e.src.includes('/bgm/')).length,
            newBgmPlays: window.__audioEvents
              .slice(idx)
              .filter((e) => e.op === 'play' && e.src.includes('/bgm/')).length,
          }), idxAfterMute);
          assert.equal(caseB.motion, 'standard');
          assert.equal(caseB.newSfxPlays, 0, 'Sound OFF must suppress SFX even in standard motion');

          if (!bgmTurnedOffInHud) {
            await page.locator('button.ac-mode-switch').click();
            await page.locator('.nav-stack').waitFor({ timeout: 15000 });
            await page.locator('.nav-item', { hasText: '设置' }).click();
            await page.waitForTimeout(250);
            const bgmCheckbox = page.getByRole('checkbox', { name: /背景音乐|BGM|启用音乐/i }).first();
            const bgmToggleBtn = page.getByRole('button', { name: /背景音乐：开|音乐：开|BGM：开/i }).first();
            if ((await bgmCheckbox.count()) > 0) {
              if (await bgmCheckbox.isChecked()) await bgmCheckbox.uncheck();
            } else if ((await bgmToggleBtn.count()) > 0) {
              await bgmToggleBtn.click();
            } else {
              const bgmVol = page.getByLabel(/背景音乐音量|音乐音量|BGM.*音量/i).first();
              assert.ok((await bgmVol.count()) > 0, 'Expected BGM mute/volume control in Settings for Case B');
              await bgmVol.fill('0');
              await bgmVol.dispatchEvent('change').catch(() => {});
            }
            const savePrefsBtn = page.getByRole('button', { name: '保存个人偏好' });
            if ((await savePrefsBtn.count()) > 0 && (await savePrefsBtn.isEnabled().catch(() => false))) {
              await savePrefsBtn.click();
            }
            await page.waitForTimeout(250);
          }

          const idxAfterBgmOff = await page.evaluate(() => window.__audioEvents.length);
          if (!bgmTurnedOffInHud) {
            await page.locator('.nav-item', { hasText: '战术大厅' }).click();
            await page.waitForTimeout(250);
          }
          const bgmCaseB = await page.evaluate((idx) => {
            const bgms = window.__audioElements.filter((el) => (el.currentSrc || el.src || '').includes('/bgm/'));
            const newBgmPlays = window.__audioEvents
              .slice(idx)
              .filter((e) => e.op === 'play' && e.src.includes('/bgm/')).length;
            return {
              bgmCount: bgms.length,
              allMutedOrPaused: bgms.length >= 1 && bgms.every((el) => el.paused || el.muted || el.volume === 0),
              newBgmPlays,
              reducedAttr: document.documentElement.dataset.reduced || '',
            };
          }, idxAfterBgmOff);
          assert.ok(bgmCaseB.bgmCount >= 1, 'Expected >= 1 BGM element before verifying BGM OFF in Case B');
          assert.equal(bgmCaseB.allMutedOrPaused, true, 'BGM OFF must pause/mute active BGM elements in Case B');
          assert.equal(bgmCaseB.newBgmPlays, 0, 'BGM OFF must not start new BGM playback on navigation');
          assert.notEqual(bgmCaseB.reducedAttr, 'true', 'Motion must remain standard when only Sound+BGM are OFF');

          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { caseA, caseB, bgmCaseB, bgmTurnedOffInHud };
        } finally {
          await ctx.close();
        }
      })
    );

    // T3.5: MiniGame Scene Transitions (Lobby -> Rooms -> Match Combat -> Classic) + Auto-BGM + Topbar SFX
    tests.push(
      await runTest('T3.5', 'MiniGame Pairwise: Multi-scene navigation + Auto-BGM switching + topbar menu SFX + balanced ctx', async () => {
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
          await page.waitForTimeout(120);
          await page.evaluate(() => window.__wxMock.tapText('← 大厅'));
          await waitLabel('← 返回体系');
          await page.evaluate(() => window.__wxMock.tapText('← 返回体系'));
          await waitLabel('经典战术对决');

          await page.evaluate(() => window.__wxMock.tapText('经典战术对决'));
          await waitLabel('← 返回体系');
          await waitLabel('手动对决');
          await page.evaluate(() => window.__wxMock.tapText('自由对战'));
          await waitLabel('← 大厅');
          await page.evaluate(() => window.__wxMock.tapText('← 大厅'));
          await waitLabel('星序自走棋');

          const summary = await page.evaluate(() => {
            const st = window.__wxMock.state;
            const bgmPlays = st.audioEvents
              .filter((e) => e.type === 'play' && e.src.includes('.mp3'))
              .map((e) => e.src.split('/').pop());
            return {
              bgmTracks: [...new Set(bgmPlays)],
              depth: st.mainCanvasSpy.depth,
              underflows: st.mainCanvasSpy.underflows,
              bgmContextCount: st.audioContexts.filter((c) => c.src.includes('.mp3')).length,
            };
          });
          assert.deepEqual(errors, []);
          assert.equal(summary.depth, 0);
          assert.equal(summary.underflows, 0);
          assert.equal(summary.bgmContextCount, 1, 'MiniGame should reuse single BGM InnerAudioContext across scenes');
          assert.ok(summary.bgmTracks.length >= 2, `Expected multiple scene BGM tracks, got ${JSON.stringify(summary.bgmTracks)}`);
          return summary;
        } finally {
          await ctx.close();
        }
      })
    );

    // T3.6: MiniGame Lifecycle (onHide/onShow + onAudioInterruptionBegin/End) x User-Muted State
    tests.push(
      await runTest('T3.6', 'MiniGame Pairwise: onHide/onShow & audio interruption pause/resume respects mute state', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.evaluate(() => window.__wxMock.tapText('百科图鉴'));
          await page.waitForTimeout(450);

          // Part A: Unmuted lifecycle -> pause on hide/interrupt, resume on show/interruptEnd
          await page.evaluate(() => {
            window.__wxMock.emitAudioInterruptBegin();
            window.__wxMock.emitHide();
          });
          await page.waitForTimeout(150);
          const pausedDuringHide = await page.evaluate(() => {
            const bgm = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
            return { exists: Boolean(bgm), paused: bgm?.paused, pauseCount: bgm?.pauseCount || 0 };
          });
          assert.equal(pausedDuringHide.exists, true, 'BGM context must exist before hide check');
          assert.equal(pausedDuringHide.paused, true, 'BGM must pause on hide/audio interruption');

          await page.evaluate(() => {
            window.__wxMock.emitAudioInterruptEnd();
            window.__wxMock.emitShow();
          });
          await page.waitForTimeout(200);
          const resumedAfterShow = await page.evaluate(() => {
            const bgm = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
            return { paused: bgm?.paused, playCount: bgm?.playCount || 0 };
          });
          assert.equal(resumedAfterShow.paused, false, 'BGM must resume on show/interruption end when enabled');

          // Part B: User-muted lifecycle -> MUST stay paused after hide/interrupt -> show/interruptEnd
          await page.evaluate(() => window.__wxMock.tapText('✕'));
          await page.waitForTimeout(150);
          await page.evaluate(() => window.__wxMock.tapText('⚙'));
          await page.waitForTimeout(200);
          let mutedPlayCount = null;
          for (let i = 0; i < 3; i++) {
            await page.evaluate(() => {
              const spy = window.__wxMock.state.mainCanvasSpy;
              const matcher = spy.findText('背景音乐') ? '背景音乐' : spy.findText('BGM') ? 'BGM' : /背景音乐|BGM/i;
              window.__wxMock.tapRowButton(matcher);
            });
            await page.waitForTimeout(180);
            const stateSnap = await page.evaluate(() => {
              const bgm = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
              return { paused: bgm?.paused, playCount: bgm?.playCount || 0 };
            });
            if (stateSnap.paused === true) {
              mutedPlayCount = stateSnap.playCount;
              break;
            }
          }
          assert.notEqual(mutedPlayCount, null, 'Must be able to mute BGM via Settings before muted lifecycle check');
          await page.evaluate(() => window.__wxMock.tapText('完成'));
          await page.waitForTimeout(150);

          await page.evaluate(() => {
            window.__wxMock.emitHide();
            window.__wxMock.emitAudioInterruptBegin();
          });
          await page.waitForTimeout(150);
          await page.evaluate(() => {
            window.__wxMock.emitAudioInterruptEnd();
            window.__wxMock.emitShow();
          });
          await page.waitForTimeout(250);

          const afterMutedLifecycle = await page.evaluate(() => {
            const bgm = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
            return { paused: bgm?.paused, playCount: bgm?.playCount || 0 };
          });
          assert.equal(
            afterMutedLifecycle.paused,
            true,
            `BGM must remain paused on show/interruptionEnd when user-muted, got ${JSON.stringify(afterMutedLifecycle)}`
          );
          assert.equal(
            afterMutedLifecycle.playCount,
            mutedPlayCount,
            `BGM playCount must not increase during show/interruptionEnd while user-muted (${mutedPlayCount} vs ${afterMutedLifecycle.playCount})`
          );
          assert.deepEqual(errors, []);
          return { pausedDuringHide, resumedAfterShow, afterMutedLifecycle };
        } finally {
          await ctx.close();
        }
      })
    );
  } finally {
    await browser.close();
    await server.stop();
  }

  const passed = tests.filter((t) => t.ok).length;
  return {
    tier: 3,
    suite: 'pairwise',
    passed,
    failed: tests.length - passed,
    total: tests.length,
    ok: passed === tests.length,
    tests,
  };
}

if (require.main === module) {
  run()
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
