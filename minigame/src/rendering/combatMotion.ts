import type { PresentationStep } from '@shared/shared/types';
import type { AutoChessCombatFrame } from '@shared/autochess/types';
import { combatCues } from '@shared/autochess/playback/CombatTimeline';
import { clamp01, easeOut, IMPACT } from '@shared/autochess/playback/CombatPlayback';
import { drawMotif } from '@shared/autochess/playback/SignatureVfx';
import { signatureFor, type SkillVfx } from '@shared/classic/skillVfx';
import type { MotionSettings } from '@shared/autochess/playback/feedback';
import { gridPoint, type Point } from '@shared/autochess/playback/visuals';
import type { VfxCanvasContext } from '@shared/autochess/playback/CanvasVfx';
import {
  ImpactDirector,
  classifyDamageTier,
  type CameraTransform,
  type ImpactTier,
} from './impactDirector';
import { RingPool, SparkPool, drawDualGlow } from './motionPrimitives';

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
  return step.kind === 'impact' && step.crit === true ||
    ['revive', 'transform'].includes(step.kind) ||
    step.kind === 'defeat' && step.change !== 'expire' ||
    step.kind === 'sunset' && step.change === 'burst';
}
const isImpact = (step: MotionStep) => ['impact', 'revive', 'transform', 'summon', 'shield', 'defeat'].includes(step.kind) ||
  step.kind === 'resource' && step.resource === 'hp' || step.kind === 'sunset' && step.change === 'burst';

export interface MotionDeformation {
  x: number;
  y: number;
  sx: number;
  sy: number;
  flashColor: string | null;
  flashAlpha: number;
  hpBarShake: number;
  hpBarFlash: number;
  blockArc: { dx: number; dy: number; alpha: number } | null;
}

/** WeChat-only embellishment. Shared browser rendering remains unchanged. */
export class CombatMotion {
  cues: MotionCue[] = [];
  time = Date.now();
  particles = 0;
  readonly impact = new ImpactDirector();
  readonly sparks = new SparkPool();
  readonly rings = new RingPool();
  private wall: number | null = null;
  private hold = 0;
  private lastHold = -Infinity;
  private lastRenderAt = 0;
  private lastSpeed = 1;
  private frame: AutoChessCombatFrame | null = null;
  private emitted = new Set<string>();
  private renderedIds = new Set<string>();
  private blockArcs = new Map<string, { dx: number; dy: number; start: number; duration: number }>();

  clear(now = Date.now()): void {
    this.cues = []; this.frame = null; this.emitted.clear(); this.renderedIds.clear();
    this.particles = 0; this.impact.clear(); this.sparks.clear(); this.rings.clear();
    this.blockArcs.clear();
    this.time = now; this.wall = null; this.hold = 0; this.lastHold = -Infinity; this.lastRenderAt = 0;
  }
  tick(now: number, quality: Quality, speed: number): number {
    this.lastSpeed = speed;
    const delta = this.wall === null ? 0 : Math.max(0, now - this.wall);
    const pause = quality === 'standard' && speed < 4 ? Math.min(delta, this.hold) : 0;
    this.time = this.wall === null ? now : this.time + delta - pause;
    this.wall = now; this.hold = Math.max(0, this.hold - delta);
    this.prune(this.time, quality);
    return this.time;
  }
  prune(now: number, quality: Quality): void {
    this.cues = quality === 'minimal' ? [] : this.cues.filter(cue => cue.expires > now).slice(-24);
    for (const [uid, arc] of this.blockArcs) {
      if (now >= arc.start + arc.duration) this.blockArcs.delete(uid);
    }
    this.impact.prune(now, quality);
    if (quality === 'minimal') {
      this.particles = 0; this.hold = 0; this.sparks.clear(); this.rings.clear();
      this.blockArcs.clear(); this.renderedIds.clear();
    }
  }
  private stepVector(step: MotionStep): { dx: number; dy: number } {
    const a = step.coord ? gridPoint(step.coord) : null;
    const b = step.target_coord ? gridPoint(step.target_coord) : null;
    if (a && b && (a.x !== b.x || a.y !== b.y)) {
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { dx: (b.x - a.x) / len, dy: (b.y - a.y) / len };
    }
    return { dx: 1, dy: 0 };
  }
  add(cue: MotionCue, quality: Quality, speed: number): void {
    this.lastSpeed = speed;
    if (quality === 'minimal') return;
    this.cues.push(cue); this.cues = this.cues.slice(-24);
    const step = cue.step;
    if (quality === 'standard' && speed < 4 && isKeyMoment(step) && cue.start - this.lastHold >= 300) {
      this.hold = 50; this.lastHold = cue.start;
    }
    const { dx, dy } = this.stepVector(step);
    if (step.kind === 'impact') {
      const targetUid = step.target ?? step.uid;
      const tier: ImpactTier = step.crit ? 'crit' : 'light';
      this.impact.triggerHit(targetUid, dx, dy, tier, cue.start, quality, speed);
    } else if (step.kind === 'resource' && step.resource === 'hp' && (step.before ?? 0) > (step.after ?? 0)) {
      const dmg = (step.before ?? 0) - (step.after ?? 0);
      const tier = classifyDamageTier(Boolean(step.crit), dmg, Math.max(step.before ?? 0, 40), (step.after ?? 0) <= 0);
      if (tier !== 'light' || !this.cues.some(c => c.step.kind === 'impact' && (c.step.target ?? c.step.uid) === step.uid && Math.abs(c.start - cue.start) < 80)) {
        this.impact.triggerHit(step.uid, dx, dy, tier, cue.start, quality, speed);
      }
    } else if (step.kind === 'reaction' && step.outcome === '成功' && step.choice === 'block' && step.uid) {
      this.blockArcs.set(step.uid, { dx: -dx, dy: -dy, start: cue.start, duration: 240 });
      this.impact.triggerBlock(step.uid, -dx, -dy, cue.start, quality, speed);
    } else if (step.kind === 'defeat' && step.change !== 'expire') {
      this.impact.triggerKo(dx, dy, cue.start, quality, speed);
    } else if (step.kind === 'sunset' && step.change === 'burst') {
      this.impact.triggerKo(0, -1, cue.start, quality, speed);
    } else if (step.kind === 'action' || step.kind === 'release') {
      if (step.uid) {
        this.impact.triggerAttack(step.uid, dx, dy, Boolean(step.ranged), cue.start, quality, speed);
      }
    }
  }
  triggerUltimateImpact(
    now: number,
    quality: Quality,
    speed: number,
    dirX: number,
    originPt?: Point | null,
    color = '#f4c86a',
    cell = 48,
  ): void {
    this.impact.triggerUltimate(now, quality, speed, dirX, originPt, color, cell, this.rings);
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
  deformation(uid: string, now: number, quality: Quality): MotionDeformation {
    if (quality === 'minimal') {
      return { x: 0, y: 0, sx: 1, sy: 1, flashColor: null, flashAlpha: 0, hpBarShake: 0, hpBarFlash: 0, blockArc: null };
    }
    const sample = this.impact.sampleUnit(uid, now, quality);
    const arc = this.blockArcs.get(uid);
    let blockArc: { dx: number; dy: number; alpha: number } | null = null;
    if (arc && now < arc.start + arc.duration) {
      const t = clamp01((now - arc.start) / arc.duration);
      blockArc = { dx: arc.dx, dy: arc.dy, alpha: (1 - t) * 0.96 };
    }
    return {
      x: sample.dx,
      y: sample.dy,
      sx: sample.sx,
      sy: sample.sy,
      flashColor: sample.flashColor,
      flashAlpha: sample.flashAlpha,
      hpBarShake: sample.hpBarShake,
      hpBarFlash: sample.hpBarFlash,
      blockArc,
    };
  }
  shake2d(now: number, settings: MotionSettings & { shakeScale?: number }, quality: Quality): CameraTransform {
    if (!settings.shake || quality === 'minimal') return { x: 0, y: 0, scale: 1 };
    const cam = this.impact.sampleCamera(now, settings, quality);
    if (cam.x !== 0 || cam.y !== 0 || cam.scale !== 1) return cam;
    const cue = [...this.cues].reverse().find(c => isImpact(c.step) && now - c.start < 160);
    if (!cue) return { x: 0, y: 0, scale: 1 };
    const rawUserScale = settings.shakeScale;
    const userScale =
      typeof rawUserScale === 'number' && Number.isFinite(rawUserScale)
        ? Math.max(0.25, Math.min(2, rawUserScale))
        : 1;
    const age = clamp01((now - cue.start) / 160);
    return { x: Math.sin(age * 28) * (1 - age) * (isKeyMoment(cue.step) ? 3.85 : 1.9) * userScale, y: 0, scale: 1 };
  }
  shake(now: number, settings: MotionSettings, quality: Quality): number {
    return this.shake2d(now, settings, quality).x;
  }
  renderVignette(
    ctx: VfxCanvasContext,
    bounds: { x: number; y: number; w: number; h: number },
    now: number,
    quality: Quality,
  ): void {
    this.impact.renderVignette(ctx as unknown as WxCanvasRenderingContext2D, bounds, now, quality);
  }
  render(ctx: VfxCanvasContext, center: Center, cell: number, now: number,
    settings: MotionSettings, quality: Quality, baseShapes = false): void {
    const dt = this.lastRenderAt ? Math.min(50, Math.max(0, now - this.lastRenderAt)) : 16;
    this.lastRenderAt = now;
    this.prune(now, quality);
    this.sparks.setQuality(quality);
    if (quality === 'minimal') {
      this.particles = 0;
      return;
    }
    this.sparks.update(dt);
    this.rings.update(dt);
    const wxCtx = ctx as unknown as WxCanvasRenderingContext2D;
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
      const key = isKeyMoment(step), radius = cell * (key ? .56 : .34);
      const tx = target.x + (step.size === 2 ? cell * .5 : 0);
      const ty = target.y + (step.size === 2 ? cell * .5 : 0);
      const adjTarget = { x: tx, y: ty };

      // Emit one-shot pooled physics sparks, shockwaves, impact crosses & oriented slashes per cue
      if (!this.renderedIds.has(cue.id)) {
        this.renderedIds.add(cue.id);
        if (this.renderedIds.size > 96) {
          const keep = new Set(this.cues.map(c => c.id));
          this.renderedIds = keep;
        }
        let dx = 1, dy = 0;
        if (source && (adjTarget.x !== source.x || adjTarget.y !== source.y)) {
          const len = Math.hypot(adjTarget.x - source.x, adjTarget.y - source.y) || 1;
          dx = (adjTarget.x - source.x) / len;
          dy = (adjTarget.y - source.y) / len;
        }
        if (step.kind === 'impact') {
          const tier: ImpactTier = step.crit ? 'crit' : 'light';
          const isSlash = !step.ranged || motif === 'slash' || motif === 'blood' || motif === 'moon';
          this.impact.triggerHit(step.target ?? step.uid, dx, dy, tier, now, quality, this.lastSpeed, {
            targetPt: adjTarget,
            color: step.crit ? '#ffe081' : color,
            cell,
            slash: isSlash,
            sparks: this.sparks,
            rings: this.rings,
          });
        } else if (step.kind === 'reaction' && step.choice === 'block') {
          this.impact.triggerBlock(step.uid, -dx, -dy, now, quality, this.lastSpeed, adjTarget, cell, this.sparks, this.rings);
        } else if (step.kind === 'defeat' && step.change !== 'expire') {
          this.impact.triggerKo(dx, dy, now, quality, this.lastSpeed, adjTarget, color, cell, this.sparks, this.rings);
        } else if (step.kind === 'sunset' && step.change === 'burst') {
          this.impact.triggerKo(0, -1, now, quality, this.lastSpeed, adjTarget, '#ff9f5a', cell * 1.25, this.sparks, this.rings);
        } else if (step.kind === 'resource' && step.resource === 'hp' && (step.before ?? 0) > (step.after ?? 0)) {
          const dmg = (step.before ?? 0) - (step.after ?? 0);
          const tier = classifyDamageTier(Boolean(step.crit), dmg, Math.max(step.before ?? 0, 40), (step.after ?? 0) <= 0);
          if (tier === 'heavy' || tier === 'crit' || tier === 'ko') {
            this.impact.triggerHit(step.uid, dx, dy, tier, now, quality, this.lastSpeed, {
              targetPt: adjTarget,
              color: tier === 'crit' ? '#ffe081' : color,
              cell,
              slash: false,
              sparks: this.sparks,
              rings: this.rings,
            });
          }
        } else if (['summon', 'revive', 'transform'].includes(step.kind)) {
          this.rings.spawn(adjTarget.x, adjTarget.y, cell * 0.14, cell * 0.72, color, 340, 2.5, true);
          this.sparks.burst(adjTarget.x, adjTarget.y, color, quality === 'standard' ? 10 : 4, {
            shape: 'diamond',
            speedMin: 0.05,
            speedMax: 0.19,
            lifeMin: 180,
            lifeMax: 380,
            gravity: -0.00005,
          });
        } else if (['action', 'release'].includes(step.kind) && step.ranged && source) {
          this.impact.triggerAttack(step.uid ?? '', dx, dy, true, now, quality, this.lastSpeed, source, color, cell);
        }
      }

      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = key ? 2.8 : 1.9;
      ctx.globalAlpha = (1 - t * t) * .88;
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
        const origin = source ?? adjTarget;
        const charge = Math.sin(Math.min(1, active / .3) * Math.PI);
        drawDualGlow(wxCtx, quality, color, 2.2, (1 - t * t) * 0.82, () => {
          ctx.beginPath();
          ctx.arc(origin.x, origin.y, cell * (.25 + charge * .15), -.8 + active * 4, 2.4 + active * 4);
        });
        if (step.kind !== 'prepare' && source && step.target_coord && mode !== 'self') {
          const flight = easeOut((active - .2) / .7);
          const n = quality === 'standard' ? Math.min(count, mode === 'fan' ? 5 : 1) : 1;
          for (let j = 0; j < n; j++) {
            const spread = (j - (n - 1) / 2) * 12 * Math.sin(flight * Math.PI);
            const head = { x: source.x + (adjTarget.x - source.x) * flight, y: source.y + (adjTarget.y - source.y) * flight + spread };
            drawDualGlow(wxCtx, quality, color, 2.4, (1 - t * 0.4) * 0.92, () => {
              ctx.beginPath();
              const trail = quality === 'standard' ? 5 : 2;
              for (let i = trail; i >= 0; i--) {
                const f = Math.max(0, flight - i * .065);
                const x = source.x + (adjTarget.x - source.x) * f, y = source.y + (adjTarget.y - source.y) * f + spread;
                if (i === trail) ctx.moveTo(x, y); else ctx.lineTo(x, y);
              }
            });
            if (baseShapes) {
              ctx.save();
              ctx.globalAlpha = 0.92;
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.6;
              drawMotif(ctx, motif, head.x, head.y, cell * .14, active * 3);
              ctx.stroke();
              ctx.restore();
            }
          }
        }
      } else if (isImpact(step) || baseShapes && ['reaction', 'effect', 'item', 'protect', 'defeat', 'sunset', 'immune'].includes(step.kind)) {
        if (baseShapes) {
          drawDualGlow(wxCtx, quality, color, key ? 2.6 : 1.9, (1 - t * t) * 0.88, () => {
            drawMotif(ctx, motif, adjTarget.x, adjTarget.y, radius * (.6 + easeOut(t) * .85), t);
          });
        }
        if (settings.flash && key && t < .18) {
          ctx.globalAlpha = .2 * (1 - t / .18); ctx.beginPath(); ctx.arc(adjTarget.x, adjTarget.y, cell * .86, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (baseShapes && (step.radius ?? step.effect?.radius ?? 0) > 0) {
        const r = ((step.radius ?? step.effect?.radius ?? 0) + .5) * cell;
        ctx.globalAlpha = (1 - t) * .32;
        ctx.beginPath(); ctx.moveTo(adjTarget.x - r, adjTarget.y - r); ctx.lineTo(adjTarget.x + r, adjTarget.y - r);
        ctx.lineTo(adjTarget.x + r, adjTarget.y + r); ctx.lineTo(adjTarget.x - r, adjTarget.y + r); ctx.closePath(); ctx.stroke();
      }
    }
    ctx.restore();
    this.impact.renderImpactLayer(wxCtx, now, quality);
    this.rings.render(wxCtx, quality);
    this.sparks.render(wxCtx, quality);
    this.particles = this.sparks.active;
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
