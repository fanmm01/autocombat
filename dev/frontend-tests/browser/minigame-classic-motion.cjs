// Real Canvas scenes with a deterministic clock and wx/network/audio test doubles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../..');
const requireFrontend = createRequire(path.join(root, 'frontend/package.json'));
const { chromium } = requireFrontend('playwright');
const esbuild = requireFrontend('esbuild');
const artifacts = path.resolve(process.env.UI_TEST_ARTIFACTS || path.join(root, '.tmpwork/classic-motion-validation'));

async function setup(page) {
  await page.setContent('<style>body{margin:0;background:#0e1120}canvas{display:block}</style>');
  await page.evaluate(() => {
    window.wall = Date.now(); Date.now = () => window.wall;
    window.audioPlayed = [];
    const storage = new Map(); let first = true;
    window.wx = {
      createCanvas() { const canvas = document.createElement('canvas'); if (first) { first = false; document.body.appendChild(canvas); } return canvas; },
      createImage: () => ({}), getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
      getStorageSync: key => storage.get(key) || '', setStorageSync: (key, value) => storage.set(key, value),
      onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {}, showModal() {}, vibrateShort() {},
      createInnerAudioContext() {
        let ready;
        return { onCanplay(fn) { ready = fn; }, onError() {}, stop() {}, destroy() {},
          set src(value) { this.source = value; ready?.(); }, play() { audioPlayed.push(this.source.split('/').at(-1).replace('.wav', '')); } };
      },
      cloud: { init() {}, callContainer(options) { options.fail({ errMsg: 'Unexpected network in Canvas fixture' }); } },
    };
  });
  const code = esbuild.buildSync({ stdin: { contents: `
    export { Stage } from './minigame/src/rendering/ui';
    export { ClassicScene } from './minigame/src/scenes/ClassicScene';
    export { MatchScene } from './minigame/src/scenes/MatchScene';
    export { signatures } from './frontend/src/classic/skillVfx';
    export { motionShape } from './minigame/src/rendering/combatMotion';`, resolveDir: root },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'Harness', write: false,
    alias: { '@shared': path.join(root, 'frontend/src') }, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  await page.addScriptTag({ content: code });
  await page.evaluate(() => {
    window.stage = new Harness.Stage(); stage.feedback.unlock();
    window.clone = value => structuredClone(value);
    window.classicRoom = () => ({ code: 'canvas-classic', me: 'p', revision: 0, running: true, speed: 1, controls: {},
      classic: { started: true, side: 'Y' }, history: [], snapshot: {
        state: { phase: 'active', round: 1 }, map: { width: 10, height: 8, obstacles: { D3: 'wall' }, occupants: {} },
        units: ['a', 'b'].map((uid, i) => ({ uid, serial: i ? 'Y6' : 'Y2', name: i ? '寒霜守卫' : '星焰先锋',
          team: i ? 'X' : 'Y', coord: i ? 'H3' : 'B3', hp: 100, hp_max: 100, mp: 30, mp_max: 40, san: 60,
          life_state: 'active', summon: false, representative: uid, group_count: 1, statuses: [], buffs: [], inventory: [],
          controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge', 'counter'] })),
        initiative: [], turn: { uid: 'a', controller: 'ai', skills: [] }, effects: [], graveyard: [], reaction: null, result: null,
      } });
    window.eventScripts = () => [
      [{ kind: 'move', uid: 'a', origin: 'B3', coord: 'C4', path: ['B3', 'B4', 'C4'] }],
      [{ kind: 'action', uid: 'a', coord: 'C4', target: 'b', target_coord: 'H3', action_id: 'cast', skill_id: 'Y2-S001', label: '星焰连击', ranged: true },
        { kind: 'roll', uid: 'a', coord: 'C4', target: 'b', target_coord: 'H3', action_id: 'cast', hit: 1, value: 1 },
        { kind: 'impact', uid: 'a', target: 'b', coord: 'C4', target_coord: 'H3', action_id: 'cast', skill_id: 'Y2-S001', crit: true },
        { kind: 'resource', uid: 'b', coord: 'H3', action_id: 'cast', resource: 'hp', before: 100, after: 35 },
        { kind: 'roll', uid: 'a', coord: 'C4', target: 'b', target_coord: 'H3', action_id: 'cast', hit: 2, value: 22 },
        { kind: 'impact', uid: 'a', target: 'b', coord: 'C4', target_coord: 'H3', action_id: 'cast' },
        { kind: 'resource', uid: 'b', coord: 'H3', action_id: 'cast', resource: 'hp', before: 35, after: 20 }],
      [{ kind: 'resource', uid: 'b', coord: 'H3', resource: 'hp', before: 20, after: 10 },
        { kind: 'resource', uid: 'b', coord: 'H3', resource: 'hp', before: 10, after: 20 },
        { kind: 'resource', uid: 'a', coord: 'C4', resource: 'mp', before: 30, after: 20 },
        { kind: 'resource', uid: 'a', coord: 'C4', resource: 'san', before: 60, after: 55 }],
      ['dodge', 'block', 'counter'].map(choice => ({ kind: 'reaction', uid: 'b', coord: 'H3', choice, outcome: '成功' })).concat([
        { kind: 'miss', uid: 'b', coord: 'H3' }, { kind: 'immune', uid: 'b', coord: 'H3' }, { kind: 'shield', uid: 'b', coord: 'H3', value: 8 }]),
      [{ kind: 'effect', uid: 'a', target: 'b', coord: 'C4', target_coord: 'H3', change: 'apply',
        effect: { type: 'shield', sourceUserId: 'a', targetUserId: 'b', value: 30 } },
        { kind: 'effect', uid: 'a', coord: 'C4', target_coord: 'C4', skill_id: 'Y18-S002', change: 'apply', radius: 1,
          effect: { type: 'zone', center: 'C4', radius: 1, spellName: '春日领域' } }],
      [{ kind: 'prepare', uid: 'a', coord: 'C4', target: 'b', target_coord: 'H3', skill_id: 'Y16-S010', label: '月弓', value: 1 },
        { kind: 'release', uid: 'a', coord: 'C4', target: 'b', target_coord: 'H3', skill_id: 'Y16-S010', label: '月弓释放', ranged: true },
        { kind: 'item', uid: 'a', target: 'a', coord: 'C4', target_coord: 'C4', skill_id: 'Y8-S004', label: '蛋糕HP', value: 1, change: 'personal' }],
      [{ kind: 'summon', uid: 'a', target: 's', coord: 'C4', target_coord: 'F6', skill_id: 'Y12-S004', label: '玄武', size: 2 },
        { kind: 'summon_count', uid: 's', coord: 'F6', value: 3 }, { kind: 'protect', uid: 'a', coord: 'C4', change: 'apply' }],
      [{ kind: 'transform', uid: 'a', coord: 'C4', before: 1, after: 2, skill_id: 'Y14-S014', form: '2:swift' }],
      [{ kind: 'effect', uid: 'b', coord: 'H3', target: 'b', target_coord: 'H3', effect: { type: 'dying' }, change: 'apply' },
        { kind: 'defeat', uid: 'b', coord: 'H3' }, { kind: 'revive', uid: 'b', coord: 'H3', skill_id: 'Y7-S003' }],
      [{ kind: 'sunset', uid: 'a', coord: 'C4', skill_id: 'Y19-S004', change: 'prepare' }],
      [{ kind: 'round', value: 2 }, { kind: 'sunset', uid: 'a', coord: 'C4', skill_id: 'Y19-S004', change: 'burst', radius: 1 }],
    ];
    window.projectFinal = (before, steps) => {
      const next = clone(before);
      for (const step of steps) {
        const u = next.units.find(unit => unit.uid === step.uid);
        if (step.kind === 'move' && u) u.coord = step.coord;
        if (step.kind === 'resource' && u) u[step.resource] = step.after;
        if (step.kind === 'effect' && step.effect) next.effects.push(clone(step.effect));
        if (step.kind === 'transform' && u) { u.phase = step.after; u.transformed = true; }
        if (step.kind === 'defeat' && u) { u.life_state = 'defeated'; u.hp = 0; }
        if (step.kind === 'revive' && u) { u.life_state = 'active'; u.hp = 60; }
        if (step.kind === 'protect' && u) u.protected = step.change === 'apply';
        if (step.kind === 'summon') next.units.push({ ...clone(next.units[0]), uid: 's', name: '玄武', coord: 'F6', summon: true, size: 2 });
        if (step.kind === 'sunset') next.sunset = step.change === 'prepare' ? [{ uid: 'a', center: 'C4', round: 1 }] : [];
        if (step.kind === 'round') next.state.round = step.value;
      }
      return next;
    };
    window.toAuto = snapshot => ({ round: snapshot.state.round, width: 10, height: 8, terrain: {}, deploy_cols: {}, overtime_start_round: 15,
      units: snapshot.units.map(u => ({ ...u, max_hp: u.hp_max, shield: 0, flying: false, dying: u.life_state === 'dying', is_summon: u.summon, coord_history: [] })),
      sunset_anchors: snapshot.sunset?.map(c => ({ uid: c.uid, coord: c.center, skill_id: 'Y19-S004' })) });
    window.init = (mode, quality, speed) => {
      window.scene?.onLeave(); wall += 1000; audioPlayed.length = 0; stage.feedback.settings.quality = quality;
      stage.feedback.settings.shake = true; stage.feedback.settings.flash = false;
      window.state = classicRoom(); state.speed = speed;
      if (mode === 'classic') {
        window.scene = new Harness.ClassicScene(stage, () => {}); scene.active = true; scene.view = 'room'; scene.loadChoices = async () => {};
        scene.catalog = [{ serial: 'Y2', name: '星焰先锋', emblem: 'star', color: '#f79b61' }, { serial: 'Y6', name: '寒霜守卫', emblem: 'moon', color: '#89eaff' }];
        scene.roomState(state, [], true);
      } else {
        const m = { id: 'canvas-auto', motion_protocol: 1, mode: 'lobby4', ruleset: 'standard', arena_name: '星序竞技场',
          round_num: 1, phase: 'combat', watching_cid: 'p', lineup: null, map: { width: 10, height: 8, terrain: {}, deploy_cols: {} },
          player: { id: 'p', name: '测试棋手', hp: 100, max_hp: 100, gold: 20, level: 3, xp: 0, xp_to_next: 4, max_pop: 3, max_interest: 5,
            free_rerolls: 0, streak: 0, shop_locked: false, shop: [], board: [], bench: [], bench_capacity: 6, synergies: [], augments: [], pending_augments: [] }, commanders: [], logs: [],
          live_snapshot: toAuto(state.snapshot), combat_frames: [{ seq: 0, snapshot: toAuto(state.snapshot) }] };
        window.scene = new Harness.MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
        scene.scheduleCombatStep = () => {}; scene.onEnter(m); scene.combatSpeed = speed;
      }
      window.mode = mode; window.seen = new Set(); window.sequences = [];
      window.draw = (delta = 16) => {
        wall += delta; stage.beginFrame(); scene.render(); stage.endFrame();
        const cues = mode === 'classic' ? scene.playback.cues : scene.motion.cues;
        for (const cue of cues) seen.add(cue.step.kind);
      };
      draw();
    };
    window.push = steps => {
      state.snapshot = projectFinal(state.snapshot, steps); state.revision++;
      const e = { id: state.revision, kind: 'ai', output: 'Canvas 战斗演出', time: wall, snapshot: clone(state.snapshot), presentation: steps };
      if (mode === 'classic') { state.history = [e]; state.latest_event = e; scene.roomState(clone(state), [e]); }
      else {
        const snapshot = toAuto(state.snapshot), frame = { seq: state.revision, round: 1, actor_uid: 'a', team: 'Y', cmd: '', reason: '', lines: [], snapshot, presentation: steps, vfx_events: [] };
        scene.applyMatchUpdate({ ...scene.authoritativeMatch, combat_frames: [frame], live_snapshot: snapshot });
      }
    };
    window.drain = () => {
      let frames = 0;
      do { draw(); if (++frames > 1500) throw Error('unbounded presentation queue'); } while (scene.playback.pending || scene.playback.blocked);
      const seq = mode === 'classic' ? scene.playback.revision : scene.playback.playedSeq; sequences.push(seq);
    };
    window.runCase = (mode, quality, speed) => {
      init(mode, quality, speed);
      for (const steps of eventScripts()) { push(steps); drain(); }
      const particleCount = mode === 'classic' ? scene.vfx.motion.particles : scene.motion.particles;
      const report = { mode, quality, speed, sequences: [...sequences], kinds: [...seen], particles: particleCount, audio: [...audioPlayed] };
      for (let i = 0; i < 100; i++) draw();
      scene.onLeave(); report.retained = mode === 'classic' ? scene.vfx.motion.cues.length : scene.motion.cues.length;
      return report;
    };
  });
  await page.waitForFunction(() => stage.feedback.audio.size === 9);
}

(async () => {
  fs.mkdirSync(artifacts, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  const reports = [], errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: artifacts, size: { width: 1280, height: 720 } } });
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
    await setup(page);
    const allowedCombatSfx = new Set(['hit', 'hit_crit', 'block', 'ko', 'cast']);
    for (const mode of ['classic', 'autochess']) for (const quality of ['standard', 'smooth', 'minimal']) for (const speed of [1, 2, 4]) {
      const report = await page.evaluate(({ mode, quality, speed }) => runCase(mode, quality, speed), { mode, quality, speed });
      assert.deepEqual(report.sequences, Array.from({ length: 11 }, (_, i) => i + 1));
      if (quality === 'minimal' || speed >= 4) {
        assert.deepEqual(report.audio, [], `${mode}/${quality}/${speed} must stay silent`);
      } else {
        assert.ok(report.audio.length > 0, `${mode}/${quality}/${speed} should play throttled combat SFX`);
        assert.ok(report.audio.every(cue => allowedCombatSfx.has(cue)), `Unexpected non-combat SFX: ${report.audio.join(',')}`);
      }
      assert.equal(report.retained, 0);
      assert.ok(report.particles <= (quality === 'standard' ? 160 : quality === 'smooth' ? 64 : 0));
      if (mode === 'classic') for (const kind of ['move', 'action', 'impact', 'resource', 'reaction', 'effect', 'prepare', 'release', 'item', 'summon', 'transform', 'defeat', 'revive', 'sunset', 'round'])
        assert.ok(report.kinds.includes(kind), `${quality}/${speed} did not play ${kind}`);
      reports.push(report);
    }
    console.log(`Canvas matrix passed: ${reports.length} mode/quality/speed combinations`);
    const signatures = await page.evaluate(() => {
      const forms = { 'Y14-S005': '1:swift', 'Y14-S007': '1:swift', 'Y14-S014': '2:swift', 'Y14-S015': '2:brave', 'Y14-S018': '3:swift' };
      const results = [];
      for (const skill of Object.keys(Harness.signatures)) {
        init('classic', 'standard', 1);
        const step = { kind: 'action', uid: 'a', target: 'b', coord: 'B3', target_coord: 'H3', skill_id: skill, form: forms[skill] ?? '', label: skill, ranged: true };
        push([step]); draw();
        for (let i = 0; i < 8; i++) draw();
        results.push({ skill, shape: Harness.motionShape(step), played: scene.playback.cues.some(c => c.step.skill_id === skill), retained: scene.vfx.motion.cues.length });
      }
      return results;
    });
    assert.equal(signatures.length, 38); assert.ok(signatures.every(result => result.played && result.retained > 0));
    assert.equal(new Set(signatures.map(result => JSON.stringify(result.shape))).size, 38);
    console.log('Canvas signature coverage passed: 38 skills');

    // Record a paced example using the actual classic scene and its real Canvas layers.
    await page.evaluate(() => {
      init('classic', 'standard', 1);
      window.showcase = eventScripts(); window.showcaseIndex = 0; window.showcaseDone = false;
      let previous = performance.now(), rest = 0;
      const tick = real => {
        const delta = Math.min(40, real - previous); previous = real;
        if (!scene.playback.blocked && showcaseIndex < showcase.length) {
          if (rest <= 0) { push(showcase[showcaseIndex++]); rest = 120; }
          else rest -= delta;
        }
        draw(delta);
        if (showcaseIndex === showcase.length && !scene.playback.animating) { showcaseDone = true; return; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.waitForFunction(() => showcaseIndex >= 2);
    await page.waitForTimeout(160);
    await page.screenshot({ path: path.join(artifacts, 'classic-projectile.png') });
    await page.waitForFunction(() => showcaseIndex >= 7);
    await page.waitForTimeout(160);
    await page.screenshot({ path: path.join(artifacts, 'classic-summon.png') });
    await page.waitForFunction(() => showcaseDone, null, { timeout: 30000 });
    await page.screenshot({ path: path.join(artifacts, 'classic-settled.png') });
    assert.deepEqual(errors, []);
    await page.evaluate(() => { scene.onLeave(); stage.feedback.mixer.dispose(); });
    await context.close();
    await page.video().saveAs(path.join(artifacts, 'classic-combat.webm'));
    fs.writeFileSync(path.join(artifacts, 'report.json'), JSON.stringify({ environment: 'Browser Canvas, deterministic events and wx fixtures; not device performance evidence', reports, signatures, errors }, null, 2));
    console.log(`Artifacts: ${artifacts}`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
