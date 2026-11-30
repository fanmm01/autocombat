// Real browser Canvas rendering of the native scene; wx/network/audio are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../..');
const requireFrontend = createRequire(path.join(root, 'frontend/package.json'));
const { chromium } = requireFrontend('playwright');
const esbuild = requireFrontend('esbuild');
const artifacts = path.resolve(process.env.UI_TEST_ARTIFACTS || path.join(root, '.tmpwork/motion-validation'));

(async () => {
  fs.mkdirSync(artifacts, { recursive: true });
  const code = esbuild.buildSync({
    stdin: { contents: "export { Stage } from './minigame/src/rendering/ui'; export { MatchScene } from './minigame/src/scenes/MatchScene';", resolveDir: root },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'MotionHarness', write: false,
    alias: { '@shared': path.join(root, 'frontend/src') }, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  const checks = [];
  try {
    for (const scenario of ['path-flight', 'elements', 'health-shield', 'merge-drag-sell', 'round-ranked']) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 },
        recordVideo: { dir: artifacts, size: { width: 1280, height: 720 } } });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.setContent('<style>body{margin:0;background:#0e1120}canvas{display:block}</style>');
        await page.evaluate(() => {
          const storage = new Map(); let first = true;
          window.wx = {
            createCanvas() { const canvas = document.createElement('canvas'); if (first) { first = false; document.body.appendChild(canvas); } return canvas; },
            createImage: () => ({}), getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
            getStorageSync: key => storage.get(key) || '', setStorageSync: (key, value) => storage.set(key, value),
            onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {}, showModal() {},
          };
        });
        await page.addScriptTag({ content: code });
        await page.evaluate(() => {
          const { Stage, MatchScene } = MotionHarness;
          window.stage = new Stage();
          window.scene = new MatchScene({ stage, getAccount: () => null, setAccount() {}, getCatalog: () => null, backToLobby() {} });
          scene.scheduleCombatStep = () => {};
          window.owned = (id, location = 'board', slot = 0) => ({ id, serial: 'Y1', name: '验收棋子', cost: 1,
            role: 'tank', traits: [], range: 1, tag: '', star: 1, location, bench_idx: location === 'bench' ? slot : null,
            coord: location === 'board' ? 'A1' : null, stance: 'balanced' });
          window.fixture = () => ({ id: 'canvas-fixture', motion_protocol: 1, mode: 'lobby4', ruleset: 'standard', arena_name: 'Canvas 自动验收',
            arena_preset: 'test', round_num: 1, phase: 'prep', watching_cid: 'p', lineup: null, prep_deadline: 0,
            winner_id: null, combat_frames: [], live_snapshot: null, map: { width: 10, height: 7, terrain: { D3: 'wall' }, deploy_cols: { Y: [0, 1, 2], X: [7, 8, 9] } },
            player: { id: 'p', name: '测试棋手', hp: 100, max_hp: 100, gold: 20, level: 3, xp: 0, xp_to_next: 4, max_pop: 3,
              max_interest: 5, free_rerolls: 0, streak: 0, shop_locked: false, shop: [null, null, null, null, null],
              board: [owned('keeper')], bench: [], bench_capacity: 6, synergies: [], augments: [], pending_augments: [], placement: null },
            commanders: [], last_round_report: null, logs: [], pool_remaining: 20 });
          window.observed = [];
          window.render = () => { stage.beginFrame(); scene.render(); stage.endFrame();
            const seq = scene.playback.frame?.seq;
            if (seq > 0 && observed.at(-1) !== seq) observed.push(seq);
          };
          window.running = true;
          const tick = () => { if (!running) return; render(); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
          window.combat = (scenario, ruleset, speed) => {
            scene.onLeave(); const m = fixture(); m.phase = 'combat'; m.ruleset = ruleset;
            const u = (uid, team, coord) => ({ uid, serial: 'Y1', name: team === 'Y' ? '星序先锋' : '测试敌军', team, coord,
              hp: 100, max_hp: 100, mp: 0, shield: 0, flying: false, dying: false, is_summon: false, coord_history: [] });
            let snapshot = { round: 1, width: 10, height: 7, terrain: m.map.terrain, deploy_cols: m.map.deploy_cols,
              overtime_start_round: 15, units: [u('actor', 'Y', 'B2'), u('target', 'X', 'H2')] };
            const frame = (seq, snapshot, events = []) => ({ seq, round: 1, actor_uid: 'actor', actor_name: '星序先锋', team: 'Y',
              cmd: '', reason: `${ruleset} ${speed}× · ${scenario}`, lines: [], snapshot, vfx_events: events });
            m.live_snapshot = snapshot; m.combat_frames = [frame(0, snapshot)]; scene.onEnter(m); scene.phaseAt = 0; scene.combatSpeed = speed;
            const frames = [m.combat_frames[0]];
            const kinds = scenario === 'elements' ? ['fire', 'frost', 'star', 'blood', 'heal', 'summon', 'slash', 'lightning', 'shadow', 'arcane', 'shield'] :
              scenario === 'path-flight' ? ['walk', 'fly', 'blink'] : ['shield', 'dmg', 'heal', 'death', 'revive'];
            for (const [i, kind] of kinds.entries()) {
              const next = structuredClone(snapshot), actor = next.units[0], target = next.units[1]; let events;
              if (scenario === 'path-flight') {
                const path = kind === 'walk' ? ['B2', 'B3', 'C3'] : kind === 'fly' ? ['C3', 'F3'] : ['F3', 'B2'];
                actor.coord = path.at(-1); actor.flying = kind === 'fly';
                events = [{ type: 'move', uid: actor.uid, path, flying: actor.flying, move_kind: kind, from_coord: path[0], to_coords: [actor.coord] }];
              } else {
                target.hp = scenario === 'elements' ? 100 - (i + 1) * 3 : [100, 40, 75, 0, 50][i];
                target.shield = scenario === 'elements' ? 0 : [40, 10, 10, 0, 0][i];
                events = [{ type: 'action', actor_uid: actor.uid, from_coord: actor.coord, target_uids: [target.uid], to_coords: [target.coord],
                  delivery: 'projectile', vfx_kind: scenario === 'elements' ? kind : kind === 'shield' ? 'shield' : kind === 'heal' || kind === 'revive' ? 'heal' : 'fire',
                  skill_name: scenario === 'elements' ? '多元素试演' : '生命与护盾',
                  popups: [{ uid: target.uid, coord: target.coord, kind: kind === 'heal' || kind === 'revive' ? 'heal' : kind === 'shield' ? 'shield' : 'dmg', text: kind }] }];
              }
              frames.push(frame(i + 1, next, events)); snapshot = next;
            }
            observed.length = 0; scene.applyMatchUpdate({ ...m, combat_frames: frames, live_snapshot: snapshot });
            return kinds.length;
          };
        });
        if (['path-flight', 'elements', 'health-shield'].includes(scenario)) {
          for (const ruleset of ['standard', 'half_hs']) for (const speed of [1, 2, 4]) {
            const count = await page.evaluate(({ scenario, ruleset, speed }) => combat(scenario, ruleset, speed), { scenario, ruleset, speed });
            await page.waitForFunction(() => scene.playback.pending === 0, null, { timeout: 15000 });
            const result = await page.evaluate(() => ({ observed, seq: scene.playback.playedSeq, particles: scene.vfx.particles.active }));
            assert.deepEqual(result.observed, Array.from({ length: count }, (_, i) => i + 1)); assert.equal(result.seq, count); assert.ok(result.particles <= 160);
            checks.push({ scenario, ruleset, speed, frames: count });
          }
        } else if (scenario === 'merge-drag-sell') {
          await page.evaluate(() => {
            const m = fixture(), keeper = m.player.board[0], sources = [owned('a', 'bench', 0), owned('b', 'bench', 1), owned('c', 'bench', 2), owned('d', 'bench', 3)];
            m.player.bench = sources; scene.onEnter(m); render();
            const next = structuredClone(m); next.player.board[0].star = 3; next.player.bench = []; scene.applyMatchUpdate(next);
            scene.actionFeedback('buy', [
              { type: 'merge', serial: 'Y1', to_star: 2, sources: [keeper, sources[0], sources[1]], target: keeper },
              { type: 'merge', serial: 'Y1', to_star: 3, sources: [keeper, sources[2], sources[3]], target: keeper },
            ]);
          });
          await page.waitForFunction(() => !scene.uiMotion.hidden('keeper', Date.now()));
          await page.evaluate(() => {
            window.drops = []; scene.dispatchAction = async (action, payload) => {
              drops.push(action); const next = structuredClone(scene.authoritativeMatch);
              if (action === 'sell') { next.player.board = []; next.player.gold += 6; }
              scene.applyMatchUpdate(next); scene.drag = null;
            };
            scene.dragHandlers(scene.authoritativeMatch.player.board[0]).onDragStart(390, 180);
            scene.dragHandlers(scene.authoritativeMatch.player.board[0]).onDragMove(720, 645);
          });
          await page.screenshot({ path: path.join(artifacts, `${scenario}-drag.png`) });
          await page.evaluate(() => scene.dropUnit(720, 645));
          assert.deepEqual(await page.evaluate(() => drops), ['sell']);
          assert.equal(await page.evaluate(() => scene.authoritativeMatch.player.board.length), 0);
          checks.push({ scenario, checks: ['two ordered merges', 'waiting sources', 'sell drop'] });
        } else {
          await page.evaluate(() => {
            const m = fixture(); scene.onEnter(m);
            scene.applyMatchUpdate({ ...m, phase: 'round_result', round_result_deadline: Date.now() / 1000 + 30,
              last_round_report: { round: 1, opponent_name: '测试对手', won: true, battle_rounds: 3, timeout: false, hp_damage: 0, mvp: null,
                telemetry: [{ name: '星序先锋', team: 'Y', dmg_dealt: 80, dmg_taken: 25, heal_done: 10 }] } });
          });
          await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 650)));
          await page.screenshot({ path: path.join(artifacts, 'round-result.png') });
          await page.evaluate(async () => {
            const m = scene.authoritativeMatch;
            scene.applyMatchUpdate({ ...m, phase: 'finished', winner_id: 'p', player: { ...m.player, placement: 1 },
              ranked_settlement: { new_rank: { tier_id: 'silver', full_label: '白银 I' }, new_lp: 120, net_delta: 20,
                coins_earned: 15, coins_after: 50, shield_cards_after: 1, promoted: true } });
            await new Promise(resolve => setTimeout(resolve, 650));
          });
          checks.push({ scenario, checks: ['round result', 'ranked promotion'] });
        }
        await page.screenshot({ path: path.join(artifacts, `${scenario}.png`) });
        assert.deepEqual(errors, []);
      } finally {
        await page.evaluate(() => { window.running = false; window.scene?.onLeave(); }).catch(() => {});
        await context.close();
        await page.video().saveAs(path.join(artifacts, `${scenario}.webm`));
      }
      console.log(`Canvas scenario passed: ${scenario}`);
    }
    fs.writeFileSync(path.join(artifacts, 'minigame-motion-report.json'), JSON.stringify({
      environment: 'headless Edge, browser Canvas with wx fixtures; no device performance claim', checks,
    }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
