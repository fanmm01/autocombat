const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {createRequire} = require('node:module');
const {loadTs} = require('./load-ts.cjs');
const root = path.resolve(__dirname, '../../frontend/src/classic');
const {eventSteps, applyStep, stepDuration} = loadTs(path.join(root, 'playback.ts'));
const {signatureFor, signatures} = loadTs(path.join(root, 'skillVfx.ts'));
const frontendRequire = createRequire(path.resolve(root, '../../package.json'));
const {createElement} = frontendRequire('react');
const {renderToStaticMarkup} = frontendRequire('react-dom/server');
const {ClassicVfxLayer} = loadTs(path.join(root, 'ClassicVfxLayer.tsx'));

test('ordered damage then healing survives a zero net HP change', () => {
  const start = {units: [{uid:'a', hp:10, hp_max:10, coord:'D4'}], state:{round:1}};
  const steps = [
    {kind:'resource', uid:'a', resource:'hp', before:10, after:3},
    {kind:'resource', uid:'a', resource:'hp', before:3, after:10},
  ];
  const event = {snapshot:start, presentation:steps};
  assert.deepEqual(eventSteps(start, event), steps);
  const injured = applyStep(start, event.snapshot, steps[0]);
  assert.equal(injured.units[0].hp, 3);
  assert.equal(start.units[0].hp, 10);
  assert.deepEqual(applyStep(injured, event.snapshot, steps[1]), start);
  assert.deepEqual(eventSteps(start, {snapshot:start, presentation:[]}), []);
});

test('old snapshots infer resource changes but do not fabricate a die roll or reaction', () => {
  const first = {units:[{uid:'b', coord:'B1', hp:12, mp:3, san:6, hp_max:12}], state:{round:1}};
  const last = {units:[{...first.units[0], coord:'D4', hp:9}], state:{round:1}};
  assert.deepEqual(eventSteps(first, {snapshot:last}).map(step => step.kind), ['move', 'resource']);
});

test('round and hit timing reduce at higher speed', () => {
  assert.equal(stepDuration({kind:'action', ranged:true}, 1, false), 320);
  assert.equal(stepDuration({kind:'roll', hit:2}, 4, false), 50);
  assert.equal(stepDuration({kind:'sunset', change:'burst'}, 1, false), 800);
  assert.ok(stepDuration({kind:'sunset', change:'burst'}, 1, true) <= 100);
});

test('all signature keys are present and state-specific skills select only their intended form', () => {
  assert.equal(Object.keys(signatures).length, 38);
  assert.ok(signatureFor('Y14-S005', '1:swift'));
  assert.ok(signatureFor('Y14-S014', '2:swift'));
  assert.ok(signatureFor('Y14-S015', '2:brave'));
  assert.ok(signatureFor('Y14-S018', '3:swift'));
  assert.equal(signatureFor('Y14-S014', '2:brave'), undefined);
  assert.ok(signatureFor('Y19-S004'));
});

test('each of the 38 signatures renders its own vector treatment and keeps readable text in reduced motion', () => {
  const forms = {'Y14-S005':'1:swift', 'Y14-S014':'2:swift', 'Y14-S015':'2:brave', 'Y14-S018':'3:swift'};
  const patterns = new Set();
  const snapshot = {map:{width:10, height:10}, state:{phase:'active', round:1}, units:[]};
  for (const skill of Object.keys(signatures)) {
    const cues = [{id:'1:1', duration:300, step:{kind:'action', skill_id:skill, form:forms[skill],
      coord:'A9', target_coord:'B3', label:skill, ranged:true}}];
    const render = reduced => renderToStaticMarkup(createElement('svg', {},
      createElement(ClassicVfxLayer, {snapshot, cues, reduced, cell:60, pad:34})));
    const normal = render(false), simplified = render(true);
    assert.ok(normal.includes(`data-skill="${skill}"`));
    assert.match(normal, /class="classic-vfx-orbit"/);
    patterns.add(normal.match(/--vfx-color:[^"]+/)[0] +
      normal.match(/<path d="[^"]+" class="classic-vfx-glyph"/)[0] +
      normal.match(/<path class="classic-vfx-orbit" d="[^"]+"/)[0]);
    assert.match(simplified, /class="classic-vfx-text"/);
    assert.doesNotMatch(simplified, /animateMotion|classic-vfx-orbit/);
  }
  assert.equal(patterns.size, 38);
});
