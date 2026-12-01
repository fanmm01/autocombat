import type { PresentationStep } from '@shared/shared/types';
import type { AutoChessCombatFrame } from '@shared/autochess/types';
import { combatCues } from '@shared/autochess/playback/CombatTimeline';
import { clamp01, easeOut, IMPACT } from '@shared/autochess/playback/CombatPlayback';
import { drawMotif } from '@shared/autochess/playback/SignatureVfx';
import { signatureFor, type SkillVfx } from '@shared/classic/skillVfx';
import type { MotionSettings } from '@shared/autochess/playback/feedback';
import type { Point } from '@shared/autochess/playback/visuals';
import type { VfxCanvasContext } from '@shared/autochess/playback/CanvasVfx';

export type Quality = MotionSettings['quality'];
export type MotionStep = Omit<PresentationStep, 'resource'> & { resource?: string };
export interface MotionCue { id: string; step: MotionStep; start: number; duration: number; expires: number }
type Center = (coord: string) => Point | null;

export function motionShape(step: MotionStep): SkillVfx {
  let shape = signatureFor(step.skill_id === 'Y6-S001' ? 'Y60-S001' : step.skill_id, step.form);
  if (step.kind === 'summon' && step.skill_id === 'Y12-S004') {
    const motifs: Record<string, SkillVfx[0]> = { 玄武: 'ward', 朱雀: 'wing', 龙虎: 'flare', 三合一: 'summon' };
    const motif = motifs[step.label ?? ''] ?? motifs[(step.label ?? '').slice(0, 2)];
    if (motif) return [motif, '#c199ff', 5, 'area'];
  }
  if (step.kind === 'item') {
    const label = step.label ?? '';
    return [label.includes('轻盈') ? 'wing' : label.includes('幸运') ? 'star' : 'cake',
      label.includes('MP') || label.includes('魔力') ? '#75c4ff' : '#66dc9d', 4, 'fan'];
  }
  if (step.kind === 'reaction') return [step.choice === 'dodge' ? 'rift' : step.choice === 'counter' ? 'slash' : 'ward', '#a5d9ff', 3, 'self'];
  if (step.kind === 'shield' || step.kind === 'immune' || step.effect?.type === 'shield') return ['ward', '#89dcff', 4, 'self'];
  if (step.kind === 'protect') return ['ward', '#ffe0a1', 3, 'self'];
  if (step.kind === 'transform' && !shape) return ['rift', '#c1a1ff', 5, 'area'];
  if (step.kind === 'defeat' || step.effect?.type === 'dying') return ['moon', '#f4a67e', 3, 'area'];
  if (step.kind === 'revive' || step.resource === 'hp' && (step.after ?? 0) > (step.before ?? 0))
    return step.skill_id === 'Y5-S002' ? ['blood', '#ff759d', 4, 'line'] : ['flower', '#7cefb1', 5, 'area'];
  if (shape) return shape;
  return step.kind === 'summon' ? ['summon', '#c199ff', 5, 'area'] : step.ranged ? ['bolt', '#99cbff', 3, 'line'] : ['slash', '#ffe0a1', 3, 'line'];
}

export function isKeyMoment(step: MotionStep): boolean {
  return step.kind === 'impact' && step.crit === true || ['revive', 'transform'].includes(step.kind) ||
    step.kind === 'sunset' && step.change === 'burst';
}
const isImpact = (step: MotionStep) => ['impact', 'revive', 'transform', 'summon', 'shield'].includes(step.kind) ||
  step.kind === 'resource' && step.resource === 'hp' || step.kind === 'sunset' && step.change === 'burst';

/** WeChat-only embellishment. Shared browser rendering remains unchanged. */
export class CombatMotion {
  cues: MotionCue[] = [];
  time = Date.now();
  particles = 0;
  private wall: number | null = null;
  private hold = 0;
  private lastHold = -Infinity;
  private frame: AutoChessCombatFrame | null = null;
  private emitted = new Set<string>();
  clear(now = Date.now()): void {
    this.cues = []; this.frame = null; this.emitted.clear(); this.particles = 0;
    this.time = now; this.wall = null; this.hold = 0; this.lastHold = -Infinity;
  }
  tick(now: number, quality: Quality, speed: number): number {
    const delta = this.wall === null ? 0 : Math.max(0, now - this.wall);
    const pause = quality === 'standard' && speed < 4 ? Math.min(delta, this.hold) : 0;
    this.time = this.wall === null ? now : this.time + delta - pause;
    this.wall = now; this.hold = Math.max(0, this.hold - delta);
    this.prune(this.time, quality);
    return this.time;
  }
  prune(now: number, quality: Quality): void {
    this.cues = quality === 'minimal' ? [] : this.cues.filter(cue => cue.expires > now).slice(-24);
    if (quality === 'minimal') { this.particles = 0; this.hold = 0; }
  }
  add(cue: MotionCue, quality: Quality, speed: number): void {
    if (quality === 'minimal') return;
    this.cues.push(cue); this.cues = this.cues.slice(-24);
    if (quality === 'standard' && speed < 4 && isKeyMoment(cue.step) && cue.start - this.lastHold >= 300) {
      this.hold = 50; this.lastHold = cue.start;
    }
  }
  observe(frame: AutoChessCombatFrame | null, progress: number, slotMs: number, quality: Quality, speed: number): void {
    if (this.frame !== frame) { this.frame = frame; this.emitted.clear(); }
    if (!frame || quality === 'minimal') return;
    const cues = frame.presentation !== undefined ? combatCues(frame).map(({ at, step }, index) => ({ at, step, id: String(index) })) :
      (frame.vfx_events ?? []).flatMap((event, index) => event.type === 'action' ? [
        { at: .16, id: `${index}:action`, step: { kind: 'action' as const, uid: event.actor_uid,
          coord: event.from_coord, target_coord: event.to_coords?.[0], ranged: event.delivery === 'projectile' } },
        ...((event.to_coords ?? []).map((coord, i) => ({ at: IMPACT, id: `${index}:hit:${i}`,
          step: { kind: 'impact' as const, uid: event.actor_uid, target_coord: coord } }))),
      ] : []);
    for (const cue of cues) {
      if (progress < cue.at || this.emitted.has(cue.id)) continue;
      this.emitted.add(cue.id);
      this.add({ id: `${frame.seq}:${cue.id}`, step: cue.step,
        start: this.time, duration: Math.max(90, slotMs * .30), expires: this.time + Math.max(160, slotMs * .65) }, quality, speed);
    }
  }
  deformation(uid: string, now: number, quality: Quality): { x: number; y: number; sx: number; sy: number } {
    if (quality === 'minimal') return { x: 0, y: 0, sx: 1, sy: 1 };
    const cue = [...this.cues].reverse().find(c => (c.step.kind === 'impact' ? c.step.target : c.step.uid) === uid &&
      (c.step.kind === 'impact' || c.step.kind === 'resource' && (c.step.after ?? 0) < (c.step.before ?? 0)));
    const t = cue ? clamp01((now - cue.start) / 200) : 1;
    const punch = Math.sin(t * Math.PI) * (1 - t);
    return { x: Math.sin(t * Math.PI * 4) * (1 - t) * (cue ? 3 : 0), y: -punch * 3, sx: 1 + punch * .22, sy: 1 - punch * .17 };
  }
  shake(now: number, settings: MotionSettings, quality: Quality): number {
    if (!settings.shake || quality === 'minimal') return 0;
    const cue = [...this.cues].reverse().find(c => isImpact(c.step) && now - c.start < 160);
    if (!cue) return 0;
    const age = clamp01((now - cue.start) / 160);
    return Math.sin(age * 28) * (1 - age) * (isKeyMoment(cue.step) ? 3 : 1.5);
  }
  render(ctx: VfxCanvasContext, center: Center, cell: number, now: number,
    settings: MotionSettings, quality: Quality, baseShapes = false): void {
    this.prune(now, quality); this.particles = 0;
    if (quality === 'minimal') return;
    let budget = quality === 'standard' ? 160 : 64;
    const visible = this.cues.slice(quality === 'standard' ? -14 : -7);
    ctx.save();
    for (const cue of visible) {
      const step = cue.step;
      const source = step.coord ? center(step.coord) : null;
      const target = step.target_coord ? center(step.target_coord) : source;
      if (!target) continue;
      if (['round', 'roll', 'miss'].includes(step.kind)) continue;
      if (step.kind === 'reaction' && step.outcome !== '成功') continue;
      const [motif, baseColor, count, mode] = motionShape(step);
      // The signature palette also serves a light browser board. Lift it locally for the dark Canvas.
      const color = /^#[0-9a-f]{6}$/i.test(baseColor) ? '#' + [1, 3, 5].map(i =>
        Math.round(parseInt(baseColor.slice(i, i + 2), 16) * .68 + 255 * .32).toString(16).padStart(2, '0')).join('') : baseColor;
      const t = clamp01((now - cue.start) / Math.max(1, cue.expires - cue.start));
      const active = clamp01((now - cue.start) / Math.max(90, cue.duration));
      const key = isKeyMoment(step), radius = cell * (key ? .52 : .3);
      if (step.size === 2) { target.x += cell * .5; target.y += cell * .5; }
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = key ? 2.8 : 1.8;
      ctx.globalAlpha = (1 - t * t) * .85;
      if (step.kind === 'move') {
        const path = (step.path ?? [step.origin, step.coord]).map(coord => center(coord ?? '')).filter((p): p is Point => !!p);
        if (path.length >= 2 && path.every((p, i) => !i || Math.max(Math.abs(p.x - path[i - 1].x), Math.abs(p.y - path[i - 1].y)) <= cell * 1.01)) {
          ctx.globalAlpha = (1 - t) * .45; ctx.beginPath();
          path.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke();
          const n = quality === 'standard' ? 4 : 1;
          for (let i = 0; i < n; i++) {
            const f = Math.max(0, active - i * .1) * (path.length - 1), index = Math.min(path.length - 2, Math.floor(f));
            ctx.globalAlpha = (1 - t) * (.22 - i * .04);
            ctx.beginPath(); ctx.arc(path[index].x + (path[index + 1].x - path[index].x) * (f - index),
              path[index].y + (path[index + 1].y - path[index].y) * (f - index), cell * .15, 0, Math.PI * 2); ctx.stroke();
          }
        }
      } else if (['action', 'release', 'prepare'].includes(step.kind)) {
        const origin = source ?? target;
        const charge = Math.sin(Math.min(1, active / .3) * Math.PI);
        ctx.beginPath(); ctx.arc(origin.x, origin.y, cell * (.25 + charge * .13), -.8 + active * 4, 2.4 + active * 4); ctx.stroke();
        if (step.kind !== 'prepare' && source && step.target_coord && mode !== 'self') {
          const flight = easeOut((active - .2) / .7);
          const n = quality === 'standard' ? Math.min(count, mode === 'fan' ? 5 : 1) : 1;
          for (let j = 0; j < n; j++) {
            const spread = (j - (n - 1) / 2) * 12 * Math.sin(flight * Math.PI);
            const head = { x: source.x + (target.x - source.x) * flight, y: source.y + (target.y - source.y) * flight + spread };
            ctx.beginPath();
            const trail = quality === 'standard' ? 5 : 2;
            for (let i = trail; i >= 0; i--) {
              const f = Math.max(0, flight - i * .06);
              const x = source.x + (target.x - source.x) * f, y = source.y + (target.y - source.y) * f + spread;
              if (i === trail) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.stroke();
            if (baseShapes) drawMotif(ctx, motif, head.x, head.y, cell * .13, active);
          }
        }
      } else if (isImpact(step) || baseShapes && ['reaction', 'effect', 'item', 'protect', 'defeat', 'sunset', 'immune'].includes(step.kind)) {
        if (baseShapes) drawMotif(ctx, motif, target.x, target.y, radius * (.6 + easeOut(t) * .8), t);
        const r = radius * (.45 + easeOut(t) * 1.6);
        ctx.beginPath(); ctx.arc(target.x, target.y, r, 0, Math.PI * 2); ctx.stroke();
        if (quality === 'standard') {
          ctx.globalAlpha *= .4; ctx.beginPath(); ctx.arc(target.x, target.y, r * .7, 0, Math.PI * 2); ctx.stroke();
        }
        const n = Math.min(budget, quality === 'standard' ? key ? 20 : 8 : key ? 6 : 3);
        budget -= n; this.particles += n;
        for (let i = 0; i < n; i++) {
          const a = i * 2.39996 + cue.start % 7, distance = r * (1 + (i % 3) * .3);
          ctx.globalAlpha = (1 - t) * .8;
          ctx.fillRect(target.x + Math.cos(a) * distance, target.y + Math.sin(a) * distance, key ? 3 : 2, key ? 3 : 2);
        }
        if (settings.flash && key && t < .18) {
          ctx.globalAlpha = .18 * (1 - t / .18); ctx.beginPath(); ctx.arc(target.x, target.y, cell * .8, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (baseShapes && (step.radius ?? step.effect?.radius ?? 0) > 0) {
        const r = ((step.radius ?? step.effect?.radius ?? 0) + .5) * cell;
        ctx.globalAlpha = (1 - t) * .3;
        ctx.beginPath(); ctx.moveTo(target.x - r, target.y - r); ctx.lineTo(target.x + r, target.y - r);
        ctx.lineTo(target.x + r, target.y + r); ctx.lineTo(target.x - r, target.y + r); ctx.closePath(); ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/** Only sample while actively animating, so a 30fps idle scene does not self-degrade. */
export class MotionQuality {
  private at = 0;
  private previous = 0;
  private frames = 0;
  private automatic: Quality = 'standard';
  reset(): void { this.at = this.previous = this.frames = 0; this.automatic = 'standard'; }
  sample(now: number, active: boolean, requested: Quality): Quality {
    if (!active || !this.at || now - this.previous >= 1000) { this.at = now; this.frames = 0; }
    this.previous = now;
    if (active) this.frames++;
    if (active && now - this.at >= 3000) {
      if (this.frames * 1000 / (now - this.at) < 35) this.automatic = this.automatic === 'standard' ? 'smooth' : 'minimal';
      this.at = now; this.frames = 0;
    }
    const order: Quality[] = ['standard', 'smooth', 'minimal'];
    return order[Math.max(order.indexOf(requested), order.indexOf(this.automatic))];
  }
}
