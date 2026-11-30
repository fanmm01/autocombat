import {
  FeedbackMixer,
  SOUNDS,
  motionSettings,
  type MotionSettings,
  type Sound,
} from './playback/feedback';

export function createBrowserFeedback() {
  const sounds = new Map<Sound, HTMLAudioElement>();
  let saved: Partial<MotionSettings> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem('autochess-motion-v1') ?? 'null');
  } catch {
    /* Defaults. */
  }
  const mixer = new FeedbackMixer(motionSettings(saved), {
    ready: (sound) => (sounds.get(sound)?.readyState ?? 0) >= 2,
    play: (sound, volume) => {
      const audio = sounds.get(sound);
      if (audio) {
        audio.volume = volume;
        audio.currentTime = 0;
        void audio.play().catch(() => {});
      }
    },
    stop: (sound) => {
      sounds.get(sound)?.pause();
    },
    vibrate: () => {},
    dispose: () => {
      for (const audio of sounds.values()) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      sounds.clear();
    },
  });
  const unlock = () => {
    mixer.unlocked = true;
    if (!sounds.size)
      for (const sound of SOUNDS) {
        const audio = new Audio(`${import.meta.env.BASE_URL}autochess-audio/${sound}.wav`);
        audio.preload = 'auto';
        audio.load();
        sounds.set(sound, audio);
      }
  };
  const visibility = () => mixer.setForeground(!document.hidden);
  document.addEventListener('pointerdown', unlock);
  document.addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', visibility);
  return {
    mixer,
    save: () => {
      try {
        localStorage.setItem('autochess-motion-v1', JSON.stringify(mixer.settings));
      } catch {
        /* Storage may be unavailable. */
      }
      if (!mixer.settings.sound) mixer.stop();
    },
    dispose: () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', visibility);
      mixer.dispose();
    },
  };
}
