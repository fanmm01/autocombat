import {
  BGM_LOOP_MODE_LABELS,
  BGM_LOOP_MODE_SHORT_LABELS,
  BGM_STORAGE_KEY,
  BGM_TRACKS,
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
  type BgmSubpackageName,
  type BgmTrackId,
} from '@shared/shared/bgm';
import { MG_CONFIG } from '../config/config';
import { readStorage, writeStorage } from '../platform/wechat/storage';

function resolveApiOrigin(): string {
  const cleaned = (MG_CONFIG.apiBase || '').replace(/\/api\/ui\/?$/, '').replace(/\/+$/, '');
  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned;
  }
  return 'https://xingxu-fz.fun';
}

export class WxBgmPlayer {
  prefs: BgmPreferences;
  sceneContext: BgmSceneContext = 'lobby';
  activeTrackId: BgmTrackId = 'overture';

  private context: WxInnerAudioContext | null = null;
  private loadedSrc = '';
  private unlocked = false;
  private unlockedAt = -Infinity;
  private hidden = false;
  private interrupted = false;
  private readonly loadedSubpackages = new Set<BgmSubpackageName>();
  private readonly inflightSubpackages = new Map<BgmSubpackageName, Promise<boolean>>();
  private readonly apiOrigin: string;
  private playSeq = 0;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private duckTimer: ReturnType<typeof setTimeout> | null = null;
  private minimal = false;

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  get isPlaying(): boolean {
    return (
      this.unlocked &&
      this.prefs.enabled &&
      this.prefs.volume > 0 &&
      !this.hidden &&
      !this.interrupted &&
      Boolean(this.loadedSrc) &&
      this.context?.paused !== true
    );
  }

  setMinimal(minimal: boolean): void {
    this.minimal = minimal;
    if (minimal && this.fadeTimer !== null) {
      this.clearFade();
      if (this.context && this.isPlaying) {
        try {
          this.context.volume = this.prefs.volume;
        } catch {
          /* Ignore. */
        }
      }
    }
  }

  private clearFade(): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (this.duckTimer !== null) {
      clearTimeout(this.duckTimer);
      this.duckTimer = null;
    }
  }

  /**
   * Momentarily ducks BGM volume during heavy KO / Ultimate bursts so impact SFX punch through.
   */
  duck(depth = 0.72, holdMs = 130): void {
    if (this.minimal || !this.isPlaying || !this.context || this.fadeTimer !== null) return;
    const targetVol = this.prefs.volume;
    if (targetVol <= 0.02) return;
    const ducked = Math.max(0.02, Math.min(targetVol, targetVol * depth));
    const seq = this.playSeq;
    if (this.duckTimer !== null) {
      clearTimeout(this.duckTimer);
      this.duckTimer = null;
    }
    try {
      this.context.volume = ducked;
    } catch {
      return;
    }
    this.duckTimer = setTimeout(() => {
      this.duckTimer = null;
      if (seq !== this.playSeq || !this.context || !this.isPlaying) return;
      this.rampVolume(this.context, ducked, this.prefs.volume, 170, seq);
    }, Math.max(40, holdMs));
  }

  private rampVolume(
    ctx: WxInnerAudioContext,
    from: number,
    to: number,
    durationMs: number,
    seq: number,
    onDone?: () => void,
  ): void {
    this.clearFade();
    if (this.minimal || durationMs <= 0) {
      try {
        ctx.volume = to;
      } catch {
        /* Ignore. */
      }
      onDone?.();
      return;
    }
    const steps = 6;
    const stepMs = Math.max(12, Math.round(durationMs / steps));
    let step = 0;
    try {
      ctx.volume = from;
    } catch {
      /* Ignore. */
    }
    this.fadeTimer = setInterval(() => {
      if (seq !== this.playSeq) {
        this.clearFade();
        return;
      }
      step += 1;
      const ratio = Math.min(1, step / steps);
      const eased = 0.5 * (1 - Math.cos(Math.PI * ratio));
      try {
        ctx.volume = Math.max(0, Math.min(1, from + (to - from) * eased));
      } catch {
        /* Ignore. */
      }
      if (step >= steps) {
        this.clearFade();
        onDone?.();
      }
    }, stepMs);
  }

  constructor(apiOrigin = resolveApiOrigin()) {
    this.apiOrigin = apiOrigin;
    const stored = readStorage<unknown>(BGM_STORAGE_KEY);
    this.prefs = normalizeBgmPreferences(stored);
    this.activeTrackId = resolveTrackForContext(this.sceneContext, this.prefs);

    wx.onAudioInterruptionBegin?.(() => {
      this.handleInterruptionBegin();
    });
    wx.onAudioInterruptionEnd?.(() => {
      this.handleInterruptionEnd();
    });
  }

  private persist(): void {
    writeStorage(BGM_STORAGE_KEY, { ...this.prefs });
  }

  private pauseContext(): void {
    this.clearFade();
    if (!this.context) return;
    try {
      if (typeof this.context.pause === 'function') {
        this.context.pause();
      } else {
        this.context.stop();
      }
    } catch {
      /* Ignore audio pause errors. */
    }
  }

  private ensureContext(): WxInnerAudioContext | null {
    if (this.context) return this.context;
    if (!wx.createInnerAudioContext) return null;
    try {
      const ctx = wx.createInnerAudioContext();
      ctx.autoplay = false;
      ctx.loop = this.prefs.loopMode === 'single';
      ctx.obeyMuteSwitch = true;
      ctx.onEnded?.(() => {
        this.handleTrackEnded();
      });
      ctx.onError(() => {
        /* Audio decode/network failure must never crash or freeze the MiniGame loop. */
      });
      this.context = ctx;
      return ctx;
    } catch {
      return null;
    }
  }

  private handleTrackEnded(): void {
    if (
      !this.unlocked ||
      !this.prefs.enabled ||
      this.prefs.volume <= 0 ||
      this.hidden ||
      this.interrupted
    ) {
      return;
    }
    if (
      this.fadeTimer !== null &&
      this.loadedSrc &&
      !this.loadedSrc.endsWith(getBgmTrack(this.activeTrackId).file)
    ) {
      return;
    }
    if (this.prefs.loopMode === 'single') {
      if (this.context) {
        try {
          this.context.loop = true;
          this.context.seek?.(0);
          this.context.play();
        } catch {
          /* Ignore. */
        }
      }
      return;
    }
    const nextId = pickNextTrackOnEnd(this.activeTrackId, this.prefs.loopMode);
    this.activeTrackId = nextId;
    if (this.prefs.mode === 'manual') {
      this.prefs = normalizeBgmPreferences({ ...this.prefs, trackId: nextId });
      this.persist();
    }
    void this.syncPlayback();
  }

  private ensureSubpackage(name: BgmSubpackageName): Promise<boolean> {
    if (this.loadedSubpackages.has(name)) {
      return Promise.resolve(true);
    }
    const existing = this.inflightSubpackages.get(name);
    if (existing) {
      return existing;
    }
    if (typeof wx.loadSubpackage !== 'function') {
      return Promise.resolve(false);
    }
    const promise = new Promise<boolean>((resolve) => {
      try {
        wx.loadSubpackage!({
          name,
          success: () => {
            this.loadedSubpackages.add(name);
            resolve(true);
          },
          fail: () => {
            resolve(false);
          },
        });
      } catch {
        resolve(false);
      }
    }).finally(() => {
      this.inflightSubpackages.delete(name);
    });
    this.inflightSubpackages.set(name, promise);
    return promise;
  }

  wasJustUnlocked(withinMs = 450): boolean {
    return Date.now() - this.unlockedAt < withinMs;
  }

  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    this.unlockedAt = Date.now();
    void this.syncPlayback();
  }

  setSceneContext(ctx: BgmSceneContext): void {
    const needsInitialStart =
      this.unlocked && !this.loadedSrc && this.prefs.enabled && this.prefs.volume > 0;
    if (ctx === this.sceneContext) {
      if (needsInitialStart) {
        void this.syncPlayback();
      }
      return;
    }
    this.sceneContext = ctx;
    if (this.prefs.mode === 'auto') {
      const nextTrack = resolveTrackForContext(ctx, this.prefs);
      const changed = nextTrack !== this.activeTrackId;
      this.activeTrackId = nextTrack;
      if (changed || needsInitialStart) {
        void this.syncPlayback();
      }
    } else if (needsInitialStart) {
      void this.syncPlayback();
    }
  }

  setEnabled(enabled: boolean): void {
    this.prefs = normalizeBgmPreferences({ ...this.prefs, enabled });
    this.persist();
    void this.syncPlayback();
  }

  toggleEnabled(): void {
    this.setEnabled(!this.prefs.enabled);
  }

  setVolume(volume: number): void {
    this.prefs = normalizeBgmPreferences({ ...this.prefs, volume });
    this.persist();
    void this.syncPlayback();
  }

  stepVolume(): void {
    const next =
      this.prefs.volume >= 0.99
        ? 0
        : Math.min(1, Math.round((this.prefs.volume + 0.2) * 100) / 100);
    this.setVolume(next);
  }

  setMode(mode: BgmPlaybackMode): void {
    const patch =
      mode === 'manual' && this.prefs.mode !== 'manual'
        ? { mode, trackId: this.activeTrackId }
        : { mode };
    this.prefs = normalizeBgmPreferences({ ...this.prefs, ...patch });
    this.activeTrackId = resolveTrackForContext(this.sceneContext, this.prefs);
    this.persist();
    void this.syncPlayback();
  }

  selectTrack(trackId: BgmTrackId): void {
    this.prefs = normalizeBgmPreferences({
      ...this.prefs,
      enabled: true,
      mode: 'manual',
      trackId,
    });
    this.activeTrackId = this.prefs.trackId;
    this.persist();
    void this.syncPlayback();
  }

  setAutoMode(): void {
    this.prefs = normalizeBgmPreferences({
      ...this.prefs,
      enabled: true,
      mode: 'auto',
    });
    this.activeTrackId = resolveTrackForContext(this.sceneContext, this.prefs);
    this.persist();
    void this.syncPlayback();
  }

  setLoopMode(loopMode: BgmLoopMode): void {
    this.prefs = normalizeBgmPreferences({ ...this.prefs, loopMode });
    this.persist();
    if (this.context) {
      try {
        this.context.loop = this.prefs.loopMode === 'single';
      } catch {
        /* Ignore. */
      }
    }
  }

  cycleLoopMode(): void {
    this.setLoopMode(nextBgmLoopMode(this.prefs.loopMode));
  }

  getLoopModeLabel(): string {
    return BGM_LOOP_MODE_LABELS[this.prefs.loopMode];
  }

  getLoopModeShortLabel(): string {
    return BGM_LOOP_MODE_SHORT_LABELS[this.prefs.loopMode];
  }

  cycleTrack(): void {
    const lastTrackId = BGM_TRACKS[BGM_TRACKS.length - 1]?.id ?? 'doomed_earth';
    if (this.prefs.mode === 'auto') {
      const nextId = nextBgmTrackId(this.activeTrackId);
      this.prefs = normalizeBgmPreferences({
        ...this.prefs,
        enabled: true,
        mode: 'manual',
        trackId: nextId,
      });
    } else if (this.prefs.trackId === lastTrackId) {
      this.prefs = normalizeBgmPreferences({
        ...this.prefs,
        enabled: true,
        mode: 'auto',
      });
    } else {
      this.prefs = normalizeBgmPreferences({
        ...this.prefs,
        enabled: true,
        mode: 'manual',
        trackId: nextBgmTrackId(this.prefs.trackId),
      });
    }
    this.activeTrackId = resolveTrackForContext(this.sceneContext, this.prefs);
    this.persist();
    void this.syncPlayback();
  }

  getTrackLabel(): string {
    const meta = getBgmTrack(this.activeTrackId);
    const shortTitle = meta.title.replace(/（Inst\.）/g, '');
    return this.prefs.mode === 'auto' ? `自动·${shortTitle}` : shortTitle;
  }

  handleHide(): void {
    this.hidden = true;
    this.playSeq += 1;
    this.pauseContext();
  }

  handleShow(): void {
    this.hidden = false;
    this.resumeIfEligible();
  }

  handleInterruptionBegin(): void {
    this.interrupted = true;
    this.playSeq += 1;
    this.pauseContext();
  }

  handleInterruptionEnd(): void {
    this.interrupted = false;
    this.resumeIfEligible();
  }

  private resumeIfEligible(): void {
    if (
      !this.unlocked ||
      this.hidden ||
      this.interrupted ||
      !this.prefs.enabled ||
      this.prefs.volume <= 0
    ) {
      return;
    }
    void this.syncPlayback();
  }

  private async syncPlayback(): Promise<void> {
    const targetId = this.activeTrackId;

    if (!this.prefs.enabled || this.prefs.volume <= 0 || this.hidden || this.interrupted) {
      this.playSeq += 1;
      if (this.context) {
        try {
          this.context.loop = this.prefs.loopMode === 'single';
          if (this.prefs.volume <= 0) {
            this.context.volume = 0;
          }
        } catch {
          /* Ignore. */
        }
      }
      this.pauseContext();
      return;
    }

    if (!this.unlocked) {
      return;
    }

    const seq = ++this.playSeq;
    const track = getBgmTrack(targetId);
    const subOk = await this.ensureSubpackage(track.subpackageName);

    if (
      seq !== this.playSeq ||
      !this.prefs.enabled ||
      this.prefs.volume <= 0 ||
      this.hidden ||
      this.interrupted
    ) {
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    const resolvedSrc = subOk
      ? track.subpackagePath
      : `${this.apiOrigin}/ui/autochess-audio/bgm/${track.file}`;

    const startPlayingTrack = () => {
      if (
        seq !== this.playSeq ||
        !this.prefs.enabled ||
        this.prefs.volume <= 0 ||
        this.hidden ||
        this.interrupted
      ) {
        return;
      }
      try {
        const targetVol = this.prefs.volume;
        ctx.loop = this.prefs.loopMode === 'single';
        if (this.loadedSrc !== resolvedSrc) {
          this.loadedSrc = resolvedSrc;
          ctx.src = resolvedSrc;
          ctx.volume = this.minimal ? targetVol : Math.max(0.05, targetVol * 0.25);
          ctx.play();
          if (!this.minimal) {
            this.rampVolume(ctx, Math.max(0.05, targetVol * 0.25), targetVol, 200, seq);
          }
        } else if (ctx.paused !== false) {
          ctx.volume = this.minimal ? targetVol : Math.max(0.05, targetVol * 0.25);
          ctx.play();
          if (!this.minimal) {
            this.rampVolume(ctx, Math.max(0.05, targetVol * 0.25), targetVol, 180, seq);
          }
        } else {
          this.clearFade();
          ctx.volume = targetVol;
        }
      } catch {
        /* Swallow unexpected native audio bridge errors. */
      }
    };

    if (this.loadedSrc && this.loadedSrc !== resolvedSrc && ctx.paused !== true && !this.minimal) {
      const startVol = typeof ctx.volume === 'number' ? ctx.volume : this.prefs.volume;
      this.rampVolume(ctx, startVol, 0.02, 96, seq, startPlayingTrack);
    } else {
      startPlayingTrack();
    }
  }

  dispose(): void {
    this.playSeq += 1;
    this.clearFade();
    if (this.context) {
      try {
        this.context.stop();
        this.context.destroy();
      } catch {
        /* Ignore. */
      }
      this.context = null;
      this.loadedSrc = '';
    }
  }
}
