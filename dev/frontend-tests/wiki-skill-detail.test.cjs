const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { loadTs } = require('./load-ts.cjs');
const { catalog: classicCatalog } = require('./catalog-fixture.cjs');

const rootDir = path.resolve(__dirname, '../..');
const esbuild = createRequire(path.join(rootDir, 'frontend/package.json'))('esbuild');

function bundleMiniGame(relative) {
  const code = esbuild.buildSync({
    entryPoints: [path.join(rootDir, relative)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    alias: { '@shared': path.join(rootDir, 'frontend/src') },
    define: { 'import.meta.env': '{}' },
    logLevel: 'silent',
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
  return mod.exports;
}

const {
  resolveAutoChessSkillDetail,
  resolveClassicSkillDetail,
  parseEncyclopediaBlocks,
} = loadTs(path.resolve(rootDir, 'frontend/src/encyclopedia/skillDetail.ts'));
const { resolveUnitWiki } = loadTs(path.resolve(rootDir, 'frontend/src/autochess/types.ts'));

function loadAutoChessCatalog(ruleset) {
  const py = [
    'import json',
    'from autochess.autochess_catalog import catalog_summary',
    `print(json.dumps(catalog_summary(${JSON.stringify(ruleset)}), ensure_ascii=False))`,
  ].join('; ');
  const out = execFileSync('python', ['-c', py], {
    cwd: rootDir,
    env: {
      ...process.env,
      PYTHONPATH: `${path.join(rootDir, 'backend')};${path.join(rootDir, 'dev')}`,
      PYTHONIOENCODING: 'utf-8',
    },
    maxBuffer: 20 * 1024 * 1024,
  });
  return JSON.parse(out.toString('utf8'));
}

function assertNoTemplateLeak(detail, label) {
  const texts = [
    detail.description,
    ...detail.parameters.map(p => `${p.label}: ${p.value}`),
    ...detail.facts,
    ...detail.modeNotes,
  ];
  for (const t of texts) {
    assert.ok(!/\{\{[^}]+\}\}/.test(t), `${label} leaked unresolved template token: ${t}`);
  }
}

function makeMiniGameStage() {
  const drawn = [];
  const storage = new Map();
  let depth = 0;
  const ctx = new Proxy(
    {
      save() { depth += 1; },
      restore() { assert.ok(depth > 0, 'unbalanced ctx.restore'); depth -= 1; },
      measureText: s => ({ width: String(s || '').length * 8 }),
      fillText: s => drawn.push(String(s || '')),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    {
      get: (target, key) => (key in target ? target[key] : () => {}),
      set: (target, key, value) => ((target[key] = value), true),
    },
  );
  global.wx = {
    createCanvas: () => ({ width: 1280, height: 720, getContext: () => ctx }),
    createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 1280, windowHeight: 720, pixelRatio: 1 }),
    getStorageSync: key => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value),
    onTouchStart() {},
    onTouchMove() {},
    onTouchEnd() {},
    onTouchCancel() {},
    showModal() {},
    cloud: { init() {}, callContainer() {} },
  };
  const { Stage } = bundleMiniGame('minigame/src/rendering/ui.ts');
  const stage = new Stage();
  stage.feedback.settings.quality = 'minimal';
  return {
    stage,
    drawn,
    assertBalanced: () => assert.equal(depth, 0, 'canvas save/restore depth must return to 0'),
  };
}

test('resolveAutoChessSkillDetail resolves every skill for all 19 units in standard and half_hs with zero template leaks', () => {
  for (const ruleset of ['standard', 'half_hs']) {
    const acCatalog = loadAutoChessCatalog(ruleset);
    assert.equal(acCatalog.units.length, 19);
    let totalSkills = 0;

    for (const u of acCatalog.units) {
      const unitWiki = resolveUnitWiki(acCatalog, u.serial);
      assert.ok(unitWiki, `${ruleset}:${u.serial} unit wiki missing`);
      for (const sk of unitWiki.skills) {
        const detail = resolveAutoChessSkillDetail(acCatalog, unitWiki, sk);
        assert.equal(detail.name, sk.name);
        assert.ok(detail.description.length > 0, `${ruleset}:${u.serial}:${sk.name} empty description`);
        assert.ok(detail.parameters.length >= 1, `${ruleset}:${u.serial}:${sk.name} missing parameters`);
        assert.ok(detail.parameters.some(p => p.label === '消耗'), `${ruleset}:${u.serial}:${sk.name} missing 消耗`);
        assertNoTemplateLeak(detail, `${ruleset}:${u.serial}:${sk.name}`);
        totalSkills += 1;
      }
    }
    assert.ok(totalSkills >= 90, `${ruleset} should resolve all unit skills, got ${totalSkills}`);
  }
});

test('resolveAutoChessSkillDetail resolves summon tables and reflects AutoChess range & half_hs overrides', () => {
  const stdCat = loadAutoChessCatalog('standard');
  const hhsCat = loadAutoChessCatalog('half_hs');

  // Y6 雪之法杖 has AutoChess adaptation notes & half_hs notes; Y6 制造雪人 / Y16 虚假之月 have summon stat tables
  const y6Std = resolveUnitWiki(stdCat, 'Y6');
  const staffStd = y6Std.skills.find(s => s.name === '雪之法杖');
  const staffStdDetail = resolveAutoChessSkillDetail(stdCat, y6Std, staffStd);
  assert.ok(staffStdDetail.modeNotes.length > 0, 'Y6 雪之法杖 should include AutoChess adaptation notes');

  const summonSkill = y6Std.skills.find(s => /雪人|小雪人/.test(s.name)) || y6Std.skills.find(s => s.spell?.effects?.some(e => e['召唤物模板']));
  assert.ok(summonSkill, 'Y6 should have a summon skill');
  const summonDetail = resolveAutoChessSkillDetail(stdCat, y6Std, summonSkill);
  assert.ok(summonDetail.factBlocks.some(b => b.kind === 'table'), `Y6 ${summonSkill.name} should include summon stat table block`);

  const y6Hhs = resolveUnitWiki(hhsCat, 'Y6');
  const summonHhs = y6Hhs.skills.find(s => s.name === summonSkill.name);
  const summonHhsDetail = resolveAutoChessSkillDetail(hhsCat, y6Hhs, summonHhs);
  assert.ok(summonHhsDetail.modeNotes.some(n => n.includes('半变身')), `half_hs Y6 ${summonSkill.name} should include half_hs note`);

  // Verify range override shows up in parameters (Y1 火焰附魔 is overridden to 2)
  const y1Std = resolveUnitWiki(stdCat, 'Y1');
  const flameEnchant = y1Std.skills.find(s => s.name === '火焰附魔');
  assert.ok(flameEnchant, 'Y1 should have 火焰附魔');
  const flameDetail = resolveAutoChessSkillDetail(stdCat, y1Std, flameEnchant);
  const rangeParam = flameDetail.parameters.find(p => p.label === '射程');
  assert.ok(rangeParam && rangeParam.value.includes('2'), `Y1 火焰附魔 range should reflect AutoChess override 2, got ${rangeParam?.value}`);

  // Verify Y16 虚假之月 half_hs MP parameter cleanly displays 2d3 MP without duplicate 变身前 text
  const y16Std = resolveUnitWiki(stdCat, 'Y16');
  const y16Hhs = resolveUnitWiki(hhsCat, 'Y16');
  const moonStdDetail = resolveAutoChessSkillDetail(stdCat, y16Std, y16Std.skills.find(s => s.name === '虚假之月'));
  const moonHhsDetail = resolveAutoChessSkillDetail(hhsCat, y16Hhs, y16Hhs.skills.find(s => s.name === '虚假之月'));
  const moonHhsCost = moonHhsDetail.parameters.find(p => p.label === '消耗');
  assert.equal(moonHhsCost?.value, '2d3 MP');
  assert.ok(moonStdDetail.ownerLabel.includes('常规模式'));
  assert.ok(moonHhsDetail.ownerLabel.includes('觉醒模式'));
});

test('resolveClassicSkillDetail resolves all 19 classic characters cleanly with optional mode notes', () => {
  let count = 0;
  for (const ch of classicCatalog) {
    for (const sk of ch.skills) {
      const notes = ch.serial === 'Y14' ? ['经典手动测试提示'] : [];
      const detail = resolveClassicSkillDetail(ch, sk, notes);
      assert.equal(detail.name, sk.name);
      assert.ok(detail.description.length > 0);
      assert.ok(detail.parameters.length >= 1);
      assertNoTemplateLeak(detail, `classic:${ch.serial}:${sk.name}`);
      if (ch.serial === 'Y14') {
        assert.deepEqual(detail.modeNotes, ['经典手动测试提示']);
      }
      count += 1;
    }
  }
  assert.equal(count, 111);
  assert.ok(parseEncyclopediaBlocks('## 标题\n- 条目1\n- 条目2').some(b => b.kind === 'heading'));
});

test('MiniGame AutoChess WikiModal opens skill detail on tap, cycles skills, and returns preserving scroll', () => {
  const acCatalog = loadAutoChessCatalog('standard');
  const { stage, drawn, assertBalanced } = makeMiniGameStage();
  const { WikiModal } = bundleMiniGame('minigame/src/components/wikiModal.ts');
  const modal = new WikiModal();

  modal.open('units', 'Y6');
  // Scroll down so skills section is inside the viewport
  modal.detailScroll = 1400;
  stage.beginFrame();
  drawn.length = 0;
  modal.render(stage, acCatalog);
  stage.endFrame();
  assertBalanced();
  const savedScroll = modal.detailScroll;
  assert.ok(drawn.some(t => t.includes('点按技能查看详解')), 'unit detail should advertise clickable skill cards');
  assert.ok(drawn.some(t => t === '详解 ›'), 'skill cards should show 详解 › badge');

  // Tap a skill card hit region (width === contentW = 1052)
  const skillHit = stage.hitRegions.find(r => r.w === 1052 && r.h > 20 && r.menuCue === 'menu_tab');
  assert.ok(skillHit, 'should register clickable hit region for skill card');
  skillHit.onTap();

  stage.beginFrame();
  drawn.length = 0;
  modal.render(stage, acCatalog);
  stage.endFrame();
  assertBalanced();
  assert.ok(drawn.some(t => t === '← 返回角色'), 'skill detail header should show ← 返回角色');
  assert.ok(drawn.some(t => t === '技能机制'), 'skill detail should render 技能机制');
  assert.ok(drawn.some(t => t === '关键参数'), 'skill detail should render 关键参数');

  // Cycle to next skill via 下一技能 › button
  const prevSkill = modal.selectedSkillKey.name;
  const nextBtn = stage.hitRegions.find(r => r.w === 96 && r.h === 38 && r.x > 1000);
  assert.ok(nextBtn, 'should render 下一技能 › button');
  nextBtn.onTap();
  stage.beginFrame();
  drawn.length = 0;
  modal.render(stage, acCatalog);
  stage.endFrame();
  assertBalanced();
  assert.notEqual(modal.selectedSkillKey.name, prevSkill, '下一技能 › should advance to next skill');

  // Return to unit detail via ← 返回角色 button, preserving detailScroll
  const backBtn = stage.hitRegions.find(r => r.w === 132 && r.h === 38 && r.x < 140);
  assert.ok(backBtn, 'should render ← 返回角色 button');
  backBtn.onTap();
  assert.equal(modal.selectedSkillKey, null);
  assert.equal(modal.detailScroll, savedScroll, 'returning from skill detail must preserve unit detail scroll');
});

test('MiniGame AutoChess WikiModal switches between standard (常规) and half_hs (觉醒) in unit detail and skill detail', () => {
  const stdCatalog = loadAutoChessCatalog('standard');
  const hhsCatalog = loadAutoChessCatalog('half_hs');
  const catalogs = { standard: stdCatalog, half_hs: hhsCatalog };
  const provider = {
    getCatalog: rs => catalogs[rs] || null,
    setCatalog: cat => { catalogs[cat.ruleset || 'standard'] = cat; },
  };
  const { stage, drawn, assertBalanced } = makeMiniGameStage();
  const { WikiModal } = bundleMiniGame('minigame/src/components/wikiModal.ts');
  const modal = new WikiModal();

  // Open Y6 unit detail in standard mode
  modal.open('units', 'Y6', undefined, 'standard');
  stage.beginFrame();
  drawn.length = 0;
  modal.render(stage, stdCatalog, provider);
  stage.endFrame();
  assertBalanced();

  const y6Std = resolveUnitWiki(stdCatalog, 'Y6');
  const y6Hhs = resolveUnitWiki(hhsCatalog, 'Y6');
  assert.notEqual(y6Std.cost, y6Hhs.cost);
  assert.notEqual(y6Std.star_stats['1'].hp, y6Hhs.star_stats['1'].hp);

  assert.ok(drawn.some(t => t === '切换模式'), 'unit detail header should render 切换模式');
  assert.ok(drawn.some(t => t === '常规'), 'unit detail should render 常规 button');
  assert.ok(drawn.some(t => t === '觉醒'), 'unit detail should render 觉醒 button');
  assert.ok(drawn.some(t => t.includes(`HP ${y6Std.star_stats['1'].hp}`)), 'standard mode should render standard 1★ HP');
  assert.ok(drawn.some(t => t.includes('4费')), 'standard mode Y6 should show 4费');

  // Tap 觉醒 button (w === 64, h === 30, rightmost of the two mode buttons)
  const modeButtons = stage.hitRegions.filter(r => r.w === 64 && r.h === 30);
  assert.equal(modeButtons.length, 2, 'should render both 常规 and 觉醒 mode buttons');
  const awakenedBtn = modeButtons.reduce((a, b) => (b.x > a.x ? b : a));
  awakenedBtn.onTap();
  assert.equal(modal.getRuleset(), 'half_hs');

  stage.beginFrame();
  drawn.length = 0;
  modal.render(stage, stdCatalog, provider);
  stage.endFrame();
  assertBalanced();
  assert.ok(drawn.some(t => t.includes(`HP ${y6Hhs.star_stats['1'].hp}`)), 'awakened mode should update 1★ HP');
  assert.ok(drawn.some(t => t.includes('5费')), 'awakened mode Y6 should update to 5费');
  assert.ok(drawn.some(t => t.includes('觉醒模式')), 'header/table should reflect 觉醒模式');

  // Open skill detail for 堆雪人 and toggle back to 常规 while inside skill detail
  modal.selectedSkillKey = { name: '堆雪人', phase: 0 };
  stage.beginFrame();
  drawn.length = 0;
  modal.render(stage, stdCatalog, provider);
  stage.endFrame();
  assertBalanced();
  assert.ok(drawn.some(t => t.includes('觉醒模式')), 'skill detail should show 觉醒模式');
  assert.ok(drawn.some(t => t.includes('18')), 'awakened 堆雪人 should show halved summon HP 18');

  const skillModeButtons = stage.hitRegions.filter(r => r.w === 64 && r.h === 30);
  assert.equal(skillModeButtons.length, 2, 'skill detail header should also render 常规/觉醒 buttons');
  const standardBtn = skillModeButtons.reduce((a, b) => (b.x < a.x ? b : a));
  standardBtn.onTap();
  assert.equal(modal.getRuleset(), 'standard');

  stage.beginFrame();
  drawn.length = 0;
  modal.render(stage, stdCatalog, provider);
  stage.endFrame();
  assertBalanced();
  assert.ok(drawn.some(t => t.includes('常规模式')), 'skill detail should switch back to 常规模式');
  assert.ok(drawn.some(t => t.includes('35')), 'standard 堆雪人 should show full summon HP 35');
});

test('MiniGame ClassicScene wiki renders clickable skill cards, opens skill detail with classic notes, and returns to character overview', () => {
  const { stage, drawn, assertBalanced } = makeMiniGameStage();
  const { ClassicScene } = bundleMiniGame('minigame/src/scenes/ClassicScene.ts');
  const scene = new ClassicScene(stage, () => {}, () => 'alice');
  scene.active = true;
  scene.catalog = classicCatalog;
  scene.wikiFor('Y14');

  // Scroll down so Y14's skill cards are within viewport
  scene.scroll = 460;
  stage.beginFrame();
  drawn.length = 0;
  scene.renderOverlay(0, 1280, 'wiki', 1, true);
  stage.endFrame();
  assertBalanced();
  assert.ok(drawn.some(t => t.includes('点按任意技能查看详解')), 'classic wiki should indicate skills are clickable');
  assert.ok(drawn.some(t => t === '详解 ›'), 'classic wiki skill cards should show 详解 › pill');

  // Tap a clickable skill card (width === contentW = (1280 - 124 - 40) - 14 = 1102)
  const skillCardHit = stage.hitRegions.find(r => r.w === 1102 && r.h > 20 && r.menuCue === 'menu_tab');
  assert.ok(skillCardHit, 'classic wiki should register clickable skill card hit regions');
  skillCardHit.onTap();

  stage.beginFrame();
  drawn.length = 0;
  scene.renderOverlay(0, 1280, 'wiki', 1, true);
  stage.endFrame();
  assertBalanced();
  assert.ok(drawn.some(t => t === '← 返回角色'), 'classic skill detail should show ← 返回角色 button');
  assert.ok(drawn.some(t => t === '技能机制'), 'classic skill detail should show 技能机制');
  assert.ok(drawn.some(t => t === '关键参数'), 'classic skill detail should show 关键参数');

  // Tap ← 返回角色 to return to character overview
  const backBtn = stage.hitRegions.find(r => r.w === 132 && r.h === 42);
  assert.ok(backBtn, 'classic skill detail should have clickable ← 返回角色 button');
  backBtn.onTap();
  assert.equal(scene.wikiSkillIndex, null);
  stage.beginFrame();
  drawn.length = 0;
  scene.renderOverlay(0, 1280, 'wiki', 1, true);
  stage.endFrame();
  assertBalanced();
  assert.ok(drawn.some(t => t === '经典角色百科'));
});
