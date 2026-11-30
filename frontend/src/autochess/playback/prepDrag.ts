import type {
  AutoChessMatchState,
  AutoChessOwnedUnit,
  AutoChessShopSlot,
  AutoChessUiSource,
} from '../types';

export type PrepDragSource = { matchId: string } & (
  | {
      kind: 'shop';
      round: number;
      index: number;
      revision: number;
      serial: string;
      name: string;
      cost: number;
    }
  | {
      kind: 'owned';
      round: number;
      position: AutoChessUiSource;
      serial: string;
      name: string;
      cost: number;
      star: number;
    }
);

export type PrepDropTarget =
  | { location: 'board'; coord: string }
  | { location: 'bench'; bench_idx: number }
  | { location: 'sell' }
  | { location: 'cancel' };

type DropAction = {
  action: 'buy_to' | 'swap' | 'deploy' | 'recall' | 'move_bench' | 'sell';
  payload: Record<string, unknown>;
  notice?: string;
};
type DropDecision = DropAction | { reason?: string };

function position(unit: AutoChessOwnedUnit): AutoChessUiSource {
  const { id, location, coord, bench_idx } = unit;
  return { id, location, coord, bench_idx };
}

export function canDragInPrep(match: AutoChessMatchState): boolean {
  return (
    match.phase === 'prep' &&
    !match.lineup &&
    !match.player.pending_augments.length &&
    match.player.hp > 0 &&
    !match.commanders.some((c) => c.id === match.player.id && c.eliminated)
  );
}

export function ownedDragSource(
  match: AutoChessMatchState,
  unit: AutoChessOwnedUnit,
): PrepDragSource {
  return {
    kind: 'owned',
    matchId: match.id,
    round: match.round_num,
    position: position(unit),
    serial: unit.serial,
    name: unit.name,
    cost: unit.cost,
    star: unit.star,
  };
}

export function shopDragSource(
  match: AutoChessMatchState,
  slot: AutoChessShopSlot,
): PrepDragSource | null {
  const revision = match.player.shop_revision;
  if (
    match.shop_drag_protocol !== 1 ||
    revision === undefined ||
    slot.bought ||
    match.player.gold < slot.cost
  )
    return null;
  return {
    kind: 'shop',
    matchId: match.id,
    round: match.round_num,
    index: slot.slot_index,
    revision,
    serial: slot.serial,
    name: slot.name,
    cost: slot.cost,
  };
}

export function validDragSource(match: AutoChessMatchState, source: PrepDragSource): boolean {
  if (!canDragInPrep(match) || source.matchId !== match.id || source.round !== match.round_num)
    return false;
  if (source.kind === 'shop') {
    const slot = match.player.shop[source.index];
    return (
      !!slot &&
      slot.serial === source.serial &&
      match.player.shop_revision === source.revision &&
      !!shopDragSource(match, slot)
    );
  }
  const units = match.player[source.position.location];
  const unit = units.find((u) => u.id === source.position.id);
  return (
    !!unit && unit.coord === source.position.coord && unit.bench_idx === source.position.bench_idx
  );
}

export function prepDrop(
  match: AutoChessMatchState,
  source: PrepDragSource,
  target: PrepDropTarget | null,
): DropDecision {
  if (target?.location === 'cancel' || (target?.location === 'sell' && source.kind === 'shop'))
    return {};
  if (!validDragSource(match, source)) return { reason: '备战状态已变化，请重新拖拽' };
  if (!target) return { reason: '请选择合法落点' };
  if (target.location === 'sell') {
    return source.kind === 'owned'
      ? { action: 'sell', payload: { unit_id: source.position.id } }
      : {};
  }
  const p = match.player;
  const capacity = p.bench_capacity ?? 6;
  let occupant: AutoChessOwnedUnit | undefined;
  if (target.location === 'board') {
    const m = /^([A-Z])(\d+)$/.exec(target.coord);
    if (
      !m ||
      !match.map.deploy_cols.Y.includes(m[1].charCodeAt(0) - 65) ||
      +m[2] < 1 ||
      +m[2] > match.map.height ||
      match.map.terrain[target.coord] === 'wall'
    ) {
      return { reason: '请选择有效的己方部署格' };
    }
    occupant = p.board.find((u) => u.coord === target.coord);
    if (
      !occupant &&
      !(source.kind === 'owned' && source.position.location === 'board') &&
      p.board.length >= p.max_pop
    )
      return { reason: '人口已满，可拖到已有棋子的部署格进行替换' };
  } else {
    if (
      !Number.isInteger(target.bench_idx) ||
      target.bench_idx < 0 ||
      target.bench_idx >= capacity
    ) {
      return { reason: '备战席位置无效' };
    }
    occupant = p.bench.find((u) => u.bench_idx === target.bench_idx);
  }
  if (source.kind === 'shop') {
    if (occupant && p.bench.length >= capacity)
      return { reason: '需要一个空备战槽接收被替换的棋子' };
    return {
      action: 'buy_to',
      payload: {
        slot_index: source.index,
        shop_revision: source.revision,
        serial: source.serial,
        round_num: source.round,
        target: { ...target, occupant_id: occupant?.id ?? null },
      },
    };
  }
  const from = source.position;
  if (occupant?.id === from.id) return {};
  if (occupant)
    return {
      action: 'swap',
      payload: {
        unit_a: from.id,
        unit_b: occupant.id,
        round_num: source.round,
        expected_a: from,
        expected_b: position(occupant),
      },
    };
  if (target.location === 'board')
    return { action: 'deploy', payload: { unit_id: from.id, coord: target.coord } };
  if (match.motion_protocol === 1)
    return {
      action: from.location === 'board' ? 'recall' : 'move_bench',
      payload: { unit_id: from.id, bench_idx: target.bench_idx },
    };
  return from.location === 'board'
    ? { action: 'recall', payload: { unit_id: from.id }, notice: '当前服务器将撤回到第一个空槽' }
    : { reason: '当前服务器暂不支持指定空槽移动，可交换两枚棋子' };
}
