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
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
  return mod.exports;
}

const lobbyConfig = bundle('minigame/src/components/lobbyConfig.ts');

function createLobbyFixture(opts = {}) {
  const handlers = {};
  const drawn = [];
  const storage = new Map(Object.entries(opts.storage ?? {}));
  let depth = 0;

  const ctx = new Proxy(
    {
      save() { depth++; },
      restore() { assert.ok(depth > 0, 'ctx.restore() underflow'); depth--; },
      measureText: s => ({ width: String(s).length * 9 }),
      fillText: (s, x, y) => drawn.push({ text: String(s), x, y }),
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
    getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key, value) => storage.set(key, value),
    onTouchStart: fn => { handlers.start = fn; },
    onTouchMove: fn => { handlers.move = fn; },
    onTouchEnd: fn => { handlers.end = fn; },
    onTouchCancel: fn => { handlers.cancel = fn; },
    showModal() {},
    cloud: { init() {}, callContainer() {} },
  };

  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { LobbyScene } = bundle('minigame/src/scenes/LobbyScene.ts');
  const stage = new Stage();
  stage.feedback.settings.quality = opts.quality ?? 'minimal';

  let account = opts.account ?? {
    id: 'acc-1',
    username: 'commander',
    display_name: '星序指挥官',
    wx_bound: true,
    stats: { games: 12, wins: 4, top2: 7, pve_clears: 3 },
    ranked: {
      total_lp: 450,
      coins: 320,
      shield_cards: 2,
      rank_info: { tier_id: 'silver', full_label: '白银 II', division_lp: 50 },
    },
    ranked_half_hs: {
      total_lp: 620,
      coins: 180,
      shield_cards: 1,
      rank_info: { tier_id: 'gold', full_label: '黄金 I', division_lp: 20 },
    },
  };

  const catalogs = new Map([
    ['standard', { ruleset: 'standard', arenas: [{ id: 'autochess_standard', name: '星序主棋盘', description: '均衡对称棋盘' }, { id: 'autochess_wide', name: '星穹广域', description: '宽阔棋盘' }], units: [] }],
    ['half_hs', { ruleset: 'half_hs', arenas: [{ id: 'autochess_standard', name: '星序主棋盘', description: '均衡对称棋盘' }], units: [] }],
  ]);

  const calls = { rooms: 0, classic: [], matches: [] };
  const host = {
    stage,
    getAccount: () => account,
    setAccount: acc => { account = acc; },
    getCatalog: (rs = 'standard') => catalogs.get(rs) ?? null,
    setCatalog: cat => catalogs.set(cat.ruleset ?? 'standard', cat),
    openMatch: m => calls.matches.push(m),
    openRooms: () => { calls.rooms += 1; },
    openClassic: mode => calls.classic.push(mode),
  };

  const scene = new LobbyScene(host);
  scene.connected = true;
  scene.loading = false;
  scene.matches = opts.matches ?? [
    { id: 'm-1', mode: 'ranked', ruleset: 'half_hs', round_num: 6, phase: 'prep', hp: 78 },
  ];

  const render = () => {
    drawn.length = 0;
    stage.beginFrame();
    scene.render();
    stage.endFrame();
    assert.equal(depth, 0, 'Canvas ctx.save/restore depth must balance to 0');
  };

  const touch = (x, y, identifier = 1) => ({
    changedTouches: [{ identifier, clientX: x, clientY: y }],
    touches: [{ identifier, clientX: x, clientY: y }],
  });

  const tapText = matcher => {
    const item = drawn.find(d => (matcher instanceof RegExp ? matcher.test(d.text) : d.text.includes(matcher)));
    assert.ok(item, `Expected text matching ${matcher} in [${drawn.map(d => d.text).join(' | ')}]`);
    // Find matching hitRegion containing item coordinate, fallback to item center
    let tx = item.x;
    let ty = item.y;
    const regions = stage.hitRegions;
    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (tx >= r.x && tx <= r.x + r.w && ty >= r.y && ty <= r.y + r.h) {
        tx = r.x + r.w / 2;
        ty = r.y + r.h / 2;
        break;
      }
    }
    handlers.start(touch(tx, ty));
    handlers.end(touch(tx, ty));
  };

  return { stage, scene, handlers, drawn, storage, calls, render, touch, tapText };
}

test('lobbyConfig defines 3 categories and 9 leaf modes with clear plain-language copy', () => {
  assert.equal(lobbyConfig.LOBBY_CATEGORIES.length, 3);
  assert.equal(lobbyConfig.LOBBY_MODES.length, 9);
  assert.equal(lobbyConfig.getModesByCategory('standard').length, 4);
  assert.equal(lobbyConfig.getModesByCategory('half_hs').length, 2);
  assert.equal(lobbyConfig.getModesByCategory('classic').length, 3);

  const awakened = lobbyConfig.getCategoryById('half_hs');
  assert.match(awakened.title, /觉醒局/);
  assert.match(awakened.desc, /1\/2 经典变身/);
  assert.match(awakened.desc, /行动力/);

  const standard = lobbyConfig.getCategoryById('standard');
  assert.match(standard.title, /常态局/);
  assert.match(standard.desc, /1~6 费/);

  const classic = lobbyConfig.getCategoryById('classic');
  assert.match(classic.title, /经典战术对决/);
  assert.match(classic.desc, /走位/);
});

test('strip layout metrics and magnetic snap math handle centering, overflow, and directional flicks', () => {
  // 3 items at standard density (304*3 + 16*2 = 944 <= 1232) should center cleanly without scroll
  const centered = lobbyConfig.getStripMetrics(1232, 3, 'standard');
  assert.equal(centered.maxScroll, 0);
  assert.ok(centered.leadingPad > 100);

  // 9 items across all 3 densities must scroll horizontally
  for (const density of ['wide', 'standard', 'compact']) {
    const m = lobbyConfig.getStripMetrics(1232, 9, density);
    assert.ok(m.maxScroll > 0, `${density} density with 9 items should be scrollable`);
    assert.ok(m.contentW > 1232);
  }

  // Directional flick left (negative finger velocity) advances snap index
  const flatMetrics = lobbyConfig.getStripMetrics(1232, 9, 'wide');
  const snapRight = lobbyConfig.computeStripSnapTarget(0, -450, 1232, flatMetrics, 9);
  assert.ok(snapRight.index >= 2);
  assert.ok(snapRight.offset > 0 && snapRight.offset <= flatMetrics.maxScroll);

  // Clamped at lower boundary on strong rightward flick
  const snapStart = lobbyConfig.computeStripSnapTarget(0, 900, 1232, flatMetrics, 9);
  assert.equal(snapStart.index, 0);
  assert.equal(snapStart.offset, 0);
});

test('LobbyScene defaults to two-tier vertical strips, drills into L2, and forwards Classic initialMode', () => {
  const f = createLobbyFixture();
  f.render();

  const textsL1 = f.drawn.map(d => d.text);
  assert.ok(textsL1.some(t => t.includes('星序棋盘 · 常态局')));
  assert.ok(textsL1.some(t => t.includes('星序棋盘 · 觉醒局')));
  assert.ok(textsL1.some(t => t.includes('经典战术对决')));
  // L1 should not show L2-only back button
  assert.ok(!textsL1.some(t => t.includes('← 返回体系')));

  // Enter Standard L2
  f.tapText('星序棋盘 · 常态局');
  f.render();
  const textsStd = f.drawn.map(d => d.text);
  assert.ok(textsStd.some(t => t.includes('← 返回体系')));
  assert.ok(textsStd.some(t => t.includes('星界试炼 · 12关闯关')));
  assert.ok(textsStd.some(t => t.includes('好友联机开黑')));

  // Tap Multiplayer Room
  f.tapText('好友联机开黑');
  assert.equal(f.calls.rooms, 1);

  // Return to L1 and enter Classic L2 -> Tournament directly
  f.tapText('← 返回体系');
  f.render();
  f.tapText('经典战术对决');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('星光锦标赛')));
  assert.ok(f.drawn.some(d => d.text.includes('全角沙盒实验')));

  f.tapText('星光锦标赛');
  assert.deepEqual(f.calls.classic, ['tournament']);

  f.tapText('全角沙盒实验');
  assert.deepEqual(f.calls.classic, ['tournament', 'sandbox']);
});

test('Settings modal persists homepage layout, density, swipeMode and switches live to flat & grid layouts', () => {
  const f = createLobbyFixture();
  f.render();

  // Open settings modal via gear button
  f.tapText('⚙');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('主页样式')));
  assert.ok(f.drawn.some(d => d.text.includes('竖条宽度')));
  assert.ok(f.drawn.some(d => d.text.includes('滑动手感')));
  assert.ok(f.drawn.some(d => d.text.includes('动效品质')));
  assert.ok(f.drawn.some(d => d.text.includes('背景音乐')));

  // Cycle layout from strip_two_tier -> strip_flat
  f.tapText('竖条·两级（推荐）');
  assert.equal(f.stage.lobbySettings.layout, 'strip_flat');
  assert.equal(f.storage.get(lobbyConfig.LOBBY_SETTINGS_STORAGE_KEY).layout, 'strip_flat');

  // Cycle density & swipeMode
  f.stage.cycleLobbyDensity();
  f.stage.cycleLobbySwipeMode();
  assert.equal(f.stage.lobbySettings.density, 'compact');
  assert.equal(f.stage.lobbySettings.swipeMode, 'free');

  // Close settings and verify flat carousel renders with horizontal scrollZone & group anchors
  f.tapText('完成');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('全部玩法(9)')));
  assert.ok(f.drawn.some(d => d.text.includes('觉醒自走棋')));
  const stripZones = f.stage.scrollZones.filter(z => z.key === 'lobby-strips');
  assert.equal(stripZones.length, 1);
  assert.equal(stripZones[0].axis, 'x');

  // Swipe horizontally across flat carousel
  f.handlers.start(f.touch(900, 360));
  f.handlers.move(f.touch(700, 360));
  f.handlers.move(f.touch(500, 360));
  f.handlers.end(f.touch(500, 360));
  f.render();
  assert.ok(f.scene.stripScroll > 0, 'Horizontal swipe should advance flat strip scroll');

  // Switch to grid_classic fallback layout
  f.stage.setLobbySettings({ layout: 'grid_classic' });
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('存档战局')));
  assert.ok(f.drawn.some(d => d.text.includes('常态局')));
});

test('Collapsible right drawer displays account dual ranks and saved matches cleanly', () => {
  const f = createLobbyFixture();
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('战局档案(1)')));
  assert.ok(!f.drawn.some(d => d.text.includes('指挥官档案与存档战局')));

  // Open drawer
  f.tapText('战局档案(1)');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('指挥官档案与存档战局')));
  assert.ok(f.drawn.some(d => d.text.includes('常态排位：白银 II')));
  assert.ok(f.drawn.some(d => d.text.includes('觉醒排位：黄金 I')));
  assert.ok(f.drawn.some(d => d.text.includes('觉醒 · 8人排位 · R6')));

  // Close drawer
  f.tapText('✕');
  f.render();
  assert.ok(!f.drawn.some(d => d.text.includes('指挥官档案与存档战局')));
});
