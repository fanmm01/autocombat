const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
  ULTIMATE_SPECS,
  ULTIMATE_BY_SKILL_ID,
  matchUltimateStep,
  UltimateThrottle,
  cutinDurationMs,
} = bundle('frontend/src/shared/ultimates.ts');
const { UltimateCutinPlayer } = bundle('minigame/src/rendering/ultimateCutin.ts');

function mockCanvasContext() {
  const calls = [];
  const gradient = { addColorStop() {} };
  return {
    calls,
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() { calls.push('save'); },
    restore() { calls.push('restore'); },
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    rect() {},
    clip() {},
    fill() { calls.push('fill'); },
    stroke() { calls.push('stroke'); },
    fillRect() { calls.push('fillRect'); },
    fillText(text) { calls.push(`text:${text}`); },
    strokeText(text) { calls.push(`strokeText:${text}`); },
    drawImage() { calls.push('drawImage'); },
    measureText(text) { return { width: String(text).length * 12 }; },
    createLinearGradient() { return gradient; },
    createRadialGradient() { return gradient; },
  };
}

test('all 19 enabled characters are covered in ULTIMATE_SPECS and have packaged portraits', () => {
  const expectedSerials = Array.from({ length: 19 }, (_, i) => `Y${i + 1}`);
  const covered = new Set(ULTIMATE_SPECS.map(s => s.serial));
  assert.ok(!covered.has('Y60'), 'Archived Y60 must not appear in ULTIMATE_SPECS');
  for (const serial of expectedSerials) {
    assert.ok(covered.has(serial), `Missing ultimate spec for ${serial}`);
    assert.ok(
      fs.existsSync(path.join(root, 'minigame/static/subpkg-portraits', `${serial}.jpg`)),
      `Missing MiniGame subpackage portrait for ${serial}`,
    );
    assert.ok(
      fs.existsSync(path.join(root, 'frontend/public/portraits', `${serial}.webp`)),
      `Missing Web portrait for ${serial}`,
    );
  }
  const gameJson = JSON.parse(fs.readFileSync(path.join(root, 'minigame/static/game.json'), 'utf8'));
  assert.ok(
    (gameJson.subpackages || []).some(p => p.name === 'portraits' && p.root === 'subpkg-portraits/'),
    'game.json must declare the portraits subpackage',
  );
});

test('compact-kit and ultra-high-frequency skills enforce calibrated 5% / non-100% odds and 5s hard cooldown', () => {
  const fivePctIds = [
    'Y1-S002', 'Y2-S001', 'Y3-S002', 'Y4-S001', 'Y5-S002',
    'Y10-S001', 'Y11-S001', 'Y11-S002', 'Y13-S004', 'Y15-S001',
  ];
  for (const skillId of fivePctIds) {
    const spec = ULTIMATE_BY_SKILL_ID[skillId];
    assert.ok(spec, `Expected spec for ${skillId}`);
    assert.equal(spec.triggerChance, 0.05, `${skillId} should use 5% triggerChance`);

    const throttle = new UltimateThrottle();
    const match = matchUltimateStep({ kind: 'action', skill_id: skillId, label: spec.name });
    assert.ok(match);
    assert.equal(throttle.shouldTrigger(match, 'u1', 'k1', 1000, 1, () => 0.06), false);
    assert.equal(throttle.shouldTrigger(match, 'u1', 'k2', 1100, 1, () => 0.049), true);
    // Second roll within 5s hard cooldown window is blocked even if rng < 0.05 or another unit casts it
    assert.equal(throttle.shouldTrigger(match, 'u2', 'k3', 5500, 2, () => 0.01), false);
    // After 5s hard cooldown + signature round/time window, a lucky roll triggers again
    assert.equal(throttle.shouldTrigger(match, 'u1', 'k4', 10500, 4, () => 0.02), true);
  }

  // Verify calibrated non-100% frequent ultimates
  assert.equal(ULTIMATE_BY_SKILL_ID['Y10-S004'].triggerChance, 0.15);
  assert.equal(ULTIMATE_BY_SKILL_ID['Y8-S004'].triggerChance, 0.15);
  assert.equal(ULTIMATE_BY_SKILL_ID['Y8-S007'].triggerChance, 0.15);
  assert.equal(ULTIMATE_BY_SKILL_ID['Y18-S001'].triggerChance, 0.15);
  assert.equal(ULTIMATE_BY_SKILL_ID['Y18-S004'].triggerChance, 0.30);

  // Global 5-second hard per-skill cooldown applies even to 100% ultimates across different casters
  const throttle = new UltimateThrottle();
  const rareMatch = matchUltimateStep({ kind: 'action', skill_id: 'Y16-S012' });
  assert.ok(rareMatch && rareMatch.spec.triggerChance === 1);
  assert.equal(throttle.shouldTrigger(rareMatch, 'u1', 'r1', 2000, 1, () => 0.99), true);
  assert.equal(throttle.shouldTrigger(rareMatch, 'u2', 'r2', 6999, 2, () => 0.0), false);
  assert.equal(throttle.shouldTrigger(rareMatch, 'u2', 'r3', 7000, 2, () => 0.0), true);
});

test('chanted ultimates trigger on release only, and Y19 sunset triggers on action & burst only', () => {
  for (const chanted of ['Y16-S010', 'Y17-S002', 'Y17-S004']) {
    assert.equal(matchUltimateStep({ kind: 'action', skill_id: chanted, action_id: 'a1' }), null);
    const rel = matchUltimateStep({ kind: 'release', skill_id: chanted, action_id: 'a1' });
    assert.ok(rel && rel.trigger === 'release');
  }

  // Action with sibling prepare step does not prematurely fire
  assert.equal(
    matchUltimateStep(
      { kind: 'action', skill_id: 'Y16-S012', action_id: 'act-9' },
      [{ kind: 'prepare', skill_id: 'Y16-S012', action_id: 'act-9' }],
    ),
    null,
  );

  // Y19-S004 sunset rules
  assert.ok(matchUltimateStep({ kind: 'action', skill_id: 'Y19-S004' }));
  assert.equal(matchUltimateStep({ kind: 'sunset', skill_id: 'Y19-S004', change: 'prepare' }), null);
  assert.equal(matchUltimateStep({ kind: 'sunset', skill_id: 'Y19-S004', change: 'marked' }), null);
  const burst = matchUltimateStep({ kind: 'sunset', skill_id: 'Y19-S004', change: 'burst' });
  assert.ok(burst && burst.trigger === 'sunset');
});

test('UltimateCutinPlayer queues, deduplicates, scales by speed, and renders safely without portrait image', () => {
  const player = new UltimateCutinPlayer();
  const actorY16 = { uid: 'u16', serial: 'Y16', name: '罗杰★★', team: 'Y', color: '#6686b6', emblem: 'quill' };
  const actorY17 = {
    uid: 'u17',
    serial: 'Y17',
    name: '夜诏明',
    team: 'X',
    teamLabel: '赤炎队',
    teamColor: '#f16c8d',
    color: '#c93855',
    emblem: 'moon',
  };

  assert.equal(
    player.observeStep({ kind: 'action', skill_id: 'Y16-S012', action_id: 'ev1' }, actorY16, 'ev1', 1000, 1, 'standard', 3),
    true,
  );
  // Duplicate action_id ignored
  assert.equal(
    player.observeStep({ kind: 'action', skill_id: 'Y16-S012', action_id: 'ev1' }, actorY16, 'ev1', 1050, 1, 'standard', 3),
    false,
  );
  // Second ultimate queues cleanly (100% rare ultimate with custom melee teamLabel)
  assert.equal(
    player.observeStep({ kind: 'action', skill_id: 'Y17-S006', action_id: 'ev2' }, actorY17, 'ev2', 1100, 2, 'standard', 3),
    true,
  );
  assert.equal(player.hasActive, true);

  // Render mid-flight in standard, smooth, and minimal modes (graceful emblem fallback when wx is absent)
  for (const quality of ['standard', 'smooth', 'minimal']) {
    const ctx = mockCanvasContext();
    player.render(ctx, 1450, quality);
    assert.ok(ctx.calls.some(c => c.includes('月光王座全额率输出')), `Expected skill title rendered in ${quality}`);
  }

  // Advance past first cut-in (1260ms) -> second cut-in becomes active with custom melee teamLabel
  const ctx2 = mockCanvasContext();
  player.render(ctx2, 1000 + cutinDurationMs(1, false) + 100, 'standard');
  assert.ok(ctx2.calls.some(c => c.includes('污血战争')));
  assert.ok(ctx2.calls.some(c => c.includes('赤炎队')));

  // Advance past second cut-in -> queue drains completely
  const ctx3 = mockCanvasContext();
  player.render(ctx3, 1000 + cutinDurationMs(1, false) + cutinDurationMs(2, false) + 200, 'standard');
  assert.equal(player.hasActive, false);
});
