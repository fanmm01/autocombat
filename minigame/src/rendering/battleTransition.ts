import { drawEmblemIcon } from './emblems';
import { clamp01, easeOutCubic } from './motionPrimitives';
import { drawRankCrest } from './rankCrest';
import { PALETTE, THEME, themeAccent } from './theme';

export type BattleTransitionKind = 'enter_match' | 'round_combat' | 'roster_entry';

export interface BattleTransitionSpec {
  kind: BattleTransitionKind;
  title: string;
  subtitle?: string;
  accent?: string;
  emblem?: string;
  tierId?: string;
  divisionLabel?: string;
  kingLevel?: number | null;
  durationMs?: number;
}

interface ActiveTransition extends BattleTransitionSpec {
  startAt: number;
  durationMs: number;
  accent: string;
}

const VIRTUAL_W = 1280;
const VIRTUAL_H = 720;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(244, 200, 106, ${Math.max(0, Math.min(1, alpha))})`;
  }
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export class BattleTransitionController {
  private current: ActiveTransition | null = null;

  get active(): boolean {
    if (!this.current) return false;
    const elapsed = Date.now() - this.current.startAt;
    if (elapsed >= this.current.durationMs) {
      this.current = null;
      return false;
    }
    return true;
  }

  get currentSpec(): BattleTransitionSpec | null {
    return this.active ? this.current : null;
  }

  clear(): void {
    this.current = null;
  }

  trigger(spec: BattleTransitionSpec, minimal = false, now = Date.now()): boolean {
    if (minimal) {
      this.current = null;
      return false;
    }
    const defaultDuration =
      spec.kind === 'round_combat' ? 540 : spec.kind === 'roster_entry' ? 760 : 700;
    const durationMs = Math.max(240, spec.durationMs ?? defaultDuration);
    this.current = {
      ...spec,
      accent: spec.accent || '#f4c86a',
      startAt: now,
      durationMs,
    };
    return true;
  }

  render(ctx: WxCanvasRenderingContext2D, now = Date.now(), minimal = false): void {
    const tr = this.current;
    if (!tr || minimal) {
      if (minimal) this.current = null;
      return;
    }
    const elapsed = now - tr.startAt;
    if (elapsed < 0 || elapsed >= tr.durationMs) {
      if (elapsed >= tr.durationMs) this.current = null;
      return;
    }
    const p = clamp01(elapsed / tr.durationMs);
    if (tr.kind === 'round_combat') {
      this.renderRoundCombat(ctx, tr, p, now);
    } else if (tr.kind === 'roster_entry') {
      this.renderRosterEntry(ctx, tr, p, now);
    } else {
      this.renderEnterMatch(ctx, tr, p, now);
    }
  }

  private renderEnterMatch(
    ctx: WxCanvasRenderingContext2D,
    tr: ActiveTransition,
    p: number,
    now: number,
  ): void {
    ctx.save();
    try {
      // Curtain envelope: close quickly (0..0.24), hold (0.24..0.60), open smoothly (0.60..1.0)
      let cover = 1;
      if (p < 0.24) {
        cover = easeOutCubic(p / 0.24);
      } else if (p > 0.6) {
        cover = 1 - easeOutCubic((p - 0.6) / 0.4);
      }

      // Upper & lower split celestial curtains
      const accent = themeAccent(tr.accent);
      const halfH = VIRTUAL_H / 2;
      const panelH = Math.round(halfH * (0.25 + 0.75 * cover));
      ctx.save();
      ctx.globalAlpha = cover * 0.9;
      ctx.fillStyle = THEME.surfaces.backdropBottom;
      ctx.fillRect(0, 0, VIRTUAL_W, panelH);
      ctx.fillRect(0, VIRTUAL_H - panelH, VIRTUAL_W, panelH);

      // Luminous accent border edges along parting seam
      ctx.fillStyle = hexToRgba(accent, 0.72);
      ctx.fillRect(0, Math.max(0, panelH - 2), VIRTUAL_W, 2);
      ctx.fillRect(0, Math.min(VIRTUAL_H - 2, VIRTUAL_H - panelH), VIRTUAL_W, 2);
      ctx.restore();

      // Radial center starburst glow
      const bannerAlpha = p < 0.16
        ? easeOutCubic(p / 0.16)
        : p > 0.66
          ? 1 - easeOutCubic((p - 0.66) / 0.34)
          : 1;

      ctx.save();
      ctx.globalAlpha = bannerAlpha;

      const glow = ctx.createRadialGradient(640, 340, 18, 640, 340, 340);
      glow.addColorStop(0, hexToRgba(accent, 0.24));
      glow.addColorStop(1, `rgba(${THEME.surfaces.edgeFadeRgb}, 0)`);
      ctx.fillStyle = glow;
      ctx.fillRect(280, 120, 720, 440);

      // Center horizontal astral ribbon
      const ribbonY = 304;
      const ribbonH = tr.subtitle ? 128 : 96;
      const ribbonGrad = ctx.createLinearGradient(120, ribbonY, 1160, ribbonY);
      ribbonGrad.addColorStop(0, THEME.surfaces.ribbonEdge);
      ribbonGrad.addColorStop(0.18, THEME.surfaces.ribbonMid);
      ribbonGrad.addColorStop(0.82, THEME.surfaces.ribbonMid);
      ribbonGrad.addColorStop(1, THEME.surfaces.ribbonEdge);
      ctx.fillStyle = ribbonGrad;
      ctx.fillRect(120, ribbonY, 1040, ribbonH);

      const lineW = 780 * (0.5 + 0.5 * bannerAlpha);
      const lineX = (VIRTUAL_W - lineW) / 2;
      ctx.fillStyle = hexToRgba(accent, 0.85);
      ctx.fillRect(lineX, ribbonY, lineW, 2);
      ctx.fillRect(lineX, ribbonY + ribbonH - 2, lineW, 2);

      // Center crest or emblem above ribbon
      const badgeScale = p < 0.22 ? 0.72 + 0.28 * easeOutCubic(p / 0.22) : 1;
      ctx.save();
      ctx.translate(640, 250);
      ctx.scale(badgeScale, badgeScale);
      if (tr.tierId) {
        drawRankCrest(ctx, 0, 0, 42, tr.tierId, {
          divisionLabel: tr.divisionLabel,
          kingLevel: tr.kingLevel,
          minimal: false,
          now,
        });
      } else {
        ctx.fillStyle = THEME.surfaces.badgeBg;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(0, 0, 38, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        drawEmblemIcon(ctx, tr.emblem || 'star', 0, 0, 44, THEME.isLight ? accent : '#fff4cf', 2.2);
      }
      ctx.restore();

      // Title & subtitle
      const slideX = p < 0.22 ? (1 - easeOutCubic(p / 0.22)) * 22 : 0;
      ctx.fillStyle = PALETTE.textMain;
      ctx.font = '700 32px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tr.title, 640 + slideX, ribbonY + (tr.subtitle ? 46 : 48), 860);

      if (tr.subtitle) {
        ctx.fillStyle = accent;
        ctx.font = '600 18px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(tr.subtitle, 640 - slideX * 0.6, ribbonY + 90, 820);
      }

      // Sweeping diagonal light beam across viewport
      if (p >= 0.08 && p <= 0.78) {
        const sp = (p - 0.08) / 0.7;
        const beamX = -180 + sp * (VIRTUAL_W + 360);
        const beam = ctx.createLinearGradient(beamX - 120, 0, beamX + 120, 0);
        beam.addColorStop(0, hexToRgba(tr.accent, 0));
        beam.addColorStop(0.5, hexToRgba('#ffffff', 0.18));
        beam.addColorStop(1, hexToRgba(tr.accent, 0));
        ctx.fillStyle = beam;
        ctx.fillRect(Math.max(0, beamX - 120), 0, 240, VIRTUAL_H);
      }

      ctx.restore();
    } finally {
      ctx.restore();
    }
  }

  private renderRoundCombat(
    ctx: WxCanvasRenderingContext2D,
    tr: ActiveTransition,
    p: number,
    _now: number,
  ): void {
    ctx.save();
    try {
      const alpha = p < 0.2
        ? easeOutCubic(p / 0.2)
        : p > 0.65
          ? 1 - easeOutCubic((p - 0.65) / 0.35)
          : 1;
      ctx.globalAlpha = alpha;

      const accent = themeAccent(tr.accent);
      const bandY = 262;
      const bandH = tr.subtitle ? 92 : 72;
      const bandGrad = ctx.createLinearGradient(180, bandY, 1100, bandY);
      bandGrad.addColorStop(0, THEME.surfaces.ribbonEdge);
      bandGrad.addColorStop(0.2, THEME.surfaces.ribbonMid);
      bandGrad.addColorStop(0.8, THEME.surfaces.ribbonMid);
      bandGrad.addColorStop(1, THEME.surfaces.ribbonEdge);
      ctx.fillStyle = bandGrad;
      ctx.fillRect(180, bandY, 920, bandH);

      // Converging left & right energy slashes
      const converge = easeOutCubic(clamp01(p / 0.32));
      const slashW = 300 * converge;
      ctx.fillStyle = hexToRgba(accent, 0.85);
      ctx.fillRect(640 - slashW, bandY, slashW * 2, 2);
      ctx.fillRect(640 - slashW, bandY + bandH - 2, slashW * 2, 2);

      // Center diamond spark flash at clash peak
      if (p < 0.55) {
        const sparkP = clamp01(p / 0.55);
        const sr = 10 + sparkP * 38;
        ctx.save();
        ctx.globalAlpha *= (1 - sparkP) * 0.7;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(640, bandY + bandH / 2 - sr * 0.55);
        ctx.lineTo(640 + sr * 1.4, bandY + bandH / 2);
        ctx.lineTo(640, bandY + bandH / 2 + sr * 0.55);
        ctx.lineTo(640 - sr * 1.4, bandY + bandH / 2);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }

      const scale = p < 0.22 ? 1.12 - 0.12 * easeOutCubic(p / 0.22) : 1;
      ctx.save();
      ctx.translate(640, bandY + bandH / 2);
      ctx.scale(scale, scale);
      ctx.fillStyle = accent;
      ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tr.title, 0, tr.subtitle ? -13 : 0, 680);
      if (tr.subtitle) {
        ctx.fillStyle = PALETTE.textMain;
        ctx.font = '600 16px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(tr.subtitle, 0, 20, 680);
      }
      ctx.restore();
    } finally {
      ctx.restore();
    }
  }

  private renderRosterEntry(
    ctx: WxCanvasRenderingContext2D,
    tr: ActiveTransition,
    p: number,
    now: number,
  ): void {
    const traceCard = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    };

    ctx.save();
    try {
      // Smooth twilight veil envelope: quick gather (0..0.18), crisp hold (0.18..0.64), part/dissolve (0.64..1.0)
      const enter = p < 0.18 ? easeOutCubic(p / 0.18) : 1;
      const exit = p > 0.64 ? easeOutCubic((p - 0.64) / 0.36) : 0;
      const alpha = enter * (1 - exit);

      // Soft split horizontal doors + deep astral backdrop
      const accent = themeAccent(tr.accent);
      ctx.save();
      ctx.globalAlpha = alpha * 0.88;
      ctx.fillStyle = THEME.surfaces.backdropBottom;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = alpha;

      // Warm radial focal glow behind the fanned roster deck
      const glow = ctx.createRadialGradient(640, 290, 20, 640, 290, 360);
      glow.addColorStop(0, hexToRgba(accent, 0.24));
      glow.addColorStop(1, `rgba(${THEME.surfaces.edgeFadeRgb}, 0)`);
      ctx.fillStyle = glow;
      ctx.fillRect(240, 60, 800, 480);

      // 3 Fanned Character-Card Silhouettes ("opening the tactical roster deck")
      const fanOpen = easeOutCubic(clamp01(p / 0.34));
      const exitSpread = exit * 90;
      const cardW = 112;
      const cardH = 158;
      const cardSpecs: readonly [number, number, number, number][] = [
        [-1, -112 * fanOpen - exitSpread, -0.25 * fanOpen, 18],
        [1, 112 * fanOpen + exitSpread, 0.25 * fanOpen, 18],
        [0, 0, 0, -6 * fanOpen],
      ];

      for (const [slot, dx, angle, dy] of cardSpecs) {
        const isCenter = slot === 0;
        ctx.save();
        ctx.translate(640 + dx, 276 + dy + (1 - enter) * 26);
        ctx.rotate(angle);
        const sc = isCenter ? 0.92 + 0.08 * enter : 0.84 + 0.1 * fanOpen;
        ctx.scale(sc, sc);
        traceCard(-cardW / 2, -cardH / 2, cardW, cardH, 12);
        const cg = ctx.createLinearGradient(0, -cardH / 2, 0, cardH / 2);
        cg.addColorStop(0, isCenter ? THEME.surfaces.cardGradTop : THEME.surfaces.cardGradMid);
        cg.addColorStop(1, THEME.surfaces.cardGradBottom);
        ctx.fillStyle = cg;
        ctx.fill();
        ctx.lineWidth = isCenter ? 2 : 1.4;
        ctx.strokeStyle = isCenter ? accent : hexToRgba(accent, 0.52);
        ctx.stroke();

        // Inner fine tactical card frame
        traceCard(-cardW / 2 + 8, -cardH / 2 + 8, cardW - 16, cardH - 16, 8);
        ctx.lineWidth = 1;
        ctx.strokeStyle = hexToRgba(accent, isCenter ? 0.38 : 0.2);
        ctx.stroke();

        // Decorative star pips on side cards
        if (!isCenter) {
          ctx.fillStyle = hexToRgba(accent, 0.55);
          ctx.font = '700 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('✦', 0, 0);
        }
        ctx.restore();
      }

      // Rotating dashed orbital ring + center emblem medallion over center card
      const rot = (now * 0.0012) % (Math.PI * 2);
      ctx.save();
      ctx.translate(640, 270 + (1 - enter) * 18);
      ctx.save();
      ctx.rotate(rot);
      ctx.strokeStyle = hexToRgba(accent, 0.45);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, 48, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      ctx.fillStyle = THEME.surfaces.badgeBg;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, 36, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      drawEmblemIcon(ctx, tr.emblem || 'scythe', 0, 0, 40, THEME.isLight ? accent : '#fff4cf', 2.2);
      ctx.restore();

      // Unfolding tactical briefing ribbon underneath the card fan
      const ribbonY = 404;
      const ribbonH = tr.subtitle ? 110 : 82;
      const lineW = 740 * easeOutCubic(clamp01(p / 0.28));
      const ribbonGrad = ctx.createLinearGradient(180, ribbonY, 1100, ribbonY);
      ribbonGrad.addColorStop(0, THEME.surfaces.ribbonEdge);
      ribbonGrad.addColorStop(0.2, THEME.surfaces.ribbonMid);
      ribbonGrad.addColorStop(0.8, THEME.surfaces.ribbonMid);
      ribbonGrad.addColorStop(1, THEME.surfaces.ribbonEdge);
      ctx.fillStyle = ribbonGrad;
      ctx.fillRect(180, ribbonY, 920, ribbonH);

      ctx.fillStyle = hexToRgba(accent, 0.85);
      ctx.fillRect(640 - lineW / 2, ribbonY, lineW, 1.8);
      ctx.fillRect(640 - lineW / 2, ribbonY + ribbonH - 1.8, lineW, 1.8);

      // Eyebrow + Main Title + Subtitle
      ctx.fillStyle = hexToRgba(accent, 0.86);
      ctx.font = '700 13px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('✦ 星序点将 · 集结编队 ✦', 640, ribbonY + 20, 520);

      ctx.fillStyle = PALETTE.textMain;
      ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(tr.title, 640, ribbonY + 52, 780);

      if (tr.subtitle) {
        ctx.fillStyle = PALETTE.textSub;
        ctx.font = '600 16px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(tr.subtitle, 640, ribbonY + 86, 780);
      }

      // Sweeping golden sheen across the card deck
      if (p >= 0.1 && p <= 0.72) {
        const sp = (p - 0.1) / 0.62;
        const beamX = 240 + sp * 800;
        const beam = ctx.createLinearGradient(beamX - 90, 0, beamX + 90, 0);
        beam.addColorStop(0, hexToRgba(tr.accent, 0));
        beam.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
        beam.addColorStop(1, hexToRgba(tr.accent, 0));
        ctx.fillStyle = beam;
        ctx.fillRect(beamX - 90, 140, 180, 400);
      }

      ctx.restore();
    } finally {
      ctx.restore();
    }
  }
}
