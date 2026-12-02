import type { SkillVfx } from '@shared/classic/skillVfx';
import type { Quality } from './combatMotion';
import { roundRectPath } from './ui';

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const easeOutQuad = (t: number): number => {
  const c = clamp01(t);
  return 1 - (1 - c) * (1 - c);
};
export const easeOutCubic = (t: number): number => {
  const c = clamp01(t);
  return 1 - (1 - c) ** 3;
};
export const easeOutExpo = (t: number): number => {
  const c = clamp01(t);
  return c >= 1 ? 1 : 1 - 2 ** (-10 * c);
};
export const easeOutBack = (t: number, overshoot = 1.70158): number => {
  const c = clamp01(t) - 1;
  return 1 + (overshoot + 1) * c ** 3 + overshoot * c ** 2;
};
export const easeInOutSine = (t: number): number => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;

const rgbaCache = new Map<string, string>();
const liftCache = new Map<string, string>();

export function hexToRgba(hex: string, alpha: number): string {
  const a = Math.round(clamp01(alpha) * 100) / 100;
  const key = `${hex}|${a}`;
  const cached = rgbaCache.get(key);
  if (cached) return cached;
  let result = hex;
  if (/^#[0-9a-f]{6}$/i.test(hex)) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    result = `rgba(${r},${g},${b},${a})`;
  }
  if (rgbaCache.size > 512) rgbaCache.clear();
  rgbaCache.set(key, result);
  return result;
}

export function liftHex(hex: string, amount = 0.35): string {
  const key = `${hex}|${amount}`;
  const cached = liftCache.get(key);
  if (cached) return cached;
  let result = hex;
  if (/^#[0-9a-f]{6}$/i.test(hex)) {
    const keep = 1 - clamp01(amount);
    const add = 255 * clamp01(amount);
    result = '#' + [1, 3, 5].map(i =>
      Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * keep + add))
        .toString(16)
        .padStart(2, '0'),
    ).join('');
  }
  if (liftCache.size > 256) liftCache.clear();
  liftCache.set(key, result);
  return result;
}

/** Damped spring smoother for UI values, tilt angles, and layout transitions. */
export class SpringValue {
  value: number;
  target: number;
  velocity = 0;

  constructor(initial = 0) {
    this.value = initial;
    this.target = initial;
  }

  snap(v: number): void {
    this.value = v;
    this.target = v;
    this.velocity = 0;
  }

  step(dtMs: number, stiffness = 220, damping = 24): number {
    const dt = Math.min(0.05, Math.max(0.001, dtMs / 1000));
    const force = (this.target - this.value) * stiffness;
    this.velocity = (this.velocity + force * dt) * Math.exp(-damping * dt);
    this.value += this.velocity * dt;
    if (Math.abs(this.target - this.value) < 0.002 && Math.abs(this.velocity) < 0.01) {
      this.value = this.target;
      this.velocity = 0;
    }
    return this.value;
  }

  get settled(): boolean {
    return this.value === this.target && this.velocity === 0;
  }
}

/** Smoothly rolling counter with visual change pulse. */
export class RollingNumber {
  display: number;
  target: number;
  private startValue: number;
  private startAt = 0;
  private duration = 260;
  lastDelta = 0;
  changedAt = -Infinity;

  constructor(initial = 0) {
    this.display = initial;
    this.target = initial;
    this.startValue = initial;
  }

  snap(v: number): void {
    this.display = v;
    this.target = v;
    this.startValue = v;
    this.lastDelta = 0;
    this.changedAt = -Infinity;
  }

  set(next: number, now: number, duration = 280): void {
    if (next === this.target) return;
    this.lastDelta = next - this.target;
    this.startValue = this.display;
    this.target = next;
    this.startAt = now;
    this.duration = duration;
    this.changedAt = now;
  }

  value(now: number, minimal = false): number {
    if (minimal || this.display === this.target) {
      this.display = this.target;
      return this.target;
    }
    const t = clamp01((now - this.startAt) / Math.max(1, this.duration));
    this.display = lerp(this.startValue, this.target, easeOutCubic(t));
    if (t >= 1) this.display = this.target;
    return Math.round(this.display);
  }

  pulse(now: number, windowMs = 360): number {
    const age = now - this.changedAt;
    if (age < 0 || age >= windowMs) return 0;
    return Math.sin((age / windowMs) * Math.PI);
  }
}

/**
 * Adaptive quality sampler with hysteresis recovery.
 * Samples only while actively animating so idle 30fps periods never falsely degrade quality.
 */
export class HysteresisQuality {
  private windowAt = 0;
  private lastTick = 0;
  private frames = 0;
  private highSince = 0;
  private automatic: Quality = 'standard';

  reset(): void {
    this.windowAt = 0;
    this.lastTick = 0;
    this.frames = 0;
    this.highSince = 0;
    this.automatic = 'standard';
  }

  sample(now: number, active: boolean, requested: Quality): Quality {
    if (!active || !this.windowAt || now - this.lastTick >= 1000) {
      this.windowAt = now;
      this.frames = 0;
      this.highSince = 0;
    }
    this.lastTick = now;
    if (active) this.frames += 1;

    if (active && now - this.windowAt >= 3000) {
      const fps = (this.frames * 1000) / Math.max(1, now - this.windowAt);
      if (fps < 35) {
        this.automatic = this.automatic === 'standard' ? 'smooth' : 'minimal';
        this.highSince = 0;
      } else if (fps >= 52 && this.automatic !== 'standard') {
        if (!this.highSince) this.highSince = now;
        else if (now - this.highSince >= 3000) {
          this.automatic = this.automatic === 'minimal' ? 'smooth' : 'standard';
          this.highSince = 0;
        }
      } else {
        this.highSince = 0;
      }
      this.windowAt = now;
      this.frames = 0;
    }

    const order: Quality[] = ['standard', 'smooth', 'minimal'];
    return order[Math.max(order.indexOf(requested), order.indexOf(this.automatic))];
  }
}

export type SparkShape = 'dot' | 'diamond' | 'streak' | 'star';

export interface SparkSlot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
  size: number;
  shape: SparkShape;
  gravity: number;
  drag: number;
}

export interface BurstOptions {
  speedMin?: number;
  speedMax?: number;
  sizeMin?: number;
  sizeMax?: number;
  lifeMin?: number;
  lifeMax?: number;
  shape?: SparkShape;
  gravity?: number;
  drag?: number;
  baseAngle?: number;
  spread?: number;
}

/** Pre-allocated 160-slot physics particle pool with zero per-frame allocations. */
export class SparkPool {
  readonly slots: SparkSlot[] = Array.from({ length: 160 }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    age: 0,
    life: 0,
    color: '#ffe081',
    size: 2,
    shape: 'dot' as SparkShape,
    gravity: 0,
    drag: 0.96,
  }));
  limit = 160;
  private cursor = 0;

  clear(): void {
    for (const s of this.slots) s.life = 0;
    this.cursor = 0;
  }

  get active(): number {
    let n = 0;
    for (let i = 0; i < this.limit; i += 1) {
      if (this.slots[i].life > 0) n += 1;
    }
    return n;
  }

  setQuality(quality: Quality): void {
    this.limit = quality === 'minimal' ? 0 : quality === 'smooth' ? 40 : 112;
    for (let i = this.limit; i < this.slots.length; i += 1) {
      this.slots[i].life = 0;
    }
  }

  emit(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    size: number,
    life: number,
    shape: SparkShape = 'dot',
    gravity = 0.00012,
    drag = 0.95,
  ): void {
    if (this.limit <= 0) return;
    let slot: SparkSlot | null = null;
    for (let i = 0; i < this.limit; i += 1) {
      const idx = (this.cursor + i) % this.limit;
      if (this.slots[idx].life <= 0) {
        slot = this.slots[idx];
        this.cursor = (idx + 1) % this.limit;
        break;
      }
    }
    if (!slot) {
      slot = this.slots[this.cursor % this.limit];
      this.cursor = (this.cursor + 1) % this.limit;
    }
    slot.x = x;
    slot.y = y;
    slot.vx = vx;
    slot.vy = vy;
    slot.age = 0;
    slot.life = Math.max(40, life);
    slot.color = color;
    slot.size = size;
    slot.shape = shape;
    slot.gravity = gravity;
    slot.drag = drag;
  }

  burst(x: number, y: number, color: string, count: number, opts: BurstOptions = {}): void {
    if (this.limit <= 0 || count <= 0) return;
    const speedMin = opts.speedMin ?? 0.04;
    const speedMax = opts.speedMax ?? 0.19;
    const sizeMin = opts.sizeMin ?? 2;
    const sizeMax = opts.sizeMax ?? 4.5;
    const lifeMin = opts.lifeMin ?? 220;
    const lifeMax = opts.lifeMax ?? 460;
    const shape = opts.shape ?? 'diamond';
    const gravity = opts.gravity ?? 0.00009;
    const drag = opts.drag ?? 0.94;
    const baseAngle = opts.baseAngle ?? 0;
    const spread = opts.spread ?? Math.PI * 2;
    const n = Math.min(count, this.limit);

    for (let i = 0; i < n; i += 1) {
      const frac = n > 1 ? i / n : 0.5;
      const jitter = (Math.random() - 0.5) * (spread / Math.max(2, n));
      const angle = spread >= Math.PI * 1.99
        ? baseAngle + frac * Math.PI * 2 + jitter
        : baseAngle + (frac - 0.5) * spread + jitter;
      const speed = lerp(speedMin, speedMax, Math.random());
      const size = lerp(sizeMin, sizeMax, Math.random());
      const life = lerp(lifeMin, lifeMax, Math.random());
      this.emit(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, color, size, life, shape, gravity, drag);
    }
  }

  update(dtMs: number): void {
    const dt = Math.min(50, Math.max(0, dtMs));
    if (dt <= 0) return;
    const frameFactor = dt / 16.67;
    for (let i = 0; i < this.limit; i += 1) {
      const s = this.slots[i];
      if (s.life <= 0) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.life = 0;
        continue;
      }
      const damp = s.drag ** frameFactor;
      s.vx *= damp;
      s.vy = s.vy * damp + s.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
  }

  render(ctx: WxCanvasRenderingContext2D, quality: Quality): void {
    if (quality === 'minimal' || this.limit <= 0) return;
    let any = false;
    for (let i = 0; i < this.limit; i += 1) {
      if (this.slots[i].life > 0) {
        any = true;
        break;
      }
    }
    if (!any) return;

    ctx.save();
    for (let i = 0; i < this.limit; i += 1) {
      const s = this.slots[i];
      if (s.life <= 0) continue;
      const t = s.age / s.life;
      const alpha = (1 - t * t) * 0.78;
      if (alpha <= 0.03) continue;
      const r = s.size * (1 - t * 0.45);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      ctx.strokeStyle = s.color;

      if (s.shape === 'streak') {
        const len = Math.max(5.5, Math.hypot(s.vx, s.vy) * 48);
        const ang = Math.atan2(s.vy, s.vx);
        const tx = s.x - Math.cos(ang) * len;
        const ty = s.y - Math.sin(ang) * len;
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1.5, r * 0.78);
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
        if (quality === 'standard' && t < 0.65) {
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = alpha * 0.85 * (1 - t / 0.65);
          ctx.lineWidth = Math.max(0.9, r * 0.34);
          ctx.beginPath();
          ctx.moveTo(s.x - Math.cos(ang) * len * 0.55, s.y - Math.sin(ang) * len * 0.55);
          ctx.lineTo(s.x, s.y);
          ctx.stroke();
        }
      } else if (s.shape === 'diamond' || s.shape === 'star') {
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - r);
        ctx.lineTo(s.x + r * 0.72, s.y);
        ctx.lineTo(s.x, s.y + r);
        ctx.lineTo(s.x - r * 0.72, s.y);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(s.x, s.y, r * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

export interface RingSlot {
  x: number;
  y: number;
  r0: number;
  r1: number;
  color: string;
  lineWidth: number;
  age: number;
  life: number;
  double: boolean;
}

/** Pre-allocated shockwave / ripple ring pool. */
export class RingPool {
  private readonly slots: RingSlot[] = Array.from({ length: 32 }, () => ({
    x: 0,
    y: 0,
    r0: 6,
    r1: 40,
    color: '#f4c86a',
    lineWidth: 2,
    age: 0,
    life: 0,
    double: false,
  }));
  private cursor = 0;

  clear(): void {
    for (const s of this.slots) s.life = 0;
  }

  get active(): number {
    let n = 0;
    for (const s of this.slots) if (s.life > 0) n += 1;
    return n;
  }

  spawn(x: number, y: number, r0: number, r1: number, color: string, life = 320, lineWidth = 2.2, double = false): void {
    const slot = this.slots[this.cursor % this.slots.length];
    this.cursor = (this.cursor + 1) % this.slots.length;
    slot.x = x;
    slot.y = y;
    slot.r0 = r0;
    slot.r1 = r1;
    slot.color = color;
    slot.lineWidth = lineWidth;
    slot.age = 0;
    slot.life = Math.max(60, life);
    slot.double = double;
  }

  update(dtMs: number): void {
    const dt = Math.min(50, Math.max(0, dtMs));
    for (const s of this.slots) {
      if (s.life <= 0) continue;
      s.age += dt;
      if (s.age >= s.life) s.life = 0;
    }
  }

  render(ctx: WxCanvasRenderingContext2D, quality: Quality): void {
    if (quality === 'minimal') return;
    ctx.save();
    for (const s of this.slots) {
      if (s.life <= 0) continue;
      const t = clamp01(s.age / s.life);
      const r = lerp(s.r0, s.r1, easeOutCubic(t));
      const alpha = (1 - t * t) * 0.72;
      if (quality === 'standard') {
        ctx.globalAlpha = alpha * 0.2;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.lineWidth * 2.1;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = liftHex(s.color, 0.25);
      ctx.lineWidth = Math.max(1, s.lineWidth * (1 - t * 0.45));
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.stroke();

      if (s.double && quality === 'standard') {
        ctx.globalAlpha = alpha * 0.38;
        ctx.lineWidth = Math.max(0.8, s.lineWidth * 0.6);
        ctx.beginPath();
        ctx.arc(s.x, s.y, r * 0.7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

export interface ArcOrb {
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  color: string;
  size: number;
  delay: number;
  age: number;
  life: number;
  style: 'coin' | 'orb' | 'beam';
  onArrive?: () => void;
  arrived: boolean;
}

/** Pre-allocated curved projectile / coin / synergy-link pool. */
export class BeamPool {
  private readonly items: ArcOrb[] = [];

  clear(): void {
    this.items.length = 0;
  }

  get active(): number {
    return this.items.length;
  }

  spawnArc(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
    opts: {
      life?: number;
      delay?: number;
      lift?: number;
      curveOffset?: number;
      size?: number;
      style?: 'coin' | 'orb' | 'beam';
      onArrive?: () => void;
    } = {},
  ): void {
    if (this.items.length >= 36) this.items.shift();
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dy) || 1;
    const lift = opts.lift ?? Math.min(90, dist * 0.28);
    const offset = opts.curveOffset ?? 0;
    const nx = -dy / dist;
    const ny = dx / dist;
    this.items.push({
      x0,
      y0,
      cx: (x0 + x1) * 0.5 + nx * offset,
      cy: (y0 + y1) * 0.5 - lift + ny * offset,
      x1,
      y1,
      color,
      size: opts.size ?? 5,
      delay: opts.delay ?? 0,
      age: 0,
      life: Math.max(80, opts.life ?? 360),
      style: opts.style ?? 'orb',
      onArrive: opts.onArrive,
      arrived: false,
    });
  }

  update(dtMs: number): void {
    const dt = Math.min(50, Math.max(0, dtMs));
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const it = this.items[i];
      if (it.delay > 0) {
        it.delay = Math.max(0, it.delay - dt);
        continue;
      }
      it.age += dt;
      if (it.age >= it.life) {
        if (!it.arrived) {
          it.arrived = true;
          it.onArrive?.();
        }
        this.items.splice(i, 1);
      }
    }
  }

  render(ctx: WxCanvasRenderingContext2D, quality: Quality): void {
    if (quality === 'minimal' || !this.items.length) return;
    ctx.save();
    for (const it of this.items) {
      if (it.delay > 0) continue;
      const t = clamp01(it.age / it.life);
      if (it.style === 'beam') {
        const alpha = Math.sin(t * Math.PI) * 0.72;
        ctx.save();
        if (quality === 'standard') {
          ctx.globalAlpha = alpha * 0.22;
          ctx.strokeStyle = it.color;
          ctx.lineWidth = it.size * 2.0;
          ctx.beginPath();
          ctx.moveTo(it.x0, it.y0);
          ctx.quadraticCurveTo(it.cx, it.cy, it.x1, it.y1);
          ctx.stroke();
        }
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = liftHex(it.color, 0.32);
        ctx.lineWidth = Math.max(1.3, it.size * 0.65);
        ctx.beginPath();
        ctx.moveTo(it.x0, it.y0);
        ctx.quadraticCurveTo(it.cx, it.cy, it.x1, it.y1);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      const f = easeOutCubic(t);
      const pt = (u: number) => {
        const inv = 1 - u;
        return {
          x: inv * inv * it.x0 + 2 * inv * u * it.cx + u * u * it.x1,
          y: inv * inv * it.y0 + 2 * inv * u * it.cy + u * u * it.y1,
        };
      };
      const head = pt(f);
      const trailSteps = quality === 'standard' ? 3 : 1;
      ctx.save();
      for (let s = trailSteps; s >= 1; s -= 1) {
        const u = Math.max(0, f - s * 0.06);
        const p = pt(u);
        ctx.globalAlpha = (1 - s / (trailSteps + 1)) * 0.35 * (1 - t * 0.3);
        ctx.fillStyle = it.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, it.size * (1 - s * 0.16), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1 - t * 0.25;
      if (it.style === 'coin') {
        ctx.fillStyle = '#f6c85f';
        ctx.strokeStyle = '#fff3c4';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(head.x, head.y, it.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = liftHex(it.color, 0.4);
        ctx.beginPath();
        ctx.arc(head.x, head.y, it.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

export function drawDualGlow(
  ctx: WxCanvasRenderingContext2D,
  quality: Quality,
  color: string,
  lineWidth: number,
  alpha: number,
  drawPath: () => void,
): void {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (quality === 'standard') {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth * 2.1;
    ctx.globalAlpha = alpha * 0.18;
    drawPath();
    ctx.stroke();
  }
  ctx.strokeStyle = liftHex(color, 0.32);
  ctx.lineWidth = lineWidth;
  ctx.globalAlpha = alpha * 0.92;
  drawPath();
  ctx.stroke();
  ctx.restore();
}

export function drawStarburst(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  points: number,
  color: string,
  alpha: number,
  rotation = 0,
): void {
  if (radius <= 0.5 || alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  const inner = radius * 0.24;
  for (let i = 0; i < points * 2; i += 1) {
    const a = rotation + (i * Math.PI) / points;
    const r = i % 2 === 0 ? radius : inner;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawShimmerSweep(
  ctx: WxCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  progress: number,
  color = '#ffffff',
  alpha = 0.22,
): void {
  if (progress <= 0 || progress >= 1) return;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  const bandW = Math.max(26, w * 0.34);
  const sweepX = x - bandW - h * 0.5 + progress * (w + bandW * 2 + h);
  ctx.fillStyle = hexToRgba(color, alpha * Math.sin(progress * Math.PI));
  ctx.beginPath();
  ctx.moveTo(sweepX, y + h);
  ctx.lineTo(sweepX + h * 0.42, y);
  ctx.lineTo(sweepX + h * 0.42 + bandW, y);
  ctx.lineTo(sweepX + bandW, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * High-contrast瞬态命中十字星与放射斩裂线（零渐变分配，专为深色棋盘打造锐利打击峰值）.
 */
export function drawImpactCross(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  angle: number,
  color: string,
  t: number,
  quality: Quality,
  heavy = false,
): void {
  if (quality === 'minimal' || t <= 0 || t >= 1 || radius <= 1) return;
  const grow = easeOutExpo(Math.min(1, t * 2.4));
  const fade = 1 - t * t;
  const rMain = radius * (0.45 + grow * (heavy ? 1.12 : 0.86));
  const rCross = rMain * (heavy ? 0.68 : 0.56);
  const wOuter = Math.max(1.6, (heavy ? 5.2 : 3.4) * (1 - t * 0.65));

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.lineCap = 'round';

  // Colored outer flare along impact axis and perpendicular
  ctx.globalAlpha = fade * (heavy ? 0.92 : 0.78);
  ctx.fillStyle = liftHex(color, 0.18);
  const drawDiamondBar = (len: number, halfW: number) => {
    ctx.beginPath();
    ctx.moveTo(-len, 0);
    ctx.lineTo(0, -halfW);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, halfW);
    ctx.closePath();
    ctx.fill();
  };
  drawDiamondBar(rMain, wOuter);
  ctx.rotate(Math.PI / 2);
  drawDiamondBar(rCross, wOuter * 0.78);

  // Hot white inner flash core during the first 60% of the impact
  if (t < 0.68) {
    const coreFade = (1 - t / 0.68) * 0.96;
    ctx.globalAlpha = coreFade;
    ctx.fillStyle = '#ffffff';
    drawDiamondBar(rCross * 0.76, wOuter * 0.42);
    ctx.rotate(-Math.PI / 2);
    drawDiamondBar(rMain * 0.82, wOuter * 0.46);
  }

  // Diagonal micro-shatter rays on heavy/crit impacts in standard quality
  if (heavy && quality === 'standard' && t < 0.85) {
    const rayAlpha = (1 - t / 0.85) * 0.76;
    ctx.globalAlpha = rayAlpha;
    ctx.strokeStyle = liftHex(color, 0.35);
    ctx.lineWidth = Math.max(1.1, 2.2 * (1 - t));
    const innerR = rMain * (0.34 + t * 0.4);
    const outerR = rMain * (0.85 + t * 0.45);
    for (let i = 0; i < 4; i += 1) {
      const a = Math.PI * 0.25 + i * (Math.PI * 0.5);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
      ctx.lineTo(Math.cos(a) * outerR, Math.sin(a) * outerR);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Direction-aligned crescent blade slash that rotates cleanly with the attack vector.
 */
export function drawOrientedSlash(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  angle: number,
  color: string,
  t: number,
  quality: Quality,
  heavy = false,
): void {
  if (quality === 'minimal' || t <= 0 || t >= 1 || radius <= 2) return;
  const sweep = easeOutCubic(Math.min(1, t * 1.65));
  const fade = (1 - t * t) * (heavy ? 0.95 : 0.84);
  const r = radius * (0.72 + sweep * (heavy ? 0.58 : 0.42));
  const arcSpan = (heavy ? 1.55 : 1.25) * (0.55 + sweep * 0.45);
  const sweepShift = (sweep - 0.5) * 0.48;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle + sweepShift);
  ctx.lineCap = 'round';

  // Outer luminous sweep
  if (quality === 'standard') {
    ctx.globalAlpha = fade * 0.28;
    ctx.strokeStyle = color;
    ctx.lineWidth = (heavy ? 11 : 7.5) * (1 - t * 0.55);
    ctx.beginPath();
    ctx.arc(-r * 0.24, 0, r, -arcSpan * 0.5, arcSpan * 0.5);
    ctx.stroke();
  }

  // Tapered crescent blade silhouette
  const startA = -arcSpan * 0.5;
  const endA = arcSpan * 0.5;
  const ox = -r * 0.24;
  const thickness = r * (heavy ? 0.26 : 0.2) * (1 - t * 0.5);
  ctx.globalAlpha = fade * 0.65;
  ctx.fillStyle = liftHex(color, 0.22);
  ctx.beginPath();
  ctx.arc(ox, 0, r + thickness * 0.45, startA, endA);
  ctx.arc(ox - thickness * 0.65, 0, Math.max(2, r - thickness * 0.2), endA, startA, true);
  ctx.closePath();
  ctx.fill();

  // Sharp white-hot leading edge
  ctx.globalAlpha = Math.min(1, fade * 1.05);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.2, (heavy ? 3.0 : 2.1) * (1 - t * 0.5));
  ctx.beginPath();
  ctx.arc(ox, 0, r + thickness * 0.35, startA * 0.85, endA * 0.85);
  ctx.stroke();
  ctx.restore();
}

export const SYNERGY_THEMES: Record<string, { color: string; motif: SkillVfx[0] }> = {
  炎域: { color: '#ff8a47', motif: 'flare' },
  星祈: { color: '#b794ff', motif: 'star' },
  重盾: { color: '#6fd8ff', motif: 'ward' },
  血月: { color: '#ff5d87', motif: 'blood' },
  武斗: { color: '#f7c55c', motif: 'slash' },
  灵召: { color: '#c88cff', motif: 'summon' },
  破空: { color: '#5ce8d8', motif: 'wing' },
  秘愈: { color: '#5ce39c', motif: 'leaf' },
};

export const AUGMENT_THEMES: Record<string, { color: string; motif: SkillVfx[0] }> = {
  备战: { color: '#63d8ff', motif: 'city' },
  经济: { color: '#f6c453', motif: 'star' },
  经验: { color: '#9c86ec', motif: 'star' },
  商店: { color: '#f6b846', motif: 'cake' },
  人口: { color: '#5ce1d0', motif: 'summon' },
  防御: { color: '#78d9ff', motif: 'ward' },
  输出: { color: '#ff7b54', motif: 'flare' },
  续航: { color: '#ff648c', motif: 'blood' },
  空间: { color: '#6ef2df', motif: 'wing' },
  魔力: { color: '#9f9bff', motif: 'moon' },
  阵法: { color: '#c48bff', motif: 'sun' },
  召唤: { color: '#d094ff', motif: 'summon' },
  技巧: { color: '#ffe07d', motif: 'slash' },
  体魄: { color: '#59de96', motif: 'ward' },
  奇遇: { color: '#f58bff', motif: 'flower' },
};
