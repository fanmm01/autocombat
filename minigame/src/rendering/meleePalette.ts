import type { Effect } from '../net/classicApi';

export interface MeleeTeamVisual {
  id: string;
  name: string;
  short: string;
  color: string;
  barColor: string;
  zoneFill: string;
  zoneStroke: string;
  badgeBg: string;
}

export const MELEE_TEAM_VISUALS: readonly MeleeTeamVisual[] = [
  {
    id: 'Y',
    name: '星辉小队',
    short: '星辉',
    color: '#5ce1d0',
    barColor: '#48d68d',
    zoneFill: 'rgba(92, 225, 208, 0.16)',
    zoneStroke: '#5ce1d0',
    badgeBg: 'rgba(92, 225, 208, 0.15)',
  },
  {
    id: 'X',
    name: '晨曦小队',
    short: '晨曦',
    color: '#f16c8d',
    barColor: '#f16c8d',
    zoneFill: 'rgba(241, 108, 141, 0.16)',
    zoneStroke: '#f16c8d',
    badgeBg: 'rgba(241, 108, 141, 0.15)',
  },
  {
    id: 'Z',
    name: '翠影小队',
    short: '翠影',
    color: '#6ee787',
    barColor: '#52c97a',
    zoneFill: 'rgba(110, 231, 135, 0.16)',
    zoneStroke: '#6ee787',
    badgeBg: 'rgba(110, 231, 135, 0.15)',
  },
  {
    id: 'W',
    name: '绯月小队',
    short: '绯月',
    color: '#f5a642',
    barColor: '#f5a642',
    zoneFill: 'rgba(245, 166, 66, 0.16)',
    zoneStroke: '#f5a642',
    badgeBg: 'rgba(245, 166, 66, 0.15)',
  },
  {
    id: 'V',
    name: '紫微小队',
    short: '紫微',
    color: '#b08eff',
    barColor: '#a280ff',
    zoneFill: 'rgba(176, 142, 255, 0.16)',
    zoneStroke: '#b08eff',
    badgeBg: 'rgba(176, 142, 255, 0.15)',
  },
] as const;

const VISUAL_BY_ID: Record<string, MeleeTeamVisual> = Object.fromEntries(
  MELEE_TEAM_VISUALS.map(v => [v.id, v]),
);

export function meleeTeamIdsFor(count: 3 | 5): string[] {
  return MELEE_TEAM_VISUALS.slice(0, count).map(v => v.id);
}

export function resolveMeleeTeamVisual(teamId: string, snapshot?: Effect | null): MeleeTeamVisual {
  const fromSnap = (snapshot?.teams as Effect[] | undefined)?.find(t => t.id === teamId);
  const preset = VISUAL_BY_ID[teamId] ?? MELEE_TEAM_VISUALS[0];
  if (!fromSnap) return preset;
  return {
    id: teamId,
    name: String(fromSnap.name || preset.name),
    short: String(fromSnap.short || preset.short),
    color: String(fromSnap.color || preset.color),
    barColor: String(fromSnap.bar_color || preset.barColor),
    zoneFill: String(fromSnap.zone_fill || preset.zoneFill),
    zoneStroke: String(fromSnap.zone_stroke || preset.zoneStroke),
    badgeBg: preset.badgeBg,
  };
}

export function placementMedalLabel(rank: number): string {
  if (rank === 1) return '冠军 #1';
  if (rank === 2) return '亚军 #2';
  if (rank === 3) return '季军 #3';
  return `第 ${rank} 名`;
}

export function placementMedalColor(rank: number): string {
  if (rank === 1) return '#f4c86a';
  if (rank === 2) return '#c8d6f0';
  if (rank === 3) return '#e29e6c';
  return '#8b96bd';
}
