export type BgmTrackId =
  | 'overture'
  | 'paradise_dance'
  | 'birds_fish_scherzo'
  | 'life_development'
  | 'doomed_earth'
  | 'wonderland_capriccio';

export type BgmSceneContext =
  | 'lobby'
  | 'home'
  | 'prep'
  | 'shop'
  | 'rooms'
  | 'victory'
  | 'casual'
  | 'library'
  | 'story'
  | 'setup'
  | 'midgame'
  | 'combat'
  | 'battle'
  | 'boss';

export type BgmSubpackageName = 'bgm1' | 'bgm2' | 'bgm3' | 'bgm4';

export type BgmPlaybackMode = 'auto' | 'manual';

export type BgmLoopMode = 'sequence' | 'single' | 'shuffle';

export const BGM_LOOP_MODES: readonly BgmLoopMode[] = [
  'sequence',
  'single',
  'shuffle',
] as const;

export const BGM_LOOP_MODE_LABELS: Record<BgmLoopMode, string> = {
  sequence: '顺序播放',
  single: '单曲循环',
  shuffle: '随机播放',
};

export const BGM_LOOP_MODE_SHORT_LABELS: Record<BgmLoopMode, string> = {
  sequence: '顺序',
  single: '单曲',
  shuffle: '随机',
};

export const MENU_SFX_CUES = [
  'menu_hover',
  'menu_tab',
  'menu_open',
  'menu_close',
] as const;

export type MenuCue = (typeof MENU_SFX_CUES)[number];

export interface BgmTrackMeta {
  id: BgmTrackId;
  title: string;
  albumTrack: string;
  style: string;
  file: string;
  webUrl: string;
  subpackageName: BgmSubpackageName;
  subpackagePath: string;
  defaultContexts: readonly BgmSceneContext[];
}

export interface BgmPreferences {
  enabled: boolean;
  volume: number;
  mode: BgmPlaybackMode;
  loopMode: BgmLoopMode;
  trackId: BgmTrackId;
}

export const BGM_STORAGE_KEY = 'autocombat-bgm-v1';

export const DEFAULT_BGM_PREFERENCES: BgmPreferences = {
  enabled: true,
  volume: 0.45,
  mode: 'auto',
  loopMode: 'sequence',
  trackId: 'overture',
};

export const BGM_TRACKS: readonly BgmTrackMeta[] = [
  {
    id: 'overture',
    title: '序曲（Inst.）',
    albumTrack: '0. 序曲（Inst.）',
    style: '梦幻逐步升维（浪漫主义圆舞曲）',
    file: '00_overture.mp3',
    webUrl: '/ui/autochess-audio/bgm/00_overture.mp3',
    subpackageName: 'bgm1',
    subpackagePath: 'subpkg-bgm-1/00_overture.mp3',
    defaultContexts: ['lobby', 'home'],
  },
  {
    id: 'paradise_dance',
    title: '天堂漫游舞',
    albumTrack: '6. 天堂漫游舞',
    style: '迷幻流行',
    file: '06_paradise_dance.mp3',
    webUrl: '/ui/autochess-audio/bgm/06_paradise_dance.mp3',
    subpackageName: 'bgm1',
    subpackagePath: 'subpkg-bgm-1/06_paradise_dance.mp3',
    defaultContexts: ['prep', 'shop', 'rooms'],
  },
  {
    id: 'birds_fish_scherzo',
    title: '花鸟鱼谐谑曲（Inst.）',
    albumTrack: '10. 花鸟鱼谐谑曲（Inst.）',
    style: '欢快室内乐谐谑曲',
    file: '10_birds_fish_scherzo.mp3',
    webUrl: '/ui/autochess-audio/bgm/10_birds_fish_scherzo.mp3',
    subpackageName: 'bgm2',
    subpackagePath: 'subpkg-bgm-2/10_birds_fish_scherzo.mp3',
    defaultContexts: ['victory', 'casual', 'library'],
  },
  {
    id: 'life_development',
    title: '生命展开部（Inst.）',
    albumTrack: '11. 生命展开部（Inst.）',
    style: '小调抒情',
    file: '11_life_development.mp3',
    webUrl: '/ui/autochess-audio/bgm/11_life_development.mp3',
    subpackageName: 'bgm2',
    subpackagePath: 'subpkg-bgm-2/11_life_development.mp3',
    defaultContexts: ['story', 'setup', 'midgame'],
  },
  {
    id: 'doomed_earth',
    title: '在濒临毁灭的大地上（Inst.）',
    albumTrack: '16. 在濒临毁灭的大地上（Inst.）',
    style: '迷幻/黑色摇滚',
    file: '16_doomed_earth.mp3',
    webUrl: '/ui/autochess-audio/bgm/16_doomed_earth.mp3',
    subpackageName: 'bgm3',
    subpackagePath: 'subpkg-bgm-3/16_doomed_earth.mp3',
    defaultContexts: ['combat', 'battle', 'boss'],
  },
  {
    id: 'wonderland_capriccio',
    title: '梦游仙境绮想曲',
    albumTrack: '17. 梦游仙境绮想曲',
    style: '迷幻重编纯音乐',
    file: '17_wonderland_capriccio.mp3',
    webUrl: '/ui/autochess-audio/bgm/17_wonderland_capriccio.mp3',
    subpackageName: 'bgm4',
    subpackagePath: 'subpkg-bgm-4/17_wonderland_capriccio.mp3',
    defaultContexts: [],
  },
] as const;

const TRACK_BY_ID: Record<BgmTrackId, BgmTrackMeta> = Object.fromEntries(
  BGM_TRACKS.map((t) => [t.id, t]),
) as Record<BgmTrackId, BgmTrackMeta>;

const CONTEXT_TO_TRACK: Record<BgmSceneContext, BgmTrackId> = (() => {
  const map = {} as Record<BgmSceneContext, BgmTrackId>;
  for (const track of BGM_TRACKS) {
    for (const ctx of track.defaultContexts) {
      map[ctx] = track.id;
    }
  }
  return map;
})();

export function isBgmTrackId(value: unknown): value is BgmTrackId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TRACK_BY_ID, value);
}

export function isBgmLoopMode(value: unknown): value is BgmLoopMode {
  return value === 'sequence' || value === 'single' || value === 'shuffle';
}

export function getBgmTrack(id: BgmTrackId): BgmTrackMeta {
  return TRACK_BY_ID[id] ?? TRACK_BY_ID.overture;
}

export function nextBgmTrackId(current: BgmTrackId): BgmTrackId {
  const idx = BGM_TRACKS.findIndex((t) => t.id === current);
  const nextIdx = idx < 0 ? 0 : (idx + 1) % BGM_TRACKS.length;
  return BGM_TRACKS[nextIdx].id;
}

export function nextBgmLoopMode(current: BgmLoopMode): BgmLoopMode {
  const idx = BGM_LOOP_MODES.indexOf(current);
  return BGM_LOOP_MODES[idx < 0 ? 0 : (idx + 1) % BGM_LOOP_MODES.length];
}

export function pickNextTrackOnEnd(
  current: BgmTrackId,
  loopMode: BgmLoopMode,
  rng: () => number = Math.random,
): BgmTrackId {
  if (loopMode === 'single') {
    return isBgmTrackId(current) ? current : DEFAULT_BGM_PREFERENCES.trackId;
  }
  if (loopMode === 'shuffle') {
    const candidates = BGM_TRACKS.filter((t) => t.id !== current);
    if (candidates.length === 0) {
      return isBgmTrackId(current) ? current : DEFAULT_BGM_PREFERENCES.trackId;
    }
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
    return candidates[Math.floor(clamped * candidates.length)].id;
  }
  return nextBgmTrackId(current);
}

export function normalizeBgmPreferences(raw: unknown): BgmPreferences {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>;
        }
      } catch {
        obj = null;
      }
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  if (!obj) {
    return { ...DEFAULT_BGM_PREFERENCES };
  }

  const enabled =
    typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_BGM_PREFERENCES.enabled;

  const rawVol = typeof obj.volume === 'number' ? obj.volume : Number(obj.volume);
  const volume =
    Number.isFinite(rawVol)
      ? Math.max(0, Math.min(1, Math.round(rawVol * 100) / 100))
      : DEFAULT_BGM_PREFERENCES.volume;

  const mode: BgmPlaybackMode =
    obj.mode === 'manual' || obj.mode === 'auto'
      ? obj.mode
      : DEFAULT_BGM_PREFERENCES.mode;

  const loopMode: BgmLoopMode = isBgmLoopMode(obj.loopMode)
    ? obj.loopMode
    : DEFAULT_BGM_PREFERENCES.loopMode;

  const trackId: BgmTrackId = isBgmTrackId(obj.trackId)
    ? obj.trackId
    : DEFAULT_BGM_PREFERENCES.trackId;

  return { enabled, volume, mode, loopMode, trackId };
}

export function resolveTrackForContext(
  ctx: BgmSceneContext,
  prefs: BgmPreferences,
): BgmTrackId {
  if (prefs.mode === 'manual') {
    return isBgmTrackId(prefs.trackId) ? prefs.trackId : DEFAULT_BGM_PREFERENCES.trackId;
  }
  return CONTEXT_TO_TRACK[ctx] ?? 'overture';
}
