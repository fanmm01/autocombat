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

function makeCanvasSpy() {
  let depth = 0;
  const drawn = [];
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
  return { ctx, drawn, getDepth: () => depth };
}

test('drawRankCrest renders all 6 tiers plus unranked at hero and mini sizes with balanced save/restore', () => {
  const { drawRankCrest } = bundle('minigame/src/rendering/rankCrest.ts');
  const spy = makeCanvasSpy();
  for (const tier of ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'king', 'unranked']) {
    for (const r of [14, 52]) {
      drawRankCrest(spy.ctx, 200, 200, r, tier, {
        divisionLabel: tier === 'king' ? undefined : 'II',
        kingLevel: tier === 'king' ? 3 : null,
        minimal: false,
        now: 123456,
      });
      assert.equal(spy.getDepth(), 0, `save/restore unbalanced for ${tier} r=${r}`);
    }
  }
  assert.ok(spy.drawn.some(d => d.text === 'II'));
  assert.ok(spy.drawn.some(d => d.text === '★3'));
});

test('BattleTransitionController drives enter_match & round_combat cleanly and skips in minimal quality', () => {
  const { BattleTransitionController } = bundle('minigame/src/rendering/battleTransition.ts');
  const spy = makeCanvasSpy();
  const ctrl = new BattleTransitionController();

  // Minimal mode must strictly skip
  const skipped = ctrl.trigger({ kind: 'enter_match', title: '测试开战' }, true, 1000);
  assert.equal(skipped, false);
  assert.equal(ctrl.active, false);

  // Standard mode enter_match renders title & subtitle mid-flight and ends cleanly
  const started = ctrl.trigger(
    {
      kind: 'enter_match',
      title: '星序常态排位 · 进入战场',
      subtitle: '黄金 II · 星序主棋盘',
      tierId: 'gold',
      divisionLabel: 'II',
      durationMs: 700,
    },
    false,
    1000,
  );
  assert.equal(started, true);
  ctrl.render(spy.ctx, 1250, false);
  assert.equal(spy.getDepth(), 0);
  assert.ok(spy.drawn.some(d => d.text.includes('星序常态排位 · 进入战场')));
  assert.ok(spy.drawn.some(d => d.text.includes('黄金 II · 星序主棋盘')));

  // After duration ends, transition clears
  ctrl.render(spy.ctx, 1800, false);
  assert.equal(spy.getDepth(), 0);
  assert.equal(ctrl.active, false);

  // round_combat preset
  spy.drawn.length = 0;
  ctrl.trigger({ kind: 'round_combat', title: '第 4 回合 · 开战', subtitle: '对手：星辉AI', durationMs: 520 }, false, 2000);
  ctrl.render(spy.ctx, 2180, false);
  assert.equal(spy.getDepth(), 0);
  assert.ok(spy.drawn.some(d => d.text.includes('第 4 回合 · 开战')));
  assert.ok(spy.drawn.some(d => d.text.includes('对手：星辉AI')));

  // roster_entry preset (Classic character selection card-fan transition)
  spy.drawn.length = 0;
  const skippedRoster = ctrl.trigger({ kind: 'roster_entry', title: '经典自由对战 · 集结编队' }, true, 3000);
  assert.equal(skippedRoster, false);
  const startedRoster = ctrl.trigger(
    {
      kind: 'roster_entry',
      title: '星光锦标赛 · 报名编队',
      subtitle: '组建参赛小队 · 征战常规赛与多赛制季后赛',
      accent: '#f4c86a',
      emblem: 'giant',
      durationMs: 620,
    },
    false,
    3000,
  );
  assert.equal(startedRoster, true);
  ctrl.render(spy.ctx, 3220, false);
  assert.equal(spy.getDepth(), 0);
  assert.ok(spy.drawn.some(d => d.text.includes('星序点将 · 集结编队')));
  assert.ok(spy.drawn.some(d => d.text.includes('星光锦标赛 · 报名编队')));
  ctrl.render(spy.ctx, 3700, false);
  assert.equal(ctrl.active, false);
});

function createRankedFixture(opts = {}) {
  const spy = makeCanvasSpy();
  const handlers = {};
  const requests = [];
  const storage = new Map();

  global.wx = {
    createCanvas: () => ({ width: 1280, height: 720, getContext: () => spy.ctx }),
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
        if (req.path.startsWith('/api/ui/autochess/ranked/leaderboard')) {
          const rs = req.path.includes('ruleset=half_hs') ? 'half_hs' : 'standard';
          req.success?.({
            statusCode: 200,
            data: {
              ruleset: rs,
              total_players: 28,
              filtered_total: 2,
              my_rank: rs === 'half_hs' ? 3 : 2,
              my_entry: null,
              tier_distribution: {},
              entries: [
                {
                  rank: 1,
                  account_id: 'top-1',
                  username: 'king_ace',
                  display_name: '星穹王者',
                  total_lp: 2650,
                  peak_lp: 2650,
                  rank_info: { tier_id: 'king', full_label: '王者 ★4', division_label: '', king_level: 4 },
                  games: 30,
                  wins: 24,
                  firsts: 12,
                  win_rate: 80,
                },
                {
                  rank: 2,
                  account_id: 'acc-1',
                  username: 'commander',
                  display_name: '星序指挥官',
                  total_lp: 940,
                  peak_lp: 980,
                  rank_info: { tier_id: 'gold', full_label: '黄金 III', division_label: 'III', king_level: null },
                  games: 15,
                  wins: 10,
                  firsts: 4,
                  win_rate: 66.7,
                },
              ],
            },
          });
        } else if (req.path === '/api/ui/autochess/ranked/matches' && req.method === 'POST') {
          if (opts.holdRankedCreate) {
            // Caller resolves manually via requests
            return;
          }
          req.success?.({
            statusCode: 200,
            data: {
              resumed: Boolean(opts.resumed),
              match: {
                id: 'rk-match-1',
                mode: 'ranked',
                ruleset: req.data.ruleset || 'standard',
                arena_preset: req.data.arena_preset,
                arena_name: '星序主棋盘',
                phase: 'prep',
                round_num: 1,
              },
            },
          });
        } else if (req.path === '/api/ui/autochess/auth/me') {
          req.success?.({ statusCode: 200, data: { authenticated: Boolean(account), account } });
        } else if (req.path.startsWith('/api/ui/autochess/matches')) {
          req.success?.({ statusCode: 200, data: { matches: opts.savedMatches ?? [] } });
        } else {
          req.success?.({ statusCode: 200, data: {} });
        }
      },
    },
  };

  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { RankedScene } = bundle('minigame/src/scenes/RankedScene.ts');
  const stage = new Stage();
  stage.feedback.settings.quality = opts.quality ?? 'standard';

  let account = 'account' in opts
    ? opts.account
    : {
        id: 'acc-1',
        username: 'commander',
        display_name: '星序指挥官',
        wx_bound: true,
        stats: { games: 15, wins: 10, top2: 10, pve_clears: 3 },
        ranked: {
          total_lp: 940,
          peak_lp: 980,
          silver_floor_unlocked: true,
          win_streak: 3,
          best_win_streak: 5,
          shield_cards: 2,
          shield_card_cap: 3,
          games: 15,
          wins: 10,
          firsts: 4,
          coins: 520,
          history: [
            { placement: 1, net_delta: 50 },
            { placement: 3, net_delta: 20 },
          ],
          rank_info: { tier_id: 'gold', full_label: '黄金 III', division_label: 'III', division_lp: 40, king_level: null },
        },
        ranked_half_hs: {
          total_lp: 420,
          peak_lp: 450,
          silver_floor_unlocked: true,
          win_streak: 1,
          best_win_streak: 2,
          shield_cards: 1,
          shield_card_cap: 3,
          games: 6,
          wins: 4,
          firsts: 1,
          coins: 210,
          history: [],
          rank_info: { tier_id: 'silver', full_label: '白银 II', division_label: 'II', division_lp: 20, king_level: null },
        },
      };

  const catalogs = new Map([
    ['standard', { ruleset: 'standard', arenas: [{ id: 'autochess_standard', name: '星序主棋盘' }, { id: 'autochess_wide', name: '星穹广域' }], units: [] }],
    ['half_hs', { ruleset: 'half_hs', arenas: [{ id: 'autochess_standard', name: '星序主棋盘' }], units: [] }],
  ]);
  const openedMatches = [];
  let backed = 0;

  const scene = new RankedScene({
    stage,
    getAccount: () => account,
    setAccount: acc => { account = acc; },
    getCatalog: (rs = 'standard') => catalogs.get(rs) ?? null,
    setCatalog: cat => catalogs.set(cat.ruleset ?? 'standard', cat),
    openMatch: m => openedMatches.push(m),
    backToLobby: () => { backed += 1; },
  });

  const render = () => {
    spy.drawn.length = 0;
    stage.beginFrame();
    scene.render();
    stage.endFrame();
    assert.equal(spy.getDepth(), 0, 'Canvas ctx.save/restore depth must balance to 0');
  };

  const touch = (x, y) => ({
    changedTouches: [{ identifier: 1, clientX: x, clientY: y }],
    touches: [{ identifier: 1, clientX: x, clientY: y }],
  });

  const tapText = matcher => {
    const item = spy.drawn.find(d => (matcher instanceof RegExp ? matcher.test(d.text) : d.text.includes(matcher)));
    assert.ok(item, `Expected text matching ${matcher} in [${spy.drawn.map(d => d.text).join(' | ')}]`);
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

  return { stage, scene, spy, requests, openedMatches, getBacked: () => backed, render, tapText };
}

test('RankedScene renders tier crest, LP progress, embedded leaderboard, and switches ladders', async () => {
  const f = createRankedFixture();
  f.scene.onEnter('standard');
  await new Promise(r => setImmediate(r));
  f.render();

  assert.ok(f.spy.drawn.some(d => d.text.includes('星序排位赛')));
  assert.ok(f.spy.drawn.some(d => d.text.includes('黄金 III')));
  assert.ok(f.spy.drawn.some(d => d.text.includes('全服常态排位排行榜')));
  assert.ok(f.spy.drawn.some(d => d.text.includes('星穹王者')));
  assert.ok(f.spy.drawn.some(d => d.text.includes('星序指挥官（我）')));
  assert.ok(f.spy.drawn.some(d => d.text.includes('开始匹配')));

  // Switch to Awakened ladder
  f.tapText('觉醒排位');
  await new Promise(r => setImmediate(r));
  f.render();
  assert.ok(f.spy.drawn.some(d => d.text.includes('白银 II')));
  assert.ok(f.spy.drawn.some(d => d.text.includes('全服觉醒排位排行榜')));
});

test('RankedScene matchmaking overlay supports cancellation and completes into openMatch', async () => {
  const f = createRankedFixture({ quality: 'standard' });
  f.scene.onEnter('standard');
  await new Promise(r => setImmediate(r));
  f.render();

  // Tap 开始匹配 -> searching overlay appears with 8-seat counter and 取消匹配 button
  f.tapText('开始匹配');
  f.render();
  assert.equal(f.scene.animating, true);
  assert.ok(f.spy.drawn.some(d => d.text.includes('正在匹配同段位指挥官')));
  assert.ok(f.spy.drawn.some(d => d.text.includes('取消匹配')));

  // Cancel matchmaking cleanly
  f.tapText('取消匹配');
  f.render();
  assert.equal(f.scene.animating, false);
  assert.equal(f.openedMatches.length, 0);

  // Start again in minimal mode -> completes immediately once API responds
  f.stage.feedback.settings.quality = 'minimal';
  f.tapText('开始匹配');
  await new Promise(r => setImmediate(r));
  f.render();
  assert.equal(f.openedMatches.length, 1);
  assert.equal(f.openedMatches[0].id, 'rk-match-1');
  assert.equal(f.scene.animating, false);
});

test('RankedScene shows resume CTA for active ranked save and guest login preview when signed out', async () => {
  const fResume = createRankedFixture({
    savedMatches: [{ id: 'rk-old', mode: 'ranked', ruleset: 'standard', round_num: 7, phase: 'prep', hp: 61 }],
  });
  fResume.scene.onEnter('standard');
  await new Promise(r => setImmediate(r));
  fResume.render();
  assert.ok(fResume.spy.drawn.some(d => d.text.includes('继续排位赛（第 7 回合 · HP 61）')));

  const fGuest = createRankedFixture({ account: null });
  fGuest.scene.onEnter('standard');
  await new Promise(r => setImmediate(r));
  fGuest.render();
  assert.ok(fGuest.spy.drawn.some(d => d.text.includes('登录开启星序排位赛')));
  assert.ok(fGuest.spy.drawn.some(d => d.text.includes('微信一键登录 · 立即参与排位')));
});

test('LobbyScene routes ranked strip tap to openRanked(ruleset, arena)', () => {
  const spy = makeCanvasSpy();
  const handlers = {};
  global.wx = {
    createCanvas: () => ({ width: 1280, height: 720, getContext: () => spy.ctx }),
    createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
    getStorageSync: () => '',
    setStorageSync() {},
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
  stage.feedback.settings.quality = 'minimal';
  const rankedCalls = [];
  const scene = new LobbyScene({
    stage,
    getAccount: () => null,
    setAccount() {},
    getCatalog: () => ({ ruleset: 'standard', arenas: [{ id: 'autochess_standard', name: '星序主棋盘' }], units: [] }),
    setCatalog() {},
    openMatch() {},
    openRanked: (rs, arena) => rankedCalls.push({ rs, arena }),
    openRooms() {},
  });
  scene.connected = true;
  scene.loading = false;

  const render = () => {
    spy.drawn.length = 0;
    stage.beginFrame();
    scene.render();
    stage.endFrame();
    assert.equal(spy.getDepth(), 0);
  };
  const tapText = text => {
    const item = spy.drawn.find(d => d.text.includes(text));
    assert.ok(item, `Missing ${text}`);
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
    const t = { changedTouches: [{ identifier: 1, clientX: tx, clientY: ty }], touches: [{ identifier: 1, clientX: tx, clientY: ty }] };
    handlers.start(t);
    handlers.end(t);
  };

  render();
  tapText('星序棋盘 · 常态局');
  render();
  assert.ok(spy.drawn.some(d => d.text.includes('进入排位主页 →')));
  tapText('8人常态排位');
  assert.deepEqual(rankedCalls, [{ rs: 'standard', arena: 'autochess_standard' }]);
});
