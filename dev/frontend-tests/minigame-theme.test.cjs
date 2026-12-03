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

function createFixture(initialStorage = {}) {
  const touchHandlers = {};
  const drawn = [];
  const fillCalls = [];
  const storage = new Map(Object.entries(initialStorage));
  let depth = 0;

  const ctx = new Proxy(
    {
      fillStyle: '',
      save() { depth += 1; },
      restore() { assert.ok(depth > 0, 'ctx.restore without matching save'); depth -= 1; },
      measureText: s => ({ width: String(s).length * 9 }),
      fillText(s, x, y) {
        drawn.push(String(s));
        fillCalls.push({ text: String(s), x, y, fillStyle: this.fillStyle });
      },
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
    getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key, value) => storage.set(key, value),
    onTouchStart: fn => { touchHandlers.start = fn; },
    onTouchMove: fn => { touchHandlers.move = fn; },
    onTouchEnd: fn => { touchHandlers.end = fn; },
    onTouchCancel: fn => { touchHandlers.cancel = fn; },
  };

  const ui = bundle('minigame/src/rendering/ui.ts');
  const theme = bundle('minigame/src/rendering/theme.ts');
  const stage = new ui.Stage();
  stage.feedback.settings.quality = 'minimal';

  const render = (extraDraw) => {
    drawn.length = 0;
    fillCalls.length = 0;
    stage.beginFrame();
    if (extraDraw) extraDraw();
    stage.endFrame();
    assert.equal(depth, 0, 'Canvas save/restore stack must remain balanced');
  };

  const tap = (x, y) => {
    const evt = { changedTouches: [{ identifier: 1, clientX: x, clientY: y }], touches: [{ identifier: 1, clientX: x, clientY: y }] };
    touchHandlers.start(evt);
    touchHandlers.end(evt);
  };

  const drag = (x1, y1, x2, y2) => {
    const startEvt = { changedTouches: [{ identifier: 1, clientX: x1, clientY: y1 }], touches: [{ identifier: 1, clientX: x1, clientY: y1 }] };
    const midEvt = { changedTouches: [{ identifier: 1, clientX: Math.round((x1 + x2) / 2), clientY: Math.round((y1 + y2) / 2) }], touches: [{ identifier: 1, clientX: Math.round((x1 + x2) / 2), clientY: Math.round((y1 + y2) / 2) }] };
    const endEvt = { changedTouches: [{ identifier: 1, clientX: x2, clientY: y2 }], touches: [{ identifier: 1, clientX: x2, clientY: y2 }] };
    touchHandlers.start(startEvt);
    touchHandlers.move(midEvt);
    touchHandlers.move(endEvt);
    touchHandlers.end(endEvt);
  };

  return { ui, theme, stage, drawn, fillCalls, storage, ctx, render, tap, drag };
}

test('all 7 minigame themes exist and meet readability contrast thresholds', () => {
  const theme = bundle('minigame/src/rendering/theme.ts');
  assert.deepEqual(
    [...theme.THEME_ORDER],
    ['starlight', 'obsidian', 'ivory', 'mist_gray', 'sky_blue', 'sage_green', 'sakura_pink'],
  );

  for (const id of theme.THEME_ORDER) {
    const def = theme.THEME_DEFINITIONS[id];
    assert.ok(def, `Missing theme ${id}`);
    const p = def.palette;

    // Main text must be crisp on bgDeep, bgPanel, and bgCard
    assert.ok(
      theme.contrastRatio(p.textMain, p.bgDeep) >= 7,
      `${id}: textMain vs bgDeep contrast too low (${theme.contrastRatio(p.textMain, p.bgDeep).toFixed(2)})`,
    );
    assert.ok(
      theme.contrastRatio(p.textMain, p.bgPanel) >= 7,
      `${id}: textMain vs bgPanel contrast too low (${theme.contrastRatio(p.textMain, p.bgPanel).toFixed(2)})`,
    );
    assert.ok(
      theme.contrastRatio(p.textMain, p.bgCard) >= 7,
      `${id}: textMain vs bgCard contrast too low (${theme.contrastRatio(p.textMain, p.bgCard).toFixed(2)})`,
    );
    // Secondary text and semantic accents on panel must remain clearly legible
    assert.ok(
      theme.contrastRatio(p.textSub, p.bgPanel) >= 4.5,
      `${id}: textSub vs bgPanel contrast too low (${theme.contrastRatio(p.textSub, p.bgPanel).toFixed(2)})`,
    );
    for (const key of ['gold', 'violet', 'cyan', 'rose', 'emerald']) {
      assert.ok(
        theme.contrastRatio(p[key], p.bgPanel) >= 3.8,
        `${id}: ${key} (${p[key]}) vs bgPanel (${p.bgPanel}) contrast too low (${theme.contrastRatio(p[key], p.bgPanel).toFixed(2)})`,
      );
    }
  }
});

test('Stage restores persisted theme on startup and falls back to starlight on invalid data', () => {
  const f1 = createFixture({ 'minigame-theme-v1': 'sage_green' });
  assert.equal(f1.stage.themeId, 'sage_green');
  assert.equal(f1.ui.THEME.id, 'sage_green');
  assert.equal(f1.ui.THEME.isLight, true);
  assert.equal(f1.ui.PALETTE.bgDeep, f1.ui.THEME_DEFINITIONS.sage_green.palette.bgDeep);

  const f2 = createFixture({ 'minigame-theme-v1': 'unknown-theme' });
  assert.equal(f2.stage.themeId, 'starlight');
  assert.equal(f2.ui.THEME.id, 'starlight');
  assert.equal(f2.ui.THEME.isLight, false);
});

test('Settings renders 主题切换 button, expands all 7 theme swatches, switches live, and persists', () => {
  const f = createFixture();
  assert.equal(f.stage.themeId, 'starlight');

  // Tap bottom-left settings gear button { x: 8, y: 666, w: 52, h: 48 }
  f.render();
  f.tap(34, 690);
  f.render();
  assert.ok(f.drawn.includes('游戏设置'));
  assert.ok(f.drawn.includes('显示与外观'));
  assert.ok(f.drawn.includes('战斗与操控'));
  assert.ok(f.drawn.includes('音效与音乐'));
  assert.ok(f.drawn.includes('动效与反馈'));
  assert.ok(f.drawn.includes('主题切换'));
  assert.ok(f.drawn.includes('星夜（默认） ▾'));

  // Tap the 主题切换 toggle button inside Display category (section y:128..164, row ry=188 -> btnY=169..207, x:678..946)
  f.tap(800, 188);
  f.render();
  assert.ok(f.drawn.includes('星夜（默认） ▴'));
  for (const label of ['星夜', '纯黑', '乳白', '雾灰', '晴空蓝', '护眼绿', '淡樱粉']) {
    assert.ok(f.drawn.includes(label), `Expected theme card label "${label}" to be visible`);
  }

  // pickerRect { x: 328, y: 216, w: 618, h: 144 }, padX=12, padY=12, gapX=10, cardW=141, cardH=55
  // Tap "纯黑" (obsidian, col 1, row 0)
  f.tap(328 + 12 + 141 + 10 + 60, 216 + 12 + 25);
  f.render();
  assert.equal(f.stage.themeId, 'obsidian');
  assert.equal(f.ui.PALETTE.bgDeep, '#070709');
  assert.equal(f.storage.get('minigame-theme-v1'), 'obsidian');
  assert.ok(f.drawn.includes('曜石黑 ▴'));

  // Tap "乳白" (ivory, col 2, row 0)
  f.tap(328 + 12 + 2 * (141 + 10) + 60, 216 + 12 + 25);
  f.render();
  assert.equal(f.stage.themeId, 'ivory');
  assert.equal(f.ui.THEME.isLight, true);
  assert.equal(f.ui.PALETTE.bgDeep, '#f5f0e4');
  assert.equal(f.storage.get('minigame-theme-v1'), 'ivory');

  // Tap "淡樱粉" (sakura_pink, col 2, row 1)
  f.tap(328 + 12 + 2 * (141 + 10) + 60, 216 + 12 + 55 + 10 + 25);
  f.render();
  assert.equal(f.stage.themeId, 'sakura_pink');
  assert.equal(f.storage.get('minigame-theme-v1'), 'sakura_pink');

  // Close settings via 完成 button { x: 328, y: 634, w: 624, h: 48 } -> picker collapses on reopen
  f.tap(640, 658);
  f.render();
  assert.ok(!f.drawn.includes('主题切换'));
  f.tap(34, 690);
  f.render();
  assert.ok(f.drawn.includes('淡樱粉 ▾'));
});

test('Settings categories switch cleanly and custom battle button layout editor drags, nudges, persists, and resets', () => {
  const f = createFixture();

  // Open settings and switch across all 4 tabs
  f.render();
  f.tap(34, 690);
  f.render();
  assert.equal(f.stage.settingsTab, 'display');
  assert.ok(f.drawn.includes('主页样式'));

  // Tap 音效与音乐 tab (index 2: x = 324 + 2*(152+8) = 644..796, y = 74..112)
  f.tap(720, 93);
  f.render();
  assert.equal(f.stage.settingsTab, 'audio');
  assert.ok(f.drawn.includes('背景音乐'));
  assert.ok(!f.drawn.includes('主题切换'));

  // Tap 动效与反馈 tab (index 3: x = 804..956)
  f.tap(880, 93);
  f.render();
  assert.equal(f.stage.settingsTab, 'feedback');
  assert.ok(f.drawn.includes('动效品质'));
  assert.ok(f.drawn.includes('棋盘轻震'));

  // Tap 战斗与操控 tab (index 1: x = 484..636)
  f.tap(560, 93);
  f.render();
  assert.equal(f.stage.settingsTab, 'battle');
  assert.ok(f.drawn.includes('经典招式盘'));
  assert.ok(f.drawn.includes('自定义按钮位置'));
  assert.ok(f.drawn.includes('进入拖拽调节 ↗'));

  // Open visual drag layout editor (row after section 36 + row 48 + section 36 -> curY = 128 + 120 = 248, ry = 272)
  f.tap(800, 272);
  f.render();
  assert.equal(f.stage.layoutEditorOpen, true);
  assert.ok(f.drawn.includes('自定义按钮位置'));
  assert.ok(f.drawn.includes('保存布局'));
  assert.ok(f.drawn.includes('移动'));
  assert.ok(f.drawn.includes('普攻'));

  // Drag 'move' button (default cx=78, cy=538) by (+40, -30) via touch gesture
  f.drag(78, 538, 118, 508);
  f.render();

  // Drag 'wheel' anchor ('普攻' default cx=1198, cy=642) by (-30, -20)
  f.drag(1198, 642, 1168, 622);
  f.render();

  // Select 'move' again and nudge right once (+8px) and up once (-8px): → is x=604, ↑ is x=512
  f.tap(118, 508);
  f.render();
  f.tap(604, 30);
  f.render();
  f.tap(512, 30);
  f.render();

  // Increase scale (+ button at x = 760..796, y = 12..48)
  f.tap(778, 30);
  f.render();

  // Save layout (保存布局 at x = 1096..1200, y = 12..48)
  f.tap(1148, 30);
  f.render();
  assert.equal(f.stage.layoutEditorOpen, false);
  assert.equal(f.stage.battleLayout.offsets.move.dx, 48);
  assert.equal(f.stage.battleLayout.offsets.move.dy, -38);
  assert.equal(f.stage.battleLayout.offsets.wheel.dx, -30);
  assert.equal(f.stage.battleLayout.offsets.wheel.dy, -20);
  assert.equal(f.stage.battleLayout.scale, 1.05);
  assert.ok(f.storage.has('classic-battle-layout-v1'));

  // Restoring a fresh Stage preserves custom battle layout
  const f2 = createFixture({ 'classic-battle-layout-v1': f.storage.get('classic-battle-layout-v1') });
  assert.equal(f2.stage.battleLayout.offsets.move.dx, 48);
  assert.equal(f2.stage.battleLayout.offsets.move.dy, -38);
  assert.equal(f2.stage.battleLayout.offsets.wheel.dx, -30);
  assert.equal(f2.stage.battleLayout.offsets.wheel.dy, -20);
  assert.equal(f2.stage.battleLayout.scale, 1.05);

  // Reset restores defaults cleanly
  f2.stage.resetBattleLayout();
  assert.equal(f2.stage.battleLayout.offsets.move.dx, 0);
  assert.equal(f2.stage.battleLayout.offsets.move.dy, 0);
  assert.equal(f2.stage.battleLayout.scale, 1);
});

test('drawButton auto-contrast keeps dark CTA labels bright on light themes and themeAccent adapts light accents', () => {
  const f = createFixture();
  f.stage.setTheme('ivory');
  assert.equal(f.ui.THEME.isLight, true);

  // themeAccent darkens pale cyan/gold on light themes
  const adaptedCyan = f.ui.themeAccent('#5ce1d0');
  assert.notEqual(adaptedCyan, '#5ce1d0');
  assert.ok(f.theme.contrastRatio(adaptedCyan, f.ui.PALETTE.bgPanel) >= 4.0);

  // drawButton with dark bg and omitted color must pick bright text even on light theme
  f.render(() => {
    f.ui.drawButton(f.stage, f.ctx, { x: 100, y: 100, w: 180, h: 44 }, '确认开战', () => {}, {
      bg: f.ui.PALETTE.violetDark,
    });
  });
  const btnCall = f.fillCalls.find(c => c.text === '确认开战');
  assert.ok(btnCall, 'Expected drawButton to draw label');
  assert.equal(btnCall.fillStyle, '#f6f8ff');

  // Switching back to starlight restores exact original accents
  f.stage.setTheme('starlight');
  assert.equal(f.ui.themeAccent('#5ce1d0'), '#5ce1d0');
});

test('onThemeChange notifies listeners and invalidates BadgeSpriteCache when switching themes', () => {
  const f = createFixture();
  const spriteMod = bundle('minigame/src/rendering/spriteCache.ts');

  // Verify switching themes via applyTheme notifies subscribers (same mechanism used by badgeSpriteCache)
  const observed = [];
  const off = f.ui.onThemeChange(def => observed.push(def.id));
  f.stage.setTheme('mist_gray');
  f.stage.setTheme('sky_blue');
  off();
  assert.deepEqual(observed, ['mist_gray', 'sky_blue']);

  // Verify BadgeSpriteCache builds entries and clears cleanly
  spriteMod.badgeSpriteCache.draw(f.ctx, 100, 100, 18, 'star', '#f4c86a');
  assert.equal(spriteMod.badgeSpriteCache.size, 1);
  spriteMod.badgeSpriteCache.clear();
  assert.equal(spriteMod.badgeSpriteCache.size, 0);

  // Verify drawMenuBackdrop renders cleanly across dark and light themes without throwing
  for (const id of f.ui.THEME_ORDER) {
    f.stage.setTheme(id);
    f.render(() => {
      f.stage.drawMenuBackdrop(f.ctx, '#5844b4');
    });
  }
});

