const assert = require('node:assert/strict');
const path = require('node:path');
const {createRequire} = require('node:module');
const {chromium} = createRequire(path.resolve(__dirname, '../../../frontend/package.json'))('playwright');

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:8895';

async function inViewport(page, ...selectors) {
  const viewport = page.viewportSize();
  for (const selector of selectors) {
    const bounds = await page.locator(selector).boundingBox();
    assert.ok(bounds && bounds.width > 0 && bounds.height > 0, selector);
    assert.ok(bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= viewport.width + 1 &&
      bounds.y + bounds.height <= viewport.height + 1, `${selector} outside viewport: ${JSON.stringify(bounds)}`);
  }
  const size = await page.evaluate(() => ({height: document.documentElement.scrollHeight,
    width: document.documentElement.scrollWidth}));
  assert.ok(size.height <= viewport.height + 1 && size.width <= viewport.width + 1, JSON.stringify(size));
}

(async () => {
  const browser = await chromium.launch({channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport:{width:320, height:568}, isMobile:true, hasTouch:true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const request = async (route, data) => {
      const url = base + '/api/ui' + route;
      const response = data ? await page.request.post(url, {data}) : await page.request.get(url);
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    await request('/session', {name:'手机战斗验证'});
    let room = await request('/rooms', {team_a:['Y1'], team_b:['Y2'], seed:19, local:true});
    const route = '/rooms/' + room.code;
    await page.goto(base + '/ui/battle?room=' + room.code, {waitUntil:'domcontentloaded'});
    const board = page.getByRole('group', {name:'10乘10战术棋盘'});
    await board.waitFor();
    await inViewport(page, '.battle-heading', '.arena-panel', '.action-dock', '.classic-mobile-toolbar');

    const actor = room.snapshot.units[0];
    await board.getByRole('button', {name:new RegExp(actor.name + '，')}).tap();
    await page.getByRole('button', {name:'调整站位'}).tap();
    const move = board.getByRole('button', {name:'位置 D4', exact:true});
    await move.tap();
    const confirmation = page.getByRole('dialog', {name:'确认本次行动'});
    await confirmation.getByRole('button', {name:'确认行动'}).tap({timeout:5000});
    await board.getByRole('button', {name:new RegExp(actor.name + '，D4')}).waitFor();

    room = await request(route);
    const other = room.snapshot.units.find(unit => unit.uid !== actor.uid);
    await request(route + '/action', {command:'.a m E4', actor:other.uid, revision:room.revision,
      request_id:'mobile-setup-second-unit'});
    await board.getByRole('button', {name:new RegExp(other.name + '，E4')}).waitFor();
    await page.getByRole('button', {name:'开始演习'}).tap();
    await page.getByRole('button', {name:'全部技能', exact:true}).tap();
    const skills = page.getByRole('dialog', {name:'全部技能'});
    await skills.getByRole('button', {name:/基本攻击/}).tap();
    await inViewport(page, '.arena-panel', '.action-dock', '.skill-selection-note', '.classic-mobile-toolbar');
    room = await request(route);
    const target = room.snapshot.units.find(unit => unit.uid !== room.snapshot.turn.uid);
    await board.getByRole('button', {name:new RegExp(target.name + '，')}).tap();
    await confirmation.getByRole('button', {name:'确认行动'}).tap({timeout:5000});
    const reaction = page.locator('.reaction-panel');
    await reaction.waitFor();
    await inViewport(page, '.arena-panel', '.reaction-panel', '.classic-mobile-toolbar');
    await reaction.getByRole('button', {name:'闪避'}).tap();
    await reaction.waitFor({state:'hidden'});

    const toolbar = page.getByRole('navigation', {name:'战斗面板'});
    for (const [button, title] of [['阵容','参战阵容'],['战报','战斗信息'],['角色','战斗信息'],['战术','战术设置']]) {
      await toolbar.getByRole('button', {name:button, exact:true}).tap();
      const panel = page.getByRole('dialog', {name:title});
      await panel.waitFor();
      await panel.getByRole('button', {name:'关闭', exact:true}).tap();
      await panel.waitFor({state:'hidden'});
    }
    await toolbar.getByRole('button', {name:'回放'}).tap();
    const playback = page.getByRole('dialog', {name:'播放与回顾'});
    await playback.getByRole('slider', {name:'战斗事件时间线'}).press('Home');
    await page.getByText('历史回顾', {exact:true}).waitFor();
    await playback.getByRole('button', {name:'关闭', exact:true}).tap();
    await page.getByRole('region', {name:'观战快捷操作'}).getByRole('button', {name:'回到实时'}).tap();

    await page.setViewportSize({width:844, height:390});
    await inViewport(page, '.battle-heading', '.arena-panel', '.action-dock', '.classic-mobile-toolbar');
    const arena = await page.locator('.arena-panel').boundingBox();
    const dock = await page.locator('.action-dock').boundingBox();
    assert.ok(arena.x + arena.width <= dock.x, 'landscape places actions beside the board');

    await page.setViewportSize({width:1280, height:900});
    await page.locator('.team-panel').waitFor();
    await page.locator('.detail-panel').waitFor();
    assert.equal(await toolbar.count(), 0);

    const spectator = await request('/rooms', {team_a:['Y1'], team_b:['Y2'], seed:20, local:true,
      map_size:'16x16', ai_slots:['Y:Y1','X:Y2']});
    await page.setViewportSize({width:390, height:844});
    await page.goto(base + '/ui/battle?room=' + spectator.code, {waitUntil:'domcontentloaded'});
    await page.getByRole('group', {name:'16乘16战术棋盘'}).waitFor();
    await page.getByRole('button', {name:'开始演习'}).tap();
    const watch = page.getByRole('region', {name:'观战快捷操作'});
    await watch.getByRole('button', {name:'暂停 AI'}).tap();
    await watch.getByRole('button', {name:'播放 AI'}).waitFor();
    await inViewport(page, '.arena-panel', '.classic-watch-controls', '.classic-mobile-toolbar');
    await watch.getByRole('button', {name:'AI 单步'}).tap();
    assert.deepEqual(errors, []);
    console.log('Classic mobile: 320px portrait, landscape, movement, attack, reaction, panels, replay and desktop verified.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
