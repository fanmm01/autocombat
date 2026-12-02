const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '../..');
const esbuild = createRequire(path.join(root, 'frontend/package.json'))('esbuild');

function bundle(relative) {
  const code = esbuild.buildSync({
    entryPoints: [path.join(root, relative)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    alias: { '@shared': path.join(root, 'frontend/src') },
    define: { 'import.meta.env': '{}' },
    logLevel: 'silent',
  }).outputFiles[0].text;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
}

const { pickRandomRoster, pickRandomAddition } = bundle('frontend/src/classic/randomSelection.ts');

function createWxFixture() {
  const handlers = {};
  const drawn = [];
  const storage = new Map();
  let depth = 0;
  const ctx = new Proxy(
    {
      save() {
        depth++;
      },
      restore() {
        assert.ok(depth > 0);
        depth--;
      },
      measureText: s => ({ width: String(s).length * 7 }),
      fillText: s => drawn.push(String(s)),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    {
      get: (target, key) => (key in target ? target[key] : () => {}),
      set: (target, key, value) => ((target[key] = value), true),
    },
  );
  global.wx = {
    createCanvas: () => ({ width: 1280, height: 720, getContext: () => ctx }),
    createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
    getStorageSync: key => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value),
    onTouchStart: fn => (handlers.start = fn),
    onTouchMove: fn => (handlers.move = fn),
    onTouchEnd: fn => (handlers.end = fn),
    onTouchCancel: fn => (handlers.cancel = fn),
    showModal() {},
    cloud: { init() {}, callContainer() {} },
  };
  return { handlers, drawn, assertBalancedDepth: () => assert.equal(depth, 0) };
}

const touch = (x, y) => ({
  changedTouches: [{ identifier: 1, clientX: x, clientY: y }],
  touches: [{ identifier: 1, clientX: x, clientY: y }],
});

function tapButton(handlers, stage, rect) {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  handlers.start(touch(cx, cy));
  handlers.end(touch(cx, cy));
}

test('pickRandomRoster samples distinct items strictly from pool and respects avoid/current', () => {
  const pool = ['Y1', 'Y2', 'Y3', 'Y4', 'Y5'];
  const picked = pickRandomRoster(pool, 3, { avoid: ['Y1', 'Y2'] });
  assert.equal(picked.length, 3);
  assert.equal(new Set(picked).size, 3);
  for (const s of picked) {
    assert.ok(pool.includes(s));
    assert.ok(!['Y1', 'Y2'].includes(s));
  }

  // Re-roll differs from current when pool has more than count items, even with constant rng
  const rerolled = pickRandomRoster(['Y1', 'Y2', 'Y3'], 2, {
    current: ['Y1', 'Y2'],
    rng: () => 0,
  });
  assert.equal(rerolled.length, 2);
  assert.equal(new Set(rerolled).size, 2);
  assert.ok(rerolled.includes('Y3'));

  // Clamps gracefully when pool is smaller than requested count or empty
  const small = pickRandomRoster(['Y1', 'Y2', 'Y2'], 4);
  assert.equal(small.length, 2);
  assert.deepEqual(new Set(small), new Set(['Y1', 'Y2']));
  assert.deepEqual(pickRandomRoster([], 2), []);
});

test('pickRandomAddition returns an unselected candidate from pool or null when exhausted', () => {
  const added = pickRandomAddition(['Y1', 'Y2', 'Y3'], ['Y1', 'Y3']);
  assert.equal(added, 'Y2');
  assert.equal(pickRandomAddition(['Y1', 'Y2'], ['Y1', 'Y2']), null);
  assert.equal(pickRandomAddition([], ['Y1']), null);
});

test('Minigame ClassicScene random selection strictly respects unlocked options vs sandbox and opponent side', () => {
  const env = createWxFixture();
  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { ClassicScene } = bundle('minigame/src/scenes/ClassicScene.ts');
  const stage = new Stage();
  const scene = new ClassicScene(stage, () => {}, () => 'alice');
  scene.active = true;
  scene.poller.start = () => {};
  scene.loadChoices = async () => {};

  const catalog = Array.from({ length: 12 }, (_, i) => ({
    serial: `Y${i + 1}`,
    name: `角色${i + 1}`,
    role: '先锋',
    emblem: 'star',
    color: '#b29cff',
  }));
  const unlocked = ['Y1', 'Y2', 'Y3'];
  scene.catalog = catalog;
  scene.profile = { coins: 100, unlocked, starters: [], prices: {} };
  scene.mode = 'free';
  scene.size = 2;
  scene.rosterSide = 'Y';

  const render = () => {
    env.drawn.length = 0;
    stage.beginFrame();
    scene.render();
    stage.endFrame();
    env.assertBalancedDepth();
  };

  // Free mode: 随机当前队 for 报名队 (Y) only picks unlocked serials
  render();
  assert.ok(env.drawn.includes('随机当前队'));
  assert.ok(env.drawn.includes('随机双方'));
  const right = 1280 - Math.max(22, stage.safeRight);
  tapButton(env.handlers, stage, { x: right - 294, y: 150, w: 132, h: 40 });
  assert.equal(scene.teams.Y.length, 2);
  assert.equal(new Set(scene.teams.Y).size, 2);
  for (const s of scene.teams.Y) assert.ok(unlocked.includes(s), `expected unlocked serial, got ${s}`);

  // Re-click 随机当前队 with 3 unlocked and size 2 must pick a different set
  const firstPick = new Set(scene.teams.Y);
  render();
  tapButton(env.handlers, stage, { x: right - 294, y: 150, w: 132, h: 40 });
  assert.equal(scene.teams.Y.length, 2);
  for (const s of scene.teams.Y) assert.ok(unlocked.includes(s));
  assert.ok(!scene.teams.Y.every(s => firstPick.has(s)));

  // 随机双方 fills both Y (unlocked only) and X (any catalog serial, avoiding Y)
  render();
  tapButton(env.handlers, stage, { x: right - 151, y: 150, w: 132, h: 40 });
  assert.equal(scene.teams.Y.length, 2);
  assert.equal(scene.teams.X.length, 2);
  for (const s of scene.teams.Y) assert.ok(unlocked.includes(s));
  for (const s of scene.teams.X) assert.ok(!scene.teams.Y.includes(s));

  // Size larger than unlocked pool: Y caps at unlocked.length and never selects locked characters
  scene.size = 4;
  scene.teams = { Y: [], X: [] };
  render();
  tapButton(env.handlers, stage, { x: right - 294, y: 150, w: 132, h: 40 });
  assert.equal(scene.teams.Y.length, 3);
  assert.deepEqual(new Set(scene.teams.Y), new Set(unlocked));

  // Sandbox mode: Y can pick from full catalog up to size 4
  scene.mode = 'sandbox';
  scene.teams = { Y: [], X: [] };
  render();
  tapButton(env.handlers, stage, { x: right - 294, y: 150, w: 132, h: 40 });
  assert.equal(scene.teams.Y.length, 4);
  assert.equal(new Set(scene.teams.Y).size, 4);

  // Tournament mode: renders 随机选人 and respects unlocked pool
  scene.mode = 'tournament';
  scene.size = 2;
  scene.rosterSide = 'Y';
  scene.teams = { Y: [], X: [] };
  render();
  assert.ok(env.drawn.includes('随机选人'));
  assert.ok(env.drawn.includes('季后赛设置'));
  tapButton(env.handlers, stage, { x: right - 317, y: 150, w: 128, h: 40 });
  assert.equal(scene.teams.Y.length, 2);
  for (const s of scene.teams.Y) assert.ok(unlocked.includes(s));

  scene.onLeave();
});

test('Minigame ClassicMeleeScene solo setup randomizes current team within available options', () => {
  const env = createWxFixture();
  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { ClassicMeleeScene } = bundle('minigame/src/scenes/ClassicMeleeScene.ts');
  const stage = new Stage();
  const scene = new ClassicMeleeScene({
    stage,
    backToClassic() {},
    getAccountId: () => 'alice',
    setShareMeleeRoomCode() {},
  });
  scene.active = true;
  scene.poller.start = () => {};

  const catalog = Array.from({ length: 10 }, (_, i) => ({
    serial: `Y${i + 1}`,
    name: `角色${i + 1}`,
    role: '先锋',
    emblem: 'star',
    color: '#b29cff',
  }));
  const unlocked = ['Y1', 'Y2'];
  scene.catalog = catalog;
  scene.profile = { coins: 100, unlocked, starters: [], prices: {} };
  scene.view = 'hub';
  scene.hubTab = 'solo';
  scene.teamCount = 3;
  scene.teamSize = 2;
  scene.sandbox = false;
  scene.editTeam = 'Y';
  scene.soloTeams = { Y: [], X: [], Z: [], W: [], V: [] };

  const render = () => {
    env.drawn.length = 0;
    stage.beginFrame();
    scene.render();
    stage.endFrame();
    env.assertBalancedDepth();
  };

  render();
  assert.ok(env.drawn.includes('随机当前队'));
  const boxRight = 1280 - Math.max(22, stage.safeRight) - 18;
  tapButton(env.handlers, stage, { x: boxRight - 332, y: 631, w: 130, h: 46 });
  assert.equal(scene.soloTeams.Y.length, 2);
  assert.deepEqual(new Set(scene.soloTeams.Y), new Set(unlocked));

  // Sandbox enables full catalog for Y
  scene.sandbox = true;
  scene.teamSize = 3;
  scene.soloTeams.Y = [];
  render();
  tapButton(env.handlers, stage, { x: boxRight - 332, y: 631, w: 130, h: 46 });
  assert.equal(scene.soloTeams.Y.length, 3);
  assert.equal(new Set(scene.soloTeams.Y).size, 3);

  scene.onLeave();
});
