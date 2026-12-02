import type {
  AutoChessCombatFrame,
  AutoChessCombatSnapshot,
  AutoChessPresentationStep,
  AutoChessVfxEvent,
  AutoChessVfxPopup,
} from '@shared/autochess/types';
import type { MotionSettings } from '@shared/autochess/playback/feedback';
import { IMPACT } from '@shared/autochess/playback/CombatPlayback';
import { combatCues, legacyPopups, type CombatCue } from '@shared/autochess/playback/CombatTimeline';
import { drawMotif, signatureShape } from '@shared/autochess/playback/SignatureVfx';
import { VFX_COLORS } from '@shared/autochess/playback/CanvasVfx';
import type { Point } from '@shared/autochess/playback/visuals';
import type { SkillVfx } from '@shared/classic/skillVfx';
import { isKeyMoment, motionShape, type MotionStep, type Quality } from './combatMotion';
import {
  ImpactDirector,
  ballisticPopupOffset,
  classifyDamageTier,
  type CameraTransform,
  type ImpactTier,
} from './impactDirector';
import {
  RingPool,
  SparkPool,
  SpringValue,
  clamp01,
  drawDualGlow,
  drawStarburst,
  easeOutBack,
  easeOutCubic,
  hexToRgba,
  lerp,
  liftHex,
} from './motionPrimitives';
import { PALETTE, drawClippedText, fillRoundRect, resolveFontSize, strokeRoundRect } from './ui';
import { autoChessUnitRadius } from './summonDisplay';

type CenterFn = (coord: string) => Point | null;

interface ReactionFx {
  uid: string;
  choice: 'dodge' | 'block' | 'counter';
  dx: number;
  dy: number;
  start: number;
  duration: number;
}

interface Afterimage {
  serial: string;
  x: number;
  y: number;
  team: 'Y' | 'X';
  start: number;
  duration: number;
  isSummon?: boolean;
  size?: number;
}

interface ActiveShapeCue {
  id: string;
  step: MotionStep;
  shape: SkillVfx;
  from?: string;
  to: string;
  start: number;
  duration: number;
  flight: boolean;
  key: boolean;
}

interface ActiveCallout {
  id: string;
  coord: string;
  label: string;
  color: string;
  width: number;
  start: number;
  duration: number;
}

interface ActivePopup {
  id: string;
  popup: AutoChessVfxPopup;
  label: string;
  width: number;
  numericVal?: number;
  lane: number;
  dx: number;
  dy: number;
  combo: number;
  tier: ImpactTier;
  start: number;
  duration: number;
}

function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    units += text.charCodeAt(i) > 255 ? 1.0 : 0.62;
  }
  return Math.ceil(units * fontSize);
}

function parseSignedInt(text: string): number | null {
  const m = /^([+-]?\d+)$/.exec(text.trim());
  return m ? Number(m[1]) : null;
}

function parseMagnitude(text: string): number | null {
  const m = /(\d+)/.exec(text);
  return m ? Number(m[1]) : null;
}

interface ActiveZone {
  center: string;
  radius: number;
  name: string;
  color: string;
  team?: string;
}

interface ActiveChant {
  uid: string;
  coord: string;
  targetCoord?: string;
  label: string;
  expires: number;
}

const POPUP_COLORS: Record<string, string> = {
  dmg: '#ff89a8',
  heal: '#66f2ad',
  shield: '#7fe4ff',
  summon: '#d9b5ff',
  miss: '#c5d0ee',
  immune: '#ffe49e',
  reaction: '#8ee6ff',
  mp: '#96c8ff',
  san: '#dfadff',
  moon: '#bcc4ff',
  item: '#ffdf9b',
  status: '#f5deac',
};

const PILL_POPUP_KINDS = new Set(['reaction', 'miss', 'immune', 'summon', 'item', 'status']);

function vfxKindToMotif(kind?: string): SkillVfx[0] {
  switch (kind) {
    case 'fire': return 'flare';
    case 'frost': return 'frost';
    case 'star': return 'star';
    case 'blood': return 'blood';
    case 'heal': return 'flower';
    case 'summon': return 'summon';
    case 'slash': return 'slash';
    case 'lightning': return 'bolt';
    case 'shadow': return 'moon';
    case 'shield': return 'ward';
    default: return 'star';
  }
}

/**
 * Computes content-adaptive frame pace multiplier for MatchScene's visual clock.
 * Keeps CombatPlayback untouched while giving pure moves snappier pace and multi-hit / ultimates room to breathe.
 */
export function framePaceMultiplier(
  frame: AutoChessCombatFrame | null,
  pending: number,
  speed: number,
  quality: Quality,
): number {
  if (!frame || quality === 'minimal' || speed >= 4) return 1;
  if (pending >= 5) return 1.38;
  const steps = frame.presentation;
  if (steps && steps.length > 0) {
    const hasAction = steps.some(s => ['action', 'release', 'impact', 'summon', 'revive', 'transform', 'sunset'].includes(s.kind));
    if (!hasAction && steps.some(s => s.kind === 'move')) return 1.38;
    const impacts = steps.filter(s => s.kind === 'impact').length;
    const dramatic = steps.some(s => (s.kind === 'impact' && s.crit) || ['transform', 'revive', 'summon'].includes(s.kind) || (s.kind === 'sunset' && s.change === 'burst'));
    if (impacts >= 2 || dramatic) return 0.82;
    return 1.04;
  }
  const evs = frame.vfx_events ?? [];
  if (evs.length > 0 && evs.every(e => e.type === 'move')) return 1.38;
  return 1.0;
}

/**
 * Unified 4-layer WeChat Auto-Chess Combat VFX Director.
 * Bridges both modern `presentation` steps and legacy `vfx_events` into a single dual-glow,
 * physics-pooled, high-readability rendering pipeline with zero web regressions.
 */
export class AutoChessCombatVfx {
  readonly sparks = new SparkPool();
  readonly rings = new RingPool();
  readonly impact = new ImpactDirector();
  private lastTick = 0;
  private activeFrame: AutoChessCombatFrame | null = null;
  private emittedKeys = new Set<string>();
  private shapes: ActiveShapeCue[] = [];
  private callouts: ActiveCallout[] = [];
  private popups: ActivePopup[] = [];
  private reactions = new Map<string, ReactionFx>();
  private afterimages: Afterimage[] = [];
  private chants = new Map<string, ActiveChant>();
  private projectedZones = new Map<string, ActiveZone>();
  private flashPulse: { x: number; y: number; color: string; start: number; duration: number; radius: number } | null = null;

  private combatStartAt = 0;
  private overtimeTriggeredRound = -1;
  private overtimeBannerAt = -Infinity;
  private readonly tugRatio = new SpringValue(0.5);
  private lastYAlive = 0;
  private lastXAlive = 0;
  private lastSpeed: 1 | 2 | 4 = 1;

  private scaledBurst(baseStandard: number, baseSmooth: number, quality: Quality, speed: number): number {
    if (quality === 'minimal') return 0;
    const base = quality === 'standard' ? baseStandard : baseSmooth;
    const factor = speed >= 4 ? 0.25 : speed >= 2 ? 0.55 : 1;
    return Math.max(base > 0 && speed < 4 ? 1 : 0, Math.round(base * factor));
  }

  private pushCallout(id: string, coord: string, label: string, color: string, now: number, slotMs: number, speed: number): void {
    if (speed >= 4 || !label) return;
    const fs = resolveFontSize(15, { min: 12, max: 20 });
    const width = Math.min(188, Math.max(54, estimateTextWidth(label, fs) + 20));
    // Keep at most 1 active skill callout pill on screen to prevent text clutter
    this.callouts = [{
      id,
      coord,
      label,
      color,
      width,
      start: now,
      duration: Math.min(440, Math.max(260, slotMs * 0.72)),
    }];
  }

  pushPopup(popup: AutoChessVfxPopup, lane: number, now: number, duration: number, speed = 1): boolean {
    // 1. Filter out noisy micro-numbers & minor status spam (MP bar / shield bar already convey these)
    if (popup.kind === 'mp' || popup.kind === 'san' || popup.kind === 'moon' || popup.kind === 'item' || popup.kind === 'status') {
      return false;
    }
    if (popup.kind === 'miss' && speed >= 4) return false;
    if (popup.kind === 'shield') {
      const mag = parseMagnitude(popup.text);
      if (mag !== null && mag < 5) return false;
    }
    const parsed = parseSignedInt(popup.text);
    if (popup.kind === 'heal' && parsed !== null && Math.abs(parsed) < 3) {
      return false;
    }

    const formatPopup = (p: AutoChessVfxPopup) => {
      const label = `${p.crit ? '暴击 ' : ''}${p.block ? '格挡 ' : ''}${p.text}${p.kill ? ' ✧' : ''}`;
      const isPill = PILL_POPUP_KINDS.has(p.kind);
      const baseFs = p.crit ? 22 : p.kind === 'dmg' || p.kind === 'heal' ? 18 : 15;
      const fontSize = resolveFontSize(baseFs, { min: 12, max: 26 });
      const width = isPill
        ? Math.min(180, Math.max(50, estimateTextWidth(label, fontSize) + 18))
        : Math.min(196, estimateTextWidth(label, fontSize) + 12);
      return { label, width };
    };

    // 2. Coalesce consecutive non-crit damage or heal numbers on the same unit within 220ms
    if ((popup.kind === 'dmg' || popup.kind === 'heal') && !popup.crit && !popup.kill && parsed !== null) {
      const existing = this.popups.find(
        item =>
          item.popup.uid === popup.uid &&
          item.popup.kind === popup.kind &&
          !item.popup.crit &&
          !item.popup.kill &&
          item.numericVal !== undefined &&
          now - item.start < 220,
      );
      if (existing && existing.numericVal !== undefined) {
        const summed = existing.numericVal + parsed;
        existing.numericVal = summed;
        existing.popup = {
          ...existing.popup,
          coord: popup.coord,
          text: summed > 0 ? `+${summed}` : String(summed),
        };
        const fmt = formatPopup(existing.popup);
        existing.label = fmt.label;
        existing.width = fmt.width;
        existing.start = now;
        existing.duration = duration;
        return true;
      }
    }

    const fmt = formatPopup(popup);
    const meta = this.impact.popupMeta(popup.uid, now);
    const mag = parsed !== null ? Math.abs(parsed) : 0;
    const tier: ImpactTier = popup.kill
      ? 'ko'
      : popup.crit
        ? 'crit'
        : popup.kind === 'dmg' && mag >= 18
          ? 'heavy'
          : 'light';
    this.popups.push({
      id: `${popup.uid}:${popup.kind}:${now}:${this.popups.length}`,
      popup,
      label: fmt.label,
      width: fmt.width,
      numericVal: parsed ?? undefined,
      lane,
      dx: meta.dx,
      dy: meta.dy,
      combo: meta.combo,
      tier,
      start: now,
      duration,
    });

    // 3. Hard on-screen cap of 6 simultaneous popups (evict oldest routine popup first, preserving crits/kills)
    while (this.popups.length > 6) {
      const dropIdx = this.popups.findIndex(item => !item.popup.crit && !item.popup.kill);
      this.popups.splice(dropIdx >= 0 ? dropIdx : 0, 1);
    }
    return true;
  }

  clear(now = Date.now()): void {
    this.sparks.clear();
    this.rings.clear();
    this.impact.clear();
    this.activeFrame = null;
    this.emittedKeys.clear();
    this.shapes.length = 0;
    this.callouts.length = 0;
    this.popups.length = 0;
    this.reactions.clear();
    this.afterimages.length = 0;
    this.chants.clear();
    this.projectedZones.clear();
    this.flashPulse = null;
    this.lastTick = now;
    this.overtimeTriggeredRound = -1;
    this.overtimeBannerAt = -Infinity;
    this.tugRatio.snap(0.5);
  }

  onCombatStart(now: number): void {
    this.combatStartAt = now;
    this.overtimeTriggeredRound = -1;
    this.overtimeBannerAt = -Infinity;
    this.projectedZones.clear();
    this.chants.clear();
    this.tugRatio.snap(0.5);
  }

  get hasActiveFx(): boolean {
    return (
      this.sparks.active > 0 ||
      this.rings.active > 0 ||
      this.impact.hasActive ||
      this.shapes.length > 0 ||
      this.callouts.length > 0 ||
      this.popups.length > 0 ||
      this.afterimages.length > 0
    );
  }

  cameraOffset(now: number, settings: MotionSettings, quality: Quality): CameraTransform {
    return this.impact.sampleCamera(now, settings, quality);
  }

  triggerUltimateImpact(
    coord: string | undefined,
    center: CenterFn,
    cell: number,
    team: 'Y' | 'X',
    color: string,
    now: number,
    quality: Quality,
    speed: number,
  ): void {
    const pt = coord ? center(coord) : null;
    this.impact.triggerUltimate(now, quality, speed, team === 'Y' ? 1 : -1, pt, color, cell, this.rings);
  }

  renderVignette(
    ctx: WxCanvasRenderingContext2D,
    bounds: { x: number; y: number; w: number; h: number },
    now: number,
    quality: Quality,
  ): void {
    this.impact.renderVignette(ctx, bounds, now, quality);
  }

  enemyEntranceProgress(index: number, now: number, quality: Quality): { alpha: number; scale: number; dropY: number; beamAlpha: number } {
    if (quality === 'minimal' || !this.combatStartAt) {
      return { alpha: 1, scale: 1, dropY: 0, beamAlpha: 0 };
    }
    const elapsed = now - this.combatStartAt - index * 24;
    if (elapsed >= 280) return { alpha: 1, scale: 1, dropY: 0, beamAlpha: 0 };
    if (elapsed <= 0) return { alpha: 0, scale: 0.4, dropY: -18, beamAlpha: 0 };
    const t = clamp01(elapsed / 280);
    return {
      alpha: easeOutCubic(t),
      scale: lerp(0.45, 1, easeOutBack(t, 1.3)),
      dropY: lerp(-18, 0, easeOutCubic(t)),
      beamAlpha: (1 - t) * 0.55,
    };
  }

  update(
    now: number,
    quality: Quality,
    snapshot: AutoChessCombatSnapshot | null,
    frame: AutoChessCombatFrame | null,
    previous: AutoChessCombatSnapshot | null,
    progress: number,
    slotMs: number,
    center: CenterFn,
    cell: number,
    settings: MotionSettings,
    speed: 1 | 2 | 4 = 1,
    onStep?: (
      step: AutoChessPresentationStep,
      frame: AutoChessCombatFrame,
      index: number,
      siblingSteps: readonly AutoChessPresentationStep[],
    ) => void,
    onImpact?: (tier: ImpactTier) => void,
  ): void {
    this.lastSpeed = speed;
    const dt = this.lastTick ? Math.min(50, Math.max(0, now - this.lastTick)) : 16;
    this.lastTick = now;
    this.sparks.setQuality(quality);

    if (snapshot) {
      let yHp = 0;
      let xHp = 0;
      let yAlive = 0;
      let xAlive = 0;
      for (const u of snapshot.units) {
        if (u.hp > 0) {
          if (u.team === 'Y') {
            yHp += u.hp + u.shield;
            if (!u.is_summon) yAlive += 1;
          } else {
            xHp += u.hp + u.shield;
            if (!u.is_summon) xAlive += 1;
          }
        }
      }
      this.lastYAlive = yAlive;
      this.lastXAlive = xAlive;
      const total = yHp + xHp;
      this.tugRatio.target = total > 0 ? yHp / total : 0.5;
      if (quality === 'minimal') this.tugRatio.snap(this.tugRatio.target);
      else this.tugRatio.step(dt, 140, 20);

      if (
        snapshot.overtime_start_round > 0 &&
        snapshot.round >= snapshot.overtime_start_round &&
        this.overtimeTriggeredRound < snapshot.overtime_start_round
      ) {
        this.overtimeTriggeredRound = snapshot.overtime_start_round;
        this.overtimeBannerAt = now;
      }
    }

    if (quality === 'minimal') {
      this.sparks.clear();
      this.rings.clear();
      this.impact.clear();
      this.shapes.length = 0;
      this.afterimages.length = 0;
      this.reactions.clear();
      this.flashPulse = null;
    } else {
      this.sparks.update(dt);
      this.rings.update(dt);
      this.impact.prune(now, quality);
    }

    // Prune expired cues with tight caps to keep teamfights clean & fast
    this.shapes = this.shapes.filter(c => now < c.start + c.duration).slice(-14);
    this.callouts = this.callouts.filter(c => now < c.start + c.duration).slice(-1);
    this.popups = this.popups.filter(c => now < c.start + c.duration).slice(-6);
    this.afterimages = this.afterimages.filter(a => now < a.start + a.duration).slice(-5);
    for (const [k, r] of this.reactions) {
      if (now >= r.start + r.duration) this.reactions.delete(k);
    }
    for (const [k, ch] of this.chants) {
      if (now >= ch.expires) this.chants.delete(k);
    }
    if (this.flashPulse && now >= this.flashPulse.start + this.flashPulse.duration) {
      this.flashPulse = null;
    }

    if (this.activeFrame !== frame) {
      this.activeFrame = frame;
      this.emittedKeys.clear();
    }
    if (!frame) return;

    if (frame.presentation !== undefined) {
      this.observePresentation(frame, progress, slotMs, now, quality, center, cell, settings, speed, onStep, onImpact);
    } else {
      this.observeLegacy(frame, previous, progress, slotMs, now, quality, center, cell, settings, speed, onStep, onImpact);
    }
  }

  private observePresentation(
    frame: AutoChessCombatFrame,
    progress: number,
    slotMs: number,
    now: number,
    quality: Quality,
    center: CenterFn,
    cell: number,
    settings: MotionSettings,
    speed: 1 | 2 | 4,
    onStep?: (
      step: AutoChessPresentationStep,
      frame: AutoChessCombatFrame,
      index: number,
      siblingSteps: readonly AutoChessPresentationStep[],
    ) => void,
    onImpact?: (tier: ImpactTier) => void,
  ): void {
    const cues = combatCues(frame);
    const siblingSteps = cues.map(c => c.step);
    const sources = new Map<string, AutoChessPresentationStep>();
    const segmentActions = new Set(cues.filter(c => c.step.kind === 'roll' && c.step.action_id).map(c => c.step.action_id));
    // Pre-index HP damage per target & action so impact cues know whether a hit is heavy or lethal
    const dmgByTarget = new Map<string, { dmg: number; lethal: boolean }>();
    for (const { step } of cues) {
      if (step.kind === 'resource' && step.resource === 'hp' && step.uid && (step.before ?? 0) > (step.after ?? 0)) {
        const dmg = (step.before ?? 0) - (step.after ?? 0);
        const lethal = (step.after ?? 0) <= 0;
        const k1 = step.action_id ? `${step.action_id}:${step.uid}` : step.uid;
        const prev = dmgByTarget.get(k1);
        dmgByTarget.set(k1, { dmg: Math.max(prev?.dmg ?? 0, dmg), lethal: Boolean(prev?.lethal || lethal) });
        const prevAny = dmgByTarget.get(step.uid);
        dmgByTarget.set(step.uid, { dmg: Math.max(prevAny?.dmg ?? 0, dmg), lethal: Boolean(prevAny?.lethal || lethal) });
      }
    }

    for (let i = 0; i < cues.length; i += 1) {
      const cue = cues[i];
      const { step, at } = cue;
      if ((step.kind === 'action' || step.kind === 'release') && step.action_id) {
        sources.set(step.action_id, step);
      }
      if (progress < at) continue;
      const key = `p:${frame.seq}:${i}`;
      if (this.emittedKeys.has(key)) continue;
      this.emittedKeys.add(key);

      onStep?.(step, frame, i, siblingSteps);

      const action = step.action_id ? sources.get(step.action_id) : undefined;
      const enriched: MotionStep = action
        ? { ...step, form: step.form ?? action.form, ranged: step.ranged ?? action.ranged }
        : { ...step };
      const shape = signatureShape(enriched as AutoChessPresentationStep) ?? motionShape(enriched);
      const color = liftHex(shape[1], 0.22);
      const keyMoment = isKeyMoment(enriched);

      // Skill callout pill (max 1 on screen, skipped at 4x speed)
      if ((step.kind === 'action' || step.kind === 'release') && step.skill_id && step.label && step.coord) {
        this.pushCallout(`${key}:call`, step.coord, step.label, color, now, slotMs, speed);
      }

      // Filtered & coalesced popup feedback (preserved in minimal quality!)
      if (cue.popup) {
        this.pushPopup(cue.popup, cue.lane, now, Math.min(540, Math.max(340, slotMs * 0.86)), speed);
      }

      // Maintain projected zones and chants
      if (step.kind === 'effect' && step.effect?.type === 'zone' && step.effect.center) {
        const zKey = `${step.uid ?? ''}:${step.effect.center}:${step.effect.auxType ?? ''}`;
        if (step.change === 'remove') this.projectedZones.delete(zKey);
        else {
          this.projectedZones.set(zKey, {
            center: step.effect.center,
            radius: Number(step.effect.radius ?? step.radius ?? 1),
            name: step.label || step.effect.auxType || '领域',
            color,
          });
        }
      }
      if (step.kind === 'prepare' && step.uid && step.coord) {
        this.chants.set(step.uid, {
          uid: step.uid,
          coord: step.coord,
          targetCoord: step.target_coord,
          label: step.label ? `吟唱·${step.label}` : '吟唱',
          expires: now + Math.max(1200, slotMs * 2.4),
        });
      }
      if (step.kind === 'release' && step.uid) {
        this.chants.delete(step.uid);
      }

      if (quality === 'minimal') continue;

      const srcPt = step.coord ? center(step.coord) : null;
      const dstCoord =
        step.kind === 'impact' || step.kind === 'summon' || step.kind === 'item' || step.kind === 'release'
          ? step.target_coord ?? step.coord
          : step.coord ?? step.target_coord;
      const dstPt = dstCoord ? center(dstCoord) : null;

      // Projectile / Action / Special shape cues
      if (step.kind === 'roll' && action && step.coord && step.target_coord && step.uid === action.uid) {
        this.shapes.push({
          id: `${key}:roll`,
          step: enriched,
          shape,
          from: step.coord,
          to: step.target_coord,
          start: now,
          duration: Math.max(110, slotMs * 0.24),
          flight: true,
          key: false,
        });
      } else if (step.kind === 'action') {
        if (!segmentActions.has(step.action_id) || shape[3] === 'self') {
          const to = step.target_coord ?? step.coord;
          if (to) {
            this.shapes.push({
              id: `${key}:act`,
              step: enriched,
              shape,
              from: step.coord,
              to,
              start: now,
              duration: Math.max(150, slotMs * 0.34),
              flight: Boolean(step.target_coord && shape[3] !== 'self'),
              key: false,
            });
          }
        }
      } else if (['impact', 'summon', 'revive', 'transform', 'shield', 'immune', 'protect', 'item', 'release', 'sunset', 'defeat'].includes(step.kind)) {
        if (dstCoord) {
          this.shapes.push({
            id: `${key}:fx`,
            step: enriched,
            shape,
            from: step.coord,
            to: dstCoord,
            start: now,
            duration: Math.max(220, slotMs * (keyMoment ? 0.62 : 0.45)),
            flight: false,
            key: keyMoment,
          });
        }
      }

      // Attack initiation lunge / ranged recoil + muzzle flash
      if ((step.kind === 'action' || step.kind === 'release') && step.uid) {
        const atkFrom = srcPt;
        const atkTo = step.target_coord ? center(step.target_coord) : null;
        const unit = frame.snapshot.units.find(u => u.uid === step.uid);
        let adx = unit?.team === 'X' ? -1 : 1;
        let ady = 0;
        if (atkFrom && atkTo) {
          const alen = Math.hypot(atkTo.x - atkFrom.x, atkTo.y - atkFrom.y) || 1;
          adx = (atkTo.x - atkFrom.x) / alen;
          ady = (atkTo.y - atkFrom.y) / alen;
        }
        const isRanged = Boolean(enriched.ranged || shape[3] === 'area' || shape[3] === 'fan');
        this.impact.triggerAttack(
          step.uid,
          adx,
          ady,
          isRanged,
          now,
          quality,
          speed,
          atkFrom,
          color,
          cell,
          step.kind === 'release' ? 'heavy' : 'light',
        );
        // Subtle melee dash afterimage on standard quality
        if (!isRanged && atkFrom && unit && quality === 'standard' && speed < 4) {
          this.afterimages.push({
            serial: unit.serial,
            x: atkFrom.x,
            y: atkFrom.y,
            team: unit.team,
            start: now,
            duration: 150,
            isSummon: unit.is_summon,
            size: unit.size,
          });
        }
      }

      // Directional hit impulse, hit-stop micro-jitter, impact cross, slash & high-velocity sparks
      if (step.kind === 'impact' && dstPt) {
        const targetUid = step.target ?? step.uid;
        let dx = 1;
        let dy = 0;
        if (srcPt) {
          const len = Math.hypot(dstPt.x - srcPt.x, dstPt.y - srcPt.y) || 1;
          dx = (dstPt.x - srcPt.x) / len;
          dy = (dstPt.y - srcPt.y) / len;
        }
        const targetUnit = targetUid ? frame.snapshot.units.find(u => u.uid === targetUid) : undefined;
        const dmgInfo = targetUid
          ? (step.action_id ? dmgByTarget.get(`${step.action_id}:${targetUid}`) : undefined) ?? dmgByTarget.get(targetUid)
          : undefined;
        const tier = classifyDamageTier(
          Boolean(step.crit),
          dmgInfo?.dmg ?? 0,
          targetUnit?.max_hp ?? 0,
          Boolean(dmgInfo?.lethal),
        );
        const isSlash = !enriched.ranged || shape[0] === 'slash' || shape[0] === 'blood' || shape[0] === 'moon';
        this.impact.triggerHit(targetUid, dx, dy, tier, now, quality, speed, {
          targetPt: dstPt,
          color: tier === 'crit' ? '#ffe081' : color,
          cell,
          slash: isSlash,
          sparks: this.sparks,
          rings: this.rings,
        });
        onImpact?.(tier);
        if (settings.flash && (tier === 'crit' || tier === 'ko') && speed < 4) {
          this.flashPulse = { x: dstPt.x, y: dstPt.y, color: '#ffe8a8', start: now, duration: 140, radius: cell * 0.85 };
        }
      }

      // Reaction animations (dodge / block / counter)
      if (step.kind === 'reaction' && step.outcome === '成功' && step.uid && step.choice) {
        const pt = srcPt ?? dstPt;
        const unit = frame.snapshot.units.find(u => u.uid === step.uid);
        let dx = unit?.team === 'Y' ? 1 : -1;
        let dy = 0;
        if (action?.coord && step.coord) {
          const aPt = center(action.coord);
          const dPt = center(step.coord);
          if (aPt && dPt) {
            const len = Math.hypot(aPt.x - dPt.x, aPt.y - dPt.y) || 1;
            dx = (aPt.x - dPt.x) / len;
            dy = (aPt.y - dPt.y) / len;
          }
        }
        this.reactions.set(step.uid, {
          uid: step.uid,
          choice: step.choice,
          dx,
          dy,
          start: now,
          duration: 240,
        });
        if (pt) {
          if (step.choice === 'dodge' && unit && speed < 4) {
            this.afterimages.push({
              serial: unit.serial,
              x: pt.x,
              y: pt.y,
              team: unit.team,
              start: now,
              duration: 200,
              isSummon: unit.is_summon,
              size: unit.size,
            });
          } else if (step.choice === 'block') {
            this.impact.triggerBlock(step.uid, dx, dy, now, quality, speed, pt, cell, this.sparks, this.rings);
            onImpact?.('block');
          } else if (step.choice === 'counter') {
            this.rings.spawn(pt.x, pt.y, cell * 0.18, cell * 0.52, '#dfadff', 220, 2.4, false);
            this.impact.triggerAttack(step.uid, dx, dy, false, now, quality, speed, pt, '#dfadff', cell, 'heavy');
          }
        }
      }

      // Death stardust scatter & lethal impact shockwave
      if (step.kind === 'defeat' && dstPt) {
        const unit = frame.snapshot.units.find(u => u.uid === step.uid);
        const deathColor = unit?.team === 'Y' ? PALETTE.cyan : PALETTE.rose;
        this.impact.triggerKo(unit?.team === 'Y' ? -1 : 1, -0.3, now, quality, speed, dstPt, deathColor, cell, this.sparks, this.rings);
        onImpact?.('ko');
      }

      // Summon / Revive / Transform / Sunset bursts (restrained particle counts)
      if (step.kind === 'summon' && dstPt) {
        this.rings.spawn(dstPt.x, dstPt.y, cell * 0.12, cell * 0.56, '#c89bff', 320, 2.2, false);
        const n = this.scaledBurst(6, 3, quality, speed);
        if (n > 0) this.sparks.burst(dstPt.x, dstPt.y, '#dec2ff', n, { shape: 'diamond', gravity: -0.00005, speedMax: 0.13, lifeMax: 360 });
      }
      if (step.kind === 'revive' && dstPt) {
        this.rings.spawn(dstPt.x, dstPt.y, cell * 0.1, cell * 0.64, '#7cefb1', 360, 2.4, true);
        const n = this.scaledBurst(8, 3, quality, speed);
        if (n > 0) this.sparks.burst(dstPt.x, dstPt.y, '#ffe699', n, { shape: 'diamond', gravity: -0.0001, speedMax: 0.15, lifeMax: 420 });
      }
      if (step.kind === 'transform' && dstPt) {
        this.rings.spawn(dstPt.x, dstPt.y, cell * 0.15, cell * 0.68, color, 380, 2.6, true);
        const n = this.scaledBurst(8, 3, quality, speed);
        if (n > 0) this.sparks.burst(dstPt.x, dstPt.y, '#ffe081', n, { shape: 'diamond', speedMax: 0.18, lifeMax: 380 });
      }
      if (step.kind === 'sunset' && step.change === 'burst' && dstPt) {
        this.impact.triggerKo(0, -1, now, quality, speed, dstPt, '#ff9f5a', cell * 1.25, this.sparks, this.rings);
        onImpact?.('ko');
      }
    }
  }

  private observeLegacy(
    frame: AutoChessCombatFrame,
    previous: AutoChessCombatSnapshot | null,
    progress: number,
    slotMs: number,
    now: number,
    quality: Quality,
    center: CenterFn,
    cell: number,
    settings: MotionSettings,
    speed: 1 | 2 | 4,
    _onStep?: (
      step: AutoChessPresentationStep,
      frame: AutoChessCombatFrame,
      index: number,
      siblingSteps: readonly AutoChessPresentationStep[],
    ) => void,
    onImpact?: (tier: ImpactTier) => void,
  ): void {
    const events: AutoChessVfxEvent[] = [...(frame.vfx_events ?? [])];
    if (previous) {
      const existing = new Set(events.flatMap(ev => (ev.popups ?? []).map(p => `${p.uid}:${p.kind}`)));
      const fallback = legacyPopups(frame, previous).filter(p => !existing.has(`${p.uid}:${p.kind}`));
      if (fallback.length) events.push({ type: 'action', popups: fallback });
    }

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (ev.type === 'move') continue;
      const color = VFX_COLORS[ev.vfx_kind ?? 'arcane'] ?? VFX_COLORS.arcane;
      const motif = vfxKindToMotif(ev.vfx_kind);
      const shape: SkillVfx = [motif, color, 3, ev.delivery === 'aoe' ? 'area' : 'line'];

      if (progress >= 0.22) {
        const actKey = `l:${frame.seq}:${i}:act`;
        if (!this.emittedKeys.has(actKey)) {
          this.emittedKeys.add(actKey);
          if (ev.from_coord && ev.skill_name && !/^[.\s]|^summon_att$/.test(ev.skill_name)) {
            this.pushCallout(`${actKey}:call`, ev.from_coord, ev.skill_name, liftHex(color, 0.2), now, slotMs, speed);
          }
          if (quality !== 'minimal' && ev.from_coord && ev.to_coords?.length) {
            for (let tIdx = 0; tIdx < ev.to_coords.length; tIdx += 1) {
              this.shapes.push({
                id: `${actKey}:f:${tIdx}`,
                step: { kind: 'action', uid: ev.actor_uid, coord: ev.from_coord, target_coord: ev.to_coords[tIdx], ranged: ev.delivery !== 'melee' },
                shape,
                from: ev.from_coord,
                to: ev.to_coords[tIdx],
                start: now,
                duration: Math.max(140, slotMs * (IMPACT - 0.22)),
                flight: true,
                key: false,
              });
            }
          }
        }
      }

      if (progress >= IMPACT) {
        const hitKey = `l:${frame.seq}:${i}:hit`;
        if (!this.emittedKeys.has(hitKey)) {
          this.emittedKeys.add(hitKey);
          const lanes = new Map<string, number>();
          for (let pIdx = 0; pIdx < (ev.popups?.length ?? 0); pIdx += 1) {
            const pop = ev.popups![pIdx];
            const lane = lanes.get(pop.coord) ?? 0;
            lanes.set(pop.coord, lane + 1);
            this.pushPopup(pop, lane, now, Math.min(520, Math.max(320, slotMs * 0.84)), speed);
          }
          if (quality !== 'minimal') {
            const srcPt = ev.from_coord ? center(ev.from_coord) : null;
            for (let tIdx = 0; tIdx < (ev.to_coords?.length ?? 0); tIdx += 1) {
              const coord = ev.to_coords![tIdx];
              const pt = center(coord);
              if (!pt) continue;
              const crit = Boolean(ev.popups?.some(p => p.coord === coord && p.crit));
              const kill = Boolean(ev.popups?.some(p => p.coord === coord && p.kill));
              const targetUid = ev.target_uids?.[tIdx];
              let dx = 1;
              let dy = 0;
              if (srcPt) {
                const len = Math.hypot(pt.x - srcPt.x, pt.y - srcPt.y) || 1;
                dx = (pt.x - srcPt.x) / len;
                dy = (pt.y - srcPt.y) / len;
              }
              const tier: ImpactTier = kill ? 'ko' : crit ? 'crit' : 'light';
              this.shapes.push({
                id: `${hitKey}:s:${tIdx}`,
                step: { kind: 'impact', uid: ev.actor_uid, coord: ev.from_coord, target_coord: coord, crit },
                shape,
                from: ev.from_coord,
                to: coord,
                start: now,
                duration: Math.max(200, slotMs * 0.44),
                flight: false,
                key: crit || kill,
              });
              this.impact.triggerHit(targetUid, dx, dy, tier, now, quality, speed, {
                targetPt: pt,
                color: crit ? '#ffe081' : color,
                cell,
                slash: ev.delivery === 'melee' || motif === 'slash' || motif === 'blood' || motif === 'moon',
                sparks: this.sparks,
                rings: this.rings,
              });
              onImpact?.(tier);
              if (settings.flash && (crit || kill) && speed < 4) {
                this.flashPulse = { x: pt.x, y: pt.y, color: '#ffe8a8', start: now, duration: 130, radius: cell * 0.8 };
              }
            }
          }
        }
      }
    }
  }

  /**
   * Computes enhanced per-unit deformation: breathing, directional hit recoil,
   * and dodge/block/counter kinematics.
   */
  unitTransform(
    uid: string,
    flying: boolean,
    now: number,
    quality: Quality,
  ): {
    dx: number;
    dy: number;
    sx: number;
    sy: number;
    flashColor: string | null;
    flashAlpha: number;
    blockArc: { dx: number; dy: number; alpha: number } | null;
    hpBarShake: number;
    hpBarFlash: number;
  } {
    let dx = 0;
    let dy = 0;
    let sx = 1;
    let sy = 1;
    let flashColor: string | null = null;
    let flashAlpha = 0;
    let blockArc: { dx: number; dy: number; alpha: number } | null = null;
    let hpBarShake = 0;
    let hpBarFlash = 0;

    if (quality === 'minimal') {
      return { dx, dy, sx, sy, flashColor, flashAlpha, blockArc, hpBarShake, hpBarFlash };
    }

    // Gentle idle breathing / flying hover
    if (quality === 'standard') {
      let seed = 0;
      for (let i = 0; i < uid.length; i += 1) seed += uid.charCodeAt(i) * (i + 1);
      const breath = Math.sin(now / 650 + seed * 0.37);
      sx += breath * 0.018;
      sy -= breath * 0.018;
      if (flying) {
        dy -= 3.5 + Math.sin(now / 380 + seed) * 2.8;
      }
    }

    // Two-phase hit-stop micro-jitter, directional knockback, attack lunge & HP bar shock
    const imp = this.impact.sampleUnit(uid, now, quality);
    dx += imp.dx;
    dy += imp.dy;
    sx *= imp.sx;
    sy *= imp.sy;
    flashColor = imp.flashColor;
    flashAlpha = imp.flashAlpha;
    hpBarShake = imp.hpBarShake;
    hpBarFlash = imp.hpBarFlash;

    // Defensive reactions
    const rx = this.reactions.get(uid);
    if (rx) {
      const t = clamp01((now - rx.start) / rx.duration);
      const arc = Math.sin(t * Math.PI);
      if (rx.choice === 'dodge') {
        dx += -rx.dy * arc * 15;
        dy += rx.dx * arc * 11 - arc * 3.5;
      } else if (rx.choice === 'block') {
        sx *= 1 - arc * 0.14;
        sy *= 1 + arc * 0.11;
        blockArc = { dx: rx.dx, dy: rx.dy, alpha: (1 - t) * 0.96 };
      } else if (rx.choice === 'counter') {
        dx += rx.dx * arc * 12;
        dy += rx.dy * arc * 12;
        sx += arc * 0.12;
      }
    }

    return { dx, dy, sx, sy, flashColor, flashAlpha, blockArc, hpBarShake, hpBarFlash };
  }

  /** Layer 2: Ground zones, sunset anchors, chants, actor spotlight, dying rings, dodge afterimages. */
  renderGroundLayer(
    ctx: WxCanvasRenderingContext2D,
    center: CenterFn,
    snapshot: AutoChessCombatSnapshot | null,
    frame: AutoChessCombatFrame | null,
    progress: number,
    cell: number,
    now: number,
    quality: Quality,
    drawBadge: (serial: string, x: number, y: number, r: number, team: 'Y' | 'X') => void,
  ): void {
    const pulse = quality === 'minimal' ? 0.5 : 0.5 + 0.5 * Math.sin(now / 280);

    // 1. Active zones (from authoritative snapshot.zones or projected steps)
    const zones: ActiveZone[] = [];
    if (snapshot?.zones?.length) {
      for (const z of snapshot.zones) {
        zones.push({
          center: z.center,
          radius: z.radius,
          name: z.name || '领域',
          color: z.team === 'X' ? '#ff7d9e' : '#b794ff',
          team: z.team,
        });
      }
    } else {
      for (const z of this.projectedZones.values()) zones.push(z);
    }

    for (const z of zones) {
      const pt = center(z.center);
      if (!pt) continue;
      const half = (z.radius + 0.5) * cell;
      ctx.save();
      ctx.fillStyle = hexToRgba(z.color, quality === 'minimal' ? 0.1 : 0.11 + pulse * 0.05);
      ctx.fillRect(pt.x - half + 2, pt.y - half + 2, half * 2 - 4, half * 2 - 4);
      ctx.strokeStyle = hexToRgba(z.color, 0.5 + pulse * 0.28);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      const dashCtx = ctx as WxCanvasRenderingContext2D & { lineDashOffset?: number };
      if (quality !== 'minimal' && typeof dashCtx.lineDashOffset === 'number') {
        dashCtx.lineDashOffset = -(now / 45) % 20;
      }
      ctx.strokeRect(pt.x - half + 2, pt.y - half + 2, half * 2 - 4, half * 2 - 4);
      if (typeof dashCtx.lineDashOffset === 'number') dashCtx.lineDashOffset = 0;
      ctx.setLineDash([]);
      if (z.name) {
        drawClippedText(ctx, z.name, pt.x, pt.y - half + 13, half * 1.8, liftHex(z.color, 0.35), '600 14px "PingFang SC", sans-serif', 'center', 'middle');
      }
      ctx.restore();
    }

    // 2. Sunset anchors with radial warm glow & rotating sun motif
    const anchors = new Map(snapshot?.sunset_anchors?.map(a => [a.uid, a.coord]) ?? []);
    if (frame && progress < 1) {
      for (const { at, step } of combatCues(frame)) {
        if (at > progress) break;
        if (step.kind !== 'sunset' || !step.uid) continue;
        if (step.change === 'prepare' && step.coord) anchors.set(step.uid, step.coord);
        if (step.change === 'burst') anchors.delete(step.uid);
      }
    }
    for (const coord of anchors.values()) {
      const pt = center(coord);
      if (!pt) continue;
      ctx.save();
      if (quality !== 'minimal') {
        ctx.fillStyle = 'rgba(255, 168, 96, 0.14)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, cell * 0.44, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#ffad76';
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = quality === 'minimal' ? 0.72 : 0.62 + pulse * 0.22;
      drawMotif(ctx, 'sun', pt.x, pt.y, cell * 0.36, quality === 'minimal' ? 0 : now / 3600);
      ctx.restore();
    }

    // 3. Active chants
    for (const ch of this.chants.values()) {
      const pt = center(ch.coord);
      if (!pt) continue;
      ctx.save();
      ctx.strokeStyle = '#c8a9ff';
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, cell * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      if (quality !== 'minimal') {
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(now / 850);
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, cell * 0.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      if (ch.targetCoord) {
        const tPt = center(ch.targetCoord);
        if (tPt) {
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y);
          ctx.lineTo(tPt.x, tPt.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    // 4. Current acting unit spotlight ring (clean, zero radial-gradient overhead)
    if (frame?.actor_uid && snapshot) {
      const actor = snapshot.units.find(u => u.uid === frame.actor_uid && u.hp > 0);
      if (actor) {
        const pt = center(actor.coord);
        if (pt) {
          ctx.save();
          const baseR = actor.is_summon
            ? autoChessUnitRadius(cell, true, actor.size ?? 1) + 5
            : cell * 0.4;
          const r = baseR + (quality === 'minimal' ? 0 : pulse * 1.6);
          ctx.strokeStyle = hexToRgba(PALETTE.gold, 0.58 + pulse * 0.22);
          ctx.lineWidth = actor.is_summon ? 1.6 : 2;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.stroke();
          if (quality !== 'minimal') {
            ctx.strokeStyle = hexToRgba('#fff0bf', 0.5);
            ctx.lineWidth = 1.3;
            const rot = now / 640;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r + 3.2, rot, rot + Math.PI * 0.5);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r + 3.2, rot + Math.PI, rot + Math.PI * 1.5);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 5. Dying unit warning rings
    if (snapshot) {
      for (const u of snapshot.units) {
        if (!u.dying || u.hp <= 0) continue;
        const pt = center(u.coord);
        if (!pt) continue;
        ctx.save();
        ctx.strokeStyle = hexToRgba(PALETTE.rose, 0.45 + pulse * 0.4);
        ctx.lineWidth = u.is_summon ? 1.6 : 2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        const dyingR = u.is_summon ? autoChessUnitRadius(cell, true, u.size ?? 1) + 5.5 : cell * 0.43;
        ctx.arc(pt.x, pt.y, dyingR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // 6. Dodge afterimages
    if (quality !== 'minimal' && this.afterimages.length) {
      for (const af of this.afterimages) {
        const t = clamp01((now - af.start) / af.duration);
        ctx.save();
        ctx.globalAlpha = (1 - t) * 0.38;
        const afRadius = af.isSummon
          ? autoChessUnitRadius(cell, true, af.size ?? 1)
          : Math.max(12, Math.floor(cell * 0.3));
        drawBadge(af.serial, af.x, af.y - 3, afRadius, af.team);
        ctx.restore();
      }
    }
  }

  /** Layer 4: Dual-glow skill shapes, beams, slashes, expanding rings, physics sparks & local flashes. */
  renderSkillLayer(
    ctx: WxCanvasRenderingContext2D,
    center: CenterFn,
    cell: number,
    now: number,
    quality: Quality,
  ): void {
    if (quality === 'minimal') return;

    ctx.save();
    for (const cue of this.shapes) {
      const target = center(cue.to);
      if (!target) continue;
      const origin = cue.from ? center(cue.from) : null;
      const t = clamp01((now - cue.start) / Math.max(1, cue.duration));
      if (t >= 1) continue;

      const [motif, baseColor, count, motion] = cue.shape;
      const color = liftHex(baseColor, 0.24);
      const step = cue.step;
      const key = cue.key;

      // Cast charge ring at origin
      if (origin && ['action', 'release', 'prepare'].includes(step.kind) && t < 0.55) {
        const cT = t / 0.55;
        drawDualGlow(ctx, quality, color, 2, (1 - cT) * 0.78, () => {
          ctx.beginPath();
          ctx.arc(origin.x, origin.y, cell * (0.24 + Math.sin(cT * Math.PI) * 0.16), -0.9 + cT * 4.5, 2.2 + cT * 4.5);
        });
      }

      const showProjectile =
        cue.flight &&
        origin &&
        (step.ranged || ['bolt', 'flare', 'frost', 'star', 'pixel', 'leaf', 'blood', 'cake'].includes(motif));

      if (showProjectile && origin) {
        const flight = easeOutCubic(t);
        if (step.skill_id === 'Y14-S007') {
          // Piercing beam laser: bright thick flash with afterglow
          const beamW = t < 0.25 ? lerp(1.5, 6.5, t / 0.25) : lerp(6.5, 1.2, (t - 0.25) / 0.75);
          drawDualGlow(ctx, quality, color, beamW, (1 - t * 0.75) * 0.95, () => {
            ctx.beginPath();
            ctx.moveTo(origin.x, origin.y);
            ctx.lineTo(target.x, target.y);
          });
        } else if (motif === 'bolt') {
          // Jagged lightning arc
          drawDualGlow(ctx, quality, color, 2.4, (1 - t * 0.4) * 0.95, () => {
            ctx.beginPath();
            ctx.moveTo(origin.x, origin.y);
            const segs = 6;
            const dx = target.x - origin.x;
            const dy = target.y - origin.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len;
            const ny = dx / len;
            for (let s = 1; s <= segs; s += 1) {
              const frac = (s / segs) * flight;
              const jag = s < segs ? ((s % 2 ? 1 : -1) * 7 * Math.sin(now * 0.04 + s)) : 0;
              ctx.lineTo(origin.x + dx * frac + nx * jag, origin.y + dy * frac + ny * jag);
            }
          });
        } else {
          // Tapered glowing comet(s)
          const n = quality === 'standard' && motion === 'fan' ? Math.min(count, 4) : 1;
          const isLob = motif === 'star' || motif === 'cake' || motif === 'flower';
          const dx = target.x - origin.x;
          const dy = target.y - origin.y;
          const dist = Math.hypot(dx, dy) || 1;
          const nx = -dy / dist;
          const ny = dx / dist;

          for (let j = 0; j < n; j += 1) {
            const fanSpread = (j - (n - 1) / 2) * 14;
            const posAt = (u: number) => ({
              x: origin.x + dx * u + nx * fanSpread * Math.sin(u * Math.PI),
              y: origin.y + dy * u + ny * fanSpread * Math.sin(u * Math.PI) - (isLob ? Math.sin(u * Math.PI) * 26 : 0),
            });
            const head = posAt(flight);
            const tailStart = posAt(Math.max(0, flight - 0.34));
            drawDualGlow(ctx, quality, color, 2.5, (1 - t * 0.25) * 0.92, () => {
              ctx.beginPath();
              ctx.moveTo(tailStart.x, tailStart.y);
              ctx.lineTo(head.x, head.y);
            });
            // Clean projectile head motif (no glaring starburst flare)
            ctx.save();
            ctx.globalAlpha = 0.9;
            ctx.strokeStyle = liftHex(color, 0.36);
            ctx.lineWidth = 1.8;
            drawMotif(ctx, motif, head.x, head.y, cell * 0.15, t * 4);
            ctx.restore();
          }
        }
      } else {
        // Impact, melee slash, AOE, summon, revive, or self aura
        const radius = cell * (key ? 0.52 : 0.34) * (0.55 + easeOutCubic(t) * 0.8);
        const alpha = (1 - t * t) * 0.86;

        // Area square perimeter if skill has radius or 2x2 size
        if (step.size === 2 || (step.radius ?? step.effect?.radius ?? 0) > 0) {
          const areaR = step.size === 2 ? cell : ((step.radius ?? step.effect?.radius ?? 0) + 0.5) * cell;
          const ax = target.x + (step.size === 2 ? cell * 0.5 : 0);
          const ay = target.y + (step.size === 2 ? cell * 0.5 : 0);
          drawDualGlow(ctx, quality, color, 1.8, (1 - t) * 0.38, () => {
            ctx.beginPath();
            ctx.rect(ax - areaR, ay - areaR, areaR * 2, areaR * 2);
          });
        }

        // Melee crescent slash fill for slash/blood/moon
        if ((motif === 'slash' || motif === 'blood' || motif === 'moon') && step.kind !== 'defeat') {
          ctx.save();
          ctx.globalAlpha = alpha * 0.25;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(target.x - radius, target.y + radius * 0.45);
          ctx.quadraticCurveTo(target.x + radius * 0.18, target.y - radius * 0.35, target.x + radius, target.y - radius * 0.9);
          ctx.quadraticCurveTo(target.x + radius * 0.55, target.y + radius * 0.42, target.x - radius, target.y + radius * 0.45);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Restrained soft light column only on revive (no additive glare or gradient alloc)
        if (step.kind === 'revive' && quality === 'standard') {
          const pillarW = cell * 0.42 * (1 - t * 0.55);
          const pillarH = cell * 1.45;
          ctx.fillStyle = hexToRgba(color, alpha * 0.2);
          ctx.fillRect(target.x - pillarW / 2, target.y - pillarH, pillarW, pillarH + cell * 0.2);
        }

        // Main crisp motif
        drawDualGlow(ctx, quality, color, key ? 2.4 : 1.8, alpha, () => {
          drawMotif(ctx, motif, target.x, target.y, radius, t * 0.8);
        });

        if (key && quality === 'standard' && this.lastSpeed < 4 && t < 0.38) {
          drawStarburst(ctx, target.x, target.y, radius * 0.72, 6, '#fff2c2', (1 - t / 0.38) * 0.26, t * 1.6);
        }
      }
    }

    // Subtle local highlight on crits (strictly respects settings.flash, zero gradient alloc)
    if (this.flashPulse && quality === 'standard') {
      const ft = clamp01((now - this.flashPulse.start) / this.flashPulse.duration);
      ctx.fillStyle = hexToRgba(this.flashPulse.color, (1 - ft) * 0.14);
      ctx.beginPath();
      ctx.arc(this.flashPulse.x, this.flashPulse.y, this.flashPulse.radius * (0.7 + ft * 0.3), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    this.impact.renderImpactLayer(ctx, now, quality);
    this.rings.render(ctx, quality);
    this.sparks.render(ctx, quality);
  }

  /** Layer 5: Glass-pill skill callouts and anti-overlap bouncing popups (always above VFX). */
  renderTacticalLayer(
    ctx: WxCanvasRenderingContext2D,
    center: CenterFn,
    bounds: { x: number; y: number; w: number; h: number },
    cell: number,
    now: number,
    quality: Quality,
  ): void {
    const minimal = quality === 'minimal';

    // 1. Skill callout glass pill (max 1 on screen, pre-measured width -> zero measureText per frame)
    const calloutFs = resolveFontSize(15, { min: 12, max: 20 });
    for (const c of this.callouts) {
      const pt = center(c.coord);
      if (!pt) continue;
      const t = clamp01((now - c.start) / c.duration);
      const alpha = minimal ? 0.95 : Math.min(1, t * 7, (1 - t) * 4);
      const pop = minimal ? 1 : t < 0.22 ? lerp(0.85, 1.04, easeOutBack(t / 0.22)) : 1;
      const lift = minimal ? 0 : easeOutCubic(t) * 8;
      const pw = c.width;
      const ph = calloutFs + 8;
      const x = Math.max(bounds.x + pw / 2 + 4, Math.min(bounds.x + bounds.w - pw / 2 - 4, pt.x));
      const y = Math.max(bounds.y + 16, pt.y - cell * 0.62 - lift);

      ctx.save();
      ctx.globalAlpha = alpha;
      if (pop !== 1) {
        ctx.translate(x, y);
        ctx.scale(pop, pop);
        ctx.translate(-x, -y);
      }
      fillRoundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2, 'rgba(13, 17, 34, 0.88)');
      strokeRoundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2, hexToRgba(c.color, 0.65), 1);
      ctx.font = `700 ${calloutFs}px "PingFang SC", sans-serif`;
      ctx.fillStyle = liftHex(c.color, 0.3);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.label, x, y + 0.5, pw - 10);
      ctx.restore();
    }

    // 2. Screen-space anti-overlap popups (max 6 on screen, zero measureText per frame)
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const item of this.popups) {
      const pt = center(item.popup.coord);
      if (!pt) continue;
      const t = clamp01((now - item.start) / item.duration);
      if (t >= 1) continue;

      const pop = item.popup;
      const isCrit = Boolean(pop.crit);
      const isKill = Boolean(pop.kill);
      const isDmg = pop.kind === 'dmg';
      const isPill = PILL_POPUP_KINDS.has(pop.kind);
      const ballistic = isDmg
        ? ballisticPopupOffset(item.dx, item.dy, t, item.tier, item.combo, minimal)
        : { ox: 0, oy: minimal ? 0 : -easeOutCubic(t) * (isCrit ? 24 : 15), scale: minimal ? 1 : 1, tilt: 0 };
      const color = isCrit || isKill ? '#ffdf78' : (POPUP_COLORS[pop.kind] ?? '#ffffff');
      const label = item.label;
      const baseFs = isCrit || isKill ? 24 : item.tier === 'heavy' ? 20 : isDmg || pop.kind === 'heal' ? 18 : 15;
      const fontSize = resolveFontSize(baseFs, { min: 12, max: 28 });
      const font = `800 ${fontSize}px "PingFang SC", sans-serif`;

      const estW = item.width;
      const estH = isPill ? fontSize + 8 : fontSize + 6;

      let x = Math.max(bounds.x + estW / 2 + 4, Math.min(bounds.x + bounds.w - estW / 2 - 4, pt.x + ballistic.ox));
      let y = pt.y - cell * 0.56 + ballistic.oy;

      for (let attempt = 0; attempt < 4; attempt += 1) {
        const hit = placed.some(
          r => Math.abs(r.x - x) < (r.w + estW) * 0.5 + 4 && Math.abs(r.y - y) < (r.h + estH) * 0.5 + 2,
        );
        if (!hit) break;
        y -= estH + 3;
      }
      if (y < bounds.y + 14) {
        y = Math.min(bounds.y + bounds.h - 14, pt.y + cell * 0.62 + (placed.length % 3) * 20);
      }
      placed.push({ x, y, w: estW, h: estH });

      const alpha = minimal ? 1 : clamp01((1 - t * t) * 1.18);
      const scale = minimal
        ? 1
        : isDmg
          ? ballistic.scale
          : isCrit
            ? (t < 0.24 ? lerp(0.7, 1.32, easeOutBack(t / 0.24)) : lerp(1.32, 1.0, (t - 0.24) / 0.76))
            : 1;

      ctx.save();
      ctx.globalAlpha = alpha;
      if (scale !== 1 || ballistic.tilt !== 0) {
        ctx.translate(x, y);
        if (ballistic.tilt !== 0) ctx.rotate(ballistic.tilt);
        if (scale !== 1) ctx.scale(scale, scale);
        ctx.translate(-x, -y);
      }
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (isPill) {
        const pw = estW;
        const ph = fontSize + 8;
        fillRoundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2, 'rgba(14, 18, 36, 0.88)');
        strokeRoundRect(ctx, x - pw / 2, y - ph / 2, pw, ph, ph / 2, hexToRgba(color, 0.65), 1);
        ctx.fillStyle = color;
        ctx.fillText(label, x, y + 0.5, pw - 8);
      } else {
        ctx.lineWidth = isCrit || isKill ? 5.2 : item.tier === 'heavy' ? 4.0 : 3.2;
        ctx.strokeStyle = isCrit || isKill ? '#4c1426' : 'rgba(10, 13, 28, 0.94)';
        ctx.strokeText(label, x, y);
        ctx.fillStyle = isCrit && t < 0.14 ? '#ffffff' : color;
        ctx.fillText(label, x, y);
      }
      ctx.restore();
    }
  }

  /** Renders sleek live combat tug-of-war bar inside top of arena panel. */
  renderTugOfWarBar(
    ctx: WxCanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
  ): void {
    const ratio = clamp01(this.tugRatio.value);
    const barW = Math.min(340, w - 180);
    const bx = x + (w - barW) / 2;
    const bh = 6;
    fillRoundRect(ctx, bx, y, barW, bh, 3, 'rgba(241, 108, 141, 0.78)');
    if (ratio > 0.01) {
      fillRoundRect(ctx, bx, y, Math.max(6, barW * ratio), bh, 3, 'rgba(92, 225, 208, 0.9)');
    }
    // Center spark divider
    ctx.fillStyle = '#fff5d6';
    ctx.fillRect(bx + barW * ratio - 1, y - 1, 2, bh + 2);
    drawClippedText(ctx, `己 ${this.lastYAlive}`, bx - 8, y + 3, 56, PALETTE.cyan, '700 14px "PingFang SC", sans-serif', 'right', 'middle');
    drawClippedText(ctx, `敌 ${this.lastXAlive}`, bx + barW + 8, y + 3, 56, PALETTE.rose, '700 14px "PingFang SC", sans-serif', 'left', 'middle');
  }

  /** Renders persistent crimson-gold vignette and lightning banner during overtime rounds. */
  renderOvertimeOverlay(
    ctx: WxCanvasRenderingContext2D,
    bounds: { x: number; y: number; w: number; h: number },
    snapshot: AutoChessCombatSnapshot | null,
    now: number,
    quality: Quality,
  ): void {
    if (!snapshot || !(snapshot.overtime_start_round > 0) || snapshot.round < snapshot.overtime_start_round) {
      return;
    }
    const pulse = quality === 'minimal' ? 0.5 : 0.5 + 0.5 * Math.sin(now / 260);
    // Pulsing crimson-gold inner frame border
    ctx.save();
    strokeRoundRect(ctx, bounds.x + 2, bounds.y + 2, bounds.w - 4, bounds.h - 4, 12, hexToRgba('#ff6b4a', 0.32 + pulse * 0.36), 2.5);
    ctx.restore();

    // Overtime awakening banner (760ms non-blocking)
    const elapsed = now - this.overtimeBannerAt;
    if (elapsed >= 0 && elapsed < 780) {
      const t = elapsed / 780;
      const alpha = quality === 'minimal' ? 0.95 : Math.sin(t * Math.PI);
      const bw = 340;
      const bh = 44;
      const bx = bounds.x + (bounds.w - bw) / 2;
      const by = bounds.y + 44;
      ctx.save();
      ctx.globalAlpha = alpha;
      fillRoundRect(ctx, bx, by, bw, bh, 22, 'rgba(64, 18, 28, 0.94)');
      strokeRoundRect(ctx, bx, by, bw, bh, 22, '#ff9c54', 1.8);
      drawClippedText(ctx, '⚡ 星序加时 · 决胜加速', bx + bw / 2, by + bh / 2 + 0.5, bw - 20, '#ffd875', '700 20px "PingFang SC", sans-serif', 'center', 'middle');
      ctx.restore();
    }
  }
}
