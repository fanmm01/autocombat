import {
  FeedbackMixer,
  SOUNDS,
  motionSettings,
  type MotionSettings,
  type Sound,
} from '@shared/autochess/playback/feedback';
import type { MenuCue } from '@shared/shared/bgm';
import { readStorage, writeStorage } from '../platform/wechat/storage';
import type { ImpactTier } from './impactDirector';

export type CombatSfxCue = 'hit' | 'hit_crit' | 'block' | 'ko' | 'cast';
export type WxMotionSettings = MotionSettings & { shakeScale?: number };

export const SHAKE_SCALE_PRESETS: readonly { value: number; label: string }[] = [
  { value: 0.6, label: '柔和 60%' },
  { value: 0.8, label: '适中 80%' },
  { value: 1.0, label: '标准 100%' },
  { value: 1.25, label: '强劲 125%' },
  { value: 1.5, label: '澎湃 150%' },
];

export function normalizeShakeScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1.0;
  let best = SHAKE_SCALE_PRESETS[2].value;
  let bestDiff = Infinity;
  for (const preset of SHAKE_SCALE_PRESETS) {
    const diff = Math.abs(preset.value - value);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = preset.value;
    }
  }
  return best;
}

interface CombatSfxConfig {
  cue: CombatSfxCue;
  cooldownMs: number;
  volumeScale: number;
  priority: number;
  durationMs: number;
}

const IMPACT_SFX_MAP: Record<ImpactTier, CombatSfxConfig> = {
  light: { cue: 'hit', cooldownMs: 110, volumeScale: 0.85, priority: 1, durationMs: 140 },
  heavy: { cue: 'hit', cooldownMs: 110, volumeScale: 1.12, priority: 2, durationMs: 160 },
  block: { cue: 'block', cooldownMs: 140, volumeScale: 0.96, priority: 2, durationMs: 160 },
  crit: { cue: 'hit_crit', cooldownMs: 140, volumeScale: 1.16, priority: 3, durationMs: 210 },
  ko: { cue: 'ko', cooldownMs: 200, volumeScale: 1.2, priority: 4, durationMs: 320 },
  ultimate: { cue: 'cast', cooldownMs: 220, volumeScale: 1.12, priority: 4, durationMs: 260 },
};

const HAPTIC_SPEC: Partial<Record<ImpactTier, { type: 'light' | 'medium' | 'heavy'; priority: number; cooldownMs: number }>> = {
  heavy: { type: 'light', priority: 1, cooldownMs: 180 },
  block: { type: 'light', priority: 1, cooldownMs: 180 },
  crit: { type: 'medium', priority: 2, cooldownMs: 180 },
  ko: { type: 'heavy', priority: 3, cooldownMs: 220 },
  ultimate: { type: 'heavy', priority: 3, cooldownMs: 240 },
};

export class WxFeedback {
  readonly mixer: FeedbackMixer;
  private combat = false;
  private audio = new Map<Sound, { context: WxInnerAudioContext; ready: boolean }>();
  private combatAudio = new Map<
    CombatSfxCue,
    { context: WxInnerAudioContext; ready: boolean; pendingPlay: boolean; pendingVolume: number }
  >();
  private lastCombatCueAt = new Map<CombatSfxCue, number>();
  private combatVoices: { cue: CombatSfxCue; until: number; priority: number }[] = [];
  private lastHapticAt = -Infinity;
  private lastHapticPriority = 0;
  private menuAudio = new Map<
    MenuCue,
    { context: WxInnerAudioContext; ready: boolean; pendingPlay: boolean }
  >();
  private lastMenuCueAt = new Map<MenuCue, number>();
  private interrupted = false;
  private loadTimer: number | null = null;
  private loadGeneration = 0;
  constructor() {
    const stored = readStorage<Partial<WxMotionSettings>>('autochess-motion-v1');
    const resolved: WxMotionSettings = {
      ...motionSettings(stored ?? { shake: true }),
      shakeScale: normalizeShakeScale(stored?.shakeScale),
    };
    this.mixer = new FeedbackMixer(
      resolved,
      {
        ready: (sound) => !this.interrupted && this.audio.get(sound)?.ready === true,
        play: (sound, volume) => {
          const a = this.audio.get(sound);
          if (a) {
            a.context.volume = volume;
            a.context.stop();
            a.context.play();
          }
        },
        stop: (sound) => {
          try {
            this.audio.get(sound)?.context.stop();
          } catch {
            /* Already disposed. */
          }
        },
        vibrate: () => wx.vibrateShort?.({ type: 'light', fail: () => {} }),
        dispose: () => this.release(),
      },
    );
    wx.onAudioInterruptionBegin?.(() => {
      this.interrupted = true;
      this.mixer.stop();
      this.stopCombatSfx();
    });
    wx.onAudioInterruptionEnd?.(() => {
      this.interrupted = false;
    });
  }
  get settings(): WxMotionSettings {
    return this.mixer.settings as WxMotionSettings;
  }
  get shakeScale(): number {
    return normalizeShakeScale(this.settings.shakeScale);
  }
  setShakeScale(scale: number): void {
    this.settings.shakeScale = normalizeShakeScale(scale);
    this.save();
  }
  cycleShakeScale(): number {
    const current = this.shakeScale;
    const idx = SHAKE_SCALE_PRESETS.findIndex(p => Math.abs(p.value - current) < 0.01);
    const next = SHAKE_SCALE_PRESETS[(idx + 1) % SHAKE_SCALE_PRESETS.length].value;
    this.setShakeScale(next);
    return next;
  }
  getShakeScaleLabel(): string {
    const current = this.shakeScale;
    return SHAKE_SCALE_PRESETS.find(p => Math.abs(p.value - current) < 0.01)?.label ?? '标准 100%';
  }
  save(): void {
    writeStorage('autochess-motion-v1', { ...this.settings, shakeScale: this.shakeScale });
    if (!this.settings.sound) {
      this.mixer.stop();
      this.stopCombatSfx();
    }
  }
  unlock(): void {
    this.mixer.unlocked = true;
    this.load();
  }
  private load(): void {
    if (
      !wx.createInnerAudioContext ||
      this.audio.size ||
      this.loadTimer !== null ||
      !this.mixer.foreground
    )
      return;
    const generation = ++this.loadGeneration;
    let index = 0;
    // Native audio creation crosses the JS bridge. Spread work across event-loop turns.
    const next = () => {
      this.loadTimer = null;
      if (generation !== this.loadGeneration || !this.mixer.foreground) return;
      const sounds = SOUNDS.filter(sound => !['cast', 'hit', 'summon'].includes(sound));
      const sound = sounds[index++];
      if (!sound) return;
      try {
        const context = wx.createInnerAudioContext!();
        const entry = { context, ready: false };
        this.audio.set(sound, entry);
        context.autoplay = false;
        context.loop = false;
        context.obeyMuteSwitch = true;
        context.onCanplay(() => {
          entry.ready = true;
        });
        context.onError(() => {
          entry.ready = false;
        });
        context.src = `assets/audio/${sound}.wav`;
      } catch {
        /* Unsupported audio is silent. */
      }
      if (index < sounds.length) this.loadTimer = setTimeout(next, 32);
    };
    this.loadTimer = setTimeout(next, 0);
  }
  setCombat(active: boolean): void {
    if (this.combat === active) return;
    this.combat = active;
    this.mixer.stop();
    if (!active) this.stopCombatSfx();
  }
  play(sound: Sound, haptic = false, menu = false): void {
    if (['cast', 'hit', 'summon'].includes(sound)) return;
    if (this.combat && !menu && !['augment', 'win', 'lose'].includes(sound)) return;
    this.mixer.play(sound, haptic);
  }
  /**
   * Fires WeChat native tiered short vibration (`light` / `medium` / `heavy`)
   * with priority preemption and anti-fatigue cooldowns, independent of audio mute state.
   */
  triggerHaptic(tier: ImpactTier, speed = 1): boolean {
    if (
      !this.mixer.foreground ||
      !this.mixer.unlocked ||
      !this.settings.vibration ||
      this.settings.quality === 'minimal' ||
      !wx.vibrateShort
    ) {
      return false;
    }
    const spec = HAPTIC_SPEC[tier];
    if (!spec) return false;
    if (speed >= 4 && spec.priority < 3) return false;
    const now = Date.now();
    const elapsed = now - this.lastHapticAt;
    const minGap = speed >= 4 ? 320 : spec.cooldownMs;
    const canPreempt = spec.priority > this.lastHapticPriority && elapsed >= 60;
    if (elapsed < minGap && !canPreempt) return false;

    this.lastHapticAt = now;
    this.lastHapticPriority = spec.priority;
    try {
      wx.vibrateShort({ type: spec.type, fail: () => {} });
      return true;
    } catch {
      return false;
    }
  }
  /**
   * Plays a throttled, max-2-voice combat impact SFX cue (auto-silenced at 4x speed or minimal quality).
   */
  playCombatSfx(tier: ImpactTier, speed = 1): boolean {
    if (
      speed >= 4 ||
      !this.mixer.foreground ||
      !this.mixer.unlocked ||
      this.interrupted ||
      !this.settings.sound ||
      this.settings.volume <= 0 ||
      this.settings.quality === 'minimal' ||
      !wx.createInnerAudioContext
    ) {
      return false;
    }
    const cfg = IMPACT_SFX_MAP[tier];
    const now = Date.now();
    const lastAt = this.lastCombatCueAt.get(cfg.cue) ?? -Infinity;
    const minGap = speed >= 2 ? Math.round(cfg.cooldownMs * 1.25) : cfg.cooldownMs;
    if (now - lastAt < minGap) return false;

    this.combatVoices = this.combatVoices.filter(v => v.until > now);
    if (this.combatVoices.length >= 2) {
      const lowest = this.combatVoices.reduce((a, b) => (a.priority <= b.priority ? a : b));
      if (lowest.priority > cfg.priority) return false;
      try {
        this.combatAudio.get(lowest.cue)?.context.stop();
      } catch {
        /* Ignore stop error. */
      }
      this.combatVoices.splice(this.combatVoices.indexOf(lowest), 1);
    }

    const volume = Math.max(0.02, Math.min(1, this.settings.volume * cfg.volumeScale));
    this.lastCombatCueAt.set(cfg.cue, now);
    const existingIdx = this.combatVoices.findIndex(v => v.cue === cfg.cue);
    if (existingIdx >= 0) this.combatVoices.splice(existingIdx, 1);
    this.combatVoices.push({ cue: cfg.cue, until: now + cfg.durationMs, priority: cfg.priority });

    let entry = this.combatAudio.get(cfg.cue);
    if (!entry) {
      try {
        const context = wx.createInnerAudioContext!();
        entry = { context, ready: false, pendingPlay: true, pendingVolume: volume };
        this.combatAudio.set(cfg.cue, entry);
        context.autoplay = false;
        context.loop = false;
        context.obeyMuteSwitch = true;
        context.volume = volume;
        context.onCanplay(() => {
          if (!entry) return;
          entry.ready = true;
          if (
            entry.pendingPlay &&
            this.mixer.foreground &&
            !this.interrupted &&
            this.settings.sound &&
            this.settings.volume > 0 &&
            this.settings.quality !== 'minimal'
          ) {
            entry.pendingPlay = false;
            try {
              context.volume = entry.pendingVolume;
              context.play();
            } catch {
              /* Ignore playback error. */
            }
          }
        });
        context.onError(() => {
          if (!entry) return;
          entry.ready = false;
          entry.pendingPlay = false;
        });
        context.src = `assets/audio/${cfg.cue}.wav`;
        return true;
      } catch {
        return false;
      }
    }

    if (!entry.ready) {
      entry.pendingPlay = true;
      entry.pendingVolume = volume;
      return true;
    }
    try {
      entry.context.volume = volume;
      entry.context.stop();
      entry.context.play();
      return true;
    } catch {
      return false;
    }
  }
  /**
   * Unified combat hit feedback: tiered haptics + throttled impact SFX + optional BGM ducking.
   */
  triggerCombatImpact(
    tier: ImpactTier,
    speed = 1,
    bgm?: { duck?: (depth?: number, holdMs?: number) => void },
  ): void {
    this.triggerHaptic(tier, speed);
    const played = this.playCombatSfx(tier, speed);
    if (played && speed < 4 && (tier === 'ko' || tier === 'ultimate')) {
      bgm?.duck?.(0.72, tier === 'ultimate' ? 160 : 120);
    }
  }
  private stopCombatSfx(): void {
    this.combatVoices.length = 0;
    for (const c of this.combatAudio.values()) {
      c.pendingPlay = false;
      try {
        c.context.stop();
      } catch {
        /* Ignore. */
      }
    }
  }
  playMenu(cue: MenuCue = 'menu_tab'): void {
    if (
      !this.mixer.foreground ||
      !this.mixer.unlocked ||
      this.interrupted ||
      !this.settings.sound ||
      this.settings.volume <= 0 ||
      !wx.createInnerAudioContext
    ) {
      return;
    }
    const now = Date.now();
    const minGap = cue === 'menu_hover' ? 70 : 45;
    if (now - (this.lastMenuCueAt.get(cue) ?? -Infinity) < minGap) return;
    this.lastMenuCueAt.set(cue, now);

    let entry = this.menuAudio.get(cue);
    if (!entry) {
      try {
        const context = wx.createInnerAudioContext!();
        entry = { context, ready: false, pendingPlay: true };
        this.menuAudio.set(cue, entry);
        context.autoplay = false;
        context.loop = false;
        context.obeyMuteSwitch = true;
        context.volume = this.settings.volume;
        context.onCanplay(() => {
          if (!entry) return;
          entry.ready = true;
          if (
            entry.pendingPlay &&
            this.mixer.foreground &&
            !this.interrupted &&
            this.settings.sound &&
            this.settings.volume > 0
          ) {
            entry.pendingPlay = false;
            try {
              context.volume = this.settings.volume;
              context.play();
            } catch {
              /* Ignore playback error. */
            }
          }
        });
        context.onError(() => {
          if (!entry) return;
          entry.ready = false;
          entry.pendingPlay = false;
        });
        context.src = `assets/audio/menu/${cue}.wav`;
      } catch {
        /* Unsupported audio stays silent. */
      }
      return;
    }

    if (!entry.ready) {
      entry.pendingPlay = true;
      return;
    }
    try {
      entry.context.volume = this.settings.volume;
      entry.context.stop();
      entry.context.play();
    } catch {
      /* Audio failure never interrupts menu interaction. */
    }
  }
  setForeground(active: boolean): void {
    this.mixer.setForeground(active);
    if (!active) this.release();
    else if (this.mixer.unlocked) this.load();
  }
  private release(): void {
    this.loadGeneration++;
    if (this.loadTimer !== null) clearTimeout(this.loadTimer);
    this.loadTimer = null;
    for (const a of this.audio.values()) {
      try {
        a.context.stop();
        a.context.destroy();
      } catch {
        /* Optional API. */
      }
    }
    this.audio.clear();
    this.combatVoices.length = 0;
    for (const c of this.combatAudio.values()) {
      try {
        c.context.stop();
        c.context.destroy();
      } catch {
        /* Optional API. */
      }
    }
    this.combatAudio.clear();
    for (const m of this.menuAudio.values()) {
      try {
        m.context.stop();
        m.context.destroy();
      } catch {
        /* Optional API. */
      }
    }
    this.menuAudio.clear();
  }
}
