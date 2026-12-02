const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const esbuild = createRequire(path.resolve(__dirname, '../../frontend/package.json'))('esbuild');
const root = path.resolve(__dirname, '../..');

function bundle(relative) {
  const code = esbuild.buildSync({
    entryPoints: [path.join(root, relative)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    define: { 'import.meta.env': '{}' },
    alias: { '@shared': path.join(root, 'frontend/src') },
    logLevel: 'silent',
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
  return mod.exports;
}

function setupWx() {
  const saves = [];
  const createCanvas = () => {
    let depth = 0;
    const methods = {
      save: () => { depth++; },
      restore: () => { assert.ok(depth > 0, 'balanced canvas restore'); depth--; },
      measureText: s => ({ width: String(s).length * 8 }),
      fillText: () => {},
      strokeText: () => {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    };
    const ctx = new Proxy(methods, {
      get: (t, k) => (k in t ? t[k] : () => {}),
      set: (t, k, v) => ((t[k] = v), true),
    });
    const canvas = { width: 0, height: 0, getContext: () => ctx };
    saves.push(() => depth);
    return canvas;
  };
  global.wx = {
    createCanvas,
    createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
    getStorageSync: () => '',
    setStorageSync() {},
    onTouchStart() {},
    onTouchMove() {},
    onTouchEnd() {},
    onTouchCancel() {},
    showModal() {},
    vibrateShort() {},
  };
  return { saves };
}

test('PrepMotionController keeps concurrent purchases alive and distinguishes 2-star vs 3-star durations', () => {
  setupWx();
  const { PrepMotionController } = bundle('minigame/src/rendering/prepMotion.ts');
  const ctrl = new PrepMotionController();
  const locate = s => (s.location === 'bench' ? { x: 100 + (s.bench_idx ?? 0) * 60, y: 560 } : { x: 400, y: 260 });
  const shop = i => ({ x: 300 + i * 120, y: 650 });

  const t0 = 1000;
  ctrl.start([{ type: 'purchase', serial: 'Y1', shop_index: 0, target: { id: 'u1', location: 'bench', coord: null, bench_idx: 0 } }], locate, shop, t0);
  // Rapid second buy 50ms later must NOT cancel u1's flight
  ctrl.start([{ type: 'purchase', serial: 'Y2', shop_index: 1, target: { id: 'u2', location: 'bench', coord: null, bench_idx: 1 } }], locate, shop, t0 + 50);

  assert.equal(ctrl.hidden('u1', t0 + 100), true);
  assert.equal(ctrl.hidden('u2', t0 + 100), true);
  assert.equal(ctrl.hidden('u1', t0 + 300), false);

  // 3-star merge lasts longer than 2-star merge
  ctrl.clear();
  const target = { id: 'k', location: 'board', coord: 'A1', bench_idx: null };
  ctrl.start([{ type: 'merge', serial: 'Y1', to_star: 2, sources: [target], target }], locate, shop, t0);
  assert.equal(ctrl.hidden('k', t0 + 600), false);

  ctrl.clear();
  ctrl.start([{ type: 'merge', serial: 'Y1', to_star: 3, sources: [target], target }], locate, shop, t0);
  assert.equal(ctrl.hidden('k', t0 + 600), true);
  assert.equal(ctrl.hidden('k', t0 + 860), false);
});

test('PrepMotionController diffRelocations animates deploy, recall, and auto_arrange without backend relocate events', () => {
  setupWx();
  const { PrepMotionController } = bundle('minigame/src/rendering/prepMotion.ts');
  const ctrl = new PrepMotionController();
  const base = {
    id: 'm1',
    round_num: 1,
    phase: 'prep',
    player: {
      board: [{ id: 'a', serial: 'Y1', location: 'board', coord: 'A1', bench_idx: null }],
      bench: [{ id: 'b', serial: 'Y2', location: 'bench', coord: null, bench_idx: 0 }],
    },
  };
  const after = {
    id: 'm1',
    round_num: 1,
    phase: 'prep',
    player: {
      board: [
        { id: 'a', serial: 'Y1', location: 'board', coord: 'B2', bench_idx: null },
        { id: 'b', serial: 'Y2', location: 'board', coord: 'A3', bench_idx: null },
      ],
      bench: [],
    },
  };
  const locate = s => (s.location === 'bench' ? { x: 100, y: 560 } : { x: 300 + s.coord.charCodeAt(0), y: 200 });
  const moved = ctrl.diffRelocations(base, after, [], locate, 2000, 25);
  assert.equal(moved, 2);
  assert.equal(ctrl.hidden('a', 2050), true);
  assert.equal(ctrl.hidden('b', 2050), true);
});

test('BadgeSpriteCache caps LRU size and keeps all offscreen canvas save/restore balanced', () => {
  const { saves } = setupWx();
  const { BadgeSpriteCache } = bundle('minigame/src/rendering/spriteCache.ts');
  const cache = new BadgeSpriteCache();
  const mainCtx = global.wx.createCanvas().getContext('2d');
  for (let i = 0; i < 120; i += 1) {
    cache.draw(mainCtx, 100, 100, 16 + (i % 10), 'star', `#${String(100000 + i).slice(0, 6)}`, '#5ce1d0');
  }
  assert.ok(cache.size <= 96, `LRU cache exceeded max entries: ${cache.size}`);
  for (const depth of saves) assert.equal(depth(), 0);
  cache.clear();
  assert.equal(cache.size, 0);
});

test('HysteresisQuality ignores idle windows, degrades low active fps, and recovers on sustained high fps', () => {
  const { HysteresisQuality } = bundle('minigame/src/rendering/motionPrimitives.ts');
  const q = new HysteresisQuality();
  let t = 1000;
  // Idle 20fps should NOT degrade
  for (let i = 0; i < 80; i += 1) {
    t += 50;
    assert.equal(q.sample(t, false, 'standard'), 'standard');
  }
  // Active ~25fps for >3s degrades standard -> smooth
  for (let i = 0; i < 85; i += 1) {
    t += 40;
    q.sample(t, true, 'standard');
  }
  assert.equal(q.sample(t, true, 'standard'), 'smooth');
  // Active ~60fps for >6s recovers smooth -> standard
  for (let i = 0; i < 420; i += 1) {
    t += 16;
    q.sample(t, true, 'standard');
  }
  assert.equal(q.sample(t, true, 'standard'), 'standard');
});

test('AutoChessCombatVfx enforces strict particle budgets and RoomScene renders with balanced canvas state', () => {
  const { saves } = setupWx();
  const { AutoChessCombatVfx, framePaceMultiplier } = bundle('minigame/src/rendering/autochessCombatVfx.ts');
  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { RoomScene } = bundle('minigame/src/scenes/RoomScene.ts');

  const vfx = new AutoChessCombatVfx();
  vfx.sparks.setQuality('standard');
  vfx.sparks.burst(400, 300, '#ffe081', 120);
  assert.ok(vfx.sparks.active <= 72, `standard sparks cap exceeded: ${vfx.sparks.active}`);
  vfx.sparks.setQuality('smooth');
  vfx.sparks.burst(400, 300, '#ffe081', 120);
  assert.ok(vfx.sparks.active <= 24, `smooth sparks cap exceeded: ${vfx.sparks.active}`);
  vfx.sparks.setQuality('minimal');
  assert.equal(vfx.sparks.active, 0);

  // Adaptive frame pacing: pure move faster, multi-hit slower, 4x stays 1
  const moveFrame = { presentation: [{ kind: 'move', uid: 'a', coord: 'B1', path: ['A1', 'B1'] }] };
  const multiFrame = { presentation: [{ kind: 'impact', crit: true }, { kind: 'impact' }] };
  assert.ok(framePaceMultiplier(moveFrame, 1, 1, 'standard') > 1.2);
  assert.ok(framePaceMultiplier(multiFrame, 1, 1, 'standard') < 0.9);
  assert.equal(framePaceMultiplier(multiFrame, 1, 4, 'standard'), 1);

  const stage = new Stage();
  const roomScene = new RoomScene({
    stage,
    getCatalog: () => null,
    backToLobby() {},
    enterRoomMatch() {},
    setShareRoomCode() {},
  });
  roomScene.activeRoom = {
    code: 'ABC123',
    name: '动效验证房',
    status: 'waiting',
    arena_preset: 'autochess_standard',
    max_players: 4,
    fill_bots: true,
    prep_duration: 30,
    auto_step: true,
    host_account_id: 'h1',
    my_account_id: 'h1',
    my_commander_id: 'p1',
    is_host: true,
    members: [
      { account_id: 'h1', username: 'host', display_name: '房主', ready: true, is_host: true },
      { account_id: 'g1', username: 'guest', display_name: '好友', ready: true, is_host: false },
    ],
    invite_urls: [],
    updated_at: Date.now(),
    match: null,
  };
  stage.beginFrame();
  roomScene.render();
  stage.endFrame();
  for (const depth of saves) assert.equal(depth(), 0);
});

test('AutoChessCombatVfx filters noisy micro-popups, coalesces rapid hits, caps popups/callouts, and skips callouts at 4x', () => {
  setupWx();
  const { AutoChessCombatVfx } = bundle('minigame/src/rendering/autochessCombatVfx.ts');
  const vfx = new AutoChessCombatVfx();
  const now = 5000;

  // 1. Noisy micro-resource / minor status popups are filtered out
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'mp', text: '+2 MP' }, 0, now, 700, 1), false);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'san', text: '-1 SAN' }, 0, now, 700, 1), false);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'moon', text: '+1 月能' }, 0, now, 700, 1), false);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'status', text: '吟唱' }, 0, now, 700, 1), false);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'shield', text: '护盾 3' }, 0, now, 700, 1), false);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'heal', text: '+2' }, 0, now, 700, 1), false);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'miss', text: '未命中' }, 0, now, 700, 4), false);
  assert.equal(vfx.popups.length, 0);

  // Valid shield (>=5) and heal (>=3) are accepted
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'shield', text: '护盾 12' }, 0, now, 700, 1), true);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'heal', text: '+6' }, 0, now, 700, 1), true);
  assert.equal(vfx.pushPopup({ uid: 'u1', coord: 'B2', kind: 'heal', text: '+5' }, 0, now + 100, 700, 1), true);
  const mergedHeal = vfx.popups.find(p => p.popup.kind === 'heal');
  assert.equal(mergedHeal.popup.text, '+11');

  // 2. Rapid non-crit dmg on same unit within 220ms coalesces; crit remains separate
  vfx.clear(now);
  assert.equal(vfx.pushPopup({ uid: 't1', coord: 'D3', kind: 'dmg', text: '-8' }, 0, now, 700, 1), true);
  assert.equal(vfx.pushPopup({ uid: 't1', coord: 'D3', kind: 'dmg', text: '-9' }, 0, now + 120, 700, 1), true);
  assert.equal(vfx.popups.length, 1);
  assert.equal(vfx.popups[0].popup.text, '-17');

  assert.equal(vfx.pushPopup({ uid: 't1', coord: 'D3', kind: 'dmg', text: '-45', crit: true }, 0, now + 150, 820, 1), true);
  assert.equal(vfx.popups.length, 2);

  // 3. Hard cap of 6 on-screen popups, preserving crits/kills over routine hits
  for (let i = 0; i < 10; i += 1) {
    vfx.pushPopup({ uid: `m${i}`, coord: 'E3', kind: 'dmg', text: `-${10 + i}` }, 0, now + 200 + i * 10, 700, 1);
  }
  assert.equal(vfx.popups.length, 6);
  assert.ok(vfx.popups.some(p => p.popup.crit), 'crit popup must survive eviction');

  // 4. Skill callout pills capped at 1, and skipped at 4x speed
  vfx.clear(now);
  const center = () => ({ x: 420, y: 300 });
  const settings = { flash: true, shake: true, audio: true, quality: 'standard' };
  const makeCastFrame = (seq, skillName) => ({
    seq,
    slot_ms: 480,
    actor_uid: 'a1',
    snapshot: { round: 1, overtime_start_round: 10, units: [{ uid: 'a1', team: 'Y', serial: 'Y1', name: '甲', coord: 'A1', hp: 100, max_hp: 100, mp: 10, max_mp: 10, shield: 0, alive: true, flying: false, is_summon: false }] },
    presentation: [{ kind: 'action', uid: 'a1', coord: 'A1', skill_id: `s${seq}`, label: skillName }],
    vfx_events: [],
  });
  const f1 = makeCastFrame(1, '星屑连弹');
  const f2 = makeCastFrame(2, '终焉流星');
  vfx.update(now, 'standard', f1.snapshot, f1, null, 0.5, 480, center, 48, settings, 1);
  assert.equal(vfx.callouts.length, 1);
  assert.equal(vfx.callouts[0].label, '星屑连弹');
  vfx.update(now + 100, 'standard', f2.snapshot, f2, f1.snapshot, 0.5, 480, center, 48, settings, 1);
  assert.equal(vfx.callouts.length, 1);
  assert.equal(vfx.callouts[0].label, '终焉流星');

  // At 4x speed, no skill callout pill is emitted
  vfx.clear(now);
  const f3 = makeCastFrame(3, '高速施法');
  vfx.update(now + 200, 'standard', f3.snapshot, f3, null, 0.5, 480, center, 48, settings, 4);
  assert.equal(vfx.callouts.length, 0);
});

test('summonDisplay collapses stacked AutoChess summons (both protocol & legacy) and MatchScene renders smaller summons with ×N badges', () => {
  const { saves } = setupWx();
  const {
    autoChessUnitRadius,
    autoChessBarWidth,
    classicUnitRadius,
    classicBarWidth,
    collapseAutoChessSummonPoses,
    resolveSummonTokenVisual,
  } = bundle('minigame/src/rendering/summonDisplay.ts');
  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');

  // 0. Distinctive per-summon token visuals map all key summon templates
  assert.equal(resolveSummonTokenVisual('春上 的 蜂鸟').emblem, 'hummingbird');
  assert.equal(resolveSummonTokenVisual('雪羽 的 小雪人').emblem, 'snowman');
  assert.equal(resolveSummonTokenVisual('血天使 的 血液长枪').emblem, 'lance');
  assert.equal(resolveSummonTokenVisual('四象使 的 玄武').emblem, 'tortoise');
  assert.equal(resolveSummonTokenVisual('四象使 的 三合一').emblem, 'trinity');
  assert.equal(resolveSummonTokenVisual('月羽 的 虚假之月').emblem, 'bloodmoon');
  assert.equal(resolveSummonTokenVisual('未知召唤物').emblem, 'star');

  // 1. Summons must render meaningfully smaller than regular units in both AutoChess & Classic
  assert.ok(autoChessUnitRadius(50, true, 1) < autoChessUnitRadius(50, false, 1) * 0.75);
  assert.ok(autoChessBarWidth(50, true, 1) < autoChessBarWidth(50, false, 1) * 0.75);
  assert.ok(classicUnitRadius(54, true, 1) < classicUnitRadius(54, false, 1) * 0.75);
  assert.ok(classicBarWidth(54, true, 1) < classicBarWidth(54, false, 1) * 0.75);

  // 2. Collapse with backend representative + group_count, including dying old rep promotion
  const makePose = (uid, overrides = {}) => ({
    unit: {
      uid,
      name: '春上 的 蜂鸟',
      serial: '',
      team: 'Y',
      coord: 'B3',
      hp: 10,
      max_hp: 10,
      mp: 0,
      max_mp: 0,
      shield: 0,
      flying: true,
      dying: false,
      is_summon: true,
      coord_history: [],
      ...overrides,
    },
    x: 1,
    y: 2,
    scale: 1,
    alpha: 1,
    hp: overrides.hp ?? 10,
    lagHp: overrides.hp ?? 10,
    shield: 0,
    hit: 0,
    height: 0,
  });

  const protocolCollapsed = collapseAutoChessSummonPoses([
    makePose('hero1', { name: '焰绯', serial: 'Y1', is_summon: false, coord: 'A1', hp: 100, max_hp: 100 }),
    makePose('s1', { representative: 's1', group_count: 3, hp: 0 }), // dying old rep
    makePose('s2', { representative: 's2', group_count: 2, hp: 10 }), // promoted rep
    makePose('s3', { representative: 's2', group_count: 2, hp: 10 }), // living member
  ]);
  assert.equal(protocolCollapsed.length, 2);
  const stackItem = protocolCollapsed.find(item => item.pose.unit.is_summon);
  assert.equal(stackItem.pose.unit.uid, 's2');
  assert.equal(stackItem.stackCount, 2);
  assert.deepEqual(stackItem.memberUids.sort(), ['s1', 's2', 's3']);

  // 3. Legacy fallback without representative/group_count groups by team+coord+name+serial
  const legacyCollapsed = collapseAutoChessSummonPoses([
    makePose('l1', { coord: 'C4' }),
    makePose('l2', { coord: 'C4' }),
    makePose('l3', { coord: 'C4' }),
    makePose('solo', { coord: 'D4', name: '虚假之月' }),
  ]);
  assert.equal(legacyCollapsed.length, 2);
  assert.equal(legacyCollapsed[0].stackCount, 3);
  assert.equal(legacyCollapsed[1].stackCount, 1);

  // 4. Total group defeat retains a single fading pose with stackCount 0
  const dyingCollapsed = collapseAutoChessSummonPoses([
    makePose('d1', { representative: 'd1', group_count: 0, hp: 0 }),
    makePose('d2', { representative: 'd1', group_count: 0, hp: 0 }),
  ]);
  assert.equal(dyingCollapsed.length, 1);
  assert.equal(dyingCollapsed[0].stackCount, 0);

  // 5. MatchScene combat rendering emits ×3 badge (not ×1) and keeps canvas state balanced
  const drawnTexts = [];
  const origCreateCanvas = global.wx.createCanvas;
  global.wx.createCanvas = () => {
    const c = origCreateCanvas();
    const rawCtx = c.getContext('2d');
    const origFillText = rawCtx.fillText;
    rawCtx.fillText = s => {
      drawnTexts.push(String(s));
      origFillText(s);
    };
    return c;
  };
  const stage = new Stage();
  const scene = new MatchScene({
    stage,
    getAccount: () => null,
    setAccount() {},
    getCatalog: () => null,
    backToLobby() {},
  });
  scene.scheduleCombatStep = () => {};
  const m = {
    id: 'm-summon',
    motion_protocol: 1,
    mode: 'pve12',
    ruleset: 'standard',
    arena_name: '测试场',
    arena_preset: 'autochess_standard',
    round_num: 3,
    phase: 'combat',
    watching_cid: 'p1',
    opponent_name: '试炼',
    lineup: null,
    prep_deadline: 0,
    winner_id: null,
    combat_frames: [],
    map: { width: 10, height: 7, terrain: {}, deploy_cols: { Y: [0, 1, 2], X: [7, 8, 9] } },
    live_snapshot: {
      round: 2,
      overtime_start_round: 15,
      width: 10,
      height: 7,
      terrain: {},
      deploy_cols: { Y: [0, 1, 2], X: [7, 8, 9] },
      units: [
        { uid: 'h1', name: '焰绯', serial: 'Y1', team: 'Y', coord: 'B2', hp: 80, max_hp: 100, mp: 10, max_mp: 20, star: 2, shield: 0, flying: false, dying: false, is_summon: false, coord_history: [] },
        { uid: 's1', name: '春上 的 蜂鸟', serial: '', team: 'Y', coord: 'C3', hp: 10, max_hp: 10, mp: 0, max_mp: 0, star: 1, shield: 0, flying: true, dying: false, is_summon: true, representative: 's1', group_count: 3, size: 1, coord_history: [] },
        { uid: 's2', name: '春上 的 蜂鸟', serial: '', team: 'Y', coord: 'C3', hp: 10, max_hp: 10, mp: 0, max_mp: 0, star: 1, shield: 0, flying: true, dying: false, is_summon: true, representative: 's1', group_count: 3, size: 1, coord_history: [] },
        { uid: 's3', name: '春上 的 蜂鸟', serial: '', team: 'Y', coord: 'C3', hp: 10, max_hp: 10, mp: 0, max_mp: 0, star: 1, shield: 0, flying: true, dying: false, is_summon: true, representative: 's1', group_count: 3, size: 1, coord_history: [] },
        { uid: 'solo1', name: '影之克隆', serial: '', team: 'X', coord: 'H4', hp: 15, max_hp: 15, mp: 5, max_mp: 10, star: 1, shield: 0, flying: false, dying: false, is_summon: true, representative: 'solo1', group_count: 1, size: 1, coord_history: [] },
      ],
    },
    player: {
      id: 'p1', name: '棋手', hp: 100, max_hp: 100, gold: 10, level: 3, xp: 0, xp_to_next: 4, max_pop: 3,
      max_interest: 5, free_rerolls: 0, streak: 0, shop_locked: false, shop: [null, null, null, null, null],
      board: [], bench: [], bench_capacity: 6, synergies: [], augments: [], pending_augments: [], placement: null,
    },
    commanders: [],
    last_round_report: null,
    logs: [],
  };
  scene.onEnter(m);
  stage.beginFrame();
  scene.render();
  stage.endFrame();
  assert.ok(drawnTexts.includes('×3'), 'stacked summon count badge ×3 should be drawn on AutoChess board');
  assert.ok(!drawnTexts.includes('×1'), 'single unstacked summon should not draw ×1 badge on board');
  for (const depth of saves) assert.equal(depth(), 0);
  scene.onLeave();
});
