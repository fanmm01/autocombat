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
      handlers.start(touch(100, 350)); handlers.end(touch(100, 350)); render();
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
    assert.deepEqual(standings, { first: 100, second: 200, end: 471 });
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
    assert.deepEqual(errors, []);
    await page.evaluate(() => { scene.onLeave(); stage.feedback.mixer.dispose(); });
    fs.writeFileSync(path.join(artifacts, 'report.json'), JSON.stringify({ environment: 'Real Edge Canvas with wx and network fixtures', roster, standings, restored, speedControls, errors }, null, 2));
    console.log('Classic UI Canvas: horizontal roster, swipe/tap separation, full standings scroll, automatic latest-save restore passed.');
    console.log(`Artifacts: ${artifacts}`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
