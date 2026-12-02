import { apiRequest } from '../platform/wechat/transport';
import { withEncyclopedia, type CatalogCharacter } from '@shared/encyclopedia/encyclopedia';
import type { BattleEvent, Character, Effect, Snapshot } from '@shared/shared/types';

export type { BattleEvent, Character, Effect, Snapshot };
export interface ClassicProfile { coins: number; starters: string[]; unlocked: string[]; prices: Record<string, number> }
export interface ClassicRoom {
  code: string; me: string; revision: number; running: boolean; speed: number;
  controls: Record<string, string>; snapshot: Snapshot; classic: Effect;
  history?: BattleEvent[]; latest_event?: BattleEvent | null;
  tournament?: { id: string; series?: string; score?: number[] | null; best_of?: number | null; stage?: string | null };
}
export interface ClassicPoll {
  events: BattleEvent[]; reset: boolean; running: boolean; speed: number;
  controls: Record<string, string>; classic?: Effect;
}
export interface ClassicMergedOption {
  index: number; label: string; command: string; targets: string[]; recommended: string; available: boolean; reason?: string; mp_cost?: number | string;
}
export interface ClassicChoice {
  name: string; command: string; targets: string[]; recommended: string; index: number;
  recommended_command?: string; recommended_params?: Record<string, number | string>;
  merged_targeted?: boolean; merged_options?: ClassicMergedOption[];
}
export const classicRequest = apiRequest;
let sequence = 0;
export function classicRequestId(): string { return `classic-${Date.now()}-${++sequence}-${Math.random().toString(36).slice(2)}`; }
export async function classicCatalog(): Promise<Character[]> {
  const data = await apiRequest<{ characters: CatalogCharacter[]; summon_templates: Effect; item_templates: Effect }>('/catalog');
  return data.characters.map(c => withEncyclopedia({ ...c, summon_templates: data.summon_templates, item_templates: data.item_templates }))
    .sort((a, b) => Number(a.serial.slice(1)) - Number(b.serial.slice(1)));
}
export const getClassicProfile = () => apiRequest<ClassicProfile>('/classic/profile');
export const getClassicRoom = (code: string) => apiRequest<ClassicRoom>(`/rooms/${code}`);
