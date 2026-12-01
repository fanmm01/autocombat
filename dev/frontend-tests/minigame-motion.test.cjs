const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const esbuild = createRequire(path.resolve(__dirname, '../../frontend/package.json'))('esbuild');
const root = path.resolve(__dirname, '../..');
function bundle(relative) {
  const code = esbuild.buildSync({ entryPoints: [path.join(root, relative)], bundle: true, platform: 'node', format: 'cjs', write: false,
    define: { 'import.meta.env': '{}' }, alias: { '@shared': path.join(root, 'frontend/src') }, logLevel: 'silent' }).outputFiles[0].text;
  const module = { exports: {} }; new Function('module', 'exports', 'require', code)(module, module.exports, require); return module.exports;
}
function setup() {
  const handlers = {}, drawn = [], saves = [];
  const createCanvas = () => {
    let depth = 0;
    const methods = { save: () => { depth++; }, restore: () => { assert.ok(depth > 0, 'balanced canvas restore'); depth--; },
      measureText: s => ({ width: String(s).length * 8 }), fillText: s => drawn.push(String(s)), strokeText: () => {},
      createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) };
    const ctx = new Proxy(methods, { get: (t, key) => key in t ? t[key] : () => {}, set: (t, key, value) => (t[key] = value, true) });
    const canvas = { width: 0, height: 0, getContext: () => ctx }; saves.push(() => depth); return canvas;
  };
  global.wx = { createCanvas, createImage: () => ({}), getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
    getStorageSync: () => '', setStorageSync() {}, onTouchStart: cb => handlers.start = cb, onTouchMove: cb => handlers.move = cb,
    onTouchEnd: cb => handlers.end = cb, onTouchCancel: cb => handlers.cancel = cb, showModal() {} };
  const { Stage } = bundle('minigame/src/rendering/ui.ts'); const stage = new Stage();
  return { stage, handlers, drawn, saves };
}
const touch = (id, x, y) => ({ changedTouches: [{ identifier: id, clientX: x, clientY: y }], touches: [{ identifier: id, clientX: x, clientY: y }] });

test('classic semicircle pages keep cancellation and choose different targets at screen edges', () => {
  const { ringPage, ringPoints, ringHit } = bundle('minigame/src/components/classicGesture.ts');
  const choices = Array.from({ length: 8 }, (_, i) => ({ label: `Target ${i + 1}`, value: i + 1 }));
  const pages = [ringPage(choices, 0), ringPage(choices, 1)];
  assert.deepEqual(pages.map(page => page.filter(p => p.value).map(p => p.value)), [[1, 2, 3, 4], [5, 6, 7, 8]]);
  for (const [x, y] of [[12, 20], [1254, 698], [620, 315]]) {
    const points = ringPoints(x, y, pages[0].length, 0.48);
    for (const [i, p] of points.entries()) {
      assert.ok(p.x >= 62 && p.x <= 1218 && p.y >= 20 && p.y <= 700);
      assert.equal(ringHit(points, p.x, p.y), i);
    }
    assert.equal(pages[0].at(-1).label, '取消');
    assert.equal(pages[0].at(-1).value, null);
  }
});

test('classic long press releases once and background cancellation never commits', async () => {
  const { stage, handlers } = setup();
  let held = 0, tapped = 0, dropped = 0, cancelled = 0;
  stage.addHitRegion({ x: 100, y: 100, w: 80, h: 80, onTap: () => tapped++, onHold: () => held++,
    onDragStart() {}, onDrop: () => dropped++, onDragCancel: () => cancelled++ });
  handlers.start(touch(1, 130, 130));
  handlers.end(touch(1, 130, 130));
  assert.equal(tapped, 1);
  handlers.start(touch(2, 130, 130));
  await new Promise(resolve => setTimeout(resolve, 245));
  handlers.move(touch(2, 100, 60));
  handlers.end(touch(2, 100, 60));
  assert.equal(held, 1);
  assert.equal(dropped, 1);
  handlers.start(touch(3, 130, 130));
  stage.cancelTouch();
  handlers.end(touch(3, 130, 130));
  assert.equal(cancelled, 1);
  assert.equal(dropped, 1);
  assert.equal(tapped, 1);
});

function matchFixture() {
  const u = { id: 'owned', serial: 'Y1', name: '测试棋子', cost: 1, role: 'tank', traits: [], range: 1, tag: '', star: 1,
    location: 'board', bench_idx: null, coord: 'A1', stance: 'balanced' };
  return { id: 'm', motion_protocol: 1, mode: 'lobby4', ruleset: 'standard', arena_name: '测试棋盘', arena_preset: 'test', round_num: 1,
    phase: 'prep', watching_cid: 'p', lineup: null, prep_deadline: 0, winner_id: null, combat_frames: [],
    map: { width: 10, height: 7, terrain: { C2: 'wall' }, deploy_cols: { Y: [0, 1, 2], X: [7, 8, 9] } },
    player: { id: 'p', name: '棋手', hp: 100, max_hp: 100, gold: 20, level: 2, xp: 0, xp_to_next: 4, max_pop: 2,
      max_interest: 5, free_rerolls: 0, streak: 0, shop_locked: false, shop: [null, null, null, null, null],
      board: [u], bench: [], bench_capacity: 6, synergies: [], augments: [], pending_augments: [], placement: null },
    commanders: [], last_round_report: null, logs: [] };
}
test('native touch capture keeps dragging separate from scrolling and ignores a second finger', () => {
  const { stage, handlers } = setup(); const events = [];
  stage.addHitRegion({ x: 100, y: 100, w: 100, h: 100, onTap: () => events.push('tap'), onDragStart: () => events.push('start'),
    onDragMove: () => events.push('move'), onDrop: () => events.push('drop'), onDragCancel: () => events.push('cancel') });
  stage.addScrollZone({ x: 0, y: 0, w: 1280, h: 720, key: 's', contentHeight: 1400, getOffset: () => 100, onScroll: () => events.push('scroll') });
  handlers.start(touch(1, 120, 120)); handlers.move(touch(2, 500, 500)); handlers.end(touch(2, 500, 500));
  handlers.move(touch(1, 140, 140)); handlers.end(touch(1, 200, 200)); assert.deepEqual(events, ['start', 'move', 'drop']);
  handlers.start(touch(1, 120, 120)); handlers.end(touch(1, 120, 120)); assert.equal(events.at(-1), 'tap');
  handlers.start(touch(1, 120, 120)); handlers.move(touch(1, 150, 150)); stage.cancelTouch(); assert.equal(events.at(-1), 'cancel');
});
test('scene renders with balanced canvas state and dispatches exact board, bench and sell drops', async () => {
  const { stage, saves } = setup(); const { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');
  const scene = new MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
  const m = matchFixture(); scene.onEnter(m); stage.beginFrame(); scene.render(); stage.endFrame();
  for (const depth of saves) assert.equal(depth(), 0);
  const calls = []; scene.dispatchAction = async (action, payload) => { calls.push({ action, payload }); scene.drag = null; };
  const unit = m.player.board[0], g = scene.boardGeometry;
  const handlers = scene.dragHandlers(unit);
  handlers.onDragStart(200, 200); handlers.onDrop(g.gx + g.cell * 1.5, g.gy + g.cell * 0.5);
  assert.deepEqual(calls.pop(), { action: 'deploy', payload: { unit_id: unit.id, coord: 'B1' } });
  const rect = scene.benchRects.get(4); handlers.onDragStart(200, 200); handlers.onDrop(rect.x + 5, rect.y + 5);
  assert.deepEqual(calls.pop(), { action: 'recall', payload: { unit_id: unit.id, bench_idx: 4 } });
  handlers.onDragStart(200, 200); handlers.onDrop(800, 650);
  assert.deepEqual(calls.pop(), { action: 'sell', payload: { unit_id: unit.id } });
  handlers.onDragStart(200, 200); handlers.onDrop(g.gx + g.cell * 2.5, g.gy + g.cell * 1.5);
  assert.equal(calls.length, 0); assert.equal(scene.drag.phase, 'returning');
  scene.drag = null; scene.onLeave();
});

test('shop touch capture buys once and board and bench pieces can trade places in either direction', () => {
  const { stage, handlers } = setup();
  const { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');
  const scene = new MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
  const m = matchFixture();
  m.shop_drag_protocol = 1;
  m.player.shop_revision = 3;
  const shopCard = { slot_index: 0, serial: 'Y2', name: '商店测试', cost: 1, bought: false, role: 'tank', traits: [] };
  m.player.shop[0] = shopCard;
  const board = m.player.board[0];
  const bench = { ...board, id: 'bench', coord: null, location: 'bench', bench_idx: 0 };
  m.player.bench = [bench];
  scene.onEnter(m);
  const render = () => { stage.beginFrame(); scene.render(); stage.endFrame(); };
  render();
  const calls = [];
  scene.dispatchAction = async (action, payload) => { calls.push({ action, payload }); scene.drag = null; };
  const hand = (from, to) => {
    handlers.start(touch(1, from.x, from.y));
    handlers.move(touch(1, to.x, to.y));
    handlers.end(touch(1, to.x, to.y));
  };
  const shop = scene.shopPoints.get(0);
  const onBoard = scene.locate(board), onBench = scene.locate(bench);
  hand(shop, onBoard);
  assert.deepEqual(calls.pop(), { action: 'buy_to', payload: { slot_index: 0, serial: 'Y2', shop_revision: 3, round_num: 1,
    target: { location: 'board', coord: 'A1', occupant_id: board.id } } });
  hand(onBench, onBoard);
  hand(onBoard, onBench);
  assert.deepEqual(calls.map(({ action, payload }) => [action, payload.unit_a, payload.unit_b]), [
    ['swap', bench.id, board.id], ['swap', board.id, bench.id],
  ]);
  calls.length = 0;
  const cancel = { x: scene.cancelDragRect.x + 5, y: scene.cancelDragRect.y + 5 };
  hand(shop, { x: shop.x + 20, y: shop.y });
  hand(shop, { x: scene.sellRect.x + 5, y: scene.sellRect.y + 5 });
  hand(shop, cancel);
  hand(onBench, cancel);
  assert.deepEqual(calls, []);
  scene.drag.started = 0;
  render();
  handlers.start(touch(1, shop.x, shop.y));
  m.player.shop_revision++;
  render();
  handlers.move(touch(1, onBoard.x, onBoard.y));
  handlers.end(touch(1, onBoard.x, onBoard.y));
  assert.deepEqual(calls, []);
  handlers.start(touch(1, shop.x, shop.y));
  handlers.end(touch(1, shop.x, shop.y));
  assert.deepEqual(calls, [{ action: 'buy', payload: { slot_index: 0 } }]);
  scene.onLeave();
});
test('changing authoritative phase cancels an in-progress drag and does not replay baseline combat', () => {
  const { stage } = setup(); const { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');
  const scene = new MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
  const m = matchFixture(); scene.onEnter(m); scene.scheduleCombatStep = () => {};
  scene.dragHandlers(m.player.board[0]).onDragStart(400, 400);
  assert.equal(scene.drag.phase, 'dragging');
  scene.applyMatchUpdate({ ...m, phase: 'combat' }); assert.equal(scene.drag, null);
  scene.setForeground(false); assert.equal(scene.playback.pending, 0); assert.equal(scene.foreground, false); scene.onLeave();
});

test('first touch yields before native audio creation and hiding cancels pending preload work', () => {
  const { stage } = setup();
  const originalSet = global.setTimeout, originalClear = global.clearTimeout;
  const timers = new Map(); let nextId = 0, created = 0, destroyed = 0;
  global.setTimeout = cb => { timers.set(++nextId, cb); return nextId; };
  global.clearTimeout = id => timers.delete(id);
  wx.createInnerAudioContext = () => { created++; return { onCanplay() {}, onError() {}, stop() {}, destroy() { destroyed++; } }; };
  try {
    stage.feedback.unlock(); assert.equal(created, 0); assert.equal(timers.size, 1);
    const [id, run] = timers.entries().next().value; timers.delete(id); run();
    assert.equal(created, 1); assert.equal(timers.size, 1);
    stage.feedback.setForeground(false); assert.equal(timers.size, 0); assert.equal(destroyed, 1);
  } finally { global.setTimeout = originalSet; global.clearTimeout = originalClear; stage.feedback.mixer.dispose(); }
});

test('legacy servers receive only supported recall actions and never a move_bench request', () => {
  const { stage } = setup(); const { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');
  const scene = new MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
  const m = matchFixture(); delete m.motion_protocol; scene.onEnter(m); stage.beginFrame(); scene.render(); stage.endFrame();
  const calls = []; scene.dispatchAction = async (action, payload) => { calls.push({ action, payload }); scene.drag = null; };
  const rect = scene.benchRects.get(4), u = m.player.board[0];
  scene.dragHandlers(u).onDragStart(300, 300); scene.dropUnit(rect.x + 5, rect.y + 5);
  assert.deepEqual(calls.pop(), { action: 'recall', payload: { unit_id: u.id } });
  u.location = 'bench'; u.bench_idx = 0; u.coord = null; m.player.board = []; m.player.bench = [u];
  scene.dragHandlers(u).onDragStart(300, 300); scene.dropUnit(rect.x + 5, rect.y + 5);
  assert.equal(calls.length, 0); assert.equal(scene.drag.phase, 'returning'); scene.onLeave();
});

test('switching to minimal restores pieces hidden by an unfinished preparation animation', () => {
  const { stage } = setup(); const { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');
  const scene = new MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
  const m = matchFixture(); scene.onEnter(m); stage.beginFrame(); scene.render(); stage.endFrame();
  scene.actionFeedback('buy', [{ type: 'merge', serial: 'Y1', to_star: 2, sources: [], target: m.player.board[0] }]);
  assert.equal(scene.uiMotion.hidden('owned', Date.now()), true);
  stage.feedback.settings.quality = 'minimal'; stage.beginFrame(); scene.render(); stage.endFrame();
  assert.equal(scene.uiMotion.hidden('owned', Date.now()), false); scene.onLeave();
});

test('an action completing after a spectate switch cannot apply the old viewpoint or replay feedback', async () => {
  const { stage } = setup(), requests = [];
  wx.cloud = { init() {}, callContainer: opts => requests.push(opts) };
  const { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');
  const scene = new MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
  const m = matchFixture(); scene.onEnter(m); let feedback = 0;
  scene.actionFeedback = () => feedback++;
  const action = scene.dispatchAction('buy', { slot_index: 0 });
  assert.equal(requests.length, 1); scene.selectSpectate('other');
  requests[0].success({ statusCode: 200, data: { ok: true, match: { ...m, logs: ['stale'] }, ui_events: [] } });
  await action;
  assert.equal(scene.authoritativeMatch, m); assert.equal(feedback, 0);
  assert.equal(requests.length, 2); assert.match(requests[1].path, /spectate=other/);
  requests[1].success({ statusCode: 200, data: { match: { ...m, watching_cid: 'other' } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scene.authoritativeMatch.watching_cid, 'other'); scene.onLeave();
});
