/** Short-distance, edge-aware semicircle selection shared by both gesture directions. */
export interface RingOption<T> { label: string; value: T | null; next?: boolean }
export interface RingPoint { x: number; y: number }
export function ringPage<T>(options: RingOption<T>[], page: number): RingOption<T>[] {
  if (options.length <= 5) return [...options, { label: '取消', value: null }];
  const count = Math.ceil(options.length / 4), actual = ((page % count) + count) % count;
  return [...options.slice(actual * 4, actual * 4 + 4),
    { label: `更多 ${actual + 1}/${count}`, value: null, next: true }, { label: '取消', value: null }];
}
export function ringPoints(x: number, y: number, count: number, scale = 1): RingPoint[] {
  const radius = Math.min(145, Math.max(105, 62 / Math.max(0.3, scale)));
  const cx = Math.max(radius + 62, Math.min(1218 - radius, x));
  const up = y > 360, cy = Math.max(radius + 38, Math.min(682 - radius, y));
  return Array.from({ length: count }, (_, i) => {
    const angle = (up ? Math.PI : 0) + Math.PI * (i + 0.5) / count;
    return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
  });
}
export function ringHit(points: RingPoint[], x: number, y: number): number {
  let best = -1, distance = 76;
  points.forEach((p, i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < distance) { best = i; distance = d; } });
  return best;
}
