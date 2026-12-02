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
