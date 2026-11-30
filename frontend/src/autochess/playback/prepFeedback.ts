import type { AutoChessMatchState, AutoChessUiEvent, AutoChessUiSource } from '../types';

/** Legacy responses reveal the upgraded keeper, but not the consumed pieces or merge order. */
export function preparationEvents(
  before: AutoChessMatchState,
  after: AutoChessMatchState,
  events?: AutoChessUiEvent[],
  action?: string,
): AutoChessUiEvent[] {
  if (
    before.id !== after.id ||
    before.round_num !== after.round_num ||
    before.player.id !== after.player.id ||
    before.phase !== 'prep' ||
    after.phase !== 'prep'
  )
    return events ?? [];
  if (action === 'swap' && !events?.some((event) => event.type === 'relocate')) {
    const previous = new Map(
      [...before.player.board, ...before.player.bench].map((unit) => [unit.id, unit]),
    );
    const moved: Extract<AutoChessUiEvent, { type: 'relocate' }>[] = [];
    for (const unit of [...after.player.board, ...after.player.bench]) {
      const from = previous.get(unit.id);
      if (!from || samePosition(from, unit)) continue;
      moved.push({ type: 'relocate', serial: unit.serial, from, target: unit });
    }
    if (
      moved.length === 2 &&
      samePosition(moved[0].from, moved[1].target) &&
      samePosition(moved[1].from, moved[0].target)
    )
      return [...(events ?? []), ...moved];
  }
  if (events !== undefined) return events;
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

function samePosition(a: AutoChessUiSource, b: AutoChessUiSource): boolean {
  return a.location === b.location && a.coord === b.coord && a.bench_idx === b.bench_idx;
}

export function synergyUpgraded(before: AutoChessMatchState, after: AutoChessMatchState): boolean {
  return after.player.synergies.some(
    (s) =>
      (s.active_tier?.count ?? 0) >
      (before.player.synergies.find((p) => p.id === s.id)?.active_tier?.count ?? 0),
  );
}
