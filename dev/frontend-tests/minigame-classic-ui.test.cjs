const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const esbuild = createRequire(path.join(root, 'frontend/package.json'))('esbuild');
function bundle(relative) {
  const code = esbuild.buildSync({ entryPoints: [path.join(root, relative)], bundle: true, platform: 'node', format: 'cjs', write: false,
    alias: { '@shared': path.join(root, 'frontend/src') }, define: { 'import.meta.env': '{}' }, logLevel: 'silent' }).outputFiles[0].text;
  const module = { exports: {} }; new Function('module', 'exports', 'require', code)(module, module.exports, require); return module.exports;
}
const { classicSaveKey, recentClassicSaves } = bundle('minigame/src/components/classicSaves.ts');
function fixture() {
  const handlers = {}, drawn = [], storage = new Map(), requests = []; let depth = 0;
  const ctx = new Proxy({ save() { depth++; }, restore() { assert.ok(depth > 0); depth--; }, measureText: s => ({ width: String(s).length * 7 }),
    fillText: s => drawn.push(String(s)), createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) },
    { get: (target, key) => key in target ? target[key] : () => {}, set: (target, key, value) => (target[key] = value, true) });
  global.wx = { createCanvas: () => ({ width: 1280, height: 720, getContext: () => ctx }), createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }), getStorageSync: key => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value), onTouchStart: fn => handlers.start = fn, onTouchMove: fn => handlers.move = fn,
    onTouchEnd: fn => handlers.end = fn, onTouchCancel: fn => handlers.cancel = fn, showModal() {},
    cloud: { init() {}, callContainer: options => requests.push(options) } };
  const { Stage } = bundle('minigame/src/rendering/ui.ts'), { ClassicScene } = bundle('minigame/src/scenes/ClassicScene.ts');
  const stage = new Stage(); let account = 'alice';
  const scene = new ClassicScene(stage, () => {}, () => account); scene.active = true;
  scene.poller.start = () => {}; scene.loadChoices = async () => {};
  const catalog = Array.from({ length: 20 }, (_, i) => ({ serial: `Y${i + 1}`, name: `角色${i + 1}`, role: '先锋', emblem: 'star', color: '#b29cff' }));
  scene.catalog = catalog; scene.profile = { coins: 100, unlocked: catalog.map(c => c.serial), starters: [], prices: {} };
  const render = () => { drawn.length = 0; stage.beginFrame(); scene.render(); stage.endFrame(); assert.equal(depth, 0); };
  return { stage, scene, catalog, handlers, drawn, storage, requests, render, setAccount: value => { account = value; } };
}
const touch = (x, y, identifier = 1) => ({ changedTouches: [{ identifier, clientX: x, clientY: y }], touches: [{ identifier, clientX: x, clientY: y }] });
const settle = () => new Promise(resolve => setImmediate(resolve));
function tour(id = 't') { return { id, classic: { account_id: 'alice', claimed: true }, phase: 'regular', status: 'paused', format: '1v1',
  teams: Array.from({ length: 18 }, (_, i) => [`Y${i + 1}`]), standings: Array.from({ length: 18 }, (_, id) => ({ id, points: 18 - id, wins: 10, battles: 12 })),
  completed: 20, schedule: Array(20).fill({}), results: [], series: [], revision: 1 }; }
function savedRoom(id = 'm') { return { code: 'room', me: 'p', revision: 1, running: false, speed: 1, controls: {},
  classic: { id, started: false, side: 'Y' }, snapshot: { state: { phase: 'prep', round: 1 }, units: [], turn: null,
    effects: [], graveyard: [], map: { width: 10, height: 8, obstacles: {} } }, history: [] }; }
function initialReplies(f, matches, tournaments) {
  const replies = { '/classic/profile': f.scene.profile, '/catalog': { characters: [], summon_templates: {}, item_templates: {} },
    '/classic/matches': { matches }, '/tournaments': { tournaments }, '/settings': {} };
  const initial = f.requests.splice(0);
  for (const request of initial) request.success({ statusCode: 200, data: replies[request.path.replace('/api/ui', '')] });
}

test('single-row roster accumulates horizontal drag across frames, clips touch regions and never selects on a swipe', () => {
  const f = fixture(); f.render();
  const zones = f.stage.scrollZones.filter(z => z.key === 'classic-roster'); assert.equal(zones.length, 1); assert.equal(zones[0].axis, 'x');
  f.handlers.start(touch(600, 360));
  for (const x of [400, 200, 80]) { f.handlers.move(touch(x, 360)); f.render(); }
  f.handlers.end(touch(80, 360)); assert.equal(f.scene.rosterOffset, 520); assert.deepEqual(f.scene.teams.Y, []);
  for (const hit of f.stage.hitRegions.filter(h => h.h === 210)) assert.ok(hit.x >= 40 && hit.x + hit.w <= 1240);
  f.handlers.start(touch(150, 350)); f.handlers.end(touch(150, 350)); assert.deepEqual(f.scene.teams.Y, ['Y4']);
  const offset = f.scene.rosterOffset;
  f.handlers.start(touch(400, 350)); f.handlers.move(touch(400, 250)); f.handlers.end(touch(400, 250));
  assert.equal(f.scene.rosterOffset, offset); f.scene.onLeave();
});

test('standings drag accumulates on the same captured gesture, reaches the final team, and clamps at both ends', () => {
  const f = fixture(); f.scene.tournament = tour(); f.scene.view = 'tournament'; f.render();
  f.handlers.start(touch(600, 550));
  f.handlers.move(touch(600, 450)); f.render(); assert.equal(f.scene.scroll, 100);
  f.handlers.move(touch(600, 350)); f.render(); assert.equal(f.scene.scroll, 200);
  f.handlers.move(touch(600, -500)); f.render(); assert.equal(f.scene.scroll, 529); assert.ok(f.drawn.includes('角色18'));
  f.handlers.end(touch(600, -500));
  f.handlers.start(touch(600, 320)); f.handlers.move(touch(600, 2000)); f.handlers.end(touch(600, 2000)); f.render();
  assert.equal(f.scene.scroll, 0); assert.ok(f.drawn.includes('角色1')); assert.ok(f.drawn.includes('胜 / 场')); f.scene.onLeave();
});

test('recent save ordering combines server update time and local visits and ignores deleted or malformed references', () => {
  const stored = { kind: 'tournament', id: 'old', view: 'room', roomCode: 'r', openedAt: 5000 };
  const saves = recentClassicSaves([{ id: 'm', updated_at: 6 }], [{ id: 'old', updated_at: 1 }], stored);
  assert.deepEqual(saves.map(s => s.id), ['m', 'old']); assert.equal(saves[1].roomCode, 'r');
  assert.equal(recentClassicSaves([{ id: 'm' }], [], stored)[0].id, 'm');
  assert.equal(recentClassicSaves([{ wrong: 'x' }], [], stored).length, 0);
  assert.notEqual(classicSaveKey('alice'), classicSaveKey('bob'));
});

test('entering classic automatically opens the newest account save using only read requests', async () => {
  const f = fixture(); f.scene.onEnter(); initialReplies(f, [{ id: 'm', updated_at: 3 }], [{ ...tour(), updated_at: 2 }]); await settle();
  const request = f.requests.shift(); assert.equal(request.path, '/api/ui/classic/matches/m'); assert.equal(request.method, 'GET');
  request.success({ statusCode: 200, data: savedRoom() }); await settle();
  assert.equal(f.scene.view, 'room'); assert.equal(f.storage.get(classicSaveKey('alice')).id, 'm');
  assert.equal(f.storage.has(classicSaveKey('bob')), false); assert.equal(f.requests.length, 0); f.scene.onLeave();
});

test('recent tournament room restores its tournament context; an expired room falls back to the overview without advancing', async () => {
  for (const expired of [false, true]) {
    const f = fixture(); f.storage.set(classicSaveKey('alice'), { kind: 'tournament', id: 't', view: 'room', roomCode: 'r', openedAt: Date.now() });
    f.scene.onEnter(); initialReplies(f, [], [tour()]); await settle();
    const t = { ...tour(), current: { room: 'r' } }; f.requests.shift().success({ statusCode: 200, data: t }); await settle();
    const request = f.requests.shift(); assert.equal(request.path, '/api/ui/rooms/r');
    const room = savedRoom(); room.classic.tournament_id = 't';
    request.success({ statusCode: expired ? 404 : 200, data: expired ? { message: 'gone' } : room }); await settle();
    assert.equal(f.scene.view, expired ? 'tournament' : 'room'); assert.equal(f.scene.tournament.id, 't'); assert.equal(f.requests.length, 0); f.scene.onLeave();
  }
});

test('failed recent save tries the next available save and a network failure returns to the save picker', async () => {
  for (const status of [404, 500]) {
    const f = fixture(); f.scene.onEnter(); initialReplies(f, [{ id: 'gone', updated_at: 3 }], [{ ...tour(), updated_at: 2 }]); await settle();
    f.requests.shift().success({ statusCode: status, data: { message: 'unavailable' } }); await settle();
    if (status === 404) { f.requests.shift().success({ statusCode: 200, data: tour() }); await settle(); assert.equal(f.scene.view, 'tournament'); }
    else { assert.equal(f.scene.view, 'setup'); assert.equal(f.scene.overlay, 'saves'); }
    f.scene.onLeave();
  }
});

test('late restore responses cannot navigate after returning to setup, leaving, or switching account', async () => {
  for (const cancel of ['setup', 'leave', 'account']) {
    const f = fixture(); f.scene.onEnter(); initialReplies(f, [{ id: 'm', updated_at: 3 }], []); await settle(); const request = f.requests.shift();
    if (cancel === 'setup') f.scene.returnToSetup();
    if (cancel === 'leave') f.scene.onLeave();
    if (cancel === 'account') f.setAccount('bob');
    request.success({ statusCode: 200, data: savedRoom() }); await settle();
    assert.equal(f.scene.view, 'setup'); assert.equal(f.storage.has(classicSaveKey('bob')), false); assert.equal(f.scene.room, null); f.scene.onLeave();
  }
});

test('tournament speed selector uses the web 1/2/4 settings and is usable during simulation', async () => {
  const f = fixture(); f.scene.view = 'tournament';
  f.scene.tournament = { ...tour(), status: 'running', speed: 2, classic: { claimed: false, sandbox: true } };
  const calls = [];
  f.scene.post = async (route, payload) => { calls.push({ route, payload }); return { ...f.scene.tournament, speed: payload.speed, revision: 2 }; };
  f.render();
  f.handlers.start(touch(984, 201)); f.handlers.end(touch(984, 201)); await settle();
  assert.equal(calls[0].payload.op, 'speed'); assert.equal(calls[0].payload.speed, 4);
  assert.equal(calls[0].route, '/tournaments/t/advance'); assert.equal(f.scene.tournament.speed, 4);
  assert.equal(f.scene.tournament.status, 'running'); f.scene.onLeave();
});

test('tournament mode selector routes to the same direct and turn operations as the web', async () => {
  const f = fixture(); f.scene.view = 'tournament';
  f.scene.tournament = { ...tour(), phase: 'playoffs', classic: { claimed: false, sandbox: true, placement: 1 }, speed: 2 };
  f.scene.series = 'qf'; const calls = [];
  f.scene.post = async (route, payload) => { calls.push(payload); return { ...f.scene.tournament, revision: 2, status: 'running' }; };
  f.render(); f.handlers.start(touch(1120, 201)); f.handlers.end(touch(1120, 201)); f.render();
  assert.equal(f.scene.tournamentSimulationMode, 'turn'); assert.ok(f.drawn.includes('逐回合模拟选中场次'));
  f.handlers.start(touch(300, 650)); f.handlers.end(touch(300, 650)); await settle();
  assert.equal(calls[0].op, 'turn_game'); assert.equal(calls[0].series, 'qf'); f.scene.onLeave();
});

test('regular season stays in direct simulation and stale speed responses cannot replace another screen', async () => {
  const f = fixture(); f.scene.view = 'tournament';
  f.scene.tournament = { ...tour(), speed: 2, classic: { claimed: false } }; f.scene.tournamentSimulationMode = 'turn'; f.render();
  assert.ok(f.drawn.includes('直接模拟'));
  f.handlers.start(touch(1120, 201)); f.handlers.end(touch(1120, 201)); assert.equal(f.scene.tournamentSimulationMode, 'turn');
  let finish; f.scene.post = () => new Promise(resolve => { finish = resolve; });
  const work = f.scene.setTournamentSpeed(4); f.scene.returnToSetup();
  finish({ ...tour(), speed: 4, revision: 2 }); await work;
  assert.equal(f.scene.tournament, null); assert.equal(f.scene.view, 'setup'); f.scene.onLeave();
});

test('new standard and half-transformed autochess scenes both start at 2x', () => {
  const f = fixture(), { MatchScene } = bundle('minigame/src/scenes/MatchScene.ts');
  for (const ruleset of ['standard', 'half_hs']) {
    const match = new MatchScene({ stage: f.stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
    match.schedulePrepAutoStart = () => {};
    match.onEnter({ id: 'm', round_num: 1, ruleset, phase: 'prep', player: { id: 'p' }, combat_frames: [] });
    assert.equal(match.combatSpeed, 2); assert.equal(match.playback.speed, 2); match.onLeave();
  }
  f.scene.onLeave();
});

test('roster sorts unlocked characters ahead of locked characters while preserving relative order', () => {
  const f = fixture();
  f.scene.profile = { coins: 100, unlocked: ['Y8', 'Y3', 'Y15'], starters: [], prices: {} };
  f.render();
  const names = f.drawn.filter(text => /^角色\d+$/.test(text));
  assert.deepEqual(names.slice(0, 5), ['角色3', '角色8', '角色15', '角色1', '角色2']);
  // Tapping the first card selects Y3 (first owned character).
  f.handlers.start(touch(100, 350)); f.handlers.end(touch(100, 350));
  assert.deepEqual(f.scene.teams.Y, ['Y3']);
  f.scene.onLeave();
});

test('battle preparation and control overlay list participant vertical cards with HP/MP and toggle own unit on tap', () => {
  const f = fixture();
  const room = savedRoom('prep-test');
  room.snapshot.units = [
    { uid: 'u1', serial: 'Y1', name: '角色1', team: 'Y', coord: 'C4', hp: 82, hp_max: 100, mp: 24, mp_max: 35, san: 68, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [], controller: 'p', move_remaining: 4 },
    { uid: 'u2', serial: 'Y2', name: '角色2', team: 'X', coord: 'H4', hp: 64, hp_max: 100, mp: 18, mp_max: 30, san: 60, life_state: 'active', summon: false, representative: 'u2', statuses: [], buffs: [], controller: 'ai', move_remaining: 3 },
  ];
  f.scene.openRoom(room);
  assert.deepEqual(f.scene.selected, ['u1']);
  f.render();
  assert.ok(f.drawn.includes('82/100'));
  assert.ok(f.drawn.includes('24/35'));
  assert.ok(f.drawn.includes('64/100'));
  assert.ok(f.drawn.includes('VS'));

  // Tap own participant card to deselect, then tap again to reselect.
  const cardHits = f.stage.hitRegions.filter(h => h.h > 260 && h.w >= 140 && h.w <= 210);
  assert.equal(cardHits.length, 2);
  const ownHit = cardHits[0], enemyHit = cardHits[1];
  f.handlers.start(touch(ownHit.x + ownHit.w / 2, ownHit.y + 80));
  f.handlers.end(touch(ownHit.x + ownHit.w / 2, ownHit.y + 80));
  assert.deepEqual(f.scene.selected, []);
  f.handlers.start(touch(ownHit.x + ownHit.w / 2, ownHit.y + 80));
  f.handlers.end(touch(ownHit.x + ownHit.w / 2, ownHit.y + 80));
  assert.deepEqual(f.scene.selected, ['u1']);

  // Tapping enemy card does not add it to own selection.
  f.handlers.start(touch(enemyHit.x + enemyHit.w / 2, enemyHit.y + 80));
  f.handlers.end(touch(enemyHit.x + enemyHit.w / 2, enemyHit.y + 80));
  assert.deepEqual(f.scene.selected, ['u1']);

  // Mid-battle control overlay reuses the same vertical participant card toggle.
  f.scene.room.classic.started = true;
  f.scene.overlay = 'control';
  f.render();
  assert.ok(f.drawn.includes('82/100'));
  const modalHits = f.stage.hitRegions.filter(h => h.h > 250 && h.w >= 140 && h.w <= 210);
  assert.equal(modalHits.length, 2);
  f.handlers.start(touch(modalHits[0].x + modalHits[0].w / 2, modalHits[0].y + 80));
  f.handlers.end(touch(modalHits[0].x + modalHits[0].w / 2, modalHits[0].y + 80));
  assert.deepEqual(f.scene.selected, []);
  f.scene.onLeave();
});

test('room poll 404 returns to tournament overview when tournament exists, and exits to setup when tournament is also 404', async () => {
  for (const tourMissing of [false, true]) {
    const f = fixture();
    const toasts = [];
    f.stage.showToast = msg => toasts.push(msg);
    const t = tour('tour-404');
    f.scene.tournaments = [t];
    f.scene.tournament = t;
    const room = savedRoom('m-404');
    room.classic.tournament_id = t.id;
    f.scene.openRoom(room);

    const outcomePromise = f.scene.poll();
    await settle();
    const pollReq = f.requests.shift();
    assert.ok(pollReq.path.includes('/rooms/room/poll'));
    pollReq.success({ statusCode: 404, data: { message: '房间不存在或服务已重启，请重新创建房间' } });
    await settle();

    const tourReq = f.requests.shift();
    assert.equal(tourReq.path, '/api/ui/tournaments/tour-404');
    tourReq.success({ statusCode: tourMissing ? 404 : 200, data: tourMissing ? { message: '赛事不存在' } : t });
    const outcome = await outcomePromise;

    if (tourMissing) {
      assert.equal(outcome, 'stop');
      assert.equal(f.scene.view, 'setup');
      assert.equal(f.scene.tournament, null);
      assert.equal(f.scene.room, null);
      assert.equal(f.scene.tournaments.length, 0);
      assert.ok(toasts.some(m => m.includes('赛事不存在')));
    } else {
      assert.equal(outcome, 'changed');
      assert.equal(f.scene.view, 'tournament');
      assert.equal(f.scene.tournament.id, t.id);
      assert.ok(!toasts.some(m => m.includes('战斗房间已失效')));
    }
    f.scene.onLeave();
  }
});

test('room back button escapes even when busy and falls back to setup if tournament returns 404', async () => {
  const f = fixture();
  const toasts = [];
  f.stage.showToast = msg => toasts.push(msg);
  const t = tour('tour-gone');
  f.scene.tournaments = [t];
  f.scene.tournament = t;
  const room = savedRoom('m-gone');
  room.classic.started = true;
  room.classic.tournament_id = t.id;
  f.scene.openRoom(room);
  f.scene.busy = true;
  f.render();

  // Top-left "← 返回" button in renderBattleTopHud (x: left=22, y: 10, w: 84, h: 34)
  f.handlers.start(touch(55, 25));
  f.handlers.end(touch(55, 25));
  await settle();
  const tourReq = f.requests.shift();
  assert.equal(tourReq.path, '/api/ui/tournaments/tour-gone');
  tourReq.success({ statusCode: 404, data: { message: '赛事不存在' } });
  await settle();

  assert.equal(f.scene.view, 'setup');
  assert.equal(f.scene.busy, false);
  assert.equal(f.scene.tournament, null);
  assert.equal(f.scene.room, null);
  assert.equal(f.scene.tournaments.length, 0);
  assert.ok(toasts.some(m => m.includes('赛事不存在')));
  f.scene.onLeave();
});

test('room control 404 triggers recovery and tournament poll 404 exits cleanly without looping', async () => {
  const f = fixture();
  const t = tour('tour-ctrl');
  f.scene.tournaments = [t];
  f.scene.tournament = t;
  const room = savedRoom('m-ctrl');
  room.classic.tournament_id = t.id;
  f.scene.openRoom(room);

  const ctrlWork = f.scene.control('play');
  await settle();
  const ctrlReq = f.requests.shift();
  assert.equal(ctrlReq.path, '/api/ui/rooms/room/control');
  ctrlReq.success({ statusCode: 404, data: { message: '房间不存在或服务已重启，请重新创建房间' } });
  await settle();
  const tourReq = f.requests.shift();
  assert.equal(tourReq.path, '/api/ui/tournaments/tour-ctrl');
  tourReq.success({ statusCode: 200, data: t });
  await ctrlWork;
  assert.equal(f.scene.view, 'tournament');

  // Now simulate tournament poll receiving 404 while running.
  f.scene.tournament = { ...t, status: 'running' };
  const origSetTimeout = global.setTimeout;
  global.setTimeout = fn => { fn(); return 0; };
  try {
    const pollWork = f.scene.poll();
    await settle();
    const tPollReq = f.requests.shift();
    assert.equal(tPollReq.path, '/api/ui/tournaments/tour-ctrl');
    tPollReq.success({ statusCode: 404, data: { message: '赛事不存在' } });
    const outcome = await pollWork;
    assert.equal(outcome, 'stop');
    assert.equal(f.scene.view, 'setup');
    assert.equal(f.scene.tournament, null);
  } finally {
    global.setTimeout = origSetTimeout;
  }
  f.scene.onLeave();
});

test('short tap smart-casts merged, parameterized, zone, and revive skills; long press opens selectors; wiki notes stay Y14/Y16/Y17 only', async () => {
  const f = fixture();
  f.scene.catalog = [
    ...f.scene.catalog.map(c => ({ ...c, traits: [], basic: '基本攻击', passives: [], skills: [] })),
  ];
  const actions = [];
  f.scene.action = async act => { actions.push(act); };

  const room = savedRoom('m-merged');
  room.classic.started = true;
  room.snapshot.state = { phase: 'active', round: 1 };
  room.snapshot.units = [
    { uid: 'u1', serial: 'Y14', name: '余烬', team: 'Y', coord: 'B2', hp: 13, hp_max: 13, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [], controller: 'p', move_remaining: 7, actions: { 主动: 1, 附加: 3 } },
    { uid: 'u2', serial: 'Y1', name: '炎焱', team: 'X', coord: 'D2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u2', statuses: [], buffs: [], controller: 'ai', move_remaining: 7, actions: { 主动: 1, 附加: 3 } },
  ];
  room.snapshot.graveyard = [{ uid: 'u3', name: '倒下队友', revived: false }];
  room.snapshot.turn = {
    uid: 'u1', slot_uid: 'u1', controller: 'p', actions: { 主动: 1, 附加: 3 }, cake_options: [],
    skills: [
      { index: 0, name: '基本攻击', command: '.s0', timing: '2', mp_cost: 0, effects: [], available: true },
      { index: 1, name: '卡带切换', command: '.a s1', timing: '3', mp_cost: 2, effects: [], available: true, merged_targeted: false, merged_options: [{ index: 1, label: '切至 魂斗罗', command: '.a s1', available: true }, { index: 3, label: '切至 音速索尼克', command: '.a s3', available: true }] },
      { index: 5, name: 'S弹幕', command: '.s5', timing: '2', mp_cost: 4, effects: [], available: true, merged_targeted: true, merged_options: [{ index: 5, label: 'S弹幕·散射', command: '.s5', available: true }, { index: 6, label: 'S弹幕·集中', command: '.s6', available: true }] },
      { index: 11, name: '血月斩击', command: '.s11', timing: '2', mp_cost: 1, effects: [{ type: 1 }], inputs: { blood: [], moon: [] }, available: true },
      { index: 2, name: '治愈领域', command: '.s2', timing: '2', mp_cost: 4, effects: [{ type: 8 }], available: true },
    ],
  };
  f.scene.openRoom(room);
  f.scene.choicesRevision = room.revision;
  f.scene.choices = [
    { index: 1, name: '卡带切换', command: '.a s1', targets: [], recommended: '', recommended_command: '.a s3', merged_targeted: false, merged_options: [{ index: 3, label: '切至 音速索尼克', command: '.a s3', targets: [], recommended: '', available: true }, { index: 1, label: '切至 魂斗罗', command: '.a s1', targets: [], recommended: '', available: true }] },
    { index: 5, name: 'S弹幕', command: '.s5', targets: ['u2'], recommended: 'u2', recommended_command: '.s6', merged_targeted: true, merged_options: [{ index: 6, label: 'S弹幕·集中', command: '.s6', targets: ['u2'], recommended: 'u2', available: true }, { index: 5, label: 'S弹幕·散射', command: '.s5', targets: ['u2'], recommended: 'u2', available: true }] },
    { index: 11, name: '血月斩击', command: '.s11', targets: ['u2'], recommended: 'u2', recommended_command: '.s11', recommended_params: { blood: 500, moon: 5 } },
    { index: 2, name: '治愈领域', command: '.s2', targets: [], recommended: '', recommended_command: '.s2' },
  ];
  f.render();

  const spellOrbs = f.stage.hitRegions.filter(h => h.circle && h.circle.r === 31);
  assert.equal(spellOrbs.length, 4);

  // 1. Short tap on merged switch skill -> smart-casts top option without opening selector.
  spellOrbs[0].onTap(spellOrbs[0].circle.cx, spellOrbs[0].circle.cy);
  await settle();
  assert.equal(f.scene.overlay, '');
  assert.deepEqual(actions.pop(), { command: '.a s3', target: undefined });

  // 2. Short tap on merged targeted skill -> smart-casts top option at recommended target.
  spellOrbs[1].onTap(spellOrbs[1].circle.cx, spellOrbs[1].circle.cy);
  await settle();
  assert.equal(f.scene.overlay, '');
  assert.deepEqual(actions.pop(), { command: '.s6', target: 'u2' });

  // 3. Short tap on parameterized Y17 skill -> smart-casts with recommended_params & recommended target.
  spellOrbs[2].onTap(spellOrbs[2].circle.cx, spellOrbs[2].circle.cy);
  await settle();
  assert.equal(f.scene.overlay, '');
  assert.deepEqual(actions.pop(), { command: '.s11', target: 'u2', params: { blood: 500, moon: 5 } });

  // 4. Short tap on pure zone skill -> smart-casts immediately without opening confirmation dialog.
  spellOrbs[3].onTap(spellOrbs[3].circle.cx, spellOrbs[3].circle.cy);
  await settle();
  assert.equal(f.scene.overlay, '');
  assert.deepEqual(actions.pop(), { command: '.s2', target: undefined });

  // 5. Long press on parameterized skill -> opens parameter selector pre-filled with recommended_params.
  spellOrbs[2].onHold(spellOrbs[2].circle.cx, spellOrbs[2].circle.cy);
  assert.equal(f.scene.overlay, 'targets');
  assert.equal(f.scene.parameterSkill?.name, '血月斩击');
  assert.deepEqual(f.scene.parameters, { blood: 500, moon: 5 });

  // 6. Long press + in-place release on merged skill -> opens full targets option picker.
  f.scene.overlay = '';
  f.render();
  const orbs2 = f.stage.hitRegions.filter(h => h.circle && h.circle.r === 31);
  orbs2[1].onHold(orbs2[1].circle.cx, orbs2[1].circle.cy);
  assert.ok(f.scene.ring);
  assert.deepEqual(f.scene.ring.options.map(o => o.label), ['S弹幕·集中', 'S弹幕·散射']);
  orbs2[1].onDrop(orbs2[1].circle.cx, orbs2[1].circle.cy);
  assert.equal(f.scene.overlay, 'targets');
  assert.deepEqual(f.scene.optionActions.map(o => o.action), [{ command: '.s6', target: 'u2' }, { command: '.s5', target: 'u2' }]);

  // 7. Long press on pure zone skill (no targets for ring) -> opens zone confirmation modal.
  f.scene.overlay = '';
  f.render();
  const orbs3 = f.stage.hitRegions.filter(h => h.circle && h.circle.r === 31);
  orbs3[3].onHold(orbs3[3].circle.cx, orbs3[3].circle.cy);
  assert.equal(f.scene.overlay, 'targets');
  assert.equal(f.scene.optionActions[0].action.command, '.s2');

  // 8. Short tap on revive skill smart-casts on recommended dead ally; long press opens selector.
  f.scene.overlay = '';
  room.snapshot.turn.skills[4] = { index: 3, name: '返生之花', command: '.s3', timing: '2', mp_cost: 6, effects: [{ type: 19 }], revive_candidates: ['u3'], available: true };
  f.scene.choices[3] = { index: 3, name: '返生之花', command: '.s3', targets: ['u3'], recommended: 'u3', recommended_command: '.s3' };
  f.render();
  const orbs4 = f.stage.hitRegions.filter(h => h.circle && h.circle.r === 31);
  orbs4[3].onTap(orbs4[3].circle.cx, orbs4[3].circle.cy);
  await settle();
  assert.equal(f.scene.overlay, '');
  assert.deepEqual(actions.pop(), { command: '.s3', target: 'u3' });
  orbs4[3].onHold(orbs4[3].circle.cx, orbs4[3].circle.cy);
  orbs4[3].onDrop(orbs4[3].circle.cx, orbs4[3].circle.cy);
  assert.equal(f.scene.overlay, 'targets');
  assert.equal(f.scene.optionActions[0].action.target, 'u3');

  // 9. Long-pressing enemy token expands merged_options and carries smart params for parameterized skills.
  f.scene.overlay = '';
  f.render();
  const enemyPt = f.scene.boardPoints.get('u2');
  const enemyRegion = f.stage.hitRegions.find(h => !h.circle && h.onHold && enemyPt.x >= h.x && enemyPt.x <= h.x + h.w && enemyPt.y >= h.y && enemyPt.y <= h.y + h.h);
  assert.ok(enemyRegion);
  enemyRegion.onHold(enemyPt.x, enemyPt.y);
  assert.deepEqual(f.scene.ring.options.map(o => o.label), ['S弹幕·集中', 'S弹幕·散射', '血月斩击']);
  assert.deepEqual(f.scene.ring.options[2].value, { command: '.s11', target: 'u2', params: { blood: 500, moon: 5 } });

  // 10. Wiki shows classic manual streamlining notes for Y14/Y16/Y17, and NOT for Y8.
  for (const serial of ['Y14', 'Y16', 'Y17']) {
    f.scene.wiki = serial; f.scene.overlay = 'wiki'; f.render();
    assert.ok(f.drawn.some(t => t.includes('经典手动精简规则')), `${serial} wiki should show classic manual note`);
  }
  f.scene.wiki = 'Y8'; f.scene.overlay = 'wiki'; f.render();
  assert.ok(!f.drawn.some(t => t.includes('经典手动精简规则')), 'Y8 wiki should NOT show forced streamlining note');
  f.scene.onLeave();
});

test('fallen controlled unit opens smaller own-team switch modal in 2v2 (never 1v1, never opponent side) and top-right spectator button works', async () => {
  const f = fixture();
  const calls = [];
  f.scene.post = async (route, payload) => {
    calls.push({ route, payload });
    const next = structuredClone(f.scene.room);
    next.revision += 1;
    if (payload.op === 'pause') next.running = false;
    if (payload.op === 'play') next.running = true;
    if (payload.op === 'selection') {
      next.classic.side = payload.side;
      for (const u of next.snapshot.units) {
        u.controller = payload.side !== 'spectator' && (payload.units ?? []).includes(u.uid) ? next.me : 'ai';
      }
    }
    return next;
  };

  // 1) 2v2 match: u1 (human) & u2 (AI) on team Y vs u3 & u4 on team X.
  const room2v2 = savedRoom('m-2v2');
  room2v2.running = true;
  room2v2.classic = { id: 'm-2v2', started: true, side: 'Y', params: { team_a: ['Y1', 'Y2'], team_b: ['Y3', 'Y4'] } };
  room2v2.snapshot.state = { phase: 'active', round: 1 };
  room2v2.snapshot.units = [
    { uid: 'u1', serial: 'Y1', name: '炎焱', team: 'Y', coord: 'B2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [], controller: 'p', move_remaining: 4 },
    { uid: 'u2', serial: 'Y2', name: '达尼厄斯', team: 'Y', coord: 'B4', hp: 12, hp_max: 12, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u2', statuses: [], buffs: [], controller: 'ai', move_remaining: 4 },
    { uid: 'u3', serial: 'Y3', name: '灵牛', team: 'X', coord: 'I2', hp: 12, hp_max: 12, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u3', statuses: [], buffs: [], controller: 'ai', move_remaining: 4 },
    { uid: 'u4', serial: 'Y4', name: '星闪', team: 'X', coord: 'I4', hp: 12, hp_max: 12, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u4', statuses: [], buffs: [], controller: 'ai', move_remaining: 4 },
  ];
  f.scene.openRoom(room2v2);
  f.render();
  assert.equal(f.scene.overlay, '');
  assert.ok(f.drawn.includes('转为观战'), 'top-right HUD should draw 转为观战 button');

  // u1 dies and moves to graveyard -> triggers smaller fallen switch modal and pauses AI runner.
  const afterDeath = structuredClone(room2v2);
  afterDeath.revision = 2;
  afterDeath.snapshot.units = afterDeath.snapshot.units.filter(u => u.uid !== 'u1');
  afterDeath.snapshot.graveyard = [{ uid: 'u1', serial: 'Y1', name: '炎焱', team: 'Y', hp_max: 10, mp_max: 10, san: 60, revived: false, entry: { team: 'Y', serial: 'Y1', name: '炎焱', isSummon: false } }];
  afterDeath.latest_event = { id: 2, kind: 'ai', output: '炎焱阵亡', snapshot: afterDeath.snapshot };
  f.scene.roomState(afterDeath);
  f.scene.playback.reset(afterDeath, true);
  f.render();
  await settle();
  assert.equal(f.scene.overlay, 'fallen');
  assert.ok(calls.some(c => c.payload.op === 'pause'), 'opening fallen modal should pause running room');

  // Render fallen modal: shows own team (达尼厄斯, 炎焱), never opponent team (灵牛, 星闪) or VS inside modal.
  f.render();
  const modalIdx = f.drawn.lastIndexOf('角色阵亡 · 切换操控');
  assert.ok(modalIdx >= 0);
  const modalDrawn = f.drawn.slice(modalIdx);
  assert.ok(modalDrawn.includes('达尼厄斯'));
  assert.ok(modalDrawn.includes('炎焱'));
  assert.ok(!modalDrawn.includes('灵牛'));
  assert.ok(!modalDrawn.includes('星闪'));
  assert.ok(!modalDrawn.includes('VS'));
  assert.ok(!modalDrawn.includes('右队'));
  assert.ok(modalDrawn.includes('切换至观战'));
  assert.ok(modalDrawn.includes('确认切换角色'));

  // Tapping dead card does not select it; tapping living teammate selects it; confirm switches on side Y only.
  const cardHits = f.stage.hitRegions.filter(h => h.h > 200 && h.h < 270 && h.w >= 150 && h.w <= 190);
  assert.equal(cardHits.length, 2);
  // Second card is fallen 炎焱 from graveyard, first card is living 达尼厄斯.
  cardHits[1].onTap(cardHits[1].x + 20, cardHits[1].y + 20);
  assert.deepEqual(f.scene.selected, []);
  cardHits[0].onTap(cardHits[0].x + 20, cardHits[0].y + 20);
  assert.deepEqual(f.scene.selected, ['u2']);
  f.render();

  const confirmBtn = f.stage.hitRegions.find(h => h.w === 166 && h.h === 48);
  assert.ok(confirmBtn);
  calls.length = 0;
  confirmBtn.onTap(confirmBtn.x + 10, confirmBtn.y + 10);
  await settle();
  assert.equal(f.scene.overlay, '');
  assert.deepEqual(calls[0].payload, { op: 'selection', side: 'Y', units: ['u2'] });
  assert.equal(calls[1].payload.op, 'play');

  // Top-right 转为观战 button switches to spectator cleanly.
  f.render();
  const spectateTopBtn = f.stage.hitRegions.find(h => h.y === 11 && h.w === 90 && h.h === 36);
  assert.ok(spectateTopBtn);
  calls.length = 0;
  spectateTopBtn.onTap(spectateTopBtn.x + 10, spectateTopBtn.y + 10);
  await settle();
  assert.deepEqual(calls[0].payload, { op: 'selection', side: 'spectator', units: [] });
  assert.equal(f.scene.room.classic.side, 'spectator');

  // 2) 1v1 match: controlled unit death must NEVER open fallen switch modal.
  const room1v1 = savedRoom('m-1v1');
  room1v1.running = true;
  room1v1.classic = { id: 'm-1v1', started: true, side: 'Y', params: { team_a: ['Y1'], team_b: ['Y2'] } };
  room1v1.snapshot.state = { phase: 'active', round: 1 };
  room1v1.snapshot.units = [
    { uid: 'u1', serial: 'Y1', name: '炎焱', team: 'Y', coord: 'B2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [], controller: 'p', move_remaining: 4 },
    { uid: 'u2', serial: 'Y2', name: '达尼厄斯', team: 'X', coord: 'I2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u2', statuses: [], buffs: [], controller: 'ai', move_remaining: 4 },
  ];
  f.scene.openRoom(room1v1);
  const dead1v1 = structuredClone(room1v1);
  dead1v1.revision = 2;
  dead1v1.snapshot.units = dead1v1.snapshot.units.filter(u => u.uid !== 'u1');
  dead1v1.snapshot.graveyard = [{ uid: 'u1', serial: 'Y1', name: '炎焱', team: 'Y', revived: false, entry: { team: 'Y', isSummon: false } }];
  f.scene.roomState(dead1v1);
  f.render();
  assert.equal(f.scene.overlay, '');
  f.scene.onLeave();
});

test('tournament battle preparation offers 返回赛图 button that cancels prep without starting the match', async () => {
  const f = fixture();
  const t = { ...tour('tour-prep'), phase: 'playoffs', status: 'watching', current: { room: 'room', series: 'QF1' } };
  f.scene.tournaments = [t];
  f.scene.tournament = t;
  const room = savedRoom('m-prep');
  room.classic = { id: 'm-prep', tournament_id: t.id, started: false, side: 'Y' };
  room.snapshot.units = [
    { uid: 'u1', serial: 'Y1', name: '炎焱', team: 'Y', coord: 'B2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [], controller: 'p', move_remaining: 4 },
    { uid: 'u2', serial: 'Y2', name: '达尼厄斯', team: 'X', coord: 'I2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u2', statuses: [], buffs: [], controller: 'ai', move_remaining: 4 },
  ];
  f.scene.openRoom(room);
  f.render();
  assert.ok(f.drawn.includes('返回赛图'));
  assert.ok(f.drawn.includes('确认开战'));

  const backBracketBtn = f.stage.hitRegions.find(h => h.w === 144 && h.h === 54);
  assert.ok(backBracketBtn);
  backBracketBtn.onTap(backBracketBtn.x + 20, backBracketBtn.y + 20);
  await settle();

  const req = f.requests.shift();
  assert.equal(req.path, '/api/ui/classic/tournaments/tour-prep/cancel_prep');
  assert.equal(req.method, 'POST');
  assert.deepEqual(req.data, { room: 'room' });
  req.success({ statusCode: 200, data: { tournament: { ...t, status: 'paused', current: null, revision: 2 } } });
  await settle();

  assert.equal(f.scene.view, 'tournament');
  assert.equal(f.scene.tournamentTab, '赛图');
  assert.equal(f.scene.room, null);
  assert.equal(f.scene.tournament.status, 'paused');
  assert.equal(f.scene.tournament.current, null);
  assert.equal(f.storage.get(classicSaveKey('alice')).view, 'tournament');
  assert.equal(f.storage.get(classicSaveKey('alice')).roomCode, undefined);

  // Free match preparation does NOT draw 返回赛图.
  f.scene.tournament = null;
  const freeRoom = savedRoom('m-free-prep');
  freeRoom.classic = { id: 'm-free-prep', started: false, side: 'Y' };
  freeRoom.snapshot.units = room.snapshot.units;
  f.scene.openRoom(freeRoom);
  f.render();
  assert.ok(!f.drawn.includes('返回赛图'));
  f.scene.onLeave();
});

test('uses concrete team names instead of 左队/右队 everywhere and appends series big score in tournament results', () => {
  const f = fixture();
  const t = {
    ...tour('tour-score'),
    phase: 'playoffs',
    results: [
      { match: { a: 0, b: 1 }, result: { winner: 'Y' }, manual: false },
    ],
    series: [
      {
        id: 'QF1', stage: '八进四', a: 0, b: 1, team_a: 0, team_b: 1, best_of: 3, score: [2, 1],
        games: [
          { match: { a: 0, b: 1 }, result: { winner: 'Y' }, manual: true },
          { match: { a: 0, b: 1 }, result: { winner: 'X' }, manual: false },
          { match: { a: 0, b: 1 }, result: { winner: 'Y' }, manual: true },
        ],
      },
    ],
    current: { room: 'room', series: 'QF1' },
  };
  f.scene.tournament = t;
  f.scene.view = 'tournament';
  f.scene.tournamentTab = '赛果';
  f.render();
  assert.ok(!f.drawn.some(s => s.includes('左队') || s.includes('右队')), 'tournament results must not use 左队/右队');
  assert.ok(f.drawn.some(s => s.includes('角色1胜（大比分 2:1）')), 'latest playoff game should show cumulative big score 2:1');
  assert.ok(f.drawn.some(s => s.includes('角色2胜（大比分 1:1）')), 'second playoff game should show cumulative big score 1:1');
  assert.ok(f.drawn.some(s => s.includes('角色1胜（大比分 1:0）')), 'first playoff game should show cumulative big score 1:0');
  assert.ok(f.drawn.some(s => s.includes('角色1胜') && !s.includes('大比分')), 'regular season game should show concrete winner name without series score');

  // In-battle preparation & ended result dock in tournament mode.
  const room = savedRoom('m-score');
  room.classic = { id: 'm-score', tournament_id: t.id, started: false, side: 'Y', registered_side: 'Y', coins_earned: 50 };
  room.tournament = { id: t.id, series: 'QF1', score: [2, 1], best_of: 3, stage: '八进四' };
  room.snapshot.units = [
    { uid: 'u1', serial: 'Y1', name: '角色1', team: 'Y', coord: 'B2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [], controller: 'p', move_remaining: 4 },
    { uid: 'u2', serial: 'Y2', name: '角色2', team: 'X', coord: 'I2', hp: 0, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'defeated', summon: false, representative: 'u2', statuses: [], buffs: [], controller: 'ai', move_remaining: 4 },
  ];
  f.scene.openRoom(room);
  f.render();
  assert.ok(!f.drawn.some(s => s.includes('左队') || s.includes('右队')), 'preparation screen must not use 左队/右队');
  assert.ok(f.drawn.some(s => s.includes('角色1·报名')));
  assert.ok(f.drawn.includes('角色2'));

  // Ended battle dock in tournament mode shows winner team name + big score.
  room.classic.started = true;
  room.classic.result = { winner: 'Y' };
  room.classic.series_score = [2, 1];
  room.snapshot.state = { phase: 'ended', round: 3 };
  room.snapshot.result = { winner: 'Y' };
  f.scene.roomState(room, [], true);
  f.render();
  assert.ok(f.drawn.some(s => s.includes('角色1胜（大比分 2:1）')), 'tournament result dock should include big score after winner');
  assert.ok(!f.drawn.some(s => s.includes('左队') || s.includes('右队')), 'ended room must not use 左队/右队');

  // Free match ended dock shows concrete team name without big score.
  f.scene.tournament = null;
  const freeEnded = savedRoom('m-free-end');
  freeEnded.classic = { id: 'm-free-end', started: true, side: 'Y', params: { team_a: ['Y1', 'Y3'], team_b: ['Y2', 'Y4'] }, result: { winner: 'X' } };
  freeEnded.snapshot.state = { phase: 'ended', round: 2 };
  freeEnded.snapshot.result = { winner: 'X' };
  freeEnded.snapshot.units = room.snapshot.units;
  f.scene.openRoom(freeEnded);
  f.render();
  assert.ok(f.drawn.some(s => s.includes('角色2·角色4胜') && !s.includes('大比分')));
  f.scene.onLeave();
});

test('classic board collapses stacked summons into smaller badges with ×N counts and draws MP blue bars on icons', () => {
  const f = fixture();
  const fillColors = [];
  const rawCtx = f.stage.ctx;
  const origFill = rawCtx.fill;
  rawCtx.fill = function () {
    fillColors.push(String(rawCtx.fillStyle || ''));
    return origFill.apply(this, arguments);
  };

  const room = savedRoom('m-summon-mp');
  room.classic = { id: 'm-summon-mp', started: true, side: 'Y' };
  room.snapshot.state = { phase: 'active', round: 2 };
  room.snapshot.units = [
    { uid: 'u1', serial: 'Y1', name: '角色1', team: 'Y', coord: 'B2', hp: 18, hp_max: 20, mp: 7, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u1', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'p', actions: { 主动: 1, 附加: 1 }, move_remaining: 4 },
    { uid: 's1', serial: '', name: '角色1 的 蜂鸟', team: 'Y', coord: 'C3', hp: 8, hp_max: 8, mp: 0, mp_max: 0, san: 50, life_state: 'active', summon: true, representative: 's1', group_count: 4, statuses: [], buffs: [], inventory: [], controller: 'p', actions: { 主动: 1, 附加: 0 }, move_remaining: 5 },
    { uid: 's2', serial: '', name: '角色1 的 蜂鸟', team: 'Y', coord: 'C3', hp: 8, hp_max: 8, mp: 0, mp_max: 0, san: 50, life_state: 'active', summon: true, representative: 's1', group_count: 4, statuses: [], buffs: [], inventory: [], controller: 'p', actions: { 主动: 1, 附加: 0 }, move_remaining: 5 },
    { uid: 's3', serial: '', name: '角色1 的 蜂鸟', team: 'Y', coord: 'C3', hp: 8, hp_max: 8, mp: 0, mp_max: 0, san: 50, life_state: 'active', summon: true, representative: 's1', group_count: 4, statuses: [], buffs: [], inventory: [], controller: 'p', actions: { 主动: 1, 附加: 0 }, move_remaining: 5 },
    { uid: 's4', serial: '', name: '角色1 的 蜂鸟', team: 'Y', coord: 'C3', hp: 8, hp_max: 8, mp: 0, mp_max: 0, san: 50, life_state: 'active', summon: true, representative: 's1', group_count: 4, statuses: [], buffs: [], inventory: [], controller: 'p', actions: { 主动: 1, 附加: 0 }, move_remaining: 5 },
    { uid: 'u2', serial: 'Y2', name: '角色2', team: 'X', coord: 'H5', hp: 16, hp_max: 20, mp: 5, mp_max: 12, san: 55, life_state: 'active', summon: false, representative: 'u2', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: { 主动: 1, 附加: 1 }, move_remaining: 4 },
  ];
  room.snapshot.initiative = [
    { userId: 'u1', baseUserId: 'u1' },
    { userId: 's1', baseUserId: 's1' },
    { userId: 'u2', baseUserId: 'u2' },
  ];
  room.snapshot.turn = { uid: 'u1', controller: 'p', skills: [] };
  f.scene.openRoom(room);
  f.scene.inspected = 's1';
  f.render();

  // Board stack badge, initiative strip suffix, and inspector subtitle should all reflect ×4
  assert.ok(f.drawn.includes('×4'), 'board/inspector summon badge should show ×4');
  assert.ok(f.drawn.some(s => s.includes('蜂鸟') && s.includes('×4')), 'initiative strip should append ×4 to stacked summon');
  assert.ok(f.drawn.some(s => s.includes('召唤单位 ×4')), 'unit inspector should display 召唤单位 ×4');
  // Collapsed summon group still maps every member UID in boardPoints for VFX & targeting
  for (const sid of ['s1', 's2', 's3', 's4']) {
    assert.ok(f.scene.boardPoints.has(sid), `boardPoints should contain summon member ${sid}`);
  }
  assert.deepEqual(f.scene.boardPoints.get('s2'), f.scene.boardPoints.get('s1'));
  // MP blue bar fill (#6ca8ff) should be rendered for Classic board icons & initiative strip
  assert.ok(fillColors.includes('#6ca8ff'), 'Classic board unit icons should render MP blue bar (#6ca8ff)');
  f.scene.onLeave();
});
