const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./load-ts.cjs');

const ROOT = path.resolve(__dirname, '../..');
const bgm = loadTs(path.join(ROOT, 'frontend/src/shared/bgm.ts'));

test('BGM_TRACKS defines all 5 canonical tracks with Web URLs and MiniGame subpackages', () => {
  assert.equal(bgm.BGM_TRACKS.length, 5);
  assert.deepEqual(
    bgm.BGM_TRACKS.map(t => t.id),
    ['overture', 'paradise_dance', 'birds_fish_scherzo', 'life_development', 'doomed_earth'],
  );
  for (const t of bgm.BGM_TRACKS) {
    assert.match(t.webUrl, /^\/ui\/autochess-audio\/bgm\/.+\.mp3$/);
    assert.match(t.subpackagePath, /^subpkg-bgm-[123]\/.+\.mp3$/);
    assert.ok(['bgm1', 'bgm2', 'bgm3'].includes(t.subpackageName));
  }
});

test('normalizeBgmPreferences recovers gracefully from corrupt, missing, and out-of-range inputs', () => {
  const def = bgm.normalizeBgmPreferences(null);
  assert.deepEqual(def, bgm.DEFAULT_BGM_PREFERENCES);

  const corrupt = bgm.normalizeBgmPreferences('{corrupt-json[');
  assert.deepEqual(corrupt, bgm.DEFAULT_BGM_PREFERENCES);

  const clamped = bgm.normalizeBgmPreferences(
    JSON.stringify({ enabled: false, volume: 2.5, mode: 'manual', trackId: 'doomed_earth' }),
  );
  assert.deepEqual(clamped, {
    enabled: false,
    volume: 1,
    mode: 'manual',
    trackId: 'doomed_earth',
  });

  const badTrack = bgm.normalizeBgmPreferences({ volume: -0.5, mode: 'bogus', trackId: 'invalid' });
  assert.equal(badTrack.volume, 0);
  assert.equal(badTrack.mode, 'auto');
  assert.equal(badTrack.trackId, 'overture');
});

test('resolveTrackForContext switches by scene in auto mode and pins track in manual mode', () => {
  const autoPrefs = { ...bgm.DEFAULT_BGM_PREFERENCES, mode: 'auto' };
  assert.equal(bgm.resolveTrackForContext('home', autoPrefs), 'overture');
  assert.equal(bgm.resolveTrackForContext('lobby', autoPrefs), 'overture');
  assert.equal(bgm.resolveTrackForContext('prep', autoPrefs), 'paradise_dance');
  assert.equal(bgm.resolveTrackForContext('rooms', autoPrefs), 'paradise_dance');
  assert.equal(bgm.resolveTrackForContext('library', autoPrefs), 'birds_fish_scherzo');
  assert.equal(bgm.resolveTrackForContext('victory', autoPrefs), 'birds_fish_scherzo');
  assert.equal(bgm.resolveTrackForContext('setup', autoPrefs), 'life_development');
  assert.equal(bgm.resolveTrackForContext('story', autoPrefs), 'life_development');
  assert.equal(bgm.resolveTrackForContext('combat', autoPrefs), 'doomed_earth');
  assert.equal(bgm.resolveTrackForContext('battle', autoPrefs), 'doomed_earth');

  const manualPrefs = { ...autoPrefs, mode: 'manual', trackId: 'paradise_dance' };
  assert.equal(bgm.resolveTrackForContext('combat', manualPrefs), 'paradise_dance');
  assert.equal(bgm.resolveTrackForContext('home', manualPrefs), 'paradise_dance');
  assert.equal(bgm.nextBgmTrackId('doomed_earth'), 'overture');
});

test('BrowserAudioManager guards pre-gesture play, reuses single BGM element, and respects mute', () => {
  const storage = new Map();
  const createdAudios = [];
  class FakeAudio {
    constructor(src = '') {
      this.src = src;
      this.loop = false;
      this.preload = '';
      this.volume = 1;
      this.paused = true;
      this.currentTime = 0;
      this.playCalls = 0;
      this.pauseCalls = 0;
      createdAudios.push(this);
    }
    play() {
      this.paused = false;
      this.playCalls += 1;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
      this.pauseCalls += 1;
    }
    load() {}
    removeAttribute(name) {
      if (name === 'src') this.src = '';
    }
  }

  const prevAudio = global.Audio;
  const prevStorage = global.localStorage;
  global.Audio = FakeAudio;
  global.localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  };

  try {
    const { BrowserAudioManager } = loadTs(path.join(ROOT, 'frontend/src/shared/browserAudio.ts'));
    const mgr = new BrowserAudioManager('/ui/');
    mgr.setSceneContext('library');
    assert.equal(createdAudios.filter(a => a.src.includes('/bgm/')).length, 0);

    mgr.unlock();
    const bgmAudios = createdAudios.filter(a => a.src.includes('/bgm/'));
    assert.equal(bgmAudios.length, 1);
    assert.equal(bgmAudios[0].loop, true);
    assert.match(bgmAudios[0].src, /10_birds_fish_scherzo\.mp3$/);
    assert.equal(bgmAudios[0].paused, false);

    mgr.setEnabled(false);
    assert.equal(bgmAudios[0].paused, true);

    mgr.setEnabled(true);
    assert.equal(bgmAudios[0].paused, false);

    mgr.setVolume(0);
    assert.equal(bgmAudios[0].paused, true);
    assert.equal(bgmAudios[0].volume, 0);

    storage.set('autochess-motion-v1', JSON.stringify({ sound: false, volume: 0.5 }));
    const beforeMenuCount = createdAudios.length;
    mgr.playMenuCue('menu_tab');
    assert.equal(createdAudios.length, beforeMenuCount);

    storage.set('autochess-motion-v1', JSON.stringify({ sound: true, volume: 0.4 }));
    mgr.playMenuCue('menu_tab');
    const menuAudios = createdAudios.filter(a => a.src.includes('/menu/menu_tab.wav'));
    assert.equal(menuAudios.length, 1);
    assert.equal(menuAudios[0].playCalls, 1);

    mgr.dispose();
  } finally {
    global.Audio = prevAudio;
    global.localStorage = prevStorage;
  }
});

test('BrowserAudioManager recovers from initial NotAllowedError and supports setAutoMode', async () => {
  const storage = new Map();
  let rejectNext = true;
  class FlakyAudio {
    constructor(src = '') {
      this.src = src;
      this.loop = false;
      this.preload = '';
      this.volume = 1;
      this.paused = true;
      this.currentTime = 0;
      this.playCalls = 0;
    }
    play() {
      this.playCalls += 1;
      if (rejectNext) {
        rejectNext = false;
        this.paused = true;
        return Promise.reject(new Error('NotAllowedError'));
      }
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    load() {}
    removeAttribute(name) {
      if (name === 'src') this.src = '';
    }
  }

  const prevAudio = global.Audio;
  const prevStorage = global.localStorage;
  global.Audio = FlakyAudio;
  global.localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  };

  try {
    const { BrowserAudioManager } = loadTs(path.join(ROOT, 'frontend/src/shared/browserAudio.ts'));
    const mgr = new BrowserAudioManager('/ui/');
    mgr.unlock();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(mgr.getSnapshot().playing, false);
    assert.equal(mgr.getSnapshot().unlocked, false);

    // Second gesture retries and succeeds
    mgr.unlock();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(mgr.getSnapshot().playing, true);
    assert.equal(mgr.getSnapshot().unlocked, true);

    mgr.cycleTrack();
    assert.equal(mgr.getSnapshot().prefs.mode, 'manual');
    mgr.setAutoMode();
    assert.equal(mgr.getSnapshot().prefs.mode, 'auto');
    assert.equal(mgr.getSnapshot().activeTrackId, 'overture');

    mgr.dispose();
  } finally {
    global.Audio = prevAudio;
    global.localStorage = prevStorage;
  }
});
