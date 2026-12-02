import { drawEmblemBadge, roundRectPath } from './ui';
import { THEME } from './theme';

interface PortraitEntry {
  img: WxImage;
  ready: boolean;
  failed: boolean;
}

const SUBPKG_NAME = 'portraits';
const SUBPKG_ROOT = 'subpkg-portraits';

/**
 * Manages WeChat MiniGame portrait subpackage loading and WxImage caching.
 * Resilient to missing/rolled-back files: callers receive null until ready and
 * gracefully fall back to vector emblems.
 */
class PortraitRegistry {
  private subpkgLoaded = false;
  private subpkgInflight: Promise<boolean> | null = null;
  private readonly cache = new Map<string, PortraitEntry>();

  ensureSubpackage(): Promise<boolean> {
    if (this.subpkgLoaded) return Promise.resolve(true);
    if (this.subpkgInflight) return this.subpkgInflight;
    if (typeof wx === 'undefined' || typeof wx.loadSubpackage !== 'function') {
      this.subpkgLoaded = true;
      return Promise.resolve(true);
    }
    const promise = new Promise<boolean>((resolve) => {
      try {
        wx.loadSubpackage!({
          name: SUBPKG_NAME,
          success: () => {
            this.subpkgLoaded = true;
            resolve(true);
          },
          fail: () => {
            // Even if loadSubpackage fails in a custom simulator/dev mode, allow direct path attempts.
            this.subpkgLoaded = true;
            resolve(false);
          },
        });
      } catch {
        this.subpkgLoaded = true;
        resolve(false);
      }
    }).finally(() => {
      this.subpkgInflight = null;
    });
    this.subpkgInflight = promise;
    return promise;
  }

  private normalizeSerial(serial?: string | null): string {
    return (serial || '').trim().toUpperCase();
  }

  private startLoad(serial: string): void {
    if (!serial || this.cache.has(serial)) return;
    if (typeof wx === 'undefined' || typeof wx.createImage !== 'function') return;
    try {
      const img = wx.createImage();
      const entry: PortraitEntry = { img, ready: false, failed: false };
      this.cache.set(serial, entry);
      img.onload = () => {
        entry.ready = true;
        entry.failed = false;
      };
      img.onerror = () => {
        entry.ready = false;
        entry.failed = true;
      };
      img.src = `${SUBPKG_ROOT}/${serial}.jpg`;
    } catch {
      // Ignore image creation failures cleanly.
    }
  }

  preload(serials: Iterable<string | null | undefined>): void {
    const list: string[] = [];
    for (const raw of serials) {
      const s = this.normalizeSerial(raw);
      if (s && !list.includes(s)) list.push(s);
    }
    if (!list.length) return;
    if (this.subpkgLoaded) {
      for (const s of list) this.startLoad(s);
      return;
    }
    void this.ensureSubpackage().then(() => {
      for (const s of list) this.startLoad(s);
    });
  }

  get(serial?: string | null): WxImage | null {
    const s = this.normalizeSerial(serial);
    if (!s) return null;
    const entry = this.cache.get(s);
    if (entry) {
      return entry.ready && !entry.failed ? entry.img : null;
    }
    if (this.subpkgLoaded) {
      this.startLoad(s);
    } else {
      void this.ensureSubpackage().then(() => this.startLoad(s));
    }
    return null;
  }

  invalidate(serial?: string): void {
    if (serial) {
      this.cache.delete(this.normalizeSerial(serial));
    } else {
      this.cache.clear();
    }
  }
}

export const portraitRegistry = new PortraitRegistry();

/**
 * Draw an image with object-fit: cover semantics inside (x, y, w, h),
 * anchored vertically by focusY (0 = top, 0.2 = upper head/face focus, 0.5 = center).
 */
export function drawPortraitCover(
  ctx: WxCanvasRenderingContext2D,
  img: WxImage,
  x: number,
  y: number,
  w: number,
  h: number,
  focusY = 0.2,
  zoom = 1,
): void {
  const iw = img.width || 600;
  const ih = img.height || 800;
  if (iw <= 0 || ih <= 0 || w <= 0 || h <= 0) return;

  const scale = Math.max(w / iw, h / ih) * Math.max(1, zoom);
  const drawW = iw * scale;
  const drawH = ih * scale;
  const dx = x + (w - drawW) * 0.5;
  const dy = y + (h - drawH) * focusY;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

/**
 * Draw a portrait clipped to a rounded rectangle with optional bottom gradient vignette.
 */
export function drawPortraitRounded(
  ctx: WxCanvasRenderingContext2D,
  img: WxImage,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  options: { focusY?: number; zoom?: number; alpha?: number; bottomScrim?: number; leftScrim?: number } = {},
): void {
  const { focusY = 0.18, zoom = 1, alpha = 1, bottomScrim = 0, leftScrim = 0 } = options;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.globalAlpha *= alpha;
  drawPortraitCover(ctx, img, x, y, w, h, focusY, zoom);
  ctx.globalAlpha = 1;
  const scrimRgb = THEME.surfaces.portraitScrimRgb;
  if (bottomScrim > 0) {
    const grad = ctx.createLinearGradient(x, y + h * 0.35, x, y + h);
    grad.addColorStop(0, `rgba(${scrimRgb}, 0)`);
    grad.addColorStop(1, `rgba(${scrimRgb}, ${bottomScrim.toFixed(2)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }
  if (leftScrim > 0) {
    const hGrad = ctx.createLinearGradient(x, y, x + w, y);
    hGrad.addColorStop(0, `rgba(${scrimRgb}, ${leftScrim.toFixed(2)})`);
    hGrad.addColorStop(0.6, `rgba(${scrimRgb}, ${(leftScrim * 0.56).toFixed(2)})`);
    hGrad.addColorStop(1, `rgba(${scrimRgb}, ${(leftScrim * 0.26).toFixed(2)})`);
    ctx.fillStyle = hGrad;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

/**
 * Draw a portrait clipped to a circle (upper-body/face focused) for unit inspector avatars.
 */
export function drawPortraitCircle(
  ctx: WxCanvasRenderingContext2D,
  img: WxImage,
  cx: number,
  cy: number,
  radius: number,
  borderColor?: string,
  focusY = 0.14,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  drawPortraitCover(ctx, img, cx - radius, cy - radius, radius * 2, radius * 2, focusY, 1.15);
  ctx.restore();
  if (borderColor) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Draw a compact high-contrast emblem badge pinned on top of a portrait so players can
 * instantly map the character illustration to their board token emblem.
 */
export function drawEmblemCornerBadge(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  emblemName: string,
  accent: string,
  borderColor?: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 2, 0, Math.PI * 2);
  ctx.fillStyle = THEME.surfaces.dockBg;
  ctx.fill();
  ctx.restore();
  drawEmblemBadge(ctx, cx, cy, radius, emblemName || 'star', accent, borderColor || accent);
}

/**
 * Draw a rounded portrait card with a pinned corner emblem badge (dual portrait + emblem).
 */
export function drawPortraitWithEmblem(
  ctx: WxCanvasRenderingContext2D,
  img: WxImage,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  emblem: { name: string; accent: string; border?: string; corner?: 'top-left' | 'bottom-right'; badgeRadius?: number },
  options: { focusY?: number; zoom?: number; alpha?: number; bottomScrim?: number; leftScrim?: number } = {},
): void {
  drawPortraitRounded(ctx, img, x, y, w, h, radius, options);
  const br = emblem.badgeRadius ?? Math.max(10, Math.min(16, Math.round(Math.min(w, h) * 0.17)));
  const pad = br + 5;
  const cx = emblem.corner === 'bottom-right' ? x + w - pad + 2 : x + pad;
  const cy = emblem.corner === 'bottom-right' ? y + h - pad + 2 : y + pad;
  drawEmblemCornerBadge(ctx, cx, cy, br, emblem.name, emblem.accent, emblem.border);
}

/**
 * Draw a circular face portrait with a compact emblem badge pinned at the bottom-right rim.
 */
export function drawPortraitCircleWithEmblem(
  ctx: WxCanvasRenderingContext2D,
  img: WxImage,
  cx: number,
  cy: number,
  radius: number,
  emblem: { name: string; accent: string; border?: string; badgeRadius?: number },
  borderColor?: string,
  focusY = 0.14,
): void {
  drawPortraitCircle(ctx, img, cx, cy, radius, borderColor, focusY);
  const br = emblem.badgeRadius ?? Math.max(9, Math.round(radius * 0.38));
  drawEmblemCornerBadge(
    ctx,
    cx + radius * 0.68,
    cy + radius * 0.66,
    br,
    emblem.name,
    emblem.accent,
    emblem.border || borderColor,
  );
}
