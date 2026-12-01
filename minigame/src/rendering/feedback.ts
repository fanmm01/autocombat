import {
  FeedbackMixer,
  SOUNDS,
  motionSettings,
  type MotionSettings,
  type Sound,
} from '@shared/autochess/playback/feedback';
import { readStorage, writeStorage } from '../platform/wechat/storage';

export class WxFeedback {
  readonly mixer: FeedbackMixer;
  private combat = false;
  private audio = new Map<Sound, { context: WxInnerAudioContext; ready: boolean }>();
  private interrupted = false;
  private loadTimer: number | null = null;
  private loadGeneration = 0;
  constructor() {
    const stored = readStorage<Partial<MotionSettings>>('autochess-motion-v1');
    this.mixer = new FeedbackMixer(
      motionSettings(stored ?? { shake: true }),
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
    });
    wx.onAudioInterruptionEnd?.(() => {
      this.interrupted = false;
    });
  }
  get settings(): MotionSettings {
    return this.mixer.settings;
  }
  save(): void {
    writeStorage('autochess-motion-v1', this.settings);
    if (!this.settings.sound) this.mixer.stop();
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
    this.combat = active; this.mixer.stop();
  }
  play(sound: Sound, haptic = false, menu = false): void {
    if (['cast', 'hit', 'summon'].includes(sound)) return;
    if (this.combat && !menu && !['augment', 'win', 'lose'].includes(sound)) return;
    this.mixer.play(sound, haptic);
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
  }
}
