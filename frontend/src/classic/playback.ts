import type { BattleEvent, PresentationStep, Snapshot } from '../shared/types';

export type Cue = { id: string; step: PresentationStep; duration: number };
export const MAX_BACKLOG = 8;
const tempo = {
  1: [100, 180, 220, 80, 120, 130, 800],
  2: [60, 110, 110, 50, 80, 80, 450],
  4: [0, 70, 70, 30, 60, 50, 220],
};

export function eventSteps(before: Snapshot, event: BattleEvent): PresentationStep[] {
  const after = event.snapshot;
  const rows = [...(event.presentation ?? [])];
  const previous = new Map(before.units.map(unit => [unit.uid, unit]));
  for (const unit of after.units) {
    const old = previous.get(unit.uid);
    if (!old) continue;
    if (old.coord !== unit.coord && !rows.some(s => s.kind === 'move' && s.uid === unit.uid)) {
      rows.push({kind: 'move', uid: unit.uid, origin: old.coord, coord: unit.coord});
    }
    if (!event.presentation) {
      for (const resource of ['hp', 'mp', 'san'] as const) {
        if (old[resource] !== unit[resource]) {
          rows.push({kind: 'resource', uid: unit.uid, coord: unit.coord, resource,
            before: old[resource], after: unit[resource],
            maximum: resource === 'san' ? 99 : unit[resource === 'hp' ? 'hp_max' : 'mp_max']});
        }
      }
    }
    if (old.transformed !== unit.transformed || old.phase !== unit.phase ||
        old.weapon !== unit.weapon || old.mode !== unit.mode) {
      rows.push({kind: 'transform', uid: unit.uid, coord: unit.coord, label: '形态切换'});
    }
    if (unit.summon && old.group_count !== unit.group_count && unit.uid === unit.representative) {
      rows.push({kind: 'summon_count', uid: unit.uid, coord: unit.coord, value: unit.group_count});
    }
    if (!unit.summon && old.protected !== unit.protected) {
      rows.push({kind: 'protect', uid: unit.uid, coord: unit.coord, change: unit.protected ? 'apply' : 'remove'});
    }
  }
  return rows;
}

export function stepDuration(step: PresentationStep, speed: number, reduced: boolean) {
  const [highlight, melee, ranged, impact, settle, repeat, key] = tempo[speed as 1 | 2 | 4] ?? tempo[1];
  if (reduced) return Math.min(100, impact + settle);
  switch (step.kind) {
    case 'action': return highlight + (step.ranged ? ranged : melee);
    case 'release': return ranged;
    case 'roll': return (step.hit ?? 0) > 1 ? repeat : impact;
    case 'resource': return step.resource === 'hp' ? settle : 0;
    case 'defeat': case 'revive': case 'transform': return key;
    case 'sunset': return step.change === 'burst' ? key : step.change === 'prepare' ? settle : 0;
    case 'move': return melee;
    case 'reaction': return impact;
    default: return 0;
  }
}

export function applyStep(snapshot: Snapshot, next: Snapshot, step: PresentationStep): Snapshot {
  if (step.kind === 'round') return {...snapshot, state: {...snapshot.state, round: step.value ?? next.state.round}, turn: next.turn};
  const uid = step.kind === 'summon' || step.kind === 'effect' ? step.target ?? step.uid : step.uid;
  if (!uid) return snapshot;
  const current = snapshot.units.find(u => u.uid === uid);
  const final = next.units.find(u => u.uid === uid);
  if (step.kind === 'summon' || step.kind === 'revive') {
    if (!current && final) return {...snapshot, units: [...snapshot.units, final]};
    if (step.kind === 'revive' && final) {
      return {...snapshot, units: snapshot.units.map(u => u.uid === uid ? final : u)};
    }
  }
  if (!current) return snapshot;
  let unit = current;
  if (step.kind === 'move' && step.coord) {
    unit = {...unit, coord: step.coord};
  } else if (step.kind === 'resource' && step.resource && step.after !== undefined) {
    unit = {...unit, [step.resource]: step.after};
    if (step.resource !== 'san' && step.maximum !== undefined) unit[`${step.resource}_max`] = step.maximum;
  } else if (step.kind === 'defeat') {
    unit = {...unit, life_state: 'defeated'};
  } else if (step.kind === 'effect' && step.effect?.type === 'dying') {
    unit = {...unit, life_state: step.change === 'remove' ? final?.life_state : 'dying'};
  } else if (step.kind === 'summon_count' && step.value !== undefined) {
    unit = {...unit, group_count: step.value};
  }
  return unit === current ? snapshot : {...snapshot, units: snapshot.units.map(u => u.uid === uid ? unit : u)};
}
