import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  BGM_STORAGE_KEY,
  getBgmTrack,
  nextBgmLoopMode,
  nextBgmTrackId,
  normalizeBgmPreferences,
  pickNextTrackOnEnd,
  resolveTrackForContext,
  type BgmLoopMode,
  type BgmPlaybackMode,
  type BgmPreferences,
  type BgmSceneContext,
  type BgmTrackId,
  type MenuCue,
} from './bgm';

interface MotionSoundPrefs {
  sound: boolean;
  volume: number;
}

const MOTION_STORAGE_KEY = 'autochess-motion-v1';

function readBaseUrl(): string {
  if (typeof document !== 'undefined') {
    const baseHref = document.querySelector('base')?.getAttribute('href');
    if (baseHref && baseHref.startsWith('/')) {
      return baseHref.endsWith('/') ? baseHref : `${baseHref}/`;
    }
  }
  return '/ui/';
}

function isReducedMotionActive(): boolean {
  if (typeof document !== 'undefined' && document.documentElement?.dataset?.reduced === 'true') {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }
  return false;
}

function readMotionSoundPrefs(): MotionSoundPrefs {
  if (typeof localStorage === 'undefined') {
    return { sound: true, volume: 0.35 };
  }
  try {
    const raw = localStorage.getItem(MOTION_STORAGE_KEY);
    if (!raw) return { sound: true, volume: 0.35 };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { sound: true, volume: 0.35 };
    const sound = typeof parsed.sound === 'boolean' ? parsed.sound : true;
    const vol =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.max(0, Math.min(1, parsed.volume))
        : 0.35;
    return { sound, volume: vol };
  } catch {
    return { sound: true, volume: 0.35 };
  }
}

export interface BrowserAudioSnapshot {
  prefs: BgmPreferences;
  sceneContext: BgmSceneContext;
  activeTrackId: BgmTrackId;
  unlocked: boolean;
  playing: boolean;
}

type Listener = (snapshot: BrowserAudioSnapshot) => void;

export class BrowserAudioManager {
  private prefs: BgmPreferences;
  private sceneContext: BgmSceneContext = 'home';
  private activeTrackId: BgmTrackId = 'overture';
  private unlocked = false;
  private unlockedAt = -Infinity;
  private everPlayed = false;
  private playing = false;
  private foreground = true;
  private bgmEl: HTMLAudioElement | null = null;
  private loadedTrackId: BgmTrackId | null = null;
  private menuPool = new Map<MenuCue, HTMLAudioElement>();
  private lastCueAt = new Map<MenuCue, number>();
  private listeners = new Set<Listener>();
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private transitionSeq = 0;
  private attached = false;
  private readonly baseUrl: string;

  constructor(baseUrl = readBaseUrl()) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    this.prefs = this.loadPrefs();
    this.activeTrackId = resolveTrackForContext(this.sceneContext, this.prefs);
  }

  private loadPrefs(): BgmPreferences {
    if (typeof localStorage === 'undefined') {
      return normalizeBgmPreferences(null);
    }
    try {
      return normalizeBgmPreferences(localStorage.getItem(BGM_STORAGE_KEY));
    } catch {
      return normalizeBgmPreferences(null);
    }
  }

  private persistPrefs(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(BGM_STORAGE_KEY, JSON.stringify(this.prefs));
    } catch {
      /* Ignore storage quota / private mode errors. */
    }
  }

  getSnapshot(): BrowserAudioSnapshot {
    return {
      prefs: { ...this.prefs },
      sceneContext: this.sceneContext,
      activeTrackId: this.activeTrackId,
      unlocked: this.unlocked,
      playing: this.playing,
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      fn(snap);
    }
  }

  private clearFade(): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private ensureBgmElement(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (!this.bgmEl) {
      const el = new Audio();
      el.loop = this.prefs.loopMode === 'single';
      el.preload = 'auto';
      el.volume = this.prefs.volume;
      if (typeof el.addEventListener === 'function') {
        el.addEventListener('ended', this.onBgmEnded);
      } else {
        el.onended = this.onBgmEnded;
      }
      this.bgmEl = el;
    }
    return this.bgmEl;
  }

  private onBgmEnded = (): void => {
    if (!this.unlocked || !this.prefs.enabled || this.prefs.volume <= 0 || !this.foreground) {
      return;
    }
    if (this.loadedTrackId && this.loadedTrackId !== this.activeTrackId) {
      return;
    }
    if (this.prefs.loopMode === 'single') {
      if (this.bgmEl) {
        this.bgmEl.loop = true;
        this.bgmEl.currentTime = 0;
        this.startTrackOnElement(this.bgmEl, this.activeTrackId, false);
        this.emit();
      }
      return;
    }
    const nextId = pickNextTrackOnEnd(this.activeTrackId, this.prefs.loopMode);
    this.activeTrackId = nextId;
    if (this.prefs.mode === 'manual') {
      this.prefs = normalizeBgmPreferences({ ...this.prefs, trackId: nextId });
      this.persistPrefs();
    }
    this.syncBgm(true);
    this.emit();
  };

  private resolveWebTrackUrl(trackId: BgmTrackId): string {
    const meta = getBgmTrack(trackId);
    return `${this.baseUrl}autochess-audio/bgm/${meta.file}`;
  }

  private onFirstGesture = (): void => {
    this.unlock();
  };

  private onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    this.foreground = !document.hidden;
    if (!this.foreground) {
      this.clearFade();
      this.bgmEl?.pause();
      if (this.playing) {
        this.playing = false;
        this.emit();
      }
    } else if (this.unlocked && this.prefs.enabled && this.prefs.volume > 0) {
      this.syncBgm(true);
      this.emit();
    }
  };

  attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;
    window.addEventListener('pointerdown', this.onFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', this.onFirstGesture, { capture: true, passive: true });
    window.addEventListener('click', this.onFirstGesture, { capture: true, passive: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  detach(): void {
    if (!this.attached || typeof window === 'undefined') return;
    this.attached = false;
    window.removeEventListener('pointerdown', this.onFirstGesture, { capture: true });
    window.removeEventListener('keydown', this.onFirstGesture, { capture: true });
    window.removeEventListener('click', this.onFirstGesture, { capture: true });
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  wasJustUnlocked(withinMs = 450): boolean {
    return Date.now() - this.unlockedAt < withinMs;
  }

  unlock(): void {
    const shouldPlay = this.prefs.enabled && this.prefs.volume > 0 && this.foreground;
    if (this.unlocked && (!shouldPlay || this.playing)) return;
    if (!this.unlocked) {
      this.unlockedAt = Date.now();
    }
    this.unlocked = true;
    this.syncBgm(true);
    this.emit();
  }

  setSceneContext(ctx: BgmSceneContext): void {
    if (this.sceneContext === ctx) {
      return;
    }
    this.sceneContext = ctx;
    if (this.prefs.mode === 'auto') {
      this.activeTrackId = resolveTrackForContext(ctx, this.prefs);
      this.syncBgm(false);
    }
    this.emit();
  }

  updatePrefs(patch: Partial<BgmPreferences>, fromUserAction = true): void {
    const prev = this.prefs;
    const mergedPatch =
      patch.mode === 'manual' && prev.mode !== 'manual' && patch.trackId === undefined
        ? { ...patch, trackId: this.activeTrackId }
        : patch;
    const next = normalizeBgmPreferences({ ...prev, ...mergedPatch });
    this.prefs = next;
    if (mergedPatch.mode !== undefined || mergedPatch.trackId !== undefined) {
      this.activeTrackId = resolveTrackForContext(this.sceneContext, this.prefs);
    }
    this.persistPrefs();

    if (fromUserAction && !this.unlocked && next.enabled && next.volume > 0) {
      this.unlocked = true;
    }

    const immediateChange =
      prev.enabled === next.enabled &&
      prev.mode === next.mode &&
      prev.trackId === next.trackId &&
      (prev.volume !== next.volume || prev.loopMode !== next.loopMode);

    this.syncBgm(immediateChange);
    this.emit();
  }

  setEnabled(enabled: boolean): void {
    this.updatePrefs({ enabled }, true);
  }

  toggleEnabled(): void {
    this.updatePrefs({ enabled: !this.prefs.enabled }, true);
  }

  setVolume(volume: number): void {
    this.updatePrefs({ volume }, true);
  }

  setMode(mode: BgmPlaybackMode): void {
    this.updatePrefs({ mode }, true);
  }

  setLoopMode(loopMode: BgmLoopMode): void {
    this.updatePrefs({ loopMode }, true);
  }

  cycleLoopMode(): void {
    this.updatePrefs({ loopMode: nextBgmLoopMode(this.prefs.loopMode) }, true);
  }

  setTrackId(trackId: BgmTrackId): void {
    this.updatePrefs({ trackId }, true);
  }

  setAutoMode(): void {
    this.updatePrefs({ mode: 'auto', enabled: true }, true);
  }

  cycleTrack(): void {
    const next = nextBgmTrackId(this.activeTrackId);
    this.updatePrefs({ mode: 'manual', trackId: next, enabled: true }, true);
  }

  private playElementWithRecovery(el: HTMLAudioElement, seq: number): void {
    try {
      const playRes = el.play();
      if (el.paused === false) {
        this.playing = true;
      }
      if (playRes && typeof playRes.then === 'function') {
        void playRes.then(
          () => {
            if (seq !== this.transitionSeq || !this.prefs.enabled || this.prefs.volume <= 0 || !this.foreground) {
              return;
            }
            this.everPlayed = true;
            this.unlocked = true;
            if (!this.playing) {
              this.playing = true;
              this.emit();
            }
          },
          () => {
            if (seq !== this.transitionSeq) return;
            this.clearFade();
            const changed = this.playing || (!this.everPlayed && this.unlocked);
            this.playing = false;
            if (!this.everPlayed) {
              this.unlocked = false;
            }
            if (changed) this.emit();
          },
        );
      } else if (el.paused === false) {
        this.everPlayed = true;
      }
    } catch {
      this.clearFade();
      this.playing = false;
      if (!this.everPlayed) this.unlocked = false;
    }
  }

  private startTrackOnElement(el: HTMLAudioElement, trackId: BgmTrackId, fadeIn: boolean): void {
    const seq = ++this.transitionSeq;
    const targetVolume = this.prefs.volume;
    const url = this.resolveWebTrackUrl(trackId);
    const needSrcChange = this.loadedTrackId !== trackId || !el.src.endsWith(getBgmTrack(trackId).file);

    el.loop = this.prefs.loopMode === 'single';
    if (needSrcChange) {
      el.src = url;
      this.loadedTrackId = trackId;
    } else if (el.ended) {
      el.currentTime = 0;
    }

    if (!fadeIn || isReducedMotionActive() || targetVolume <= 0) {
      this.clearFade();
      el.volume = targetVolume;
      this.playElementWithRecovery(el, seq);
      return;
    }

    this.clearFade();
    el.volume = Math.max(0.01, targetVolume * 0.15);
    this.playElementWithRecovery(el, seq);

    const steps = 8;
    let step = 0;
    this.fadeTimer = setInterval(() => {
      if (seq !== this.transitionSeq || !this.prefs.enabled || this.prefs.volume <= 0 || !this.foreground) {
        this.clearFade();
        return;
      }
      step += 1;
      const ratio = Math.min(1, step / steps);
      const eased = 0.5 * (1 - Math.cos(Math.PI * ratio));
      el.volume = this.prefs.volume * (0.15 + 0.85 * eased);
      if (step >= steps) {
        el.volume = this.prefs.volume;
        this.clearFade();
      }
    }, 30);
  }

  private syncBgm(immediate: boolean): void {
    const targetTrackId = this.activeTrackId;

    if (!this.prefs.enabled || this.prefs.volume <= 0 || !this.foreground) {
      this.transitionSeq += 1;
      this.clearFade();
      this.playing = false;
      if (this.bgmEl) {
        this.bgmEl.loop = this.prefs.loopMode === 'single';
        if (this.prefs.volume <= 0) {
          this.bgmEl.volume = 0;
        }
        this.bgmEl.pause();
      }
      return;
    }

    if (!this.unlocked) {
      this.playing = false;
      return;
    }

    const el = this.ensureBgmElement();
    if (!el) return;

    const sameTrackLoaded =
      this.loadedTrackId === targetTrackId && el.src.endsWith(getBgmTrack(targetTrackId).file);

    if (sameTrackLoaded) {
      el.loop = this.prefs.loopMode === 'single';
      if (el.paused) {
        this.startTrackOnElement(el, targetTrackId, !immediate);
      } else {
        this.clearFade();
        el.volume = this.prefs.volume;
        this.playing = true;
      }
      return;
    }

    if (immediate || el.paused || isReducedMotionActive()) {
      this.startTrackOnElement(el, targetTrackId, !immediate);
      return;
    }

    // Smooth 160ms cosine fade-out before switching track to prevent clicks/overlap.
    const seq = ++this.transitionSeq;
    this.clearFade();
    const startVol = el.volume;
    const outSteps = 8;
    let step = 0;
    this.fadeTimer = setInterval(() => {
      if (seq !== this.transitionSeq) {
        this.clearFade();
        return;
      }
      step += 1;
      const ratio = Math.min(1, step / outSteps);
      const factor = 0.5 * (1 + Math.cos(Math.PI * ratio));
      el.volume = Math.max(0, startVol * factor);
      if (step >= outSteps) {
        this.clearFade();
        el.pause();
        if (this.prefs.enabled && this.prefs.volume > 0 && this.foreground) {
          this.startTrackOnElement(el, targetTrackId, true);
        } else {
          this.playing = false;
          this.emit();
        }
      }
    }, 20);
  }

  playMenuCue(cue: MenuCue): void {
    if (!this.foreground || typeof Audio === 'undefined') return;
    if (cue === 'menu_hover' && !this.unlocked) return;

    const motion = readMotionSoundPrefs();
    if (!motion.sound || motion.volume <= 0) return;

    const now = Date.now();
    const minGap = cue === 'menu_hover' ? 70 : 45;
    const prevAt = this.lastCueAt.get(cue) ?? -Infinity;
    if (now - prevAt < minGap) return;
    this.lastCueAt.set(cue, now);

    if (cue !== 'menu_hover' && !this.unlocked) {
      this.unlocked = true;
      this.syncBgm(true);
    }

    let el = this.menuPool.get(cue);
    if (!el) {
      el = new Audio(`${this.baseUrl}autochess-audio/menu/${cue}.wav`);
      el.preload = 'auto';
      this.menuPool.set(cue, el);
    }
    try {
      el.volume = motion.volume;
      el.currentTime = 0;
      const playRes = el.play();
      if (playRes && typeof playRes.catch === 'function') {
        void playRes.catch(() => {});
      }
    } catch {
      /* Audio playback errors never interrupt UI interaction. */
    }
  }

  dispose(): void {
    this.detach();
    this.clearFade();
    this.playing = false;
    if (this.bgmEl) {
      if (typeof this.bgmEl.removeEventListener === 'function') {
        this.bgmEl.removeEventListener('ended', this.onBgmEnded);
      }
      this.bgmEl.onended = null;
      this.bgmEl.pause();
      this.bgmEl.removeAttribute('src');
      this.bgmEl.load();
      this.bgmEl = null;
    }
    for (const el of this.menuPool.values()) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    this.menuPool.clear();
  }
}

export const browserAudio = new BrowserAudioManager();

export interface AppAudioContextValue {
  prefs: BgmPreferences;
  sceneContext: BgmSceneContext;
  activeTrackId: BgmTrackId;
  unlocked: boolean;
  playing: boolean;
  wasJustUnlocked: (withinMs?: number) => boolean;
  setSceneContext: (ctx: BgmSceneContext) => void;
  updatePrefs: (patch: Partial<BgmPreferences>) => void;
  setEnabled: (enabled: boolean) => void;
  toggleEnabled: () => void;
  setVolume: (volume: number) => void;
  setMode: (mode: BgmPlaybackMode) => void;
  setLoopMode: (loopMode: BgmLoopMode) => void;
  cycleLoopMode: () => void;
  setAutoMode: () => void;
  setTrackId: (trackId: BgmTrackId) => void;
  cycleTrack: () => void;
  playMenuCue: (cue: MenuCue) => void;
}

const AppAudioContext = createContext<AppAudioContextValue | null>(null);

export function AudioProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<BrowserAudioSnapshot>(() => browserAudio.getSnapshot());

  useEffect(() => {
    browserAudio.attach();
    setSnap(browserAudio.getSnapshot());
    return browserAudio.subscribe(setSnap);
  }, []);

  const setSceneContext = useCallback((ctx: BgmSceneContext) => browserAudio.setSceneContext(ctx), []);
  const wasJustUnlocked = useCallback((withinMs?: number) => browserAudio.wasJustUnlocked(withinMs), []);
  const updatePrefs = useCallback((patch: Partial<BgmPreferences>) => browserAudio.updatePrefs(patch, true), []);
  const setEnabled = useCallback((enabled: boolean) => browserAudio.setEnabled(enabled), []);
  const toggleEnabled = useCallback(() => browserAudio.toggleEnabled(), []);
  const setVolume = useCallback((volume: number) => browserAudio.setVolume(volume), []);
  const setMode = useCallback((mode: BgmPlaybackMode) => browserAudio.setMode(mode), []);
  const setLoopMode = useCallback((loopMode: BgmLoopMode) => browserAudio.setLoopMode(loopMode), []);
  const cycleLoopMode = useCallback(() => browserAudio.cycleLoopMode(), []);
  const setAutoMode = useCallback(() => browserAudio.setAutoMode(), []);
  const setTrackId = useCallback((trackId: BgmTrackId) => browserAudio.setTrackId(trackId), []);
  const cycleTrack = useCallback(() => browserAudio.cycleTrack(), []);
  const playMenuCue = useCallback((cue: MenuCue) => browserAudio.playMenuCue(cue), []);

  const value = useMemo<AppAudioContextValue>(
    () => ({
      prefs: snap.prefs,
      sceneContext: snap.sceneContext,
      activeTrackId: snap.activeTrackId,
      unlocked: snap.unlocked,
      playing: snap.playing,
      wasJustUnlocked,
      setSceneContext,
      updatePrefs,
      setEnabled,
      toggleEnabled,
      setVolume,
      setMode,
      setLoopMode,
      cycleLoopMode,
      setAutoMode,
      setTrackId,
      cycleTrack,
      playMenuCue,
    }),
    [
      snap,
      wasJustUnlocked,
      setSceneContext,
      updatePrefs,
      setEnabled,
      toggleEnabled,
      setVolume,
      setMode,
      setLoopMode,
      cycleLoopMode,
      setAutoMode,
      setTrackId,
      cycleTrack,
      playMenuCue,
    ],
  );

  return createElement(AppAudioContext.Provider, { value }, children);
}

export function useAppAudio(): AppAudioContextValue {
  const ctx = useContext(AppAudioContext);
  if (ctx) return ctx;
  const snap = browserAudio.getSnapshot();
  return {
    prefs: snap.prefs,
    sceneContext: snap.sceneContext,
    activeTrackId: snap.activeTrackId,
    unlocked: snap.unlocked,
    playing: snap.playing,
    wasJustUnlocked: (withinMs?: number) => browserAudio.wasJustUnlocked(withinMs),
    setSceneContext: (c) => browserAudio.setSceneContext(c),
    updatePrefs: (p) => browserAudio.updatePrefs(p, true),
    setEnabled: (e) => browserAudio.setEnabled(e),
    toggleEnabled: () => browserAudio.toggleEnabled(),
    setVolume: (v) => browserAudio.setVolume(v),
    setMode: (m) => browserAudio.setMode(m),
    setLoopMode: (lm) => browserAudio.setLoopMode(lm),
    cycleLoopMode: () => browserAudio.cycleLoopMode(),
    setAutoMode: () => browserAudio.setAutoMode(),
    setTrackId: (t) => browserAudio.setTrackId(t),
    cycleTrack: () => browserAudio.cycleTrack(),
    playMenuCue: (cue) => browserAudio.playMenuCue(cue),
  };
}
