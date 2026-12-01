import { DragGesture } from '@shared/autochess/playback/gesture';
import { WxFeedback } from './feedback';
import { drawEmblemIcon } from './emblems';

export const VIRTUAL_W = 1280;
export const VIRTUAL_H = 720;

export const PALETTE = {
  bgDeep: '#0e1120',
  bgPanel: '#161b30',
  bgCard: '#1e2540',
  bgCardHover: '#262f52',
  bgInput: '#111629',
  border: '#323c62',
  borderBright: '#58679d',
  gold: '#f4c86a',
  goldSoft: '#b89448',
  violet: '#9c86ec',
  violetDark: '#6b53c4',
  cyan: '#5ce1d0',
  rose: '#f16c8d',
  emerald: '#48d68d',
  amber: '#f59e0b',
  textMain: '#f1f4ff',
  textSub: '#aab4d6',
  textMuted: '#737ea6',
};

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HitRegion extends Rect {
  id?: string;
  menuFeedback?: boolean;
  onDragStart?: (x: number, y: number) => void;
  onDragMove?: (x: number, y: number) => void;
  onDrop?: (x: number, y: number) => void;
  onDragCancel?: () => void;
  onHold?: (x: number, y: number) => void;
  onTap: (vx: number, vy: number) => void;
}

export interface ScrollZone extends Rect {
  key: string;
  axis?: 'x' | 'y';
  contentWidth?: number;
  contentHeight: number;
  onScroll: (nextOffset: number) => void;
  getOffset: () => number;
}

export function pointInRect(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

export function costColor(cost: number): string {
  switch (cost) {
    case 1:
      return '#8e9bb8';
    case 2:
      return '#48c78e';
    case 3:
      return '#529eff';
    case 4:
      return '#b374ff';
    case 5:
      return '#f6b846';
    default:
      return '#9c86ec';
  }
}

export function tierColor(tierId: string): string {
  switch (tierId) {
    case 'bronze':
      return '#c68356';
    case 'silver':
      return '#b2bfd4';
    case 'gold':
      return '#f2c15a';
    case 'platinum':
      return '#55d8c8';
    case 'diamond':
      return '#7ab4ff';
    case 'king':
      return '#e879f9';
    default:
      return '#9c86ec';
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
  fontSize = 14,
): void {
  fillRoundRect(ctx, x, y, w, h, h / 2, bg);
  if (border) {
    strokeRoundRect(ctx, x, y, w, h, h / 2, border, 1.2);
  }
  ctx.fillStyle = textColor;
  ctx.font = `600 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5, Math.max(10, w - 12));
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
  font = '16px "PingFang SC", "Microsoft YaHei", sans-serif',
  align: 'left' | 'center' | 'right' = 'left',
  baseline: 'top' | 'middle' | 'bottom' = 'middle',
): void {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y);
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
  font = '15px "PingFang SC", "Microsoft YaHei", sans-serif',
  maxLines = 4,
): number {
  ctx.fillStyle = color;
  ctx.font = font;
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
          ctx.fillText(trimmed + '…', x, y + linesDrawn * lineHeight);
          return linesDrawn + 1;
        }
        ctx.fillText(line, x, y + linesDrawn * lineHeight);
        linesDrawn += 1;
        line = ch;
      } else {
        line = test;
      }
    }
    if (line.length > 0 || para.length === 0) {
      if (linesDrawn >= maxLines) break;
      ctx.fillText(line, x, y + linesDrawn * lineHeight);
      linesDrawn += 1;
      if (linesDrawn >= maxLines) break;
    }
  }
  return linesDrawn;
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
  } = {},
): void {
  const disabled = Boolean(opts.disabled);
  const bg = disabled ? '#121626' : opts.bg || PALETTE.bgCard;
  const border = disabled ? '#252c44' : opts.border || PALETTE.borderBright;
  const color = disabled ? '#5b6482' : opts.color || PALETTE.textMain;
  const radius = opts.radius ?? 10;
  const fontSize = opts.fontSize ?? 16;

  const pressed = !disabled && stage.isPressed(rect);
  ctx.save();
  if (pressed && stage.feedback.settings.quality !== 'minimal') {
    ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2); ctx.scale(0.95, 0.95);
    ctx.translate(-rect.x - rect.w / 2, -rect.y - rect.h / 2);
  }
  fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, bg);
  strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, border, disabled ? 1 : 1.5);

  if (opts.sublabel) {
    drawClippedText(
      ctx,
      label,
      rect.x + rect.w / 2,
      rect.y + rect.h * 0.37,
      rect.w - 16,
      color,
      `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`,
      'center',
      'middle',
    );
    drawClippedText(
      ctx,
      opts.sublabel,
      rect.x + rect.w / 2,
      rect.y + rect.h * 0.72,
      rect.w - 16,
      opts.sublabelColor || (disabled ? '#4d5673' : PALETTE.textSub),
      `500 ${Math.max(11, fontSize - 4)}px "PingFang SC", "Microsoft YaHei", sans-serif`,
      'center',
      'middle',
    );
  } else {
    drawClippedText(
      ctx,
      label,
      rect.x + rect.w / 2,
      rect.y + rect.h / 2 + 0.5,
      rect.w - 14,
      color,
      `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`,
      'center',
      'middle',
    );
  }

  ctx.restore();
  if (!disabled) {
    stage.addHitRegion({
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      onTap,
      menuFeedback: opts.menuFeedback,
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
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#181e36';
  ctx.fill();
  ctx.lineWidth = teamBorder ? 2.6 : 1.8;
  ctx.strokeStyle = teamBorder || accent;
  ctx.stroke();

  const innerR = Math.max(4, radius - 2.2);
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fillStyle = `${accent}3d`;
  ctx.fill();

  if (teamBorder) {
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(3, radius - 3.6), 0, Math.PI * 2);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = `${accent}cc`;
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
    const iconColor = isSummon ? '#ffe48c' : '#f4f6ff';
    drawEmblemIcon(ctx, iconName, cx, cy, radius * 1.38, iconColor, 2.2);
  }
  ctx.restore();
}

export function promptInput(
  title: string,
  placeholder: string,
  initialValue = '',
): Promise<string | null> {
  return new Promise(resolve => {
    wx.showModal({
      title,
      content: initialValue || '',
      editable: true,
      placeholderText: placeholder,
      confirmText: '确认',
      cancelText: '取消',
      success: res => {
        if (res.confirm) {
          resolve((res.content ?? '').trim());
        } else {
          resolve(null);
        }
      },
      fail: () => resolve(null),
    });
  });
}

export function confirmAction(title: string, content: string): Promise<boolean> {
  return new Promise(resolve => {
    wx.showModal({
      title,
      content,
      confirmText: '确认',
      cancelText: '取消',
      success: res => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
}

export class Stage {
  menuFeedback = false;
  private holdTimer: number | null = null;
  private held = false;
  get touchScale(): number { return this.scale; }
  private clearHold(): void { if (this.holdTimer !== null) clearTimeout(this.holdTimer); this.holdTimer = null; }
  readonly feedback = new WxFeedback();
  readonly gesture = new DragGesture<HitRegion>();
  private captured: HitRegion | null = null;
  private settingsOpen = false;
  private pressedRect: Rect | null = null;
  isPressed(rect: Rect): boolean { return !!this.pressedRect && !this.dragging && pointInRect(rect.x + rect.w / 2, rect.y + rect.h / 2, this.pressedRect); }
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

  constructor() {
    this.canvas = wx.createCanvas();
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法初始化微信小游戏 Canvas 2D 上下文');
    }
    this.ctx = ctx;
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
    this.menuFeedback = false;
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
    this.renderToast();
    this.renderSettings();
    this.ctx.restore();
  }

  addHitRegion(region: HitRegion): void {
    if (this.settingsOpen || this.menuFeedback) region.menuFeedback = true;
    this.hitRegions.push(region);
  }

  addScrollZone(zone: ScrollZone): void {
    this.scrollZones.push(zone);
  }

  showToast(message: string, durationMs = 2600): void {
    this.toastMsg = message;
    this.toastUntil = Date.now() + durationMs;
  }

  private renderToast(): void {
    if (!this.toastMsg || Date.now() > this.toastUntil) return;
    const text = this.toastMsg;
    const ctx = this.ctx;
    ctx.font = '600 16px "PingFang SC", "Microsoft YaHei", sans-serif';
    const w = Math.min(720, Math.max(200, ctx.measureText(text).width + 44));
    const h = 42;
    const x = (VIRTUAL_W - w) / 2;
    const y = 74;
    fillRoundRect(ctx, x, y, w, h, 21, 'rgba(18, 22, 42, 0.94)');
    strokeRoundRect(ctx, x, y, w, h, 21, PALETTE.gold, 1.5);
    drawClippedText(ctx, text, VIRTUAL_W / 2, y + h / 2, w - 24, PALETTE.gold, '600 16px "PingFang SC", "Microsoft YaHei", sans-serif', 'center', 'middle');
  }

  private renderSettings(): void {
    const ctx = this.ctx;
    drawButton(this, ctx, { x: 8, y: 684, w: 34, h: 28 }, '⚙', () => { this.cancelTouch(); this.settingsOpen = !this.settingsOpen; }, { fontSize: 17, menuFeedback: true });
    if (!this.settingsOpen) return;
    this.clearHits();
    fillRoundRect(ctx, 0, 0, 1280, 720, 0, 'rgba(6,8,16,.82)');
    this.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, onTap: () => { this.settingsOpen = false; } });
    fillRoundRect(ctx, 380, 100, 520, 520, 18, PALETTE.bgPanel);
    this.addHitRegion({ x: 380, y: 100, w: 520, h: 520, onTap: () => {} });
    drawClippedText(ctx, '动效与反馈', 410, 138, 420, PALETTE.gold, '700 22px sans-serif');
    const settings = this.feedback.settings;
    const rows: [string, string, () => void][] = [
      ['动效品质', { standard: '标准', smooth: '流畅', minimal: '极简' }[settings.quality], () => {
        settings.quality = settings.quality === 'standard' ? 'smooth' : settings.quality === 'smooth' ? 'minimal' : 'standard';
      }],
      ['音效', settings.sound ? '开启' : '关闭', () => { settings.sound = !settings.sound; }],
      ['音量', `${Math.round(settings.volume * 100)}%`, () => { settings.volume = settings.volume >= 1 ? 0 : Math.min(1, Math.round((settings.volume + 0.15) * 100) / 100); }],
      ['关键时刻轻震', settings.vibration ? '开启' : '关闭', () => { settings.vibration = !settings.vibration; }],
      ['棋盘轻震', settings.shake ? '开启' : '关闭', () => { settings.shake = !settings.shake; }],
      ['高光闪光', settings.flash ? '开启' : '关闭', () => { settings.flash = !settings.flash; }],
    ];
    rows.forEach(([label, value, change], i) => {
      drawClippedText(ctx, label, 410, 194 + i * 54, 270, PALETTE.textMain, '16px sans-serif');
      drawButton(this, ctx, { x: 700, y: 174 + i * 54, w: 160, h: 38 }, value, () => { change(); this.feedback.save(); }, { fontSize: 15 });
    });
    drawButton(this, ctx, { x: 410, y: 548, w: 450, h: 42 }, '完成', () => { this.settingsOpen = false; });
  }

  private bindTouch(): void {
    wx.onTouchStart(e => {
      if (this.activeTouchId !== null) return;
      const t = e.changedTouches[0]; if (!t) return;
      this.feedback.unlock();
      const pt = this.toVirtual(t.clientX, t.clientY);
      this.activeTouchId = t.identifier; this.downX = pt.x; this.downY = pt.y; this.lastY = pt.y; this.lastX = pt.x;
      this.dragging = false; this.activeScroll = null;
      this.captured = null;
      for (let i = this.hitRegions.length - 1; i >= 0; i--) {
        if (pointInRect(pt.x, pt.y, this.hitRegions[i])) { this.captured = this.hitRegions[i]; break; }
      }
      this.pressedRect = this.captured;
      this.clearHold(); this.held = false;
      const heldRegion = this.captured;
      if (heldRegion?.onHold) this.holdTimer = setTimeout(() => {
        if (this.captured === heldRegion && this.activeTouchId === t.identifier && !this.dragging) {
          this.held = true; heldRegion.onHold?.(pt.x, pt.y);
        }
      }, 220) as unknown as number;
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
        this.activeScroll.onScroll(Math.max(0, Math.min(max, this.activeScroll.getOffset() - delta)));
      }
      this.lastY = pt.y; this.lastX = pt.x;
    });
    const finish = (e: WxTouchEvent, cancelled: boolean) => {
      const t = e.changedTouches.find(c => c.identifier === this.activeTouchId); if (!t) return;
      const captured = this.captured, dragged = this.dragging || this.held;
      this.clearHold(); this.held = false;
      const pt = this.toVirtual(t.clientX, t.clientY);
      this.gesture.end(t.identifier); this.captured = null; this.activeTouchId = null;
      this.dragging = false; this.activeScroll = null; this.pressedRect = null;
      if (cancelled) captured?.onDragCancel?.();
      else if (dragged) captured?.onDrop?.(pt.x, pt.y);
      else if (captured && pointInRect(pt.x, pt.y, captured)) {
        this.feedback.play('click', false, captured.menuFeedback); captured.onTap(pt.x, pt.y);
      }
    };
    wx.onTouchEnd(e => finish(e, false)); wx.onTouchCancel(e => finish(e, true));
  }
}
