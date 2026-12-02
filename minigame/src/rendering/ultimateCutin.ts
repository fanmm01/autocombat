import type { PresentationStep } from '@shared/shared/types';
import {
  cutinDurationMs,
  matchUltimateStep,
  UltimateThrottle,
  type UltimateTier,
} from '@shared/shared/ultimates';
import type { Quality } from './combatMotion';
import { drawEmblemIcon } from './emblems';
import {
  clamp01,
  drawStarburst,
  easeOutBack,
  easeOutCubic,
  hexToRgba,
  liftHex,
} from './motionPrimitives';
import { drawEmblemCornerBadge, drawPortraitCover, portraitRegistry } from './portraits';
import { drawClippedText, drawPill, fillRoundRect, PALETTE, strokeRoundRect } from './ui';

export interface UltimateActorInfo {
  uid: string;
  serial: string;
  name: string;
  team: 'Y' | 'X';
  color?: string;
  emblem?: string;
  /** Optional custom team pill label (e.g. '赤炎队' in 3/5-team melee). */
  teamLabel?: string;
  /** Optional custom team pill color for multi-team melee. */
  teamColor?: string;
}

interface ActiveCutin {
  id: string;
  serial: string;
  actorName: string;
  team: 'Y' | 'X';
  teamLabel?: string;
  teamColor?: string;
  skillName: string;
  tagline: string;
  accent: string;
  emblem: string;
  tier: UltimateTier;
  start: number;
  duration: number;
}

const VIRTUAL_W = 1280;
const VIRTUAL_H = 720;
const MAX_QUEUE = 2;

const SPEED_LINE_SEEDS = [
  { y: 0.12, len: 210, speed: 1.35, alpha: 0.34, width: 2.0 },
  { y: 0.24, len: 310, speed: 1.65, alpha: 0.24, width: 1.4 },
  { y: 0.38, len: 180, speed: 1.2, alpha: 0.38, width: 2.2 },
  { y: 0.54, len: 290, speed: 1.8, alpha: 0.28, width: 1.5 },
  { y: 0.69, len: 240, speed: 1.45, alpha: 0.32, width: 1.8 },
  { y: 0.84, len: 330, speed: 1.7, alpha: 0.26, width: 1.4 },
];

function drawRadialAura(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
  grad.addColorStop(0, hexToRgba(color, alpha));
  grad.addColorStop(0.55, hexToRgba(color, alpha * 0.35));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawParallelogram(
  ctx: WxCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  skew: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + skew, y);
  ctx.lineTo(x + w + skew, y);
  ctx.lineTo(x + w - skew, y + h);
  ctx.lineTo(x - skew, y + h);
  ctx.closePath();
}

/**
 * Non-blocking 1280x720 Canvas 2D diagonal astral portrait cut-in player
 * shared by both ClassicScene and MatchScene in the WeChat MiniGame.
 */
export class UltimateCutinPlayer {
  private readonly throttle = new UltimateThrottle();
  private active: ActiveCutin | null = null;
  private queue: ActiveCutin[] = [];

  get hasActive(): boolean {
    return this.active !== null || this.queue.length > 0;
  }

  clear(): void {
    this.active = null;
    this.queue = [];
    this.throttle.reset();
  }

  /**
   * Observe a PresentationStep at the moment it triggers; if it matches an ultimate
   * (and passes deduplication & signature throttling), enqueue its portrait cut-in.
   */
  observeStep(
    step: Pick<PresentationStep, 'kind' | 'skill_id' | 'label' | 'action_id' | 'change'>,
    actor: UltimateActorInfo | null | undefined,
    dedupeKey: string,
    now: number,
    speed: number,
    quality: Quality,
    round?: number,
    siblingSteps?: readonly Pick<PresentationStep, 'kind' | 'skill_id' | 'action_id'>[],
  ): boolean {
    if (!actor || !actor.serial) return false;
    const match = matchUltimateStep(step, siblingSteps);
    if (!match) return false;

    const unitKey = actor.uid || `${actor.team}:${actor.serial}`;
    const effectiveDedupe = step.action_id
      ? `${match.trigger}:${step.action_id}:${match.spec.skillId}`
      : dedupeKey;

    if (!this.throttle.shouldTrigger(match, unitKey, effectiveDedupe, now, round)) {
      return false;
    }

    const accent = match.spec.accent || actor.color || (actor.team === 'Y' ? '#8c7cff' : '#f07b6b');
    const duration = cutinDurationMs(speed, quality === 'minimal');
    const item: ActiveCutin = {
      id: effectiveDedupe,
      serial: actor.serial,
      actorName: actor.name.replace(/★+/g, '').trim() || actor.serial,
      team: actor.team,
      teamLabel: actor.teamLabel,
      teamColor: actor.teamColor,
      skillName: match.label,
      tagline: match.spec.tagline,
      accent,
      emblem: actor.emblem || 'star',
      tier: match.spec.tier,
      start: now,
      duration,
    };

    // Trigger portrait warm-up in case it wasn't preloaded yet.
    portraitRegistry.preload([actor.serial]);

    if (!this.active) {
      this.active = item;
    } else {
      if (this.queue.length >= MAX_QUEUE) {
        this.queue.shift();
      }
      this.queue.push(item);
    }
    return true;
  }

  render(ctx: WxCanvasRenderingContext2D, now: number, quality: Quality): void {
    while (this.active && now >= this.active.start + this.active.duration) {
      const prevEnd = this.active.start + this.active.duration;
      const next = this.queue.shift() ?? null;
      if (next) {
        next.start = prevEnd;
      }
      this.active = next;
    }
    const item = this.active;
    if (!item) return;

    const t = clamp01((now - item.start) / Math.max(1, item.duration));
    if (quality === 'minimal') {
      this.renderMinimal(ctx, item, t);
      return;
    }
    this.renderCinematic(ctx, item, t, quality);
  }

  private renderMinimal(ctx: WxCanvasRenderingContext2D, item: ActiveCutin, t: number): void {
    const alpha = t < 0.16 ? t / 0.16 : t > 0.78 ? (1 - t) / 0.22 : 1;
    const bw = 620;
    const bh = 176;
    const bx = (VIRTUAL_W - bw) / 2;
    const by = 220;
    const accentLight = liftHex(item.accent, 0.24);
    const img = portraitRegistry.get(item.serial);

    ctx.save();
    ctx.globalAlpha = clamp01(alpha) * 0.96;
    fillRoundRect(ctx, bx, by, bw, bh, 16, 'rgba(16, 20, 40, 0.94)');
    strokeRoundRect(ctx, bx, by, bw, bh, 16, accentLight, 2);

    const pw = 114;
    const ph = 152;
    const px = bx + 14;
    const py = by + 12;
    ctx.save();
    fillRoundRect(ctx, px, py, pw, ph, 10, 'rgba(26, 30, 56, 0.9)');
    if (img) {
      ctx.beginPath();
      ctx.rect(px, py, pw, ph);
      ctx.clip();
      drawPortraitCover(ctx, img, px, py, pw, ph, 0.16, 1.04);
    } else {
      drawEmblemIcon(ctx, item.emblem, px + pw / 2, py + ph / 2, 54, accentLight, 2.2);
    }
    strokeRoundRect(ctx, px, py, pw, ph, 10, hexToRgba(accentLight, 0.8), 1.5);
    ctx.restore();

    const tx = px + pw + 22;
    const maxW = bw - pw - 48;
    const badge = item.tier === 'ultimate' ? `ULTIMATE · ${item.serial}` : `SIGNATURE · ${item.serial}`;
    drawClippedText(ctx, badge, tx, by + 40, maxW, PALETTE.gold, '700 15px "PingFang SC", sans-serif', 'left', 'middle');
    drawClippedText(ctx, item.skillName, tx, by + 84, maxW, '#ffffff', '700 30px "PingFang SC", sans-serif', 'left', 'middle');
    drawClippedText(
      ctx,
      `${item.actorName}  ·  ${item.tagline}`,
      tx,
      by + 130,
      maxW,
      accentLight,
      '600 18px "PingFang SC", sans-serif',
      'left',
      'middle',
    );
    ctx.restore();
  }

  private renderCinematic(
    ctx: WxCanvasRenderingContext2D,
    item: ActiveCutin,
    t: number,
    quality: Quality,
  ): void {
    const enterT = easeOutCubic(clamp01(t / 0.19));
    const exitT = clamp01((t - 0.78) / 0.22);
    const exitEase = exitT * exitT;
    const masterAlpha = enterT * (1 - exitEase);
    if (masterAlpha <= 0.01) return;

    const fromLeft = item.team === 'Y';
    const dir = fromLeft ? 1 : -1;
    const accentLight = liftHex(item.accent, 0.25);
    const teamColor = item.teamColor || (fromLeft ? '#7fa8ff' : '#ff8c7a');

    const bandY = 198;
    const bandH = 296;
    const bandMidY = bandY + bandH / 2;
    const skew = fromLeft ? 34 : -34;

    ctx.save();

    // 1. Soft full-canvas atmospheric backdrop dim (keeps battle board readable underneath)
    ctx.fillStyle = `rgba(8, 10, 22, ${(0.46 * masterAlpha).toFixed(3)})`;
    ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

    // 2. Diagonal full-width astral ribbon band
    const ribbonShiftX = ((1 - enterT) * -220 + exitEase * 180) * dir;
    ctx.save();
    ctx.globalAlpha = masterAlpha;
    ctx.translate(ribbonShiftX, 0);

    // Ribbon fill gradient
    const ribGrad = ctx.createLinearGradient(0, bandMidY, VIRTUAL_W, bandMidY);
    if (fromLeft) {
      ribGrad.addColorStop(0, hexToRgba(item.accent, 0.36));
      ribGrad.addColorStop(0.28, 'rgba(20, 22, 46, 0.94)');
      ribGrad.addColorStop(0.76, 'rgba(15, 18, 38, 0.92)');
      ribGrad.addColorStop(1, 'rgba(15, 18, 38, 0.12)');
    } else {
      ribGrad.addColorStop(0, 'rgba(15, 18, 38, 0.12)');
      ribGrad.addColorStop(0.24, 'rgba(15, 18, 38, 0.92)');
      ribGrad.addColorStop(0.72, 'rgba(20, 22, 46, 0.94)');
      ribGrad.addColorStop(1, hexToRgba(item.accent, 0.36));
    }

    drawParallelogram(ctx, -60, bandY, VIRTUAL_W + 120, bandH, skew);
    ctx.fillStyle = ribGrad;
    ctx.fill();

    // Clip interior effects to the ribbon
    ctx.save();
    ctx.clip();

    // Subtle accent radial aura on the typography side
    const auraX = fromLeft ? 780 : 500;
    drawRadialAura(ctx, auraX, bandMidY, 270, item.accent, 0.24 * masterAlpha);

    // Rotating oversized emblem watermark
    const emblemX = fromLeft ? 1050 : 230;
    ctx.save();
    ctx.translate(emblemX, bandMidY);
    ctx.rotate((t - 0.5) * 0.24 * dir);
    ctx.globalAlpha = 0.16 * masterAlpha;
    drawEmblemIcon(ctx, item.emblem, 0, 0, 220, accentLight, 2.2);
    ctx.restore();

    // Streaming astral speed lines
    const lineCount = quality === 'standard' ? SPEED_LINE_SEEDS.length : 3;
    ctx.lineCap = 'round';
    for (let i = 0; i < lineCount; i += 1) {
      const seed = SPEED_LINE_SEEDS[i];
      const ly = bandY + seed.y * bandH;
      const travel = ((t * seed.speed + i * 0.19) % 1.25) - 0.15;
      const lx = fromLeft ? travel * VIRTUAL_W : VIRTUAL_W - travel * VIRTUAL_W;
      const gx0 = lx;
      const gx1 = lx - seed.len * dir;
      const lGrad = ctx.createLinearGradient(gx0, ly, gx1, ly);
      lGrad.addColorStop(0, hexToRgba(accentLight, seed.alpha * masterAlpha));
      lGrad.addColorStop(1, hexToRgba(accentLight, 0));
      ctx.strokeStyle = lGrad;
      ctx.lineWidth = seed.width;
      ctx.beginPath();
      ctx.moveTo(gx0, ly);
      ctx.lineTo(gx1, ly);
      ctx.stroke();
    }

    // Diagonal light sheen sweep on entry/hold (standard quality)
    if (quality === 'standard' && t > 0.12 && t < 0.68) {
      const sheenT = (t - 0.12) / 0.56;
      const sx = fromLeft ? -160 + sheenT * (VIRTUAL_W + 320) : VIRTUAL_W + 160 - sheenT * (VIRTUAL_W + 320);
      const sheenGrad = ctx.createLinearGradient(sx - 90, bandMidY, sx + 90, bandMidY);
      sheenGrad.addColorStop(0, 'rgba(255, 248, 224, 0)');
      sheenGrad.addColorStop(0.5, `rgba(255, 248, 224, ${(0.18 * Math.sin(sheenT * Math.PI)).toFixed(3)})`);
      sheenGrad.addColorStop(1, 'rgba(255, 248, 224, 0)');
      ctx.fillStyle = sheenGrad;
      drawParallelogram(ctx, sx - 90, bandY, 180, bandH, skew);
      ctx.fill();
    }

    // Razor-sharp white-gold impact slash flash on arrival (0.02 -> 0.18)
    if (quality === 'standard' && t >= 0.02 && t <= 0.18) {
      const ft = (t - 0.02) / 0.16;
      const fAlpha = Math.sin(ft * Math.PI) * 0.88;
      const slashY = bandMidY + (fromLeft ? -18 : 18);
      ctx.save();
      ctx.globalAlpha = fAlpha;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, 6 * (1 - ft * 0.55));
      ctx.beginPath();
      ctx.moveTo(-40, slashY + (fromLeft ? 54 : -54));
      ctx.lineTo(VIRTUAL_W + 40, slashY + (fromLeft ? -54 : 54));
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore(); // end interior clip

    // Luminous top & bottom border blades
    ctx.strokeStyle = hexToRgba(accentLight, 0.92 * masterAlpha);
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-40 + skew, bandY);
    ctx.lineTo(VIRTUAL_W + 40 + skew, bandY);
    ctx.moveTo(-40 - skew, bandY + bandH);
    ctx.lineTo(VIRTUAL_W + 40 - skew, bandY + bandH);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(PALETTE.gold, 0.72 * masterAlpha);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-40 + skew, bandY + 5);
    ctx.lineTo(VIRTUAL_W + 40 + skew, bandY + 5);
    ctx.moveTo(-40 - skew, bandY + bandH - 5);
    ctx.lineTo(VIRTUAL_W + 40 - skew, bandY + bandH - 5);
    ctx.stroke();
    ctx.restore(); // end ribbon transform

    // 3. Slanted High-Resolution Portrait Card Window (pops slightly above/below ribbon)
    const portW = 344;
    const portH = 342;
    const portY = bandMidY - portH / 2;
    const basePortX = fromLeft ? 104 : VIRTUAL_W - 104 - portW;
    const driftX = (t - 0.2) * 18 * dir;
    const portOffsetX = ((1 - enterT) * -280 + exitEase * 240) * dir + driftX;
    const portX = basePortX + portOffsetX;
    const portSkew = fromLeft ? 28 : -28;
    const portZoom = 1.04 + clamp01((t - 0.14) / 0.72) * 0.08;
    const img = portraitRegistry.get(item.serial);

    ctx.save();
    ctx.globalAlpha = masterAlpha;

    // Soft outer glow behind portrait frame
    drawRadialAura(ctx, portX + portW / 2, bandMidY, 210, item.accent, 0.34 * masterAlpha);

    // Clip to slanted portrait card
    ctx.save();
    drawParallelogram(ctx, portX, portY, portW, portH, portSkew);
    ctx.clip();

    // Soft paper-tinted backing inside the portrait window
    ctx.fillStyle = '#1b1f38';
    ctx.fillRect(portX - 40, portY, portW + 80, portH);

    if (img) {
      drawPortraitCover(ctx, img, portX - 24, portY, portW + 48, portH, 0.16, portZoom);
      // Subtle translucent edge feathering on the bottom for visual polish
      const footGrad = ctx.createLinearGradient(portX, portY + portH * 0.72, portX, portY + portH);
      footGrad.addColorStop(0, 'rgba(14, 17, 34, 0)');
      footGrad.addColorStop(1, hexToRgba(item.accent, 0.34));
      ctx.fillStyle = footGrad;
      ctx.fillRect(portX - 40, portY + portH * 0.72, portW + 80, portH * 0.28);
    } else {
      // Graceful fallback when portrait image is missing or loading
      const fbGrad = ctx.createLinearGradient(portX, portY, portX + portW, portY + portH);
      fbGrad.addColorStop(0, hexToRgba(item.accent, 0.45));
      fbGrad.addColorStop(1, 'rgba(20, 24, 48, 0.94)');
      ctx.fillStyle = fbGrad;
      ctx.fillRect(portX - 40, portY, portW + 80, portH);
      drawEmblemIcon(ctx, item.emblem, portX + portW / 2, bandMidY, 136, accentLight, 3.2);
    }
    ctx.restore();

    // Glowing double slanted border around portrait window
    drawParallelogram(ctx, portX, portY, portW, portH, portSkew);
    ctx.strokeStyle = '#fff5dc';
    ctx.lineWidth = 3.0;
    ctx.stroke();

    drawParallelogram(ctx, portX - 4, portY - 4, portW + 8, portH + 8, portSkew);
    ctx.strokeStyle = hexToRgba(accentLight, 0.82);
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Pinned emblem corner badge on the portrait frame for instant board-token identification
    const badgeX = fromLeft ? portX + portW - portSkew - 12 : portX - portSkew + 12;
    const badgeY = portY + portH - 20;
    drawEmblemCornerBadge(ctx, badgeX, badgeY, 18, item.emblem, item.accent, '#fff5dc');

    // Entry impact star sparks on the portrait's leading corner
    if (quality === 'standard' && t > 0.08 && t < 0.36) {
      const sparkT = Math.sin(((t - 0.08) / 0.28) * Math.PI);
      const sx = fromLeft ? portX + portW + portSkew * 0.4 : portX + portSkew * 0.4;
      drawStarburst(ctx, sx, portY + 26, 26 * sparkT, 4, '#fff6da', sparkT * 0.9, t * 2);
      drawStarburst(ctx, sx - portSkew * 1.4, portY + portH - 26, 18 * sparkT, 4, accentLight, sparkT * 0.85, -t * 2);
    }
    ctx.restore();

    // 4. Typography Panel (opposite side of ribbon from portrait)
    const textSlideX = ((1 - enterT) * 140 - exitEase * 120) * dir;
    const textAlign: 'left' | 'right' = fromLeft ? 'left' : 'right';
    const textAnchorX = (fromLeft ? 506 : VIRTUAL_W - 506) + textSlideX;
    const maxTextW = 680;

    ctx.save();
    ctx.globalAlpha = masterAlpha;

    // Eyebrow pill badges
    const tierLabel = item.tier === 'ultimate' ? 'ULTIMATE BURST' : 'SIGNATURE ARTS';
    const pillText = `✦ ${tierLabel} · ${item.serial}`;
    const pillW = 246;
    const pillX = fromLeft ? textAnchorX : textAnchorX - pillW;
    drawPill(
      ctx,
      pillX,
      bandY + 42,
      pillW,
      30,
      hexToRgba(item.accent, 0.28),
      hexToRgba(accentLight, 0.9),
      pillText,
      '#fff5dc',
      15,
    );

    const teamTag = item.teamLabel || (fromLeft ? '己方施放' : '敌方施放');
    const teamW = Math.max(86, teamTag.length * 16 + 22);
    const teamX = fromLeft ? pillX + pillW + 10 : pillX - teamW - 10;
    drawPill(
      ctx,
      teamX,
      bandY + 42,
      teamW,
      30,
      hexToRgba(teamColor, 0.22),
      hexToRgba(teamColor, 0.72),
      teamTag,
      teamColor,
      14,
    );

    // Large glowing skill title with punchy slam-in scale (auto-scales for extra-long skill names)
    const titleFontSize = item.skillName.length > 11 ? 34 : item.skillName.length > 7 ? 40 : 46;
    const titleFont = `800 ${titleFontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const titleY = bandMidY + 2;
    const titleScale = t < 0.22 ? 1.24 - 0.24 * easeOutBack(t / 0.22, 1.45) : 1;

    ctx.save();
    if (titleScale !== 1) {
      ctx.translate(textAnchorX, titleY);
      ctx.scale(titleScale, titleScale);
      ctx.translate(-textAnchorX, -titleY);
    }
    ctx.font = titleFont;
    ctx.textAlign = textAlign;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(12, 14, 30, 0.92)';
    ctx.strokeText(item.skillName, textAnchorX, titleY, maxTextW);
    ctx.fillStyle = t < 0.1 ? '#fff7d6' : '#ffffff';
    ctx.fillText(item.skillName, textAnchorX, titleY, maxTextW);
    ctx.restore();

    // Accent divider line beneath skill title
    const divW = Math.min(440, maxTextW) * enterT;
    const divY = titleY + 38;
    const divGrad = ctx.createLinearGradient(
      textAnchorX,
      divY,
      textAnchorX + divW * dir,
      divY,
    );
    divGrad.addColorStop(0, PALETTE.gold);
    divGrad.addColorStop(0.6, accentLight);
    divGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.strokeStyle = divGrad;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(textAnchorX, divY);
    ctx.lineTo(textAnchorX + divW * dir, divY);
    ctx.stroke();

    // Character name + poetic tagline
    const subText = `${item.actorName}  ·  ${item.tagline}`;
    drawClippedText(
      ctx,
      subText,
      textAnchorX,
      divY + 30,
      maxTextW,
      '#f7ecd4',
      '600 22px "PingFang SC", "Microsoft YaHei", sans-serif',
      textAlign,
      'middle',
    );
    ctx.restore();

    ctx.restore();
  }
}
