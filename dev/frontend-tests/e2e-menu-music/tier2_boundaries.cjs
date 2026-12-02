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
  validateAudioResponseRecord,
  classifyMagic,
  ensurePrepReadyForCombat,
} = require('./helpers/web_harness.cjs');
const { bootMiniGameDistInPage } = require('./helpers/wx_mock.cjs');

const AUDIO_PROBE_PY = path.join(__dirname, 'helpers', 'audio_probe.py');
const PYTHON_EXE = process.env.PYTHON || 'python';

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

function runAudioProbe(args) {
  const proc = spawnSync(PYTHON_EXE, [AUDIO_PROBE_PY, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  let parsed = null;
  try {
    parsed = JSON.parse(proc.stdout || '{}');
  } catch {
    parsed = { rawStdout: proc.stdout, rawStderr: proc.stderr };
  }
  return { status: proc.status, parsed, stderr: proc.stderr };
}

function generateWavFixture(outPath, kind) {
  const py = `
import math, wave, struct, sys
from pathlib import Path
out = Path(sys.argv[1])
kind = sys.argv[2]
sr = 22050
if kind == 'silent':
    samples = [0] * int(sr * 1.0)
elif kind == 'clipped':
    samples = [32767 if (i // 20) % 2 == 0 else -32768 for i in range(int(sr * 0.5))]
elif kind == 'deadair':
    tone = [int(0.4 * 32767 * math.sin(2 * math.pi * 440 * i / sr)) for i in range(int(sr * 2.0))]
    silence = [0] * int(sr * 6.0)
    samples = tone + silence + tone
else:
    samples = [int(0.35 * 32767 * math.sin(2 * math.pi * 440 * i / sr)) for i in range(int(sr * 0.5))]
with wave.open(str(out), 'wb') as wf:
    wf.setnchannels(1)
    wf.setsampwidth(2)
    wf.setframerate(sr)
    wf.writeframes(struct.pack('<' + 'h' * len(samples), *samples))
`;
  const proc = spawnSync(PYTHON_EXE, ['-c', py, outPath, kind], { cwd: REPO_ROOT, encoding: 'utf8' });
  if (proc.status !== 0) {
    throw new Error(`Failed to synthesize WAV fixture (${kind}): ${proc.stderr}`);
  }
}

async function run({ baseUrl } = {}) {
  const tests = [];
  const tmpBase = process.env.E2E_TEMP_DIR
    ? path.resolve(process.env.E2E_TEMP_DIR)
    : path.join(REPO_ROOT, '.tmpwork');
  fs.mkdirSync(tmpBase, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(tmpBase, 'e2e-tier2-'));

  const server = baseUrl
    ? { baseUrl, owned: false, stop: async () => {} }
    : await startFlaskServer({ repoRoot: REPO_ROOT });
  const browser = await launchBrowser({ headless: true });

  try {
    // --- Tier 2.A: Audio Boundaries (T2.A.1 - T2.A.5) ---
    tests.push(
      await runTest('T2.A.1', 'Audio Boundary: silent WAV fixture rejected by audio_probe.py', async () => {
        const silentWav = path.join(tmpDir, 'silent.wav');
        generateWavFixture(silentWav, 'silent');
        const res = runAudioProbe(['validate-file', silentWav, '--kind', 'sfx']);
        assert.notEqual(res.status, 0, 'Silent WAV must be rejected (rc != 0)');
        assert.equal(res.parsed.ok, false);
        assert.ok(
          res.parsed.errors.some((e) => /RMS|silent|Peak/i.test(e)),
          `Expected RMS/silent error, got ${JSON.stringify(res.parsed.errors)}`
        );
        return { rejectedWith: res.parsed.errors };
      })
    );

    tests.push(
      await runTest('T2.A.2', 'Audio Boundary: hard-clipped WAV fixture rejected by audio_probe.py', async () => {
        const clippedWav = path.join(tmpDir, 'clipped.wav');
        generateWavFixture(clippedWav, 'clipped');
        const res = runAudioProbe(['validate-file', clippedWav, '--kind', 'sfx']);
        assert.notEqual(res.status, 0, 'Hard-clipped WAV must be rejected (rc != 0)');
        assert.equal(res.parsed.ok, false);
        assert.ok(
          res.parsed.errors.some((e) => /clipping/i.test(e)),
          `Expected clipping error, got ${JSON.stringify(res.parsed.errors)}`
        );
        return { rejectedWith: res.parsed.errors };
      })
    );

    tests.push(
      await runTest('T2.A.3', 'Audio Boundary: 0-byte & corrupt MP3/WAV rejected cleanly', async () => {
        const zeroFile = path.join(tmpDir, 'empty.mp3');
        fs.writeFileSync(zeroFile, Buffer.alloc(0));
        const res0 = runAudioProbe(['validate-file', zeroFile, '--kind', 'bgm']);
        assert.notEqual(res0.status, 0);
        assert.equal(res0.parsed.ok, false);

        const corruptFile = path.join(tmpDir, 'corrupt.mp3');
        fs.writeFileSync(corruptFile, '<html>not an mp3</html>', 'utf8');
        const resBad = runAudioProbe(['validate-file', corruptFile, '--kind', 'bgm']);
        assert.notEqual(resBad.status, 0);
        assert.equal(resBad.parsed.ok, false);
        return { zeroErrors: res0.parsed.errors, corruptErrors: resBad.parsed.errors };
      })
    );

    tests.push(
      await runTest('T2.A.4', 'Audio Boundary: >5s dead-air gap inside audio rejected by audio_probe.py', async () => {
        const deadAirWav = path.join(tmpDir, 'deadair.wav');
        generateWavFixture(deadAirWav, 'deadair');
        const res = runAudioProbe([
          'validate-file',
          deadAirWav,
          '--kind',
          'bgm',
          '--min-duration',
          '5',
          '--max-duration',
          '30',
        ]);
        assert.notEqual(res.status, 0, 'Prolonged >5s dead-air must be rejected');
        assert.equal(res.parsed.ok, false);
        assert.ok(
          res.parsed.errors.some((e) => /dead-air/i.test(e)),
          `Expected dead-air error, got ${JSON.stringify(res.parsed.errors)}`
        );
        return { rejectedWith: res.parsed.errors };
      })
    );

    tests.push(
      await runTest('T2.A.5', 'Audio Boundary: Archive literal (inst.) vs (Inst.) & subpackage budget cap', async () => {
        const archiveNames = [
          '00-序曲(inst.).mp3',
          '06-天堂漫游舞(inst.).mp3',
          '10-花鸟鱼谐谑曲(inst.).mp3',
          '11-生命展开部(inst.).mp3',
          '16-在濒临毁灭的大地上(inst.).mp3',
        ];
        const goodArch = path.join(tmpDir, 'arch_good');
        fs.mkdirSync(goodArch, { recursive: true });
        for (const n of archiveNames) fs.writeFileSync(path.join(goodArch, n), Buffer.from('ID3mock'));
        const okRes = runAudioProbe(['check-archive', goodArch]);
        assert.equal(okRes.status, 0, `Expected valid archive with (inst.) to pass: ${JSON.stringify(okRes.parsed)}`);

        const badUpperArch = path.join(tmpDir, 'arch_bad_upper');
        fs.mkdirSync(badUpperArch, { recursive: true });
        for (const n of archiveNames) fs.writeFileSync(path.join(badUpperArch, n), Buffer.from('ID3mock'));
        fs.writeFileSync(path.join(badUpperArch, '00-序曲(Inst.).wav'), Buffer.from('RIFFmock'));
        const badUpperRes = runAudioProbe(['check-archive', badUpperArch]);
        assert.notEqual(badUpperRes.status, 0, 'Capitalized (Inst.) intermediate file MUST fail archive check');
        assert.ok(badUpperRes.parsed.errors.some((e) => e.includes('(inst.)')));

        const badMissingArch = path.join(tmpDir, 'arch_bad_missing');
        fs.mkdirSync(badMissingArch, { recursive: true });
        for (const n of archiveNames) fs.writeFileSync(path.join(badMissingArch, n), Buffer.from('ID3mock'));
        fs.writeFileSync(path.join(badMissingArch, '06-天堂漫游舞_stem.mscz'), Buffer.from('mscz'));
        const badMissingRes = runAudioProbe(['check-archive', badMissingArch]);
        assert.notEqual(badMissingRes.status, 0, 'Intermediate file missing (inst.) MUST fail archive check');

        const badNestedArch = path.join(tmpDir, 'arch_bad_nested');
        fs.mkdirSync(path.join(badNestedArch, 'stems'), { recursive: true });
        for (const n of archiveNames) fs.writeFileSync(path.join(badNestedArch, n), Buffer.from('ID3mock'));
        fs.writeFileSync(path.join(badNestedArch, 'stems', '00-序曲_bass.wav'), Buffer.from('RIFFmock'));
        const badNestedRes = runAudioProbe(['check-archive', badNestedArch]);
        assert.notEqual(badNestedRes.status, 0, 'Nested intermediate file missing (inst.) MUST fail recursive archive check');

        const badZeroArch = path.join(tmpDir, 'arch_bad_zero');
        fs.mkdirSync(badZeroArch, { recursive: true });
        for (const n of archiveNames) fs.writeFileSync(path.join(badZeroArch, n), Buffer.from('ID3mock'));
        fs.writeFileSync(path.join(badZeroArch, '00-序曲(inst.).mscz'), Buffer.alloc(0));
        const badZeroRes = runAudioProbe(['check-archive', badZeroArch]);
        assert.notEqual(badZeroRes.status, 0, '0-byte intermediate file inside archive MUST fail check-archive');

        // Subpackage tight-cap negative probe
        const tightCap = runAudioProbe(['check-budget', REPO_ROOT, '--subpkg-cap', '1']);
        // Even if subpackages don't exist yet (size 0), 0 < 1, so only fail if existing audio > 1 byte:
        if (fs.existsSync(path.join(REPO_ROOT, 'minigame/static/subpkg-bgm-1/00_overture.mp3'))) {
          assert.notEqual(tightCap.status, 0, 'Oversized subpackage cap must fail');
        }
        return {
          upperRejected: badUpperRes.parsed.errors,
          missingRejected: badMissingRes.parsed.errors,
          nestedRejected: badNestedRes.parsed.errors,
        };
      })
    );

    const urlBase = server.baseUrl;

    // --- Tier 2.B: Web Boundaries (T2.B.1 - T2.B.5) ---
    tests.push(
      await runTest('T2.B.1', 'Web Boundary: Pre-gesture autoplay guard & clean first-click audio unlock', async () => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          await page.waitForTimeout(300);
          const preGestureThrows = await page.evaluate(() =>
            window.__audioEvents.filter((e) => e.op === 'play_threw')
          );
          assert.deepEqual(preGestureThrows, [], 'Audio playback threw synchronously before gesture');
          await page.locator('.nav-item', { hasText: '角色图鉴' }).click();
          await page.waitForTimeout(300);
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { preGestureEvents: await page.evaluate(() => window.__audioEvents.length) };
        } finally {
          await ctx.close();
        }
      })
    );

    tests.push(
      await runTest('T2.B.2', 'Web Boundary: Reduced motion (combat-reduced & prefers-reduced-motion) disables CSS motion', async () => {
        // Part A: User-toggled combat-reduced preference
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        let reducedState;
        try {
          await page.goto(`${urlBase}/ui/settings`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          const reducedBox = page.getByLabel('减少动态效果');
          if (!(await reducedBox.isChecked())) {
            await reducedBox.check();
          }
          const saveBtn = page.getByRole('button', { name: '保存个人偏好' });
          if (await saveBtn.isEnabled()) {
            await saveBtn.click();
            await page.waitForTimeout(200);
          }
          reducedState = await page.evaluate(() => {
            const nav = document.querySelector('.nav-item');
            return {
              datasetReduced: document.documentElement.dataset.reduced,
              storageReduced: localStorage.getItem('combat-reduced'),
              navTransition: nav ? getComputedStyle(nav).transitionDuration : '',
            };
          });
          assert.equal(reducedState.datasetReduced, 'true');
          assert.equal(reducedState.storageReduced, 'true');
          assert.equal(reducedState.navTransition, '0s', 'Reduced motion must force 0s transitionDuration');
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
        } finally {
          await ctx.close();
        }

        // Part B: Independent fresh browser context with OS prefers-reduced-motion: reduce (no combat-reduced storage)
        const ctxOs = await browser.newContext({ reducedMotion: 'reduce' });
        const pageOs = await ctxOs.newPage();
        const collectorOs = await installAudioSpy(pageOs);
        try {
          await pageOs.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await pageOs.locator('.nav-stack').waitFor({ timeout: 15000 });
          const osClassicState = await pageOs.evaluate(() => {
            const nav = document.querySelector('.nav-item');
            return {
              storageReduced: localStorage.getItem('combat-reduced'),
              navTransition: nav ? getComputedStyle(nav).transitionDuration : '',
            };
          });
          assert.notEqual(osClassicState.storageReduced, 'true', 'Fresh context must not have combat-reduced=true');
          assert.equal(osClassicState.navTransition, '0s', 'OS prefers-reduced-motion:reduce must force 0s transitionDuration');

          await pageOs.goto(`${urlBase}/ui/autochess`, { waitUntil: 'domcontentloaded' });
          await pageOs.locator('button.ac-pve-start-btn').click();
          await pageOs.locator('.ac-page-playing').waitFor({ timeout: 20000 });
          await pageOs.waitForFunction(
            () => document.querySelector('.ac-page-playing')?.dataset.motion === 'minimal'
          );
          await waitForAudioSpyIdle(collectorOs);
          assertCleanRuntime(collectorOs);
          return { reducedState, osClassicState };
        } finally {
          await ctxOs.close();
        }
      })
    );

    tests.push(
      await runTest('T2.B.3', 'Web Boundary: Sound mute & volume=0 suppresses SFX play and pauses/mutes BGM', async () => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/autochess`, { waitUntil: 'domcontentloaded' });
          await page.locator('button.ac-pve-start-btn').click();
          await page.locator('.ac-page-playing').waitFor({ timeout: 20000 });
          await ensurePrepReadyForCombat(page);
          await page.waitForTimeout(350);

          // Verify unmuted SFX actually fires before testing mute (prevents vacuous pass)
          const beforeUnmutedIdx = await page.evaluate(() => window.__audioEvents.length);
          await page.getByRole('button', { name: /刷新商店|免费刷新/ }).click();
          await page.waitForTimeout(250);
          const sfxWhileUnmuted = await page.evaluate((idx) =>
            window.__audioEvents
              .slice(idx)
              .filter((e) => e.op === 'play' && e.src.includes('autochess-audio') && !e.src.includes('/bgm/')),
            beforeUnmutedIdx
          );
          assert.ok(
            sfxWhileUnmuted.length >= 1,
            `Expected >= 1 unmuted SFX .play() on 刷新商店 before testing mute, got ${JSON.stringify(sfxWhileUnmuted)}`
          );

          const soundToggle = page.getByRole('button', { name: '音效：开', exact: true });
          await soundToggle.click();
          await page.getByRole('button', { name: '音效：关', exact: true }).waitFor();

          const beforeIdx = await page.evaluate(() => window.__audioEvents.length);
          await page.getByRole('button', { name: /刷新商店|免费刷新/ }).click();
          await page.waitForTimeout(250);
          const sfxWhileMuted = await page.evaluate((idx) =>
            window.__audioEvents
              .slice(idx)
              .filter((e) => e.op === 'play' && e.src.includes('autochess-audio') && !e.src.includes('/bgm/')),
            beforeIdx
          );
          assert.deepEqual(sfxWhileMuted, [], 'Muted sound must not fire SFX .play()');

          // Also verify BGM mute/volume=0 if BGM UI exists
          await page.locator('button.ac-mode-switch').click();
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          await page.locator('.nav-item', { hasText: '设置' }).click();
          await page.waitForTimeout(250);
          const bgmVol = page.getByLabel(/背景音乐音量|音乐音量|BGM.*音量/i).first();
          assert.ok((await bgmVol.count()) > 0, 'Expected BGM volume control in Settings');
          await bgmVol.fill('0');
          await page.waitForTimeout(200);
          const activeBgmMuted = await page.evaluate(() => {
            const bgms = window.__audioElements.filter((el) => (el.currentSrc || el.src || '').includes('/bgm/'));
            return {
              bgmCount: bgms.length,
              allMutedOrPaused: bgms.length >= 1 && bgms.every((el) => el.paused || el.muted || el.volume === 0),
            };
          });
          assert.ok(activeBgmMuted.bgmCount >= 1, 'Expected >= 1 BGM audio element to verify mute/volume=0 (no vacuous truth)');
          assert.equal(activeBgmMuted.allMutedOrPaused, true, 'BGM elements must be paused/muted/volume=0 when BGM volume is 0');
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { sfxWhileMuted: 0, ...activeBgmMuted };
        } finally {
          await ctx.close();
        }
      })
    );

    tests.push(
      await runTest('T2.B.4', 'Web Boundary: Corrupt localStorage JSON payloads recover gracefully with zero pageerrors', async () => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.addInitScript(() => {
            localStorage.setItem('autochess-motion-v1', '{corrupt-json');
            localStorage.setItem('autocombat-bgm-v1', 'not-valid-json[');
            localStorage.setItem('combat-preferences', '<<<bad>>>');
          });
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          await page.locator('button.classic-ac-switch').click();
          await page.locator('.ac-page-lobby').waitFor({ timeout: 15000 });
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { recoveredCleanly: true };
        } finally {
          await ctx.close();
        }
      })
    );

    tests.push(
      await runTest('T2.B.5', 'Web Boundary: Rapid navigation & SPA HTML-fallback rejection guard', async () => {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        const collector = await installAudioSpy(page);
        try {
          await page.goto(`${urlBase}/ui/`, { waitUntil: 'domcontentloaded' });
          await page.locator('.nav-stack').waitFor({ timeout: 15000 });
          for (const label of ['角色图鉴', '自由对战', '锦标赛', '设置', '战术大厅']) {
            await page.locator('.nav-item', { hasText: label }).click();
            await page.waitForTimeout(40);
          }
          await page.waitForTimeout(300);

          const playingBgmCount = await page.evaluate(() =>
            window.__audioElements.filter(
              (el) => (el.currentSrc || el.src || '').includes('/bgm/') && !el.paused
            ).length
          );
          assert.ok(playingBgmCount <= 1, `Expected <= 1 simultaneous playing BGM element, got ${playingBgmCount}`);

          // Verify SPA fallback probe on a nonexistent audio path is caught by validateAudioResponseRecord
          const missingResp = await page.request.get(`${urlBase}/ui/autochess-audio/bgm/__nonexistent__.mp3`);
          const missingBody = await missingResp.body();
          const missingRec = {
            url: `${urlBase}/ui/autochess-audio/bgm/__nonexistent__.mp3`,
            status: missingResp.status(),
            contentType: missingResp.headers()['content-type'] || '',
            byteLength: missingBody.length,
            magic: classifyMagic(missingBody, '__nonexistent__.mp3'),
            isHtmlFallback:
              (missingResp.headers()['content-type'] || '').includes('text/html') ||
              classifyMagic(missingBody, '__nonexistent__.mp3') === 'html',
          };
          const guardErrors = validateAudioResponseRecord(missingRec);
          assert.ok(guardErrors.length >= 1, 'Expected missing audio SPA fallback to be caught');
          await waitForAudioSpyIdle(collector);
          assertCleanRuntime(collector);
          return { playingBgmCount, guardErrors };
        } finally {
          await ctx.close();
        }
      })
    );

    // --- Tier 2.C: MiniGame Boundaries (T2.C.1 - T2.C.5) ---
    tests.push(
      await runTest('T2.C.1', 'MiniGame Boundary: Combat phase suppresses gameplay SFX while preserving menuFeedback cues', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.evaluate(() => window.__wxMock.tapText('星序棋盘 · 常态局'));
          await page.waitForFunction(
            () => Boolean(window.__wxMock?.state?.mainCanvasSpy?.findText('常态演习局')),
            null,
            { timeout: 5000 }
          );
          await page.evaluate(() => window.__wxMock.tapText('常态演习局'));
          await page.waitForFunction(
            () => Boolean(window.__wxMock?.state?.mainCanvasSpy?.findText('4 人局')),
            null,
            { timeout: 5000 }
          );
          await page.evaluate(() => window.__wxMock.tapText('4 人局'));
          await page.waitForFunction(
            () => Boolean(window.__wxMock?.state?.mainCanvasSpy?.findText('开启 4 人演习')),
            null,
            { timeout: 5000 }
          );
          await page.evaluate(() => window.__wxMock.tapText('开启 4 人演习'));
          await page.waitForFunction(
            () => Boolean(window.__wxMock?.state?.mainCanvasSpy?.findText('开始战斗')),
            null,
            { timeout: 5000 }
          );
          await page.evaluate(() => window.__wxMock.tapText('开始战斗'));
          await page.waitForFunction(
            () => {
              const s = window.__wxMock?.state?.mainCanvasSpy;
              return Boolean(s && !s.findText('开始战斗') && s.findText(/战斗演算中|战斗中/));
            },
            null,
            { timeout: 5000 }
          );
          await page.waitForTimeout(200);

          // Wait for WxFeedback 9 core SFX contexts + onCanplay microtasks before checking combat suppression/menuFeedback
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

          // Test non-menu gameplay SFX suppression during combat via MatchScene's non-menu speed toggle
          let nonMenuCombatSfx = 0;
          const hasSpeedBtn = await page.evaluate(() =>
            Boolean(window.__wxMock.state.mainCanvasSpy.findText(/×\s*速度/))
          );
          if (hasSpeedBtn) {
            const idxNonMenu = await page.evaluate(() => window.__wxMock.state.audioEvents.length);
            await page.evaluate(() => window.__wxMock.tapText(/×\s*速度/));
            await page.waitForTimeout(120);
            nonMenuCombatSfx = await page.evaluate(
              (idx) =>
                window.__wxMock.state.audioEvents
                  .slice(idx)
                  .filter((e) => e.type === 'play' && !e.src.includes('.mp3')).length,
              idxNonMenu
            );
            assert.equal(
              nonMenuCombatSfx,
              0,
              `Non-menu gameplay control during combat MUST suppress SFX, got ${nonMenuCombatSfx} play(s)`
            );
          }

          // Tap MatchScene topbar menu button (prefer '百科' if present, and verify '← 大厅') during combat
          const hasWikiInMatch = await page.evaluate(() =>
            Boolean(window.__wxMock.state.mainCanvasSpy.findText('百科'))
          );
          let wikiMenuSfx = 0;
          if (hasWikiInMatch) {
            const idxWiki = await page.evaluate(() => window.__wxMock.state.audioEvents.length);
            await page.evaluate(() => window.__wxMock.tapText('百科'));
            await page.waitForTimeout(150);
            wikiMenuSfx = await page.evaluate(
              (idx) =>
                window.__wxMock.state.audioEvents
                  .slice(idx)
                  .filter((e) => e.type === 'play' && !e.src.includes('.mp3')).length,
              idxWiki
            );
            await page.evaluate(() => {
              if (window.__wxMock.state.mainCanvasSpy.findText('✕')) {
                window.__wxMock.tapText('✕');
              }
            });
            await page.waitForTimeout(120);
          }

          const beforeLobbyIdx = await page.evaluate(() => window.__wxMock.state.audioEvents.length);
          await page.evaluate(() => window.__wxMock.tapText('← 大厅'));
          await page.waitForTimeout(200);
          const lobbyMenuSfx = await page.evaluate(
            (idx) =>
              window.__wxMock.state.audioEvents
                .slice(idx)
                .filter((e) => e.type === 'play' && !e.src.includes('.mp3')).length,
            beforeLobbyIdx
          );

          assert.deepEqual(errors, []);
          assert.ok(
            lobbyMenuSfx >= 1 || wikiMenuSfx >= 1,
            `MatchScene topbar menu button tap during combat must emit menuFeedback SFX (lobbyMenuSfx=${lobbyMenuSfx}, wikiMenuSfx=${wikiMenuSfx})`
          );
          return { nonMenuCombatSfx, hasSpeedBtn, lobbyMenuSfx, wikiMenuSfx };
        } finally {
          await ctx.close();
        }
      })
    );

    tests.push(
      await runTest('T2.C.2', 'MiniGame Boundary: minimal quality disables transitions & balances save/restore across all scenes', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT, {
            initialStorage: {
              'autochess-motion-v1': { quality: 'minimal', sound: true, volume: 0.4, vibration: false, shake: false, flash: false },
            },
          });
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
          // Wait past MiniGameApp.ts's 240ms switchToLobby() transitionAt window before opening Settings modal
          await page.waitForTimeout(300);

          // Verify minimal quality disables modal/menu 60fps transition burst and persists minimal setting
          const minimalModal = await page.evaluate(
            () =>
              new Promise((resolve) => {
                const spy = window.__wxMock.state.mainCanvasSpy;
                window.__wxMock.tapText('⚙');
                const f0 = spy.frameCount;
                const t0 = performance.now();
                setTimeout(() => {
                  const f1 = spy.frameCount;
                  const t1 = performance.now();
                  resolve({
                    minimalModalFps: ((f1 - f0) * 1000) / Math.max(1, t1 - t0),
                    hasSettings: Boolean(spy.findText(/显示、动效与.*设置|动效、反馈与操作设置/)),
                    hasMinimalLabel: Boolean(spy.findText('极简')),
                    storedQuality: wx.getStorageSync('autochess-motion-v1')?.quality,
                  });
                }, 180);
              })
          );
          await page.evaluate(() => window.__wxMock.tapText('完成'));
          await page.waitForTimeout(100);

          const spyStats = await page.evaluate(() => {
            const s = window.__wxMock.state.mainCanvasSpy;
            return { depth: s.depth, underflows: s.underflows, frameCount: s.frameCount };
          });
          assert.deepEqual(errors, []);
          assert.equal(spyStats.underflows, 0);
          assert.equal(spyStats.depth, 0);
          assert.ok(spyStats.frameCount >= 3);
          assert.equal(minimalModal.hasSettings, true);
          assert.equal(minimalModal.hasMinimalLabel, true, 'Minimal quality label must remain active');
          assert.equal(minimalModal.storedQuality, 'minimal');
          assert.ok(
            minimalModal.minimalModalFps <= 40,
            `Minimal quality must disable 60fps menu/modal animations, got ${minimalModal.minimalModalFps.toFixed(1)} fps`
          );
          return { ...spyStats, minimalModalFps: Number(minimalModal.minimalModalFps.toFixed(1)) };
        } finally {
          await ctx.close();
        }
      })
    );

    tests.push(
      await runTest('T2.C.3', 'MiniGame Boundary: loadSubpackage failure falls back cleanly to HTTPS /ui/autochess-audio/bgm/', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT, {
            failSubpackages: true,
          });
          await page.evaluate(() => window.__wxMock.tapText('百科图鉴'));
          await page.waitForTimeout(450);

          const bgmInfo = await page.evaluate(() => {
            const bgmCtx = window.__wxMock.state.audioContexts.find((c) => c.src.includes('.mp3'));
            return {
              subpackagesAttempted: window.__wxMock.state.subpackagesLoaded.length,
              bgmSrc: bgmCtx?.src || '',
              playCount: bgmCtx?.playCount || 0,
            };
          });
          assert.deepEqual(errors, []);
          assert.ok(bgmInfo.subpackagesAttempted >= 1);
          assert.match(
            bgmInfo.bgmSrc,
            /^https?:\/\/.+\/autochess-audio\/bgm\/.+\.mp3$/,
            `Expected HTTPS fallback URL on loadSubpackage failure, got ${bgmInfo.bgmSrc}`
          );
          assert.ok(bgmInfo.playCount >= 1);
          return bgmInfo;
        } finally {
          await ctx.close();
        }
      })
    );

    tests.push(
      await runTest('T2.C.4', 'MiniGame Boundary: InnerAudioContext.onError does not crash app or freeze rendering', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT, {
            failSrcPattern: '.mp3',
          });
          await page.evaluate(() => window.__wxMock.tapText('百科图鉴'));
          await page.waitForTimeout(350);
          const beforeFrames = await page.evaluate(() => window.__wxMock.state.mainCanvasSpy.frameCount);
          await page.waitForTimeout(200);
          const afterFrames = await page.evaluate(() => window.__wxMock.state.mainCanvasSpy.frameCount);
          assert.deepEqual(errors, [], `Expected zero pageerrors on audio onError, got ${JSON.stringify(errors)}`);
          assert.ok(afterFrames > beforeFrames, 'Render loop stalled after InnerAudioContext.onError');
          return { framesProgressed: afterFrames - beforeFrames };
        } finally {
          await ctx.close();
        }
      })
    );

    tests.push(
      await runTest('T2.C.5', 'MiniGame Boundary: Corrupt wx storage recovers safely to default settings & BGM config', async () => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors } = await bootMiniGameDistInPage(page, REPO_ROOT, {
            initialStorage: {
              'autochess-motion-v1': '{corrupt-wx-storage',
              'autocombat-bgm-v1': 'invalid-json',
            },
          });
          await page.evaluate(() => window.__wxMock.tapText('⚙'));
          await page.waitForTimeout(200);
          const hasSettings = await page.evaluate(() =>
            Boolean(window.__wxMock.state.mainCanvasSpy.findText(/显示、动效与.*设置|动效、反馈与操作设置/))
          );
          assert.deepEqual(errors, []);
          assert.equal(hasSettings, true);
          return { recoveredSettingsModal: true };
        } finally {
          await ctx.close();
        }
      })
    );
  } finally {
    await browser.close();
    await server.stop();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {
      /* ignore transient Windows file lock */
    }
  }

  const passed = tests.filter((t) => t.ok).length;
  return {
    tier: 2,
    suite: 'boundaries',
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
