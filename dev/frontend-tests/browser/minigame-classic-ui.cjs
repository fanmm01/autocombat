const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../..');
const requireFrontend = createRequire(path.join(root, 'frontend/package.json'));
const { chromium } = requireFrontend('playwright');
const esbuild = requireFrontend('esbuild');
const artifacts = path.resolve(process.env.UI_TEST_ARTIFACTS || path.join(root, '.tmpwork/classic-ui-validation'));

(async () => {
  fs.mkdirSync(artifacts, { recursive: true });
  const code = esbuild.buildSync({ stdin: { contents: `export { Stage } from './minigame/src/rendering/ui'; export { ClassicScene } from './minigame/src/scenes/ClassicScene';`, resolveDir: root },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'Harness', write: false,
    alias: { '@shared': path.join(root, 'frontend/src') }, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<style>body{margin:0;background:#0e1120}canvas{display:block}</style>');
    await page.evaluate(() => {
      window.handlers = {}; window.storage = new Map(); let first = true;
      window.wx = { createCanvas() { const c = document.createElement('canvas'); if (first) { first = false; document.body.appendChild(c); } return c; },
        createImage: () => ({}), getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
        getStorageSync: key => storage.get(key) ?? '', setStorageSync: (key, value) => storage.set(key, value),
        onTouchStart: fn => handlers.start = fn, onTouchMove: fn => handlers.move = fn, onTouchEnd: fn => handlers.end = fn, onTouchCancel() {}, showModal() {} };
    });
    await page.addScriptTag({ content: code });
    await page.evaluate(() => {
      window.stage = new Harness.Stage(); window.scene = new Harness.ClassicScene(stage, () => {}, () => 'fixture');
      scene.active = true; scene.poller.start = () => {};
      const names = ['星焰先锋', '霜月守卫', '晨曦使者', '夜幕游侠', '虹光术士', '蔷薇骑士', '银翼', '花见', '苍叶', '夕照', '月咏', '影刃', '星海', '晴空', '暮光', '寒星', '潮汐', '流萤'];
      window.catalog = names.map((name, i) => ({ serial: `Y${i + 1}`, name, role: i % 2 ? '远程 · 法术' : '近战 · 先锋',
        color: ['#f3a06b', '#89d6f5', '#d2a2f7', '#83deae'][i % 4], emblem: ['star', 'moon', 'flower', 'shield'][i % 4],
        attrs: {}, spells: [], traits: [], skills: [], passives: [], basic: '', portrait: '', avatar: '' }));
      scene.catalog = catalog; window.profile = { coins: 400, unlocked: names.map((_, i) => `Y${i + 1}`), starters: [], prices: {} }; scene.profile = profile;
      window.render = () => { stage.beginFrame(); scene.render(); stage.endFrame(); };
      window.touch = (x, y) => ({ changedTouches: [{ identifier: 1, clientX: x, clientY: y }], touches: [{ identifier: 1, clientX: x, clientY: y }] });
      window.tournament = { id: 'tour', classic: { account_id: 'fixture', claimed: false, sandbox: true, placement: 1 }, speed: 2, phase: 'regular', status: 'paused', format: '1v1',
        teams: names.map((_, i) => [`Y${i + 1}`]), standings: names.map((_, id) => ({ id, points: (18 - id) * 1.5, wins: 12 - Math.floor(id / 2), battles: 16 })),
        completed: 144, schedule: Array(144).fill({}), results: [], series: [], revision: 1, message: '常规赛战绩 · 上下滑动查看全部队伍' };
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'roster-horizontal.png') });
    const roster = await page.evaluate(() => {
      handlers.start(touch(600, 360));
      for (const x of [400, 200, 80]) { handlers.move(touch(x, 360)); render(); }
      handlers.end(touch(80, 360));
      const swiped = scene.rosterOffset, before = [...scene.teams.Y];
      handlers.start(touch(150, 350)); handlers.end(touch(150, 350)); render();
      return { swiped, before, selected: scene.teams.Y };
    });
    assert.equal(roster.swiped, 520); assert.deepEqual(roster.before, []); assert.deepEqual(roster.selected, ['Y4']);
    await page.screenshot({ path: path.join(artifacts, 'roster-selected.png') });
    await page.evaluate(() => { scene.tournament = tournament; scene.view = 'tournament'; render(); });
    await page.screenshot({ path: path.join(artifacts, 'standings-top.png') });
    const standings = await page.evaluate(() => {
      handlers.start(touch(600, 550)); handlers.move(touch(600, 450)); render();
      const first = scene.scroll; handlers.move(touch(600, 350)); render(); const second = scene.scroll;
      handlers.move(touch(600, -500)); render(); handlers.end(touch(600, -500));
      return { first, second, end: scene.scroll };
    });
    assert.deepEqual(standings, { first: 100, second: 200, end: 529 });
    await page.screenshot({ path: path.join(artifacts, 'standings-bottom.png') });
    await page.evaluate(() => {
      window.requests = [];
      const replies = { '/api/ui/classic/profile': profile, '/api/ui/catalog': { characters: catalog, summon_templates: {}, item_templates: {} },
        '/api/ui/classic/matches': { matches: [{ id: 'older', updated_at: 10 }] }, '/api/ui/tournaments': { tournaments: [{ ...tournament, updated_at: 20 }] },
        '/api/ui/settings': {}, '/api/ui/tournaments/tour': tournament };
      wx.cloud = { init() {}, callContainer(options) { requests.push({ path: options.path, method: options.method });
        queueMicrotask(() => options.success({ statusCode: 200, data: replies[options.path] })); } };
      scene.onLeave(); scene.onEnter();
    });
    await page.waitForFunction(() => scene.view === 'tournament' && !scene.busy);
    const restored = await page.evaluate(() => ({ view: scene.view, id: scene.tournament.id, requests,
      stored: storage.get('classic-recent-save-v1/fixture') }));
    assert.equal(restored.id, 'tour'); assert.ok(restored.requests.every(r => r.method === 'GET'));
    assert.equal(restored.stored.kind, 'tournament');
    await page.evaluate(() => render());
    await page.screenshot({ path: path.join(artifacts, 'auto-restored-tournament.png') });
    await page.evaluate(() => {
      scene.tournament = { ...scene.tournament, status: 'running' };
      wx.cloud.callContainer = options => {
        requests.push({ path: options.path, method: options.method, data: options.data });
        const updated = { ...scene.tournament, revision: scene.tournament.revision + 1,
          ...(options.data.op === 'speed' ? { speed: options.data.speed } : { status: 'running', operation: options.data.op }) };
        queueMicrotask(() => options.success({ statusCode: 200, data: updated }));
      };
      render(); handlers.start(touch(984, 201)); handlers.end(touch(984, 201));
    });
    await page.waitForFunction(() => scene.tournament.speed === 4 && !scene.busy);
    await page.evaluate(() => render());
    await page.screenshot({ path: path.join(artifacts, 'tournament-speed-4x.png') });
    await page.evaluate(() => {
      scene.tournament = { ...scene.tournament, phase: 'playoffs', status: 'paused' }; scene.series = 'qf';
      render(); handlers.start(touch(1120, 201)); handlers.end(touch(1120, 201)); render();
    });
    assert.equal(await page.evaluate(() => scene.tournamentSimulationMode), 'turn');
    await page.screenshot({ path: path.join(artifacts, 'tournament-turn-mode.png') });
    await page.evaluate(() => { handlers.start(touch(300, 650)); handlers.end(touch(300, 650)); });
    await page.waitForFunction(() => scene.tournament.operation === 'turn_game' && !scene.busy);
    const speedControls = await page.evaluate(() => ({ speed: scene.tournament.speed, operation: scene.tournament.operation,
      posted: requests.filter(request => request.method === 'POST').map(request => request.data) }));
    assert.equal(speedControls.speed, 4); assert.equal(speedControls.posted[0].op, 'speed');
    assert.equal(speedControls.posted[0].speed, 4); assert.equal(speedControls.posted[1].op, 'turn_game');

    // Upgraded tournament UI visual verification captures
    await page.evaluate(() => {
      scene.tournament = {
        ...tournament,
        completed: 96,
        schedule: Array(144).fill({}),
        playoff: { format: 'playin12', draw: 'weighted', display: 'graph', reset_final: false, round_bo: {} },
        classic: { account_id: 'fixture', claimed: false, sandbox: false, placement: null },
      };
      scene.tournamentTab = '排名';
      scene.scroll = 0;
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'tournament-standings-upgraded.png') });

    await page.evaluate(() => {
      scene.tournament = {
        ...tournament,
        phase: 'playoffs',
        playoff: { format: 'groups16', draw: 'tiered', display: 'graph', reset_final: false, round_bo: {} },
        group_tables: [
          { id: 'A', complete: true, rows: [
            { id: 0, wins: 5, played: 6, game_wins: 16, game_losses: 5 },
            { id: 1, wins: 4, played: 6, game_wins: 13, game_losses: 9 },
            { id: 2, wins: 2, played: 6, game_wins: 8, game_losses: 13 },
            { id: 3, wins: 1, played: 6, game_wins: 5, game_losses: 15 },
          ] },
          { id: 'B', complete: false, rows: [
            { id: 4, wins: 3, played: 4, game_wins: 10, game_losses: 4 },
            { id: 5, wins: 3, played: 4, game_wins: 9, game_losses: 6 },
            { id: 6, wins: 1, played: 4, game_wins: 5, game_losses: 9 },
            { id: 7, wins: 1, played: 4, game_wins: 4, game_losses: 9 },
          ] },
        ],
      };
      scene.tournamentTab = '小组';
      scene.scroll = 0;
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'tournament-groups.png') });

    await page.evaluate(() => {
      scene.tournament = {
        ...tournament,
        phase: 'playoffs',
        playoff: { format: 'double16', draw: 'tiered', display: 'graph', reset_final: true, round_bo: {} },
        classic: { account_id: 'fixture', claimed: false, sandbox: false, placement: null },
        group_tables: [],
        series: [
          { id: 'U1-1', stage: '胜者组第 1 轮', a: 0, b: 7, team_a: 0, team_b: 7, best_of: 5, score: [3, 1], winner: 0, loser: 7, games: [{ match: { a: 0, b: 7 }, result: { winner: 'Y', rounds: 9 }, replay_id: 'r1' }] },
          { id: 'U1-2', stage: '胜者组第 1 轮', a: 1, b: 6, team_a: 1, team_b: 6, best_of: 5, score: [3, 2], winner: 1, loser: 6, games: [] },
          { id: 'U1-3', stage: '胜者组第 1 轮', a: 2, b: 5, team_a: 2, team_b: 5, best_of: 5, score: [1, 3], winner: 5, loser: 2, games: [] },
          { id: 'U2-1', stage: '胜者组半决赛', a: 'W:U1-1', b: 'W:U1-2', team_a: 0, team_b: 1, best_of: 7, score: [2, 1], winner: null, loser: null, games: [{ match: { a: 0, b: 1 }, result: { winner: 'Y', rounds: 12 }, replay_id: 'r2' }] },
          { id: 'L1-1', stage: '败者组第 1 轮', a: 'L:U1-1', b: 'L:U1-2', team_a: 7, team_b: 6, best_of: 5, score: [0, 0], winner: null, loser: null, games: [] },
          { id: 'FINAL', stage: '总决赛', a: 'W:U2-1', b: 'W:L1-1', team_a: null, team_b: null, best_of: 7, score: [0, 0], winner: null, loser: null, games: [] },
        ],
      };
      scene.tournamentTab = '赛图';
      scene.series = 'U2-1';
      scene.bracketOffset = 0;
      scene.scroll = 0;
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'tournament-bracket-upgraded.png') });

    await page.evaluate(() => {
      scene.tournament = {
        ...tournament,
        phase: 'done',
        playoff: { format: 'playin12', draw: 'weighted', display: 'graph', reset_final: false, round_bo: {} },
        classic: { account_id: 'fixture', claimed: false, sandbox: false, placement: 1 },
        series: [
          { id: 'SF1', stage: '半决赛', a: 0, b: 3, team_a: 0, team_b: 3, best_of: 5, score: [3, 1], winner: 0, loser: 3, games: [] },
          { id: 'SF2', stage: '半决赛', a: 1, b: 2, team_a: 1, team_b: 2, best_of: 5, score: [3, 2], winner: 1, loser: 2, games: [] },
          { id: 'BRONZE', stage: '铜牌赛', a: 'L:SF1', b: 'L:SF2', team_a: 3, team_b: 2, best_of: 5, score: [1, 3], winner: 2, loser: 3, games: [] },
          { id: 'FINAL', stage: '总决赛', a: 'W:SF1', b: 'W:SF2', team_a: 0, team_b: 1, best_of: 7, score: [4, 2], winner: 0, loser: 1, games: [] },
        ],
      };
      scene.tournamentTab = '赛图';
      scene.series = 'FINAL';
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'tournament-podium-done.png') });

    await page.evaluate(() => {
      scene.replayModal = {
        title: '总决赛 FINAL 第 6 场 · 战报',
        lines: [
          '第 1 回合  Y: 星焰先锋 18/18 | X: 霜月守卫 18/18',
          '第 2 回合  Y: 星焰先锋 14/18 | X: 霜月守卫 11/18',
          '第 3 回合  Y: 星焰先锋 9/18  | X: 霜月守卫 0/18  → 星焰先锋胜',
        ],
        logs: [
          '[R1] 星焰先锋 施放「炽光突刺」，造成 7 点伤害',
          '[R2] 霜月守卫 施放「寒月壁垒」，格挡 3 点伤害',
        ],
        tab: 'hp',
        live: false,
      };
      scene.overlay = 'log';
      const prevQuality = stage.feedback.settings.quality;
      stage.feedback.settings.quality = 'minimal';
      render();
      stage.feedback.settings.quality = prevQuality;
    });
    await page.screenshot({ path: path.join(artifacts, 'tournament-replay-tabs.png') });

    // Capture active battle screen with enlarged HUD, tactical cluster, and dual-arc skill wheel
    await page.evaluate(() => {
      scene.overlay = '';
      scene.replayModal = null;
      const battleRoom = {
        code: 'BTL1', me: 'p1', revision: 5, running: true, speed: 2, controls: {},
        classic: { id: 'm1', tournament_id: 'tour', started: true, side: 'Y', registered_side: 'Y', params: { team_a: ['Y1'], team_b: ['Y2'] } },
        tournament: { id: 'tour', series: 'FINAL', score: [2, 1], best_of: 7, stage: '总决赛' },
        snapshot: {
          state: { phase: 'active', round: 3 },
          map: { width: 10, height: 8, obstacles: { E4: true, F5: true } },
          effects: [], graveyard: [],
          initiative: [{ userId: 'u1', baseUserId: 'u1' }, { userId: 'u2', baseUserId: 'u2' }],
          units: [
            { uid: 'u1', serial: 'Y1', name: '星焰先锋', team: 'Y', coord: 'C4', hp: 16, hp_max: 20, mp: 14, mp_max: 18, san: 70, life_state: 'active', summon: false, representative: 'u1', statuses: [], buffs: [{ auxType: '护盾' }], inventory: [], controller: 'p1', actions: { 主动: 1, 附加: 2 }, move_remaining: 5, reaction_choices: ['dodge', 'block'] },
            { uid: 'u2', serial: 'Y2', name: '霜月守卫', team: 'X', coord: 'H4', hp: 13, hp_max: 20, mp: 10, mp_max: 16, san: 65, life_state: 'active', summon: false, representative: 'u2', statuses: [], buffs: [], inventory: [], controller: 'ai', actions: { 主动: 1, 附加: 1 }, move_remaining: 4 },
          ],
          turn: {
            uid: 'u1', slot_uid: 'u1', controller: 'p1', actions: { 主动: 1, 附加: 2 },
            cake_options: [{ item: '草莓蛋糕', count: 2 }],
            skills: [
              { index: 0, name: '基本攻击', command: '.s0', timing: '2', mp_cost: 0, effects: [], available: true },
              { index: 1, name: '炽光突刺', command: '.s1', timing: '2', mp_cost: 3, effects: [], available: true },
              { index: 2, name: '星陨连斩', command: '.s2', timing: '2', mp_cost: 4, effects: [], available: true },
              { index: 3, name: '炎盾护体', command: '.s3', timing: '3', mp_cost: 2, effects: [{ type: 5 }], available: true },
              { index: 4, name: '瞬步追击', command: '.s4', timing: '3', mp_cost: 2, effects: [], available: true },
              { index: 5, name: '烈阳领域', command: '.s5', timing: '2', mp_cost: 5, effects: [{ type: 8 }], available: true },
              { index: 6, name: '星火共振', command: '.s6', timing: '3', mp_cost: 2, effects: [], available: true },
              { index: 7, name: '终焉星爆', command: '.s7', timing: '2', mp_cost: 6, once: true, effects: [], available: true },
            ],
          },
        },
        history: [],
      };
      scene.loadChoices = async () => {};
      scene.openRoom(battleRoom);
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'battle-enlarged-buttons.png') });

    // Capture categorized settings modal (Display & Battle tabs) + full-screen visual drag editor
    await page.evaluate(() => {
      stage.feedback.settings.quality = 'minimal';
      stage.setSettingsTab('display');
      stage.setSettingsOpen(true);
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'settings-categorized-display.png') });

    await page.evaluate(() => {
      stage.setSettingsTab('battle');
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'settings-categorized-battle.png') });

    await page.evaluate(() => {
      stage.openBattleLayoutEditor('move');
      render();
    });
    await page.screenshot({ path: path.join(artifacts, 'settings-layout-editor.png') });

    await page.evaluate(() => {
      stage.closeBattleLayoutEditor(false);
      stage.setSettingsOpen(false);
      render();
    });

    assert.deepEqual(errors, []);
    await page.evaluate(() => { scene.onLeave(); stage.feedback.mixer.dispose(); });
    fs.writeFileSync(path.join(artifacts, 'report.json'), JSON.stringify({ environment: 'Real Edge Canvas with wx and network fixtures', roster, standings, restored, speedControls, errors }, null, 2));
    console.log('Classic UI Canvas: horizontal roster, swipe/tap separation, full standings scroll, automatic latest-save restore passed.');
    console.log(`Artifacts: ${artifacts}`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
