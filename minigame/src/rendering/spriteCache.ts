import { drawEmblemBadge } from './ui';
import { getThemeId, onThemeChange } from './theme';

interface CacheEntry {
  canvas: WxCanvas;
  size: number;
  logicalHalf: number;
}

const MAX_ENTRIES = 96;
const PAD = 5;
const RENDER_SCALE = 2;

/**
 * LRU offscreen canvas cache for vector emblem badges.
 * Eliminates per-frame SVG path regex parsing across board, bench, and shop badges.
 */
export class BadgeSpriteCache {
  private readonly entries = new Map<string, CacheEntry>();

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }

  private getOrBuild(
    radius: number,
    emblemName: string,
    accent: string,
    teamBorder: string | undefined,
    isSummon: boolean,
  ): CacheEntry | null {
    const qRadius = Math.max(8, Math.round(radius * 2) / 2);
    const key = `${getThemeId()}|${qRadius}|${emblemName}|${accent}|${teamBorder ?? ''}|${isSummon ? 1 : 0}`;
    const existing = this.entries.get(key);
    if (existing) {
      // Refresh LRU recency
      this.entries.delete(key);
      this.entries.set(key, existing);
      return existing;
    }

    if (typeof wx === 'undefined' || !wx.createCanvas) return null;
    try {
      const logicalHalf = Math.ceil(qRadius + PAD);
      const logicalSize = logicalHalf * 2;
      const canvas = wx.createCanvas();
      canvas.width = logicalSize * RENDER_SCALE;
      canvas.height = logicalSize * RENDER_SCALE;
      const cctx = canvas.getContext('2d');
      if (!cctx) return null;

      cctx.save();
      cctx.scale(RENDER_SCALE, RENDER_SCALE);
      drawEmblemBadge(cctx, logicalHalf, logicalHalf, qRadius, emblemName, accent, teamBorder, null, isSummon);
      cctx.restore();

      const entry: CacheEntry = { canvas, size: logicalSize, logicalHalf };
      if (this.entries.size >= MAX_ENTRIES) {
        const oldest = this.entries.keys().next().value;
        if (oldest !== undefined) this.entries.delete(oldest);
      }
      this.entries.set(key, entry);
      return entry;
    } catch {
      return null;
    }
  }

  draw(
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
    if (customImage) {
      drawEmblemBadge(ctx, cx, cy, radius, emblemName, accent, teamBorder, customImage, isSummon);
      return;
    }
    const entry = this.getOrBuild(radius, emblemName, accent, teamBorder, isSummon);
    if (!entry) {
      drawEmblemBadge(ctx, cx, cy, radius, emblemName, accent, teamBorder, null, isSummon);
      return;
    }
    ctx.drawImage(
      entry.canvas,
      cx - entry.logicalHalf,
      cy - entry.logicalHalf,
      entry.size,
      entry.size,
    );
  }
}

export const badgeSpriteCache = new BadgeSpriteCache();

onThemeChange(() => {
  badgeSpriteCache.clear();
});
