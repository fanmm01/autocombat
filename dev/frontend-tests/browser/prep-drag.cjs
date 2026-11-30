const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { chromium } = createRequire(path.resolve(__dirname, '../../../frontend/package.json'))('playwright');

async function center(locator) {
  const box = await locator.boundingBox();
  assert.ok(box && box.height > 0 && box.width > 0);
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1520, height: 1420 }, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const cdp = await page.context().newCDPSession(page);
    const actions = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/action'))
        actions.push(request.postDataJSON().action);
    });
    await page.goto(process.env.UI_BASE_URL + '/ui/autochess');
    const [created] = await Promise.all([
      page.waitForResponse(res => res.url().endsWith('/matches') && res.request().method() === 'POST'),
      page.getByRole('button', { name: '开启单人 / PvE 对局', exact: false }).click(),
    ]);
    let state = (await created.json()).match;
    await page.locator('[data-ac-drag-source="shop"]').first().waitFor();
    const shop = () => page.locator('[data-ac-drag-source="shop"]').first();
    const board = state.player.board[0];
    const boardCell = page.locator(`[data-ac-drop-cell="${board.coord}"] > rect`).first();
    const bench = page.locator('[data-ac-bench-idx="2"]');
    const piece = id => page.locator(`[data-ac-owned-id="${id}"]`);
    const sourceCenter = async locator => {
      await locator.scrollIntoViewIfNeeded();
      const point = await center(locator);
      assert.ok(await locator.evaluate((source, { x, y }) => source.contains(document.elementFromPoint(x, y)), point),
        `Drag source is obscured at ${point.x},${point.y}`);
      return point;
    };
    const mouseDrag = async (fromLocator, toLocator) => {
      const from = await sourceCenter(fromLocator), to = await center(toLocator);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.locator('.ac-drag-piece').waitFor();
      await page.mouse.up();
    };
    const confirmed = async (count, action) => {
      const response = await page.waitForResponse(res => res.url().endsWith('/action') &&
        res.request().postDataJSON().action === action);
      const payload = await response.json();
      state = payload.match;
      assert.equal(actions.length, count);
      assert.equal(payload.ok, true, payload.message);
      return response.request().postDataJSON();
    };
    const cancelDrag = async (fromLocator, drop) => {
      const from = await sourceCenter(fromLocator);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 14, from.y);
      await page.locator('.ac-drag-piece').waitFor();
      const to = await center(drop);
      await page.mouse.move(to.x, to.y, { steps: 6 });
      await page.mouse.up();
      await page.locator('.ac-drag-piece').waitFor({ state: 'detached' });
    };
    await cancelDrag(shop(), shop());
    await cancelDrag(shop(), page.locator('[data-ac-sell-drop]'));
    await cancelDrag(shop(), page.locator('[data-ac-cancel-drop]'));
    assert.equal(actions.length, 0);
    let completed = confirmed(1, 'buy_to');
    await mouseDrag(shop(), bench);
    const buy = await completed;
    assert.deepEqual(buy.target, { location: 'bench', bench_idx: 2, occupant_id: null });
    const newUnit = state.player.bench.find(u => u.bench_idx === 2);
    await piece(newUnit.id).waitFor({ state: 'visible' });

    completed = confirmed(2, 'swap');
    await mouseDrag(piece(newUnit.id), boardCell);
    const swap = await completed;
    assert.deepEqual([swap.unit_a, swap.unit_b], [newUnit.id, board.id]);
    assert.equal(state.player.board.find(u => u.id === newUnit.id).coord, board.coord);
    assert.equal(state.player.bench.find(u => u.id === board.id).bench_idx, 2);
    await piece(board.id).waitFor({ state: 'visible' });
    await cancelDrag(piece(board.id), page.locator('[data-ac-cancel-drop]'));
    assert.equal(actions.length, 2);

    const from = await sourceCenter(shop()), to = await center(bench);
    completed = confirmed(3, 'buy_to');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
    await page.locator('.ac-drag-piece').waitFor();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const replace = await completed;
    assert.deepEqual(replace.target, { location: 'bench', bench_idx: 2, occupant_id: board.id });
    assert.equal(state.player.bench.find(u => u.id === board.id).bench_idx, 0);

    completed = confirmed(4, 'buy');
    await shop().locator('button').click();
    await completed;
    assert.deepEqual(actions, ['buy_to', 'swap', 'buy_to', 'buy']);
    assert.deepEqual(errors, []);
    await cdp.detach();
    await page.context().close();
    console.log('Mouse and touch drag, atomic replacement, guarded swap and one-request click verified.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
