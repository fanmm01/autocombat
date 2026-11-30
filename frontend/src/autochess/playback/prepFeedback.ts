import type { AutoChessMatchState, AutoChessUiEvent } from '../types';

/** Legacy responses reveal the upgraded keeper, but not the consumed pieces or merge order. */
export function preparationEvents(
  before: AutoChessMatchState,
  after: AutoChessMatchState,
  events?: AutoChessUiEvent[],
): AutoChessUiEvent[] {
  if (events !== undefined) return events;
  if (
    before.id !== after.id ||
    before.round_num !== after.round_num ||
    before.player.id !== after.player.id ||
    before.phase !== 'prep' ||
    after.phase !== 'prep'
  )
    return [];
  const stars = new Map(
    [...before.player.board, ...before.player.bench].map((u) => [u.id, u.star]),
  );
  return [...after.player.board, ...after.player.bench]
    .filter((u) => stars.has(u.id) && u.star > stars.get(u.id)!)
    .map((u) => ({
      type: 'merge',
      serial: u.serial,
      to_star: u.star,
      sources: [],
      target: { id: u.id, location: u.location, coord: u.coord, bench_idx: u.bench_idx },
    }));
}

export function synergyUpgraded(before: AutoChessMatchState, after: AutoChessMatchState): boolean {
  return after.player.synergies.some(
    (s) =>
      (s.active_tier?.count ?? 0) >
      (before.player.synergies.find((p) => p.id === s.id)?.active_tier?.count ?? 0),
  );
}
