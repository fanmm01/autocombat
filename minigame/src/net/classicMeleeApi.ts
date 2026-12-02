import { apiRequest } from '../platform/wechat/transport';
import type { BattleEvent, ClassicChoice, Effect, Snapshot } from './classicApi';

export interface MeleeTeamSummary {
  id: string;
  name: string;
  short: string;
  color: string;
  bar_color: string;
  zone_fill: string;
  zone_stroke: string;
  owner_name: string;
  is_ai: boolean;
  alive: number;
  total: number;
  hp: number;
  max_hp: number;
  eliminated: boolean;
  eliminated_round?: number | null;
  placement?: number | null;
}

export interface MeleePlacement {
  rank: number;
  team: string;
  status: 'alive' | 'eliminated';
  eliminated_round?: number | null;
  ratio?: number;
}

export interface MeleeSnapshot extends Snapshot {
  teams?: MeleeTeamSummary[];
  turn_deadline?: number | null;
}

export interface MeleeParticipant {
  account_id: string;
  sid: string;
  name: string;
  team: string;
  participated: boolean;
  ai_auto: boolean;
}

export interface MeleeBattleMeta {
  id: string;
  kind: 'solo' | 'multiplayer';
  local: boolean;
  lobby_code?: string;
  account_id: string;
  team_count: 3 | 5;
  team_size: number;
  sandbox: boolean;
  started: boolean;
  notice?: string;
  policies: Record<string, string>;
  result?: {
    winner: string;
    ended?: boolean;
    timeout?: boolean;
    mutual_death?: boolean;
    placements?: MeleePlacement[];
    team_ratios?: Record<string, number>;
  } | null;
  rewards?: Record<string, number>;
  participants: Record<string, MeleeParticipant>;
  turn_deadline?: number | null;
  turn_uid?: string | null;
  params: {
    teams: Array<{ id: string; name: string; serials: string[]; owner_name?: string; is_ai?: boolean }>;
    seed: number;
    map_size: string;
    name: string;
  };
}

export interface MeleeBattleRoom {
  code: string;
  name: string;
  local: boolean;
  host: string;
  me: string;
  revision: number;
  running: boolean;
  speed: number;
  controls: Record<string, string>;
  members?: Array<{ id: string; name: string; ready: boolean; spectator: boolean }>;
  snapshot: MeleeSnapshot;
  classic_melee: MeleeBattleMeta;
  history?: BattleEvent[];
  latest_event?: BattleEvent | null;
}

export interface MeleeBattlePoll {
  events: BattleEvent[];
  reset: boolean;
  revision: number;
  running: boolean;
  speed: number;
  controls: Record<string, string>;
  classic_melee?: MeleeBattleMeta;
}

export interface MeleeLobbySlot {
  id: string;
  name: string;
  short: string;
  color: string;
  account_id: string | null;
  player_name: string | null;
  serials: string[];
  ready: boolean;
  is_host: boolean;
  is_ai: boolean;
}

export interface MeleeLobbyRoom {
  code: string;
  status: 'waiting' | 'playing' | 'disbanded';
  version: number;
  team_count: 3 | 5;
  team_size: number;
  sandbox: boolean;
  map_size: string;
  host_account_id: string;
  is_host: boolean;
  my_slot: string | null;
  my_ready: boolean;
  slots: MeleeLobbySlot[];
  spectators: Array<{ account_id: string; name: string }>;
  human_count: number;
  battle_room_code: string | null;
  updated_at: number;
}

export interface MeleeLobbySummary {
  code: string;
  host_name: string;
  team_count: 3 | 5;
  team_size: number;
  sandbox: boolean;
  map_size: string;
  human_count: number;
  max_players: number;
  created_at: number;
}

export const listSoloMeleeMatches = () =>
  apiRequest<{ matches: MeleeBattleMeta[] }>('/classic/melee/matches');

export const createSoloMeleeMatch = (data: {
  team_count: 3 | 5;
  team_size: number;
  sandbox: boolean;
  map_size: string;
  teams: Record<string, string[]>;
  request_id: string;
}) => apiRequest<MeleeBattleRoom>('/classic/melee/solo', { method: 'POST', data });

export const resumeSoloMeleeMatch = (mid: string) =>
  apiRequest<MeleeBattleRoom>(`/classic/melee/matches/${encodeURIComponent(mid)}`);

export const listMeleeLobbyRooms = () =>
  apiRequest<{ rooms: MeleeLobbySummary[] }>('/classic/melee/rooms');

export const createMeleeLobbyRoom = (data: {
  team_count: 3 | 5;
  team_size: number;
  sandbox: boolean;
  map_size?: string;
}) => apiRequest<{ room: MeleeLobbyRoom }>('/classic/melee/rooms', { method: 'POST', data });

export const joinMeleeLobbyRoom = (code: string) =>
  apiRequest<{ room: MeleeLobbyRoom }>(`/classic/melee/rooms/${encodeURIComponent(code.trim().toUpperCase())}/join`, {
    method: 'POST',
    data: {},
  });

export const pollMeleeLobbyRoom = (code: string, version: number, timeout = 8) =>
  apiRequest<{ changed: boolean; version: number; room: MeleeLobbyRoom }>(
    `/classic/melee/rooms/${encodeURIComponent(code)}/poll?version=${version}&timeout=${timeout}`,
    { timeout: (timeout + 5) * 1000 },
  );

export const controlMeleeLobbyRoom = (code: string, op: string, payload: Effect = {}) =>
  apiRequest<{ disbanded?: boolean; room?: MeleeLobbyRoom; battle_room?: MeleeBattleRoom }>(
    `/classic/melee/rooms/${encodeURIComponent(code)}/control`,
    { method: 'POST', data: { op, ...payload } },
  );

export const getMeleeBattleRoom = (code: string) =>
  apiRequest<MeleeBattleRoom>(`/rooms/${encodeURIComponent(code)}`);

export const joinMeleeBattleRoom = (code: string) =>
  apiRequest<MeleeBattleRoom>(`/rooms/${encodeURIComponent(code)}/join`, { method: 'POST', data: {} });

export const pollMeleeBattleRoom = (code: string, after: number, timeout = 8) =>
  apiRequest<MeleeBattlePoll>(
    `/rooms/${encodeURIComponent(code)}/poll?after=${after}&timeout=${timeout}`,
    { timeout: (timeout + 5) * 1000 },
  );

export const getMeleeBattleChoices = (code: string) =>
  apiRequest<{ revision: number; choices: ClassicChoice[] }>(
    `/classic/melee/battle/${encodeURIComponent(code)}/choices`,
  );

export const postMeleeBattleChoices = (code: string, data: Effect) =>
  apiRequest<{ revision: number; choices: ClassicChoice[] }>(
    `/classic/melee/battle/${encodeURIComponent(code)}/choices`,
    { method: 'POST', data },
  );
