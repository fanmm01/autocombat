import { DragGesture } from '@shared/autochess/playback/gesture';
import { drawMotif } from '@shared/autochess/playback/SignatureVfx';
import type { SkillVfx } from '@shared/classic/skillVfx';
import { BGM_TRACKS, type MenuCue } from '@shared/shared/bgm';
import { readStorage, writeStorage } from '../platform/wechat/storage';
import {
  DEFAULT_LOBBY_SETTINGS,
  LOBBY_DENSITY_LABELS,
  LOBBY_DENSITY_ORDER,
  LOBBY_LAYOUT_LABELS,
  LOBBY_LAYOUT_ORDER,
  LOBBY_SETTINGS_STORAGE_KEY,
  LOBBY_SWIPE_LABELS,
  LOBBY_SWIPE_ORDER,
  normalizeLobbySettings,
  type LobbyLayoutMode,
  type LobbySettings,
  type LobbyStripDensity,
  type LobbySwipeMode,
} from '../components/lobbyConfig';
import { WxBgmPlayer } from './bgm';
import { WxFeedback } from './feedback';
import { drawEmblemIcon } from './emblems';
import { drawCustomSummonMark, traceHexagonPath } from './summonDisplay';
import { SpringValue, drawShimmerSweep } from './motionPrimitives';
import { BattleTransitionController, type BattleTransitionSpec } from './battleTransition';
import {
  PALETTE,
  THEME,
  THEME_DEFINITIONS,
  THEME_ORDER,
  THEME_STORAGE_KEY,
  applyTheme,
  getThemeDefinition,
  getThemeId,
  hexToRgba,
  normalizeThemeId,
  onThemeChange,
  pickButtonTextColor,
  themeAccent,
  type PaletteColors,
  type ThemeBoardSurfaces,
  type ThemeDefinition,
  type ThemeId,
  type ThemeSurfaces,
} from './theme';

export {
  PALETTE,
  THEME,
  THEME_DEFINITIONS,
  THEME_ORDER,
  THEME_STORAGE_KEY,
  applyTheme,
  getThemeDefinition,
  getThemeId,
  hexToRgba,
  normalizeThemeId,
  onThemeChange,
  pickButtonTextColor,
  themeAccent,
  type PaletteColors,
  type ThemeBoardSurfaces,
  type ThemeDefinition,
  type ThemeId,
  type ThemeSurfaces,
};

export type ClassicWheelLayout = 'dual_arc' | 'arc4' | 'arc5';

export const CLASSIC_WHEEL_LABELS: Record<ClassicWheelLayout, string> = {
  dual_arc: '双层同心弧',
  arc4: '单弧4招·翻页',
  arc5: '单弧5招·翻页',
};

const CLASSIC_WHEEL_ORDER: ClassicWheelLayout[] = ['dual_arc', 'arc4', 'arc5'];
const CLASSIC_WHEEL_STORAGE_KEY = 'classic-wheel-layout-v1';

export type TextSizePreset = 'small' | 'medium' | 'large';

export const TEXT_SIZE_LABELS: Record<TextSizePreset, string> = {
  small: '小（默认）',
  medium: '中（放大）',
  large: '大（超大）',
};

const TEXT_SIZE_ORDER: TextSizePreset[] = ['small', 'medium', 'large'];
const TEXT_SIZE_STORAGE_KEY = 'text-size-preset-v1';

let activeTextSize: TextSizePreset = 'small';

export function getTextSizePreset(): TextSizePreset {
  return activeTextSize;
}

export function setTextSizePreset(preset: TextSizePreset): void {
  activeTextSize = preset;
}

export function getTextSizeDelta(): number {
  return activeTextSize === 'small' ? -2 : activeTextSize === 'large' ? 2 : 0;
}

export function resolveFontSize(basePx: number, opts?: { min?: number; max?: number }): number {
  const delta = basePx >= 28 ? 0 : getTextSizeDelta();
  const min = opts?.min ?? 10;
  const max = opts?.max ?? 64;
  return Math.max(min, Math.min(max, Math.round(basePx + delta)));
}

export function resolveFontString(font: string, opts?: { min?: number; max?: number }): string {
  if (activeTextSize === 'medium') return font;
  return font.replace(/\b(\d+(?:\.\d+)?)px\b/, (_, num) => {
    const px = Number(num);
    return `${resolveFontSize(px, opts)}px`;
  });
}

export const VIRTUAL_W = 1280;
export const VIRTUAL_H = 720;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Circle {
  cx: number;
  cy: number;
  r: number;
}

export interface HitRegion extends Rect {
  id?: string;
  circle?: Circle;
  menuFeedback?: boolean;
  menuCue?: MenuCue;
  onDragStart?: (x: number, y: number) => void;
  onDragMove?: (x: number, y: number) => void;
  onDrop?: (x: number, y: number) => void;
  onDragCancel?: () => void;
  onHold?: (x: number, y: number) => void;
  holdMs?: number;
  onTap: (vx: number, vy: number) => void;
}

export interface ScrollZone extends Rect {
  key: string;
  axis?: 'x' | 'y';
  contentWidth?: number;
  contentHeight: number;
  onScroll: (nextOffset: number) => void;
  onScrollEnd?: (velocityPxPerSec: number) => void;
  getOffset: () => number;
}

export function pointInRect(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

export function pointInCircle(px: number, py: number, c: Circle): boolean {
  return Math.hypot(px - c.cx, py - c.cy) <= c.r;
}

export function pointInHitRegion(px: number, py: number, r: HitRegion): boolean {
  return r.circle ? pointInCircle(px, py, r.circle) : pointInRect(px, py, r);
}

export function costColor(cost: number): string {
  switch (cost) {
    case 1:
      return themeAccent('#8e9bb8');
    case 2:
      return themeAccent('#48c78e');
    case 3:
      return themeAccent('#529eff');
    case 4:
      return themeAccent('#b374ff');
    case 5:
      return themeAccent('#f6b846');
    default:
      return PALETTE.violet;
  }
}

export function tierColor(tierId: string): string {
  switch (tierId) {
    case 'bronze':
      return themeAccent('#c68356');
    case 'silver':
      return themeAccent('#b2bfd4');
    case 'gold':
      return themeAccent('#f2c15a');
    case 'platinum':
      return themeAccent('#55d8c8');
    case 'diamond':
      return themeAccent('#7ab4ff');
    case 'king':
      return themeAccent('#e879f9');
    default:
      return PALETTE.violet;
  }
}

export function roundRectPath(
  ctx: WxCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function fillRoundRect(
  ctx: WxCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | WxCanvasGradient,
): void {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function strokeRoundRect(
  ctx: WxCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  stroke: string,
  lineWidth = 1.5,
): void {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function drawPill(
  ctx: WxCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg: string,
  border: string,
  text: string,
  textColor: string,
  fontSize = 17,
): void {
  fillRoundRect(ctx, x, y, w, h, h / 2, bg);
  if (border) {
    strokeRoundRect(ctx, x, y, w, h, h / 2, border, 1.2);
  }
  ctx.fillStyle = textColor;
  ctx.font = `600 ${resolveFontSize(fontSize)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5, Math.max(10, w - 8));
}

export function drawProgressBar(
  ctx: WxCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  bg: string,
  fg: string,
  radius = 3,
): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  fillRoundRect(ctx, x, y, w, h, radius, bg);
  if (clamped > 0.001) {
    fillRoundRect(ctx, x, y, Math.max(radius * 2, w * clamped), h, radius, fg);
  }
}

export function drawClippedText(
  ctx: WxCanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  color: string,
  font = '19px "PingFang SC", "Microsoft YaHei", sans-serif',
  align: 'left' | 'center' | 'right' = 'left',
  baseline: 'top' | 'middle' | 'bottom' = 'middle',
): void {
  ctx.fillStyle = color;
  ctx.font = resolveFontString(font);
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  const measured = ctx.measureText(text).width;
  if (measured <= maxWidth) {
    ctx.fillText(text, x, y);
    return;
  }
  if (measured <= maxWidth * 1.18) {
    ctx.fillText(text, x, y, maxWidth);
    return;
  }
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  ctx.fillText(out + '…', x, y);
}

export function drawWrappedText(
  ctx: WxCanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  color: string,
  font = '18px "PingFang SC", "Microsoft YaHei", sans-serif',
  maxLines = 4,
): number {
  const resolvedLh = Math.max(14, Math.round(lineHeight + getTextSizeDelta() * 1.25));
  ctx.fillStyle = color;
  ctx.font = resolveFontString(font);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const paragraphs = String(text || '').split('\n');
  let linesDrawn = 0;

  for (const para of paragraphs) {
    let line = '';
    for (let i = 0; i < para.length; i += 1) {
      const ch = para[i];
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line.length > 0) {
        if (linesDrawn >= maxLines - 1) {
          let trimmed = line;
          while (trimmed.length > 1 && ctx.measureText(trimmed + '…').width > maxWidth) {
            trimmed = trimmed.slice(0, -1);
          }
          ctx.fillText(trimmed + '…', x, y + linesDrawn * resolvedLh);
          return linesDrawn + 1;
        }
        ctx.fillText(line, x, y + linesDrawn * resolvedLh);
        linesDrawn += 1;
        line = ch;
      } else {
        line = test;
      }
    }
    if (line.length > 0 || para.length === 0) {
      if (linesDrawn >= maxLines) break;
      ctx.fillText(line, x, y + linesDrawn * resolvedLh);
      linesDrawn += 1;
      if (linesDrawn >= maxLines) break;
    }
  }
  return linesDrawn;
}

export function drawGlassPanel(
  ctx: WxCanvasRenderingContext2D,
  rect: Rect,
  opts: {
    radius?: number;
    fill?: string;
    border?: string;
    topGlow?: string;
  } = {},
): void {
  const radius = opts.radius ?? 14;
  fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, opts.fill ?? THEME.surfaces.glassFill);
  ctx.save();
  roundRectPath(ctx, rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, Math.max(2, radius - 1));
  ctx.clip();
  ctx.fillStyle = opts.topGlow ?? THEME.surfaces.glassTopGlow;
  ctx.fillRect(rect.x, rect.y, rect.w, 1.5);
  ctx.restore();
  strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, opts.border ?? THEME.surfaces.glassBorder, 1.2);
}

function splitOrbLabel(label: string, maxCharsPerLine: number): string[] {
  const clean = label.trim();
  if (!clean) return [''];
  const sep = clean.search(/[·\-／/]/);
  if (sep > 0 && sep < clean.length - 1) {
    let left = clean.slice(0, sep);
    let right = clean.slice(sep + 1);
    const cap = Math.max(4, maxCharsPerLine + 1);
    if (left.length > cap) left = left.slice(0, cap - 1) + '…';
    if (right.length > cap) right = right.slice(0, cap - 1) + '…';
    return [left, right];
  }
  if (clean.length <= maxCharsPerLine) return [clean];
  const mid = Math.ceil(Math.min(clean.length, maxCharsPerLine * 2) / 2);
  const first = clean.slice(0, Math.min(maxCharsPerLine, mid));
  let second = clean.slice(first.length);
  if (second.length > maxCharsPerLine) second = second.slice(0, Math.max(1, maxCharsPerLine - 1)) + '…';
  return second ? [first, second] : [first];
}

export function drawCircleButton(
  stage: Stage,
  ctx: WxCanvasRenderingContext2D,
  circle: Circle,
  label: string,
  onTap: () => void,
  opts: {
    accent?: string;
    bg?: string;
    border?: string;
    color?: string;
    fontSize?: number;
    sublabel?: string;
    sublabelColor?: string;
    badge?: string;
    badgeBg?: string;
    badgeColor?: string;
    motif?: SkillVfx[0];
    cooldown?: number;
    active?: boolean;
    pulse?: boolean;
    disabled?: boolean;
    dimmed?: boolean;
    skipHit?: boolean;
    menuFeedback?: boolean;
  } = {},
): void {
  const { cx, cy, r } = circle;
  const disabled = Boolean(opts.disabled);
  const dimmed = Boolean(opts.dimmed);
  const quality = stage.feedback.settings.quality;
  const accent = opts.accent || PALETTE.violet;
  const pressed = !disabled && stage.isPressedCircle(circle);

  ctx.save();
  if (pressed && quality !== 'minimal') {
    ctx.translate(cx, cy);
    ctx.scale(0.92, 0.92);
    ctx.translate(-cx, -cy);
  }
  if (dimmed) ctx.globalAlpha *= 0.56;

  // Breathing halo for active or emphasized circular controls
  if ((opts.pulse || opts.active) && !disabled && !dimmed && quality !== 'minimal') {
    const wave = opts.pulse ? 0.5 + 0.5 * Math.sin(Date.now() / 360) : 0.7;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 3.5 + wave * 2, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(accent, 0.24 + wave * 0.28);
    ctx.lineWidth = opts.active ? 2.6 : 2;
    ctx.stroke();
    ctx.restore();
  }

  // Soft ground shadow
  ctx.beginPath();
  ctx.arc(cx, cy + 2.5, r, 0, Math.PI * 2);
  ctx.fillStyle = THEME.surfaces.orbShadow;
  ctx.fill();

  // Layered radial orb body
  const grad = ctx.createRadialGradient(cx - r * 0.28, cy - r * 0.32, r * 0.12, cx, cy, r);
  if (disabled) {
    grad.addColorStop(0, THEME.surfaces.orbDisabledTop);
    grad.addColorStop(1, THEME.surfaces.orbDisabledEnd);
  } else if (opts.bg) {
    grad.addColorStop(0, hexToRgba(accent, THEME.isLight ? 0.14 : 0.34));
    grad.addColorStop(0.65, opts.bg);
    grad.addColorStop(1, THEME.surfaces.orbBodyEnd);
  } else {
    grad.addColorStop(0, hexToRgba(accent, opts.active ? (THEME.isLight ? 0.26 : 0.56) : (THEME.isLight ? 0.14 : 0.36)));
    grad.addColorStop(0.58, opts.active ? THEME.surfaces.orbBodyActiveMid : THEME.surfaces.orbBodyMid);
    grad.addColorStop(1, THEME.surfaces.orbBodyEnd);
  }

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  // Clipped interior details: specular arc + optional vector motif watermark
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(2, r - 1), 0, Math.PI * 2);
  ctx.clip();

  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.18, r * 0.86, Math.PI * 1.16, Math.PI * 1.84);
  ctx.strokeStyle = disabled ? 'rgba(255, 255, 255, 0.05)' : THEME.surfaces.orbSpecular;
  ctx.lineWidth = 2;
  ctx.stroke();

  if (opts.motif) {
    ctx.save();
    ctx.globalAlpha *= disabled ? 0.14 : 0.28;
    ctx.strokeStyle = disabled ? THEME.surfaces.disabledText : themeAccent(accent);
    ctx.lineWidth = 1.8;
    drawMotif(ctx, opts.motif, cx, cy - (opts.sublabel ? r * 0.12 : 0), r * 0.58, 0);
    ctx.restore();
  }

  if (opts.cooldown && opts.cooldown > 0) {
    ctx.fillStyle = THEME.surfaces.orbCooldownMask;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
  ctx.restore();

  // Outer double-rim border
  const borderColor = disabled
    ? THEME.surfaces.disabledBorder
    : opts.border || (opts.active ? PALETTE.gold : hexToRgba(themeAccent(accent), 0.88));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = disabled ? 1.2 : opts.active ? 2.4 : 1.8;
  ctx.stroke();

  if (!disabled) {
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(2, r - 2.5), 0, Math.PI * 2);
    ctx.strokeStyle = THEME.surfaces.orbInnerRim;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  // Centered label (with smart 2-line wrap + crisp outline for contrast)
  const onCooldown = Boolean(opts.cooldown && opts.cooldown > 0);
  const rawBaseFontSize = opts.fontSize ?? (r >= 38 ? 18 : r >= 30 ? 16 : 14);
  const baseFontSize = resolveFontSize(rawBaseFontSize, { min: 11, max: 24 });
  const maxChars = r >= 36 ? 4 : 3;
  const lines = splitOrbLabel(label, maxChars);
  const textColor = disabled ? THEME.surfaces.disabledText : opts.color || PALETTE.textMain;
  const lineH = baseFontSize + 2;
  const subOffset = opts.sublabel ? -Math.max(4, r * 0.16) : 0;
  const startY = cy + subOffset - ((lines.length - 1) * lineH) / 2;

  ctx.save();
  if (onCooldown) ctx.globalAlpha *= 0.28;
  ctx.font = `700 ${baseFontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = THEME.surfaces.orbTextStroke;
  ctx.fillStyle = textColor;
  lines.forEach((line, i) => {
    const ly = startY + i * lineH;
    ctx.strokeText(line, cx, ly, r * 1.72);
    ctx.fillText(line, cx, ly, r * 1.72);
  });

  if (opts.sublabel) {
    const subSize = resolveFontSize(Math.max(12, rawBaseFontSize - 3), { min: 10, max: 18 });
    ctx.font = `600 ${subSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillStyle = disabled ? THEME.surfaces.disabledSub : opts.sublabelColor || PALETTE.textSub;
    ctx.strokeText(opts.sublabel, cx, cy + r * 0.56, r * 1.56);
    ctx.fillText(opts.sublabel, cx, cy + r * 0.56, r * 1.56);
  }
  ctx.restore();

  if (onCooldown) {
    ctx.font = `700 ${Math.max(17, Math.round(r * 0.56))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = 'rgba(6, 8, 18, 0.92)';
    ctx.lineWidth = 3.8;
    ctx.fillStyle = '#f59e0b';
    ctx.strokeText(String(opts.cooldown), cx, cy - 4);
    ctx.fillText(String(opts.cooldown), cx, cy - 4);
    ctx.font = `600 ${resolveFontSize(13, { min: 10, max: 16 })}px "PingFang SC", sans-serif`;
    ctx.fillStyle = '#ffd599';
    ctx.strokeText('冷却', cx, cy + Math.max(12, r * 0.44));
    ctx.fillText('冷却', cx, cy + Math.max(12, r * 0.44));
  }

  // Optional corner micro-badge (MP cost / bonus tag / count)
  if (opts.badge) {
    const badgeFontSize = resolveFontSize(13, { min: 10, max: 16 });
    const badgeFont = `700 ${badgeFontSize}px "PingFang SC", sans-serif`;
    ctx.font = badgeFont;
    const bw = Math.max(24, Math.min(54, ctx.measureText(opts.badge).width + 10));
    const bh = Math.max(19, badgeFontSize + 6);
    const bx = cx + r * 0.62 - bw / 2;
    const by = cy - r * 0.70 - bh / 2;
    fillRoundRect(ctx, bx, by, bw, bh, bh / 2, opts.badgeBg || THEME.surfaces.orbBadgeBg);
    strokeRoundRect(ctx, bx, by, bw, bh, bh / 2, disabled ? THEME.surfaces.disabledBorder : opts.badgeColor || themeAccent(accent), 1);
    ctx.fillStyle = disabled ? THEME.surfaces.disabledText : opts.badgeColor || PALETTE.textMain;
    ctx.font = badgeFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.badge, bx + bw / 2, by + bh / 2 + 0.5, bw - 6);
  }

  ctx.restore();

  if (!disabled && !opts.skipHit) {
    stage.addHitRegion({
      x: cx - r,
      y: cy - r,
      w: r * 2,
      h: r * 2,
      circle,
      onTap,
      menuFeedback: opts.menuFeedback,
    });
  }
}

export function drawButton(
  stage: Stage,
  ctx: WxCanvasRenderingContext2D,
  rect: Rect,
  label: string,
  onTap: () => void,
  opts: {
    bg?: string;
    border?: string;
    color?: string;
    fontSize?: number;
    radius?: number;
    disabled?: boolean;
    sublabel?: string;
    sublabelColor?: string;
    menuFeedback?: boolean;
    menuCue?: MenuCue;
    active?: boolean;
    onHold?: (vx: number, vy: number) => void;
    holdMs?: number;
  } = {},
): void {
  const disabled = Boolean(opts.disabled);
  const bg = disabled ? THEME.surfaces.disabledBg : opts.bg || PALETTE.bgCard;
  const border = disabled ? THEME.surfaces.disabledBorder : opts.border || PALETTE.borderBright;
  const autoColor = !disabled && !opts.color && opts.bg ? pickButtonTextColor(opts.bg, PALETTE.textMain) : PALETTE.textMain;
  const color = disabled ? THEME.surfaces.disabledText : opts.color || autoColor;
  const radius = opts.radius ?? 10;
  const fontSize = opts.fontSize ?? 19;

  const pressed = !disabled && stage.isPressed(rect);
  const key = `${Math.round(rect.x)}:${Math.round(rect.y)}:${Math.round(rect.w)}:${Math.round(rect.h)}`;
  const pressScale = disabled ? 1 : stage.getPressScale(key, pressed);
  ctx.save();
  try {
    if (pressScale !== 1 && stage.feedback.settings.quality !== 'minimal') {
      ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
      ctx.scale(pressScale, pressScale);
      ctx.translate(-rect.x - rect.w / 2, -rect.y - rect.h / 2);
    }
    fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, bg);
    if (opts.active && !disabled && stage.feedback.settings.quality !== 'minimal') {
      const shimmerPhase = ((Date.now() % 2800) / 2800);
      if (shimmerPhase < 0.35) {
        drawShimmerSweep(ctx, rect.x, rect.y, rect.w, rect.h, radius, shimmerPhase / 0.35, '#ffffff', 0.14);
      }
    }
    strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, border, disabled ? 1 : 1.5);

    if (opts.sublabel) {
      drawClippedText(
        ctx,
        label,
        rect.x + rect.w / 2,
        rect.y + rect.h * 0.35,
        rect.w - 12,
        color,
        `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`,
        'center',
        'middle',
      );
      drawClippedText(
        ctx,
        opts.sublabel,
        rect.x + rect.w / 2,
        rect.y + rect.h * 0.74,
        rect.w - 12,
        opts.sublabelColor || (disabled ? THEME.surfaces.disabledSub : autoColor === '#f6f8ff' && THEME.isLight ? 'rgba(246, 248, 255, 0.84)' : PALETTE.textSub),
        `500 ${Math.max(14, fontSize - 3)}px "PingFang SC", "Microsoft YaHei", sans-serif`,
        'center',
        'middle',
      );
    } else {
      drawClippedText(
        ctx,
        label,
        rect.x + rect.w / 2,
        rect.y + rect.h / 2 + 0.5,
        rect.w - 12,
        color,
        `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`,
        'center',
        'middle',
      );
    }
  } finally {
    ctx.restore();
  }
  if (!disabled) {
    stage.addHitRegion({
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      onTap,
      onHold: opts.onHold,
      holdMs: opts.holdMs,
      menuFeedback: opts.menuFeedback,
      menuCue: opts.menuCue,
    });
  }
}

export function drawEmblemBadge(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  emblemName: string,
  accent: string,
  teamBorder?: string,
  customImage?: WxImage | null,
  isSummon = false,
): void {
  ctx.save();
  if (isSummon) {
    // Distinctive pointy-top hexagonal rune token for summons
    const outerR = radius * 1.06;
    traceHexagonPath(ctx, cx, cy, outerR);
    ctx.fillStyle = THEME.surfaces.badgeSummonBg;
    ctx.fill();
    ctx.lineWidth = teamBorder ? 2.1 : 1.6;
    ctx.strokeStyle = teamBorder || themeAccent(accent);
    ctx.stroke();

    const innerR = Math.max(3.5, radius * 0.82);
    traceHexagonPath(ctx, cx, cy, innerR);
    ctx.fillStyle = hexToRgba(accent, THEME.isLight ? 0.24 : 0.27);
    ctx.fill();
    ctx.lineWidth = 1.0;
    ctx.strokeStyle = hexToRgba(themeAccent(accent), 0.85);
    ctx.stroke();

    // Top & bottom crystal apex glint dots to accentuate the summon token silhouette
    const dotR = Math.max(1.1, Math.min(1.8, radius * 0.12));
    ctx.fillStyle = THEME.isLight ? PALETTE.gold : '#fff0bc';
    ctx.beginPath();
    ctx.arc(cx, cy - outerR + 0.6, dotR, 0, Math.PI * 2);
    ctx.arc(cx, cy + outerR - 0.6, dotR, 0, Math.PI * 2);
    ctx.fill();

    if (customImage) {
      ctx.save();
      traceHexagonPath(ctx, cx, cy, Math.max(3, radius * 0.78));
      ctx.clip();
      ctx.drawImage(customImage, cx - radius * 0.85, cy - radius * 0.85, radius * 1.7, radius * 1.7);
      ctx.restore();
    } else {
      const iconName = emblemName || 'star';
      const iconSize = radius * 1.24;
      const summonIconColor = THEME.isLight ? PALETTE.textMain : '#fff4cf';
      if (!drawCustomSummonMark(ctx, iconName, cx, cy, iconSize, summonIconColor)) {
        drawEmblemIcon(ctx, iconName, cx, cy, iconSize, summonIconColor, 2.0);
      }
    }
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = THEME.surfaces.badgeBg;
  ctx.fill();
  ctx.lineWidth = teamBorder ? 2.6 : 1.8;
  ctx.strokeStyle = teamBorder || themeAccent(accent);
  ctx.stroke();

  const innerR = Math.max(4, radius - 2.2);
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(accent, THEME.isLight ? 0.20 : 0.24);
  ctx.fill();

  if (teamBorder) {
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(3, radius - 3.6), 0, Math.PI * 2);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = hexToRgba(themeAccent(accent), 0.8);
    ctx.stroke();
  }

  if (customImage) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(3, radius - 3), 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(customImage, cx - radius + 3, cy - radius + 3, (radius - 3) * 2, (radius - 3) * 2);
    ctx.restore();
  } else {
    const iconName = emblemName || 'star';
    drawEmblemIcon(ctx, iconName, cx, cy, radius * 1.38, THEME.surfaces.badgeIconColor, 2.2);
  }
  ctx.restore();
}

export type DialogTone = 'default' | 'warning' | 'danger';

export interface ConfirmDialogOptions {
  confirmText?: string;
  cancelText?: string;
  tone?: DialogTone;
}

export interface PromptDialogOptions {
  confirmText?: string;
  cancelText?: string;
  maxLength?: number;
  password?: boolean;
  tone?: DialogTone;
}

type StageDialogState =
  | {
      kind: 'confirm';
      token: number;
      title: string;
      content: string;
      confirmText: string;
      cancelText: string;
      tone: DialogTone;
      resolve: (ok: boolean) => void;
    }
  | {
      kind: 'prompt';
      token: number;
      title: string;
      placeholder: string;
      value: string;
      confirmText: string;
      cancelText: string;
      maxLength: number;
      password: boolean;
      revealPassword: boolean;
      tone: DialogTone;
      keyboardVisible: boolean;
      resolve: (value: string | null) => void;
    };

const ACTIVE_STAGE_KEY = '__AUTOCOMBAT_ACTIVE_STAGE__';

function getRegisteredStage(): Stage | null {
  return Stage.activeInstance ?? ((globalThis as Record<string, unknown>)[ACTIVE_STAGE_KEY] as Stage | undefined) ?? null;
}

export function promptInput(
  title: string,
  placeholder: string,
  initialValue = '',
  opts?: PromptDialogOptions,
  stage?: Stage,
): Promise<string | null> {
  const target = stage ?? getRegisteredStage();
  if (!target) return Promise.resolve(null);
  return target.prompt(title, placeholder, initialValue, opts);
}

export function confirmAction(
  title: string,
  content: string,
  opts?: ConfirmDialogOptions,
  stage?: Stage,
): Promise<boolean> {
  const target = stage ?? getRegisteredStage();
  if (!target) return Promise.resolve(false);
  return target.confirm(title, content, opts);
}

export function drawInteractiveCard(
  stage: Stage,
  ctx: WxCanvasRenderingContext2D,
  rect: Rect,
  onTap: () => void,
  drawContent: (ctx: WxCanvasRenderingContext2D, r: Rect) => void,
  opts: {
    radius?: number;
    bg?: string;
    border?: string;
    accent?: string;
    borderWidth?: number;
    enterProgress?: number;
    shimmerOffset?: number;
    disabled?: boolean;
    menuFeedback?: boolean;
    menuCue?: MenuCue;
  } = {},
): void {
  const minimal = stage.feedback.settings.quality === 'minimal';
  const enter = minimal ? 1 : Math.max(0, Math.min(1, opts.enterProgress ?? 1));
  if (enter <= 0.01) return;
  const radius = opts.radius ?? 14;
  const disabled = Boolean(opts.disabled);
  const pressed = !disabled && stage.isPressed(rect);
  const key = `card:${Math.round(rect.x)}:${Math.round(rect.y)}:${Math.round(rect.w)}:${Math.round(rect.h)}`;
  const pressScale = disabled ? 1 : stage.getPressScale(key, pressed);
  const slideY = minimal ? 0 : (1 - enter) * 14;
  const scale = minimal ? 1 : pressScale * (0.97 + 0.03 * enter);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2 + slideY;

  ctx.save();
  try {
    ctx.globalAlpha *= enter;
    if (slideY !== 0 || scale !== 1) {
      ctx.translate(cx, cy);
      if (scale !== 1) ctx.scale(scale, scale);
      ctx.translate(-rect.x - rect.w / 2, -rect.y - rect.h / 2);
    }
    fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, opts.bg ?? PALETTE.bgPanel);
    if (!minimal && opts.accent) {
      ctx.save();
      try {
        roundRectPath(ctx, rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, Math.max(2, radius - 1));
        ctx.clip();
        const topGrad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + 44);
        topGrad.addColorStop(0, hexToRgba(opts.accent, 0.14));
        topGrad.addColorStop(1, hexToRgba(opts.accent, 0));
        ctx.fillStyle = topGrad;
        ctx.fillRect(rect.x, rect.y, rect.w, 44);
        if (opts.shimmerOffset !== undefined && !disabled) {
          const cycle = ((Date.now() + opts.shimmerOffset) % 7200) / 7200;
          if (cycle < 0.16) {
            drawShimmerSweep(ctx, rect.x, rect.y, rect.w, rect.h, radius, cycle / 0.16, opts.accent, 0.11);
          }
        }
      } finally {
        ctx.restore();
      }
    }
    strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, opts.border ?? PALETTE.border, opts.borderWidth ?? 1.5);
    drawContent(ctx, rect);
  } finally {
    ctx.restore();
  }

  if (!disabled) {
    stage.addHitRegion({
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      onTap,
      menuFeedback: opts.menuFeedback ?? true,
      menuCue: opts.menuCue ?? 'menu_tab',
    });
  }
}

interface MenuStar {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
  tint: string;
}

const MENU_STARS: readonly MenuStar[] = Array.from({ length: 28 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
  const s2 = Math.sin(i * 78.233 + 1.618) * 24634.6345;
  const fx = s1 - Math.floor(s1);
  const fy = s2 - Math.floor(s2);
  return {
    x: 28 + fx * (VIRTUAL_W - 56),
    y: 74 + fy * (VIRTUAL_H - 100),
    r: i % 5 === 0 ? 1.9 : i % 2 === 0 ? 1.3 : 0.95,
    phase: (i * 0.73) % (Math.PI * 2),
    speed: 0.0012 + (i % 7) * 0.00024,
    tint: i % 4 === 0 ? '#f4c86a' : i % 3 === 0 ? '#8ec8ff' : '#d8ceff',
  };
});

interface TapRipple {
  x: number;
  y: number;
  start: number;
  duration: number;
  color: string;
}

export class Stage {
  static activeInstance: Stage | null = null;
  menuFeedback = false;
  menuBgmExpanded = false;
  private holdTimer: number | null = null;
  private holdStartAt = 0;
  private holdDurationMs = 0;
  private held = false;
  get touchScale(): number { return this.scale; }
  private clearHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.holdStartAt = 0;
    this.holdDurationMs = 0;
  }
  readonly feedback = new WxFeedback();
  readonly bgm = new WxBgmPlayer();
  readonly gesture = new DragGesture<HitRegion>();
  readonly battleTransition = new BattleTransitionController();
  classicWheelLayout: ClassicWheelLayout = 'dual_arc';
  textSize: TextSizePreset = 'small';
  themeId: ThemeId = 'starlight';
  lobbySettings: LobbySettings = { ...DEFAULT_LOBBY_SETTINGS };
  private captured: HitRegion | null = null;
  private settingsOpen = false;
  private themePickerOpen = false;
  private settingsScroll = 0;
  private bgmPickerOpen = false;
  private bgmPickerScroll = 0;
  private modalSpring = new SpringValue(0);
  private readonly modalSprings = new Map<string, SpringValue>();
  private activeDialog: StageDialogState | null = null;
  private lastDialogSnapshot: StageDialogState | null = null;
  private dialogToken = 0;
  private keyboardTimer: number | null = null;
  private kbListenersBound = false;
  private lastKeyboardHideAt = 0;
  private readonly tapRipples: TapRipple[] = Array.from({ length: 6 }, () => ({
    x: 0,
    y: 0,
    start: -Infinity,
    duration: 220,
    color: PALETTE.violet,
  }));
  private rippleCursor = 0;
  private menuAnimUntil = -Infinity;
  private lastFrameNow = Date.now();
  private frameDtMs = 16;
  private readonly pressSprings = new Map<string, SpringValue>();
  private readonly tabSprings = new Map<string, SpringValue>();
  private pressedRect: HitRegion | null = null;
  pulseMenuMotion(durationMs = 240): void {
    if (this.feedback.settings.quality === 'minimal') return;
    this.menuAnimUntil = Math.max(this.menuAnimUntil, Date.now() + durationMs);
  }
  triggerBattleTransition(spec: BattleTransitionSpec): boolean {
    const minimal = this.feedback.settings.quality === 'minimal';
    const started = this.battleTransition.trigger(spec, minimal);
    if (started) {
      const defaultDur = spec.kind === 'round_combat' ? 540 : spec.kind === 'roster_entry' ? 760 : 700;
      this.pulseMenuMotion(spec.durationMs ?? defaultDur);
    }
    return started;
  }
  spawnTapRipple(x: number, y: number, color = PALETTE.violet): void {
    if (this.feedback.settings.quality === 'minimal') return;
    const slot = this.tapRipples[this.rippleCursor % this.tapRipples.length];
    this.rippleCursor = (this.rippleCursor + 1) % this.tapRipples.length;
    slot.x = x;
    slot.y = y;
    slot.start = Date.now();
    slot.duration = 220;
    slot.color = color;
    this.pulseMenuMotion(220);
  }
  get needs60(): boolean {
    if (this.feedback.settings.quality === 'minimal') return false;
    const now = Date.now();
    if (now < this.menuAnimUntil) return true;
    if (this.battleTransition.active) return true;
    if (!this.modalSpring.settled) return true;
    for (const sp of this.modalSprings.values()) {
      if (!sp.settled) return true;
    }
    for (const r of this.tapRipples) {
      if (now - r.start >= 0 && now - r.start < r.duration) return true;
    }
    if (
      this.toastMsg &&
      now <= this.toastUntil &&
      (now - this.toastStart < 200 || this.toastUntil - now < 260)
    ) {
      return true;
    }
    for (const sp of this.pressSprings.values()) {
      if (!sp.settled) return true;
    }
    for (const sp of this.tabSprings.values()) {
      if (!sp.settled) return true;
    }
    return false;
  }
  stepModalSpring(key: string, open: boolean): number {
    if (this.feedback.settings.quality === 'minimal') {
      this.modalSprings.delete(key);
      return open ? 1 : 0;
    }
    let sp = this.modalSprings.get(key);
    if (!sp) {
      if (!open) return 0;
      sp = new SpringValue(0);
      this.modalSprings.set(key, sp);
    }
    const target = open ? 1 : 0;
    if (sp.target !== target) {
      sp.target = target;
      this.pulseMenuMotion(260);
    }
    const val = Math.max(0, Math.min(1, sp.step(this.frameDtMs, 320, 26)));
    if (sp.settled && !open) {
      this.modalSprings.delete(key);
      return 0;
    }
    return val;
  }
  drawMenuBackdrop(ctx: WxCanvasRenderingContext2D, accent = '#5442a8'): void {
    const { backdropTop, backdropBottom, showBackdropStars, backdropGlowAlpha } = THEME.surfaces;
    if (backdropTop === backdropBottom) {
      ctx.fillStyle = backdropTop;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    } else {
      const grad = ctx.createLinearGradient(0, 0, VIRTUAL_W, VIRTUAL_H);
      grad.addColorStop(0, backdropTop);
      grad.addColorStop(1, backdropBottom);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }
    if (this.feedback.settings.quality === 'minimal' || !showBackdropStars) return;

    const now = Date.now();
    const breathe = 0.5 + 0.5 * Math.sin(now * 0.00075);
    ctx.save();
    try {
      if (backdropGlowAlpha > 0) {
        const orb = ctx.createRadialGradient(
          340 + Math.sin(now * 0.0003) * 32,
          240 + Math.cos(now * 0.00025) * 18,
          24,
          340,
          240,
          440,
        );
        orb.addColorStop(0, hexToRgba(accent, (0.12 + breathe * 0.05) * backdropGlowAlpha));
        orb.addColorStop(1, `rgba(${THEME.surfaces.edgeFadeRgb}, 0)`);
        ctx.fillStyle = orb;
        ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

        const orb2 = ctx.createRadialGradient(980, 520, 20, 980, 520, 360);
        orb2.addColorStop(0, hexToRgba('#49b6c8', (0.06 + (1 - breathe) * 0.04) * backdropGlowAlpha));
        orb2.addColorStop(1, `rgba(${THEME.surfaces.edgeFadeRgb}, 0)`);
        ctx.fillStyle = orb2;
        ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
      }

      for (let i = 0; i < MENU_STARS.length; i += 1) {
        const s = MENU_STARS[i];
        const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * s.speed + s.phase));
        const dy = Math.sin(now * 0.00045 + s.phase) * 3;
        ctx.globalAlpha = 0.18 + twinkle * 0.48;
        ctx.fillStyle = s.tint;
        ctx.beginPath();
        ctx.arc(s.x, s.y + dy, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } finally {
      ctx.restore();
    }
  }
  getPressScale(key: string, pressed: boolean): number {
    const target = pressed ? 0.94 : 1;
    if (this.feedback.settings.quality === 'minimal') {
      this.pressSprings.delete(key);
      return 1;
    }
    let sp = this.pressSprings.get(key);
    if (!sp) {
      if (!pressed) return 1;
      sp = new SpringValue(1);
      if (this.pressSprings.size > 48) this.pressSprings.clear();
      this.pressSprings.set(key, sp);
    }
    sp.target = target;
    const val = sp.step(this.frameDtMs, 380, 26);
    if (sp.settled && target === 1) {
      this.pressSprings.delete(key);
    }
    return val;
  }
  stepTabIndicator(key: string, targetX: number): number {
    if (this.feedback.settings.quality === 'minimal') {
      this.tabSprings.delete(key);
      return targetX;
    }
    let sp = this.tabSprings.get(key);
    if (!sp) {
      sp = new SpringValue(targetX);
      this.tabSprings.set(key, sp);
      return targetX;
    }
    if (sp.target !== targetX) {
      sp.target = targetX;
      this.pulseMenuMotion(240);
    }
    return sp.step(this.frameDtMs, 260, 24);
  }
  drawTopbarSheen(ctx: WxCanvasRenderingContext2D, height: number): void {
    if (this.feedback.settings.quality === 'minimal') return;
    const cycle = (Date.now() % 6400) / 6400;
    if (cycle < 0.24) {
      drawShimmerSweep(
        ctx,
        0,
        0,
        VIRTUAL_W,
        height,
        0,
        cycle / 0.24,
        THEME.surfaces.topbarSheen,
        THEME.isLight ? 0.14 : 0.06,
      );
    }
  }
  setSettingsOpen(open: boolean): void {
    if (this.settingsOpen === open) return;
    this.settingsOpen = open;
    if (open) {
      this.bgmPickerOpen = false;
      this.settingsScroll = 0;
    } else {
      this.themePickerOpen = false;
    }
    if (this.feedback.settings.quality === 'minimal') {
      this.modalSpring.snap(open ? 1 : 0);
    } else {
      this.modalSpring.target = open ? 1 : 0;
      this.pulseMenuMotion(280);
    }
  }
  setBgmPickerOpen(open: boolean): void {
    if (this.bgmPickerOpen === open) return;
    this.bgmPickerOpen = open;
    if (open) {
      if (this.settingsOpen) this.setSettingsOpen(false);
      this.bgmPickerScroll = 0;
    }
    this.pulseMenuMotion(280);
  }
  isPressed(rect: Rect): boolean { return !!this.pressedRect && !this.dragging && pointInRect(rect.x + rect.w / 2, rect.y + rect.h / 2, this.pressedRect); }
  isPressedCircle(circle: Circle): boolean {
    return !!this.pressedRect && !this.dragging && pointInHitRegion(circle.cx, circle.cy, this.pressedRect);
  }
  setTheme(id: ThemeId): void {
    const normalized = normalizeThemeId(id);
    this.themeId = normalized;
    const def = applyTheme(normalized);
    writeStorage(THEME_STORAGE_KEY, normalized);
    this.pulseMenuMotion(200);
    this.showToast(`已切换主题：${def.name}`, 1500);
  }
  cycleTheme(): void {
    const idx = THEME_ORDER.indexOf(this.themeId);
    this.setTheme(THEME_ORDER[(idx + 1) % THEME_ORDER.length]);
  }
  toggleThemePicker(): void {
    this.themePickerOpen = !this.themePickerOpen;
    this.pulseMenuMotion(200);
  }
  setClassicWheelLayout(layout: ClassicWheelLayout): void {
    this.classicWheelLayout = layout;
    writeStorage(CLASSIC_WHEEL_STORAGE_KEY, layout);
  }
  cycleClassicWheelLayout(): void {
    const idx = CLASSIC_WHEEL_ORDER.indexOf(this.classicWheelLayout);
    this.setClassicWheelLayout(CLASSIC_WHEEL_ORDER[(idx + 1) % CLASSIC_WHEEL_ORDER.length]);
  }
  setTextSize(preset: TextSizePreset): void {
    this.textSize = preset;
    setTextSizePreset(preset);
    writeStorage(TEXT_SIZE_STORAGE_KEY, preset);
  }
  cycleTextSize(): void {
    const idx = TEXT_SIZE_ORDER.indexOf(this.textSize);
    this.setTextSize(TEXT_SIZE_ORDER[(idx + 1) % TEXT_SIZE_ORDER.length]);
  }
  setLobbySettings(patch: Partial<LobbySettings>): void {
    this.lobbySettings = normalizeLobbySettings({ ...this.lobbySettings, ...patch });
    writeStorage(LOBBY_SETTINGS_STORAGE_KEY, this.lobbySettings);
  }
  cycleLobbyLayout(): void {
    const idx = LOBBY_LAYOUT_ORDER.indexOf(this.lobbySettings.layout);
    const next: LobbyLayoutMode = LOBBY_LAYOUT_ORDER[(idx + 1) % LOBBY_LAYOUT_ORDER.length];
    this.setLobbySettings({ layout: next });
  }
  cycleLobbyDensity(): void {
    const idx = LOBBY_DENSITY_ORDER.indexOf(this.lobbySettings.density);
    const next: LobbyStripDensity = LOBBY_DENSITY_ORDER[(idx + 1) % LOBBY_DENSITY_ORDER.length];
    this.setLobbySettings({ density: next });
  }
  cycleLobbySwipeMode(): void {
    const idx = LOBBY_SWIPE_ORDER.indexOf(this.lobbySettings.swipeMode);
    const next: LobbySwipeMode = LOBBY_SWIPE_ORDER[(idx + 1) % LOBBY_SWIPE_ORDER.length];
    this.setLobbySettings({ swipeMode: next });
  }
  cancelTouch(): void {
    this.clearHold(); this.held = false;
    this.captured?.onDragCancel?.(); this.captured = null; this.gesture.cancel();
    this.activeTouchId = null; this.dragging = false; this.activeScroll = null; this.pressedRect = null;
  }
  clearHits(): void { this.hitRegions.length = 0; this.scrollZones.length = 0; }

  readonly canvas: WxCanvas;
  readonly ctx: WxCanvasRenderingContext2D;
  private dpr = 1;
  private winW = VIRTUAL_W;
  private winH = VIRTUAL_H;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  safeLeft = 16;
  safeRight = 16;
  topbarRightEdge = 930;
  private hitRegions: HitRegion[] = [];
  private scrollZones: ScrollZone[] = [];
  private toastMsg = '';
  private toastStart = 0;
  private toastUntil = 0;
  private logoImg: WxImage | null = null;
  private logoReady = false;
  private imageCache = new Map<string, { img: WxImage; ready: boolean }>();

  private activeTouchId: number | null = null;
  private downX = 0;
  private downY = 0;
  private lastY = 0;
  private lastX = 0;
  private dragging = false;
  private activeScroll: ScrollZone | null = null;
  private scrollVelocity = 0;
  private lastScrollMoveAt = 0;

  constructor() {
    this.canvas = wx.createCanvas();
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法初始化微信小游戏 Canvas 2D 上下文');
    }
    this.ctx = ctx;
    const storedWheel = readStorage<unknown>(CLASSIC_WHEEL_STORAGE_KEY);
    if (typeof storedWheel === 'string' && CLASSIC_WHEEL_ORDER.includes(storedWheel as ClassicWheelLayout)) {
      this.classicWheelLayout = storedWheel as ClassicWheelLayout;
    }
    const storedTextSize = readStorage<unknown>(TEXT_SIZE_STORAGE_KEY);
    if (typeof storedTextSize === 'string' && TEXT_SIZE_ORDER.includes(storedTextSize as TextSizePreset)) {
      this.textSize = storedTextSize as TextSizePreset;
    }
    this.themeId = normalizeThemeId(readStorage<unknown>(THEME_STORAGE_KEY));
    applyTheme(this.themeId);
    this.lobbySettings = normalizeLobbySettings(readStorage<unknown>(LOBBY_SETTINGS_STORAGE_KEY));
    setTextSizePreset(this.textSize);
    Stage.activeInstance = this;
    (globalThis as Record<string, unknown>)[ACTIVE_STAGE_KEY] = this;
    this.resize();
    this.loadLogo();
    this.bindTouch();
  }

  private loadLogo(): void {
    try {
      const img = wx.createImage();
      img.onload = () => {
        this.logoReady = true;
      };
      img.src = 'assets/logo.png';
      this.logoImg = img;
    } catch {
      this.logoImg = null;
    }
  }

  drawLogo(ctx: WxCanvasRenderingContext2D, x: number, y: number, size: number): void {
    if (this.logoImg && this.logoReady) {
      ctx.save();
      roundRectPath(ctx, x, y, size, size, size * 0.24);
      ctx.clip();
      ctx.drawImage(this.logoImg, x, y, size, size);
      ctx.restore();
    } else {
      fillRoundRect(ctx, x, y, size, size, size * 0.24, PALETTE.violetDark);
      drawClippedText(ctx, '星', x + size / 2, y + size / 2, size, '#fff', `700 ${Math.round(size * 0.55)}px sans-serif`, 'center', 'middle');
    }
  }

  resize(): void {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    this.dpr = Math.min(3, Math.max(1, info.pixelRatio || 1));
    this.winW = Math.max(320, info.windowWidth || VIRTUAL_W);
    this.winH = Math.max(240, info.windowHeight || VIRTUAL_H);
    this.canvas.width = Math.round(this.winW * this.dpr);
    this.canvas.height = Math.round(this.winH * this.dpr);

    this.scale = Math.min(this.winW / VIRTUAL_W, this.winH / VIRTUAL_H);
    this.offsetX = (this.winW - VIRTUAL_W * this.scale) / 2;
    this.offsetY = (this.winH - VIRTUAL_H * this.scale) / 2;

    if (info.safeArea) {
      this.safeLeft = Math.max(14, Math.round(info.safeArea.left / this.scale));
      this.safeRight = Math.max(14, Math.round((this.winW - info.safeArea.right) / this.scale));
    }

    let nextTopRight = Math.min(VIRTUAL_W - this.safeRight, 930);
    if (wx.getMenuButtonBoundingClientRect) {
      try {
        const menu = wx.getMenuButtonBoundingClientRect();
        if (menu && menu.left > 0) {
          const menuLeftVirtual = (menu.left - this.offsetX) / this.scale;
          // Reserve space for both the capsule (··· | ⊙) and adjacent "更多游戏" pill.
          nextTopRight = Math.max(820, Math.min(VIRTUAL_W - this.safeRight, Math.round(menuLeftVirtual - 205)));
        }
      } catch {
        // Keep safe fallback.
      }
    }
    this.topbarRightEdge = nextTopRight;
  }

  getCachedImage(url?: string): WxImage | null {
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('data:image/'))) {
      return null;
    }
    const existing = this.imageCache.get(url);
    if (existing) {
      return existing.ready ? existing.img : null;
    }
    try {
      const img = wx.createImage();
      const entry = { img, ready: false };
      this.imageCache.set(url, entry);
      img.onload = () => {
        entry.ready = true;
      };
      img.src = url;
    } catch {
      // Ignore invalid image URLs.
    }
    return null;
  }

  toVirtual(clientX: number, clientY: number): { x: number; y: number } {
    return {
      x: (clientX - this.offsetX) / this.scale,
      y: (clientY - this.offsetY) / this.scale,
    };
  }

  beginFrame(): void {
    const now = Date.now();
    this.frameDtMs = Math.max(4, Math.min(50, now - this.lastFrameNow));
    this.lastFrameNow = now;
    const minimal = this.feedback.settings.quality === 'minimal';
    this.bgm.setMinimal(minimal);
    if (minimal) {
      this.modalSpring.snap(this.settingsOpen ? 1 : 0);
      this.modalSprings.clear();
      this.pressSprings.clear();
      this.tabSprings.clear();
    } else {
      this.modalSpring.target = this.settingsOpen ? 1 : 0;
      if (!this.modalSpring.settled) {
        this.modalSpring.step(this.frameDtMs, 300, 26);
      }
    }
    this.menuFeedback = false;
    this.menuBgmExpanded = false;
    this.hitRegions = [];
    this.scrollZones = [];
    this.ctx.setLineDash([]);
    this.ctx.save();
    this.ctx.scale(this.dpr, this.dpr);
    this.ctx.fillStyle = PALETTE.bgDeep;
    this.ctx.fillRect(0, 0, this.winW, this.winH);
    this.ctx.translate(this.offsetX, this.offsetY);
    this.ctx.scale(this.scale, this.scale);
  }

  endFrame(): void {
    this.renderTapRipples();
    this.renderBgmDock();
    this.battleTransition.render(this.ctx, Date.now(), this.feedback.settings.quality === 'minimal');
    this.renderBgmPicker();
    this.renderSettings();
    this.renderDialog();
    this.renderToast();
    this.ctx.restore();
  }

  private renderTapRipples(): void {
    if (this.feedback.settings.quality === 'minimal') return;
    const now = Date.now();
    const ctx = this.ctx;
    ctx.save();
    try {
      for (const r of this.tapRipples) {
        const age = now - r.start;
        if (age < 0 || age >= r.duration) continue;
        const p = age / r.duration;
        const ease = 1 - (1 - p) ** 2;
        const radius = 8 + ease * 32;
        ctx.globalAlpha = (1 - ease) * 0.42;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 2 * (1 - p * 0.5);
        ctx.beginPath();
        ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    } finally {
      ctx.restore();
    }
  }

  private renderBgmDock(): void {
    const ctx = this.ctx;
    const minimal = this.feedback.settings.quality === 'minimal';
    const enabled = this.bgm.prefs.enabled && this.bgm.prefs.volume > 0;
    const playing = this.bgm.isPlaying;
    const awaiting = enabled && !playing;
    const handleBgmLongPress = (vx: number, vy: number) => {
      this.bgm.unlock();
      this.feedback.playMenu('menu_open');
      wx.vibrateShort?.({ type: 'light', fail: () => {} });
      this.spawnTapRipple(vx, vy, PALETTE.gold);
      this.setBgmPickerOpen(true);
    };

    if (!this.menuBgmExpanded) {
      drawButton(
        this,
        ctx,
        { x: 68, y: 666, w: 48, h: 48 },
        enabled ? '♪' : '✕',
        () => {
          if (awaiting || this.bgm.wasJustUnlocked()) {
            this.bgm.unlock();
          } else {
            this.bgm.toggleEnabled();
          }
        },
        {
          fontSize: 22,
          radius: 12,
          bg: playing ? THEME.surfaces.dockActiveBg : PALETTE.bgPanel,
          border: playing ? PALETTE.goldSoft : PALETTE.border,
          color: playing ? PALETTE.gold : PALETTE.textMuted,
          menuFeedback: true,
          menuCue: 'menu_tab',
          onHold: handleBgmLongPress,
          holdMs: 450,
        },
      );
      return;
    }

    const dockRect: Rect = { x: 68, y: 666, w: 236, h: 48 };
    const pressed = this.isPressed(dockRect);
    const scale = this.getPressScale('bgm-dock', pressed);
    const holdRatio =
      pressed && this.holdStartAt > 0 && this.holdDurationMs > 0
        ? Math.max(0, Math.min(1, (Date.now() - this.holdStartAt) / this.holdDurationMs))
        : 0;
    ctx.save();
    try {
      if (scale !== 1 && !minimal) {
        ctx.translate(dockRect.x + dockRect.w / 2, dockRect.y + dockRect.h / 2);
        ctx.scale(scale, scale);
        ctx.translate(-(dockRect.x + dockRect.w / 2), -(dockRect.y + dockRect.h / 2));
      }
      fillRoundRect(
        ctx,
        dockRect.x,
        dockRect.y,
        dockRect.w,
        dockRect.h,
        24,
        playing ? THEME.surfaces.dockActiveBg : THEME.surfaces.dockBg,
      );
      strokeRoundRect(
        ctx,
        dockRect.x,
        dockRect.y,
        dockRect.w,
        dockRect.h,
        24,
        holdRatio > 0.08 ? PALETTE.gold : playing ? PALETTE.violet : awaiting ? PALETTE.goldSoft : PALETTE.border,
        holdRatio > 0.08 ? 1.8 : 1.2,
      );
      if (holdRatio > 0.05 && !minimal) {
        const barW = Math.round((dockRect.w - 36) * holdRatio);
        if (barW > 0) {
          fillRoundRect(ctx, dockRect.x + 18, dockRect.y + dockRect.h - 5, barW, 2.5, 1.25, PALETTE.gold);
        }
      }

      // 3-bar equalizer (30fps ambient) or pulsing note
      const eqX = dockRect.x + 15;
      const eqBaseY = dockRect.y + 31;
      if (playing) {
        const now = Date.now();
        for (let i = 0; i < 3; i += 1) {
          const wave = minimal ? 0.7 : 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * 0.008 + i * 1.9));
          const bh = Math.max(5, Math.round(16 * wave));
          ctx.fillStyle = PALETTE.gold;
          ctx.fillRect(eqX + i * 5, eqBaseY - bh, 3, bh);
        }
      } else {
        const pulse = awaiting && !minimal ? 0.65 + 0.35 * Math.sin(Date.now() * 0.005) : 0.85;
        ctx.save();
        try {
          ctx.globalAlpha *= pulse;
          drawClippedText(
            ctx,
            enabled ? '♪' : '✕',
            eqX + 8,
            dockRect.y + 24,
            20,
            enabled ? PALETTE.gold : PALETTE.textMuted,
            '700 18px sans-serif',
            'center',
            'middle',
          );
        } finally {
          ctx.restore();
        }
      }

      const label = !enabled
        ? '原声已静音'
        : awaiting
          ? '轻触开启星序原声'
          : this.bgm.getTrackLabel();
      drawClippedText(
        ctx,
        label,
        dockRect.x + 38,
        dockRect.y + 24,
        dockRect.w - 48,
        playing ? PALETTE.textMain : awaiting ? PALETTE.gold : PALETTE.textMuted,
        '600 16px "PingFang SC", sans-serif',
        'left',
        'middle',
      );
    } finally {
      ctx.restore();
    }

    this.addHitRegion({
      ...dockRect,
      menuFeedback: true,
      menuCue: 'menu_tab',
      holdMs: 450,
      onHold: handleBgmLongPress,
      onTap: () => {
        if (awaiting || this.bgm.wasJustUnlocked()) {
          this.bgm.unlock();
        } else {
          this.bgm.toggleEnabled();
        }
      },
    });

    drawButton(
      this,
      ctx,
      { x: 310, y: 666, w: 48, h: 48 },
      '⏭',
      () => {
        this.bgm.cycleTrack();
      },
      {
        fontSize: 19,
        radius: 24,
        bg: THEME.surfaces.dockBg,
        border: PALETTE.borderBright,
        color: PALETTE.textSub,
        menuFeedback: true,
        menuCue: 'menu_tab',
      },
    );

    const loopMode = this.bgm.prefs.loopMode;
    drawButton(
      this,
      ctx,
      { x: 364, y: 666, w: 62, h: 48 },
      this.bgm.getLoopModeShortLabel(),
      () => {
        this.bgm.cycleLoopMode();
        this.showToast(`播放模式：${this.bgm.getLoopModeLabel()}`, 1600);
      },
      {
        fontSize: 16,
        radius: 24,
        bg: loopMode === 'sequence' ? THEME.surfaces.dockBg : THEME.surfaces.dockActiveBg,
        border:
          loopMode === 'single'
            ? PALETTE.goldSoft
            : loopMode === 'shuffle'
              ? PALETTE.cyan
              : PALETTE.borderBright,
        color:
          loopMode === 'single'
            ? PALETTE.gold
            : loopMode === 'shuffle'
              ? PALETTE.cyan
              : PALETTE.textSub,
        menuFeedback: true,
        menuCue: 'menu_tab',
      },
    );
  }

  private renderBgmPicker(): void {
    const modalT = this.stepModalSpring('bgm-picker', this.bgmPickerOpen);
    if (!this.bgmPickerOpen && modalT <= 0.02) return;
    if (this.bgmPickerOpen) this.clearHits();

    const ctx = this.ctx;
    const minimal = this.feedback.settings.quality === 'minimal';
    const interactive = this.bgmPickerOpen;
    const playing = this.bgm.isPlaying;

    ctx.save();
    try {
      ctx.globalAlpha = modalT;
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
      if (interactive) {
        this.addHitRegion({
          x: 0,
          y: 0,
          w: 1280,
          h: 720,
          menuFeedback: true,
          menuCue: 'menu_close',
          onTap: () => { this.setBgmPickerOpen(false); },
        });
      }

      const panel: Rect = { x: 320, y: 54, w: 640, h: 612 };
      const scale = minimal ? 1 : 0.94 + 0.06 * modalT;
      if (scale !== 1) {
        ctx.translate(panel.x + panel.w / 2, panel.y + panel.h / 2);
        ctx.scale(scale, scale);
        ctx.translate(-(panel.x + panel.w / 2), -(panel.y + panel.h / 2));
      }

      drawGlassPanel(ctx, panel, { radius: 18, fill: THEME.surfaces.glassFillSolid, border: PALETTE.borderBright });
      if (interactive) {
        this.addHitRegion({ x: panel.x, y: panel.y, w: panel.w, h: panel.h, onTap: () => {} });
      }

      drawClippedText(
        ctx,
        '星序原声 · 选择背景音乐',
        panel.x + 28,
        panel.y + 36,
        320,
        PALETTE.gold,
        '700 22px "PingFang SC", sans-serif',
      );

      // Top-right mode controls: playback loop mode + auto-scene toggle
      const loopMode = this.bgm.prefs.loopMode;
      drawButton(
        this,
        ctx,
        { x: panel.x + panel.w - 252, y: panel.y + 18, w: 112, h: 34 },
        this.bgm.getLoopModeLabel(),
        () => {
          this.bgm.cycleLoopMode();
          this.showToast(`播放模式：${this.bgm.getLoopModeLabel()}`, 1500);
        },
        {
          fontSize: 15,
          radius: 17,
          bg: loopMode === 'sequence' ? PALETTE.bgCard : THEME.surfaces.dockActiveBg,
          border:
            loopMode === 'single'
              ? PALETTE.goldSoft
              : loopMode === 'shuffle'
                ? PALETTE.cyan
                : PALETTE.borderBright,
          color:
            loopMode === 'single'
              ? PALETTE.gold
              : loopMode === 'shuffle'
                ? PALETTE.cyan
                : PALETTE.textSub,
          menuFeedback: true,
          menuCue: 'menu_tab',
          disabled: !interactive,
        },
      );

      const isAuto = this.bgm.prefs.mode === 'auto';
      drawButton(
        this,
        ctx,
        { x: panel.x + panel.w - 130, y: panel.y + 18, w: 106, h: 34 },
        isAuto ? '自动场景' : '恢复自动',
        () => {
          if (isAuto) {
            this.bgm.setMode('manual');
            this.showToast('已固定当前曲目', 1400);
          } else {
            this.bgm.setAutoMode();
            this.showToast(`已恢复自动场景：${this.bgm.getTrackLabel()}`, 1600);
          }
        },
        {
          fontSize: 15,
          radius: 17,
          bg: isAuto ? THEME.surfaces.dockActiveBg : PALETTE.bgCard,
          border: isAuto ? PALETTE.violet : PALETTE.borderBright,
          color: isAuto ? PALETTE.gold : PALETTE.textSub,
          menuFeedback: true,
          menuCue: 'menu_tab',
          disabled: !interactive,
        },
      );

      // Scrollable BGM track list
      const listRect: Rect = { x: panel.x + 24, y: panel.y + 68, w: panel.w - 48, h: 462 };
      const rowH = 68;
      const rowGap = 8;
      const rowPitch = rowH + rowGap;
      const contentHeight = Math.max(0, BGM_TRACKS.length * rowPitch - rowGap);
      const maxScroll = Math.max(0, contentHeight - listRect.h);
      this.bgmPickerScroll = Math.max(0, Math.min(maxScroll, this.bgmPickerScroll));

      if (interactive && maxScroll > 0) {
        this.addScrollZone({
          ...listRect,
          key: 'bgm-picker-tracks',
          axis: 'y',
          contentHeight,
          getOffset: () => this.bgmPickerScroll,
          onScroll: (next) => { this.bgmPickerScroll = next; },
        });
      }

      ctx.save();
      try {
        ctx.beginPath();
        ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
        ctx.clip();

        BGM_TRACKS.forEach((track, i) => {
          const ry = listRect.y + i * rowPitch - this.bgmPickerScroll;
          if (ry + rowH < listRect.y || ry > listRect.y + listRect.h) return;

          const rowRect: Rect = { x: listRect.x, y: ry, w: listRect.w - (maxScroll > 0 ? 12 : 0), h: rowH };
          const selected = this.bgm.activeTrackId === track.id;
          const rowInteractive =
            interactive && ry >= listRect.y - 4 && ry + rowH <= listRect.y + listRect.h + 4;

          fillRoundRect(
            ctx,
            rowRect.x,
            rowRect.y,
            rowRect.w,
            rowRect.h,
            12,
            selected ? THEME.surfaces.dockActiveBg : PALETTE.bgCard,
          );
          strokeRoundRect(
            ctx,
            rowRect.x,
            rowRect.y,
            rowRect.w,
            rowRect.h,
            12,
            selected ? PALETTE.gold : PALETTE.border,
            selected ? 1.6 : 1,
          );

          drawClippedText(
            ctx,
            selected ? '♪' : String(i + 1),
            rowRect.x + 26,
            rowRect.y + rowRect.h / 2,
            28,
            selected ? PALETTE.gold : PALETTE.textMuted,
            selected ? '700 20px sans-serif' : '600 16px sans-serif',
            'center',
            'middle',
          );

          drawClippedText(
            ctx,
            track.albumTrack,
            rowRect.x + 52,
            rowRect.y + 24,
            rowRect.w - 154,
            selected ? PALETTE.gold : PALETTE.textMain,
            '700 18px "PingFang SC", sans-serif',
            'left',
            'middle',
          );

          drawClippedText(
            ctx,
            track.style,
            rowRect.x + 52,
            rowRect.y + 48,
            rowRect.w - 154,
            PALETTE.textMuted,
            '14px "PingFang SC", sans-serif',
            'left',
            'middle',
          );

          const badgeText = selected ? (playing ? '播放中' : '当前') : '切换';
          drawClippedText(
            ctx,
            badgeText,
            rowRect.x + rowRect.w - 18,
            rowRect.y + rowRect.h / 2,
            76,
            selected ? PALETTE.gold : PALETTE.textSub,
            '600 15px "PingFang SC", sans-serif',
            'right',
            'middle',
          );

          if (rowInteractive) {
            this.addHitRegion({
              ...rowRect,
              menuFeedback: true,
              menuCue: 'menu_tab',
              onTap: () => {
                this.bgm.selectTrack(track.id);
                this.showToast(`已切换 BGM：${track.title}`, 1800);
              },
            });
          }
        });
      } finally {
        ctx.restore();
      }

      if (maxScroll > 0) {
        const trackX = listRect.x + listRect.w - 6;
        const trackY = listRect.y + 4;
        const trackH = listRect.h - 8;
        const thumbH = Math.max(40, Math.round((listRect.h / contentHeight) * trackH));
        const thumbY = trackY + Math.round((this.bgmPickerScroll / maxScroll) * (trackH - thumbH));
        fillRoundRect(ctx, trackX, trackY, 4, trackH, 2, THEME.surfaces.scrollTrack);
        fillRoundRect(ctx, trackX, thumbY, 4, thumbH, 2, PALETTE.violet);
      }

      // Bottom footer actions
      const footerY = panel.y + panel.h - 62;
      drawButton(
        this,
        ctx,
        { x: panel.x + 24, y: footerY, w: 184, h: 42 },
        this.bgm.prefs.enabled ? '背景音乐：开启' : '背景音乐：静音',
        () => { this.bgm.toggleEnabled(); },
        {
          fontSize: 16,
          radius: 12,
          bg: PALETTE.bgCard,
          border: this.bgm.prefs.enabled ? PALETTE.violet : PALETTE.borderBright,
          color: this.bgm.prefs.enabled ? PALETTE.textMain : PALETTE.textMuted,
          menuFeedback: true,
          menuCue: 'menu_tab',
          disabled: !interactive,
        },
      );

      drawButton(
        this,
        ctx,
        { x: panel.x + panel.w - 156, y: footerY, w: 132, h: 42 },
        '完成',
        () => { this.setBgmPickerOpen(false); },
        {
          fontSize: 18,
          radius: 12,
          bg: PALETTE.violetDark,
          border: PALETTE.gold,
          color: THEME.surfaces.onAccent,
          menuFeedback: true,
          menuCue: 'menu_close',
          disabled: !interactive,
        },
      );
    } finally {
      ctx.restore();
    }
  }

  addHitRegion(region: HitRegion): void {
    if (this.settingsOpen || this.bgmPickerOpen || this.menuFeedback) region.menuFeedback = true;
    this.hitRegions.push(region);
  }

  addScrollZone(zone: ScrollZone): void {
    this.scrollZones.push(zone);
  }

  showToast(message: string, durationMs = 2600): void {
    const now = Date.now();
    this.toastMsg = message;
    this.toastStart = now;
    this.toastUntil = now + durationMs;
  }

  private renderToast(): void {
    const now = Date.now();
    if (!this.toastMsg || now > this.toastUntil) return;
    const text = this.toastMsg;
    const ctx = this.ctx;
    const minimal = this.feedback.settings.quality === 'minimal';
    const enterT = minimal ? 1 : Math.max(0, Math.min(1, (now - this.toastStart) / 180));
    const exitT = minimal ? 0 : Math.max(0, Math.min(1, (now - (this.toastUntil - 240)) / 240));
    const easeEnter = 1 - (1 - enterT) ** 3;
    const alpha = Math.min(1, easeEnter * (1 - exitT));
    const slideY = minimal ? 0 : (1 - easeEnter) * -14 - exitT * 10;
    const scale = minimal ? 1 : 0.94 + easeEnter * 0.06;

    ctx.save();
    ctx.globalAlpha = alpha;
    const toastFont = '600 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.font = resolveFontString(toastFont);
    const w = Math.min(860, Math.max(240, ctx.measureText(text).width + 52));
    const h = 50;
    const cx = VIRTUAL_W / 2;
    const y = 74 + slideY;
    if (scale !== 1) {
      ctx.translate(cx, y + h / 2);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -(y + h / 2));
    }
    const x = cx - w / 2;
    fillRoundRect(ctx, x, y, w, h, 25, THEME.surfaces.toastBg);
    strokeRoundRect(ctx, x, y, w, h, 25, PALETTE.gold, 1.5);
    drawClippedText(ctx, text, cx, y + h / 2, w - 28, PALETTE.gold, toastFont, 'center', 'middle');
    ctx.restore();
  }

  private renderSettings(): void {
    const ctx = this.ctx;
    drawButton(
      this,
      ctx,
      { x: 8, y: 666, w: 52, h: 48 },
      '⚙',
      () => {
        this.cancelTouch();
        this.setSettingsOpen(!this.settingsOpen);
      },
      {
        fontSize: 28,
        radius: 12,
        border: PALETTE.borderBright,
        menuFeedback: true,
        menuCue: this.settingsOpen ? 'menu_close' : 'menu_open',
      },
    );
    const modalT = this.feedback.settings.quality === 'minimal'
      ? (this.settingsOpen ? 1 : 0)
      : Math.max(0, Math.min(1, this.modalSpring.value));
    if (!this.settingsOpen && modalT <= 0.02) return;
    if (this.settingsOpen) this.clearHits();

    ctx.save();
    try {
      ctx.globalAlpha = modalT;
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
      if (this.settingsOpen) {
        this.addHitRegion({
          x: 0,
          y: 0,
          w: 1280,
          h: 720,
          menuFeedback: true,
          menuCue: 'menu_close',
          onTap: () => { this.setSettingsOpen(false); },
        });
      }
      const panel = { x: 336, y: 20, w: 608, h: 680 };
      const scale = this.feedback.settings.quality === 'minimal' ? 1 : 0.94 + 0.06 * modalT;
      if (scale !== 1) {
        ctx.translate(panel.x + panel.w / 2, panel.y + panel.h / 2);
        ctx.scale(scale, scale);
        ctx.translate(-(panel.x + panel.w / 2), -(panel.y + panel.h / 2));
      }
      drawGlassPanel(ctx, panel, { radius: 18, fill: THEME.surfaces.glassFillSolid, border: PALETTE.borderBright });
      if (this.settingsOpen) {
        this.addHitRegion({ x: panel.x, y: panel.y, w: panel.w, h: panel.h, onTap: () => {} });
      }
      drawClippedText(ctx, '显示、动效与主页设置', 368, 52, 420, PALETTE.gold, '700 24px "PingFang SC", sans-serif');
      drawClippedText(ctx, '↕ 可上下滑动', 912, 52, 140, PALETTE.textMuted, '15px "PingFang SC", sans-serif', 'right', 'middle');
      const settings = this.feedback.settings;
      const currentTheme = getThemeDefinition(this.themeId);
      const rows: [string, string, () => void, string?, boolean?][] = [
        [
          '主题切换',
          `${currentTheme.name} ${this.themePickerOpen ? '▴' : '▾'}`,
          () => { this.toggleThemePicker(); },
          PALETTE.gold,
          true,
        ],
        ['文字字号', TEXT_SIZE_LABELS[this.textSize], () => { this.cycleTextSize(); }, PALETTE.gold],
        ['主页样式', LOBBY_LAYOUT_LABELS[this.lobbySettings.layout], () => { this.cycleLobbyLayout(); }, PALETTE.cyan],
        ['竖条宽度', LOBBY_DENSITY_LABELS[this.lobbySettings.density], () => { this.cycleLobbyDensity(); }, PALETTE.violet],
        ['滑动手感', LOBBY_SWIPE_LABELS[this.lobbySettings.swipeMode], () => { this.cycleLobbySwipeMode(); }, PALETTE.violet],
        ['动效品质', { standard: '标准', smooth: '流畅', minimal: '极简' }[settings.quality], () => {
          settings.quality = settings.quality === 'standard' ? 'smooth' : settings.quality === 'smooth' ? 'minimal' : 'standard';
          this.feedback.save();
        }],
        ['音效', settings.sound ? '开启' : '关闭', () => { settings.sound = !settings.sound; this.feedback.save(); }],
        ['音量', `${Math.round(settings.volume * 100)}%`, () => { settings.volume = settings.volume >= 1 ? 0 : Math.min(1, Math.round((settings.volume + 0.15) * 100) / 100); this.feedback.save(); }],
        ['背景音乐', this.bgm.prefs.enabled ? '开启' : '关闭', () => { this.bgm.toggleEnabled(); }],
        ['背景曲目', this.bgm.getTrackLabel(), () => { this.bgm.cycleTrack(); }],
        ['播放模式', this.bgm.getLoopModeLabel(), () => { this.bgm.cycleLoopMode(); }],
        ['音乐音量', `${Math.round(this.bgm.prefs.volume * 100)}%`, () => { this.bgm.stepVolume(); }],
        ['关键时刻轻震', settings.vibration ? '开启' : '关闭', () => { settings.vibration = !settings.vibration; this.feedback.save(); }],
        ['棋盘轻震', settings.shake ? '开启' : '关闭', () => { settings.shake = !settings.shake; this.feedback.save(); }],
        ['震屏幅度', settings.shake ? this.feedback.getShakeScaleLabel() : '已关闭（点此开启）', () => {
          if (!settings.shake) {
            settings.shake = true;
            this.feedback.save();
          } else {
            this.feedback.cycleShakeScale();
          }
        }, settings.shake ? PALETTE.gold : PALETTE.textMuted],
        ['高光闪光', settings.flash ? '开启' : '关闭', () => { settings.flash = !settings.flash; this.feedback.save(); }],
        ['经典招式盘', CLASSIC_WHEEL_LABELS[this.classicWheelLayout], () => { this.cycleClassicWheelLayout(); }],
      ];
      const listRect = { x: 356, y: 78, w: 572, h: 528 };
      const rowPitch = 44;
      const pickerBoxH = 144;
      const pickerExtraH = this.themePickerOpen ? pickerBoxH + 12 : 0;
      const contentHeight = rows.length * rowPitch + pickerExtraH;
      const maxScroll = Math.max(0, contentHeight - listRect.h);
      this.settingsScroll = Math.max(0, Math.min(maxScroll, this.settingsScroll));
      if (this.settingsOpen && maxScroll > 0) {
        this.addScrollZone({
          ...listRect,
          key: 'settings-rows',
          axis: 'y',
          contentHeight,
          getOffset: () => this.settingsScroll,
          onScroll: next => { this.settingsScroll = next; },
        });
      }
      ctx.save();
      try {
        ctx.beginPath();
        ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
        ctx.clip();
        rows.forEach(([label, value, change, accent, isThemeRow], i) => {
          const extraOffset = i > 0 ? pickerExtraH : 0;
          const ry = listRect.y + 24 + i * rowPitch + extraOffset - this.settingsScroll;
          const btnY = ry - 18;
          const btnH = 36;
          if (btnY + btnH >= listRect.y && btnY <= listRect.y + listRect.h) {
            const fullyInteractive = this.settingsOpen && btnY >= listRect.y - 4 && btnY + btnH <= listRect.y + listRect.h + 4;
            drawClippedText(ctx, label, 368, ry, 280, PALETTE.textMain, '19px "PingFang SC", sans-serif');
            drawButton(this, ctx, { x: 672, y: btnY, w: 236, h: btnH }, value, change, {
              fontSize: 17,
              border: accent ?? undefined,
              color: accent ?? undefined,
              active: isThemeRow ? this.themePickerOpen : false,
              menuFeedback: true,
              menuCue: 'menu_tab',
              disabled: !fullyInteractive,
            });
            if (isThemeRow) {
              const dotCx = 689;
              const dotCy = ry;
              ctx.beginPath();
              ctx.arc(dotCx, dotCy, 7, 0, Math.PI * 2);
              ctx.fillStyle = currentTheme.swatch;
              ctx.fill();
              ctx.lineWidth = 1.6;
              ctx.strokeStyle = currentTheme.swatchAccent;
              ctx.stroke();
            }
          }

          if (isThemeRow && this.themePickerOpen) {
            const pickerY = ry + 26;
            const pickerRect: Rect = { x: 364, y: pickerY, w: 546, h: pickerBoxH };
            if (pickerRect.y + pickerRect.h >= listRect.y && pickerRect.y <= listRect.y + listRect.h) {
              fillRoundRect(ctx, pickerRect.x, pickerRect.y, pickerRect.w, pickerRect.h, 12, THEME.surfaces.glassFillMuted);
              strokeRoundRect(ctx, pickerRect.x, pickerRect.y, pickerRect.w, pickerRect.h, 12, PALETTE.border, 1.2);

              const cols = 4;
              const padX = 12;
              const padY = 12;
              const gapX = 10;
              const gapY = 10;
              const cardW = Math.floor((pickerRect.w - padX * 2 - gapX * (cols - 1)) / cols);
              const cardH = 55;

              THEME_ORDER.forEach((tid, ti) => {
                const def = getThemeDefinition(tid);
                const col = ti % cols;
                const row = Math.floor(ti / cols);
                const cx = pickerRect.x + padX + col * (cardW + gapX);
                const cy = pickerRect.y + padY + row * (cardH + gapY);
                const selected = tid === this.themeId;
                const cardRect: Rect = { x: cx, y: cy, w: cardW, h: cardH };
                const cardInteractive =
                  this.settingsOpen &&
                  cardRect.y >= listRect.y - 4 &&
                  cardRect.y + cardRect.h <= listRect.y + listRect.h + 4;

                fillRoundRect(
                  ctx,
                  cx,
                  cy,
                  cardW,
                  cardH,
                  10,
                  selected ? hexToRgba(PALETTE.gold, THEME.isLight ? 0.16 : 0.18) : PALETTE.bgCard,
                );
                strokeRoundRect(
                  ctx,
                  cx,
                  cy,
                  cardW,
                  cardH,
                  10,
                  selected ? PALETTE.gold : PALETTE.border,
                  selected ? 2 : 1.1,
                );

                // Dual-tone theme swatch preview badge
                const swX = cx + 9;
                const swY = cy + 12;
                const swSize = 31;
                fillRoundRect(ctx, swX, swY, swSize, swSize, 8, def.swatch);
                fillRoundRect(ctx, swX + 4, swY + swSize - 11, swSize - 8, 7, 3, def.swatchSecondary);
                ctx.beginPath();
                ctx.arc(swX + swSize - 7, swY + 8, 4, 0, Math.PI * 2);
                ctx.fillStyle = def.swatchAccent;
                ctx.fill();
                strokeRoundRect(
                  ctx,
                  swX,
                  swY,
                  swSize,
                  swSize,
                  8,
                  def.isLight ? 'rgba(30, 36, 54, 0.24)' : 'rgba(255, 255, 255, 0.24)',
                  1.1,
                );

                drawClippedText(
                  ctx,
                  def.shortName,
                  swX + swSize + 8,
                  selected ? cy + 21 : cy + cardH / 2,
                  cardW - swSize - 20,
                  selected ? PALETTE.gold : PALETTE.textMain,
                  '700 15px "PingFang SC", sans-serif',
                  'left',
                  'middle',
                );
                if (selected) {
                  drawClippedText(
                    ctx,
                    '✓ 当前',
                    swX + swSize + 8,
                    cy + 39,
                    cardW - swSize - 20,
                    PALETTE.goldSoft,
                    '600 12px "PingFang SC", sans-serif',
                    'left',
                    'middle',
                  );
                }

                if (cardInteractive) {
                  this.addHitRegion({
                    ...cardRect,
                    menuFeedback: true,
                    menuCue: 'menu_tab',
                    onTap: () => {
                      this.setTheme(tid);
                    },
                  });
                }
              });
            }
          }
        });
      } finally {
        ctx.restore();
      }
      if (maxScroll > 0) {
        const trackX = 924;
        const trackY = listRect.y + 4;
        const trackH = listRect.h - 8;
        const thumbH = Math.max(40, Math.round((listRect.h / contentHeight) * trackH));
        const thumbY = trackY + Math.round((this.settingsScroll / maxScroll) * (trackH - thumbH));
        fillRoundRect(ctx, trackX, trackY, 4, trackH, 2, THEME.surfaces.scrollTrack);
        fillRoundRect(ctx, trackX, thumbY, 4, thumbH, 2, PALETTE.violet);
      }
      drawButton(
        this,
        ctx,
        { x: 368, y: 636, w: 544, h: 46 },
        '完成',
        () => { this.setSettingsOpen(false); },
        { bg: PALETTE.violetDark, border: PALETTE.gold, color: THEME.surfaces.onAccent, fontSize: 20, menuFeedback: true, menuCue: 'menu_close', disabled: !this.settingsOpen },
      );
    } finally {
      ctx.restore();
    }
  }

  get hasOpenDialog(): boolean {
    return this.activeDialog !== null;
  }

  confirm(
    title: string,
    content: string,
    opts: ConfirmDialogOptions = {},
  ): Promise<boolean> {
    this.dismissDialog();
    this.cancelTouch();
    this.feedback.playMenu('menu_open');
    this.pulseMenuMotion(260);
    const token = ++this.dialogToken;
    return new Promise<boolean>(resolve => {
      this.activeDialog = {
        kind: 'confirm',
        token,
        title,
        content,
        confirmText: opts.confirmText ?? '确认',
        cancelText: opts.cancelText ?? '取消',
        tone: opts.tone ?? 'default',
        resolve,
      };
    });
  }

  prompt(
    title: string,
    placeholder: string,
    initialValue = '',
    opts: PromptDialogOptions = {},
  ): Promise<string | null> {
    this.dismissDialog();
    this.cancelTouch();
    this.feedback.playMenu('menu_open');
    this.pulseMenuMotion(260);
    const token = ++this.dialogToken;
    const maxLength = Math.max(1, opts.maxLength ?? 64);
    const initVal = String(initialValue ?? '').slice(0, maxLength);
    return new Promise<string | null>(resolve => {
      this.activeDialog = {
        kind: 'prompt',
        token,
        title,
        placeholder,
        value: initVal,
        confirmText: opts.confirmText ?? '确认',
        cancelText: opts.cancelText ?? '取消',
        maxLength,
        password: Boolean(opts.password),
        revealPassword: false,
        tone: opts.tone ?? 'default',
        keyboardVisible: false,
        resolve,
      };
      this.bindKeyboardListeners();
      this.scheduleShowKeyboard(token);
    });
  }

  setDialogInput(value: string): void {
    if (this.activeDialog?.kind !== 'prompt') return;
    const next = String(value ?? '').slice(0, this.activeDialog.maxLength);
    this.activeDialog.value = next;
    if (this.activeDialog.keyboardVisible) {
      try {
        wx.updateKeyboard?.({ value: next });
      } catch {
        // Ignore if native keyboard is already closed.
      }
    }
  }

  dismissDialog(): void {
    this.finishDialog(false, true);
  }

  private clearKeyboardTimer(): void {
    if (this.keyboardTimer !== null) {
      clearTimeout(this.keyboardTimer);
      this.keyboardTimer = null;
    }
  }

  private readonly onKbInput = (res: { value: string }): void => {
    if (this.activeDialog?.kind !== 'prompt') return;
    this.activeDialog.value = String(res?.value ?? '').slice(0, this.activeDialog.maxLength);
  };

  private readonly onKbConfirm = (res: { value: string }): void => {
    if (this.activeDialog?.kind !== 'prompt') return;
    if (typeof res?.value === 'string') {
      this.activeDialog.value = res.value.slice(0, this.activeDialog.maxLength);
    }
    this.finishDialog(true, false);
  };

  private readonly onKbComplete = (res: { value: string }): void => {
    if (this.activeDialog?.kind !== 'prompt') return;
    if (typeof res?.value === 'string') {
      this.activeDialog.value = res.value.slice(0, this.activeDialog.maxLength);
    }
    this.activeDialog.keyboardVisible = false;
    this.lastKeyboardHideAt = Date.now();
  };

  private bindKeyboardListeners(): void {
    if (this.kbListenersBound) return;
    this.kbListenersBound = true;
    wx.onKeyboardInput?.(this.onKbInput);
    wx.onKeyboardConfirm?.(this.onKbConfirm);
    wx.onKeyboardComplete?.(this.onKbComplete);
  }

  private unbindKeyboardListeners(): void {
    if (!this.kbListenersBound) return;
    this.kbListenersBound = false;
    wx.offKeyboardInput?.(this.onKbInput);
    wx.offKeyboardConfirm?.(this.onKbConfirm);
    wx.offKeyboardComplete?.(this.onKbComplete);
  }

  private openKeyboardNow(token: number): void {
    const dialog = this.activeDialog;
    if (!dialog || dialog.kind !== 'prompt' || dialog.token !== token) return;
    if (typeof wx.showKeyboard !== 'function') return;
    dialog.keyboardVisible = true;
    try {
      wx.showKeyboard({
        defaultValue: dialog.value,
        maxLength: dialog.maxLength,
        multiple: false,
        confirmHold: false,
        confirmType: 'done',
        fail: () => {
          if (this.activeDialog === dialog) {
            dialog.keyboardVisible = false;
          }
        },
      });
    } catch {
      dialog.keyboardVisible = false;
    }
  }

  private scheduleShowKeyboard(token: number): void {
    this.clearKeyboardTimer();
    const elapsedSinceHide = Date.now() - this.lastKeyboardHideAt;
    if (elapsedSinceHide < 120) {
      this.keyboardTimer = setTimeout(() => {
        this.keyboardTimer = null;
        this.openKeyboardNow(token);
      }, 50) as unknown as number;
    } else {
      this.openKeyboardNow(token);
    }
  }

  private finishDialog(confirmed: boolean, silent = false): void {
    const current = this.activeDialog;
    if (!current) return;
    this.activeDialog = null;
    this.lastDialogSnapshot = current;
    this.clearKeyboardTimer();
    this.unbindKeyboardListeners();
    if (current.kind === 'prompt' && current.keyboardVisible) {
      current.keyboardVisible = false;
      this.lastKeyboardHideAt = Date.now();
      try {
        wx.hideKeyboard?.();
      } catch {
        // Ignore hideKeyboard failures on unsupported platforms.
      }
    }
    if (!silent) {
      this.pulseMenuMotion(220);
    }
    if (current.kind === 'confirm') {
      current.resolve(confirmed);
    } else {
      current.resolve(confirmed ? current.value.trim() : null);
    }
  }

  private measureWrappedLineCount(
    ctx: WxCanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    font: string,
    maxLines: number,
  ): number {
    ctx.font = resolveFontString(font);
    const paragraphs = String(text || '').split('\n');
    let lines = 0;
    for (const para of paragraphs) {
      let line = '';
      for (let i = 0; i < para.length; i += 1) {
        const ch = para[i];
        const test = line + ch;
        if (ctx.measureText(test).width > maxWidth && line.length > 0) {
          lines += 1;
          if (lines >= maxLines) return maxLines;
          line = ch;
        } else {
          line = test;
        }
      }
      if (line.length > 0 || para.length === 0) {
        lines += 1;
        if (lines >= maxLines) return maxLines;
      }
    }
    return Math.max(1, lines);
  }

  private renderDialog(): void {
    const modalT = this.stepModalSpring('stage-dialog', Boolean(this.activeDialog));
    if (!this.activeDialog && modalT <= 0.02) {
      this.lastDialogSnapshot = null;
      return;
    }
    const dialog = this.activeDialog ?? this.lastDialogSnapshot;
    if (!dialog) return;

    const ctx = this.ctx;
    const interactive = Boolean(this.activeDialog);
    const minimal = this.feedback.settings.quality === 'minimal';
    if (interactive) this.clearHits();

    const toneStyle =
      dialog.tone === 'danger'
        ? {
            accent: PALETTE.rose,
            confirmBg: '#7b2240',
            confirmBorder: PALETTE.rose,
            icon: '!',
            iconBg: 'rgba(241, 108, 141, 0.16)',
          }
        : dialog.tone === 'warning'
          ? {
              accent: PALETTE.gold,
              confirmBg: '#6c4b14',
              confirmBorder: PALETTE.gold,
              icon: '!',
              iconBg: 'rgba(244, 200, 106, 0.16)',
            }
          : {
              accent: PALETTE.violet,
              confirmBg: PALETTE.violetDark,
              confirmBorder: PALETTE.gold,
              icon: dialog.kind === 'prompt' ? '✎' : '✦',
              iconBg: 'rgba(156, 134, 236, 0.18)',
            };

    ctx.save();
    try {
      ctx.globalAlpha *= modalT;
      fillRoundRect(ctx, 0, 0, VIRTUAL_W, VIRTUAL_H, 0, THEME.surfaces.scrim);
      if (interactive) {
        this.addHitRegion({
          x: 0,
          y: 0,
          w: VIRTUAL_W,
          h: VIRTUAL_H,
          menuFeedback: true,
          menuCue: 'menu_close',
          onTap: () => {
            this.finishDialog(false, false);
          },
        });
      }

      const bodyFont = '19px "PingFang SC", "Microsoft YaHei", sans-serif';
      const lineH = Math.max(22, Math.round(28 + getTextSizeDelta() * 1.25));
      let panel: Rect;
      if (dialog.kind === 'confirm') {
        const w = 568;
        const lines = this.measureWrappedLineCount(ctx, dialog.content, w - 60, bodyFont, 6);
        const h = Math.max(242, Math.min(390, 174 + lines * lineH));
        panel = { x: (VIRTUAL_W - w) / 2, y: (VIRTUAL_H - h) / 2, w, h };
      } else {
        const w = 620;
        const h = 264;
        // Keep input dialog in the upper half so mobile soft keyboards never cover it.
        panel = { x: (VIRTUAL_W - w) / 2, y: 96, w, h };
      }

      const scale = minimal ? 1 : 0.95 + 0.05 * modalT;
      const slideY = minimal ? 0 : (1 - modalT) * 10;
      if (scale !== 1 || slideY !== 0) {
        ctx.translate(panel.x + panel.w / 2, panel.y + panel.h / 2 + slideY);
        ctx.scale(scale, scale);
        ctx.translate(-(panel.x + panel.w / 2), -(panel.y + panel.h / 2));
      }

      drawGlassPanel(ctx, panel, {
        radius: 18,
        fill: THEME.surfaces.glassFillSolid,
        border: hexToRgba(toneStyle.accent, 0.72),
        topGlow: hexToRgba(toneStyle.accent, 0.28),
      });

      // Subtle top radial accent glow inside the card
      ctx.save();
      try {
        roundRectPath(ctx, panel.x + 1, panel.y + 1, panel.w - 2, panel.h - 2, 17);
        ctx.clip();
        const wash = ctx.createLinearGradient(panel.x, panel.y, panel.x, panel.y + 72);
        wash.addColorStop(0, hexToRgba(toneStyle.accent, 0.14));
        wash.addColorStop(1, `rgba(${THEME.surfaces.edgeFadeRgb}, 0)`);
        ctx.fillStyle = wash;
        ctx.fillRect(panel.x, panel.y, panel.w, 72);
      } finally {
        ctx.restore();
      }

      if (interactive) {
        this.addHitRegion({ x: panel.x, y: panel.y, w: panel.w, h: panel.h, onTap: () => {} });
      }

      // Header icon badge + title + close button
      const badgeCx = panel.x + 44;
      const badgeCy = panel.y + 42;
      ctx.beginPath();
      ctx.arc(badgeCx, badgeCy, 17, 0, Math.PI * 2);
      ctx.fillStyle = toneStyle.iconBg;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = hexToRgba(toneStyle.accent, 0.78);
      ctx.stroke();
      drawClippedText(
        ctx,
        toneStyle.icon,
        badgeCx,
        badgeCy + 0.5,
        24,
        toneStyle.accent,
        '700 18px "PingFang SC", sans-serif',
        'center',
        'middle',
      );

      drawClippedText(
        ctx,
        dialog.title,
        panel.x + 72,
        panel.y + 42,
        panel.w - 134,
        PALETTE.textMain,
        '700 22px "PingFang SC", "Microsoft YaHei", sans-serif',
        'left',
        'middle',
      );

      drawButton(
        this,
        ctx,
        { x: panel.x + panel.w - 54, y: panel.y + 22, w: 36, h: 36 },
        '✕',
        () => {
          this.finishDialog(false, false);
        },
        {
          radius: 10,
          fontSize: 17,
          bg: THEME.surfaces.subButtonBg,
          border: PALETTE.border,
          color: PALETTE.textSub,
          disabled: !interactive,
          menuFeedback: true,
          menuCue: 'menu_close',
        },
      );

      // Divider
      ctx.fillStyle = THEME.surfaces.divider;
      ctx.fillRect(panel.x + 26, panel.y + 72, panel.w - 52, 1);

      if (dialog.kind === 'confirm') {
        drawWrappedText(
          ctx,
          dialog.content,
          panel.x + 30,
          panel.y + 92,
          panel.w - 60,
          28,
          PALETTE.textSub,
          bodyFont,
          6,
        );

        const btnY = panel.y + panel.h - 68;
        const confirmW = 152;
        const cancelW = 132;
        const confirmX = panel.x + panel.w - 30 - confirmW;
        const cancelX = confirmX - 14 - cancelW;

        drawButton(
          this,
          ctx,
          { x: cancelX, y: btnY, w: cancelW, h: 46 },
          dialog.cancelText,
          () => {
            this.finishDialog(false, false);
          },
          {
            radius: 12,
            fontSize: 18,
            bg: PALETTE.bgCard,
            border: PALETTE.borderBright,
            color: PALETTE.textSub,
            disabled: !interactive,
            menuFeedback: true,
            menuCue: 'menu_close',
          },
        );

        drawButton(
          this,
          ctx,
          { x: confirmX, y: btnY, w: confirmW, h: 46 },
          dialog.confirmText,
          () => {
            this.finishDialog(true, false);
          },
          {
            radius: 12,
            fontSize: 18,
            bg: toneStyle.confirmBg,
            border: toneStyle.confirmBorder,
            color: '#ffffff',
            disabled: !interactive,
            menuFeedback: true,
            menuCue: 'menu_tab',
          },
        );
      } else {
        // Helper subtitle so the format hint remains visible while typing
        drawClippedText(
          ctx,
          dialog.placeholder || '请输入内容',
          panel.x + 30,
          panel.y + 92,
          panel.w - 60,
          PALETTE.textMuted,
          '15px "PingFang SC", "Microsoft YaHei", sans-serif',
          'left',
          'middle',
        );

        const inputRect: Rect = { x: panel.x + 30, y: panel.y + 112, w: panel.w - 60, h: 56 };
        if (dialog.keyboardVisible) {
          strokeRoundRect(
            ctx,
            inputRect.x - 2,
            inputRect.y - 2,
            inputRect.w + 4,
            inputRect.h + 4,
            14,
            hexToRgba(PALETTE.gold, 0.26),
            3,
          );
        }
        fillRoundRect(ctx, inputRect.x, inputRect.y, inputRect.w, inputRect.h, 12, PALETTE.bgInput);
        strokeRoundRect(
          ctx,
          inputRect.x,
          inputRect.y,
          inputRect.w,
          inputRect.h,
          12,
          dialog.keyboardVisible ? PALETTE.gold : PALETTE.borderBright,
          dialog.keyboardVisible ? 1.8 : 1.4,
        );

        if (interactive) {
          this.addHitRegion({
            ...inputRect,
            menuFeedback: true,
            menuCue: 'menu_tab',
            onTap: () => {
              this.openKeyboardNow(dialog.token);
            },
          });
        }

        let rightReserve = 18;
        if (dialog.value.length > 0) {
          const clearRect: Rect = {
            x: inputRect.x + inputRect.w - 44,
            y: inputRect.y + 11,
            w: 34,
            h: 34,
          };
          rightReserve += 42;
          drawButton(
            this,
            ctx,
            clearRect,
            '✕',
            () => {
              this.setDialogInput('');
              this.openKeyboardNow(dialog.token);
            },
            {
              radius: 17,
              fontSize: 14,
              bg: THEME.surfaces.subButtonBg,
              border: PALETTE.border,
              color: PALETTE.textSub,
              disabled: !interactive,
              menuFeedback: true,
              menuCue: 'menu_tab',
            },
          );
        }

        if (dialog.password) {
          const eyeW = 54;
          const eyeRect: Rect = {
            x: inputRect.x + inputRect.w - rightReserve - eyeW + 4,
            y: inputRect.y + 11,
            w: eyeW,
            h: 34,
          };
          rightReserve += eyeW + 8;
          drawButton(
            this,
            ctx,
            eyeRect,
            dialog.revealPassword ? '隐藏' : '显示',
            () => {
              dialog.revealPassword = !dialog.revealPassword;
            },
            {
              radius: 9,
              fontSize: 14,
              bg: THEME.surfaces.subButtonBg,
              border: dialog.revealPassword ? PALETTE.goldSoft : PALETTE.border,
              color: dialog.revealPassword ? PALETTE.gold : PALETTE.textSub,
              disabled: !interactive,
              menuFeedback: true,
              menuCue: 'menu_tab',
            },
          );
        }

        const textFont = '600 20px "PingFang SC", "Microsoft YaHei", sans-serif';
        const textX = inputRect.x + 16;
        const textCy = inputRect.y + inputRect.h / 2;
        const textMaxW = Math.max(80, inputRect.w - 24 - rightReserve);

        ctx.font = resolveFontString(textFont);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        if (dialog.value.length === 0) {
          drawClippedText(
            ctx,
            dialog.placeholder || '轻触输入…',
            textX,
            textCy,
            textMaxW,
            PALETTE.textMuted,
            '19px "PingFang SC", "Microsoft YaHei", sans-serif',
            'left',
            'middle',
          );
          if (interactive && dialog.keyboardVisible && Math.floor(Date.now() / 530) % 2 === 0) {
            ctx.fillStyle = PALETTE.gold;
            ctx.fillRect(textX, inputRect.y + 15, 2, 26);
          }
        } else {
          const rawDisplay =
            dialog.password && !dialog.revealPassword
              ? '●'.repeat(dialog.value.length)
              : dialog.value;
          // Show tail characters if the text overflows the input width
          let visibleText = rawDisplay;
          while (visibleText.length > 1 && ctx.measureText(visibleText).width > textMaxW - 8) {
            visibleText = visibleText.slice(1);
          }
          ctx.fillStyle = PALETTE.textMain;
          ctx.fillText(visibleText, textX, textCy);
          if (interactive && Math.floor(Date.now() / 530) % 2 === 0) {
            const caretX = Math.min(textX + textMaxW - 4, textX + ctx.measureText(visibleText).width + 3);
            ctx.fillStyle = PALETTE.gold;
            ctx.fillRect(caretX, inputRect.y + 15, 2, 26);
          }
        }

        // Bottom hint + Cancel / Confirm buttons
        const btnY = panel.y + panel.h - 68;
        drawClippedText(
          ctx,
          dialog.keyboardVisible ? '输入中 · 点击键盘完成或下方确认' : '轻触输入框可唤起键盘',
          panel.x + 30,
          btnY + 23,
          290,
          PALETTE.textMuted,
          '14px "PingFang SC", "Microsoft YaHei", sans-serif',
          'left',
          'middle',
        );

        const confirmW = 138;
        const cancelW = 116;
        const confirmX = panel.x + panel.w - 30 - confirmW;
        const cancelX = confirmX - 12 - cancelW;

        drawButton(
          this,
          ctx,
          { x: cancelX, y: btnY, w: cancelW, h: 46 },
          dialog.cancelText,
          () => {
            this.finishDialog(false, false);
          },
          {
            radius: 12,
            fontSize: 18,
            bg: PALETTE.bgCard,
            border: PALETTE.borderBright,
            color: PALETTE.textSub,
            disabled: !interactive,
            menuFeedback: true,
            menuCue: 'menu_close',
          },
        );

        drawButton(
          this,
          ctx,
          { x: confirmX, y: btnY, w: confirmW, h: 46 },
          dialog.confirmText,
          () => {
            this.finishDialog(true, false);
          },
          {
            radius: 12,
            fontSize: 18,
            bg: toneStyle.confirmBg,
            border: toneStyle.confirmBorder,
            color: '#ffffff',
            disabled: !interactive,
            menuFeedback: true,
            menuCue: 'menu_tab',
          },
        );
      }
    } finally {
      ctx.restore();
    }
  }

  private bindTouch(): void {
    wx.onTouchStart(e => {
      if (this.activeTouchId !== null) return;
      const t = e.changedTouches[0]; if (!t) return;
      this.feedback.unlock();
      this.bgm.unlock();
      const pt = this.toVirtual(t.clientX, t.clientY);
      this.activeTouchId = t.identifier; this.downX = pt.x; this.downY = pt.y; this.lastY = pt.y; this.lastX = pt.x;
      this.dragging = false; this.activeScroll = null; this.scrollVelocity = 0; this.lastScrollMoveAt = 0;
      this.captured = null;
      for (let i = this.hitRegions.length - 1; i >= 0; i--) {
        if (pointInHitRegion(pt.x, pt.y, this.hitRegions[i])) { this.captured = this.hitRegions[i]; break; }
      }
      this.pressedRect = this.captured;
      this.clearHold(); this.held = false;
      const heldRegion = this.captured;
      if (heldRegion?.onHold) {
        const delayMs = heldRegion.holdMs ?? 220;
        this.holdStartAt = Date.now();
        this.holdDurationMs = delayMs;
        this.holdTimer = setTimeout(() => {
          this.holdTimer = null;
          this.holdStartAt = 0;
          this.holdDurationMs = 0;
          if (this.captured === heldRegion && this.activeTouchId === t.identifier && !this.dragging) {
            this.held = true; heldRegion.onHold?.(pt.x, pt.y);
          }
        }, delayMs) as unknown as number;
      }
      this.gesture.start(t.identifier, t.clientX, t.clientY, this.captured);
      if (!this.captured?.onDragStart) {
        for (let i = this.scrollZones.length - 1; i >= 0; i--) {
          if (pointInRect(pt.x, pt.y, this.scrollZones[i])) { this.activeScroll = this.scrollZones[i]; break; }
        }
      }
    });
    wx.onTouchMove(e => {
      const t = e.changedTouches.find(c => c.identifier === this.activeTouchId); if (!t) return;
      const wasDragging = this.dragging;
      this.gesture.move(t.identifier, t.clientX, t.clientY);
      this.dragging = this.gesture.phase === 'dragging';
      if (this.dragging) this.clearHold();
      const pt = this.toVirtual(t.clientX, t.clientY);
      if ((this.dragging || this.held) && this.captured?.onDragStart) {
        if (!wasDragging && !this.held) this.captured.onDragStart(pt.x, pt.y);
        this.captured.onDragMove?.(pt.x, pt.y);
      } else if (this.dragging && this.activeScroll) {
        const horizontal = this.activeScroll.axis === 'x';
        const max = Math.max(0, horizontal ? (this.activeScroll.contentWidth ?? 0) - this.activeScroll.w : this.activeScroll.contentHeight - this.activeScroll.h);
        const delta = horizontal ? pt.x - this.lastX : pt.y - this.lastY;
        const now = Date.now();
        const dt = this.lastScrollMoveAt > 0 ? Math.max(8, Math.min(80, now - this.lastScrollMoveAt)) : 16;
        const instV = (delta / dt) * 1000;
        this.scrollVelocity = this.lastScrollMoveAt > 0 ? this.scrollVelocity * 0.45 + instV * 0.55 : instV;
        this.lastScrollMoveAt = now;
        this.activeScroll.onScroll(Math.max(0, Math.min(max, this.activeScroll.getOffset() - delta)));
      }
      this.lastY = pt.y; this.lastX = pt.x;
    });
    const finish = (e: WxTouchEvent, cancelled: boolean) => {
      const t = e.changedTouches.find(c => c.identifier === this.activeTouchId); if (!t) return;
      const captured = this.captured, dragged = this.dragging || this.held;
      const activeScroll = this.activeScroll;
      const scrollVelocity = this.lastScrollMoveAt > 0 && Date.now() - this.lastScrollMoveAt <= 110 ? this.scrollVelocity : 0;
      this.clearHold(); this.held = false;
      const pt = this.toVirtual(t.clientX, t.clientY);
      this.gesture.end(t.identifier); this.captured = null; this.activeTouchId = null;
      this.dragging = false; this.activeScroll = null; this.pressedRect = null;
      this.scrollVelocity = 0; this.lastScrollMoveAt = 0;
      if (cancelled) captured?.onDragCancel?.();
      else if (dragged) {
        if (captured?.onDragStart) captured.onDrop?.(pt.x, pt.y);
        else activeScroll?.onScrollEnd?.(scrollVelocity);
      }
      else if (captured && pointInHitRegion(pt.x, pt.y, captured)) {
        if (captured.menuFeedback) {
          this.feedback.playMenu(captured.menuCue ?? 'menu_tab');
          this.spawnTapRipple(pt.x, pt.y, captured.menuCue === 'menu_open' ? PALETTE.gold : PALETTE.violet);
          this.pulseMenuMotion(180);
        } else {
          this.feedback.play('click', false, false);
        }
        captured.onTap(pt.x, pt.y);
      }
    };
    wx.onTouchEnd(e => finish(e, false)); wx.onTouchCancel(e => finish(e, true));
  }
}
