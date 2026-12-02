#!/usr/bin/env node
/**
 * Record 3 standalone 1280x720 high-intensity fallback presentation videos (.webm)
 * into `.tmpwork/demo-prep/videos/`:
 *   1. 01_autochess_highlight.webm  — AutoChess merge, augment modal, combat VFX + Ultimate Cut-in + ranked victory
 *   2. 02_classic_vfx_cutin.webm    — Classic battle projectiles, 2x2 summon, domain, transform, Ultimate Cut-in
 *   3. 03_melee_5team_highlight.webm — 5-Team Classic Melee polar arena, multi-team skills & radial ring
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '../..');
const requireFrontend = createRequire(path.join(root, 'frontend/package.json'));
const { chromium } = requireFrontend('playwright');
const esbuild = requireFrontend('esbuild');

const outDir = path.resolve(process.env.DEMO_VIDEO_DIR || path.join(root, '.tmpwork/demo-prep/videos'));

function loadPortraitDataUrls() {
  const dir = path.join(root, 'minigame/static/subpkg-portraits');
  const map = {};
  if (!fs.existsSync(dir)) return map;
  for (const name of fs.readdirSync(dir)) {
    if (!/\.(jpg|jpeg|png|webp)$/i.test(name)) continue;
    const ext = path.extname(name).slice(1).toLowerCase();
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    const b64 = fs.readFileSync(path.join(dir, name)).toString('base64');
    map[`subpkg-portraits/${name}`] = `data:${mime};base64,${b64}`;
  }
  return map;
}

function buildBundle() {
  return esbuild.buildSync({
    stdin: {
      contents: `
        export { Stage } from './minigame/src/rendering/ui';
        export { MatchScene } from './minigame/src/scenes/MatchScene';
        export { ClassicScene } from './minigame/src/scenes/ClassicScene';
        export { ClassicMeleeScene } from './minigame/src/scenes/ClassicMeleeScene';
        export { portraitRegistry } from './minigame/src/rendering/portraits';
      `,
      resolveDir: root,
    },
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'DemoHarness',
    write: false,
    alias: { '@shared': path.join(root, 'frontend/src') },
    define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
}

async function createCanvasPage(browser, bundleCode, portraits) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.setContent('<style>body{margin:0;background:#0e1120;overflow:hidden}canvas{display:block}</style>');
  await page.evaluate(portraitMap => {
    window.__portraits = portraitMap;
    const storage = new Map();
    let first = true;
    window.wx = {
      createCanvas() {
        const canvas = document.createElement('canvas');
        if (first) {
          first = false;
          document.body.appendChild(canvas);
        }
        return canvas;
      },
      createImage() {
        const img = new Image();
        const protoDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
        if (protoDesc && protoDesc.set && protoDesc.get) {
          Object.defineProperty(img, 'src', {
            configurable: true,
            get() {
              return protoDesc.get.call(this);
            },
            set(value) {
              const clean = String(value || '').replace(/^\/+/, '');
              protoDesc.set.call(this, window.__portraits[clean] || value);
            },
          });
        }
        return img;
      },
      loadSubpackage(opts) {
        opts?.success?.({});
      },
      getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
      getStorageSync: k => storage.get(k) || '',
      setStorageSync: (k, v) => storage.set(k, v),
      onTouchStart() {},
      onTouchMove() {},
      onTouchEnd() {},
      onTouchCancel() {},
      showModal() {},
      vibrateShort() {},
      createInnerAudioContext() {
        return { onCanplay() {}, onError() {}, onEnded() {}, stop() {}, pause() {}, play() {}, destroy() {} };
      },
      cloud: { init() {}, callContainer(o) { o.fail({ errMsg: 'offline demo fixture' }); } },
    };
  }, portraits);
  await page.addScriptTag({ content: bundleCode });
  await page.evaluate(async () => {
    window.stage = new DemoHarness.Stage();
    stage.feedback.settings.quality = 'standard';
    stage.feedback.settings.shake = true;
    stage.feedback.settings.flash = false;
    await DemoHarness.portraitRegistry.ensureSubpackage();
    DemoHarness.portraitRegistry.preload(['Y1', 'Y2', 'Y3', 'Y5', 'Y6', 'Y7', 'Y12', 'Y14', 'Y16', 'Y19']);
  });
  await page.waitForTimeout(250);
  return { context, page, errors };
}

async function runRealtimeLoop(page, ms) {
  await page.evaluate(durationMs => new Promise((resolve, reject) => {
    const start = performance.now();
    const tick = now => {
      try {
        stage.beginFrame();
        window.__renderScene();
        stage.endFrame();
      } catch (err) {
        reject(err);
        return;
      }
      if (now - start >= durationMs) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), ms);
}

async function recordAutoChess(browser, bundleCode, portraits) {
  const { context, page, errors } = await createCanvasPage(browser, bundleCode, portraits);
  try {
    await page.evaluate(() => {
      const catalog = {
        ruleset: 'standard',
        units: [
          { serial: 'Y1', name: '炎焱', cost: 2, role: 'bruiser', traits: ['炎域', '武斗'], range: 1, emblem: 'flame', accent: '#ff7a45' },
          { serial: 'Y6', name: '雪人', cost: 4, role: 'tank', traits: ['重盾', '灵召'], range: 3, emblem: 'snowflake', accent: '#62c4ff' },
          { serial: 'Y12', name: '斯瑞提卡', cost: 6, role: 'summoner', traits: ['星祈', '灵召'], range: 4, emblem: 'star', accent: '#f4c86a' },
          { serial: 'Y14', name: '余烬', cost: 4, role: 'assassin', traits: ['破空', '武斗'], range: 3, emblem: 'meteor', accent: '#d87ef0' },
          { serial: 'Y19', name: '木落-焚秋', cost: 3, role: 'ranged', traits: ['炎域', '星祈'], range: 4, emblem: 'phoenixleaf', accent: '#ff9a52' },
          { serial: 'Y5', name: '血天使', cost: 3, role: 'assassin', traits: ['血月', '破空'], range: 2, emblem: 'bat', accent: '#ff527a' },
        ],
        synergies: [],
        augments: [],
        arenas: [],
        terrains: {},
        levels: {},
        pool_counts: {},
      };
      window.scene = new DemoHarness.MatchScene({
        stage,
        getAccount: () => null,
        setAccount() {},
        getCatalog: () => catalog,
        backToLobby() {},
      });
      scene.scheduleCombatStep = () => {};
      window.__renderScene = () => scene.render();

      window.__baseMatch = () => ({
        id: 'demo-ac',
        motion_protocol: 1,
        shop_drag_protocol: 1,
        mode: 'ranked',
        ruleset: 'standard',
        arena_name: '双柱要塞盘',
        arena_preset: 'autochess_citadel',
        round_num: 8,
        prep_deadline: Date.now() / 1000 + 28,
        phase: 'prep',
        watching_cid: 'p1',
        opponent_name: '星穹统帅·绯月',
        lineup: null,
        winner_id: null,
        pool_remaining: 42,
        map: {
          width: 10,
          height: 7,
          terrain: { D2: 'wall', D5: 'wall', G2: 'wall', G5: 'wall', E4: 'leyline', F4: 'leyline', C4: 'cover', H4: 'cover' },
          deploy_cols: { Y: [0, 1, 2, 3], X: [6, 7, 8, 9] },
        },
        player: {
          id: 'p1', name: '星序演示官', hp: 72, max_hp: 100, gold: 34, level: 6, xp: 10, xp_to_next: 24,
          max_pop: 7, max_interest: 5, free_rerolls: 1, streak: 4, shop_locked: false, shop_revision: 5, placement: null,
          shop: [
            { slot_index: 0, serial: 'Y12', name: '斯瑞提卡', cost: 6, role: 'summoner', traits: ['星祈', '灵召'], tag: '', blurb: '', bought: false, hint: '6费彩卡' },
            { slot_index: 1, serial: 'Y14', name: '余烬', cost: 4, role: 'assassin', traits: ['破空', '武斗'], tag: '', blurb: '', bought: false, hint: '可升3★' },
            { slot_index: 2, serial: 'Y6', name: '雪人', cost: 4, role: 'tank', traits: ['重盾', '灵召'], tag: '', blurb: '', bought: false, hint: null },
            { slot_index: 3, serial: 'Y19', name: '木落-焚秋', cost: 3, role: 'ranged', traits: ['炎域', '星祈'], tag: '', blurb: '', bought: false, hint: null },
            { slot_index: 4, serial: 'Y1', name: '炎焱', cost: 2, role: 'bruiser', traits: ['炎域', '武斗'], tag: '', blurb: '', bought: false, hint: null },
          ],
          board: [
            { id: 'u1', serial: 'Y1', name: '炎焱', cost: 2, role: 'bruiser', traits: ['炎域', '武斗'], range: 1, tag: '', star: 3, location: 'board', bench_idx: null, coord: 'C3', stance: 'aggressive' },
            { id: 'u2', serial: 'Y6', name: '雪人', cost: 4, role: 'tank', traits: ['重盾', '灵召'], range: 3, tag: '', star: 2, location: 'board', bench_idx: null, coord: 'C5', stance: 'defensive' },
            { id: 'u3', serial: 'Y14', name: '余烬', cost: 4, role: 'assassin', traits: ['破空', '武斗'], range: 3, tag: '', star: 2, location: 'board', bench_idx: null, coord: 'B4', stance: 'aggressive' },
            { id: 'u4', serial: 'Y19', name: '木落-焚秋', cost: 3, role: 'ranged', traits: ['炎域', '星祈'], range: 4, tag: '', star: 2, location: 'board', bench_idx: null, coord: 'A2', stance: 'balanced' },
          ],
          bench: [
            { id: 'b1', serial: 'Y1', name: '炎焱', cost: 2, role: 'bruiser', traits: ['炎域', '武斗'], range: 1, tag: '', star: 2, location: 'bench', bench_idx: 0, coord: null, stance: 'aggressive' },
            { id: 'b2', serial: 'Y1', name: '炎焱', cost: 2, role: 'bruiser', traits: ['炎域', '武斗'], range: 1, tag: '', star: 2, location: 'bench', bench_idx: 1, coord: null, stance: 'aggressive' },
          ],
          bench_capacity: 10,
          synergies: [
            { id: '炎域', name: '炎域', icon: '🔥', count: 2, next_tier: 4, max_tier: 4, active_tier: { count: 2, label: '+12%' }, desc: '' },
            { id: '武斗', name: '武斗', icon: '⚔️', count: 2, next_tier: 4, max_tier: 4, active_tier: { count: 2, label: '+7' }, desc: '' },
            { id: '星祈', name: '星祈', icon: '✨', count: 2, next_tier: 4, max_tier: 4, active_tier: { count: 2, label: '+1MP' }, desc: '' },
          ],
          augments: [{ id: 'aug_execute', name: '绝地斩魄', tier: '输出', desc: '全队对低血敌人斩杀增伤' }],
          pending_augments: [],
        },
        commanders: [
          { id: 'p1', name: '星序演示官', is_human: true, hp: 72, max_hp: 100, gold: 34, level: 6, xp: 10, xp_to_next: 24, max_pop: 7, board_count: 4, streak: 4, wins: 6, losses: 1, eliminated: false, placement: null, augments: [], synergies: [] },
          { id: 'b1', name: '星穹统帅·绯月', is_human: false, hp: 66, max_hp: 100, gold: 28, level: 6, xp: 0, xp_to_next: 24, max_pop: 7, board_count: 6, streak: 2, wins: 5, losses: 2, eliminated: false, placement: null, augments: [], synergies: [] },
          { id: 'b2', name: '苍蓝咏者·霜语', is_human: false, hp: 54, max_hp: 100, gold: 18, level: 5, xp: 0, xp_to_next: 16, max_pop: 6, board_count: 5, streak: 0, wins: 3, losses: 4, eliminated: false, placement: null, augments: [], synergies: [] },
          { id: 'b3', name: '绯红契约·零露', is_human: false, hp: 41, max_hp: 100, gold: 12, level: 5, xp: 0, xp_to_next: 16, max_pop: 6, board_count: 5, streak: -2, wins: 2, losses: 5, eliminated: false, placement: null, augments: [], synergies: [] },
        ],
        logs: ['第 8 回合备战开始 · 星序祝福生效'],
        live_snapshot: null,
        combat_frames: [],
        last_round_report: null,
      });

      const m = __baseMatch();
      scene.onEnter(m);
      scene.actionFeedback('buy', [
        { type: 'merge', serial: 'Y1', to_star: 3, sources: [m.player.board[0], m.player.bench[0], m.player.bench[1]], target: m.player.board[0] },
      ]);
    });
    await runRealtimeLoop(page, 2200);
    await page.screenshot({ path: path.join(outDir, 'preview_01_autochess_merge.png') });

    // Switch to combat with Ultimate Cut-in + VFX
    await page.evaluate(() => {
      const m = __baseMatch();
      m.phase = 'combat';
      const snap0 = {
        round: 8, overtime_start_round: 15, width: 10, height: 7,
        terrain: m.map.terrain, deploy_cols: m.map.deploy_cols,
        zones: [{ center: 'E4', radius: 1, name: '极寒雪带', team: 'Y' }],
        units: [
          { uid: 'y1', serial: 'Y14', name: '余烬', team: 'Y', coord: 'D3', hp: 150, max_hp: 150, mp: 26, max_mp: 30, star: 2, shield: 18, flying: false, dying: false, is_summon: false, coord_history: [] },
          { uid: 'y2', serial: 'Y6', name: '雪人', team: 'Y', coord: 'C5', hp: 175, max_hp: 180, mp: 22, max_mp: 30, star: 2, shield: 24, flying: false, dying: false, is_summon: false, coord_history: [] },
          { uid: 'y3', serial: 'Y19', name: '木落-焚秋', team: 'Y', coord: 'B4', hp: 120, max_hp: 120, mp: 24, max_mp: 28, star: 2, shield: 0, flying: false, dying: false, is_summon: false, coord_history: [] },
          { uid: 'x1', serial: 'Y5', name: '血天使', team: 'X', coord: 'G3', hp: 145, max_hp: 145, mp: 20, max_mp: 24, star: 2, shield: 12, flying: true, dying: false, is_summon: false, coord_history: [] },
          { uid: 'x2', serial: 'Y12', name: '斯瑞提卡', team: 'X', coord: 'H5', hp: 160, max_hp: 160, mp: 30, max_mp: 34, star: 2, shield: 20, flying: false, dying: false, is_summon: false, coord_history: [] },
        ],
      };
      const snap1 = structuredClone(snap0);
      snap1.units[3].hp = 42;
      snap1.units[4].hp = 78;
      m.live_snapshot = snap0;
      m.combat_frames = [{ seq: 0, round: 8, actor_uid: 'y1', actor_name: '余烬', team: 'Y', cmd: '', reason: '', lines: ['第 8 回合开战'], snapshot: snap0 }];
      scene.onEnter(m);
      const frame1 = {
        seq: 1, round: 8, actor_uid: 'y1', actor_name: '余烬', team: 'Y', cmd: '', reason: '释放极限技·凶斩',
        lines: ['余烬释放「极限技·凶斩」造成暴击重创！'], snapshot: snap1,
        presentation: [
          { kind: 'move', order: 0, uid: 'y1', origin: 'D3', coord: 'F3', path: ['D3', 'E3', 'F3'] },
          { kind: 'action', order: 1, uid: 'y1', coord: 'F3', target: 'x1', target_coord: 'G3', action_id: 'ult1', skill_id: 'Y14-S016', label: '极限技·凶斩', ranged: false },
          { kind: 'impact', order: 2, uid: 'y1', target: 'x1', coord: 'F3', target_coord: 'G3', action_id: 'ult1', skill_id: 'Y14-S016', crit: true },
          { kind: 'resource', order: 3, uid: 'x1', coord: 'G3', action_id: 'ult1', resource: 'hp', before: 145, after: 42 },
          { kind: 'action', order: 4, uid: 'y2', coord: 'C5', target: 'x2', target_coord: 'H5', action_id: 'ult2', skill_id: 'Y6-S001', label: '制造雪带', ranged: true },
          { kind: 'impact', order: 5, uid: 'y2', target: 'x2', coord: 'C5', target_coord: 'H5', action_id: 'ult2', skill_id: 'Y6-S001', crit: false },
          { kind: 'resource', order: 6, uid: 'x2', coord: 'H5', action_id: 'ult2', resource: 'hp', before: 160, after: 78 },
        ],
      };
      scene.applyMatchUpdate({ ...m, combat_frames: [m.combat_frames[0], frame1], live_snapshot: snap1 });
    });
    await runRealtimeLoop(page, 4200);
    await page.screenshot({ path: path.join(outDir, 'preview_01_autochess_combat.png') });

    // Ranked victory summary
    await page.evaluate(() => {
      const m = __baseMatch();
      m.phase = 'finished';
      m.winner_id = 'p1';
      m.player.placement = 1;
      m.ranked_settlement = {
        match_id: 'demo-ac', placement: 1, won: true, old_lp: 1840, new_lp: 1885, base_delta: 35, streak_bonus: 10, net_delta: 45, win_streak: 4,
        old_rank: { total_lp: 1840, tier_id: 'diamond', tier_name: '钻石', tier_color: '#67d4ff', division_index: 1, division_label: 'II', full_label: '钻石 II', division_lp: 40, next_division_lp: 100, king_level: null, silver_floor_unlocked: true },
        new_rank: { total_lp: 1885, tier_id: 'diamond', tier_name: '钻石', tier_color: '#67d4ff', division_index: 1, division_label: 'II', full_label: '钻石 II', division_lp: 85, next_division_lp: 100, king_level: null, silver_floor_unlocked: true },
        promoted: false, demoted: false, tier_changed: false, silver_floor_triggered: false, shield_card_used: false, shield_card_earned: 1, shield_cards_after: 3, coins_earned: 65, coins_after: 1865,
      };
      scene.onEnter(m);
    });
    await runRealtimeLoop(page, 2200);

    assert.deepEqual(errors, []);
    await context.close();
    await page.video().saveAs(path.join(outDir, '01_autochess_highlight.webm'));
  } finally {
    await context.close().catch(() => {});
  }
}

async function recordClassic(browser, bundleCode, portraits) {
  const { context, page, errors } = await createCanvasPage(browser, bundleCode, portraits);
  try {
    await page.evaluate(() => {
      window.scene = new DemoHarness.ClassicScene(stage, () => {});
      scene.active = true;
      scene.view = 'room';
      scene.loadChoices = async () => {};
      scene.catalog = [
        { serial: 'Y6', name: '雪人', emblem: 'snowflake', color: '#79d0f2' },
        { serial: 'Y14', name: '余烬', emblem: 'meteor', color: '#d87ef0' },
        { serial: 'Y7', name: '环花暖', emblem: 'flower', color: '#d87fb8' },
        { serial: 'Y12', name: '斯瑞提卡', emblem: 'star', color: '#a83b4e' },
      ];
      window.__renderScene = () => scene.render();
      window.__state = {
        code: 'DEMO3V3', me: 'p', revision: 0, running: true, speed: 1, controls: {},
        classic: { started: true, side: 'Y' }, history: [],
        snapshot: {
          state: { phase: 'active', round: 2 },
          map: { width: 10, height: 8, obstacles: { E3: 'wall', E6: 'wall' }, occupants: {} },
          units: [
            { uid: 'u1', serial: 'Y14', name: '余烬', team: 'Y', coord: 'B3', hp: 110, hp_max: 110, mp: 42, mp_max: 50, san: 60, life_state: 'active', summon: false, representative: 'u1', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: {}, phase: 2, reaction_choices: ['dodge', 'counter'] },
            { uid: 'u2', serial: 'Y6', name: '雪人', team: 'Y', coord: 'C5', hp: 120, hp_max: 120, mp: 48, mp_max: 60, san: 60, life_state: 'active', summon: false, representative: 'u2', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge', 'block'] },
            { uid: 'e1', serial: 'Y12', name: '斯瑞提卡', team: 'X', coord: 'H4', hp: 130, hp_max: 130, mp: 55, mp_max: 60, san: 60, life_state: 'active', summon: false, representative: 'e1', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge', 'counter'] },
          ],
          initiative: [], turn: { uid: 'u1', controller: 'ai', skills: [] }, effects: [], graveyard: [], reaction: null, result: null,
        },
      };
      scene.roomState(structuredClone(__state), [], true);

      window.__pushSteps = steps => {
        const next = structuredClone(__state.snapshot);
        for (const s of steps) {
          const u = next.units.find(x => x.uid === s.uid);
          if (s.kind === 'move' && u) u.coord = s.coord;
          if (s.kind === 'resource' && u) u[s.resource] = s.after;
          if (s.kind === 'effect' && s.effect) next.effects.push(structuredClone(s.effect));
          if (s.kind === 'summon') next.units.push({ ...structuredClone(next.units[2]), uid: 's_xw', name: '玄武', coord: 'F5', summon: true, size: 2 });
        }
        __state.snapshot = next;
        __state.revision += 1;
        const ev = { id: __state.revision, kind: 'ai', output: '经典战斗高燃演出', time: Date.now(), snapshot: structuredClone(next), presentation: steps };
        __state.history = [ev];
        __state.latest_event = ev;
        scene.roomState(structuredClone(__state), [ev]);
      };
    });

    await runRealtimeLoop(page, 600);
    await page.evaluate(() => __pushSteps([
      { kind: 'move', uid: 'u1', origin: 'B3', coord: 'D4', path: ['B3', 'C3', 'D4'] },
      { kind: 'action', uid: 'u1', coord: 'D4', target: 'e1', target_coord: 'H4', action_id: 'a1', skill_id: 'Y14-S007', label: 'L型贯穿激光', ranged: true },
      { kind: 'impact', uid: 'u1', target: 'e1', coord: 'D4', target_coord: 'H4', action_id: 'a1', skill_id: 'Y14-S007', crit: true },
      { kind: 'resource', uid: 'e1', coord: 'H4', action_id: 'a1', resource: 'hp', before: 130, after: 72 },
    ]));
    await runRealtimeLoop(page, 2600);
    await page.screenshot({ path: path.join(outDir, 'preview_02_classic_ult.png') });

    await page.evaluate(() => __pushSteps([
      { kind: 'action', uid: 'u2', coord: 'C5', target: 'e1', target_coord: 'H4', action_id: 'a2', skill_id: 'Y6-S001', label: '制造雪带', ranged: true },
      { kind: 'effect', uid: 'u2', coord: 'C5', target_coord: 'G4', skill_id: 'Y6-S001', change: 'apply', radius: 2, effect: { type: 'zone', center: 'G4', radius: 2, spellName: '制造雪带' } },
      { kind: 'summon', uid: 'e1', target: 's_xw', coord: 'H4', target_coord: 'F5', skill_id: 'Y12-S004', label: '玄武', size: 2 },
    ]));
    await runRealtimeLoop(page, 3000);
    await page.screenshot({ path: path.join(outDir, 'preview_02_classic_summon.png') });

    assert.deepEqual(errors, []);
    await context.close();
    await page.video().saveAs(path.join(outDir, '02_classic_vfx_cutin.webm'));
  } finally {
    await context.close().catch(() => {});
  }
}

async function recordMelee(browser, bundleCode, portraits) {
  const { context, page, errors } = await createCanvasPage(browser, bundleCode, portraits);
  try {
    await page.evaluate(() => {
      window.scene = new DemoHarness.ClassicMeleeScene({
        stage,
        backToClassic() {},
        getAccountId: () => 'demo',
        setShareMeleeRoomCode() {},
      });
      scene.active = true;
      scene.view = 'battle';
      scene.loadChoices = async () => {};
      scene.catalog = [
        { serial: 'Y14', name: '余烬', emblem: 'meteor', color: '#d87ef0' },
        { serial: 'Y6', name: '雪人', emblem: 'snowflake', color: '#79d0f2' },
        { serial: 'Y12', name: '斯瑞提卡', emblem: 'star', color: '#a83b4e' },
        { serial: 'Y16', name: '罗杰', emblem: 'moon', color: '#84b7ff' },
        { serial: 'Y1', name: '炎焱', emblem: 'flame', color: '#ff7a45' },
      ];
      window.__renderScene = () => scene.render();
      window.__melee = {
        code: 'MELEE5T', name: '经典 5 队混战', local: true, host: 'p', me: 'p', revision: 0, running: true, speed: 1,
        controls: { m1: 'p', m2: 'ai', m3: 'ai', m4: 'ai', m5: 'ai' },
        members: [{ id: 'p', name: '星序演示官', ready: true, spectator: false }],
        classic: { started: true, side: 'Y' },
        classic_melee: {
          id: 'melee_demo_5t', kind: 'solo', local: true, account_id: 'demo',
          team_count: 5, team_size: 1, sandbox: true, started: true,
          notice: '混战规则：同队为友、其余存活队伍皆敌；全图群攻命中全场异队。',
          policies: {}, result: null, rewards: {},
          participants: {
            demo: { account_id: 'demo', sid: 'p', name: '星序演示官', team: 'Y', participated: true, ai_auto: false },
          },
          params: {
            teams: [
              { id: 'Y', name: '星辉队', serials: ['Y14'], owner_name: '星序演示官', is_ai: false },
              { id: 'X', name: '赤炎队', serials: ['Y6'], owner_name: 'AI·霜语', is_ai: true },
              { id: 'Z', name: '苍穹队', serials: ['Y12'], owner_name: 'AI·绯月', is_ai: true },
              { id: 'W', name: '翠影队', serials: ['Y16'], owner_name: 'AI·清岚', is_ai: true },
              { id: 'V', name: '紫霄队', serials: ['Y1'], owner_name: 'AI·知夏', is_ai: true },
            ],
            seed: 20261202,
            map_size: '12x10',
            name: '经典 5 队混战',
          },
        },
        history: [],
        snapshot: {
          state: { phase: 'active', round: 3 },
          map: { width: 12, height: 10, obstacles: {}, occupants: {} },
          teams: [
            { id: 'Y', name: '星辉队', short: '星', color: '#7aa2ff', bar_color: '#7aa2ff', zone_fill: 'rgba(122,162,255,0.14)', zone_stroke: '#7aa2ff', owner_name: '星序演示官', is_ai: false, alive: 1, total: 1, hp: 108, max_hp: 110, eliminated: false },
            { id: 'X', name: '赤炎队', short: '炎', color: '#fb7185', bar_color: '#fb7185', zone_fill: 'rgba(251,113,133,0.14)', zone_stroke: '#fb7185', owner_name: 'AI·霜语', is_ai: true, alive: 1, total: 1, hp: 112, max_hp: 120, eliminated: false },
            { id: 'Z', name: '苍穹队', short: '苍', color: '#fbbf24', bar_color: '#fbbf24', zone_fill: 'rgba(251,191,36,0.14)', zone_stroke: '#fbbf24', owner_name: 'AI·绯月', is_ai: true, alive: 1, total: 1, hp: 124, max_hp: 130, eliminated: false },
            { id: 'W', name: '翠影队', short: '翠', color: '#4ade80', bar_color: '#4ade80', zone_fill: 'rgba(74,222,128,0.14)', zone_stroke: '#4ade80', owner_name: 'AI·清岚', is_ai: true, alive: 1, total: 1, hp: 96, max_hp: 110, eliminated: false },
            { id: 'V', name: '紫霄队', short: '紫', color: '#c084fc', bar_color: '#c084fc', zone_fill: 'rgba(192,132,252,0.14)', zone_stroke: '#c084fc', owner_name: 'AI·知夏', is_ai: true, alive: 1, total: 1, hp: 92, max_hp: 100, eliminated: false },
          ],
          units: [
            { uid: 'm1', serial: 'Y14', name: '余烬', team: 'Y', coord: 'F2', hp: 108, hp_max: 110, mp: 40, mp_max: 50, san: 60, life_state: 'active', summon: false, representative: 'm1', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'p', actions: { main: 1, addi: 1 }, phase: 2, reaction_choices: ['dodge'] },
            { uid: 'm2', serial: 'Y6', name: '雪人', team: 'X', coord: 'J4', hp: 112, hp_max: 120, mp: 45, mp_max: 60, san: 60, life_state: 'active', summon: false, representative: 'm2', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge'] },
            { uid: 'm3', serial: 'Y12', name: '斯瑞提卡', team: 'Z', coord: 'I8', hp: 124, hp_max: 130, mp: 52, mp_max: 60, san: 60, life_state: 'active', summon: false, representative: 'm3', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge'] },
            { uid: 'm4', serial: 'Y16', name: '罗杰', team: 'W', coord: 'C8', hp: 96, hp_max: 110, mp: 36, mp_max: 50, san: 60, life_state: 'active', summon: false, representative: 'm4', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge'] },
            { uid: 'm5', serial: 'Y1', name: '炎焱', team: 'V', coord: 'B4', hp: 92, hp_max: 100, mp: 32, mp_max: 45, san: 60, life_state: 'active', summon: false, representative: 'm5', group_count: 1, statuses: [], buffs: [], inventory: [], controller: 'ai', actions: {}, phase: 1, reaction_choices: ['dodge'] },
          ],
          initiative: [], turn: { uid: 'm1', controller: 'p', skills: [] }, effects: [], graveyard: [], reaction: null, result: null,
        },
      };
      scene.applyBattleUpdate(structuredClone(__melee), []);

      window.__pushMelee = steps => {
        const next = structuredClone(__melee.snapshot);
        for (const s of steps) {
          const u = next.units.find(x => x.uid === s.uid);
          if (s.kind === 'move' && u) u.coord = s.coord;
          if (s.kind === 'resource' && u) u[s.resource] = s.after;
        }
        __melee.snapshot = next;
        __melee.revision += 1;
        const ev = { id: __melee.revision, kind: 'ai', output: '5 队混战跨阵营技能', time: Date.now(), snapshot: structuredClone(next), presentation: steps };
        __melee.history = [ev];
        __melee.latest_event = ev;
        scene.applyBattleUpdate(structuredClone(__melee), [ev]);
      };
    });

    await runRealtimeLoop(page, 900);
    await page.evaluate(() => __pushMelee([
      { kind: 'move', uid: 'm1', origin: 'F2', coord: 'F4', path: ['F2', 'F3', 'F4'] },
      { kind: 'action', uid: 'm1', coord: 'F4', target: 'm2', target_coord: 'J4', action_id: 'ma1', skill_id: 'Y14-S016', label: '极限技·凶斩', ranged: true },
      { kind: 'impact', uid: 'm1', target: 'm2', coord: 'F4', target_coord: 'J4', action_id: 'ma1', skill_id: 'Y14-S016', crit: true },
      { kind: 'resource', uid: 'm2', coord: 'J4', action_id: 'ma1', resource: 'hp', before: 112, after: 48 },
      { kind: 'impact', uid: 'm1', target: 'm3', coord: 'F4', target_coord: 'I8', action_id: 'ma1', skill_id: 'Y14-S016', crit: false },
      { kind: 'resource', uid: 'm3', coord: 'I8', action_id: 'ma1', resource: 'hp', before: 124, after: 82 },
    ]));
    await runRealtimeLoop(page, 3000);
    await page.screenshot({ path: path.join(outDir, 'preview_03_melee_5team.png') });

    await page.evaluate(() => __pushMelee([
      { kind: 'action', uid: 'm5', coord: 'B4', target: 'm4', target_coord: 'C8', action_id: 'ma2', skill_id: 'Y15-S006', label: '炎爆连击', ranged: true },
      { kind: 'impact', uid: 'm5', target: 'm4', coord: 'B4', target_coord: 'C8', action_id: 'ma2', skill_id: 'Y15-S006', crit: true },
      { kind: 'resource', uid: 'm4', coord: 'C8', action_id: 'ma2', resource: 'hp', before: 96, after: 34 },
    ]));
    await runRealtimeLoop(page, 2200);

    assert.deepEqual(errors, []);
    await context.close();
    await page.video().saveAs(path.join(outDir, '03_melee_5team_highlight.webm'));
  } finally {
    await context.close().catch(() => {});
  }
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const portraits = loadPortraitDataUrls();
  const bundleCode = buildBundle();
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    console.log('[1/3] 录制自走棋高光兜底视频...');
    await recordAutoChess(browser, bundleCode, portraits);
    console.log('[2/3] 录制经典模式特效与大招兜底视频...');
    await recordClassic(browser, bundleCode, portraits);
    console.log('[3/3] 录制 5 队经典混战兜底视频...');
    await recordMelee(browser, bundleCode, portraits);
    console.log(`\n全部 3 段兜底录屏已保存至: ${outDir}`);
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
