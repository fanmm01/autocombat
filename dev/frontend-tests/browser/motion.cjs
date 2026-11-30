const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('node:module').createRequire(path.resolve(__dirname, '../../../frontend/package.json'))('playwright');
const base = process.env.UI_BASE_URL;
const artifacts = process.env.UI_TEST_ARTIFACTS;

(async () => {
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1050 } });
    const errors = [], requested = []; let state, seq = 0;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/ui/autochess/matches/*/action', async route => {
      const body = route.request().postDataJSON();
      if (body.action === 'start_combat') {
        const response = await route.fetch(); const data = await response.json(); state = data.match;
        return route.fulfill({ json: data });
      }
      if (body.action !== 'step_combat' || !state) return route.continue();
      requested.push(body.steps); assert.equal(body.steps, 4);
      const frames = state.combat_frames.slice(), kinds = ['fire', 'frost', 'star', 'blood', 'heal', 'summon', 'slash', 'lightning', 'shadow', 'arcane', 'shield'];
      for (let i = 0; i < 4; i++) {
        const snapshot = structuredClone(frames.at(-1).snapshot);
        const actor = snapshot.units.find(u => u.team === 'Y'), target = snapshot.units.find(u => u.team === 'X');
        seq++; target.hp = Math.max(1, target.hp - 1);
        const frame = { seq, round: 1, actor_uid: actor.uid, actor_name: actor.name, team: 'Y', cmd: '', reason: '动效验收', lines: [], snapshot,
          vfx_events: [{ type: 'action', actor_uid: actor.uid, from_coord: actor.coord, target_uids: [target.uid], to_coords: [target.coord],
            vfx_kind: kinds[(seq - 1) % kinds.length], delivery: 'projectile', skill_name: '星序试演', popups: [{ uid: target.uid, coord: target.coord, kind: 'dmg', text: '-1' }] }] };
        frames.push(frame);
      }
      state = { ...state, combat_frames: frames, live_snapshot: frames.at(-1).snapshot };
      if (seq >= 12) state = { ...state, phase: 'round_result', round_result_deadline: Date.now() / 1000 + 15,
        last_round_report: { round: 1, opponent_name: '动效验收对手', won: true, battle_rounds: 1, timeout: false, hp_damage: 0, telemetry: [], mvp: null } };
      return route.fulfill({ json: { ok: true, message: '', match: state, ui_events: [] } });
    });
    await page.goto(base + '/ui/autochess');
    await page.getByRole('button', { name: '开启单人 / PvE 对局', exact: false }).click();
    await page.locator('.ac-board-svg').waitFor();
    await page.getByLabel('动效品质').selectOption('smooth');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('autochess-motion-v1')).quality), 'smooth');
    await page.getByLabel('音效音量').fill('0.2');
    await page.getByRole('button', { name: '音效：开', exact: true }).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('autochess-motion-v1')).sound), false);
    const start = page.getByRole('button', { name: /开始战斗|准备开战|开战/ }).first();
    await page.evaluate(() => {
      window.__motionFrames = [];
      const svg = document.querySelector('.ac-board-svg');
      new MutationObserver(() => {
        const n = Number(svg.dataset.frameSeq); if (n > 0 && !window.__motionFrames.includes(n)) window.__motionFrames.push(n);
      }).observe(svg, { attributes: true, attributeFilter: ['data-frame-seq'] });
    });
    await start.click();
    await page.locator('.ac-canvas-vfx canvas').waitFor();
    await page.getByRole('button', { name: /1x|1×|1倍/ }).click();
    await page.getByRole('button', { name: /2x|2×|2倍/ }).click();
    // Inspect all intermediate frames rather than only the most recent response frame.
    try {
      await page.waitForFunction(() => document.querySelector('.ac-board-svg')?.dataset.frameSeq === '12', null, { timeout: 20000 });
    } catch (error) {
      console.error(JSON.stringify({ requested, seq, errors, dom: await page.locator('.ac-page-playing').innerText(), observed: await page.evaluate(() => window.__motionFrames) }));
      if (artifacts) await page.screenshot({ path: path.join(artifacts, 'motion-browser-failed.png'), fullPage: true });
      throw error;
    }
    const observed = await page.evaluate(() => window.__motionFrames);
    assert.deepEqual(observed, Array.from({ length: 12 }, (_, i) => i + 1));
    assert.ok(requested.length >= 3);
    assert.equal(await page.locator('.ac-canvas-vfx').getAttribute('pointer-events'), 'none');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.querySelector('.ac-page-playing')?.dataset.motion === 'minimal');
    if (artifacts) { fs.mkdirSync(artifacts, { recursive: true }); await page.screenshot({ path: path.join(artifacts, 'motion-browser.png'), fullPage: true }); }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ checks: ['12 sequential action frames', 'steps:4 prefetch', 'Canvas/SVG coexistence', 'persistent settings', 'reduced motion', 'no runtime errors'], observed, requested }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
