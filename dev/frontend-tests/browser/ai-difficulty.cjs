const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { chromium } = createRequire(path.resolve(__dirname, '../../../frontend/package.json'))('playwright');

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:8895';

(async () => {
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/ui/autochess', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /4 人 AI 锦标大厅/ }).click();
    const slider = page.getByRole('slider', { name: '对手运营水平' });
    await slider.waitFor();
    await slider.focus();
    await slider.press('End');
    for (let i = 0; i < 3; i++) await slider.press('ArrowLeft');
    assert.equal(await slider.inputValue(), '85');
    const request = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/ui/autochess/matches'));
    const response = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/api/ui/autochess/matches'));
    await page.getByRole('button', { name: '开启单人 / PvE 对局' }).click();
    assert.equal((await request).postDataJSON().ai_config.strength, 85);
    const created = await response;
    assert.equal(created.status(), 200, await created.text());
    const state = (await created.json()).match;
    assert.equal(state.ai_config.strength, 85);
    assert.equal(state.ai_config.commander_policy, 'planner-v2');
    assert.equal(state.ai_config.combat_policy, 'heuristic-v2');
    const invalid = await page.request.post(base + '/api/ui/autochess/matches', {
      data: { mode: 'lobby4', ai_config: { strength: 101 } },
    });
    assert.equal(invalid.status(), 400);
    await page.reload({ waitUntil: 'networkidle' });
    const saved = await page.request.get(base + '/api/ui/autochess/matches/' + state.id);
    assert.equal((await saved.json()).match.ai_config.strength, 85);
    assert.deepEqual(errors, []);
    if (process.env.UI_TEST_ARTIFACTS) {
      fs.mkdirSync(process.env.UI_TEST_ARTIFACTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.UI_TEST_ARTIFACTS, 'ai-difficulty.png'), fullPage: true });
    }
    console.log('AI difficulty browser: slider, persisted config, shared combat policy and validation passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
