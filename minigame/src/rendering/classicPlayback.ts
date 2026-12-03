import type { BattleEvent, PresentationStep, Snapshot } from '@shared/shared/types';
import { applyStep, eventSteps, MAX_BACKLOG, stepDuration } from '@shared/classic/playback';

export interface PlaybackRoom {
  code: string;
  me: string;
  revision: number;
  speed: number;
  snapshot: Snapshot;
  classic?: { started?: boolean } | null;
  classic_melee?: { started?: boolean } | null;
}

export interface ClassicCue {
  id: string;
  step: PresentationStep;
  before: Snapshot;
  start: number;
  duration: number;
  expires: number;
}
type Job = { event: BattleEvent; steps: PresentationStep[]; index: number };

/** A bounded presentation clock. Authority and interaction deadlines use wall time. */
export class ClassicPlayback {
  code = '';
  received = -1;
  revision = -1;
  snapshot: Snapshot | null = null;
  cues: ClassicCue[] = [];
  time = 0;
  caughtUpUntil = 0;
  private latest: PlaybackRoom | null = null;
  private jobs: Job[] = [];
  private waiting = new Map<number, BattleEvent>();
  private remaining = 0;
  private lastWall: number | null = null;
  private deadline: number | null = null;
  private hold = 0;
  private lastHold = -Infinity;
  private speed = 1;
  constructor(private now: () => number = Date.now) {}

  get pending(): number { return this.jobs.length; }
  get blocked(): boolean { return this.pending > 0 || !!this.latest && this.revision < this.latest.revision; }
  get animating(): boolean { return this.blocked || this.cues.length > 0; }
  reset(room: PlaybackRoom | null, notify = false): void {
    this.latest = room;
    this.code = room?.code ?? '';
    this.received = this.revision = room?.revision ?? -1;
    this.snapshot = room?.snapshot ?? null;
    this.speed = room?.speed ?? 1;
    this.jobs = []; this.waiting.clear(); this.cues = [];
    this.remaining = 0; this.deadline = null; this.hold = 0; this.lastHold = -Infinity;
    this.lastWall = this.now(); this.time = this.lastWall;
    this.caughtUpUntil = notify ? this.lastWall + 1000 : 0;
  }

  ingest(room: PlaybackRoom, events: BattleEvent[]): 'ok' | 'gap' | 'synced' {
    if (room.code !== this.code || !this.snapshot) {
      this.reset(room); return 'synced';
    }
    if (room.revision < this.revision) return 'ok';
    if (!this.latest || room.revision >= this.latest.revision) this.latest = room;
    const latest = this.latest;
    if (latest.speed !== this.speed) {
      for (const cue of this.cues) {
        const duration = stepDuration(cue.step, latest.speed, false) || (cue.step.kind === 'impact' ? 45 / latest.speed : 0);
        if (!cue.duration || !duration || this.time >= cue.start + cue.duration) continue;
        const progress = Math.max(0, (this.time - cue.start) / cue.duration), ratio = duration / cue.duration;
        cue.start = this.time - progress * duration; cue.expires = this.time + (cue.expires - this.time) * ratio;
        cue.duration = duration;
        const active = this.jobs[0];
        if (active && cue.id === `${active.event.id}:${active.index}`) this.remaining *= ratio;
      }
      this.speed = latest.speed;
    }
    for (const event of events) {
      if (Number.isInteger(event.id) && event.id > this.received && event.id <= latest.revision)
        this.waiting.set(event.id, event);
    }
    if (latest.revision - this.received > MAX_BACKLOG) {
      this.reset(latest, true); return 'synced';
    }
    let basis = this.jobs[this.jobs.length - 1]?.event.snapshot ?? this.snapshot;
    while (this.waiting.has(this.received + 1)) {
      const event = this.waiting.get(this.received + 1)!;
      this.waiting.delete(event.id);
      // The legacy helper also handles confirmed snapshot-only changes.
      const actions = new Map<string, PresentationStep>();
      const critical = new Map<string, boolean>();
      const recorded = event.presentation ?? [];
      const steps = eventSteps(basis, event).filter((step, index) => index < recorded.length ||
        !recorded.some(row => row.kind === step.kind && row.uid === step.uid)).map(original => {
        const action = original.action_id ? actions.get(original.action_id) : undefined;
        const step = action ? { ...original, form: original.form ?? action.form, ranged: original.ranged ?? action.ranged } : { ...original };
        if (step.kind === 'action' || step.kind === 'release') actions.set(step.action_id ?? '', step);
        if (step.kind === 'roll') critical.clear();
        if (step.kind === 'impact') critical.set(`${step.action_id}:${step.target}`, !!step.crit);
        if (step.kind === 'resource' && step.resource === 'hp' && (step.after ?? 0) < (step.before ?? 0)) {
          step.crit = critical.get(`${step.action_id}:${step.uid}`) ?? step.crit;
          critical.delete(`${step.action_id}:${step.uid}`);
        }
        return step;
      });
      this.jobs.push({ event, steps, index: 0 });
      basis = event.snapshot;
      this.received = event.id;
    }
    const estimate = this.jobs.reduce((sum, job, i) => sum + (i === 0 ? this.remaining : 0) +
      job.steps.slice(job.index).reduce((ms, step) => ms + stepDuration(step, latest.speed, false), 0), 0);
    if (this.jobs.length > MAX_BACKLOG || this.jobs.length > 1 && estimate / (this.jobs.length > 2 ? 2 : 1) > 1500) {
      this.reset(latest, true); return 'synced';
    }
    if (this.blocked) {
      const terminal = latest.snapshot.state.phase === 'ended';
      const started = Boolean(latest.classic?.started ?? latest.classic_melee?.started ?? false);
      const manual = started && latest.snapshot.turn?.controller === latest.me;
      const reaction = latest.snapshot.reaction?.controller === latest.me;
      if (terminal || manual || reaction) this.deadline = Math.min(this.deadline ?? Infinity, this.now() + (terminal ? 1000 : 800));
    }
    return this.received < latest.revision ? 'gap' : 'ok';
  }

  update(wall = this.now(), reduced = false, cinematic = true): ClassicCue[] {
    const elapsed = Math.max(0, wall - (this.lastWall ?? wall));
    this.lastWall = wall;
    if (this.latest && this.blocked && this.deadline !== null && wall >= this.deadline) {
      this.reset(this.latest); return [];
    }
    const speed = this.latest?.speed ?? 1;
    // Pause only the presentation clock; polling, deadlines and touch stay live.
    const paused = cinematic && !reduced && speed < 4 ? Math.min(this.hold, elapsed) : 0;
    this.hold = Math.max(0, this.hold - elapsed);
    const scale = this.jobs.length > 2 || this.deadline !== null ? 2 : 1;
    const delta = (elapsed - paused) * scale;
    this.time += delta;
    this.remaining -= delta;
    this.cues = this.cues.filter(cue => cue.expires > this.time);
    const started: ClassicCue[] = [];
    // Each iteration consumes a recorded step or an event. Zero-duration steps cannot loop forever.
    while (this.remaining <= 0 && this.jobs.length) {
      const job = this.jobs[0];
      if (job.index === job.steps.length) {
        this.snapshot = job.event.snapshot; this.revision = job.event.id;
        this.jobs.shift(); continue;
      }
      const step = job.steps[job.index++];
      const duration = stepDuration(step, speed, reduced) || (['impact', 'shield', 'immune', 'miss'].includes(step.kind) ? (reduced ? 0 : 45 / speed) : 0);
      const before = this.snapshot!;
      const cue: ClassicCue = { id: `${job.event.id}:${job.index}`, step, before, start: this.time,
        duration, expires: this.time + Math.max(duration, reduced ? 180 : 480 / Math.sqrt(speed)) };
      this.snapshot = projectStep(before, job.event.snapshot, step);
      this.cues.push(cue); this.cues = this.cues.slice(-24); started.push(cue);
      this.remaining = duration;
      if (cinematic && !reduced && speed < 4 && wall - this.lastHold >= 300 &&
        (step.kind === 'impact' && step.crit || ['revive', 'transform'].includes(step.kind) ||
          step.kind === 'defeat' && step.change !== 'expire' ||
          step.kind === 'sunset' && step.change === 'burst')) {
        this.hold = 50; this.lastHold = wall;
      }
    }
    if (!this.blocked) this.deadline = null;
    return started;
  }
}

/** Project only observed mutations; complete each event with its authoritative snapshot. */
export function projectStep(before: Snapshot, final: Snapshot, step: PresentationStep): Snapshot {
  let result = applyStep(before, final, step);
  if (step.kind === 'defeat') result = { ...result, units: result.units.map(unit => unit.uid === step.uid ? { ...unit, hp: 0 } : unit) };
  const uid = ['summon', 'effect', 'item'].includes(step.kind) ? step.target ?? step.uid : step.uid;
  if (step.kind === 'effect' && step.effect) {
    const identity = (effect: Record<string, unknown>) => ['type', 'sourceUserId', 'targetUserId', 'spellIndex', 'spellName', 'auxType', 'effectIndex']
      .map(key => String(effect[key] ?? ''));
    const occurrences = new Map<string, number>();
    const projected = before.effects.map(effect => {
      const id = identity(effect), key = JSON.stringify(id), ordinal = occurrences.get(key) ?? 0;
      occurrences.set(key, ordinal + 1);
      return { ...effect, presentationId: effect.presentationId ?? [...id, ordinal] };
    });
    const same = (effect: Record<string, unknown>) => {
      if (step.effect_id) return JSON.stringify(effect.presentationId) === JSON.stringify(step.effect_id);
      return effect.type === step.effect?.type && effect.targetUserId === (step.effect?.targetUserId ?? uid) && effect.spellName === step.effect?.spellName;
    };
    const effects = projected.filter(effect => !same(effect));
    if (step.change !== 'remove') effects.push({ ...step.effect, presentationId: step.effect_id });
    result = { ...result, effects };
  }
  if (step.kind === 'sunset' && step.uid) {
    let sunset = before.sunset ?? [];
    if (step.change === 'prepare' && step.coord) sunset = [...sunset.filter(cast => cast.uid !== step.uid),
      { uid: step.uid, center: step.coord, round: before.state.round }];
    if (step.change === 'burst') sunset = sunset.filter(cast => cast.uid !== step.uid);
    result = { ...result, sunset };
  }
  if (step.kind === 'prepare' && step.uid) result = { ...result, chants: [...(before.chants ?? []).filter(c => c.uid !== step.uid),
    { uid: step.uid, target: step.target, name: step.label, remaining: step.value }] };
  if (step.kind === 'release') result = { ...result, chants: (before.chants ?? []).filter(c => c.uid !== step.uid) };
  if (uid && ['transform', 'protect', 'item', 'effect'].includes(step.kind)) {
    const finalUnit = final.units.find(unit => unit.uid === uid);
    result = { ...result, units: result.units.map(unit => {
      if (unit.uid !== uid) return unit;
      if (step.kind === 'transform' && finalUnit) return { ...unit, transformed: finalUnit.transformed,
        phase: step.after ?? finalUnit.phase, weapon: finalUnit.weapon, mode: finalUnit.mode };
      if (step.kind === 'protect') return { ...unit, protected: step.change === 'apply' };
      if (step.kind === 'item' && finalUnit) return { ...unit, inventory: finalUnit.inventory };
      if (step.kind === 'effect' && step.effect && ['status', 'buff'].includes(step.effect.type)) {
        const key = step.effect.type === 'buff' ? 'buffs' : 'statuses';
        const effects = unit[key].filter(effect => effect.sourceUserId !== step.effect?.sourceUserId ||
          effect.spellName !== step.effect?.spellName || effect.auxType !== step.effect?.auxType);
        if (step.change !== 'remove') effects.push({ ...step.effect });
        return { ...unit, [key]: effects };
      }
      return unit;
    }) };
  }
  return result;
}
