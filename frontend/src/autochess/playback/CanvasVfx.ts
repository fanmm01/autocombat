/** Small structural Canvas contract shared by DOM and WeChat contexts. */
export interface VfxCanvasContext {
  strokeStyle: unknown;
  fillStyle: unknown;
  globalAlpha: number;
  globalCompositeOperation: string;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  stroke(): void;
  fill(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeText(text: string, x: number, y: number): void;
  fillText(text: string, x: number, y: number): void;
}
import type { AutoChessVfxEvent } from '../types';
import { clamp01, easeOut, IMPACT } from './CombatPlayback';
import { ParticlePool } from './visuals';

export const VFX_COLORS: Record<string, string> = {
  fire: '#ff8541',
  frost: '#89eaff',
  star: '#ffe081',
  blood: '#ff527a',
  heal: '#63edab',
  summon: '#c199ff',
  slash: '#fff0cc',
  lightning: '#91cfff',
  shadow: '#ad83e8',
  arcane: '#cf9fff',
  shield: '#79d9ff',
};
const POPUP_COLORS: Record<string, string> = {
  dmg: '#ff8ba3',
  heal: '#66efad',
  shield: '#95ddff',
  summon: '#d9b7ff',
  miss: '#b9c3e5',
};
export class VfxEngine {
  readonly particles = new ParticlePool();
  private events: AutoChessVfxEvent[] = [];
  private emitted = false;
  private lastTime = 0;
  trigger(events: AutoChessVfxEvent[] | undefined): void {
    this.events = events ?? [];
    this.emitted = false;
  }
  clear(): void {
    this.events = [];
    this.particles.clear();
    this.emitted = false;
    this.lastTime = 0;
  }
  render(
    ctx: VfxCanvasContext,
    cellCenter: (coord: string) => { x: number; y: number } | null,
    p: number,
    slotMs: number,
    quality: 'standard' | 'smooth' | 'minimal',
    now: number,
    information = true,
  ): void {
    this.particles.limit = quality === 'minimal' ? 0 : quality === 'smooth' ? 64 : 160;
    this.particles.update(this.lastTime ? Math.min(50, now - this.lastTime) : 0);
    this.lastTime = now;
    const firstImpact = p >= IMPACT && !this.emitted;
    for (const ev of this.events) {
      if (ev.type === 'move') continue;
      const kind = ev.vfx_kind ?? 'arcane',
        color = VFX_COLORS[kind] ?? VFX_COLORS.arcane;
      const source = ev.from_coord ? cellCenter(ev.from_coord) : null;
      const flight = clamp01((p - 0.32) / (IMPACT - 0.32));
      const tail = clamp01((p - IMPACT) / (1 - IMPACT));
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 2;
      if (quality !== 'minimal') {
        for (const coord of ev.to_coords ?? []) {
          const target = cellCenter(coord);
          if (!target) continue;
          if (p >= 0.32 && p < IMPACT && source) {
            const x = source.x + (target.x - source.x) * flight;
            const y =
              source.y +
              (target.y - source.y) * flight -
              (kind === 'star' ? Math.sin(flight * Math.PI) * 26 : 0);
            if (ev.delivery === 'melee') {
              ctx.beginPath();
              ctx.arc(target.x, target.y, 16, -1.8 + flight * 0.7, 0.8 + flight * 0.7);
              ctx.stroke();
            } else if (ev.delivery === 'projectile' || ['fire', 'frost', 'star'].includes(kind)) {
              ctx.globalAlpha = 0.35;
              ctx.beginPath();
              ctx.moveTo(source.x, source.y);
              ctx.lineTo(x, y);
              ctx.stroke();
              ctx.globalAlpha = 1;
              ctx.beginPath();
              if (kind === 'frost') {
                ctx.moveTo(x, y - 8);
                ctx.lineTo(x + 5, y);
                ctx.lineTo(x, y + 8);
                ctx.lineTo(x - 5, y);
                ctx.closePath();
              } else ctx.arc(x, y, 5, 0, Math.PI * 2);
              ctx.fill();
            } else if (kind === 'lightning') {
              ctx.beginPath();
              ctx.moveTo(source.x, source.y);
              for (let i = 1; i <= 6; i++) {
                const t = i / 6;
                ctx.lineTo(
                  source.x + (target.x - source.x) * t + (i % 2 ? 5 : -5),
                  source.y + (target.y - source.y) * t,
                );
              }
              ctx.stroke();
            } else {
              ctx.globalAlpha = flight;
              ctx.beginPath();
              ctx.moveTo(source.x, source.y);
              ctx.lineTo(target.x, target.y);
              ctx.stroke();
            }
          }
          if (p >= IMPACT && p < 1) {
            ctx.globalAlpha = (1 - tail) * 0.8;
            const radius = 9 + easeOut(tail) * 23;
            ctx.beginPath();
            if (kind === 'heal') {
              ctx.moveTo(target.x - 8, target.y - tail * 20);
              ctx.lineTo(target.x + 8, target.y - tail * 20);
              ctx.moveTo(target.x, target.y - 8 - tail * 20);
              ctx.lineTo(target.x, target.y + 8 - tail * 20);
            } else if (kind === 'slash' || kind === 'blood') {
              ctx.moveTo(target.x - radius, target.y + radius * 0.5);
              ctx.quadraticCurveTo(
                target.x,
                target.y - radius,
                target.x + radius,
                target.y - radius * 0.5,
              );
              if (kind === 'blood') {
                ctx.moveTo(target.x - radius, target.y - radius * 0.5);
                ctx.lineTo(target.x + radius, target.y + radius * 0.5);
              }
            } else if (
              kind === 'frost' ||
              kind === 'star' ||
              kind === 'summon' ||
              kind === 'arcane'
            ) {
              const n = kind === 'star' ? 8 : kind === 'summon' ? 3 : 6;
              for (let i = 0; i <= n * 2; i++) {
                const a = (i * Math.PI) / n + tail;
                const r = i % 2 ? radius * 0.45 : radius;
                const x = target.x + Math.cos(a) * r,
                  y = target.y + Math.sin(a) * r;
                if (!i) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.closePath();
            } else if (kind === 'shield') {
              ctx.moveTo(target.x, target.y - radius);
              ctx.lineTo(target.x + radius * 0.7, target.y - radius * 0.5);
              ctx.quadraticCurveTo(
                target.x + radius,
                target.y + radius * 0.5,
                target.x,
                target.y + radius,
              );
              ctx.quadraticCurveTo(
                target.x - radius,
                target.y + radius * 0.5,
                target.x - radius * 0.7,
                target.y - radius * 0.5,
              );
              ctx.closePath();
            } else {
              ctx.arc(target.x, target.y, radius, 0, Math.PI * 2);
              if (kind === 'fire') {
                ctx.moveTo(target.x - radius, target.y);
                ctx.lineTo(target.x, target.y - radius * 1.3);
                ctx.lineTo(target.x + radius, target.y);
              }
              if (kind === 'shadow') {
                ctx.moveTo(target.x + radius * 0.7, target.y);
                ctx.arc(target.x, target.y, radius * 0.7, 0, Math.PI * 1.5);
              }
            }
            ctx.stroke();
          }
          if (firstImpact)
            this.particles.burst(
              target.x,
              target.y,
              color,
              quality === 'smooth' ? 3 : 8,
              Math.max(50, slotMs * (1 - IMPACT)),
            );
        }
        if (
          source &&
          ev.skill_name &&
          !/^[.\s]|^summon_att$/.test(ev.skill_name) &&
          p > 0.18 &&
          p < 0.85
        ) {
          ctx.globalAlpha = Math.min(1, (p - 0.18) * 8, (0.85 - p) * 8);
          ctx.font = '600 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#0e1120';
          ctx.strokeText(ev.skill_name, source.x, source.y - 32);
          ctx.fillText(ev.skill_name, source.x, source.y - 32);
        }
      }

      ctx.restore();
    }
    if (p >= IMPACT) this.emitted = true;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const particle of this.particles.slots) {
      if (particle.life <= 0) continue;
      ctx.globalAlpha = 1 - particle.age / particle.life;
      ctx.fillStyle = particle.color;
      ctx.fillRect(
        particle.x - particle.size / 2,
        particle.y - particle.size / 2,
        particle.size,
        particle.size,
      );
    }
    ctx.restore();
    if (information) this.renderInformation(ctx, cellCenter, p);
  }
  renderInformation(
    ctx: VfxCanvasContext,
    cellCenter: (coord: string) => { x: number; y: number } | null,
    p: number,
  ): void {
    const lanes = new Map<string, number>();
    for (const ev of this.events) {
      ctx.save();
      if (p >= IMPACT)
        for (const popup of ev.popups ?? []) {
          const pt = cellCenter(popup.coord);
          if (!pt) continue;
          const lane = lanes.get(popup.uid) ?? 0;
          lanes.set(popup.uid, lane + 1);
          const t = clamp01((p - IMPACT) / (1 - IMPACT));
          const x = pt.x + ((lane % 3) - 1) * 17 + (popup.kind === 'miss' ? t * 12 : 0);
          const y = pt.y - 20 - Math.floor(lane / 3) * 17 - easeOut(t) * 22;
          ctx.globalAlpha = p >= 1 ? 0 : 1 - t * t;
          ctx.font = `700 ${popup.crit ? 20 : 15}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#0e1120';
          ctx.fillStyle = popup.crit ? '#ffe081' : (POPUP_COLORS[popup.kind] ?? '#fff');
          const text = `${popup.crit ? '✦' : ''}${popup.block ? '格挡 ' : ''}${popup.text}${popup.kill ? ' ✧' : ''}`;
          ctx.strokeText(text, x, y);
          ctx.fillText(text, x, y);
        }
      ctx.restore();
    }
  }
}
