export type Sound =
  | 'click'
  | 'purchase'
  | 'reroll'
  | 'sell'
  | 'drop'
  | 'merge'
  | 'cast'
  | 'hit'
  | 'summon'
  | 'augment'
  | 'win'
  | 'lose';
export const SOUNDS: Sound[] = [
  'click',
  'purchase',
  'reroll',
  'sell',
  'drop',
  'merge',
  'cast',
  'hit',
  'summon',
  'augment',
  'win',
  'lose',
];
export interface MotionSettings {
  quality: 'standard' | 'smooth' | 'minimal';
  sound: boolean;
  volume: number;
  vibration: boolean;
  shake: boolean;
  flash: boolean;
}
export const DEFAULT_MOTION: MotionSettings = {
  quality: 'standard',
  sound: true,
  volume: 0.35,
  vibration: true,
  shake: false,
  flash: false,
};
export function motionSettings(value: Partial<MotionSettings> | null): MotionSettings {
  const v = value ?? {};
  return {
    quality: ['standard', 'smooth', 'minimal'].includes(v.quality ?? '') ? v.quality! : 'standard',
    sound: typeof v.sound === 'boolean' ? v.sound : true,
    volume:
      typeof v.volume === 'number' && Number.isFinite(v.volume)
        ? Math.max(0, Math.min(1, v.volume))
        : 0.35,
    vibration: typeof v.vibration === 'boolean' ? v.vibration : true,
    shake: v.shake === true,
    flash: v.flash === true,
  };
}
export interface FeedbackAdapter {
  ready(sound: Sound): boolean;
  play(sound: Sound, volume: number): void;
  stop(sound: Sound): void;
  vibrate(): void;
  dispose(): void;
}
export class FeedbackMixer {
  unlocked = false;
  foreground = true;
  private last = new Map<Sound, number>();
  private lanes: { sound: Sound; until: number; priority: number }[] = [];
  private lastVibration = -Infinity;
  constructor(
    public settings: MotionSettings,
    private adapter: FeedbackAdapter,
    private now: () => number = Date.now,
  ) {}
  get voices(): number {
    this.expire();
    return this.lanes.length;
  }
  private expire(): void {
    const now = this.now();
    this.lanes = this.lanes.filter((v) => v.until > now);
  }
  play(sound: Sound, haptic = false): void {
    if (!this.foreground || !this.unlocked) return;
    const now = this.now();
    if (haptic && this.settings.vibration && now - this.lastVibration >= 800) {
      this.lastVibration = now;
      try {
        this.adapter.vibrate();
      } catch {
        /* Optional hardware. */
      }
    }
    if (
      !this.settings.sound ||
      !this.settings.volume ||
      now - (this.last.get(sound) ?? -Infinity) < 80
    )
      return;
    if (!this.adapter.ready(sound)) return;
    this.expire();
    const priority = ['merge', 'win', 'lose'].includes(sound) ? 2 : sound === 'click' ? 0 : 1;
    if (this.lanes.length >= 4) {
      const lowest = this.lanes.reduce((a, b) => (a.priority <= b.priority ? a : b));
      if (lowest.priority >= priority) return;
      this.adapter.stop(lowest.sound);
      this.lanes.splice(this.lanes.indexOf(lowest), 1);
    }
    const existing = this.lanes.findIndex((v) => v.sound === sound);
    if (existing >= 0) {
      this.adapter.stop(sound);
      this.lanes.splice(existing, 1);
    }
    try {
      this.adapter.play(sound, this.settings.volume);
      this.last.set(sound, now);
      this.lanes.push({ sound, until: now + 700, priority });
    } catch {
      /* Audio failures do not interrupt gameplay. */
    }
  }
  stop(): void {
    for (const v of this.lanes) this.adapter.stop(v.sound);
    this.lanes.length = 0;
  }
  setForeground(active: boolean): void {
    this.foreground = active;
    if (!active) this.stop();
  }
  dispose(): void {
    this.stop();
    this.adapter.dispose();
  }
}
