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
  const requests = [];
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
    cloud: {
      init() {},
      callContainer: req => {
        requests.push(req);
        if (req.path === '/api/ui/autochess/matches' && req.method === 'POST') {
          req.success?.({
            statusCode: 200,
            data: {
              match: {
                id: 'created-practice',
                mode: req.data.mode,
                ruleset: req.data.ruleset || 'standard',
                player_count: req.data.player_count || 4,
                phase: 'prep',
                round_num: 1,
              },
            },
          });
        } else {
          req.success?.({ statusCode: 200, data: {} });
        }
      },
    },
  };

  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { LobbyScene } = bundle('minigame/src/scenes/LobbyScene.ts');
  const stage = new Stage();
  stage.feedback.settings.quality = opts.quality ?? 'minimal';

  let account = 'account' in opts
    ? opts.account
    : {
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

  const calls = { rooms: [], classic: [], melee: 0, matches: [] };
  const host = {
    stage,
    getAccount: () => account,
    setAccount: acc => { account = acc; },
    getCatalog: (rs = 'standard') => catalogs.get(rs) ?? null,
    setCatalog: cat => catalogs.set(cat.ruleset ?? 'standard', cat),
    openMatch: m => calls.matches.push(m),
    openRooms: (rs = 'standard') => { calls.rooms.push(rs); },
    openClassic: mode => calls.classic.push(mode),
    openClassicMelee: () => { calls.melee += 1; },
  };

  const scene = new LobbyScene(host);
  scene.connected = true;
  scene.loading = false;
  scene.matches = opts.matches ?? [
    { id: 'm-1', mode: 'ranked', ruleset: 'half_hs', round_num: 6, phase: 'prep', hp: 78 },
    { id: 'm-2', mode: 'lobby4', ruleset: 'standard', player_count: 10, round_num: 4, phase: 'prep', hp: 59 },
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

  return { stage, scene, handlers, drawn, requests, storage, calls, render, touch, tapText };
}

test('lobbyConfig defines 3 categories and 11 leaf modes (including Awakened rooms, multi-team melee & 4/6/8/10 practice)', () => {
  assert.equal(lobbyConfig.LOBBY_CATEGORIES.length, 3);
  assert.equal(lobbyConfig.LOBBY_MODES.length, 11);
  assert.equal(lobbyConfig.getModesByCategory('standard').length, 4);
  assert.equal(lobbyConfig.getModesByCategory('half_hs').length, 3);
  assert.equal(lobbyConfig.getModesByCategory('classic').length, 4);
  assert.deepEqual(
    lobbyConfig.PRACTICE_PLAYER_OPTIONS.map(o => [o.count, o.hp]),
    [[4, 58], [6, 60], [8, 62], [10, 65]],
  );

  const awakened = lobbyConfig.getCategoryById('half_hs');
  assert.match(awakened.title, /觉醒局/);
  assert.match(awakened.desc, /1\/2 经典变身/);
  assert.match(awakened.desc, /行动力/);

  const standard = lobbyConfig.getCategoryById('standard');
  assert.match(standard.title, /常态局/);
  assert.match(standard.desc, /1~6 费/);

  const classic = lobbyConfig.getCategoryById('classic');
  assert.match(classic.title, /经典战术对决/);
  assert.match(classic.desc, /3\/5 队多队混战/);
});

test('strip layout metrics and magnetic snap math handle centering, overflow, and directional flicks', () => {
  const centered = lobbyConfig.getStripMetrics(1232, 3, 'standard');
  assert.equal(centered.maxScroll, 0);
  assert.ok(centered.leadingPad > 100);

  for (const density of ['wide', 'standard', 'compact']) {
    const m = lobbyConfig.getStripMetrics(1232, 10, density);
    assert.ok(m.maxScroll > 0, `${density} density with 10 items should be scrollable`);
    assert.ok(m.contentW > 1232);
  }

  const flatMetrics = lobbyConfig.getStripMetrics(1232, 10, 'wide');
  const snapRight = lobbyConfig.computeStripSnapTarget(0, -450, 1232, flatMetrics, 10);
  assert.ok(snapRight.index >= 2);
  assert.ok(snapRight.offset > 0 && snapRight.offset <= flatMetrics.maxScroll);

  const snapStart = lobbyConfig.computeStripSnapTarget(0, 900, 1232, flatMetrics, 10);
  assert.equal(snapStart.index, 0);
  assert.equal(snapStart.offset, 0);
});

test('LobbyScene drills into Classic L2 and launches Tournament, Sandbox, and 3/5-team Melee directly', () => {
  const f = createLobbyFixture();
  f.render();

  const textsL1 = f.drawn.map(d => d.text);
  assert.ok(textsL1.some(t => t.includes('星序棋盘 · 常态局')));
  assert.ok(textsL1.some(t => t.includes('星序棋盘 · 觉醒局')));
  assert.ok(textsL1.some(t => t.includes('经典战术对决')));
  assert.ok(!textsL1.some(t => t.includes('← 返回体系')));

  // Enter Standard L2 -> Rooms
  f.tapText('星序棋盘 · 常态局');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('常态演习局')));
  assert.ok(f.drawn.some(d => d.text.includes('好友联机开黑')));
  f.tapText('好友联机开黑');
  assert.deepEqual(f.calls.rooms, ['standard']);

  // Return to L1 -> Awakened L2 -> Awakened Rooms
  f.tapText('← 返回体系');
  f.render();
  f.tapText('星序棋盘 · 觉醒局');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('觉醒联机开黑')));
  f.tapText('觉醒联机开黑');
  assert.deepEqual(f.calls.rooms, ['standard', 'half_hs']);

  // Return to L1 -> Classic L2 -> Tournament, Sandbox, and 3/5-team Melee
  f.tapText('← 返回体系');
  f.render();
  f.tapText('经典战术对决');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('星光锦标赛')));
  assert.ok(f.drawn.some(d => d.text.includes('全角沙盒实验')));
  assert.ok(f.drawn.some(d => d.text.includes('3/5队多队混战')));

  f.tapText('星光锦标赛');
  assert.deepEqual(f.calls.classic, ['tournament']);

  f.tapText('全角沙盒实验');
  assert.deepEqual(f.calls.classic, ['tournament', 'sandbox']);

  f.tapText('3/5队多队混战');
  assert.equal(f.calls.melee, 1);
});

test('Practice strip opens 4/6/8/10 player-count modal with no preset, then passes player_count & ruleset', async () => {
  const f = createLobbyFixture();
  f.render();

  // Open Awakened L2 -> tap 觉醒演习局
  f.tapText('星序棋盘 · 觉醒局');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('觉醒演习局')));
  f.tapText('觉醒演习局');
  f.render();

  // Modal opens with no count pre-selected
  assert.ok(f.drawn.some(d => d.text.includes('选择觉醒演习人数')));
  assert.ok(f.drawn.some(d => d.text.includes('请先选择人数')));
  assert.ok(f.drawn.some(d => d.text.includes('10 人局')));

  // Selecting 10 人局 enables confirm and launches with player_count: 10 & ruleset: 'half_hs'
  f.tapText('10 人局');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('开启 10 人演习')));
  assert.ok(f.drawn.some(d => d.text.includes('前 5 名计入前半段战绩')));

  f.tapText('开启 10 人演习');
  await new Promise(r => setImmediate(r));
  const createReq = f.requests.find(r => r.path === '/api/ui/autochess/matches' && r.method === 'POST');
  assert.ok(createReq, 'Expected POST /api/ui/autochess/matches');
  assert.equal(createReq.data.mode, 'lobby4');
  assert.equal(createReq.data.ruleset, 'half_hs');
  assert.equal(createReq.data.player_count, 10);
  assert.equal(f.calls.matches.length, 1);
  assert.equal(f.calls.matches[0].player_count, 10);
});

test('Guest tapping 3/5-team Melee is prompted to log in instead of launching', () => {
  const f = createLobbyFixture({ account: null });
  f.render();
  f.tapText('经典战术对决');
  f.render();
  f.tapText('3/5队多队混战');
  f.render();
  assert.equal(f.calls.melee, 0);
  assert.ok(f.drawn.some(d => d.text.includes('星序账号与微信登录')));
});

test('Settings modal persists homepage layout, density, swipeMode and switches live to flat (10) & grid layouts', () => {
  const f = createLobbyFixture();
  f.render();

  f.tapText('⚙');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('主页样式')));
  assert.ok(f.drawn.some(d => d.text.includes('竖条宽度')));
  assert.ok(f.drawn.some(d => d.text.includes('滑动手感')));
  assert.ok(f.drawn.some(d => d.text.includes('动效品质')));
  assert.ok(f.drawn.some(d => d.text.includes('背景音乐')));

  f.tapText('竖条·两级（推荐）');
  assert.equal(f.stage.lobbySettings.layout, 'strip_flat');
  assert.equal(f.storage.get(lobbyConfig.LOBBY_SETTINGS_STORAGE_KEY).layout, 'strip_flat');

  f.stage.cycleLobbyDensity();
  f.stage.cycleLobbySwipeMode();
  assert.equal(f.stage.lobbySettings.density, 'compact');
  assert.equal(f.stage.lobbySettings.swipeMode, 'free');

  f.tapText('完成');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('全部玩法(11)')));
  assert.ok(f.drawn.some(d => d.text.includes('觉醒自走棋')));
  const stripZones = f.stage.scrollZones.filter(z => z.key === 'lobby-strips');
  assert.equal(stripZones.length, 1);
  assert.equal(stripZones[0].axis, 'x');

  f.handlers.start(f.touch(900, 360));
  f.handlers.move(f.touch(700, 360));
  f.handlers.move(f.touch(500, 360));
  f.handlers.end(f.touch(500, 360));
  f.render();
  assert.ok(f.scene.stripScroll > 0, 'Horizontal swipe should advance flat strip scroll');

  f.stage.setLobbySettings({ layout: 'grid_classic' });
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('存档战局')));
  assert.ok(f.drawn.some(d => d.text.includes('常态局')));
});

test('Collapsible right drawer displays dual ranks, 前半段 stats, and dynamic 10人演习 saved match', () => {
  const f = createLobbyFixture();
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('战局档案(2)')));
  assert.ok(!f.drawn.some(d => d.text.includes('指挥官档案与存档战局')));

  f.tapText('战局档案(2)');
  f.render();
  assert.ok(f.drawn.some(d => d.text.includes('指挥官档案与存档战局')));
  assert.ok(f.drawn.some(d => d.text.includes('前半段 7')));
  assert.ok(f.drawn.some(d => d.text.includes('常态排位：白银 II')));
  assert.ok(f.drawn.some(d => d.text.includes('觉醒排位：黄金 I')));
  assert.ok(f.drawn.some(d => d.text.includes('觉醒 · 8人排位 · R6')));
  assert.ok(f.drawn.some(d => d.text.includes('常态 · 10人演习 · R4')));

  f.tapText('✕');
  f.render();
  assert.ok(!f.drawn.some(d => d.text.includes('指挥官档案与存档战局')));
});

test('RoomScene supports creating Awakened (half_hs) rooms, showing ruleset badges, and host toggling ruleset', async () => {
  const handlers = {};
  const drawn = [];
  const requests = [];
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

  let serverRuleset = 'half_hs';
  const makeRoom = () => ({
    code: 'AWK999',
    name: '觉醒开黑房',
    status: 'waiting',
    ruleset: serverRuleset,
    arena_preset: 'autochess_standard',
    max_players: 4,
    fill_bots: true,
    prep_duration: 30,
    auto_step: true,
    host_account_id: 'acc-1',
    my_account_id: 'acc-1',
    my_commander_id: null,
    is_host: true,
    members: [{ account_id: 'acc-1', username: 'host', display_name: '房主', ready: true, is_host: true }],
    invite_urls: [],
    updated_at: 1,
    match: null,
  });

  global.wx = {
    createCanvas: () => ({ width: 1280, height: 720, getContext: () => ctx }),
    createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
    getStorageSync: () => '',
    setStorageSync() {},
    onTouchStart: fn => { handlers.start = fn; },
    onTouchMove: fn => { handlers.move = fn; },
    onTouchEnd: fn => { handlers.end = fn; },
    onTouchCancel: fn => { handlers.cancel = fn; },
    showModal() {},
    cloud: {
      init() {},
      callContainer: req => {
        requests.push(req);
        if (req.path.startsWith('/api/ui/autochess/rooms?limit=')) {
          req.success?.({
            statusCode: 200,
            data: {
              rooms: [{
                code: 'AWK999',
                name: '觉醒开黑房',
                status: 'waiting',
                ruleset: 'half_hs',
                arena_preset: 'autochess_standard',
                max_players: 4,
                fill_bots: true,
                prep_duration: 30,
                member_count: 1,
                host_name: '房主',
                is_member: false,
                updated_at: 1,
              }],
              next_cursor: null,
            },
          });
        } else if (req.path === '/api/ui/autochess/rooms' && req.method === 'POST') {
          serverRuleset = req.data.ruleset || 'standard';
          req.success?.({ statusCode: 200, data: { room: makeRoom() } });
        } else if (req.path === '/api/ui/autochess/rooms/AWK999/control' && req.method === 'POST') {
          if (req.data.op === 'config' && req.data.ruleset) {
            serverRuleset = req.data.ruleset;
          }
          req.success?.({ statusCode: 200, data: { ok: true, room: makeRoom() } });
        } else if (req.path.startsWith('/api/ui/autochess/rooms/AWK999/poll')) {
          // Hold poll open silently so test stays deterministic
        } else {
          req.success?.({ statusCode: 200, data: {} });
        }
      },
    },
  };

  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { RoomScene } = bundle('minigame/src/scenes/RoomScene.ts');
  const stage = new Stage();
  stage.feedback.settings.quality = 'minimal';

  const shared = [];
  const scene = new RoomScene({
    stage,
    getCatalog: () => ({ ruleset: 'half_hs', arenas: [{ id: 'autochess_standard', name: '星序主棋盘', description: '' }], units: [] }),
    backToLobby() {},
    enterRoomMatch() {},
    setShareRoomCode: (code, ruleset) => shared.push({ code, ruleset }),
  });

  const render = () => {
    drawn.length = 0;
    stage.beginFrame();
    scene.render();
    stage.endFrame();
    assert.equal(depth, 0);
  };
  const touch = (x, y) => ({ changedTouches: [{ identifier: 1, clientX: x, clientY: y }], touches: [{ identifier: 1, clientX: x, clientY: y }] });
  const tapText = (text, exact = false) => {
    const item = drawn.find(d => (exact ? d.text === text : d.text.includes(text)));
    assert.ok(item, `Expected text "${text}" in [${drawn.map(d => d.text).join(' | ')}]`);
    let tx = item.x;
    let ty = item.y;
    for (let i = stage.hitRegions.length - 1; i >= 0; i--) {
      const r = stage.hitRegions[i];
      if (tx >= r.x && tx <= r.x + r.w && ty >= r.y && ty <= r.y + r.h) {
        tx = r.x + r.w / 2;
        ty = r.y + r.h / 2;
        break;
      }
    }
    handlers.start(touch(tx, ty));
    handlers.end(touch(tx, ty));
  };

  scene.onEnter(undefined, 'half_hs');
  await new Promise(r => setImmediate(r));
  render();

  assert.ok(drawn.some(d => d.text.includes('觉醒局联机房间大厅')));
  assert.ok(drawn.some(d => d.text.includes('+ 创建觉醒房')));
  assert.ok(drawn.some(d => d.text === '觉醒局'));

  // Create room -> verify POST sends ruleset: 'half_hs'
  tapText('+ 创建觉醒房');
  await new Promise(r => setImmediate(r));
  const createReq = requests.find(r => r.path === '/api/ui/autochess/rooms' && r.method === 'POST');
  assert.ok(createReq, 'Expected POST /api/ui/autochess/rooms');
  assert.equal(createReq.data.ruleset, 'half_hs');
  assert.deepEqual(shared[shared.length - 1], { code: 'AWK999', ruleset: 'half_hs' });

  render();
  assert.ok(drawn.some(d => d.text.includes('觉醒联机候战室')));
  assert.ok(drawn.some(d => d.text.includes('规则：觉醒局')));
  assert.ok(drawn.some(d => d.text.includes('开始觉醒联机对局')));

  // Host toggles ruleset to standard in waiting room
  tapText('规则：觉醒局', true);
  await new Promise(r => setImmediate(r));
  const cfgReq = requests.find(r => r.path === '/api/ui/autochess/rooms/AWK999/control' && r.data?.op === 'config');
  assert.ok(cfgReq, 'Expected POST config control');
  assert.equal(cfgReq.data.ruleset, 'standard');

  render();
  assert.ok(drawn.some(d => d.text.includes('规则：常态局')));
  assert.ok(drawn.some(d => d.text.includes('开始多人对局')));

  scene.onLeave();
});
