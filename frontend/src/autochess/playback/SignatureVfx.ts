import { signatureFor, type SkillVfx } from '../../classic/skillVfx';
import type { AutoChessPresentationStep } from '../types';
import type { VfxCanvasContext } from './CanvasVfx';
import type { Point } from './visuals';

const summonShape: Record<string, SkillVfx[0]> = {
  玄武: 'ward', 朱雀: 'wing', 龙虎: 'flare', 三合一: 'summon',
};

export function signatureShape(step: AutoChessPresentationStep): SkillVfx | undefined {
  const signature = signatureFor(step.skill_id === 'Y6-S001' ? 'Y60-S001' : step.skill_id, step.form);
  if (!signature) return;
  const [motif, color, count, motion] = signature;
  if (step.kind === 'summon' && step.skill_id === 'Y12-S004') {
    const shape = step.label ? summonShape[step.label] ?? summonShape[step.label.slice(0, 2)] : undefined;
    return [shape ?? motif, color, count, 'area'];
  }
  if (step.kind === 'item') {
    const label = step.label ?? '';
    if (label === '蛋糕HP' || label.includes('生命')) return ['cake', '#66dc9d', count, motion];
    if (label === '蛋糕MP' || label.includes('魔力')) return ['cake', '#75c4ff', count, motion];
    if (label.includes('轻盈')) return ['wing', '#d0e9ff', count, motion];
    if (label.includes('幸运')) return ['star', '#ffdb80', count, motion];
  }
  if (step.skill_id === 'Y5-S002' && step.kind === 'resource' && step.resource === 'hp' &&
      (step.after ?? 0) > (step.before ?? 0)) return ['blood', '#ff759d', count, 'line'];
  if (step.skill_id === 'Y19-S004' && step.kind === 'sunset' && step.target)
    return [step.change === 'execute' ? 'slash' : 'leaf', color, count, 'line'];
  return signature;
}

export function line(ctx: VfxCanvasContext, from: Point, to: Point): void {
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
}

function polygon(ctx: VfxCanvasContext, x: number, y: number, n: number, radius: number, inner = radius, angle = -Math.PI / 2): void {
  for (let i = 0; i < n * 2; i++) {
    const a = angle + i * Math.PI / n, r = i % 2 ? inner : radius;
    if (i === 0) ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    else ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

export function drawMotif(ctx: VfxCanvasContext, motif: SkillVfx[0], x: number, y: number, r: number, spin: number): void {
  ctx.beginPath();
  switch (motif) {
    case 'slash':
    case 'blood':
    case 'moon':
      ctx.moveTo(x - r, y + r * 0.5);
      ctx.quadraticCurveTo(x + r * 0.22, y + r * 0.18, x + r, y - r);
      ctx.quadraticCurveTo(x + r * 0.65, y + r * 0.52, x - r, y + r * 0.5);
      if (motif === 'blood') line(ctx, { x: x - r * .7, y: y - r * .65 }, { x: x + r, y: y + r * .58 });
      if (motif === 'moon') { ctx.moveTo(x, y - r); ctx.arc(x, y, r, -Math.PI / 2, Math.PI * 0.7); }
      break;
    case 'bolt':
      ctx.moveTo(x - r, y - r * .65);
      ctx.lineTo(x + r * .35, y - r * .18);
      ctx.lineTo(x - r * .25, y + r * .22);
      ctx.lineTo(x + r, y + r * .64);
      break;
    case 'flare':
      ctx.moveTo(x, y - r);
      ctx.quadraticCurveTo(x - r * 1.4, y + r, x, y + r * .7);
      ctx.quadraticCurveTo(x + r * 1.5, y + r, x + r * .34, y - r * .58);
      ctx.lineTo(x + r * .14, y - r * .1);
      ctx.closePath();
      break;
    case 'frost':
      for (let i = 0; i < 6; i++) {
        const a = spin + i * Math.PI / 3, dx = Math.cos(a) * r, dy = Math.sin(a) * r;
        line(ctx, { x, y }, { x: x + dx, y: y + dy });
        ctx.moveTo(x + dx * .44 - dy * .2, y + dy * .44 + dx * .2);
        ctx.lineTo(x + dx * .68, y + dy * .68);
        ctx.lineTo(x + dx * .44 + dy * .2, y + dy * .44 - dx * .2);
      }
      break;
    case 'star': polygon(ctx, x, y, 4, r, r * .28, spin); break;
    case 'ward':
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * .79, y - r * .55);
      ctx.quadraticCurveTo(x + r * .72, y + r * .57, x, y + r);
      ctx.quadraticCurveTo(x - r * .72, y + r * .57, x - r * .79, y - r * .55);
      ctx.closePath();
      break;
    case 'flower':
      for (let i = 0; i < 6; i++) {
        const a = spin + i * Math.PI / 3, px = x + Math.cos(a) * r * .67, py = y + Math.sin(a) * r * .67;
        ctx.moveTo(px + r * .32, py);
        ctx.arc(px, py, r * .32, 0, Math.PI * 2);
      }
      break;
    case 'leaf':
      ctx.moveTo(x - r, y + r * .6);
      ctx.quadraticCurveTo(x - r, y - r, x + r, y - r * .65);
      ctx.quadraticCurveTo(x + r * .65, y + r, x - r, y + r * .6);
      line(ctx, { x: x - r, y: y + r * .64 }, { x: x + r * .74, y: y - r * .54 });
      break;
    case 'wing':
      ctx.moveTo(x - r, y - r * .65);
      ctx.quadraticCurveTo(x - r * .65, y + r * .7, x, y + r * .25);
      ctx.quadraticCurveTo(x + r * .65, y + r * .7, x + r, y - r * .65);
      ctx.quadraticCurveTo(x + r * .45, y - r * .22, x, y);
      ctx.quadraticCurveTo(x - r * .45, y - r * .22, x - r, y - r * .65);
      break;
    case 'rift':
      ctx.arc(x - r * .23, y, r * .74, spin, spin + Math.PI * 1.5);
      ctx.moveTo(x + r * .92, y);
      ctx.arc(x + r * .2, y, r * .72, 0, Math.PI * 1.6);
      break;
    case 'cake':
      ctx.moveTo(x - r, y + r * .5);
      ctx.lineTo(x - r, y - r * .08);
      ctx.lineTo(x + r * .36, y - r * .58);
      ctx.lineTo(x + r, y - r * .15);
      ctx.lineTo(x + r, y + r * .54);
      ctx.closePath();
      line(ctx, { x: x - r, y: y + r * .15 }, { x: x + r, y: y + r * .19 });
      break;
    case 'pixel':
      ctx.moveTo(x - r, y);
      ctx.lineTo(x - r * .33, y);
      ctx.lineTo(x - r * .33, y - r * .47);
      ctx.lineTo(x + r * .32, y - r * .47);
      ctx.lineTo(x + r * .32, y);
      ctx.lineTo(x + r, y);
      break;
    case 'city':
      ctx.moveTo(x - r, y + r * .65);
      ctx.lineTo(x - r, y - r * .2);
      ctx.lineTo(x - r * .5, y - r * .2);
      ctx.lineTo(x - r * .5, y - r * .72);
      ctx.lineTo(x + r * .42, y - r * .72);
      ctx.lineTo(x + r * .42, y - r * .2);
      ctx.lineTo(x + r, y - r * .2);
      ctx.lineTo(x + r, y + r * .65);
      ctx.closePath();
      break;
    case 'vines':
      for (let i = -1; i <= 1; i++) {
        ctx.moveTo(x, y + r * .9);
        ctx.quadraticCurveTo(x + r * (.35 + i), y, x + r * i * .85, y - r * .8);
      }
      break;
    case 'sun':
      polygon(ctx, x, y, 9, r, r * .72, spin);
      ctx.moveTo(x + r * .45, y);
      ctx.arc(x, y, r * .45, 0, Math.PI * 2);
      break;
    case 'summon':
      polygon(ctx, x, y, 3, r);
      polygon(ctx, x, y, 3, r * .74, r * .74, Math.PI / 2);
      break;
  }
  ctx.stroke();
}
