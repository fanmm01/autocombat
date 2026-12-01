import { apiRequest } from '../platform/wechat/transport';
import { withEncyclopedia, type CatalogCharacter } from '@shared/encyclopedia/encyclopedia';
import type { Character, Effect } from '@shared/shared/types';

export type { Character, Effect };
export interface ClassicProfile { coins: number; starters: string[]; unlocked: string[]; prices: Record<string, number> }
export interface ClassicRoom {
  code: string; me: string; revision: number; running: boolean; speed: number;
  controls: Record<string, string>; snapshot: Effect; classic: Effect;
  history?: Effect[]; latest_event?: Effect; tournament?: { id: string };
}
export interface ClassicChoice { name: string; command: string; targets: string[]; recommended: string; index: number }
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
