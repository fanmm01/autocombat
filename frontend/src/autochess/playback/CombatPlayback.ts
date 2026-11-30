import type { AutoChessCombatFrame, AutoChessCombatSnapshot } from '../types';

export type CombatSpeed = 1 | 2 | 4;
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const easeOut = (v: number) => 1 - (1 - clamp01(v)) ** 3;
export const IMPACT = 0.58;

/** Platform-independent, bounded playback of authoritative action frames. */
export class CombatPlayback {
  view = '';
  receivedSeq = -1;
  playedSeq = -1;
  catchups = 0;
  speed: CombatSpeed = 1;
  snapshot: AutoChessCombatSnapshot | null = null;
  previous: AutoChessCombatSnapshot | null = null;
  frame: AutoChessCombatFrame | null = null;
  private queue: AutoChessCombatFrame[] = [];
  private startedAt = 0;
  private clock = 0;
  private emptySince = 0;
  private active = false;
  private terminalAt: number | null = null;
  constructor(private now: () => number = Date.now) {}
  get slotMs(): number {
    return 520 / this.speed;
  }
  get pending(): number {
    return this.queue.length + Number(this.active);
  }
  get progress(): number {
    return this.active ? clamp01((this.clock - this.startedAt) / this.slotMs) : 1;
  }
  get stalled(): boolean {
    return !this.pending && this.clock - this.emptySince > 800;
  }
  get settling(): boolean {
    return this.terminalAt !== null && this.pending > 0;
  }
  reset(view: string, snapshot: AutoChessCombatSnapshot | null, seq = -1): void {
    this.view = view;
    this.snapshot = snapshot;
    this.previous = snapshot;
    this.frame = null;
    this.queue.length = 0;
    this.active = false;
    this.receivedSeq = this.playedSeq = seq;
    this.clock = this.now();
    this.startedAt = this.emptySince = this.clock;
    this.terminalAt = null;
  }
  setSpeed(speed: CombatSpeed): void {
    const p = this.progress;
    this.speed = speed;
    if (this.active) this.startedAt = this.clock - p * this.slotMs;
  }
  enqueue(
    frames: AutoChessCombatFrame[],
    latest: AutoChessCombatSnapshot | null,
    room = false,
  ): boolean {
    if (frames.some((f) => !Number.isInteger(f.seq))) {
      this.skipToLatest(latest, -1);
      return false;
    }
    const fresh = frames.filter((f) => f.seq! > this.receivedSeq).sort((a, b) => a.seq! - b.seq!);
    let expected = this.receivedSeq + 1;
    const unique: AutoChessCombatFrame[] = [];
    for (const f of fresh) {
      if (f.seq! < expected) continue;
      if (f.seq !== expected) {
        this.catchups++;
        this.skipToLatest(latest, fresh[fresh.length - 1].seq!);
        return false;
      }
      unique.push(f);
      expected++;
    }
    if (!unique.length) return true;
    this.receivedSeq = unique[unique.length - 1].seq!;
    this.queue.push(...unique);
    if (
      this.pending > 12 ||
      (room && (this.queue.length + (this.active ? 1 - this.progress : 0)) * this.slotMs > 1000)
    ) {
      this.catchups++;
      this.skipToLatest(latest, this.receivedSeq);
      return false;
    }
    return true;
  }
  finish(): void {
    if (this.terminalAt === null) this.terminalAt = this.clock;
  }
  update(now = this.now()): AutoChessCombatFrame[] {
    this.clock = Math.max(this.clock, now);
    if (this.terminalAt !== null && this.clock - this.terminalAt >= 1000) {
      const last = this.queue[this.queue.length - 1];
      this.skipToLatest(last?.snapshot ?? this.frame?.snapshot ?? this.snapshot, this.receivedSeq);
      return [];
    }
    if (this.active && this.progress >= 1) {
      this.snapshot = this.frame!.snapshot;
      this.playedSeq = this.frame!.seq!;
      this.active = false;
      this.emptySince = this.clock;
    }
    if (!this.active && this.queue.length) {
      this.previous = this.snapshot;
      this.frame = this.queue.shift()!;
      this.startedAt = this.clock;
      this.active = true;
      return [this.frame];
    }
    return [];
  }
  skipToLatest(snapshot: AutoChessCombatSnapshot | null, seq = this.receivedSeq): void {
    const view = this.view;
    this.reset(view, snapshot, seq);
  }
  dispose(): void {
    this.reset('', null);
  }
}
