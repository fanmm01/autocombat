// Real browser Canvas showcase & visual audit for the upgraded WeChat Auto-Chess mode.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../..');
const requireFrontend = createRequire(path.join(root, 'frontend/package.json'));
const { chromium } = requireFrontend('playwright');
const esbuild = requireFrontend('esbuild');
const outDir = path.resolve(process.env.UI_TEST_ARTIFACTS || path.join(root, '.tmpwork/autochess-motion-v2'));

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const code = esbuild.buildSync({
    stdin: {
      contents: `
        export { Stage } from './minigame/src/rendering/ui';
        export { MatchScene } from './minigame/src/scenes/MatchScene';
        export { RoomScene } from './minigame/src/scenes/RoomScene';
      `,
      resolveDir: root,
    },
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'Showcase',
    write: false,
    alias: { '@shared': path.join(root, 'frontend/src') },
    define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;

  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.setContent('<style>body{margin:0;background:#0e1120}canvas{display:block}</style>');
    await page.evaluate(() => {
      window.wall = 1_700_000_000_000;
      Date.now = () => window.wall;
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
        createImage: () => ({}),
        getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
        getStorageSync: k => storage.get(k) || '',
        setStorageSync: (k, v) => storage.set(k, v),
        onTouchStart() {},
        onTouchMove() {},
        onTouchEnd() {},
        onTouchCancel() {},
        showModal() {},
        vibrateShort() {},
      };
    });
    await page.addScriptTag({ content: code });

    await page.evaluate(() => {
      const { Stage, MatchScene } = Showcase;
      window.stage = new Stage();
      stage.feedback.settings.quality = 'standard';
      stage.feedback.settings.shake = true;
      stage.feedback.settings.flash = true;

      const catalog = {
        ruleset: 'standard',
        units: [
          { serial: 'Y1', name: '焰绯', cost: 1, role: 'bruiser', traits: ['炎域', '武斗'], range: 1, emblem: 'flame', accent: '#ff7a45' },
          { serial: 'Y2', name: '流星', cost: 2, role: 'ranged', traits: ['炎域', '破空'], range: 4, emblem: 'meteor', accent: '#ff9642' },
          { serial: 'Y3', name: '重装号角', cost: 3, role: 'tank', traits: ['重盾', '武斗'], range: 1, emblem: 'horn', accent: '#62c4ff' },
          { serial: 'Y5', name: '血月蝠', cost: 4, role: 'assassin', traits: ['血月', '破空'], range: 2, emblem: 'bat', accent: '#ff527a' },
          { serial: 'Y16', name: '月羽', cost: 5, role: 'ranged', traits: ['星祈', '秘愈'], range: 5, emblem: 'bloodmoon', accent: '#b78cff' },
          { serial: 'Y19', name: '凤叶', cost: 5, role: 'ranged', traits: ['炎域', '星祈'], range: 4, emblem: 'phoenixleaf', accent: '#ff9a52' },
        ],
        synergies: [],
        augments: [],
        arenas: [],
        terrains: {},
        levels: {},
        pool_counts: {},
      };

      window.scene = new MatchScene({
        stage,
        getAccount: () => null,
        setAccount() {},
        getCatalog: () => catalog,
        backToLobby() {},
      });
      scene.scheduleCombatStep = () => {};

      window.stepFrame = (ms = 16) => {
        wall += ms;
        stage.beginFrame();
        scene.render();
        stage.endFrame();
      };

      window.baseMatch = () => ({
        id: 'showcase',
        motion_protocol: 1,
        shop_drag_protocol: 1,
        mode: 'ranked',
        ruleset: 'standard',
        arena_name: '星序星盘竞技场',
        arena_preset: 'autochess_standard',
        round_num: 8,
        prep_deadline: wall / 1000 + 24,
        phase: 'prep',
        watching_cid: 'p1',
        opponent_name: '炽羽·强袭者',
        lineup: null,
        winner_id: null,
        map: {
          width: 10,
          height: 7,
          terrain: { D2: 'wall', D5: 'wall', E3: 'leyline', F4: 'leyline', C4: 'cover', G3: 'cover' },
          deploy_cols: { Y: [0, 1, 2, 3], X: [6, 7, 8, 9] },
        },
        player: {
          id: 'p1',
          name: '星序棋手',
          hp: 76,
          max_hp: 100,
          gold: 38,
          level: 6,
          xp: 12,
          xp_to_next: 20,
          max_pop: 6,
          max_interest: 5,
          free_rerolls: 1,
          streak: 4,
          shop_locked: false,
          shop_revision: 5,
          shop: [
            { slot_index: 0, serial: 'Y2', name: '流星', cost: 2, role: 'ranged', traits: ['炎域', '破空'], tag: '', blurb: '', bought: false, hint: '可升2★' },
            { slot_index: 1, serial: 'Y5', name: '血月蝠', cost: 4, role: 'assassin', traits: ['血月', '破空'], tag: '', blurb: '', bought: false, hint: null },
            { slot_index: 2, serial: 'Y16', name: '月羽', cost: 5, role: 'ranged', traits: ['星祈', '秘愈'], tag: '', blurb: '', bought: false, hint: '5费核心' },
            { slot_index: 3, serial: 'Y1', name: '焰绯', cost: 1, role: 'bruiser', traits: ['炎域', '武斗'], tag: '', blurb: '', bought: false, hint: null },
            { slot_index: 4, serial: 'Y3', name: '重装号角', cost: 3, role: 'tank', traits: ['重盾', '武斗'], tag: '', blurb: '', bought: false, hint: null },
          ],
          board: [
            { id: 'b1', serial: 'Y1', name: '焰绯', cost: 1, role: 'bruiser', traits: ['炎域', '武斗'], range: 1, tag: '', star: 3, location: 'board', bench_idx: null, coord: 'C3', stance: 'aggressive' },
            { id: 'b2', serial: 'Y3', name: '重装号角', cost: 3, role: 'tank', traits: ['重盾', '武斗'], range: 1, tag: '', star: 2, location: 'board', bench_idx: null, coord: 'C4', stance: 'defensive' },
            { id: 'b3', serial: 'Y2', name: '流星', cost: 2, role: 'ranged', traits: ['炎域', '破空'], range: 4, tag: '', star: 1, location: 'board', bench_idx: null, coord: 'A2', stance: 'balanced' },
            { id: 'b4', serial: 'Y19', name: '凤叶', cost: 5, role: 'ranged', traits: ['炎域', '星祈'], range: 4, tag: '', star: 2, location: 'board', bench_idx: null, coord: 'A5', stance: 'aggressive' },
          ],
          bench: [
            { id: 'k1', serial: 'Y2', name: '流星', cost: 2, role: 'ranged', traits: ['炎域', '破空'], range: 4, tag: '', star: 1, location: 'bench', bench_idx: 0, coord: null, stance: 'balanced' },
            { id: 'k2', serial: 'Y5', name: '血月蝠', cost: 4, role: 'assassin', traits: ['血月', '破空'], range: 2, tag: '', star: 2, location: 'bench', bench_idx: 1, coord: null, stance: 'aggressive' },
          ],
          bench_capacity: 6,
          synergies: [
            { id: '炎域', name: '炎域', icon: '🔥', count: 3, next_tier: 4, max_tier: 4, active_tier: { count: 2, label: '+12%' }, desc: '' },
            { id: '武斗', name: '武斗', icon: '⚔️', count: 2, next_tier: 4, max_tier: 4, active_tier: { count: 2, label: '+7' }, desc: '' },
            { id: '重盾', name: '重盾', icon: '🛡️', count: 1, next_tier: 2, max_tier: 4, active_tier: null, desc: '' },
            { id: '星祈', name: '星祈', icon: '✨', count: 1, next_tier: 2, max_tier: 4, active_tier: null, desc: '' },
          ],
          augments: [],
          pending_augments: [],
          placement: null,
        },
        commanders: [
          { id: 'p2', name: '星陨策士', is_human: false, hp: 88, max_hp: 100, gold: 30, level: 6, xp: 0, xp_to_next: 20, max_pop: 6, board_count: 6, streak: 2, wins: 5, losses: 2, eliminated: false, placement: null, augments: [], synergies: [] },
          { id: 'p1', name: '星序棋手', is_human: true, hp: 76, max_hp: 100, gold: 38, level: 6, xp: 12, xp_to_next: 20, max_pop: 6, board_count: 4, streak: 4, wins: 5, losses: 2, eliminated: false, placement: null, augments: [], synergies: [] },
          { id: 'p3', name: '炽羽·强袭者', is_human: false, hp: 52, max_hp: 100, gold: 18, level: 6, xp: 0, xp_to_next: 20, max_pop: 6, board_count: 6, streak: -2, wins: 3, losses: 4, eliminated: false, placement: null, augments: [], synergies: [] },
          { id: 'p4', name: '寒霜守望', is_human: false, hp: 0, max_hp: 100, gold: 0, level: 5, xp: 0, xp_to_next: 12, max_pop: 5, board_count: 0, streak: -4, wins: 1, losses: 6, eliminated: true, placement: 4, augments: [], synergies: [] },
        ],
        combat_frames: [],
        live_snapshot: null,
        last_round_report: null,
        logs: [],
        pool_remaining: 42,
      });
    });

    // 1. Prep + Drag Range Preview + Synergy Resonance
    await page.evaluate(() => {
      const m = baseMatch();
      scene.onEnter(m);
      for (let i = 0; i < 18; i += 1) stepFrame(20);
      // Select & drag unit b4 over B3 to show range preview, magnetic ghost, and sell/cancel zones
      const g = scene.boardGeometry;
      const b4 = m.player.board[3];
      scene.dragHandlers(b4).onDragStart(g.gx + g.cell * 0.5, g.gy + g.cell * 4.5);
      scene.dragHandlers(b4).onDragMove(g.gx + g.cell * 2.5, g.gy + g.cell * 2.5);
      stepFrame(16);
      stepFrame(16);
    });
    await page.screenshot({ path: path.join(outDir, '01-prep-drag-range.png') });

    // 2. 3-Star Merge Celebration mid-burst
    await page.evaluate(() => {
      scene.drag = null;
      const m = baseMatch();
      scene.onEnter(m);
      for (let i = 0; i < 15; i += 1) stepFrame(20);
      const keeper = m.player.board[0];
      const s1 = m.player.bench[0];
      const s2 = m.player.bench[1];
      scene.actionFeedback('buy', [
        { type: 'merge', serial: 'Y1', to_star: 3, sources: [keeper, s1, s2], target: keeper },
      ]);
      for (let i = 0; i < 24; i += 1) stepFrame(18); // ~432ms right into 3-star starburst & ribbon
    });
    await page.screenshot({ path: path.join(outDir, '02-merge-3star.png') });

    // 3. Augment Tarot Selection Modal
    await page.evaluate(() => {
      const m = baseMatch();
      m.player.pending_augments = [
        { id: 'aug_econ', name: '星辉投资', tier: '经济', desc: '立即获得 8 金币，且你的利息上限由 +5 提升至 +7。' },
        { id: 'aug_execute', name: '绝地斩魄', tier: '输出', desc: '全队对体力低于 50% 的敌人伤害 +20%，低于 30% 时再 +20%。' },
        { id: 'aug_summon', name: '英灵统御', tier: '召唤', desc: '我方所有召唤物体力×1.35，攻击技能命中 +12。' },
      ];
      scene.onEnter(m);
      for (let i = 0; i < 25; i += 1) stepFrame(18);
    });
    await page.screenshot({ path: path.join(outDir, '03-augment-modal.png') });

    // 4. Combat Dual-Glow VFX + Overtime + Actor Spotlight + MP Bar + Skill Pill + Crit Popup
    await page.evaluate(() => {
      const m = baseMatch();
      m.phase = 'combat';
      const snap0 = {
        round: 15,
        overtime_start_round: 15,
        width: 10,
        height: 7,
        terrain: m.map.terrain,
        deploy_cols: m.map.deploy_cols,
        sunset_anchors: [{ uid: 'y4', coord: 'F4', skill_id: 'Y19-S004' }],
        zones: [{ center: 'E3', radius: 1, name: '星序领域', team: 'Y' }],
        units: [
          { uid: 'y1', serial: 'Y1', name: '焰绯', team: 'Y', coord: 'D3', hp: 140, max_hp: 160, mp: 18, max_mp: 24, star: 3, shield: 24, flying: false, dying: false, is_summon: false, coord_history: [] },
          { uid: 'y2', serial: 'Y19', name: '凤叶', team: 'Y', coord: 'B5', hp: 110, max_hp: 120, mp: 28, max_mp: 30, star: 2, shield: 0, flying: false, dying: false, is_summon: false, coord_history: [] },
          { uid: 'x1', serial: 'Y5', name: '血月蝠', team: 'X', coord: 'G3', hp: 120, max_hp: 150, mp: 20, max_mp: 26, star: 2, shield: 15, flying: true, dying: false, is_summon: false, coord_history: [] },
          { uid: 'x2', serial: 'Y3', name: '重装号角', team: 'X', coord: 'F3', hp: 90, max_hp: 180, mp: 12, max_mp: 20, star: 2, shield: 0, flying: false, dying: true, is_summon: false, coord_history: [] },
        ],
      };
      const snap1 = structuredClone(snap0);
      snap1.units[2].hp = 55;
      snap1.units[3].hp = 38;
      m.live_snapshot = snap0;
      m.combat_frames = [{ seq: 0, round: 15, actor_uid: 'y2', actor_name: '凤叶', team: 'Y', cmd: '', reason: '', lines: ['开战'], snapshot: snap0 }];
      scene.onEnter(m);
      scene.phaseAt = wall - 1000;
      stepFrame(16);
      const frame1 = {
        seq: 1,
        round: 15,
        actor_uid: 'y2',
        actor_name: '凤叶',
        team: 'Y',
        cmd: '',
        reason: '施放夕阳终爆',
        lines: ['凤叶施放「夕阳燃尽」重创敌阵！'],
        snapshot: snap1,
        presentation: [
          { kind: 'action', order: 0, uid: 'y2', coord: 'B5', target: 'x1', target_coord: 'G3', action_id: 'a1', skill_id: 'Y19-S004', label: '夕阳燃尽', ranged: true },
          { kind: 'roll', order: 1, uid: 'y2', coord: 'B5', target: 'x1', target_coord: 'G3', action_id: 'a1', skill_id: 'Y19-S004', ranged: true },
          { kind: 'impact', order: 2, uid: 'y2', target: 'x1', coord: 'B5', target_coord: 'G3', action_id: 'a1', skill_id: 'Y19-S004', crit: true },
          { kind: 'resource', order: 3, uid: 'x1', coord: 'G3', action_id: 'a1', resource: 'hp', before: 120, after: 55 },
          { kind: 'reaction', order: 4, uid: 'x2', coord: 'F3', choice: 'block', outcome: '成功' },
          { kind: 'impact', order: 5, uid: 'y2', target: 'x2', coord: 'B5', target_coord: 'F3', action_id: 'a1', skill_id: 'Y19-S004', crit: false },
          { kind: 'resource', order: 6, uid: 'x2', coord: 'F3', action_id: 'a1', resource: 'hp', before: 90, after: 38 },
        ],
      };
      scene.applyMatchUpdate({ ...m, combat_frames: [m.combat_frames[0], frame1], live_snapshot: snap1 });
      for (let i = 0; i < 19; i += 1) stepFrame(18);
    });
    await page.screenshot({ path: path.join(outDir, '04-combat-dual-glow-overtime.png') });

    // 5. Round Result Modal (MVP emblem + shimmer + animated bars)
    await page.evaluate(() => {
      const m = baseMatch();
      m.phase = 'round_result';
      m.round_result_deadline = wall / 1000 + 12;
      m.last_round_report = {
        round: 8,
        opponent_name: '炽羽·强袭者',
        won: true,
        battle_rounds: 6,
        timeout: false,
        hp_damage: 14,
        mvp: { uid: 'y2', name: '凤叶', serial: 'Y19', team: 'Y', dmg_dealt: 248, dmg_taken: 42, heal_done: 30, shield_absorbed: 0, tiles_moved: 2, kills: 3, alive: true },
        telemetry: [
          { uid: 'y2', name: '凤叶', serial: 'Y19', team: 'Y', dmg_dealt: 248, dmg_taken: 42, heal_done: 30, shield_absorbed: 0, tiles_moved: 2, kills: 3, alive: true },
          { uid: 'y1', name: '焰绯', serial: 'Y1', team: 'Y', dmg_dealt: 175, dmg_taken: 132, heal_done: 18, shield_absorbed: 24, tiles_moved: 4, kills: 1, alive: true },
          { uid: 'x1', name: '血月蝠', serial: 'Y5', team: 'X', dmg_dealt: 142, dmg_taken: 150, heal_done: 45, shield_absorbed: 15, tiles_moved: 5, kills: 1, alive: false },
          { uid: 'y3', name: '重装号角', serial: 'Y3', team: 'Y', dmg_dealt: 88, dmg_taken: 210, heal_done: 0, shield_absorbed: 40, tiles_moved: 2, kills: 0, alive: true },
        ],
      };
      scene.onEnter(m);
      for (let i = 0; i < 36; i += 1) stepFrame(18);
    });
    await page.screenshot({ path: path.join(outDir, '05-round-result-mvp.png') });

    // 6. Champion Finished + Ranked Promotion Modal
    await page.evaluate(() => {
      const m = baseMatch();
      m.phase = 'finished';
      m.winner_id = 'p1';
      m.player.placement = 1;
      m.ranked_settlement = {
        match_id: 'showcase',
        placement: 1,
        won: true,
        old_lp: 88,
        new_lp: 124,
        base_delta: 30,
        streak_bonus: 6,
        net_delta: 36,
        win_streak: 3,
        old_rank: { total_lp: 88, tier_id: 'silver', tier_name: '白银', tier_color: '#b2bfd4', division_index: 0, division_label: 'I', full_label: '白银 I', division_lp: 88, next_division_lp: 100, king_level: null, silver_floor_unlocked: true },
        new_rank: { total_lp: 124, tier_id: 'gold', tier_name: '黄金', tier_color: '#f2c15a', division_index: 2, division_label: 'III', full_label: '黄金 III', division_lp: 24, next_division_lp: 100, king_level: null, silver_floor_unlocked: true },
        promoted: true,
        demoted: false,
        tier_changed: true,
        silver_floor_triggered: false,
        shield_card_used: false,
        shield_card_earned: 0,
        shield_cards_after: 2,
        coins_earned: 45,
        coins_after: 320,
      };
      scene.onEnter(m);
      for (let i = 0; i < 42; i += 1) stepFrame(18);
    });
    await page.screenshot({ path: path.join(outDir, '06-champion-ranked-promotion.png') });

    assert.deepEqual(errors, []);
    await context.close();
    await page.video().saveAs(path.join(outDir, 'autochess-showcase.webm'));
    console.log(`Showcase screenshots & video saved to: ${outDir}`);
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
