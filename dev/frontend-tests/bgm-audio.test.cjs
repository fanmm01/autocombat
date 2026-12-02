const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./load-ts.cjs');

const ROOT = path.resolve(__dirname, '../..');
const bgm = loadTs(path.join(ROOT, 'frontend/src/shared/bgm.ts'));

test('BGM_TRACKS defines all 6 canonical tracks with Web URLs and MiniGame subpackages', () => {
  assert.equal(bgm.BGM_TRACKS.length, 6);
  assert.deepEqual(
    bgm.BGM_TRACKS.map(t => t.id),
    [
      'overture',
      'paradise_dance',
      'birds_fish_scherzo',
      'life_development',
      'doomed_earth',
      'wonderland_capriccio',
    ],
  );
  for (const t of bgm.BGM_TRACKS) {
    assert.match(t.webUrl, /^\/ui\/autochess-audio\/bgm\/.+\.mp3$/);
    assert.match(t.subpackagePath, /^subpkg-bgm-[1234]\/.+\.mp3$/);
    assert.ok(['bgm1', 'bgm2', 'bgm3', 'bgm4'].includes(t.subpackageName));
  }
  assert.equal(bgm.getBgmTrack('wonderland_capriccio').title, '梦游仙境绮想曲');
});

test('normalizeBgmPreferences recovers gracefully from corrupt, missing, and out-of-range inputs', () => {
  const def = bgm.normalizeBgmPreferences(null);
  assert.deepEqual(def, bgm.DEFAULT_BGM_PREFERENCES);

  const corrupt = bgm.normalizeBgmPreferences('{corrupt-json[');
  assert.deepEqual(corrupt, bgm.DEFAULT_BGM_PREFERENCES);

  const clamped = bgm.normalizeBgmPreferences(
    JSON.stringify({ enabled: false, volume: 2.5, mode: 'manual', loopMode: 'single', trackId: 'doomed_earth' }),
  );
  assert.deepEqual(clamped, {
    enabled: false,
    volume: 1,
    mode: 'manual',
    loopMode: 'single',
    trackId: 'doomed_earth',
  });

  const legacyWithoutLoopMode = bgm.normalizeBgmPreferences(
    JSON.stringify({ enabled: true, volume: 0.6, mode: 'auto', trackId: 'overture' }),
  );
  assert.equal(legacyWithoutLoopMode.loopMode, 'sequence');

  const badTrack = bgm.normalizeBgmPreferences({ volume: -0.5, mode: 'bogus', loopMode: 'bogus', trackId: 'invalid' });
  assert.equal(badTrack.volume, 0);
  assert.equal(badTrack.mode, 'auto');
  assert.equal(badTrack.loopMode, 'sequence');
  assert.equal(badTrack.trackId, 'overture');
  assert.equal(bgm.nextBgmLoopMode('sequence'), 'single');
  assert.equal(bgm.nextBgmLoopMode('single'), 'shuffle');
  assert.equal(bgm.nextBgmLoopMode('shuffle'), 'sequence');
  assert.equal(bgm.pickNextTrackOnEnd('overture', 'sequence'), 'paradise_dance');
  assert.equal(bgm.pickNextTrackOnEnd('doomed_earth', 'sequence'), 'wonderland_capriccio');
  assert.equal(bgm.pickNextTrackOnEnd('wonderland_capriccio', 'sequence'), 'overture');
  assert.equal(bgm.pickNextTrackOnEnd('overture', 'single'), 'overture');
  assert.notEqual(bgm.pickNextTrackOnEnd('overture', 'shuffle', () => 0.4), 'overture');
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
  assert.equal(bgm.nextBgmTrackId('doomed_earth'), 'wonderland_capriccio');
  assert.equal(bgm.nextBgmTrackId('wonderland_capriccio'), 'overture');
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
      this.ended = false;
      this.currentTime = 0;
      this.playCalls = 0;
      this.pauseCalls = 0;
      this.listeners = new Map();
      createdAudios.push(this);
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter(item => item !== fn));
    }
    dispatchEnded() {
      this.paused = true;
      this.ended = true;
      for (const fn of this.listeners.get('ended') || []) fn();
    }
    play() {
      this.paused = false;
      this.ended = false;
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
    assert.equal(bgmAudios[0].loop, false, 'Default playback mode should be sequential (loop=false)');
    assert.match(bgmAudios[0].src, /10_birds_fish_scherzo\.mp3$/);
    assert.equal(bgmAudios[0].paused, false);

    // Without new scene/user instructions, track end advances sequentially and wraps around
    bgmAudios[0].dispatchEnded();
    assert.equal(mgr.getSnapshot().activeTrackId, 'life_development');
    assert.match(bgmAudios[0].src, /11_life_development\.mp3$/);
    assert.equal(bgmAudios[0].paused, false);

    // Repeated same-scene context or volume tweaks do not revert sequential progression
    mgr.setSceneContext('library');
    mgr.setVolume(0.6);
    assert.equal(mgr.getSnapshot().activeTrackId, 'life_development');

    bgmAudios[0].dispatchEnded();
    assert.equal(mgr.getSnapshot().activeTrackId, 'doomed_earth');
    bgmAudios[0].dispatchEnded();
    assert.equal(mgr.getSnapshot().activeTrackId, 'wonderland_capriccio');
    assert.match(bgmAudios[0].src, /17_wonderland_capriccio\.mp3$/);
    bgmAudios[0].dispatchEnded();
    assert.equal(mgr.getSnapshot().activeTrackId, 'overture');

    // Switching playback mode to single enables loop=true immediately without interrupting track
    mgr.cycleLoopMode();
    assert.equal(mgr.getSnapshot().prefs.loopMode, 'single');
    assert.equal(bgmAudios[0].loop, true);
    assert.equal(mgr.getSnapshot().activeTrackId, 'overture');

    // Switching to shuffle disables native single loop and picks another track on end
    mgr.cycleLoopMode();
    assert.equal(mgr.getSnapshot().prefs.loopMode, 'shuffle');
    assert.equal(bgmAudios[0].loop, false);
    bgmAudios[0].dispatchEnded();
    assert.notEqual(mgr.getSnapshot().activeTrackId, 'overture');

    // Cycling once more returns to sequence
    mgr.cycleLoopMode();
    assert.equal(mgr.getSnapshot().prefs.loopMode, 'sequence');
    assert.equal(bgmAudios[0].loop, false);

    // Explicit scene transition in auto mode still switches to the new scene track
    mgr.setSceneContext('combat');
    assert.equal(mgr.getSnapshot().activeTrackId, 'doomed_earth');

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
