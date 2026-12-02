import type { AutoChessCommanderSummary, AutoChessCombatSnapshot } from '@shared/autochess/types';
import type { Point } from '@shared/autochess/playback/visuals';
import type { Quality } from './combatMotion';
import {
  BeamPool,
  RingPool,
  SparkPool,
  SpringValue,
  clamp01,
  drawStarburst,
  easeOutBack,
  easeOutCubic,
  hexToRgba,
  lerp,
} from './motionPrimitives';
import { PALETTE, drawClippedText } from './ui';

interface CommanderAnimState {
  displayHp: number;
  lagHp: number;
  hpChangedAt: number;
  lastHp: number;
  displayY: SpringValue;
  hitAt: number;
  hitDmg: number;
  eliminatedAt: number;
  wasEliminated: boolean;
}

/**
 * Choreographs end-of-round commander damage volleys, animated commander leaderboard rows,
 * elimination stamps, victory sunburst rays, champion confetti, and ranked LP / shield drama.
 */
export class EndgameChoreographer {
  readonly beams = new BeamPool();
  readonly rings = new RingPool();
  readonly sparks = new SparkPool();
  private readonly cmdState = new Map<string, CommanderAnimState>();
  private lastTick = 0;
  private volleyPendingUntil = 0;
  private confettiCarry = 0;

  clear(): void {
    this.beams.clear();
    this.rings.clear();
    this.sparks.clear();
    this.cmdState.clear();
    this.lastTick = 0;
    this.volleyPendingUntil = 0;
    this.confettiCarry = 0;
  }

  get hasActive(): boolean {
    return (
      this.beams.active > 0 ||
      this.rings.active > 0 ||
      this.sparks.active > 0 ||
      Date.now() < this.volleyPendingUntil
    );
  }

  isVolleyBlocking(now: number): boolean {
    return now < this.volleyPendingUntil;
  }

  skipVolley(): void {
    this.volleyPendingUntil = 0;
  }

  /** Syncs commander HP / elimination / rank positions with smooth ghost bars & row sliding. */
  syncCommanders(
    list: AutoChessCommanderSummary[],
    baseY: number,
    rowPitch: number,
    now: number,
    quality: Quality,
  ): void {
    const seen = new Set<string>();
    list.forEach((c, i) => {
      seen.add(c.id);
      const targetY = baseY + i * rowPitch;
      let st = this.cmdState.get(c.id);
      if (!st) {
        st = {
          displayHp: c.hp,
          lagHp: c.hp,
          hpChangedAt: -Infinity,
          lastHp: c.hp,
          displayY: new SpringValue(targetY),
          hitAt: -Infinity,
          hitDmg: 0,
          eliminatedAt: c.eliminated ? 0 : -Infinity,
          wasEliminated: c.eliminated,
        };
        this.cmdState.set(c.id, st);
      } else {
        st.displayY.target = targetY;
        if (quality === 'minimal') st.displayY.snap(targetY);
        if (c.hp < st.lastHp) {
          st.hitDmg = st.lastHp - c.hp;
          st.hitAt = now;
          st.hpChangedAt = now;
        } else if (c.hp > st.lastHp) {
          st.lagHp = c.hp;
        }
        st.lastHp = c.hp;
        st.displayHp = c.hp;
        if (c.eliminated && !st.wasEliminated) {
          st.wasEliminated = true;
          st.eliminatedAt = now;
        }
      }
    });
    for (const id of this.cmdState.keys()) {
      if (!seen.has(id)) this.cmdState.delete(id);
    }
  }

  getCommanderAnim(id: string, fallbackY: number, now: number, quality: Quality): {
    y: number;
    lagHp: number;
    hitShake: number;
    hitFlash: number;
    hitDmg: number;
    dmgPopupAlpha: number;
    dmgPopupLift: number;
    elimStampScale: number;
  } {
    const st = this.cmdState.get(id);
    if (!st) {
      return {
        y: fallbackY,
        lagHp: 0,
        hitShake: 0,
        hitFlash: 0,
        hitDmg: 0,
        dmgPopupAlpha: 0,
        dmgPopupLift: 0,
        elimStampScale: 1,
      };
    }
    if (quality === 'minimal') {
      st.lagHp = st.displayHp;
      return {
        y: st.displayY.target,
        lagHp: st.displayHp,
        hitShake: 0,
        hitFlash: 0,
        hitDmg: 0,
        dmgPopupAlpha: 0,
        dmgPopupLift: 0,
        elimStampScale: 1,
      };
    }
    const lagT = clamp01((now - st.hpChangedAt - 120) / 480);
    const lagHp = st.lagHp > st.displayHp ? lerp(st.lagHp, st.displayHp, easeOutCubic(lagT)) : st.displayHp;
    if (lagT >= 1) st.lagHp = st.displayHp;

    const hitAge = now - st.hitAt;
    const hitT = hitAge >= 0 && hitAge < 380 ? hitAge / 380 : 1;
    const hitShake = hitT < 1 ? Math.sin(hitT * Math.PI * 6) * (1 - hitT) * 4.5 : 0;
    const hitFlash = hitT < 0.55 ? (1 - hitT / 0.55) * 0.55 : 0;

    const popT = hitAge >= 0 && hitAge < 700 ? hitAge / 700 : 1;
    const dmgPopupAlpha = popT < 1 ? 1 - popT * popT : 0;
    const dmgPopupLift = easeOutCubic(popT) * 14;

    const elimAge = now - st.eliminatedAt;
    const elimStampScale =
      st.eliminatedAt > 0 && elimAge >= 0 && elimAge < 320
        ? lerp(2.1, 1.0, easeOutBack(elimAge / 320))
        : 1;

    return {
      y: st.displayY.value,
      lagHp,
      hitShake,
      hitFlash,
      hitDmg: st.hitDmg,
      dmgPopupAlpha,
      dmgPopupLift,
      elimStampScale,
    };
  }

  /**
   * Launches luminous damage orbs from surviving winning pieces on the board toward
   * the losing commander's target coordinate.
   */
  launchCommanderVolley(
    snapshot: AutoChessCombatSnapshot | null,
    won: boolean,
    damage: number,
    cellCenter: (coord: string) => Point | null,
    targetPt: Point,
    now: number,
    quality: Quality,
    onImpact?: () => void,
  ): void {
    if (quality === 'minimal' || damage <= 0 || !snapshot) return;
    const winTeam = won ? 'Y' : 'X';
    const survivors = snapshot.units
      .filter(u => u.team === winTeam && u.hp > 0)
      .map(u => cellCenter(u.coord))
      .filter((pt): pt is Point => !!pt);

    const origins = survivors.length ? survivors.slice(0, 4) : [{ x: 640, y: 290 }];
    const color = won ? PALETTE.gold : PALETTE.rose;
    const totalMs = 300 + Math.min(4, origins.length) * 35;
    this.volleyPendingUntil = now + Math.min(400, totalMs);

    origins.forEach((origin, i) => {
      this.rings.spawn(origin.x, origin.y, 6, 22, color, 200, 1.6, false);
      this.beams.spawnArc(origin.x, origin.y, targetPt.x, targetPt.y, color, {
        life: 300,
        delay: i * 38,
        lift: 44 + (i % 3) * 14,
        curveOffset: (i % 2 ? 1 : -1) * 22,
        size: 5,
        style: 'orb',
        onArrive: () => {
          this.rings.spawn(targetPt.x, targetPt.y, 8, 36, color, 220, 2, i === origins.length - 1);
          this.sparks.burst(targetPt.x, targetPt.y, color, quality === 'standard' ? 3 : 1, {
            shape: 'diamond', speedMax: 0.14, lifeMax: 260,
          });
          if (i === origins.length - 1) onImpact?.();
        },
      });
    });
  }

  /** Restrained celebration glints for 1st-place champion modal. */
  emitChampionConfetti(dtMs: number, quality: Quality): void {
    if (quality === 'minimal') return;
    const rate = quality === 'standard' ? 0.01 : 0.004;
    this.confettiCarry += dtMs * rate;
    const colors = ['#ffe081', '#9c86ec', '#5ce1d0', '#ff85a5'];
    while (this.confettiCarry >= 1) {
      this.confettiCarry -= 1;
      const x = 260 + Math.random() * 760;
      const y = 80 + Math.random() * 50;
      const c = colors[Math.floor(Math.random() * colors.length)];
      this.sparks.emit(
        x,
        y,
        (Math.random() - 0.5) * 0.05,
        0.04 + Math.random() * 0.05,
        c,
        2.2 + Math.random() * 2,
        1200 + Math.random() * 700,
        'diamond',
        0.00003,
        0.992,
      );
    }
  }

  triggerPromotionBurst(cx: number, cy: number, color: string, quality: Quality): void {
    if (quality === 'minimal') return;
    this.rings.spawn(cx, cy, 18, 110, color, 460, 2.6, true);
    this.sparks.burst(cx, cy, color, quality === 'standard' ? 14 : 6, {
      shape: 'diamond', speedMin: 0.05, speedMax: 0.22, sizeMin: 2, sizeMax: 4.5, lifeMin: 300, lifeMax: 620, gravity: 0.00004,
    });
  }

  triggerShieldShatter(cx: number, cy: number, quality: Quality): void {
    if (quality === 'minimal') return;
    this.rings.spawn(cx, cy, 14, 72, PALETTE.cyan, 360, 2.2, false);
    this.sparks.burst(cx, cy, '#96f2ff', quality === 'standard' ? 10 : 4, {
      shape: 'diamond', speedMin: 0.05, speedMax: 0.18, sizeMin: 2, sizeMax: 4, lifeMin: 240, lifeMax: 460, gravity: 0.00008,
    });
  }

  update(now: number, quality: Quality, celebrateChampion: boolean): void {
    const dt = this.lastTick ? Math.min(50, Math.max(0, now - this.lastTick)) : 16;
    this.lastTick = now;
    this.sparks.setQuality(quality);

    for (const st of this.cmdState.values()) {
      if (quality === 'minimal') st.displayY.snap(st.displayY.target);
      else st.displayY.step(dt, 180, 22);
    }

    if (quality === 'minimal') {
      this.beams.clear();
      this.rings.clear();
      this.sparks.clear();
      this.volleyPendingUntil = 0;
      return;
    }

    if (celebrateChampion) this.emitChampionConfetti(dt, quality);
    this.beams.update(dt);
    this.rings.update(dt);
    this.sparks.update(dt);
  }

  renderOverlay(ctx: WxCanvasRenderingContext2D, quality: Quality): void {
    if (quality === 'minimal') return;
    this.beams.render(ctx, quality);
    this.rings.render(ctx, quality);
    this.sparks.render(ctx, quality);
  }

  /** Renders subtle low-glare sunburst rays behind victory / champion titles (zero radial gradient). */
  renderVictoryCrown(
    ctx: WxCanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    color: string,
    now: number,
    quality: Quality,
  ): void {
    if (quality !== 'standard') return;
    ctx.save();
    drawStarburst(ctx, cx, cy, radius * 0.82, 10, color, 0.09, now / 4200);
    ctx.restore();
  }

  /** Renders a floating commander damage number next to a commander card (suppresses tiny <4 chip). */
  renderCommanderHitPopup(
    ctx: WxCanvasRenderingContext2D,
    x: number,
    y: number,
    dmg: number,
    alpha: number,
    lift: number,
  ): void {
    if (alpha <= 0.02 || dmg < 4) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    drawClippedText(ctx, `-${dmg}`, x, y - lift, 54, '#ff6d8d', '700 14px sans-serif', 'right', 'middle');
    ctx.restore();
  }
}
