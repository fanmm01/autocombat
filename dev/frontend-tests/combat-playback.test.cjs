const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./load-ts.cjs');
const shared = name => loadTs(path.join(__dirname, '../../frontend/src/autochess/playback', name + '.ts'));
const { CombatPlayback, IMPACT } = shared('CombatPlayback');
const { unitPoses, ParticlePool } = shared('visuals');
const { FeedbackMixer, motionSettings } = shared('feedback');
const { DragGesture } = shared('gesture');
const unit = (hp = 100, coord = 'A1') => ({ uid: 'u', name: '测试', serial: 'Y1', team: 'Y', coord, hp, max_hp: 100, mp: 0, shield: 0, flying: false, dying: false, is_summon: false, coord_history: [] });
const snapshot = (hp = 100, coord = 'A1') => ({ round: 1, width: 10, height: 7, terrain: {}, deploy_cols: { Y: [0, 1] }, overtime_start_round: 15, units: [unit(hp, coord)] });
const frame = (seq, hp = 100, coord = 'A1', events = []) => ({ seq, round: 1, actor_uid: 'u', actor_name: '测试', team: 'Y', cmd: '', reason: '', lines: [], snapshot: snapshot(hp, coord), vfx_events: events });

test('out-of-order overlapping windows enqueue each sequence once at every speed', () => {
  for (const speed of [1, 2, 4]) {
    let now = 0; const p = new CombatPlayback(() => now);
    p.reset('a', snapshot(), 39); p.setSpeed(speed);
    assert.equal(p.enqueue([frame(42), frame(40), frame(41), frame(41)], snapshot()), true);
    p.enqueue([frame(41), frame(42), frame(43)], snapshot());
    const played = [];
    for (let i = 0; i < 5; i++) { played.push(...p.update(now).map(f => f.seq)); now += 520 / speed; }
    assert.deepEqual(played, [40, 41, 42, 43]); assert.equal(p.playedSeq, 43);
    assert.equal(p.pending, 0);
  }
});
test('speed changes preserve normalized progress and have exact 1/2/4 slot lengths', () => {
  let now = 0; const p = new CombatPlayback(() => now);
  p.reset('a', snapshot(), 0); p.enqueue([frame(1)], snapshot()); p.update();
  now = 130; p.update(); assert.equal(p.progress, 0.25);
  p.setSpeed(4); assert.equal(p.slotMs, 130); assert.equal(p.progress, 0.25);
  now += 98; p.update(); assert.equal(p.playedSeq, 1);
});
test('gaps, missing legacy sequences, room backlog, and bounded overflow snap without inventing events', () => {
  const p = new CombatPlayback(() => 0); p.reset('a', snapshot(), 40);
  p.enqueue([frame(43)], snapshot(12)); assert.equal(p.snapshot.units[0].hp, 12); assert.equal(p.catchups, 1); assert.equal(p.pending, 0);
  p.enqueue([{ ...frame(44), seq: undefined }], snapshot(11)); assert.equal(p.snapshot.units[0].hp, 11);
  p.reset('b', snapshot(), 0); p.enqueue([frame(1), frame(2)], snapshot(10), true); assert.equal(p.pending, 0);
  assert.equal(p.snapshot.units[0].hp, 10);
  p.reset('c', snapshot(), 0); p.enqueue(Array.from({ length: 13 }, (_, i) => frame(i + 1)), snapshot(9));
  assert.equal(p.pending, 0); assert.equal(p.receivedSeq, 13);
});
test('settlement drains for at most one second and reset clears old view history', () => {
  let now = 0; const p = new CombatPlayback(() => now); p.reset('a', snapshot(), 0);
  p.enqueue([frame(1, 80), frame(2, 50), frame(3, 0)], snapshot(0)); p.update(); p.finish();
  assert.equal(p.settling, true); now = 1001; assert.deepEqual(p.update(), []);
  assert.equal(p.pending, 0); assert.equal(p.snapshot.units[0].hp, 0); assert.equal(p.playedSeq, 3);
  p.reset('b', snapshot(77), 100); p.enqueue([frame(99)], snapshot()); assert.equal(p.snapshot.units[0].hp, 77);
  now += 801; p.update(); assert.equal(p.stalled, true); p.dispose(); assert.equal(p.snapshot, null);
});
test('path interpolation follows waypoints and synchronizes health, shield and lag at impact', () => {
  const before = snapshot(), f = frame(1, 20, 'B2', [{ type: 'move', uid: 'u', path: ['A1', 'A2', 'B2'] }]);
  f.snapshot.units[0].shield = 30;
  const moving = unitPoses(before, f, before, 0.04)[0];
  assert.equal(moving.x, 0); assert.ok(moving.y > 0 && moving.y < 1);
  assert.equal(moving.hp, 100); assert.equal(moving.shield, 0);
  const hit = unitPoses(before, f, before, IMPACT)[0];
  assert.equal(hit.hp, 20); assert.equal(hit.shield, 30); assert.equal(hit.lagHp, 100);
  assert.equal(unitPoses(before, f, before, 1)[0].lagHp, 20);
  const minimal = unitPoses(before, f, before, 0, true)[0]; assert.equal(minimal.hp, 20); assert.equal(minimal.x, 1);
});
test('untrusted long paths blink rather than draw through walls; death fades and revival cancels it', () => {
  const before = snapshot(), f = frame(1, 0, 'D1');
  const pose = unitPoses(before, f, before, 0.08)[0]; assert.equal(pose.x, 0); assert.ok(pose.alpha < 1);
  assert.equal(unitPoses(before, f, before, 1)[0].alpha, 0);
  assert.equal(unitPoses(snapshot(0), frame(2, 50), snapshot(0), 1)[0].alpha, 1);
});
test('fixed particle storage drops excess decoration and adapts quality without retaining particles', () => {
  const p = new ParticlePool(() => 0.5); p.burst(0, 0, 'gold', 1000); assert.equal(p.active, 160);
  p.limit = 64; p.update(10); assert.equal(p.active, 64); p.limit = 0; p.update(1); assert.equal(p.active, 0);
  p.limit = 160; p.burst(0, 0, 'gold'); p.update(1000); assert.equal(p.active, 0); assert.equal(p.slots.length, 160);
});
test('captured drag ignores other fingers, uses a strict 10px screen threshold, and cancels cleanly', () => {
  const g = new DragGesture(); assert.equal(g.start(1, 0, 0, 'unit'), true);
  assert.equal(g.start(2, 50, 50, 'other'), false); assert.equal(g.move(2, 100, 100), false);
  g.move(1, 10, 0); assert.equal(g.phase, 'pressed'); g.move(1, 10.1, 0); assert.equal(g.phase, 'dragging');
  assert.equal(g.end(2), null); assert.deepEqual(g.end(1), { source: 'unit', dragged: true });
  g.start(1, 0, 0, 'unit'); g.cancel(); assert.equal(g.phase, 'idle'); assert.equal(g.source, null);
});
test('feedback honors unlock/mute/readiness, limits voices, prioritizes high moments and throttles haptics', () => {
  let now = 0, ready = true; const played = [], stopped = [], shakes = [];
  const p = new FeedbackMixer(motionSettings(null), { ready: () => ready, play: s => played.push(s), stop: s => stopped.push(s), vibrate: () => shakes.push(now), dispose: () => {} }, () => now);
  p.play('merge', true); assert.equal(played.length, 0); p.unlocked = true;
  p.play('click'); p.play('click'); assert.deepEqual(played, ['click']);
  p.play('cast'); p.play('hit'); p.play('drop'); assert.equal(p.voices, 4);
  p.play('merge', true); assert.equal(p.voices, 4); assert.deepEqual(stopped, ['click']);
  p.play('win', true); assert.equal(shakes.length, 1);
  now = 801; p.play('win', true); assert.equal(shakes.length, 2);
  p.settings.sound = false; p.play('sell'); assert.equal(played.includes('sell'), false);
  p.settings.sound = true; ready = false; p.play('sell'); ready = true; assert.equal(played.includes('sell'), false);
  p.setForeground(false); assert.equal(p.voices, 0); now = 2000; p.play('lose', true); assert.equal(shakes.length, 2);
  assert.equal(motionSettings({ volume: NaN }).volume, 0.35);
});
