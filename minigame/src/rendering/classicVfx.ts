import type { PresentationStep, Snapshot, Unit } from '@shared/shared/types';
import { clamp01, easeOut } from '@shared/autochess/playback/CombatPlayback';
import { gridPoint, type Point } from '@shared/autochess/playback/visuals';
import { drawMotif } from '@shared/autochess/playback/SignatureVfx';
import type { ClassicCue } from './classicPlayback';
import { CombatMotion, type Quality } from './combatMotion';
import { drawClippedText, fillRoundRect, PALETTE, resolveFontSize, strokeRoundRect } from './ui';

export interface ClassicPose {
  unit: Unit; x: number; y: number; alpha: number; sx: number; sy: number; lagHp: number; shield: number;
}
export function classicPoses(snapshot: Snapshot, cues: ClassicCue[], now: number, quality: Quality): ClassicPose[] {
  const reduced = quality === 'minimal';
  const units = new Map(snapshot.units.map(unit => [unit.uid, unit]));
  for (const cue of cues) {
    if (cue.step.kind !== 'defeat') continue;
    const previous = cue.before.units.find(unit => unit.uid === cue.step.uid);
    if (previous && !units.has(previous.uid)) units.set(previous.uid, { ...previous, hp: 0, life_state: 'defeated' });
  }
  return [...units.values()].flatMap(unit => {
    const point = gridPoint(unit.coord);
    if (!point) return [];
    let { x, y } = point, alpha = unit.life_state === 'defeated' ? 0 : 1, sx = 1, sy = 1, lagHp = unit.hp;
    const own = cues.filter(cue => cue.step.uid === unit.uid);
    const move = [...own].reverse().find(cue => cue.step.kind === 'move');
    if (move && !reduced) {
      const step = move.step, t = clamp01((now - move.start) / Math.max(1, move.duration));
      const origin = step.origin ?? move.before.units.find(u => u.uid === unit.uid)?.coord;
      const path = (step.path?.length ? step.path : [origin, step.coord]).map(coord => gridPoint(coord ?? '')).filter((p): p is Point => !!p);
      const valid = path.length >= 2 && path.every((p, i) => !i || Math.max(Math.abs(p.x - path[i - 1].x), Math.abs(p.y - path[i - 1].y)) <= 1);
      if (valid) {
        const f = easeOut(t) * (path.length - 1), index = Math.min(path.length - 2, Math.floor(f));
        x = path[index].x + (path[index + 1].x - path[index].x) * (f - index);
        y = path[index].y + (path[index + 1].y - path[index].y) * (f - index) - Math.sin(t * Math.PI) * .06;
      } else if (t < 1) {
        const p = t < .5 ? gridPoint(origin ?? '') : point;
        if (p) { x = p.x; y = p.y; }
        alpha *= Math.abs(t * 2 - 1);
      }
    }
    const attack = [...own].reverse().find(cue => cue.step.kind === 'action' || cue.step.kind === 'release');
    if (attack && !reduced) {
      const t = clamp01((now - attack.start) / Math.max(1, attack.duration));
      const target = gridPoint(attack.step.target_coord ?? '');
      if (target && !attack.step.ranged) {
        const d = Math.hypot(target.x - x, target.y - y) || 1;
        const lunge = t < .22 ? -Math.sin(t / .22 * Math.PI) * .07 : Math.sin((t - .22) / .78 * Math.PI) * .32;
        x += (target.x - x) / d * lunge; y += (target.y - y) / d * lunge;
      }
      sx += Math.sin(t * Math.PI) * .10; sy -= Math.sin(t * Math.PI) * .06;
    }
    const reaction = [...own].reverse().find(cue => cue.step.kind === 'reaction' && cue.step.outcome === '成功');
    if (reaction && !reduced) {
      const t = clamp01((now - reaction.start) / 220), pulse = Math.sin(t * Math.PI);
      if (reaction.step.choice === 'dodge') { x += pulse * .16; y -= pulse * .08; }
      if (reaction.step.choice === 'block') { sx *= 1 - pulse * .12; sy *= 1 + pulse * .08; }
    }
    const entry = [...cues].reverse().find(cue => cue.step.kind === 'summon' && (cue.step.target ?? cue.step.uid) === unit.uid ||
      cue.step.kind === 'revive' && cue.step.uid === unit.uid);
    const death = [...own].reverse().find(cue => cue.step.kind === 'defeat');
    if (death && (!entry || death.start > entry.start) && unit.life_state === 'defeated') {
      const t = reduced ? 1 : clamp01((now - death.start) / Math.max(1, death.duration));
      alpha = 1 - t; sx *= 1 - t * .65; sy *= 1 - t * .65;
    } else if (entry && !reduced) {
      const t = easeOut((now - entry.start) / Math.max(180, entry.duration));
      alpha *= t; sx *= .25 + t * .75; sy *= .25 + t * .75;
    }
    const damage = [...own].reverse().find(cue => cue.step.kind === 'resource' && cue.step.resource === 'hp' &&
      (cue.step.before ?? 0) > (cue.step.after ?? 0));
    if (damage && !reduced) lagHp = Math.max(unit.hp, (damage.step.before ?? unit.hp) +
      (unit.hp - (damage.step.before ?? unit.hp)) * easeOut((now - damage.start - 80) / 240));
    if (unit.size === 2) { x += .5; y += .5; }
    const shield = (snapshot.effects ?? []).filter(effect => effect.type === 'shield' &&
      effect.targetUserId === unit.uid).reduce((sum, effect) => sum + Number(effect.value ?? 0), 0);
    return [{ unit, x, y, alpha, sx, sy, lagHp, shield }];
  });
}

export function classicLabel(step: PresentationStep): string {
  if (step.kind === 'round') return `第 ${step.value ?? ''} 回合`;
  if (step.kind === 'resource' && step.before !== undefined && step.after !== undefined) {
    const d = step.after - step.before;
    return d ? `${step.crit && d < 0 ? '暴击 ' : ''}${step.resource === 'hp' ? '' : step.label === '月能' ? '月能 ' : `${step.resource?.toUpperCase()} `}${d > 0 ? '+' : ''}${d}` : '';
  }
  if (step.kind === 'roll') return step.value === undefined ? '' : `D100 ${step.value}`;
  if (step.kind === 'shield') return `护盾吸收 ${step.value ?? 0}`;
  if (step.kind === 'immune') return '免疫';
  if (step.kind === 'miss') return '未命中';
  if (step.kind === 'reaction') return `${({ dodge: '闪避', block: '格挡', counter: '反击' } as Record<string, string>)[step.choice ?? ''] ?? '反应'}${step.outcome ?? ''}`;
  if (step.kind === 'item') return `${({ personal: '个人库存', shared_ready: '共享库存', eat: '食用', give: '赠予', craft: '制造' } as Record<string, string>)[step.change ?? ''] ?? ''} ${step.label ?? '道具'}${step.value ? ` ×${step.value}` : ''}`.trim();
  if (step.kind === 'defeat') return step.change === 'expire' ? '召唤结束' : '阵亡';
  if (step.kind === 'revive') return '复活';
  if (step.kind === 'summon') return `召唤 ${step.label ?? ''}`;
  if (step.kind === 'summon_count') return `召唤组 ×${step.value ?? step.after ?? 0}`;
  if (step.kind === 'transform') return '形态切换';
  if (step.kind === 'protect') return step.change === 'apply' ? '不可指定' : '保护解除';
  if (step.kind === 'prepare') return '吟唱';
  if (step.kind === 'sunset') return ({ prepare: '夕阳燃尽', marked: '追猎', execute: '斩杀', burst: '夕阳终爆' } as Record<string, string>)[step.change ?? ''] ?? '';
  if (step.kind === 'effect') return step.change === 'remove' ? '' : step.effect?.type === 'dying' ? '濒死' : step.effect?.auxType ?? step.effect?.spellName ?? '';
  return ['action', 'release'].includes(step.kind) ? step.label ?? '' : '';
}

export class ClassicVfx {
  readonly motion = new CombatMotion();
  clear(): void { this.motion.clear(); }
  add(cues: ClassicCue[], quality: Quality, speed: number): void {
    for (const cue of cues) this.motion.add(cue, quality, speed);
  }
  anchors(ctx: WxCanvasRenderingContext2D, snapshot: Snapshot, center: (coord: string) => Point | null, cell: number, now: number, quality: Quality): void {
    if (snapshot.state.phase === 'ended') return;
    ctx.save();
    const pulse = quality === 'minimal' ? 0.5 : 0.5 + 0.5 * Math.sin(now / 260);
    for (const cast of snapshot.sunset ?? []) {
      const point = center(cast.center); if (!point) continue;
      ctx.save();
      ctx.strokeStyle = '#ffad79'; ctx.lineWidth = 1.6;
      ctx.globalAlpha = quality === 'minimal' ? .65 : .55 + pulse * .3;
      const glow = ctx.createRadialGradient(point.x, point.y, 4, point.x, point.y, cell * .52);
      glow.addColorStop(0, 'rgba(255, 166, 102, 0.28)'); glow.addColorStop(1, 'rgba(255, 166, 102, 0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(point.x, point.y, cell * .52, 0, Math.PI * 2); ctx.fill();
      drawMotif(ctx, 'sun', point.x, point.y, cell * .4, quality === 'minimal' ? 0 : now / 4000);
      drawClippedText(ctx, `夕阳 · ${Math.max(0, 3 - (snapshot.state.round - cast.round))}`, point.x, point.y + cell * .52, cell * 2.2, '#ffc495', '700 15px "PingFang SC", sans-serif', 'center');
      ctx.restore();
    }
    for (const chant of snapshot.chants ?? []) {
      const point = center(snapshot.units.find(u => u.uid === chant.uid)?.coord ?? ''); if (!point) continue;
      ctx.save();
      ctx.strokeStyle = '#c5adff'; ctx.lineWidth = 1.6; ctx.globalAlpha = .82;
      ctx.beginPath(); ctx.arc(point.x, point.y, cell * .42, 0, Math.PI * 2); ctx.stroke();
      if (quality !== 'minimal') {
        ctx.save(); ctx.translate(point.x, point.y); ctx.rotate(now / 900);
        ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(197, 173, 255, 0.55)';
        ctx.beginPath(); ctx.arc(0, 0, cell * .50, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]); ctx.restore();
      }
      const target = center(snapshot.units.find(u => u.uid === chant.target)?.coord ?? '');
      if (target) {
        ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(point.x, point.y); ctx.lineTo(target.x, target.y); ctx.stroke();
        ctx.setLineDash([]);
      }
      drawClippedText(ctx, `吟唱 ${chant.remaining ?? ''}`, point.x, point.y - cell * .50, cell * 2.2, '#dccaff', '700 15px "PingFang SC", sans-serif', 'center');
      ctx.restore();
    }
    const reaction = snapshot.reaction;
    if (reaction) {
      const point = center(snapshot.units.find(u => u.uid === reaction.defender)?.coord ?? '');
      if (point) {
        ctx.save();
        ctx.strokeStyle = '#7be8ff'; ctx.lineWidth = 2; ctx.globalAlpha = 0.65 + pulse * 0.3;
        ctx.beginPath(); ctx.arc(point.x, point.y, cell * (.44 + (quality === 'minimal' ? 0 : pulse * .05)), 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }
  feedback(ctx: WxCanvasRenderingContext2D, cues: ClassicCue[], snapshot: Snapshot, center: (coord: string) => Point | null,
    cell: number, now: number, quality: Quality, bounds: { x: number; y: number; w: number; h: number }): void {
    const lanes = new Map<string, number>();
    for (const cue of cues) {
      const step = cue.step, label = classicLabel(step);
      if (!label) continue;
      const t = clamp01((now - cue.start) / Math.max(1, cue.expires - cue.start));
      if (step.kind === 'round') {
        ctx.save();
        ctx.globalAlpha = quality === 'minimal' ? 0.95 : Math.sin(Math.min(1, t) * Math.PI);
        const rw = Math.min(bounds.w - 24, 210), rh = 36;
        const rx = bounds.x + bounds.w / 2 - rw / 2, ry = bounds.y + 12;
        fillRoundRect(ctx, rx, ry, rw, rh, 18, 'rgba(18, 22, 44, 0.92)');
        strokeRoundRect(ctx, rx, ry, rw, rh, 18, PALETTE.gold, 1.4);
        drawClippedText(ctx, label, bounds.x + bounds.w / 2, ry + rh / 2 + 0.5, rw - 16, PALETTE.gold, '700 19px "PingFang SC", sans-serif', 'center', 'middle');
        ctx.restore();
        continue;
      }
      const targetFirst = ['effect', 'summon', 'item'].includes(step.kind);
      const uid = targetFirst ? step.target ?? step.uid : step.uid;
      const coord = (targetFirst ? step.target_coord : undefined) ?? step.coord ?? snapshot.units.find(u => u.uid === uid)?.coord;
      const point = center(coord ?? ''); if (!point) continue;
      const lane = lanes.get(coord!) ?? 0; lanes.set(coord!, lane + 1);
      if (lane >= 4) continue;
      const lift = quality === 'minimal' ? 0 : easeOut(t) * 18;
      const offset = cell * .64 + lane * 19 + lift;
      const x = Math.max(bounds.x + 60, Math.min(point.x, bounds.x + bounds.w - 60));
      const y = point.y - offset < bounds.y + 18 ? Math.min(bounds.y + bounds.h - 14, point.y + offset) : point.y - offset;

      const isResource = step.kind === 'resource';
      const isDamage = isResource && step.resource === 'hp' && (step.after ?? 0) < (step.before ?? 0);
      const isHeal = isResource && step.resource === 'hp' && (step.after ?? 0) > (step.before ?? 0);
      const isShield = step.kind === 'shield' || step.kind === 'immune';
      const isTagPill = ['action', 'release', 'reaction', 'summon', 'transform', 'revive', 'sunset'].includes(step.kind);
      const color = isDamage ? (step.crit ? '#ffcf70' : '#ff85a5')
        : isHeal ? '#6ef2ae'
          : isShield ? '#7ce8ff'
            : isResource ? '#b8aaff'
              : '#ffe3a3';

      ctx.save();
      ctx.globalAlpha = quality === 'minimal' ? 1 : Math.min(1, (1 - t * t) * 1.15);
      const pop = quality !== 'minimal' && (step.crit || isDamage) ? 1 + (1 - easeOut(Math.min(1, t * 4))) * (step.crit ? 0.34 : 0.16) : 1;
      if (pop !== 1) { ctx.translate(x, y); ctx.scale(pop, pop); ctx.translate(-x, -y); }

      const baseFs = step.crit ? 22 : isDamage || isHeal ? 18 : 16;
      const fontSize = resolveFontSize(baseFs, { min: 13, max: 26 });
      const font = `700 ${fontSize}px "PingFang SC", sans-serif`;
      ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

      if (isTagPill) {
        const pw = Math.min(Math.min(bounds.w - 16, 236), Math.max(54, ctx.measureText(label).width + 20));
        const ph = fontSize + 8;
        fillRoundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2, 'rgba(14, 18, 36, 0.88)');
        strokeRoundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2, 'rgba(244, 200, 106, 0.55)', 1);
        ctx.fillStyle = color;
        ctx.fillText(label, x, y + 0.5, pw - 10);
      } else {
        const maxW = Math.min(bounds.w - 16, 240);
        ctx.lineWidth = step.crit ? 4.8 : 3.8;
        ctx.strokeStyle = step.crit ? '#4a1829' : 'rgba(10, 13, 28, 0.92)';
        ctx.strokeText(label, x, y, maxW);
        ctx.fillStyle = color;
        ctx.fillText(label, x, y, maxW);
      }
      ctx.restore();
    }
  }
}
