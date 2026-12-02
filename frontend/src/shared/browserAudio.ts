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
  nextBgmTrackId,
  normalizeBgmPreferences,
  resolveTrackForContext,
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
}

type Listener = (snapshot: BrowserAudioSnapshot) => void;

export class BrowserAudioManager {
  private prefs: BgmPreferences;
  private sceneContext: BgmSceneContext = 'home';
  private activeTrackId: BgmTrackId = 'overture';
  private unlocked = false;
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
      el.loop = true;
      el.preload = 'auto';
      el.volume = this.prefs.volume;
      this.bgmEl = el;
    }
    return this.bgmEl;
  }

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
    } else if (this.unlocked && this.prefs.enabled && this.prefs.volume > 0) {
      this.syncBgm(true);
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

  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    this.syncBgm(true);
    this.emit();
  }

  setSceneContext(ctx: BgmSceneContext): void {
    if (this.sceneContext === ctx && this.activeTrackId === resolveTrackForContext(ctx, this.prefs)) {
      return;
    }
    this.sceneContext = ctx;
    this.activeTrackId = resolveTrackForContext(ctx, this.prefs);
    this.syncBgm(false);
    this.emit();
  }

  updatePrefs(patch: Partial<BgmPreferences>, fromUserAction = true): void {
    const prev = this.prefs;
    const next = normalizeBgmPreferences({ ...prev, ...patch });
    this.prefs = next;
    this.activeTrackId = resolveTrackForContext(this.sceneContext, this.prefs);
    this.persistPrefs();

    if (fromUserAction && !this.unlocked && next.enabled && next.volume > 0) {
      this.unlocked = true;
    }

    const volumeOnlyChange =
      prev.enabled === next.enabled &&
      prev.mode === next.mode &&
      prev.trackId === next.trackId &&
      prev.volume !== next.volume;

    this.syncBgm(volumeOnlyChange);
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

  setTrackId(trackId: BgmTrackId): void {
    this.updatePrefs({ trackId }, true);
  }

  cycleTrack(): void {
    const next = nextBgmTrackId(this.activeTrackId);
    this.updatePrefs({ mode: 'manual', trackId: next, enabled: true }, true);
  }

  private startTrackOnElement(el: HTMLAudioElement, trackId: BgmTrackId, fadeIn: boolean): void {
    const seq = ++this.transitionSeq;
    const targetVolume = this.prefs.volume;
    const url = this.resolveWebTrackUrl(trackId);
    const needSrcChange = this.loadedTrackId !== trackId || !el.src.endsWith(getBgmTrack(trackId).file);

    el.loop = true;
    if (needSrcChange) {
      el.src = url;
      this.loadedTrackId = trackId;
    }

    if (!fadeIn || isReducedMotionActive() || targetVolume <= 0) {
      this.clearFade();
      el.volume = targetVolume;
      try {
        const playRes = el.play();
        if (playRes && typeof playRes.catch === 'function') {
          void playRes.catch(() => {});
        }
      } catch {
        /* Ignore autoplay / media errors. */
      }
      return;
    }

    this.clearFade();
    el.volume = Math.max(0.01, targetVolume * 0.25);
    try {
      const playRes = el.play();
      if (playRes && typeof playRes.catch === 'function') {
        void playRes.catch(() => {});
      }
    } catch {
      /* Ignore autoplay / media errors. */
    }

    const steps = 4;
    let step = 0;
    this.fadeTimer = setInterval(() => {
      if (seq !== this.transitionSeq || !this.prefs.enabled || this.prefs.volume <= 0 || !this.foreground) {
        this.clearFade();
        return;
      }
      step += 1;
      const ratio = Math.min(1, step / steps);
      el.volume = this.prefs.volume * (0.25 + 0.75 * ratio);
      if (step >= steps) {
        el.volume = this.prefs.volume;
        this.clearFade();
      }
    }, 30);
  }

  private syncBgm(immediate: boolean): void {
    const targetTrackId = resolveTrackForContext(this.sceneContext, this.prefs);
    this.activeTrackId = targetTrackId;

    if (!this.prefs.enabled || this.prefs.volume <= 0 || !this.foreground) {
      this.transitionSeq += 1;
      this.clearFade();
      if (this.bgmEl) {
        if (this.prefs.volume <= 0) {
          this.bgmEl.volume = 0;
        }
        this.bgmEl.pause();
      }
      return;
    }

    if (!this.unlocked) {
      return;
    }

    const el = this.ensureBgmElement();
    if (!el) return;

    const sameTrackLoaded =
      this.loadedTrackId === targetTrackId && el.src.endsWith(getBgmTrack(targetTrackId).file);

    if (sameTrackLoaded) {
      if (el.paused) {
        this.startTrackOnElement(el, targetTrackId, !immediate);
      } else {
        this.clearFade();
        el.volume = this.prefs.volume;
      }
      return;
    }

    if (immediate || el.paused || isReducedMotionActive()) {
      this.startTrackOnElement(el, targetTrackId, !immediate);
      return;
    }

    // Brief 75ms fade-out before switching track to prevent clicks/overlap while keeping transitions snappy.
    const seq = ++this.transitionSeq;
    this.clearFade();
    const startVol = el.volume;
    const outSteps = 3;
    let step = 0;
    this.fadeTimer = setInterval(() => {
      if (seq !== this.transitionSeq) {
        this.clearFade();
        return;
      }
      step += 1;
      el.volume = Math.max(0, startVol * (1 - step / outSteps));
      if (step >= outSteps) {
        this.clearFade();
        el.pause();
        if (this.prefs.enabled && this.prefs.volume > 0 && this.foreground) {
          this.startTrackOnElement(el, targetTrackId, true);
        }
      }
    }, 25);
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
    if (this.bgmEl) {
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
  setSceneContext: (ctx: BgmSceneContext) => void;
  updatePrefs: (patch: Partial<BgmPreferences>) => void;
  setEnabled: (enabled: boolean) => void;
  toggleEnabled: () => void;
  setVolume: (volume: number) => void;
  setMode: (mode: BgmPlaybackMode) => void;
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
  const updatePrefs = useCallback((patch: Partial<BgmPreferences>) => browserAudio.updatePrefs(patch, true), []);
  const setEnabled = useCallback((enabled: boolean) => browserAudio.setEnabled(enabled), []);
  const toggleEnabled = useCallback(() => browserAudio.toggleEnabled(), []);
  const setVolume = useCallback((volume: number) => browserAudio.setVolume(volume), []);
  const setMode = useCallback((mode: BgmPlaybackMode) => browserAudio.setMode(mode), []);
  const setTrackId = useCallback((trackId: BgmTrackId) => browserAudio.setTrackId(trackId), []);
  const cycleTrack = useCallback(() => browserAudio.cycleTrack(), []);
  const playMenuCue = useCallback((cue: MenuCue) => browserAudio.playMenuCue(cue), []);

  const value = useMemo<AppAudioContextValue>(
    () => ({
      prefs: snap.prefs,
      sceneContext: snap.sceneContext,
      activeTrackId: snap.activeTrackId,
      unlocked: snap.unlocked,
      setSceneContext,
      updatePrefs,
      setEnabled,
      toggleEnabled,
      setVolume,
      setMode,
      setTrackId,
      cycleTrack,
      playMenuCue,
    }),
    [
      snap,
      setSceneContext,
      updatePrefs,
      setEnabled,
      toggleEnabled,
      setVolume,
      setMode,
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
    setSceneContext: (c) => browserAudio.setSceneContext(c),
    updatePrefs: (p) => browserAudio.updatePrefs(p, true),
    setEnabled: (e) => browserAudio.setEnabled(e),
    toggleEnabled: () => browserAudio.toggleEnabled(),
    setVolume: (v) => browserAudio.setVolume(v),
    setMode: (m) => browserAudio.setMode(m),
    setTrackId: (t) => browserAudio.setTrackId(t),
    cycleTrack: () => browserAudio.cycleTrack(),
    playMenuCue: (cue) => browserAudio.playMenuCue(cue),
  };
}
