import type { AutoChessCombatFrame, AutoChessCombatSnapshot, AutoChessCombatUnit } from '../types';
import { clamp01, easeOut, IMPACT } from './CombatPlayback';
import { combatCues, SETTLED, shieldChange } from './CombatTimeline';

export interface Point {
  x: number;
  y: number;
}
export interface UnitPose {
  unit: AutoChessCombatUnit;
  x: number;
  y: number;
  scale: number;
  alpha: number;
  hp: number;
  lagHp: number;
  shield: number;
  hit: number;
  height: number;
}
export function gridPoint(coord: string): Point | null {
  const m = /^([A-Z])(\d+)$/.exec(coord);
  return m ? { x: m[1].charCodeAt(0) - 65, y: +m[2] - 1 } : null;
}

function alongPath(path: Point[], t: number): Point {
  const lengths = path.slice(1).map((pt, i) => Math.hypot(pt.x - path[i].x, pt.y - path[i].y));
  let distance = easeOut(t) * lengths.reduce((a, b) => a + b, 0);
  let i = 0;
  while (i < lengths.length - 1 && distance > lengths[i]) distance -= lengths[i++];
  const f = lengths[i] ? distance / lengths[i] : 1;
  return { x: path[i].x + (path[i + 1].x - path[i].x) * f, y: path[i].y + (path[i + 1].y - path[i].y) * f };
}
export function unitPoses(
  before: AutoChessCombatSnapshot | null,
  frame: AutoChessCombatFrame | null,
  baseline: AutoChessCombatSnapshot | null,
  progress: number,
  reduced = false,
): UnitPose[] {
  const after = frame?.snapshot ?? baseline;
  if (!after) return [];
  const old = new Map((before?.units ?? []).map((u) => [u.uid, u]));
  const current = new Map(after.units.map((u) => [u.uid, u]));
  const events = frame?.vfx_events ?? [];
  const recorded = frame?.presentation !== undefined;
  const cues = recorded && frame ? combatCues(frame) : [];
  const p = clamp01(progress);
  const impact = reduced || p >= IMPACT;
  const poses: UnitPose[] = [];
  for (const uid of new Set([...old.keys(), ...current.keys()])) {
    const prev = old.get(uid),
      next = current.get(uid);
    const u = next ?? (prev ? { ...prev, hp: 0, shield: 0 } : undefined);
    if (!u) continue;
    const end = gridPoint(u.coord);
    if (!end) continue;
    const start = gridPoint(prev?.coord ?? u.coord) ?? end;
    let x = end.x,
      y = end.y,
      alpha = 1,
      scale = 1,
      height = 0;
    const move = events.find((e) => e.type === 'move' && e.uid === uid);
    if (recorded && prev && p < SETTLED) {
      x = start.x;
      y = start.y;
      const moves = cues.filter(({ step }) => step.kind === 'move' && step.uid === uid);
      for (const [index, cue] of moves.entries()) {
        const { step, at } = cue;
        const dest = gridPoint(step.coord ?? '');
        if (p < at || !dest) break;
        const duration = Math.min(0.16, (moves[index + 1]?.at ?? SETTLED) - at);
        const t = reduced || duration <= 0 ? 1 : clamp01((p - at) / duration);
        const path = (step.path ?? []).map(gridPoint).filter((pt): pt is Point => !!pt);
        if (path.length >= 2 && t < 1) {
          ({ x, y } = alongPath(path, t));
          if (u.flying) height = Math.sin(t * Math.PI) * 0.5;
        } else {
          if (t >= 0.5) ({ x, y } = dest);
          if (t < 1) alpha = Math.abs(t * 2 - 1);
        }
      }
    } else if (!recorded && !reduced && prev && (start.x !== end.x || start.y !== end.y)) {
      const path = (move?.path ?? []).map(gridPoint).filter((v): v is Point => !!v);
      const valid =
        path.length >= 2 &&
        path[0].x === start.x &&
        path[0].y === start.y &&
        path[path.length - 1].x === end.x &&
        path[path.length - 1].y === end.y &&
        (move?.flying ||
          path.every(
            (pt, i) =>
              !i || Math.max(Math.abs(pt.x - path[i - 1].x), Math.abs(pt.y - path[i - 1].y)) <= 1,
          ));
      const t = clamp01(p / 0.32);
      if (valid && move?.move_kind !== 'blink') {
        ({ x, y } = alongPath(path, t));
        height = move?.flying ? Math.sin(t * Math.PI) * 0.5 : Math.sin(t * Math.PI * 4) * 0.025;
      } else {
        x = t < 0.5 ? start.x : end.x;
        y = t < 0.5 ? start.y : end.y;
        alpha = Math.abs(t * 2 - 1);
      }
    }
    const action = recorded ? cues.find(({ at, step }) => step.kind === 'action' && step.uid === uid && p >= at && p < at + 0.21) : undefined;
    const legacy = recorded ? undefined : events.find((e) => e.type === 'action' && e.actor_uid === uid);
    const windup = action ? (p - action.at) / 0.21 : (p - 0.32) / 0.58;
    if (!reduced && (action || legacy) && windup > 0 && windup < 1) {
      const target = gridPoint(action?.step.target_coord ?? legacy?.to_coords?.[0] ?? '');
      if (target && (action ? !action.step.ranged : legacy?.delivery === 'melee')) {
        const d = Math.hypot(target.x - x, target.y - y) || 1;
        const lunge = Math.sin(windup * Math.PI) * 0.28;
        x += ((target.x - x) / d) * lunge;
        y += ((target.y - y) / d) * lunge;
      } else scale += Math.sin(windup * Math.PI) * 0.1;
    }
    let hp = impact ? u.hp : (prev?.hp ?? u.hp);
    let shield = impact ? u.shield : (prev?.shield ?? u.shield);
    let lastHit = !recorded && prev && u.hp < prev.hp && impact ? IMPACT : -1;
    let damageBefore = prev?.hp ?? hp;
    let entryAt = IMPACT;
    let deathAt = IMPACT;
    if (recorded) {
      hp = prev?.hp ?? u.hp;
      shield = prev?.shield ?? 0;
      entryAt = cues.find(({ step }) => step.kind === 'summon' && step.target === uid)?.at ?? SETTLED;
      deathAt = SETTLED;
      for (const { at, step } of cues) {
        if (p < at) break;
        if (step.kind === 'resource' && step.uid === uid && step.resource === 'hp' && step.after !== undefined) {
          hp = step.after;
          if ((step.before ?? hp) > hp) { lastHit = at; damageBefore = step.before ?? hp; }
          if (hp <= 0) deathAt = at;
          else if ((step.before ?? hp) <= 0) { deathAt = SETTLED; lastHit = -1; }
        } else if (step.kind === 'effect' && (step.target ?? step.uid) === uid) {
          shield = Math.max(0, shield + shieldChange(step));
        } else if (step.kind === 'defeat' && step.uid === uid) {
          hp = 0;
          deathAt = at;
        }
      }
      if (p >= SETTLED) { hp = u.hp; shield = u.shield; }
    }
    const hit = !reduced && lastHit >= 0 ? Math.max(0, 1 - (p - lastHit) / 0.18) : 0;
    x += Math.sin(p * 70) * hit * 0.055;
    if (!prev && frame) {
      alpha *= reduced && !recorded || p >= entryAt ? 1 : 0;
      if (!reduced) scale *= 0.2 + 0.8 * easeOut((p - entryAt) / 0.3);
    }
    if (recorded ? hp <= 0 : u.hp <= 0) {
      const death = reduced ? 1 : clamp01((p - deathAt) / Math.max(0.08, 1 - deathAt));
      if (!prev || (prev.hp <= 0 && deathAt === SETTLED)) alpha = 0;
      else {
        alpha *= 1 - death;
        scale *= 1 - death * 0.7;
      }
    }
    const lagHp = lastHit >= 0 && !reduced
      ? Math.max(hp, damageBefore + (hp - damageBefore) * easeOut((p - lastHit - 0.08) / 0.22)) : hp;
    poses.push({
      unit: u,
      x,
      y: y - height,
      height,
      alpha,
      scale,
      hp,
      lagHp,
      shield,
      hit,
    });
  }
  return poses;
}

export class ParticlePool {
  readonly slots = Array.from({ length: 160 }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    age: 1,
    life: 0,
    color: '',
    size: 0,
  }));
  limit = 160;
  constructor(private random: () => number = Math.random) {}
  clear(): void {
    for (const p of this.slots) p.life = 0;
  }
  get active(): number {
    let n = 0;
    for (const p of this.slots) if (p.life > 0) n++;
    return n;
  }
  burst(x: number, y: number, color: string, count = 10, life = 250): void {
    let remaining = count;
    for (let i = 0; i < this.limit && remaining > 0; i++) {
      const p = this.slots[i];
      if (p.life > 0) continue;
      const a = this.random() * Math.PI * 2,
        speed = 0.025 + this.random() * 0.09;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(a) * speed;
      p.vy = Math.sin(a) * speed;
      p.age = 0;
      p.life = life;
      p.color = color;
      p.size = 1 + this.random() * 2;
      remaining--;
    }
  }
  update(dt: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      const p = this.slots[i];
      if (i >= this.limit) p.life = 0;
      if (p.life <= 0) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.life = 0;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 0.00008;
    }
  }
}
