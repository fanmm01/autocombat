import type { AutoChessCombatFrame, AutoChessPresentationStep, AutoChessVfxPopup } from '../types';
import { combatCues, type CombatCue } from './CombatTimeline';
import { clamp01, easeOut } from './CombatPlayback';
import type { VfxCanvasContext } from './CanvasVfx';
import { drawMotif, line, signatureShape } from './SignatureVfx';
import type { SkillVfx } from '../../classic/skillVfx';
import type { Point } from './visuals';

type CellCenter = (coord: string) => Point | null;
type ShapeCue = { cue: CombatCue; shape: SkillVfx; from?: string; to: string; end: number; flight?: boolean };
const results = new Set(['impact', 'miss', 'reaction', 'shield', 'immune']);
const specialEvents = new Set(['summon', 'revive', 'prepare', 'release', 'sunset', 'item', 'transform', 'protect', 'summon_count']);

function defaultShape(step: AutoChessPresentationStep): SkillVfx {
  if (step.kind === 'reaction') return step.choice === 'dodge' ? ['rift', '#a1ddff', 2, 'area']
    : step.choice === 'counter' ? ['slash', '#e3b4ff', 2, 'line'] : ['ward', '#ffe2a2', 2, 'area'];
  if (step.kind === 'shield' || step.kind === 'immune') return ['ward', '#99e0ff', 2, 'area'];
  if (step.kind === 'summon') return ['summon', '#c8a0ff', 4, 'area'];
  if (step.kind === 'revive') return ['flower', '#87eaa6', 4, 'area'];
  return step.ranged ? ['bolt', '#bcd2ff', 2, 'line'] : ['slash', '#eed7b2', 2, 'line'];
}

export class RecordedVfx {
  private readonly shapes: ShapeCue[] = [];
  private readonly feedback: CombatCue[];
  private readonly actions: CombatCue[];

  constructor(frame: AutoChessCombatFrame) {
    const cues = combatCues(frame);
    this.feedback = cues.filter(cue => cue.popup);
    this.actions = cues.filter(({ step }) => step.kind === 'action' || step.kind === 'release');
    const sources = new Map<string, AutoChessPresentationStep>();
    const segmentActions = new Set(cues.filter(({ step }) => step.kind === 'roll' && !!step.action_id).map(({ step }) => step.action_id));
    for (const [index, cue] of cues.entries()) {
      const { step, at } = cue;
      if ((step.kind === 'action' || step.kind === 'release') && step.action_id) sources.set(step.action_id, step);
      const action = step.action_id ? sources.get(step.action_id) : undefined;
      const signature = signatureShape(step.form || !action ? step : { ...step, form: action.form });
      const shape = signature ?? defaultShape({ ...step, ranged: step.ranged ?? action?.ranged });
      const add = (to: string | undefined, from?: string, flight = false, end = at + 0.25, override = shape) => {
        if (to) this.shapes.push({ cue, shape: override, from, to, end, flight });
      };
      if (step.kind === 'roll' && action && step.coord && step.target_coord && step.uid === action.uid) {
        const landing = cues.slice(index + 1).find(next => next.step.action_id === step.action_id && (next.step.kind === 'roll' || results.has(next.step.kind)));
        add(step.target_coord, step.coord, true, Math.max(at + 0.025, landing?.at ?? at + 0.10));
      } else if (step.kind === 'action') {
        if (!segmentActions.has(step.action_id) || shape[3] === 'self')
          add(step.target_coord ?? step.coord, step.coord, !!step.target_coord && shape[3] !== 'self', at + 0.14);
      } else if (specialEvents.has(step.kind)) {
        const dest = step.kind === 'summon' || step.kind === 'item' || step.kind === 'sunset' || step.kind === 'release'
          ? step.target_coord ?? step.coord : step.coord;
        add(dest, step.coord);
      } else if (results.has(step.kind) && step.kind !== 'miss') {
        if (step.kind !== 'reaction' || step.outcome === '成功') {
          add(step.kind === 'impact' ? step.target_coord : step.coord, undefined, false, at + 0.20,
            step.kind === 'impact' ? shape : defaultShape(step));
        }
      } else if (step.kind === 'effect' && (signature || step.effect?.type === 'shield')) {
        const after = step.effect, before = step.before_effect;
        if (step.change !== 'update' || after?.stacks !== before?.stacks || after?.portalCharges !== before?.portalCharges) {
          add(after?.center ?? step.target_coord ?? step.coord, step.coord, false, at + 0.26,
            signature ?? ['ward', '#8bd8ff', 3, 'area']);
        }
      } else if (step.kind === 'resource' && signature && cue.popup?.kind === 'heal' && step.skill_id === 'Y5-S002') {
        add(step.coord, action?.target_coord, true, at + 0.13);
      }
    }
  }

  render(ctx: VfxCanvasContext, center: CellCenter, progress: number, minimal: boolean, label: DrawPopup): void {
    const spacing = Math.abs((center('B1')?.x ?? 40) - (center('A1')?.x ?? 0)) || 40;
    ctx.save();
    if (!minimal) for (const { cue, shape, from, to, end, flight } of this.shapes) {
      if (progress < cue.at || progress >= end) continue;
      const target = center(to), origin = from ? center(from) : null;
      if (!target) continue;
      const { step } = cue, [motif, color, count, motion] = shape;
      const t = clamp01((progress - cue.at) / (end - cue.at));
      const showProjectile = flight && origin && (step.ranged || ['bolt', 'flare', 'frost', 'star', 'pixel', 'leaf', 'blood'].includes(motif));
      const radius = Math.min(28, spacing * (0.27 + easeOut(t) * 0.28));
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.globalAlpha = showProjectile ? 0.9 : (1 - t * t) * 0.94;
      if (showProjectile) {
        const head = { x: origin.x + (target.x - origin.x) * t, y: origin.y + (target.y - origin.y) * t };
        ctx.beginPath();
        if (step.skill_id === 'Y14-S007') {
          ctx.lineWidth = 5;
          line(ctx, origin, target);
        } else {
          const n = motion === 'fan' ? count : 1;
          const distance = Math.hypot(target.x - origin.x, target.y - origin.y) || 1;
          for (let i = 0; i < n; i++) {
            const offset = n === 1 ? 0 : (i - (n - 1) / 2) * 10;
            ctx.moveTo(origin.x, origin.y);
            ctx.quadraticCurveTo(head.x - (target.y - origin.y) / distance * offset,
              head.y + (target.x - origin.x) / distance * offset, head.x, head.y);
          }
        }
        ctx.stroke();
        drawMotif(ctx, motif, head.x, head.y, radius * .56, 0);
      } else {
        if (origin && from !== to && ['release', 'prepare', 'summon', 'item', 'sunset'].includes(step.kind)) {
          ctx.beginPath(); line(ctx, origin, target); ctx.stroke();
        }
        if (step.size === 2 || (step.radius ?? step.effect?.radius ?? 0) > 0) {
          const r = step.size === 2 ? spacing : ((step.radius ?? step.effect?.radius ?? 0) + .5) * spacing;
          const x = target.x + (step.size === 2 ? spacing * .5 : 0);
          const y = target.y + (step.size === 2 ? spacing * .5 : 0);
          ctx.beginPath();
          ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y - r);
          ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); ctx.closePath(); ctx.stroke();
        }
        drawMotif(ctx, motif, target.x, target.y, radius, t * 0.7);
        if (step.kind === 'impact' && motion === 'fan') drawMotif(ctx, motif, target.x + radius * .28, target.y - radius * .3, radius * .72, 0);
      }
    }
    ctx.restore();
    for (const { step, at } of this.actions) {
      if (!step.skill_id || !step.label || progress < at || progress > at + 0.22) continue;
      const pt = center(step.coord ?? '');
      if (pt) label(ctx, { coord: step.coord ?? '', uid: step.uid ?? '', kind: 'status', text: step.label }, pt, 0, 0, true);
    }
  }

  renderFeedback(ctx: VfxCanvasContext, center: CellCenter, p: number, minimal: boolean, label: DrawPopup): void {
    const visible = this.feedback.filter(({ at }) => at <= p && p < at + 0.36).slice(-24);
    for (const { popup, at, lane } of visible) {
      if (!popup) continue;
      const pt = center(popup.coord);
      if (pt) label(ctx, popup, pt, lane, clamp01((p - at) / .36), minimal);
    }
  }
}

type DrawPopup = (ctx: VfxCanvasContext, popup: AutoChessVfxPopup, point: Point, lane: number, age: number, minimal: boolean) => void;
