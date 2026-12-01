export interface ClassicSave {
  kind: 'match' | 'tournament';
  id: string;
  view: 'room' | 'tournament';
  roomCode?: string;
  openedAt: number;
}
type Summary = Record<string, unknown>;
export const classicSaveKey = (account: string) => `classic-recent-save-v1/${encodeURIComponent(account)}`;

export function validClassicSave(value: unknown): ClassicSave | null {
  if (!value || typeof value !== 'object') return null;
  const save = value as Partial<ClassicSave>;
  if (!['match', 'tournament'].includes(save.kind ?? '') || typeof save.id !== 'string' || !save.id ||
    !['room', 'tournament'].includes(save.view ?? '') || typeof save.openedAt !== 'number' || !Number.isFinite(save.openedAt)) return null;
  return { kind: save.kind!, id: save.id, view: save.kind === 'match' ? 'room' : save.view!, openedAt: save.openedAt,
    roomCode: typeof save.roomCode === 'string' ? save.roomCode : undefined };
}

/** Merge the account's last visit with server save times, including saves from another device. */
export function recentClassicSaves(matches: Summary[], tournaments: Summary[], stored: unknown): ClassicSave[] {
  const recent = validClassicSave(stored);
  return [
    ...matches.flatMap(save => typeof save.id === 'string' ? [{ kind: 'match' as const, id: save.id, view: 'room' as const,
      openedAt: typeof save.updated_at === 'number' && Number.isFinite(save.updated_at) ? save.updated_at * 1000 : 0 }] : []),
    ...tournaments.flatMap(save => typeof save.id === 'string' ? [{ kind: 'tournament' as const, id: save.id, view: 'tournament' as const,
      openedAt: typeof save.updated_at === 'number' && Number.isFinite(save.updated_at) ? save.updated_at * 1000 : 0 }] : []),
  ].map(save => recent?.kind === save.kind && recent.id === save.id ? { ...recent, openedAt: Math.max(recent.openedAt, save.openedAt) } : save)
    .sort((a, b) => b.openedAt - a.openedAt);
}
