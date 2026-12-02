import type { AutoChessMatchState, AutoChessUiEvent, AutoChessUiSource } from '@shared/autochess/types';
import type { Point } from '@shared/autochess/playback/visuals';
import type { Quality } from './combatMotion';
import {
  BeamPool,
  RingPool,
  SparkPool,
  SYNERGY_THEMES,
  clamp01,
  drawDualGlow,
  drawStarburst,
  easeOutBack,
  easeOutCubic,
  hexToRgba,
  lerp,
  liftHex,
} from './motionPrimitives';
import { PALETTE, drawClippedText, fillRoundRect, resolveFontSize, strokeRoundRect } from './ui';

interface PrepTrack {
  start: number;
  duration: number;
  from: { point: Point; id: string }[];
  to: Point;
  ids: string[];
  targetId: string;
  star: number;
  serial: string;
  sounded: boolean;
  landed: boolean;
  kind: 'purchase' | 'relocate' | 'merge';
}

interface LandingBounce {
  id: string;
  start: number;
  duration: number;
  strength: number;
}

interface BoardSweep {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  start: number;
  duration: number;
}

export interface PrepRenderCallbacks {
  badge: (serial: string, x: number, y: number, scale: number, star?: number) => void;
  onMerge: (star: number) => void;
  flashEnabled: boolean;
  shakeEnabled: boolean;
}

/**
 * Concurrent preparation-phase motion controller for WeChat Mini Game Auto-Chess.
 * Preserves full UiMotion test compatibility (.start / .hidden / .clear) while supporting
 * concurrent purchases, 2-star / 3-star staged ceremonies, snapshot-diff relocations,
 * landing squash-and-stretch, sell coins, synergy links, and board sweeps.
 */
export class PrepMotionController {
  private tracks: PrepTrack[] = [];
  private bounces = new Map<string, LandingBounce>();
  private sweeps: BoardSweep[] = [];
  readonly sparks = new SparkPool();
  readonly rings = new RingPool();
  readonly beams = new BeamPool();
  private lastTick = 0;
  private shakeUntil = 0;
  private shakeStrength = 0;

  clear(): void {
    this.tracks.length = 0;
    this.bounces.clear();
    this.sweeps.length = 0;
    this.sparks.clear();
    this.rings.clear();
    this.beams.clear();
    this.lastTick = 0;
    this.shakeUntil = 0;
    this.shakeStrength = 0;
  }

  get hasActive(): boolean {
    return (
      this.tracks.length > 0 ||
      this.bounces.size > 0 ||
      this.sweeps.length > 0 ||
      this.sparks.active > 0 ||
      this.rings.active > 0 ||
      this.beams.active > 0
    );
  }

  shakeOffset(now: number, enabled: boolean, quality: Quality): number {
    if (!enabled || quality === 'minimal' || now >= this.shakeUntil) return 0;
    const rem = clamp01((this.shakeUntil - now) / 220);
    return Math.sin(now * 0.09) * rem * this.shakeStrength;
  }

  /**
   * Concurrent start: keeps unrelated in-flight tracks alive while superseding tracks
   * referencing any of the same unit IDs.
   */
  start(
    events: AutoChessUiEvent[],
    locate: (source: AutoChessUiSource) => Point | null,
    shop: (index: number) => Point | null,
    now: number,
  ): void {
    if (!events.length) return;
    this.prune(now);

    const touchedIds = new Set<string>();
    for (const ev of events) {
      touchedIds.add(ev.target.id);
      if (ev.type === 'relocate') touchedIds.add(ev.from.id);
      if (ev.type === 'merge') {
        for (const s of ev.sources) touchedIds.add(s.id);
      }
    }
    // Only remove tracks touching the same unit IDs so rapid sequential buys stay silky smooth.
    this.tracks = this.tracks.filter(track => !track.ids.some(id => touchedIds.has(id)));

    const origins = new Map<string, Point>();
    const relocating = new Set<string>();

    for (const ev of events) {
      if (ev.type !== 'relocate') continue;
      const from = locate(ev.from);
      const to = locate(ev.target);
      if (!from || !to) continue;
      relocating.add(ev.target.id);
      this.tracks.push({
        start: now,
        duration: 190,
        from: [{ point: from, id: ev.target.id }],
        to,
        ids: [ev.target.id],
        targetId: ev.target.id,
        star: 0,
        serial: ev.serial,
        sounded: true,
        landed: false,
        kind: 'relocate',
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
        // Collapse ring at shop slot
        this.rings.spawn(source.x, source.y, 10, 42, PALETTE.gold, 240, 1.8, false);
        if (events.some(e => e.type === 'merge' && e.sources.some(s => s.id === ev.target.id))) {
          continue;
        }
        this.tracks.push({
          start: now,
          duration: 240,
          from: [{ point: source, id: ev.target.id }],
          to: target,
          ids: [ev.target.id],
          targetId: ev.target.id,
          star: 0,
          serial: ev.serial,
          sounded: true,
          landed: false,
          kind: 'purchase',
        });
      } else {
        const from = ev.sources
          .map(s => ({ point: origins.get(s.id) ?? locate(s), id: s.id }))
          .filter((v): v is { point: Point; id: string } => !!v.point);
        const duration = ev.to_star >= 3 ? 820 : 520;
        this.tracks.push({
          start: now + offset,
          duration,
          from,
          to: target,
          ids: ev.sources.map(s => s.id).concat(ev.target.id),
          targetId: ev.target.id,
          star: ev.to_star,
          serial: ev.serial,
          sounded: false,
          landed: false,
          kind: 'merge',
        });
        for (const s of ev.sources) origins.delete(s.id);
        origins.set(ev.target.id, target);
        offset += ev.to_star >= 3 ? 760 : 480;
      }
    }
  }

  /**
   * Synthesizes smooth relocation tracks for actions where the backend does not emit
   * explicit relocate ui_events (deploy, recall, move_bench, auto_arrange).
   */
  diffRelocations(
    before: AutoChessMatchState,
    after: AutoChessMatchState,
    existingEvents: AutoChessUiEvent[],
    locate: (source: AutoChessUiSource) => Point | null,
    now: number,
    staggerMs = 0,
  ): number {
    if (
      before.id !== after.id ||
      before.round_num !== after.round_num ||
      before.phase !== 'prep' ||
      after.phase !== 'prep'
    ) {
      return 0;
    }
    const alreadyAnimated = new Set<string>();
    for (const ev of existingEvents) {
      alreadyAnimated.add(ev.target.id);
      if (ev.type === 'merge') ev.sources.forEach(s => alreadyAnimated.add(s.id));
    }
    const prevUnits = new Map(
      [...before.player.board, ...before.player.bench].map(u => [u.id, u]),
    );
    let moved = 0;
    for (const unit of [...after.player.board, ...after.player.bench]) {
      if (alreadyAnimated.has(unit.id)) continue;
      const prev = prevUnits.get(unit.id);
      if (!prev) continue;
      if (
        prev.location === unit.location &&
        prev.coord === unit.coord &&
        prev.bench_idx === unit.bench_idx
      ) {
        continue;
      }
      const fromPt = locate(prev);
      const toPt = locate(unit);
      if (!fromPt || !toPt) continue;
      this.tracks = this.tracks.filter(t => !t.ids.includes(unit.id));
      this.tracks.push({
        start: now + moved * staggerMs,
        duration: staggerMs > 0 ? 230 : 195,
        from: [{ point: fromPt, id: unit.id }],
        to: toPt,
        ids: [unit.id],
        targetId: unit.id,
        star: 0,
        serial: unit.serial,
        sounded: true,
        landed: false,
        kind: 'relocate',
      });
      moved += 1;
    }
    return moved;
  }

  triggerSellCoins(
    from: Point,
    goldTarget: Point,
    refund: number,
    quality: Quality,
    onArrive?: () => void,
  ): void {
    if (quality === 'minimal') {
      onArrive?.();
      return;
    }
    const count = Math.max(2, Math.min(quality === 'standard' ? 4 : 2, Math.ceil(refund / 2)));
    this.rings.spawn(from.x, from.y, 12, 42, '#f6c85f', 240, 1.8, false);
    this.sparks.burst(from.x, from.y, '#ffe081', quality === 'standard' ? 6 : 3, {
      speedMin: 0.05,
      speedMax: 0.14,
      sizeMin: 1.8,
      sizeMax: 3.4,
      lifeMin: 180,
      lifeMax: 320,
      shape: 'diamond',
    });
    for (let i = 0; i < count; i += 1) {
      const jitterX = (i - (count - 1) / 2) * 14;
      this.beams.spawnArc(from.x + jitterX, from.y, goldTarget.x, goldTarget.y, '#f6c85f', {
        life: 360 + i * 28,
        delay: i * 32,
        lift: 55 + (i % 3) * 20,
        curveOffset: (i % 2 ? 1 : -1) * (20 + i * 6),
        size: 5,
        style: 'coin',
        onArrive: i === count - 1 ? onArrive : undefined,
      });
    }
  }

  triggerSynergyResonance(synergyId: string, unitPoints: Point[], quality: Quality): void {
    if (quality === 'minimal' || !unitPoints.length) return;
    const theme = SYNERGY_THEMES[synergyId] ?? { color: PALETTE.gold, motif: 'star' as const };
    for (const pt of unitPoints) {
      this.rings.spawn(pt.x, pt.y, 10, 38, theme.color, 460, 2.2, true);
      this.sparks.burst(pt.x, pt.y, liftHex(theme.color, 0.25), quality === 'standard' ? 6 : 3, {
        speedMin: 0.03,
        speedMax: 0.1,
        sizeMin: 1.8,
        sizeMax: 3.4,
        lifeMin: 260,
        lifeMax: 460,
        shape: 'star',
        gravity: -0.00004,
      });
    }
    for (let i = 0; i < unitPoints.length - 1; i += 1) {
      const a = unitPoints[i];
      const b = unitPoints[i + 1];
      this.beams.spawnArc(a.x, a.y, b.x, b.y, theme.color, {
        life: 620,
        delay: i * 45,
        lift: 14,
        size: 2.6,
        style: 'beam',
      });
    }
  }

  triggerBoardSweep(rect: { x: number; y: number; w: number; h: number }, color: string, now: number): void {
    this.sweeps.push({ ...rect, color, start: now, duration: 540 });
    if (this.sweeps.length > 4) this.sweeps.shift();
  }

  triggerStancePulse(pt: Point, stance: string, quality: Quality): void {
    if (quality === 'minimal') return;
    const color =
      stance === 'aggressive' ? PALETTE.rose : stance === 'defensive' ? PALETTE.amber : PALETTE.cyan;
    this.rings.spawn(pt.x, pt.y, 10, 34, color, 300, 2.2, false);
    this.sparks.burst(pt.x, pt.y, color, quality === 'standard' ? 7 : 3, {
      speedMin: 0.04,
      speedMax: 0.12,
      sizeMin: 2,
      sizeMax: 3.5,
      lifeMin: 180,
      lifeMax: 320,
      shape: 'diamond',
    });
  }

  triggerAugmentChosen(from: Point, to: Point, color: string, quality: Quality): void {
    if (quality === 'minimal') return;
    this.rings.spawn(from.x, from.y, 20, 96, color, 360, 2.4, false);
    this.sparks.burst(from.x, from.y, liftHex(color, 0.25), quality === 'standard' ? 10 : 4, {
      speedMin: 0.05,
      speedMax: 0.19,
      sizeMin: 2,
      sizeMax: 4,
      lifeMin: 240,
      lifeMax: 440,
      shape: 'diamond',
      gravity: 0.00002,
    });
    for (let i = 0; i < (quality === 'standard' ? 3 : 2); i += 1) {
      this.beams.spawnArc(from.x, from.y, to.x, to.y, color, {
        life: 320 + i * 30,
        delay: i * 28,
        lift: 36,
        curveOffset: (i - 1) * 32,
        size: 4.5,
        style: 'orb',
      });
    }
  }

  hidden(id: string, now: number): boolean {
    return this.tracks.some(m => m.ids.includes(id) && now < m.start + m.duration);
  }

  landingScale(id: string, now: number, quality: Quality): { sx: number; sy: number } {
    if (quality === 'minimal') return { sx: 1, sy: 1 };
    const b = this.bounces.get(id);
    if (!b) return { sx: 1, sy: 1 };
    const t = clamp01((now - b.start) / b.duration);
    if (t >= 1) {
      this.bounces.delete(id);
      return { sx: 1, sy: 1 };
    }
    const wave = Math.sin(t * Math.PI * 2) * (1 - t) * b.strength;
    return { sx: 1 + wave, sy: 1 - wave * 0.78 };
  }

  private prune(now: number): void {
    this.tracks = this.tracks.filter(m => now < m.start + m.duration);
    this.sweeps = this.sweeps.filter(s => now < s.start + s.duration);
    for (const [id, b] of this.bounces) {
      if (now >= b.start + b.duration) this.bounces.delete(id);
    }
  }

  update(now: number, quality: Quality): void {
    const dt = this.lastTick ? Math.min(50, Math.max(0, now - this.lastTick)) : 16;
    this.lastTick = now;
    this.sparks.setQuality(quality);
    if (quality === 'minimal') {
      this.clear();
      return;
    }
    this.sparks.update(dt);
    this.rings.update(dt);
    this.beams.update(dt);
    for (const m of this.tracks) {
      if (!m.landed && now >= m.start + m.duration) {
        m.landed = true;
        this.bounces.set(m.targetId, {
          id: m.targetId,
          start: now,
          duration: m.kind === 'merge' ? 240 : 170,
          strength: m.kind === 'merge' ? 0.2 : 0.14,
        });
        if (m.kind !== 'merge') {
          this.rings.spawn(m.to.x, m.to.y, 8, 30, PALETTE.cyan, 240, 1.8, false);
        }
      }
    }
    this.prune(now);
  }

  renderSweeps(ctx: WxCanvasRenderingContext2D, quality: Quality, now: number): void {
    if (quality === 'minimal' || !this.sweeps.length) return;
    for (const sw of this.sweeps) {
      const t = clamp01((now - sw.start) / sw.duration);
      if (t >= 1) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(sw.x, sw.y, sw.w, sw.h);
      ctx.clip();
      const bandW = Math.max(40, sw.w * 0.24);
      const sx = sw.x - bandW + easeOutCubic(t) * (sw.w + bandW * 2);
      const alpha = Math.sin(t * Math.PI) * 0.26;
      const grad = ctx.createLinearGradient(sx, sw.y, sx + bandW, sw.y);
      grad.addColorStop(0, hexToRgba(sw.color, 0));
      grad.addColorStop(0.5, hexToRgba(sw.color, alpha));
      grad.addColorStop(1, hexToRgba(sw.color, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(sx, sw.y, bandW, sw.h);
      ctx.restore();
    }
  }

  render(ctx: WxCanvasRenderingContext2D, now: number, quality: Quality, cb: PrepRenderCallbacks): void {
    if (quality === 'minimal') return;

    // Render rings, beams, and sparks behind / alongside moving badges
    this.rings.render(ctx, quality);
    this.beams.render(ctx, quality);

    for (const m of this.tracks) {
      if (now < m.start) {
        // Keep waiting sources visible before chained merges start
        for (const source of m.from) {
          const busyEarlier = this.tracks.some(
            earlier =>
              earlier.start < m.start &&
              now < earlier.start + earlier.duration &&
              earlier.ids.includes(source.id),
          );
          if (!busyEarlier) cb.badge(m.serial, source.point.x, source.point.y, 1);
        }
        continue;
      }

      const p = clamp01((now - m.start) / m.duration);
      const isThreeStar = m.star >= 3;
      const mergeImpactAt = isThreeStar ? 0.42 : 0.48;

      ctx.save();
      if (!m.star) {
        // Purchase or relocation flight with glowing trail dots
        const f = easeOutCubic(p);
        const arcHeight = m.kind === 'purchase' ? 46 : 30;
        for (const source of m.from) {
          const posAt = (u: number) => ({
            x: lerp(source.point.x, m.to.x, u),
            y: lerp(source.point.y, m.to.y, u) - Math.sin(u * Math.PI) * arcHeight,
          });
          const head = posAt(f);
          const trailN = quality === 'standard' ? 3 : 1;
          ctx.save();
          for (let i = trailN; i >= 1; i -= 1) {
            const u = Math.max(0, f - i * 0.06);
            const tp = posAt(u);
            ctx.globalAlpha = (1 - i / (trailN + 1)) * 0.28;
            ctx.fillStyle = m.kind === 'purchase' ? PALETTE.gold : PALETTE.cyan;
            ctx.beginPath();
            ctx.arc(tp.x, tp.y, 5 - i * 0.9, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
          const scale = 1 + Math.sin(f * Math.PI) * 0.14;
          cb.badge(m.serial, head.x, head.y, scale);
        }
      } else if (p < mergeImpactAt) {
        // Phase 1 of Merge: Clean orbital convergence into target cell (zero radial gradient glare)
        const f = easeOutCubic(p / mergeImpactAt);

        // Converging target magic circle
        drawDualGlow(ctx, quality, isThreeStar ? '#ffe081' : '#f4c86a', isThreeStar ? 2.2 : 1.7, 0.38 + f * 0.45, () => {
          ctx.beginPath();
          ctx.arc(m.to.x, m.to.y, lerp(34, 12, f), f * 5, f * 5 + Math.PI * 1.4);
        });

        for (let idx = 0; idx < m.from.length; idx += 1) {
          const source = m.from[idx];
          const swirl = Math.sin(f * Math.PI) * (isThreeStar ? 34 : 20);
          const ang = idx * ((Math.PI * 2) / Math.max(1, m.from.length)) + f * (isThreeStar ? 3.4 : 2.1);
          const x = lerp(source.point.x, m.to.x, f) + Math.cos(ang) * swirl * (1 - f * 0.65);
          const y = lerp(source.point.y, m.to.y, f) - Math.sin(f * Math.PI) * 28 + Math.sin(ang) * swirl * 0.5;

          if (quality === 'standard') {
            drawDualGlow(ctx, quality, isThreeStar ? '#d6a4ff' : '#ffe081', isThreeStar ? 1.8 : 1.4, (1 - f * 0.35) * 0.5, () => {
              ctx.beginPath();
              ctx.moveTo(source.point.x, source.point.y);
              ctx.quadraticCurveTo((source.point.x + m.to.x) * 0.5, (source.point.y + m.to.y) * 0.5 - 32, x, y);
            });
          }
          cb.badge(m.serial, x, y, lerp(0.92, 0.64, f), m.star - 1);
        }
      } else {
        // Phase 2 of Merge: Crisp star-up burst without blinding full-screen glare
        if (!m.sounded) {
          m.sounded = true;
          cb.onMerge(m.star);
          this.rings.spawn(m.to.x, m.to.y, 14, isThreeStar ? 84 : 56, isThreeStar ? '#ffe48c' : '#f4c86a', isThreeStar ? 420 : 280, isThreeStar ? 2.6 : 2, true);
          if (isThreeStar) {
            this.rings.spawn(m.to.x, m.to.y, 10, 108, '#c89bff', 480, 1.8, false);
            this.sparks.burst(m.to.x, m.to.y, '#ffe699', quality === 'standard' ? 10 : 4, {
              speedMin: 0.07, speedMax: 0.22, sizeMin: 2.2, sizeMax: 4.5, lifeMin: 280, lifeMax: 540, shape: 'diamond', gravity: 0.00004,
            });
            this.sparks.burst(m.to.x, m.to.y, '#c799ff', quality === 'standard' ? 4 : 2, {
              speedMin: 0.05, speedMax: 0.18, sizeMin: 1.8, sizeMax: 3.6, lifeMin: 240, lifeMax: 460, shape: 'diamond', gravity: 0.00005,
            });
            if (cb.shakeEnabled) {
              this.shakeUntil = now + 180;
              this.shakeStrength = 3.2;
            }
          } else {
            this.sparks.burst(m.to.x, m.to.y, '#ffe699', quality === 'standard' ? 6 : 3, {
              speedMin: 0.05, speedMax: 0.16, sizeMin: 1.8, sizeMax: 3.4, lifeMin: 200, lifeMax: 360, shape: 'diamond',
            });
          }
          if (cb.flashEnabled) {
            this.rings.spawn(m.to.x, m.to.y, 24, isThreeStar ? 130 : 80, '#fff2c4', 220, 3, false);
          }
        }

        const t = clamp01((p - mergeImpactAt) / (1 - mergeImpactAt));
        const popScale = t < 0.35
          ? lerp(0.78, isThreeStar ? 1.42 : 1.28, easeOutBack(t / 0.35))
          : lerp(isThreeStar ? 1.42 : 1.28, 1.0, easeOutCubic((t - 0.35) / 0.65));

        if (isThreeStar && quality === 'standard') {
          drawStarburst(ctx, m.to.x, m.to.y, 30 + (1 - t) * 20, 6, '#ffe699', (1 - t) * 0.26, t * 1.8);
        }

        cb.badge(m.serial, m.to.x, m.to.y, popScale, m.star);

        // Star stamp / banner above unit
        const bannerLift = easeOutCubic(t) * (isThreeStar ? 22 : 12);
        const bannerAlpha = t < 0.72 ? 1 : 1 - (t - 0.72) / 0.28;
        ctx.save();
        ctx.globalAlpha = bannerAlpha;
        if (isThreeStar) {
          const bw = 172;
          const bh = 32;
          const bx = m.to.x - bw / 2;
          const by = m.to.y - 48 - bannerLift - bh / 2;
          fillRoundRect(ctx, bx, by, bw, bh, 16, 'rgba(38, 26, 66, 0.94)');
          strokeRoundRect(ctx, bx, by, bw, bh, 16, '#ffe081', 1.8);
          drawClippedText(ctx, '★★★ 星序觉醒!', m.to.x, by + bh / 2 + 0.5, bw - 12, '#ffe699', '700 17px "PingFang SC", sans-serif', 'center', 'middle');
        } else {
          const starScale = easeOutBack(clamp01(t * 2.8));
          ctx.translate(m.to.x, m.to.y - 34 - bannerLift);
          ctx.scale(starScale, starScale);
          ctx.font = `700 ${resolveFontSize(20)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 3.8;
          ctx.strokeStyle = 'rgba(12, 14, 28, 0.92)';
          ctx.strokeText('★★', 0, 0);
          ctx.fillStyle = '#ffe081';
          ctx.fillText('★★', 0, 0);
        }
        ctx.restore();
      }
      ctx.restore();
    }

    this.sparks.render(ctx, quality);
  }
}
