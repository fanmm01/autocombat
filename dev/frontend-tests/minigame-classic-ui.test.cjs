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
  for (const hit of f.stage.hitRegions.filter(h => h.h === 201)) assert.ok(hit.x >= 40 && hit.x + hit.w <= 1240);
  f.handlers.start(touch(100, 350)); f.handlers.end(touch(100, 350)); assert.deepEqual(f.scene.teams.Y, ['Y4']);
  const offset = f.scene.rosterOffset;
  f.handlers.start(touch(400, 350)); f.handlers.move(touch(400, 250)); f.handlers.end(touch(400, 250));
  assert.equal(f.scene.rosterOffset, offset); f.scene.onLeave();
});

test('standings drag accumulates on the same captured gesture, reaches the final team, and clamps at both ends', () => {
  const f = fixture(); f.scene.tournament = tour(); f.scene.view = 'tournament'; f.render();
  f.handlers.start(touch(600, 550));
  f.handlers.move(touch(600, 450)); f.render(); assert.equal(f.scene.scroll, 100);
  f.handlers.move(touch(600, 350)); f.render(); assert.equal(f.scene.scroll, 200);
  f.handlers.move(touch(600, -500)); f.render(); assert.equal(f.scene.scroll, 471); assert.ok(f.drawn.includes('角色18'));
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
      assert.ok(toasts.some(m => m.includes('战斗房间已失效')));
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

test('merged skills open option picker on tap, expand on enemy hold, and show classic wiki notes for Y14/Y16/Y17 only', async () => {
  const f = fixture();
  f.scene.catalog = [
    ...f.scene.catalog.map(c => ({ ...c, traits: [], basic: '基本攻击', passives: [], skills: [] })),
  ];
  const room = savedRoom('m-merged');
  room.classic.started = true;
  room.snapshot.state = { phase: 'active', round: 1 };
  room.snapshot.units = [
    { uid: 'u1', serial: 'Y14', name: '余烬', team: 'Y', coord: 'B2', hp: 13, hp_max: 13, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [], controller: 'p', move_remaining: 7, actions: { 主动: 1, 附加: 3 } },
    { uid: 'u2', serial: 'Y1', name: '炎焱', team: 'X', coord: 'D2', hp: 10, hp_max: 10, mp: 10, mp_max: 10, san: 60, life_state: 'active', summon: false, representative: 'u2', statuses: [], buffs: [], controller: 'ai', move_remaining: 7, actions: { 主动: 1, 附加: 3 } },
  ];
  room.snapshot.turn = {
    uid: 'u1', slot_uid: 'u1', controller: 'p', actions: { 主动: 1, 附加: 3 }, cake_options: [],
    skills: [
      { index: 0, name: '基本攻击', command: '.s0', timing: '2', mp_cost: 0, effects: [], available: true },
      { index: 1, name: '卡带切换', command: '.a s1', timing: '3', mp_cost: 2, effects: [], available: true, merged_targeted: false, merged_options: [{ index: 1, label: '切至 魂斗罗', command: '.a s1', available: true }, { index: 3, label: '切至 音速索尼克', command: '.a s3', available: true }] },
      { index: 5, name: 'S弹幕', command: '.s5', timing: '2', mp_cost: 4, effects: [], available: true, merged_targeted: true, merged_options: [{ index: 5, label: 'S弹幕·散射', command: '.s5', available: true }, { index: 6, label: 'S弹幕·集中', command: '.s6', available: true }] },
    ],
  };
  f.scene.openRoom(room);
  f.scene.choicesRevision = room.revision;
  f.scene.choices = [
    { index: 1, name: '卡带切换', command: '.a s1', targets: [], recommended: '', merged_targeted: false, merged_options: [{ index: 1, label: '切至 魂斗罗', command: '.a s1', targets: [], recommended: '', available: true }, { index: 3, label: '切至 音速索尼克', command: '.a s3', targets: [], recommended: '', available: true }] },
    { index: 5, name: 'S弹幕', command: '.s5', targets: ['u2'], recommended: 'u2', merged_targeted: true, merged_options: [{ index: 5, label: 'S弹幕·散射', command: '.s5', targets: ['u2'], recommended: 'u2', available: true }, { index: 6, label: 'S弹幕·集中', command: '.s6', targets: ['u2'], recommended: 'u2', available: true }] },
  ];
  f.render();

  // Tap merged switch skill -> opens targets overlay with the 2 switch options.
  const spellOrbs = f.stage.hitRegions.filter(h => h.circle && h.circle.r === 31);
  assert.equal(spellOrbs.length, 2);
  spellOrbs[0].onTap(spellOrbs[0].circle.cx, spellOrbs[0].circle.cy);
  assert.equal(f.scene.overlay, 'targets');
  assert.deepEqual(f.scene.optionActions.map(o => o.label), ['切至 魂斗罗', '切至 音速索尼克']);

  // Tap merged targeted skill -> lists both sub-skills targeting u2.
  f.scene.overlay = '';
  f.render();
  const spellRegions = f.stage.hitRegions.filter(h => h.circle && h.circle.r === 31);
  assert.equal(spellRegions.length, 2);
  spellRegions[1].onTap(spellRegions[1].circle.cx, spellRegions[1].circle.cy);
  assert.equal(f.scene.overlay, 'targets');
  assert.deepEqual(f.scene.optionActions.map(o => o.action), [{ command: '.s5', target: 'u2' }, { command: '.s6', target: 'u2' }]);

  // Long-pressing enemy token expands merged_options into S弹幕·散射 and S弹幕·集中.
  f.scene.overlay = '';
  f.render();
  const enemyPt = f.scene.boardPoints.get('u2');
  const enemyRegion = f.stage.hitRegions.find(h => !h.circle && h.onHold && enemyPt.x >= h.x && enemyPt.x <= h.x + h.w && enemyPt.y >= h.y && enemyPt.y <= h.y + h.h);
  assert.ok(enemyRegion);
  enemyRegion.onHold(enemyPt.x, enemyPt.y);
  assert.deepEqual(f.scene.ring.options.map(o => o.label), ['S弹幕·散射', 'S弹幕·集中']);

  // Wiki shows classic manual streamlining notes for Y14/Y16/Y17, and NOT for Y8.
  for (const serial of ['Y14', 'Y16', 'Y17']) {
    f.scene.wiki = serial; f.scene.overlay = 'wiki'; f.render();
    assert.ok(f.drawn.some(t => t.includes('经典手动精简规则')), `${serial} wiki should show classic manual note`);
  }
  f.scene.wiki = 'Y8'; f.scene.overlay = 'wiki'; f.render();
  assert.ok(!f.drawn.some(t => t.includes('经典手动精简规则')), 'Y8 wiki should NOT show forced streamlining note');
  f.scene.onLeave();
});
