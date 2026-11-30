import type { VfxCanvasContext } from './CanvasVfx';
import type { AutoChessUiEvent, AutoChessUiSource } from '../types';
import { clamp01, easeOut } from './CombatPlayback';
import type { Point } from './visuals';

interface Motion {
  start: number;
  duration: number;
  from: { point: Point; id: string }[];
  to: Point;
  ids: string[];
  star: number;
  serial: string;
  sounded: boolean;
}
export class UiMotion {
  private motions: Motion[] = [];
  clear(): void {
    this.motions.length = 0;
  }
  start(
    events: AutoChessUiEvent[],
    locate: (source: AutoChessUiSource) => Point | null,
    shop: (index: number) => Point | null,
    now: number,
  ): void {
    this.clear();
    const origins = new Map<string, Point>();
    const relocating = new Set<string>();
    for (const ev of events) {
      if (ev.type !== 'relocate') continue;
      const from = locate(ev.from),
        to = locate(ev.target);
      if (!from || !to) continue;
      relocating.add(ev.target.id);
      this.motions.push({
        start: now,
        duration: 180,
        from: [{ point: from, id: ev.target.id }],
        to,
        ids: [ev.target.id],
        star: 0,
        serial: ev.serial,
        sounded: true,
      });
    }
    let offset = relocating.size ? 180 : 0;
    for (const ev of events) {
      if (ev.type === 'relocate') continue;
      const target = locate(ev.target);
      if (!target) continue;
      if (ev.type === 'purchase') {
        const source = shop(ev.shop_index);
        if (!source) continue;
        origins.set(ev.target.id, source);
        if (events.some((e) => e.type === 'merge' && e.sources.some((s) => s.id === ev.target.id)))
          continue;
        this.motions.push({
          start: now,
          duration: 220,
          from: [{ point: source, id: ev.target.id }],
          to: target,
          ids: [ev.target.id],
          star: 0,
          serial: ev.serial,
          sounded: true,
        });
      } else {
        const from = ev.sources
          .map((s) => ({ point: origins.get(s.id) ?? locate(s), id: s.id }))
          .filter((v): v is { point: Point; id: string } => !!v.point);
        this.motions.push({
          start: now + offset,
          duration: 480,
          from,
          to: target,
          ids: ev.sources.map((s) => s.id).concat(ev.target.id),
          star: ev.to_star,
          serial: ev.serial,
          sounded: false,
        });
        for (const s of ev.sources) origins.delete(s.id);
        origins.set(ev.target.id, target);
        offset += 480;
      }
    }
  }
  hidden(id: string, now: number): boolean {
    return this.motions.some((m) => m.ids.includes(id) && now < m.start + m.duration);
  }
  render(
    ctx: VfxCanvasContext,
    now: number,
    badge: (serial: string, x: number, y: number, scale: number) => void,
    merge: () => void,
  ): void {
    this.motions = this.motions.filter((m) => now < m.start + m.duration);
    for (const m of this.motions) {
      if (now < m.start) {
        // Consumed sources are absent from the final snapshot. Keep waiting stages visible.
        for (const source of m.from) {
          if (
            !this.motions.some(
              (earlier) =>
                earlier.start < m.start &&
                now < earlier.start + earlier.duration &&
                earlier.ids.includes(source.id),
            )
          )
            badge(m.serial, source.point.x, source.point.y, 1);
        }
        continue;
      }
      const p = clamp01((now - m.start) / m.duration),
        flight = easeOut(m.star ? p / 0.55 : p);
      ctx.save();
      if (!m.star || p < 0.55) {
        for (const source of m.from) {
          const x = source.point.x + (m.to.x - source.point.x) * flight;
          const y =
            source.point.y + (m.to.y - source.point.y) * flight - Math.sin(flight * Math.PI) * 35;
          badge(m.serial, x, y, m.star ? 0.8 : 1);
        }
      } else {
        if (!m.sounded) {
          m.sounded = true;
          merge();
        }
        const t = (p - 0.55) / 0.45;
        badge(m.serial, m.to.x, m.to.y, 1 + Math.sin(t * Math.PI) * 0.35);
        ctx.strokeStyle = '#f4c86a';
        ctx.fillStyle = '#ffe6a0';
        ctx.lineWidth = 2;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(m.to.x, m.to.y, 16 + t * 48, 0, Math.PI * 2);
        ctx.stroke();
        for (let i = 0; i < (m.star === 3 ? 16 : 8); i++) {
          const a = (i * Math.PI) / (m.star === 3 ? 8 : 4) + t;
          ctx.fillRect(
            m.to.x + Math.cos(a) * (20 + t * 40),
            m.to.y + Math.sin(a) * (20 + t * 40),
            3,
            3,
          );
        }
        ctx.globalAlpha = 1;
        ctx.font = '700 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('★'.repeat(m.star), m.to.x, m.to.y - 28);
      }
      ctx.restore();
    }
  }
}
