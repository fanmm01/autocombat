const assert = require('node:assert/strict');
const path = require('node:path');
const {createRequire} = require('node:module');
const {chromium} = createRequire(path.resolve(__dirname, '../../../frontend/package.json'))('playwright');

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:8895';

(async () => {
  const browser = await chromium.launch({channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const read = async (path, data) => {
      const response = data === undefined
        ? await page.request.get(base + '/api/ui' + path)
        : await page.request.post(base + '/api/ui' + path, {data});
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const watch = async code => {
      await page.goto(base + '/ui/battle?room=' + code, {waitUntil:'domcontentloaded'});
      await page.getByRole('group', {name:'10乘10战术棋盘'}).waitFor();
    };
    await read('/session', {name:'经典动效验证'});
    const room = await read('/rooms', {team_a:['Y1'], team_b:['Y2'], seed:19, local:true});
    const path = '/rooms/' + room.code;
    await watch(room.code);
    const board = page.getByRole('group', {name:'10乘10战术棋盘'});
    await board.waitFor();
    const unit = room.snapshot.units[0];
    const empty = ['D4', 'E4', 'F4'].find(coord =>
      coord !== unit.coord && !room.snapshot.map.occupants[coord] && !room.snapshot.map.obstacles[coord]);
    assert.ok(empty);
    await page.evaluate(() => {
      window.classicCueKinds = [];
      new MutationObserver(() => {
        for (const node of document.querySelectorAll('.classic-vfx-cue')) {
          window.classicCueKinds.push(node.dataset.step);
        }
      }).observe(document.body, {childList:true, subtree:true});
    });
    await read(path + '/action', {command:'.a m ' + empty, actor:unit.uid,
      revision:room.revision, request_id:'classic-vfx-move'});
    await page.waitForFunction(() => window.classicCueKinds.includes('move'));
    await board.getByRole('button', {name:new RegExp(unit.name + '，' + empty)}).waitFor();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.getByRole('slider', {name:'战斗事件时间线'}).focus();
    await page.keyboard.press('Home');
    await page.getByText('历史回顾', {exact:true}).waitFor();
    assert.equal(await page.locator('.classic-vfx-cue').count(), 0);
    await page.getByRole('button', {name:'回到实时'}).click();
    await board.getByRole('button', {name:new RegExp(unit.name + '，' + empty)}).waitFor();

    await page.emulateMedia({reducedMotion:'no-preference'});
    const automatic = await read('/rooms', {
      team_a:['Y1','Y8','Y19'], team_b:['Y2','Y10','Y18'], seed:22, local:true,
      ai_slots:['Y:Y1','Y:Y8','Y:Y19','X:Y2','X:Y10','X:Y18'],
    });
    const control = '/rooms/' + automatic.code + '/control';
    await watch(automatic.code);
    await page.evaluate(() => {
      window.classicPeak = {cues:0, elements:0};
      new MutationObserver(() => {
        window.classicPeak.cues = Math.max(window.classicPeak.cues, document.querySelectorAll('.classic-vfx-cue').length);
        window.classicPeak.elements = Math.max(window.classicPeak.elements, document.querySelectorAll('.classic-vfx-cue *').length);
      }).observe(document.body, {childList:true, subtree:true});
    });
    await read(control, {op:'speed', speed:4});
    await read(control, {op:'start'});
    await page.waitForFunction(() => document.querySelectorAll('.log-event.ai').length >= 12, {timeout:30000});
    await read(control, {op:'pause'});
    const peak = await page.evaluate(() => window.classicPeak);
    assert.ok(peak.cues > 0 && peak.cues <= 24, JSON.stringify(peak));
    assert.ok(peak.elements <= 160, JSON.stringify(peak));
    await watch(room.code);
    assert.equal(await page.locator('.classic-vfx-cue').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Classic VFX browser: SSE movement, history, reduced motion, 4× 3v3 and room cleanup passed.', peak);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
