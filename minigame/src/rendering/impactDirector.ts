import type { MotionSettings } from '@shared/autochess/playback/feedback';
import type { Point } from '@shared/autochess/playback/visuals';
import type { Quality } from './combatMotion';
import {
  RingPool,
  SparkPool,
  clamp01,
  drawImpactCross,
  drawOrientedSlash,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  hexToRgba,
  lerp,
  liftHex,
} from './motionPrimitives';

export type ImpactTier = 'light' | 'heavy' | 'crit' | 'ko' | 'block' | 'ultimate';

export interface CameraTransform {
  x: number;
  y: number;
  scale: number;
}

export interface UnitImpactSample {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  flashColor: string | null;
  flashAlpha: number;
  hpBarShake: number;
  hpBarFlash: number;
}

export interface BallisticPopupTransform {
  ox: number;
  oy: number;
  scale: number;
  tilt: number;
}

interface CameraKick {
  dx: number;
  dy: number;
  kickMag: number;
  jitterMag: number;
  zoom: number;
  start: number;
  duration: number;
  seed: number;
  priority: number;
}

interface HitRecord {
  dx: number;
  dy: number;
  tier: ImpactTier;
  start: number;
  holdMs: number;
  duration: number;
  seed: number;
}

interface LungeRecord {
  dx: number;
  dy: number;
  ranged: boolean;
  tier: ImpactTier;
  start: number;
  duration: number;
}

interface ActiveImpactGraphic {
  kind: 'cross' | 'slash' | 'muzzle';
  x: number;
  y: number;
  radius: number;
  angle: number;
  color: string;
  start: number;
  duration: number;
  heavy: boolean;
}

interface VignettePulse {
  start: number;
  duration: number;
  alpha: number;
  color: string;
}

const TIER_PRIORITY: Record<ImpactTier, number> = {
  light: 1,
  block: 2,
  heavy: 3,
  crit: 4,
  ko: 5,
  ultimate: 5,
};

export function classifyDamageTier(
  crit: boolean,
  damage: number,
  maxHp: number,
  kill = false,
): ImpactTier {
  if (kill) return 'ko';
  if (crit) return 'crit';
  if (maxHp > 0 && damage >= Math.max(6, maxHp * 0.25)) return 'heavy';
  return 'light';
}

/**
 * Computes directional ballistic arc offset, overshoot pop scale, and subtle impact tilt
 * for floating damage/heal numbers.
 */
export function ballisticPopupOffset(
  dx: number,
  dy: number,
  t: number,
  tier: ImpactTier,
  comboIndex = 0,
  minimal = false,
): BallisticPopupTransform {
  if (minimal) {
    return { ox: 0, oy: 0, scale: 1, tilt: 0 };
  }
  const c = clamp01(t);
  const isCrit = tier === 'crit' || tier === 'ko';
  const isHeavy = tier === 'heavy';
  const horizDir = Math.abs(dx) > 0.15 ? Math.sign(dx) : ((comboIndex % 2) ? 1 : -1);
  const spread = isCrit ? 22 : isHeavy ? 16 : 11;
  const comboKick = Math.min(3, comboIndex) * 4;
  const ox = horizDir * easeOutCubic(c) * (spread + comboKick) + (dy * 0.12 * c);
  // Upward ballistic launch with gentle gravity settle
  const peak = isCrit ? 34 : isHeavy ? 26 : 19;
  const oy = -(Math.sin(Math.min(1, c * 1.15) * Math.PI * 0.72) * peak + easeOutCubic(c) * (isCrit ? 12 : 7));

  const comboScale = 1 + Math.min(4, comboIndex) * 0.055;
  let scale = 1;
  if (isCrit) {
    scale =
      c < 0.22
        ? lerp(0.54, 1.42, easeOutBack(c / 0.22, 1.9))
        : c < 0.42
          ? lerp(1.42, 1.08, (c - 0.22) / 0.2)
          : lerp(1.08, 0.98, (c - 0.42) / 0.58);
  } else if (isHeavy) {
    scale =
      c < 0.2
        ? lerp(0.68, 1.24, easeOutBack(c / 0.2, 1.6))
        : lerp(1.24, 1.0, (c - 0.2) / 0.8);
  } else {
    scale =
      c < 0.18
        ? lerp(0.78, 1.12, easeOutBack(c / 0.18, 1.35))
        : lerp(1.12, 1.0, (c - 0.18) / 0.82);
  }
  scale *= comboScale;

  // Brief dynamic impact tilt that straightens out cleanly as the number settles
  const tiltFade = Math.max(0, 1 - c * 1.8);
  const tilt = (isCrit ? 0.085 : isHeavy ? 0.05 : 0.025) * horizDir * tiltFade;
  return { ox, oy, scale, tilt };
}

/**
 * Shared WeChat MiniGame Hit-Feel Director.
 * Coordinates 2D directional camera impulse + zoom-punch, two-phase hit-stop micro-jitter & knockback,
 * non-linear attack lunges / ranged recoil, high-contrast impact crosses / oriented slashes,
 * and safe focus vignette pulses across AutoChess, Classic, and Melee modes.
 */
export class ImpactDirector {
  private kicks: CameraKick[] = [];
  private hits = new Map<string, HitRecord>();
  private lunges = new Map<string, LungeRecord>();
  private graphics: ActiveImpactGraphic[] = [];
  private vignette: VignettePulse | null = null;
  private combos = new Map<string, { count: number; lastAt: number; dx: number; dy: number }>();
  private seedCounter = 1;

  get hasActive(): boolean {
    return (
      this.kicks.length > 0 ||
      this.hits.size > 0 ||
      this.lunges.size > 0 ||
      this.graphics.length > 0 ||
      this.vignette !== null
    );
  }

  clear(): void {
    this.kicks.length = 0;
    this.hits.clear();
    this.lunges.clear();
    this.graphics.length = 0;
    this.vignette = null;
    this.combos.clear();
  }

  prune(now: number, quality: Quality): void {
    if (quality === 'minimal') {
      this.clear();
      return;
    }
    this.kicks = this.kicks.filter(k => now < k.start + k.duration).slice(-6);
    for (const [uid, h] of this.hits) {
      if (now >= h.start + h.duration) this.hits.delete(uid);
    }
    for (const [uid, l] of this.lunges) {
      if (now >= l.start + l.duration) this.lunges.delete(uid);
    }
    this.graphics = this.graphics.filter(g => now < g.start + g.duration).slice(-18);
    if (this.vignette && now >= this.vignette.start + this.vignette.duration) {
      this.vignette = null;
    }
    for (const [uid, c] of this.combos) {
      if (now - c.lastAt > 750) this.combos.delete(uid);
    }
  }

  private nextSeed(): number {
    this.seedCounter = (this.seedCounter * 1664525 + 1013904223) >>> 0;
    return (this.seedCounter % 997) * 0.017;
  }

  private pushCameraKick(dx: number, dy: number, tier: ImpactTier, now: number, speed: number): void {
    const speedScale = speed >= 4 ? 0.41 : speed >= 2 ? 0.77 : 1;
    const spec: Record<ImpactTier, { kick: number; jitter: number; zoom: number; dur: number }> = {
      light: { kick: 2.3, jitter: 1.3, zoom: 0, dur: 110 },
      block: { kick: 2.8, jitter: 1.65, zoom: 0, dur: 120 },
      heavy: { kick: 4.6, jitter: 2.75, zoom: 0.01, dur: 158 },
      crit: { kick: 6.7, jitter: 4.05, zoom: 0.018, dur: 205 },
      ko: { kick: 7.9, jitter: 5.0, zoom: 0.023, dur: 248 },
      ultimate: { kick: 6.1, jitter: 3.55, zoom: 0.0165, dur: 220 },
    };
    const cfg = spec[tier];
    const len = Math.hypot(dx, dy) || 1;
    this.kicks.push({
      dx: dx / len,
      dy: dy / len,
      kickMag: cfg.kick * speedScale,
      jitterMag: cfg.jitter * speedScale,
      zoom: speed >= 4 ? 0 : cfg.zoom * speedScale,
      start: now,
      duration: Math.max(70, Math.round(cfg.dur * (speed >= 4 ? 0.65 : 1))),
      seed: this.nextSeed(),
      priority: TIER_PRIORITY[tier],
    });
    if (this.kicks.length > 5) this.kicks.shift();
  }

  private pushGraphic(g: ActiveImpactGraphic): void {
    this.graphics.push(g);
    if (this.graphics.length > 18) this.graphics.shift();
  }

  private pushVignette(now: number, tier: ImpactTier, quality: Quality, speed: number): void {
    if (quality !== 'standard' || speed >= 4) return;
    if (tier !== 'crit' && tier !== 'ko' && tier !== 'ultimate') return;
    const nextAlpha = tier === 'ko' ? 0.28 : tier === 'ultimate' ? 0.24 : 0.2;
    const nextDur = tier === 'ko' ? 210 : 150;
    const color = tier === 'ko' ? '#1c0610' : '#070917';
    if (!this.vignette || now - this.vignette.start > 60 || nextAlpha >= this.vignette.alpha) {
      this.vignette = { start: now, duration: nextDur, alpha: nextAlpha, color };
    }
  }

  /** Registers an attack initiation (non-linear anticipation/lunge or ranged recoil + muzzle flash). */
  triggerAttack(
    uid: string,
    dx: number,
    dy: number,
    ranged: boolean,
    now: number,
    quality: Quality,
    speed: number,
    originPt?: Point | null,
    color = '#ffe081',
    cell = 48,
    tier: ImpactTier = 'light',
  ): void {
    if (quality === 'minimal') return;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dx / len;
    const ny = dy / len;
    this.lunges.set(uid, {
      dx: nx,
      dy: ny,
      ranged,
      tier,
      start: now,
      duration: ranged ? (speed >= 4 ? 110 : 190) : (speed >= 4 ? 120 : 230),
    });
    if (ranged && originPt && speed < 4) {
      this.pushGraphic({
        kind: 'muzzle',
        x: originPt.x + nx * cell * 0.28,
        y: originPt.y + ny * cell * 0.28,
        radius: cell * 0.28,
        angle: Math.atan2(ny, nx),
        color,
        start: now,
        duration: 120,
        heavy: tier !== 'light',
      });
    }
  }

  /** Registers a combat hit with directional knockback, hit-stop micro-jitter, impact cross, and oriented slash. */
  triggerHit(
    uid: string | undefined,
    dx: number,
    dy: number,
    tier: ImpactTier,
    now: number,
    quality: Quality,
    speed: number,
    opts: {
      targetPt?: Point | null;
      color?: string;
      cell?: number;
      slash?: boolean;
      sparks?: SparkPool;
      rings?: RingPool;
    } = {},
  ): number {
    if (quality === 'minimal') return 0;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dx / len;
    const ny = dy / len;

    // Update rapid multi-hit combo counter for escalating popup feel
    let combo = 0;
    if (uid) {
      const prev = this.combos.get(uid);
      if (prev && now - prev.lastAt <= 650) {
        combo = prev.count + 1;
      }
      this.combos.set(uid, { count: combo, lastAt: now, dx: nx, dy: ny });

      const holdMs =
        speed >= 4
          ? 0
          : tier === 'crit' || tier === 'ko'
            ? 56
            : tier === 'heavy'
              ? 36
              : 18;
      const duration =
        tier === 'crit' || tier === 'ko' ? 290 : tier === 'heavy' ? 240 : 190;
      const existing = this.hits.get(uid);
      if (!existing || TIER_PRIORITY[tier] >= TIER_PRIORITY[existing.tier] || now - existing.start > 40) {
        this.hits.set(uid, {
          dx: nx,
          dy: ny,
          tier,
          start: now,
          holdMs,
          duration,
          seed: this.nextSeed(),
        });
      }
    }

    this.pushCameraKick(nx, ny, tier, now, speed);
    this.pushVignette(now, tier, quality, speed);

    const pt = opts.targetPt;
    if (pt) {
      const cell = opts.cell ?? 48;
      const color = opts.color ?? (tier === 'crit' ? '#ffe081' : '#ff99b2');
      const ang = Math.atan2(ny, nx);
      const isHeavy = tier === 'heavy' || tier === 'crit' || tier === 'ko';

      // High-contrast crisp impact cross on every hit (scaled by tier)
      this.pushGraphic({
        kind: 'cross',
        x: pt.x,
        y: pt.y,
        radius: cell * (tier === 'crit' || tier === 'ko' ? 0.62 : tier === 'heavy' ? 0.48 : 0.34),
        angle: ang,
        color: tier === 'crit' ? '#ffe38a' : color,
        start: now,
        duration: isHeavy ? 170 : 125,
        heavy: isHeavy,
      });

      // Direction-aligned crescent slash for melee / slash attacks
      if (opts.slash) {
        this.pushGraphic({
          kind: 'slash',
          x: pt.x,
          y: pt.y,
          radius: cell * (isHeavy ? 0.64 : 0.48),
          angle: ang,
          color: tier === 'crit' ? '#ffe081' : color,
          start: now,
          duration: isHeavy ? 210 : 160,
          heavy: isHeavy,
        });
      }

      // Layered shockwave ring & high-velocity streak sparks when pools are provided
      if (opts.rings) {
        const ringColor = tier === 'crit' ? '#ffe081' : color;
        const r1 = cell * (tier === 'crit' || tier === 'ko' ? 0.72 : tier === 'heavy' ? 0.54 : 0.4);
        opts.rings.spawn(
          pt.x,
          pt.y,
          cell * 0.12,
          r1,
          ringColor,
          isHeavy ? 270 : 190,
          tier === 'crit' ? 2.8 : tier === 'heavy' ? 2.2 : 1.7,
          Boolean(isHeavy && speed < 4),
        );
      }

      if (opts.sparks) {
        const speedFactor = speed >= 4 ? 0.25 : speed >= 2 ? 0.6 : 1;
        const baseCount =
          quality === 'standard'
            ? tier === 'crit' || tier === 'ko'
              ? 14
              : tier === 'heavy'
                ? 9
                : 6
            : tier === 'crit' || tier === 'ko'
              ? 6
              : tier === 'heavy'
                ? 4
                : 2;
        const count = Math.max(speed < 4 ? 2 : 0, Math.round(baseCount * speedFactor));
        if (count > 0) {
          // Fast directional streaks blasting through the target
          opts.sparks.burst(pt.x, pt.y, tier === 'crit' ? '#ffea9e' : liftHex(color, 0.25), count, {
            speedMin: isHeavy ? 0.11 : 0.08,
            speedMax: tier === 'crit' ? 0.34 : tier === 'heavy' ? 0.26 : 0.2,
            sizeMin: 1.8,
            sizeMax: tier === 'crit' ? 4.2 : 3.2,
            lifeMin: 130,
            lifeMax: tier === 'crit' ? 310 : 220,
            shape: 'streak',
            baseAngle: ang,
            spread: tier === 'crit' ? Math.PI * 1.65 : Math.PI * 0.82,
            gravity: 0.00005,
            drag: 0.91,
          });
          // Extra crisp diamond scatter on crits/heavy hits
          if (isHeavy && quality === 'standard' && speed < 4) {
            opts.sparks.burst(pt.x, pt.y, '#ffffff', tier === 'crit' ? 5 : 3, {
              speedMin: 0.06,
              speedMax: 0.2,
              sizeMin: 1.8,
              sizeMax: 3.4,
              lifeMin: 150,
              lifeMax: 290,
              shape: 'diamond',
              baseAngle: ang + Math.PI,
              spread: Math.PI * 1.4,
              gravity: 0.00007,
              drag: 0.93,
            });
          }
        }
      }
    }
    return combo;
  }

  /** Registers a crisp shield/block parry impact (tangential ricochet sparks + recoil). */
  triggerBlock(
    uid: string | undefined,
    dx: number,
    dy: number,
    now: number,
    quality: Quality,
    speed: number,
    targetPt?: Point | null,
    cell = 48,
    sparks?: SparkPool,
    rings?: RingPool,
  ): void {
    if (quality === 'minimal') return;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dx / len;
    const ny = dy / len;
    this.pushCameraKick(-nx, -ny, 'block', now, speed);
    if (uid) {
      this.hits.set(uid, {
        dx: -nx,
        dy: -ny,
        tier: 'block',
        start: now,
        holdMs: speed >= 4 ? 0 : 24,
        duration: 170,
        seed: this.nextSeed(),
      });
    }
    if (targetPt) {
      const ang = Math.atan2(ny, nx);
      this.pushGraphic({
        kind: 'cross',
        x: targetPt.x + nx * cell * 0.24,
        y: targetPt.y + ny * cell * 0.24,
        radius: cell * 0.36,
        angle: ang + Math.PI / 2,
        color: '#8beeff',
        start: now,
        duration: 130,
        heavy: false,
      });
      rings?.spawn(targetPt.x, targetPt.y, cell * 0.18, cell * 0.52, '#7ce8ff', 210, 2.2, false);
      if (sparks) {
        const count = quality === 'standard' ? (speed >= 4 ? 2 : 7) : 3;
        // Tangential sparks glancing off the shield arc
        sparks.burst(targetPt.x + nx * cell * 0.26, targetPt.y + ny * cell * 0.26, '#c7f7ff', count, {
          speedMin: 0.09,
          speedMax: 0.24,
          sizeMin: 1.6,
          sizeMax: 3.1,
          lifeMin: 120,
          lifeMax: 240,
          shape: 'streak',
          baseAngle: ang + Math.PI * 0.5,
          spread: Math.PI * 0.55,
          drag: 0.91,
        });
      }
    }
  }

  /** Registers a lethal defeat or sunset burst explosion. */
  triggerKo(
    dx: number,
    dy: number,
    now: number,
    quality: Quality,
    speed: number,
    targetPt?: Point | null,
    color = '#ff7c9c',
    cell = 48,
    sparks?: SparkPool,
    rings?: RingPool,
  ): void {
    if (quality === 'minimal') return;
    this.pushCameraKick(dx, dy, 'ko', now, speed);
    this.pushVignette(now, 'ko', quality, speed);
    if (targetPt) {
      this.pushGraphic({
        kind: 'cross',
        x: targetPt.x,
        y: targetPt.y,
        radius: cell * 0.72,
        angle: Math.atan2(dy, dx),
        color,
        start: now,
        duration: 210,
        heavy: true,
      });
      rings?.spawn(targetPt.x, targetPt.y, cell * 0.14, cell * 0.88, color, 340, 2.8, speed < 4);
      if (sparks) {
        const speedFactor = speed >= 4 ? 0.3 : speed >= 2 ? 0.65 : 1;
        const base = quality === 'standard' ? 18 : 7;
        const count = Math.max(speed < 4 ? 4 : 0, Math.round(base * speedFactor));
        if (count > 0) {
          sparks.burst(targetPt.x, targetPt.y, liftHex(color, 0.22), count, {
            speedMin: 0.06,
            speedMax: 0.24,
            sizeMin: 2.0,
            sizeMax: 4.2,
            lifeMin: 200,
            lifeMax: 430,
            shape: 'diamond',
            gravity: -0.00004,
            drag: 0.93,
          });
        }
      }
    }
  }

  /** Links an Ultimate Cut-in arrival to board camera punch & caster shockwave. */
  triggerUltimate(
    now: number,
    quality: Quality,
    speed: number,
    dirX = 1,
    originPt?: Point | null,
    color = '#f4c86a',
    cell = 48,
    rings?: RingPool,
  ): void {
    if (quality === 'minimal') return;
    this.pushCameraKick(dirX, 0.2, 'ultimate', now, speed);
    this.pushVignette(now, 'ultimate', quality, speed);
    if (originPt) {
      rings?.spawn(originPt.x, originPt.y, cell * 0.15, cell * 1.15, color, 360, 2.8, true);
      this.pushGraphic({
        kind: 'cross',
        x: originPt.x,
        y: originPt.y,
        radius: cell * 0.68,
        angle: 0,
        color,
        start: now,
        duration: 220,
        heavy: true,
      });
    }
  }

  /** Returns the combined 2D camera offset and micro zoom-punch scale. */
  sampleCamera(
    now: number,
    settings: MotionSettings & { shakeScale?: number },
    quality: Quality,
  ): CameraTransform {
    if (!settings.shake || quality === 'minimal' || !this.kicks.length) {
      return { x: 0, y: 0, scale: 1 };
    }
    const rawUserScale = settings.shakeScale;
    const userScale =
      typeof rawUserScale === 'number' && Number.isFinite(rawUserScale)
        ? Math.max(0.25, Math.min(2, rawUserScale))
        : 1;
    let x = 0;
    let y = 0;
    let zoom = 0;
    const scaleFactor = (quality === 'smooth' ? 0.68 : 1) * userScale;

    for (const k of this.kicks) {
      const age = now - k.start;
      if (age < 0 || age >= k.duration) continue;
      const t = age / k.duration;
      // Fast punch out along hit vector, then damped rebound
      const kickEnv =
        t < 0.24
          ? easeOutExpo(t / 0.24)
          : Math.cos(((t - 0.24) / 0.76) * Math.PI * 1.5) * (1 - (t - 0.24) / 0.76);
      const decay = (1 - t) * (1 - t);
      const jitterX = Math.sin(t * 42 + k.seed) * k.jitterMag * decay;
      const jitterY = Math.cos(t * 37 + k.seed * 1.7) * k.jitterMag * 0.78 * decay;

      x += (k.dx * k.kickMag * kickEnv + jitterX) * scaleFactor;
      y += (k.dy * k.kickMag * kickEnv + jitterY) * scaleFactor;

      if (k.zoom > 0) {
        const zEnv = t < 0.22 ? easeOutCubic(t / 0.22) : 1 - easeOutCubic((t - 0.22) / 0.78);
        zoom = Math.max(zoom, k.zoom * zEnv * scaleFactor);
      }
    }

    // Clamp proportionally to user shake scale while keeping the board crisp inside its viewport clip
    const maxX = Math.min(16, 10.5 * userScale);
    const maxY = Math.min(12, 8 * userScale);
    const maxZoom = Math.min(0.038, 0.026 * userScale);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
      scale: 1 + Math.min(maxZoom, zoom),
    };
  }

  /** Returns current unit knockback, hit-stop micro-jitter, attack lunge, flash & HP-bar shock. */
  sampleUnit(uid: string, now: number, quality: Quality): UnitImpactSample {
    let dx = 0;
    let dy = 0;
    let sx = 1;
    let sy = 1;
    let flashColor: string | null = null;
    let flashAlpha = 0;
    let hpBarShake = 0;
    let hpBarFlash = 0;

    if (quality === 'minimal') {
      return { dx, dy, sx, sy, flashColor, flashAlpha, hpBarShake, hpBarFlash };
    }

    // 1. Attacking unit non-linear anticipation -> snappy lunge -> rebound (or ranged recoil)
    const lunge = this.lunges.get(uid);
    if (lunge) {
      const age = now - lunge.start;
      if (age >= 0 && age < lunge.duration) {
        const t = age / lunge.duration;
        if (lunge.ranged) {
          // Crisp cast recoil backwards + brief cast swell
          const recoil = t < 0.28 ? easeOutExpo(t / 0.28) : 1 - easeOutCubic((t - 0.28) / 0.72);
          dx -= lunge.dx * recoil * 5.2;
          dy -= lunge.dy * recoil * 4.2;
          sx += recoil * 0.1;
          sy -= recoil * 0.06;
        } else {
          // Melee anticipation pull-back -> explosive strike -> elastic follow-through
          if (t < 0.24) {
            const p = Math.sin((t / 0.24) * Math.PI * 0.5);
            dx -= lunge.dx * p * 5.5;
            dy -= lunge.dy * p * 4.5;
            sx *= 1 - p * 0.11;
            sy *= 1 + p * 0.1;
          } else if (t < 0.52) {
            const p = easeOutExpo((t - 0.24) / 0.28);
            dx += lunge.dx * lerp(-5.5, 11.5, p);
            dy += lunge.dy * lerp(-4.5, 9.0, p);
            sx *= 1 + p * 0.16;
            sy *= 1 - p * 0.11;
          } else {
            const p = easeOutCubic((t - 0.52) / 0.48);
            dx += lunge.dx * lerp(11.5, 0, p);
            dy += lunge.dy * lerp(9.0, 0, p);
            sx *= lerp(1.16, 1, p);
            sy *= lerp(0.89, 1, p);
          }
        }
      }
    }

    // 2. Defending unit two-phase hit-stop micro-jitter -> directional knockback & squash-stretch
    const hit = this.hits.get(uid);
    if (hit) {
      const age = now - hit.start;
      if (age >= 0 && age < hit.duration) {
        const isCrit = hit.tier === 'crit' || hit.tier === 'ko';
        const isHeavy = hit.tier === 'heavy';
        const isBlock = hit.tier === 'block';
        const knockMag = isCrit ? 15.5 : isHeavy ? 11.2 : isBlock ? 5.5 : 7.8;

        if (age < hit.holdMs && hit.holdMs > 0) {
          // Phase A: Hit-stop micro-jitter in place + peak squash + hot flash
          const jt = age / hit.holdMs;
          const vib = Math.sin(age * 0.72 + hit.seed) * (isCrit ? 4.8 : isHeavy ? 3.5 : 2.2);
          dx += -hit.dy * vib + hit.dx * 2.2;
          dy += hit.dx * vib + hit.dy * 1.8;
          sx *= 1 + (isCrit ? 0.3 : isHeavy ? 0.22 : 0.14) * (1 - jt * 0.2);
          sy *= 1 - (isCrit ? 0.25 : isHeavy ? 0.18 : 0.12) * (1 - jt * 0.2);
          flashColor = isBlock ? '#96f2ff' : isCrit ? '#fff0a8' : '#ffffff';
          flashAlpha = isCrit ? 0.86 : isHeavy ? 0.74 : 0.6;
          hpBarShake = Math.sin(age * 0.85) * (isCrit ? 3.2 : isHeavy ? 2.4 : 1.6);
          hpBarFlash = isBlock ? 0 : 1;
        } else {
          // Phase B: Directional burst knockback + damped elastic snapback
          const moveT = clamp01((age - hit.holdMs) / Math.max(1, hit.duration - hit.holdMs));
          const impulse =
            moveT < 0.28
              ? easeOutExpo(moveT / 0.28)
              : Math.pow(1 - (moveT - 0.28) / 0.72, 1.75) * Math.cos((moveT - 0.28) * Math.PI * 1.4);
          dx += hit.dx * knockMag * impulse;
          dy += hit.dy * knockMag * impulse - Math.sin(moveT * Math.PI) * (isCrit ? 4.2 : 2.2);

          const squash = Math.sin(moveT * Math.PI) * (1 - moveT);
          sx *= 1 + squash * (isCrit ? 0.28 : isHeavy ? 0.2 : 0.14);
          sy *= 1 - squash * (isCrit ? 0.22 : isHeavy ? 0.16 : 0.11);

          if (moveT < 0.42) {
            const f = 1 - moveT / 0.42;
            flashColor = isBlock ? '#96f2ff' : isCrit ? '#ffe28c' : '#ffffff';
            flashAlpha = f * (isCrit ? 0.72 : isHeavy ? 0.56 : 0.44);
          }
          if (!isBlock && moveT < 0.55) {
            const hf = 1 - moveT / 0.55;
            hpBarShake = Math.sin(moveT * Math.PI * 5) * hf * (isCrit ? 2.8 : isHeavy ? 2.0 : 1.3);
            hpBarFlash = moveT < 0.25 ? 1 - moveT / 0.25 : 0;
          }
        }
      }
    }

    return { dx, dy, sx, sy, flashColor, flashAlpha, hpBarShake, hpBarFlash };
  }

  /** Returns the last recorded hit direction & combo count for a unit's ballistic damage popup. */
  popupMeta(uid: string, now: number): { dx: number; dy: number; combo: number } {
    const c = this.combos.get(uid);
    if (!c || now - c.lastAt > 750) return { dx: 0, dy: -1, combo: 0 };
    return { dx: c.dx, dy: c.dy, combo: c.count };
  }

  /** Renders crisp high-contrast impact crosses, oriented slashes, and cast muzzle flashes. */
  renderImpactLayer(ctx: WxCanvasRenderingContext2D, now: number, quality: Quality): void {
    if (quality === 'minimal' || !this.graphics.length) return;
    for (const g of this.graphics) {
      const t = clamp01((now - g.start) / Math.max(1, g.duration));
      if (t <= 0 || t >= 1) continue;
      if (g.kind === 'cross') {
        drawImpactCross(ctx, g.x, g.y, g.radius, g.angle, g.color, t, quality, g.heavy);
      } else if (g.kind === 'slash') {
        drawOrientedSlash(ctx, g.x, g.y, g.radius, g.angle, g.color, t, quality, g.heavy);
      } else if (g.kind === 'muzzle') {
        drawImpactCross(ctx, g.x, g.y, g.radius, g.angle, g.color, t, quality, false);
      }
    }
  }

  /** Renders a subtle, zero-gradient 4-edge focus vignette on crits / KOs / ultimates. */
  renderVignette(
    ctx: WxCanvasRenderingContext2D,
    bounds: { x: number; y: number; w: number; h: number },
    now: number,
    quality: Quality,
  ): void {
    if (quality !== 'standard' || !this.vignette) return;
    const t = clamp01((now - this.vignette.start) / Math.max(1, this.vignette.duration));
    if (t >= 1) return;
    const env = t < 0.25 ? t / 0.25 : 1 - easeOutCubic((t - 0.25) / 0.75);
    const alpha = this.vignette.alpha * env;
    if (alpha <= 0.01) return;

    const edge = Math.max(18, Math.round(Math.min(bounds.w, bounds.h) * 0.085));
    ctx.save();
    ctx.fillStyle = hexToRgba(this.vignette.color, alpha);
    // Outer frame strips
    ctx.fillRect(bounds.x, bounds.y, bounds.w, edge);
    ctx.fillRect(bounds.x, bounds.y + bounds.h - edge, bounds.w, edge);
    ctx.fillRect(bounds.x, bounds.y + edge, edge, bounds.h - edge * 2);
    ctx.fillRect(bounds.x + bounds.w - edge, bounds.y + edge, edge, bounds.h - edge * 2);
    // Soft inner feather strips
    ctx.fillStyle = hexToRgba(this.vignette.color, alpha * 0.42);
    const inner = Math.round(edge * 0.65);
    ctx.fillRect(bounds.x + edge, bounds.y + edge, bounds.w - edge * 2, inner);
    ctx.fillRect(bounds.x + edge, bounds.y + bounds.h - edge - inner, bounds.w - edge * 2, inner);
    ctx.fillRect(bounds.x + edge, bounds.y + edge + inner, inner, bounds.h - (edge + inner) * 2);
    ctx.fillRect(bounds.x + bounds.w - edge - inner, bounds.y + edge + inner, inner, bounds.h - (edge + inner) * 2);
    ctx.restore();
  }
}
