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
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
}

const {
  ImpactDirector,
  ballisticPopupOffset,
  classifyDamageTier,
} = bundle('minigame/src/rendering/impactDirector.ts');
const { CombatMotion } = bundle('minigame/src/rendering/combatMotion.ts');

test('classifyDamageTier distinguishes light, heavy (>=25% HP), crit, and ko', () => {
  assert.equal(classifyDamageTier(false, 8, 100, false), 'light');
  assert.equal(classifyDamageTier(false, 25, 100, false), 'heavy');
  assert.equal(classifyDamageTier(true, 10, 100, false), 'crit');
  assert.equal(classifyDamageTier(false, 10, 100, true), 'ko');
  assert.equal(classifyDamageTier(true, 30, 100, true), 'ko');
});

test('ImpactDirector produces bounded 2D camera impulse + zoom-punch and two-phase hit-stop micro-jitter', () => {
  const dir = new ImpactDirector();
  const settings = { quality: 'standard', sound: true, volume: 0.5, vibration: true, shake: true, flash: false };

  dir.triggerHit('u1', 1, 0, 'crit', 1000, 'standard', 1);

  // Camera kicks along hit vector with midpoint micro zoom-punch and honors user shakeScale
  const cam = dir.sampleCamera(1035, settings, 'standard');
  assert.ok(Math.abs(cam.x) > 1.5, `Expected noticeable X camera kick, got ${cam.x}`);
  assert.ok(Math.abs(cam.x) <= 10.5 && Math.abs(cam.y) <= 8);
  assert.ok(cam.scale > 1.005 && cam.scale <= 1.026, `Expected midpoint micro zoom-punch, got ${cam.scale}`);

  const camSoft = dir.sampleCamera(1035, { ...settings, shakeScale: 0.6 }, 'standard');
  const camStrong = dir.sampleCamera(1035, { ...settings, shakeScale: 1.5 }, 'standard');
  assert.ok(Math.abs(camSoft.x) < Math.abs(cam.x) && Math.abs(cam.x) < Math.abs(camStrong.x));
  assert.ok(camSoft.scale < cam.scale && cam.scale < camStrong.scale);

  // Disabled shake or minimal quality immediately zeroes camera transform
  assert.deepEqual(dir.sampleCamera(1035, { ...settings, shake: false }, 'standard'), { x: 0, y: 0, scale: 1 });
  assert.deepEqual(dir.sampleCamera(1035, settings, 'minimal'), { x: 0, y: 0, scale: 1 });

  // Phase A (hit-stop micro-jitter window: 0..56ms): peak flash + HP bar shake
  const phaseA = dir.sampleUnit('u1', 1020, 'standard');
  assert.ok(phaseA.flashAlpha > 0.7, `Expected bright hit-stop flash, got ${phaseA.flashAlpha}`);
  assert.equal(phaseA.hpBarFlash, 1);

  // Phase B (post holdMs knockback): noticeable positive X knockback along attack vector
  const phaseB = dir.sampleUnit('u1', 1105, 'standard');
  assert.ok(phaseB.dx > 6, `Expected strong directional knockback, got ${phaseB.dx}`);

  // Ballistic popup scales up on crits & combos and collapses in minimal
  const pLight = ballisticPopupOffset(1, 0, 0.2, 'light', 0, false);
  const pCritCombo = ballisticPopupOffset(1, 0, 0.2, 'crit', 3, false);
  assert.ok(pCritCombo.scale > pLight.scale);
  assert.ok(Math.abs(pCritCombo.ox) > Math.abs(pLight.ox));
  assert.deepEqual(ballisticPopupOffset(1, 0, 0.2, 'crit', 3, true), { ox: 0, oy: 0, scale: 1, tilt: 0 });

  // Minimal prune releases all active graphics and states
  dir.prune(1040, 'minimal');
  assert.equal(dir.hasActive, false);
});

test('CombatMotion exposes classic hit flash, HP bar shock, block arc, and 2D shake', () => {
  const m = new CombatMotion();
  const settings = { quality: 'standard', sound: true, volume: 0.5, vibration: true, shake: true, flash: false };
  m.clear(1000);
  m.add({
    id: 'c1',
    step: { kind: 'impact', uid: 'a', target: 'b', coord: 'B3', target_coord: 'E3', crit: true },
    start: 1000,
    duration: 180,
    expires: 1500,
  }, 'standard', 1);
  const def = m.deformation('b', 1025, 'standard');
  assert.ok(def.flashAlpha > 0.7);
  assert.equal(def.hpBarFlash, 1);
  const cam = m.shake2d(1035, settings, 'standard');
  assert.ok(Math.abs(cam.x) > 1.5 && cam.scale > 1.004);

  m.add({
    id: 'c2',
    step: { kind: 'reaction', uid: 'b', coord: 'E3', target_coord: 'B3', choice: 'block', outcome: '成功' },
    start: 1100,
    duration: 180,
    expires: 1500,
  }, 'standard', 1);
  const blockDef = m.deformation('b', 1140, 'standard');
  assert.ok(blockDef.blockArc && blockDef.blockArc.alpha > 0.5);

  m.prune(1150, 'minimal');
  assert.equal(m.cues.length, 0);
  assert.equal(m.particles, 0);
  assert.equal(m.deformation('b', 1150, 'minimal').flashAlpha, 0);
});

test('WxFeedback drives tiered haptics with priority preemption, throttled combat SFX, and BGM ducking', () => {
  const originalNow = Date.now;
  let now = 5000;
  Date.now = () => now;
  const vibrations = [];
  const played = [];
  const ducks = [];
  global.wx = {
    getStorageSync: () => '',
    setStorageSync() {},
    vibrateShort(opts) { vibrations.push(opts.type); },
    createInnerAudioContext() {
      let onReady;
      return {
        autoplay: false,
        loop: false,
        obeyMuteSwitch: true,
        volume: 1,
        onCanplay(cb) { onReady = cb; },
        onError() {},
        stop() {},
        destroy() {},
        set src(v) { this._src = v; onReady?.(); },
        get src() { return this._src; },
        play() { played.push(this._src.split('/').at(-1).replace('.wav', '')); },
      };
    },
  };
  try {
    const { WxFeedback } = bundle('minigame/src/rendering/feedback.ts');
    const fb = new WxFeedback();
    fb.unlock();
    const bgm = { duck(depth, holdMs) { ducks.push({ depth, holdMs }); } };

    // Light hit plays 'hit' SFX without buzzing the hand
    fb.triggerCombatImpact('light', 1, bgm);
    assert.deepEqual(vibrations, []);
    assert.deepEqual(played, ['hit']);

    // Heavy hit triggers 'light' vibration; immediate duplicate within cooldown is suppressed
    now += 150;
    fb.triggerCombatImpact('heavy', 1, bgm);
    assert.deepEqual(vibrations, ['light']);
    now += 30;
    fb.triggerCombatImpact('block', 1, bgm);
    assert.deepEqual(vibrations, ['light']);

    // Higher-priority 'crit' ('medium') preempts after >= 60ms
    now += 50;
    fb.triggerCombatImpact('crit', 1, bgm);
    assert.deepEqual(vibrations, ['light', 'medium']);
    assert.ok(played.includes('hit_crit'));

    // 'ko' triggers 'heavy' vibration, 'ko' SFX, and BGM ducking
    now += 250;
    fb.triggerCombatImpact('ko', 1, bgm);
    assert.deepEqual(vibrations, ['light', 'medium', 'heavy']);
    assert.ok(played.includes('ko'));
    assert.equal(ducks.length, 1);

    // 4x speed silences combat SFX and suppresses non-heavy haptics
    const playedBefore4x = played.length;
    const vibBefore4x = vibrations.length;
    now += 400;
    fb.triggerCombatImpact('crit', 4, bgm);
    assert.equal(played.length, playedBefore4x);
    assert.equal(vibrations.length, vibBefore4x);

    // Muting sound still preserves tiered haptics!
    fb.settings.sound = false;
    now += 400;
    fb.triggerCombatImpact('crit', 1, bgm);
    assert.equal(played.length, playedBefore4x);
    assert.equal(vibrations.length, vibBefore4x + 1);
    assert.equal(vibrations.at(-1), 'medium');

    // Minimal quality suppresses both haptics and combat SFX
    fb.settings.sound = true;
    fb.settings.quality = 'minimal';
    now += 400;
    fb.triggerCombatImpact('ko', 1, bgm);
    assert.equal(played.length, playedBefore4x);
    assert.equal(vibrations.length, vibBefore4x + 1);

    fb.setForeground(false);
  } finally {
    Date.now = originalNow;
  }
});

test('WxFeedback cycles and persists shakeScale presets cleanly in autochess-motion-v1', () => {
  const store = new Map();
  global.wx = {
    getStorageSync: k => store.get(k) ?? '',
    setStorageSync: (k, v) => store.set(k, v),
  };
  const { WxFeedback } = bundle('minigame/src/rendering/feedback.ts');
  const fb = new WxFeedback();
  assert.equal(fb.shakeScale, 1.0);
  assert.equal(fb.getShakeScaleLabel(), '标准 100%');

  assert.equal(fb.cycleShakeScale(), 1.25);
  assert.equal(fb.getShakeScaleLabel(), '强劲 125%');
  assert.equal(fb.cycleShakeScale(), 1.5);
  assert.equal(fb.getShakeScaleLabel(), '澎湃 150%');
  assert.equal(fb.cycleShakeScale(), 0.6);
  assert.equal(fb.getShakeScaleLabel(), '柔和 60%');

  const restored = new WxFeedback();
  assert.equal(restored.shakeScale, 0.6);
  assert.equal(restored.settings.shakeScale, 0.6);
  assert.equal(restored.getShakeScaleLabel(), '柔和 60%');
});
