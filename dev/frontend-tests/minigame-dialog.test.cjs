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

function createStageFixture() {
  const touchHandlers = {};
  const kbListeners = { input: new Set(), confirm: new Set(), complete: new Set() };
  const drawn = [];
  const storage = new Map();
  let showModalCalls = 0;
  let showKeyboardCalls = [];
  let hideKeyboardCalls = 0;
  let updateKeyboardCalls = [];
  let depth = 0;

  const ctx = new Proxy(
    {
      save() { depth += 1; },
      restore() { assert.ok(depth > 0, 'ctx.restore without matching save'); depth -= 1; },
      measureText: s => ({ width: String(s).length * 9 }),
      fillText: s => drawn.push(String(s)),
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
    onTouchStart: fn => { touchHandlers.start = fn; },
    onTouchMove: fn => { touchHandlers.move = fn; },
    onTouchEnd: fn => { touchHandlers.end = fn; },
    onTouchCancel: fn => { touchHandlers.cancel = fn; },
    showModal: () => { showModalCalls += 1; },
    showKeyboard: opts => { showKeyboardCalls.push(opts); opts?.success?.(); },
    hideKeyboard: opts => { hideKeyboardCalls += 1; opts?.success?.(); },
    updateKeyboard: opts => { updateKeyboardCalls.push(opts.value); opts?.success?.(); },
    onKeyboardInput: cb => kbListeners.input.add(cb),
    offKeyboardInput: cb => kbListeners.input.delete(cb),
    onKeyboardConfirm: cb => kbListeners.confirm.add(cb),
    offKeyboardConfirm: cb => kbListeners.confirm.delete(cb),
    onKeyboardComplete: cb => kbListeners.complete.add(cb),
    offKeyboardComplete: cb => kbListeners.complete.delete(cb),
  };

  const ui = bundle('minigame/src/rendering/ui.ts');
  const stage = new ui.Stage();
  stage.feedback.settings.quality = 'minimal';

  const render = (extraDraw) => {
    drawn.length = 0;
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

  return {
    ui,
    stage,
    drawn,
    kbListeners,
    render,
    tap,
    get showModalCalls() { return showModalCalls; },
    get showKeyboardCalls() { return showKeyboardCalls; },
    get hideKeyboardCalls() { return hideKeyboardCalls; },
    get updateKeyboardCalls() { return updateKeyboardCalls; },
  };
}

test('stage.confirm renders custom glass dialog, blocks underlying taps, and never calls wx.showModal', async () => {
  const f = createStageFixture();
  let underlyingTapped = false;

  const p1 = f.stage.confirm('确认投降', '确定放弃当前对局并直接结算排名吗？', {
    tone: 'danger',
    confirmText: '确认投降',
  });
  assert.equal(f.stage.hasOpenDialog, true);

  f.render(() => {
    f.stage.addHitRegion({ x: 10, y: 10, w: 120, h: 60, onTap: () => { underlyingTapped = true; } });
  });
  assert.ok(f.drawn.includes('确认投降'));
  assert.ok(f.drawn.includes('取消'));

  // Tapping the underlying area outside the dialog cancels the dialog without leaking to underlying hit region.
  f.tap(40, 40);
  const cancelled = await p1;
  assert.equal(cancelled, false);
  assert.equal(underlyingTapped, false);
  assert.equal(f.stage.hasOpenDialog, false);

  // Confirm button click resolves true
  const p2 = f.stage.confirm('永久解锁', '使用 300 金币解锁？', { confirmText: '确认解锁' });
  f.render();
  // Confirm button is bottom-right of the centered 568-wide panel (x: 356..924, confirmX = 924 - 30 - 152 = 742..894)
  const hitConfirm = f.stage.hitRegions[f.stage.hitRegions.length - 1];
  f.tap(hitConfirm.x + hitConfirm.w / 2, hitConfirm.y + hitConfirm.h / 2);
  assert.equal(await p2, true);
  assert.equal(f.showModalCalls, 0);
});

test('stage.prompt syncs with wx.showKeyboard, masks password, supports clear/confirm, and cleans up listeners', async () => {
  const f = createStageFixture();

  const p = f.stage.prompt('请输入密码', '至少 6 位字符', '', { password: true, maxLength: 16 });
  assert.equal(f.showKeyboardCalls.length, 1);
  assert.equal(f.showKeyboardCalls[0].maxLength, 16);
  assert.equal(f.kbListeners.input.size, 1);
  assert.equal(f.kbListeners.confirm.size, 1);
  assert.equal(f.kbListeners.complete.size, 1);

  for (const cb of f.kbListeners.input) cb({ value: 'secret123' });
  f.render();
  assert.ok(f.drawn.includes('●●●●●●●●●'), 'Password input should be masked by default');
  assert.ok(!f.drawn.includes('secret123'), 'Plain password should not be drawn when masked');

  // Keyboard complete keeps the custom dialog open with typed value
  for (const cb of f.kbListeners.complete) cb({ value: 'secret123' });
  assert.equal(f.stage.hasOpenDialog, true);

  // Keyboard confirm resolves trimmed value and cleans up listeners
  for (const cb of f.kbListeners.confirm) cb({ value: '  secret123  ' });
  assert.equal(await p, 'secret123');
  assert.equal(f.stage.hasOpenDialog, false);
  assert.equal(f.kbListeners.input.size, 0);
  assert.equal(f.kbListeners.confirm.size, 0);
  assert.equal(f.kbListeners.complete.size, 0);
  assert.equal(f.showModalCalls, 0);
});

test('stage.dismissDialog cancels active prompt cleanly and hides open keyboard', async () => {
  const f = createStageFixture();
  const p = f.stage.prompt('加入联机房间', '输入 6 位房间码', 'AB12', { maxLength: 12 });
  f.stage.setDialogInput('XY99');
  assert.deepEqual(f.updateKeyboardCalls, ['XY99']);

  f.stage.dismissDialog();
  assert.equal(await p, null);
  assert.equal(f.stage.hasOpenDialog, false);
  assert.equal(f.hideKeyboardCalls, 1);
  assert.equal(f.kbListeners.input.size, 0);
  assert.equal(f.showModalCalls, 0);
});
