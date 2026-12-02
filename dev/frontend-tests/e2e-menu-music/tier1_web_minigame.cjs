const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const {
  REPO_ROOT,
  launchBrowser,
  startFlaskServer,
  installAudioSpy,
  waitForAudioSpyIdle,
  validateAudioResponseRecord,
  assertCleanRuntime,
  classifyMagic,
  ensurePrepReadyForCombat,
} = require('./helpers/web_harness.cjs');
const {
  installGlobalWx,
  bootMiniGameDistInPage,
} = require('./helpers/wx_mock.cjs');

const esbuild = createRequire(path.join(REPO_ROOT, 'frontend/package.json'))('esbuild');

const CANONICAL_BGM_FILES = [
  '00_overture.mp3',
  '06_paradise_dance.mp3',
  '10_birds_fish_scherzo.mp3',
  '11_life_development.mp3',
  '16_doomed_earth.mp3',
  '17_wonderland_capriccio.mp3',
];

const CORE_SFX_FILES = [
  'augment.wav',
  'cast.wav',
  'click.wav',
  'drop.wav',
  'hit.wav',
  'lose.wav',
  'merge.wav',
  'purchase.wav',
  'reroll.wav',
  'sell.wav',
  'summon.wav',
  'win.wav',
];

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
  const server = baseUrl ? { baseUrl, owned: false, stop: async () => {} } : await startFlaskServer({ repoRoot: REPO_ROOT });
  const browser = await launchBrowser({ headless: true });

  try {
    const urlBase = server.baseUrl;

    // T1.B.1: Web /ui/autochess-audio/ HTTP, MIME & Magic Bytes Check
    tests.push(
      await runTest('T1.B.1', 'Web /ui/autochess-audio/ HTTP, Content-Type & magic-byte validation', async () => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        try {
          const urlsToCheck = [
            '/ui/autochess-audio/manifest.json',
            '/ui/autochess-audio/bgm/manifest.json',
            ...CANONICAL_BGM_FILES.map((f) => `/ui/autochess-audio/bgm/${f}`),
            ...CORE_SFX_FILES.map((f) => `/ui/autochess-audio/${f}`),
          ];

          const menuDir = path.join(REPO_ROOT, 'frontend/public/autochess-audio/menu');
          if (!fs.existsSync(menuDir)) {
            throw new Error(`Missing Web menu SFX directory: ${menuDir}`);
          }
          const menuFiles = fs.readdirSync(menuDir).filter((f) => f.endsWith('.wav'));
          assert.ok(menuFiles.length >= 1, 'Expected >= 1 menu SFX .wav in frontend/public/autochess-audio/menu/');
          for (const mf of menuFiles) {
            urlsToCheck.push(`/ui/autochess-audio/menu/${mf}`);
          }

          const bad = [];
          for (const u of urlsToCheck) {
            const resp = await page.request.get(`${urlBase}${u}`);
            const status = resp.status();
            const contentType = resp.headers()['content-type'] || '';
            const body = await resp.body();
            const magic = classifyMagic(body, u);
            const rec = {
              url: `${urlBase}${u}`,
              status,
              contentType,
              byteLength: body.length,
              magic,
              isHtmlFallback: contentType.toLowerCase().includes('text/html') || magic === 'html',
            };
            bad.push(...validateAudioResponseRecord(rec));
          }
          assert.deepEqual(bad, [], `Audio HTTP/magic failures:\n${bad.join('\n')}`);
          return { checkedCount: urlsToCheck.length };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.B.2: Browser <audio> loadedmetadata & non-zero duration decode
    tests.push(
      await runTest('T1.B.2', 'Web Browser <audio> metadata decode & duration >= 60s for 5 BGM tracks', async () => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        try {
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          const results = await page.evaluate(async (files) => {
            const out = [];
            for (const f of files) {
              const url = `/ui/autochess-audio/bgm/${f}`;
              const info = await new Promise((resolve) => {
                const a = new Audio(url);
                a.preload = 'metadata';
                const timer = setTimeout(() => resolve({ url, ok: false, error: 'timeout' }), 8000);
                a.addEventListener('loadedmetadata', () => {
                  clearTimeout(timer);
                  resolve({ url, ok: Number.isFinite(a.duration) && a.duration >= 60, duration: a.duration });
                });
                a.addEventListener('error', () => {
                  clearTimeout(timer);
                  resolve({ url, ok: false, error: `mediaError:${a.error?.code || 'unknown'}` });
                });
                a.load();
              });
              out.push(info);
            }
            return out;
          }, CANONICAL_BGM_FILES);
          const failed = results.filter((r) => !r.ok);
          assert.deepEqual(failed, [], `Browser <audio> decode failed: ${JSON.stringify(failed)}`);
          return { tracks: results };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.B.3: Web Shared @shared/bgm Catalog & Realm-Safe Wiring
    tests.push(
      await runTest('T1.B.3', 'Web @shared/bgm catalog & realm-safe BGM/audio controls across Classic & AutoChess', async () => {
        const bgmPath = path.join(REPO_ROOT, 'frontend/src/shared/bgm.ts');
        assert.ok(fs.existsSync(bgmPath), `Missing shared BGM catalog module: ${bgmPath}`);
        const sharedAudioPath = path.join(REPO_ROOT, 'frontend/src/shared/browserAudio.ts');
        assert.ok(fs.existsSync(sharedAudioPath), `Missing persistent browser audio module: ${sharedAudioPath}`);

        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          await page.locator('.nav-item', { hasText: '设置' }).click();
          await page.waitForTimeout(250);
          const settingsText = await page.locator('main, .page, body').first().innerText();
          assert.match(
            settingsText,
            /背景音乐|BGM/i,
            'Expected Settings page to expose BGM controls'
          );

          await page.locator('button.classic-ac-switch').click();
          await page.locator('.ac-page-lobby').waitFor({ timeout: 15000 });
          assert.equal(await page.locator('button.ac-mode-switch').count(), 1);
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { verifiedSharedModules: true };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.B.4: Web Classic Menu-Bar Motion & Menu SFX
    tests.push(
      await runTest('T1.B.4', 'Web Classic menu-bar animations & synchronized menu SFX', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });

          // Unlock audio on first click and inspect computed motion durations.
          await page.locator('.nav-item', { hasText: '角色图鉴' }).click();
          await page.waitForTimeout(300);
          const durations = await page.evaluate(() => {
            const nav = document.querySelector('.nav-item');
            const sw = document.querySelector('.classic-ac-switch');
            return {
              reducedAttr: document.documentElement.dataset.reduced || '',
              navTransition: nav ? getComputedStyle(nav).transitionDuration : '',
              switchTransition: sw ? getComputedStyle(sw).transitionDuration : '',
            };
          });
          assert.notEqual(durations.navTransition, '0s', 'Classic .nav-item must have non-zero transitionDuration');

          await page.locator('.nav-item', { hasText: '自由对战' }).click();
          await page.waitForTimeout(250);
          await page.locator('.nav-item', { hasText: '战术大厅' }).click();
          await page.waitForTimeout(250);

          const plays = await page.evaluate(() =>
            window.__audioEvents.filter((e) => e.op === 'play' && e.src.includes('autochess-audio'))
          );
          const sfxPlays = plays.filter((e) => !e.src.includes('/bgm/'));
          assert.ok(sfxPlays.length >= 1, `Expected >= 1 menu SFX .play() event in Classic, got ${JSON.stringify(plays)}`);
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { sfxPlays: sfxPlays.length, durations };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.B.5: Web AutoChess Menu Motion, SFX & BGM Playback
    tests.push(
      await runTest('T1.B.5', 'Web AutoChess topbar/lobby/HUD menu SFX & looping BGM playback', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/autochess`, { waitUntil: 'domcontentloaded' });
          await page.locator('.ac-page-lobby').waitFor({ timeout: 15000 });
          const acDurations = await page.evaluate(() => {
            const wikiBtn = document.querySelector('button.ac-topbar-wiki-btn');
            const switchBtn = document.querySelector('button.ac-mode-switch');
            return {
              wikiTransition: wikiBtn ? getComputedStyle(wikiBtn).transitionDuration : '',
              switchTransition: switchBtn ? getComputedStyle(switchBtn).transitionDuration : '',
            };
          });
          assert.notEqual(acDurations.wikiTransition, '0s', 'AutoChess .ac-topbar-wiki-btn must have non-zero transitionDuration');
          assert.notEqual(acDurations.switchTransition, '0s', 'AutoChess .ac-mode-switch must have non-zero transitionDuration');

          await page.locator('button.ac-topbar-wiki-btn').click();
          await page.waitForTimeout(250);
          const closeBtn = page.locator('.modal-scrim').getByRole('button', { name: /关闭|✕/ }).first();
          if (await closeBtn.isVisible().catch(() => false)) {
            await closeBtn.click();
            await page.waitForTimeout(150);
          }

          // Verify topbar/lobby menu SFX fires BEFORE entering PvE and clicking 刷新商店 (reroll.wav)
          const menuSfxPlays = await page.evaluate(() =>
            window.__audioEvents.filter(
              (e) => e.op === 'play' && e.src.includes('autochess-audio') && !e.src.includes('/bgm/')
            )
          );
          assert.ok(
            menuSfxPlays.length >= 1,
            `Expected AutoChess topbar/lobby menu SFX .play() before shop reroll, got ${JSON.stringify(menuSfxPlays)}`
          );

          await page.locator('button.ac-pve-start-btn').click();
          await page.locator('.ac-page-playing').waitFor({ timeout: 20000 });
          await ensurePrepReadyForCombat(page);
          await page.waitForTimeout(350);

          const refreshBtn = page.getByRole('button', { name: /刷新商店|免费刷新/ });
          await refreshBtn.click();
          await page.waitForTimeout(250);

          const summary = await page.evaluate(() => {
            const plays = window.__audioEvents.filter((e) => e.op === 'play');
            const bgmPlays = plays.filter((e) => e.src.includes('/bgm/'));
            const sfxPlays = plays.filter((e) => e.src.includes('autochess-audio') && !e.src.includes('/bgm/'));
            return { bgmPlays, sfxPlays };
          });
          assert.ok(
            summary.sfxPlays.length > menuSfxPlays.length,
            `Expected AutoChess shop SFX play events after menu SFX (${menuSfxPlays.length} -> ${summary.sfxPlays.length})`
          );
          assert.ok(summary.bgmPlays.length >= 1, 'Expected AutoChess BGM play event with /bgm/ source');
          assert.ok(summary.bgmPlays.some((e) => e.loop === false), 'Expected default BGM sequential playback to set loop=false');
          const modeBtn = page.locator('.ac-topbar-bgm-mode').first();
          if ((await modeBtn.count()) > 0 && (await modeBtn.isVisible().catch(() => false))) {
            await modeBtn.click();
            await page.waitForTimeout(120);
            const singleLoop = await page.evaluate(() => {
              const bgmEl = window.__audioElements.find((el) => (el.currentSrc || el.src || '').includes('/bgm/'));
              return Boolean(bgmEl && bgmEl.loop === true);
            });
            assert.equal(singleLoop, true, 'Expected clicking BGM mode button to enable single-track loop (loop=true)');
            await modeBtn.click();
            await modeBtn.click();
            await page.waitForTimeout(80);
          }
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return {
            menuSfxCount: menuSfxPlays.length,
            bgmCount: summary.bgmPlays.length,
            sfxCount: summary.sfxPlays.length,
            acDurations,
          };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.C.1: MiniGame Build & dist/game.js Boot with wx_mock + canvas_spy
    tests.push(
      await runTest('T1.C.1', 'MiniGame dist/game.js opaque-box boot, lobby render & balanced canvas ctx', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors, consoleErrors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.waitForTimeout(200);
          const check = await page.evaluate(() => {
            const spy = window.__wxMock.state.mainCanvasSpy;
            const texts = spy.getFrameTexts().map((t) => t.text);
            return {
              frameCount: spy.frameCount,
              underflows: spy.underflows,
              depth: spy.depth,
              saveCalls: spy.saveCalls,
              restoreCalls: spy.restoreCalls,
              texts,
            };
          });
          assert.deepEqual(errors, [], `MiniGame pageerror: ${JSON.stringify(errors)}`);
          assert.deepEqual(consoleErrors, [], `MiniGame console error: ${JSON.stringify(consoleErrors)}`);
          assert.equal(check.underflows, 0, 'Canvas ctx.restore() underflow detected');
          assert.equal(check.depth, 0, `Canvas ctx.save/restore depth unbalanced: ${check.depth}`);
          assert.ok(check.texts.some((t) => t.includes('星序自走棋')), 'Lobby title not rendered');
          assert.ok(check.texts.some((t) => t.includes('百科图鉴')), 'Wiki button not rendered');
          assert.ok(check.texts.some((t) => t.includes('星序棋盘 · 常态局')), 'Standard category strip not rendered');
          assert.ok(check.texts.some((t) => t.includes('星序棋盘 · 觉醒局')), 'Awakened category strip not rendered');
          assert.ok(check.texts.some((t) => t.includes('经典战术对决')), 'Classic category strip not rendered');
          return { frameCount: check.frameCount, textCount: check.texts.length };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.C.2: MiniGame 9-Sound Preload Invariant & Menu SFX Contract
    tests.push(
      await runTest('T1.C.2', 'MiniGame 9-sound WxFeedback preload invariant (audio.size === 9) & menu SFX cues', async () => {
        // Part A: Verify Stage.feedback.audio.size === 9 invariant via esbuild Stage harness.
        const { controller } = installGlobalWx();
        const code = esbuild.buildSync({
          entryPoints: [path.join(REPO_ROOT, 'minigame/src/rendering/ui.ts')],
          bundle: true,
          platform: 'node',
          format: 'cjs',
          write: false,
          alias: { '@shared': path.join(REPO_ROOT, 'frontend/src') },
          define: { 'import.meta.env': '{}' },
          logLevel: 'silent',
        }).outputFiles[0].text;
        const mod = { exports: {} };
        new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
        const stage = new mod.exports.Stage();
        stage.feedback.unlock();
        const deadline = Date.now() + 3000;
        while ((stage.feedback.audio?.size ?? 0) < 9 && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 25));
        }
        await new Promise((r) => setTimeout(r, 25));
        const coreAudioSize = stage.feedback.audio?.size ?? -1;
        stage.feedback.mixer.dispose();
        assert.equal(coreAudioSize, 9, `Expected stage.feedback.audio.size === 9, got ${coreAudioSize}`);

        // Part B: Verify dist/game.js creates exact 9 core assets/audio/*.wav + menu SFX cues play on tap.
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.evaluate(() => window.__wxMock.tapText('百科图鉴'));
          await page
            .waitForFunction(
              () =>
                window.__wxMock.state.audioContexts.filter((c) => /^assets\/audio\/[^/]+\.wav$/.test(c.src)).length >=
                9,
              null,
              { timeout: 3000 }
            )
            .catch(() => {});
          await page.waitForTimeout(30);
          await page.evaluate(() => window.__wxMock.tapText('✕'));
          await page.waitForTimeout(150);

          const audioStats = await page.evaluate(() => {
            const contexts = window.__wxMock.state.audioContexts;
            const coreWav = contexts.filter((c) => /^assets\/audio\/[^/]+\.wav$/.test(c.src));
            const menuPlayed = window.__wxMock.state.audioEvents.filter(
              (e) => e.type === 'play' && e.src.includes('menu')
            );
            return {
              coreSrcs: coreWav.map((c) => c.src),
              allSrcs: contexts.map((c) => c.src),
              menuPlayed,
            };
          });
          assert.deepEqual(errors, []);
          assert.equal(audioStats.coreSrcs.length, 9, `Expected 9 core SFX contexts, got ${JSON.stringify(audioStats.coreSrcs)}`);
          for (const bad of ['cast.wav', 'hit.wav', 'summon.wav']) {
            assert.ok(!audioStats.coreSrcs.some((s) => s.endsWith(bad)), `Forbidden combat SFX preloaded: ${bad}`);
          }
          assert.ok(
            audioStats.allSrcs.some((s) => s.includes('menu')),
            `Expected dedicated menu SFX cue context under menu/, got ${JSON.stringify(audioStats.allSrcs)}`
          );
          assert.ok(audioStats.menuPlayed.length >= 1, 'Expected menu interaction to play dedicated menu/ SFX cue');
          return { coreCount: audioStats.coreSrcs.length, menuPlays: audioStats.menuPlayed.length };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.C.3: MiniGame Stage Menu-Bar Motion & needs60
    tests.push(
      await runTest('T1.C.3', 'MiniGame Stage menu-bar animations, 60fps burst & balanced save/restore', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.waitForTimeout(350);

          const timing = await page.evaluate(
            () =>
              new Promise((resolve) => {
                const spy = window.__wxMock.state.mainCanvasSpy;
                const f0 = spy.frameCount;
                const r0 = window.__rafCallbacks || 0;
                const t0 = performance.now();
                setTimeout(() => {
                  const f1 = spy.frameCount;
                  const r1 = window.__rafCallbacks || 0;
                  const t1 = performance.now();
                  window.__wxMock.tapText('⚙');
                  const f2 = spy.frameCount;
                  const r2 = window.__rafCallbacks || 0;
                  const t2 = performance.now();
                  setTimeout(() => {
                    const f3 = spy.frameCount;
                    const r3 = window.__rafCallbacks || 0;
                    const t3 = performance.now();
                    const idleFrames = f1 - f0;
                    const idleRafs = Math.max(1, r1 - r0);
                    const modalFrames = f3 - f2;
                    const modalRafs = Math.max(1, r3 - r2);
                    resolve({
                      idleFrames,
                      idleRafs,
                      idleFps: (idleFrames * 1000) / Math.max(1, t1 - t0),
                      idleRenderRatio: idleFrames / idleRafs,
                      modalFrames,
                      modalRafs,
                      modalFps: (modalFrames * 1000) / Math.max(1, t3 - t2),
                      modalRenderRatio: modalFrames / modalRafs,
                    });
                  }, 180);
                }, 400);
              })
          );

          await page.waitForTimeout(100);
          const activeFrames = await page.evaluate(() => {
            const spy = window.__wxMock.state.mainCanvasSpy;
            return {
              frameCount: spy.frameCount,
              hasModal: Boolean(spy.findText(/显示、动效与.*设置|动效、反馈与操作设置/)),
              depth: spy.depth,
              underflows: spy.underflows,
            };
          });
          assert.deepEqual(errors, []);
          assert.ok(activeFrames.hasModal, 'Settings modal did not open on tapping ⚙');
          assert.equal(activeFrames.depth, 0);
          assert.equal(activeFrames.underflows, 0);
          assert.ok(
            timing.idleFps <= 40,
            `Expected idle menu FPS to throttle near 30fps, got ${timing.idleFps.toFixed(1)}`
          );
          assert.ok(
            timing.modalFrames >= 3 &&
              (timing.modalRenderRatio >= 0.85 || timing.modalFps >= 45) &&
              timing.modalFps > timing.idleFps,
            `Expected active 60fps burst (needs60) on Settings modal open, got ${JSON.stringify(timing)}`
          );
          return {
            idleFps: Number(timing.idleFps.toFixed(1)),
            idleRenderRatio: Number(timing.idleRenderRatio.toFixed(2)),
            modalFps: Number(timing.modalFps.toFixed(1)),
            modalRenderRatio: Number(timing.modalRenderRatio.toFixed(2)),
            modalOpened: activeFrames.hasModal,
          };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.C.4: MiniGame WxBgmPlayer Subpackage Load & Track Playback
    tests.push(
      await runTest('T1.C.4', 'MiniGame WxBgmPlayer loadSubpackage & looping BGM InnerAudioContext playback', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.evaluate(() => window.__wxMock.tapText('百科图鉴'));
          await page.waitForTimeout(450);

          const bgmInfo = await page.evaluate(() => {
            const st = window.__wxMock.state;
            const bgmContexts = st.audioContexts.filter((c) => c.src.includes('.mp3'));
            const bgmPlays = st.audioEvents.filter((e) => e.type === 'play' && e.src.includes('.mp3'));
            return {
              subpackagesLoaded: st.subpackagesLoaded,
              bgmContexts: bgmContexts.map((c) => ({ id: c.id, src: c.src, loop: c.loop, volume: c.volume, playCount: c.playCount })),
              bgmPlays,
            };
          });
          assert.deepEqual(errors, []);
          assert.ok(
            bgmInfo.subpackagesLoaded.length >= 1,
            'Expected wx.loadSubpackage to be invoked for MiniGame BGM'
          );
          assert.equal(
            bgmInfo.bgmContexts.length,
            1,
            `Expected single dedicated BGM InnerAudioContext, got ${JSON.stringify(bgmInfo.bgmContexts)}`
          );
          assert.ok(bgmInfo.bgmPlays.length >= 1, 'Expected BGM InnerAudioContext.play() after unlock');
          assert.equal(bgmInfo.bgmContexts[0].loop, false, 'Expected default sequential BGM InnerAudioContext.loop === false');
          const firstSrc = bgmInfo.bgmContexts[0].src;
          await page.evaluate(() => window.__wxMock.emitBgmEnded());
          await page.waitForTimeout(250);
          const afterEndedSrc = await page.evaluate(() => {
            const bgm = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
            return bgm ? bgm.src : '';
          });
          assert.notEqual(afterEndedSrc, firstSrc, 'Expected sequential BGM playback to advance track when current track ends');
          return { ...bgmInfo, afterEndedSrc };
        } finally {
          await ctx.close();
        }
      })
    );

    // T1.C.5: MiniGame Settings Modal BGM & Motion Controls Persistence
    tests.push(
      await runTest('T1.C.5', 'MiniGame Settings modal BGM/motion/SFX controls & wx storage persistence', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.evaluate(() => window.__wxMock.tapText('⚙'));
          await page.waitForTimeout(450);

          const modalTexts = await page.evaluate(() =>
            window.__wxMock.state.mainCanvasSpy.getFrameTexts().map((t) => t.text)
          );
          assert.ok(modalTexts.some((t) => t.includes('动效品质')));
          assert.ok(modalTexts.some((t) => t.includes('音效')));
          assert.ok(
            modalTexts.some((t) => /背景音乐|BGM/i.test(t)),
            `Expected MiniGame Settings modal to render BGM controls, got ${JSON.stringify(modalTexts)}`
          );

          await page.evaluate(() => window.__wxMock.tapRowButton('动效品质'));
          await page.waitForTimeout(120);
          await page.evaluate(() => window.__wxMock.tapRowButton('音效'));
          await page.waitForTimeout(120);

          const readBgmSnapshot = () =>
            page.evaluate(() => {
              const bgm = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
              return {
                bgmExists: Boolean(bgm),
                paused: bgm ? Boolean(bgm.paused) : null,
                playCount: bgm?.playCount || 0,
                pauseCount: bgm?.pauseCount || 0,
                stopCount: bgm?.stopCount || 0,
                motion: wx.getStorageSync('autochess-motion-v1'),
                bgmStore: wx.getStorageSync('autocombat-bgm-v1'),
              };
            });

          const beforeBgm = await readBgmSnapshot();
          assert.equal(beforeBgm.bgmExists, true, 'Expected BGM InnerAudioContext before toggling BGM setting');

          let mutedSnap = null;
          const tapLabels = [];
          for (let i = 0; i < 3; i++) {
            const tapRes = await page.evaluate(() => {
              const spy = window.__wxMock.state.mainCanvasSpy;
              const matcher = spy.findText('背景音乐') ? '背景音乐' : spy.findText('BGM') ? 'BGM' : /背景音乐|BGM/i;
              return window.__wxMock.tapRowButton(matcher);
            });
            tapLabels.push(tapRes.buttonText);
            await page.waitForTimeout(180);
            const snap = await readBgmSnapshot();
            if (snap.paused === true) {
              mutedSnap = snap;
              break;
            }
          }
          assert.ok(
            mutedSnap && mutedSnap.paused === true,
            `Tapping BGM Settings row must pause/mute BGM InnerAudioContext (taps=${JSON.stringify(tapLabels)})`
          );

          let unmutedSnap = null;
          for (let i = 0; i < 3; i++) {
            const tapRes = await page.evaluate(() => {
              const spy = window.__wxMock.state.mainCanvasSpy;
              const matcher = spy.findText('背景音乐') ? '背景音乐' : spy.findText('BGM') ? 'BGM' : /背景音乐|BGM/i;
              return window.__wxMock.tapRowButton(matcher);
            });
            tapLabels.push(tapRes.buttonText);
            await page.waitForTimeout(220);
            const snap = await readBgmSnapshot();
            if (snap.paused === false) {
              unmutedSnap = snap;
              break;
            }
          }
          assert.ok(
            unmutedSnap && unmutedSnap.paused === false && unmutedSnap.playCount > mutedSnap.playCount,
            `Re-tapping BGM Settings row must resume BGM InnerAudioContext (muted=${JSON.stringify(mutedSnap)}, unmuted=${JSON.stringify(unmutedSnap)})`
          );

          await page.evaluate(() => window.__wxMock.tapText('完成'));
          await page.waitForTimeout(150);

          const stored = await page.evaluate(() => ({
            motion: wx.getStorageSync('autochess-motion-v1'),
            bgm: wx.getStorageSync('autocombat-bgm-v1'),
          }));
          assert.ok(stored.motion && typeof stored.motion === 'object', 'Expected autochess-motion-v1 persisted');
          const hasBgmStore =
            (stored.bgm && typeof stored.bgm === 'object') ||
            'bgmEnabled' in stored.motion ||
            'bgm' in stored.motion ||
            'bgmVolume' in stored.motion;
          assert.equal(hasBgmStore, true, `Expected BGM settings persisted in autocombat-bgm-v1 or autochess-motion-v1, got ${JSON.stringify(stored)}`);
          assert.notEqual(
            JSON.stringify({ bgmStore: mutedSnap.bgmStore, motion: mutedSnap.motion }),
            JSON.stringify({ bgmStore: unmutedSnap.bgmStore, motion: unmutedSnap.motion }),
            'Expected persisted storage to reflect BGM toggle state change'
          );
          assert.deepEqual(errors, []);
          return { tapLabels, stored };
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
    tier: 1,
    suite: 'web_minigame',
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
