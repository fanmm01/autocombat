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
const { ClassicPlayback, projectStep } = bundle('minigame/src/rendering/classicPlayback.ts');
const { CombatMotion, MotionQuality } = bundle('minigame/src/rendering/combatMotion.ts');
const { classicPoses } = bundle('minigame/src/rendering/classicVfx.ts');
function unit(uid = 'a', coord = 'A1') {
  return { uid, coord, name: uid, serial: 'Y1', team: uid === 'a' ? 'Y' : 'X', hp: 20, hp_max: 20, mp: 9, mp_max: 10, san: 5,
    life_state: 'active', summon: false, representative: uid, group_count: 1, statuses: [], buffs: [], inventory: [],
    controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge', 'counter'] };
}
function room(revision = 0) {
  return { code: 'classic-test', me: 'p', revision, running: true, speed: 1, controls: {}, classic: { started: true, side: 'Y' }, history: [],
    snapshot: { state: { phase: 'active', round: 1 }, map: { width: 10, height: 8, obstacles: {}, occupants: {} },
      units: [unit(), unit('b', 'E2')], initiative: [], turn: { uid: 'a', controller: 'ai', skills: [] }, effects: [], graveyard: [], reaction: null, result: null, revision } };
}
function event(id, snapshot, presentation) { return { id, snapshot, presentation, kind: 'ai', output: `event ${id}`, time: id }; }
const copy = value => structuredClone(value);

test('classic queues overlapping unordered windows once and preserves damage followed by healing', () => {
  let now = 0; const p = new ClassicPlayback(() => now), first = room(); p.reset(first);
  const hurt = copy(first.snapshot); hurt.units[0].hp = 3;
  const e1 = event(1, hurt, [{ kind: 'resource', uid: 'a', coord: 'A1', resource: 'hp', before: 20, after: 3 }]);
  const e2 = event(2, first.snapshot, [{ kind: 'resource', uid: 'a', coord: 'A1', resource: 'hp', before: 3, after: 20 }]);
  const latest = { ...first, revision: 2 };
  assert.equal(p.ingest(latest, [e2, e1, e1]), 'ok');
  assert.equal(p.update(now).length, 1); assert.equal(p.snapshot.units[0].hp, 3);
  p.ingest(latest, [e1, e2]);
  now = 120; assert.equal(p.update(now).length, 1); assert.equal(p.snapshot.units[0].hp, 20);
  now = 240; p.update(now); assert.equal(p.revision, 2); assert.equal(p.pending, 0);
  assert.equal(p.cues.length, 2);
  p.ingest({ ...first, revision: 1 }, [e1]); assert.equal(p.revision, 2); assert.equal(p.received, 2);
});

test('a newer HTTP response waits for missing poll history without inventing intermediate events', () => {
  const p = new ClassicPlayback(() => 0), first = room(); p.reset(first);
  const e1 = event(1, first.snapshot, []), e2 = event(2, first.snapshot, []), latest = { ...first, revision: 2 };
  assert.equal(p.ingest(latest, [e2]), 'gap'); assert.equal(p.received, 0); assert.equal(p.blocked, true);
  assert.equal(p.ingest(latest, [e1, e2]), 'ok'); p.update(0);
  assert.equal(p.revision, 2); assert.equal(p.blocked, false);
});

test('manual handoff and final settlement use hard wall-clock deadlines including hit stops', () => {
  for (const [phase, limit] of [['active', 800], ['ended', 1000]]) {
    let now = 0; const p = new ClassicPlayback(() => now), first = room(); p.reset(first);
    const latest = copy(first); latest.revision = 1; latest.snapshot.state.phase = phase; latest.snapshot.turn.controller = 'p';
    const steps = Array.from({ length: 8 }, () => ({ kind: 'revive', uid: 'a', coord: 'A1' }));
    p.ingest(latest, [event(1, latest.snapshot, steps)]); p.update(now);
    now = limit - 1; p.update(now); assert.equal(p.blocked, true);
    now = limit; p.update(now); assert.equal(p.blocked, false); assert.equal(p.snapshot, latest.snapshot);
    assert.equal(p.cues.length, 0);
  }
});

test('classic bounds both retained event count and estimated playback delay', () => {
  let now = 0; const p = new ClassicPlayback(() => now), first = room(); p.reset(first);
  assert.equal(p.ingest({ ...first, revision: 9 }, []), 'synced'); assert.equal(p.revision, 9);
  p.reset(first);
  const steps = Array.from({ length: 4 }, () => ({ kind: 'transform', uid: 'a', coord: 'A1' }));
  assert.equal(p.ingest({ ...first, revision: 2 }, [event(1, first.snapshot, steps), event(2, first.snapshot, steps)]), 'synced');
  assert.equal(p.pending, 0); assert.ok(p.caughtUpUntil > now);
});

test('classic speed changes preserve normalized progress; reset discards old cues and sequence', () => {
  let now = 0; const p = new ClassicPlayback(() => now), first = room(); p.reset(first);
  const latest = { ...first, revision: 1 };
  p.ingest(latest, [event(1, first.snapshot, [{ kind: 'action', uid: 'a', coord: 'A1', target_coord: 'E2', ranged: true }])]); p.update(now);
  now = 100; p.update(now); const before = (p.time - p.cues[0].start) / p.cues[0].duration;
  p.ingest({ ...latest, speed: 2 }, []);
  assert.equal((p.time - p.cues[0].start) / p.cues[0].duration, before);
  assert.equal(p.cues[0].duration, 170);
  p.reset({ ...first, code: 'other', revision: 12 }); assert.equal(p.received, 12); assert.equal(p.cues.length, 0);
});

test('shield projection replaces backend effect identities and affects only the actual target', () => {
  const first = room().snapshot;
  const shield = { type: 'shield', sourceUserId: 'a', targetUserId: 'b', spellIndex: 2, spellName: 'wall', value: 12 };
  const effect_id = ['shield', 'a', 'b', '2', 'wall', '', '', 0];
  const step = { kind: 'effect', uid: 'a', target: 'b', effect: shield, effect_id, change: 'apply' };
  const applied = projectStep(first, first, step);
  assert.equal(classicPoses(applied, [], 0, 'standard').find(p => p.unit.uid === 'a').shield, 0);
  assert.equal(classicPoses(applied, [], 0, 'standard').find(p => p.unit.uid === 'b').shield, 12);
  const updated = projectStep(applied, first, { ...step, effect: { ...shield, value: 7 }, change: 'update' });
  assert.equal(updated.effects.length, 1); assert.equal(updated.effects[0].value, 7);
  assert.equal(projectStep(updated, first, { ...step, change: 'remove' }).effects.length, 0);
  assert.equal(first.effects.length, 0);
  const duplicate = { ...first, effects: [shield, { ...shield, value: 4 }] };
  const removed = projectStep(duplicate, first, { ...step, change: 'remove' });
  const replaced = projectStep(removed, first, { ...step, effect_id: [...effect_id.slice(0, 7), 1], effect: { ...shield, value: 2 }, change: 'update' });
  assert.equal(replaced.effects.length, 1); assert.equal(replaced.effects[0].value, 2);
});

test('classic inherits form and critical results for multi-stage signature feedback', () => {
  const p = new ClassicPlayback(() => 0), first = room(); p.reset(first);
  p.ingest({ ...first, revision: 1 }, [event(1, first.snapshot, [
    { kind: 'action', uid: 'a', action_id: 'x', form: '2:brave', ranged: true },
    { kind: 'impact', uid: 'a', target: 'b', action_id: 'x', crit: true },
    { kind: 'resource', uid: 'b', resource: 'hp', action_id: 'x', before: 20, after: 10 },
  ])]);
  p.update(0); p.update(400); p.update(500);
  const damage = p.cues.find(c => c.step.kind === 'resource');
  assert.equal(damage.step.form, '2:brave'); assert.equal(damage.step.crit, true);
});

test('classic movement follows valid paths, blinks unknown paths, and revival cancels death fade', () => {
  const first = room().snapshot, final = copy(first); final.units[0].coord = 'C2';
  const cue = { id: 'm', step: { kind: 'move', uid: 'a', coord: 'C2', origin: 'A1', path: ['A1', 'A2', 'B2', 'C2'] }, before: first, start: 0, duration: 180, expires: 500 };
  const pose = classicPoses(final, [cue], 60, 'standard')[0]; assert.equal(pose.y > .9, true); assert.equal(pose.x < 2, true);
  const blink = classicPoses(final, [{ ...cue, step: { ...cue.step, path: ['A1', 'C2'] } }], 45, 'standard')[0];
  assert.equal(blink.x, 0); assert.equal(blink.alpha, .5);
  const dead = { ...cue, id: 'd', step: { kind: 'defeat', uid: 'a' } };
  final.units[0].life_state = 'defeated';
  assert.equal(classicPoses(final, [dead], 90, 'standard')[0].alpha, .5);
  final.units[0].life_state = 'active';
  const revive = { ...dead, id: 'r', start: 100, step: { kind: 'revive', uid: 'a' } };
  assert.ok(classicPoses(final, [dead, revive], 280, 'standard')[0].alpha > .99);
});

test('cinematic clock pauses at most 50ms, never freezes at 4x, and minimal immediately releases decoration', () => {
  for (const [quality, speed, expected] of [['standard', 1, 100], ['smooth', 1, 120], ['standard', 4, 120]]) {
    const m = new CombatMotion(); m.clear(100); m.tick(100, quality, speed);
    m.add({ id: 'hit', step: { kind: 'impact', crit: true }, start: 100, duration: 100, expires: 500 }, quality, speed);
    assert.equal(m.tick(120, quality, speed), expected);
    m.tick(200, quality, speed); assert.ok(m.time >= 150);
    m.prune(m.time, 'minimal'); assert.equal(m.cues.length, 0); assert.equal(m.particles, 0);
  }
});

test('quality sampling ignores idle 30fps menus and degrades sustained active low fps', () => {
  const q = new MotionQuality();
  for (let now = 0; now < 10000; now += 40) assert.equal(q.sample(now, false, 'standard'), 'standard');
  let quality;
  for (let now = 10000; now < 17000; now += 40) quality = q.sample(now, true, 'standard');
  assert.equal(quality, 'minimal'); q.reset(); assert.equal(q.sample(20000, true, 'standard'), 'standard');
});

function stageSetup(stored = '') {
  const handlers = {}, drawn = []; let depth = 0;
  const ctx = new Proxy({ save() { depth++; }, restore() { assert.ok(depth > 0); depth--; }, measureText: s => ({ width: String(s).length * 7 }),
    fillText: s => drawn.push(String(s)), createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) },
    { get: (target, key) => key in target ? target[key] : () => {}, set: (target, key, value) => (target[key] = value, true) });
  global.wx = { createCanvas: () => ({ width: 1280, height: 720, getContext: () => ctx }), createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }), getStorageSync: () => stored, setStorageSync() {},
    onTouchStart: fn => handlers.start = fn, onTouchMove: fn => handlers.move = fn, onTouchEnd: fn => handlers.end = fn, onTouchCancel() {}, showModal() {} };
  const { Stage } = bundle('minigame/src/rendering/ui.ts');
  const stage = new Stage(), played = []; stage.feedback.mixer.play = sound => played.push(sound);
  return { stage, handlers, drawn, played, depth: () => depth };
}

test('WeChat audio filters every combat action and preserves menu/start/result sounds and existing preferences', () => {
  const { stage, played } = stageSetup(); assert.equal(stage.feedback.settings.shake, true); assert.equal(stage.feedback.settings.flash, false);
  stage.feedback.play('purchase'); stage.feedback.setCombat(true);
  for (const sound of ['click', 'cast', 'hit', 'summon', 'purchase', 'drop']) stage.feedback.play(sound, true);
  stage.feedback.play('click', false, true); stage.feedback.play('augment', true); stage.feedback.play('win', true);
  stage.feedback.setCombat(false); stage.feedback.play('sell');
  assert.deepEqual(played, ['purchase', 'click', 'augment', 'win', 'sell']);
  assert.equal(stageSetup({ shake: false, flash: true, volume: .6 }).stage.feedback.settings.shake, false);
  assert.equal(stageSetup({ sound: false }).stage.feedback.settings.sound, false);
});

test('classic scene keeps controls available while handoff blocks stale actions and settles/sounds exactly once', async () => {
  const originalNow = Date.now; let now = 1000; Date.now = () => now;
  const { stage, played, drawn, depth } = stageSetup();
  const { ClassicScene } = bundle('minigame/src/scenes/ClassicScene.ts');
  const scene = new ClassicScene(stage, () => {}); scene.active = true; scene.view = 'room'; scene.loadChoices = async () => {};
  const render = () => { stage.beginFrame(); scene.render(); stage.endFrame(); assert.equal(depth(), 0); };
  try {
    const first = room(); first.classic.started = false; first.snapshot.state.phase = 'setup'; scene.roomState(first, [], true);
    const next = room(1); next.snapshot.turn.controller = 'p'; next.history = [event(1, next.snapshot, [{ kind: 'transform', uid: 'a', coord: 'A1' }])];
    scene.roomState(next); render(); assert.equal(scene.humanTurn, false); assert.ok(drawn.includes('暂停'));
    let posts = 0; scene.post = async () => { posts++; return next; };
    await scene.action({ command: '.s0' }); assert.equal(posts, 0);
    await scene.control('pause'); assert.equal(posts, 1);
    now += 800; render(); assert.equal(scene.humanTurn, true);
    const ended = copy(next); ended.revision = 2; ended.snapshot.state.phase = 'ended'; ended.snapshot.result = { winner: 'Y' };
    ended.history = [event(2, ended.snapshot, [{ kind: 'defeat', uid: 'b', coord: 'E2' }])];
    scene.roomState(ended); render(); now += 1000; render(); render();
    assert.deepEqual(played.filter(s => s === 'augment' || s === 'win' || s === 'lose'), ['augment', 'win']);
    scene.setForeground(false); assert.equal(scene.playback.cues.length, 0); assert.equal(scene.vfx.motion.cues.length, 0);
  } finally { scene.onLeave(); Date.now = originalNow; }
});

test('classic action responses from a previous foreground session cannot overwrite a resumed room', async () => {
  const { stage } = stageSetup(); const { ClassicScene } = bundle('minigame/src/scenes/ClassicScene.ts');
  const scene = new ClassicScene(stage, () => {}); scene.active = true; scene.view = 'room'; scene.loadChoices = async () => {};
  const first = room(); first.snapshot.turn.controller = 'p'; scene.roomState(first, [], true);
  let resolveAction; scene.post = async route => route.endsWith('/preview') ? {} : new Promise(resolve => { resolveAction = resolve; });
  const work = scene.action({ command: '.s0' }); await Promise.resolve(); await Promise.resolve();
  scene.setForeground(false); scene.foreground = true; scene.baselineNext = false;
  const fresh = room(10); scene.roomState(fresh, [], true); resolveAction(room(1)); await work;
  assert.equal(scene.room.revision, 10); assert.equal(scene.playback.revision, 10); scene.onLeave();
});

test('classic scene forwards every long-poll event, and repairs a missing HTTP predecessor from retained history', async () => {
  const { stage } = stageSetup(); const requests = [];
  wx.cloud = { init() {}, callContainer: options => requests.push(options) };
  const { ClassicScene } = bundle('minigame/src/scenes/ClassicScene.ts');
  const scene = new ClassicScene(stage, () => {}); scene.active = true; scene.view = 'room'; scene.loadChoices = async () => {};
  const first = room(); scene.roomState(first, [], true);
  const one = event(1, first.snapshot, []), two = event(2, first.snapshot, []);
  const pending = scene.poll();
  requests.shift().success({ statusCode: 200, data: { events: [one, two], reset: false, running: true, speed: 1, controls: {}, classic: first.classic } });
  await pending; assert.equal(scene.playback.received, 2); assert.equal(scene.playback.pending, 2);
  scene.playback.update(); assert.equal(scene.playback.revision, 2);
  const three = event(3, first.snapshot, []), four = event(4, first.snapshot, []);
  scene.roomState({ ...first, revision: 4, history: [], latest_event: four });
  assert.equal(requests.length, 1); assert.match(requests[0].path, /\/rooms\/classic-test$/);
  const repair = scene.recovery;
  requests.shift().success({ statusCode: 200, data: { ...first, revision: 4, history: [one, two, three, four] } });
  await repair; assert.equal(scene.playback.received, 4); assert.equal(scene.playback.pending, 2);
  assert.deepEqual(scene.logs, ['event 1', 'event 2', 'event 3', 'event 4']); scene.onLeave();
});

test('circular hit regions reject bounding-box corners and classic wheel layout defaults to dual_arc with persistence', () => {
  const store = new Map();
  const handlers = {};
  const ctx = new Proxy({ save() {}, restore() {}, measureText: s => ({ width: String(s).length * 7 }),
    fillText() {}, strokeText() {}, createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) },
    { get: (t, k) => k in t ? t[k] : () => {}, set: (t, k, v) => (t[k] = v, true) });
  global.wx = { createCanvas: () => ({ width: 1280, height: 720, getContext: () => ctx }), createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
    getStorageSync: k => store.get(k) ?? '', setStorageSync: (k, v) => store.set(k, v),
    onTouchStart: fn => handlers.start = fn, onTouchMove: fn => handlers.move = fn, onTouchEnd: fn => handlers.end = fn, onTouchCancel() {}, showModal() {} };
  const { Stage, pointInHitRegion } = bundle('minigame/src/rendering/ui.ts');
  const stage = new Stage();
  assert.equal(stage.classicWheelLayout, 'dual_arc');
  stage.cycleClassicWheelLayout(); assert.equal(stage.classicWheelLayout, 'arc4');
  stage.cycleClassicWheelLayout(); assert.equal(stage.classicWheelLayout, 'arc5');
  const restored = new Stage();
  assert.equal(restored.classicWheelLayout, 'arc5');
  restored.cycleClassicWheelLayout(); assert.equal(restored.classicWheelLayout, 'dual_arc');

  const circleRegion = { x: 100, y: 100, w: 80, h: 80, circle: { cx: 140, cy: 140, r: 40 }, onTap() {} };
  assert.equal(pointInHitRegion(140, 140, circleRegion), true);
  assert.equal(pointInHitRegion(102, 102, circleRegion), false);

  let tapped = 0;
  restored.beginFrame();
  restored.addHitRegion({ ...circleRegion, onTap: () => tapped++ });
  const touch = (id, x, y) => ({ changedTouches: [{ identifier: id, clientX: x, clientY: y }], touches: [{ identifier: id, clientX: x, clientY: y }] });
  handlers.start(touch(1, 102, 102)); handlers.end(touch(1, 102, 102));
  assert.equal(tapped, 0);
  handlers.start(touch(2, 140, 140)); handlers.end(touch(2, 140, 140));
  assert.equal(tapped, 1);
  restored.endFrame();
});

test('classic circular skill wheel renders all 10 skills without paging in dual_arc and pages cleanly in arc4/arc5', () => {
  const { stage, drawn, depth } = stageSetup();
  const { ClassicScene } = bundle('minigame/src/scenes/ClassicScene.ts');
  const scene = new ClassicScene(stage, () => {}); scene.active = true; scene.view = 'room'; scene.loadChoices = async () => {};
  const r = room(1);
  r.snapshot.turn.controller = 'p';
  r.snapshot.units[0].controller = 'p';
  r.snapshot.turn.skills = [
    { index: 0, name: '基本攻击', command: '.s0', timing: '2', mp_cost: 0, effects: [], available: true, cooldown: 0, once: false },
    ...Array.from({ length: 10 }, (_, i) => ({
      index: i + 1, name: `技${i + 1}`, command: `.s${i + 1}`, timing: i < 5 ? '2' : '3', mp_cost: 2,
      effects: [], available: true, cooldown: 0, once: false,
    })),
  ];
  scene.roomState(r, [], true);

  for (const [mode, expectPaging] of [['dual_arc', false], ['arc4', true], ['arc5', true]]) {
    drawn.length = 0;
    stage.setClassicWheelLayout(mode);
    stage.beginFrame(); scene.render(); stage.endFrame();
    assert.equal(depth(), 0);
    assert.ok(drawn.includes('普攻'));
    assert.ok(drawn.includes('移动'));
    assert.ok(drawn.includes('结束'));
    assert.equal(drawn.includes('换页'), expectPaging);
    if (mode === 'dual_arc') {
      assert.ok(drawn.includes('技1'));
      assert.ok(drawn.includes('技10'));
    }
  }
  scene.onLeave();
});

test('melee room with classic=null and classic_melee.started ingests without throwing and honors manual deadline', () => {
  let now = 0;
  const p = new ClassicPlayback(() => now);
  const base = room(0);
  const melee = { ...base, classic: null, classic_melee: { started: true } };
  p.reset(melee);
  const next = copy(melee);
  next.revision = 1;
  next.snapshot.turn.controller = 'p';
  const steps = Array.from({ length: 8 }, () => ({ kind: 'revive', uid: 'a', coord: 'A1' }));
  assert.equal(p.ingest(next, [event(1, next.snapshot, steps)]), 'ok');
  p.update(now);
  now = 799; p.update(now); assert.equal(p.blocked, true);
  now = 800; p.update(now); assert.equal(p.blocked, false);
  assert.equal(p.snapshot, next.snapshot);
});
