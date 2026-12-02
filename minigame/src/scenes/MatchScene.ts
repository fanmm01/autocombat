import { CombatPlayback, clamp01, easeOut } from '@shared/autochess/playback/CombatPlayback';
import { CombatMotion, type Quality } from '../rendering/combatMotion';
import { DEFAULT_COMBAT_SPEED } from '@shared/shared/playbackSettings';
import { unitPoses, type Point } from '@shared/autochess/playback/visuals';
import type { AutoChessUiEvent, AutoChessUiSource } from '@shared/autochess/types';
import type { Sound } from '@shared/autochess/playback/feedback';
import { preparationEvents } from '@shared/autochess/playback/prepFeedback';
import {
  ownedDragSource,
  prepDrop,
  shopDragSource,
  validDragSource,
  type PrepDragSource,
  type PrepDropTarget,
} from '@shared/autochess/playback/prepDrag';
import { drawMotif } from '@shared/autochess/playback/SignatureVfx';
import {
  AUTOCHESS_ROLE_LABELS,
  getAutoChessMatch,
  pollRoom,
  sendAutoChessAction,
  sendRoomAction,
  type AutoChessAccount,
  type AutoChessCatalog,
  type AutoChessCombatUnit,
  type AutoChessMatchState,
  type AutoChessOwnedUnit,
  type AutoChessRoomState,
  type AutoChessRuleset,
  type AutoChessShopSlot,
} from '../net/autochessApi';
import { LongPoller } from '../net/poller';
import { ApiError } from '../platform/wechat/transport';
import {
  PALETTE,
  THEME,
  Stage,
  costColor,
  drawButton,
  drawClippedText,
  drawEmblemBadge,
  drawGlassPanel,
  drawPill,
  drawProgressBar,
  drawWrappedText,
  fillRoundRect,
  getTextSizePreset,
  getThemeId,
  pointInRect,
  resolveFontSize,
  roundRectPath,
  strokeRoundRect,
  themeAccent,
  tierColor,
  type TextSizePreset,
  type ThemeId,
} from '../rendering/ui';
import { VfxEngine } from '../rendering/vfx';
import { WikiModal } from '../components/wikiModal';
import { badgeSpriteCache } from '../rendering/spriteCache';
import {
  AUGMENT_THEMES,
  HysteresisQuality,
  RollingNumber,
  SYNERGY_THEMES,
  SpringValue,
  drawShimmerSweep,
  drawStarburst,
  easeOutBack,
  easeOutCubic,
  hexToRgba,
  lerp,
  liftHex,
} from '../rendering/motionPrimitives';
import { PrepMotionController } from '../rendering/prepMotion';
import { AutoChessCombatVfx, framePaceMultiplier } from '../rendering/autochessCombatVfx';
import { EndgameChoreographer } from '../rendering/endgameMotion';
import { drawPortraitRounded, portraitRegistry } from '../rendering/portraits';
import { UltimateCutinPlayer } from '../rendering/ultimateCutin';
import {
  autoChessBarWidth,
  autoChessUnitRadius,
  collapseAutoChessSummonPoses,
  drawSummonStackBadge,
  drawSummonStackRings,
  resolveSummonTokenVisual,
  traceHexagonPath,
} from '../rendering/summonDisplay';

export interface MatchHost {
  stage: Stage;
  getAccount(): AutoChessAccount | null;
  setAccount(acc: AutoChessAccount | null): void;
  getCatalog(ruleset?: AutoChessRuleset): AutoChessCatalog | null;
  setCatalog?(cat: AutoChessCatalog): void;
  backToLobby(): void;
}

function parseCoord(coord: string): [number, number] {
  const m = /^([A-Z])(\d+)$/.exec(coord);
  return m ? [m[1].charCodeAt(0) - 65, Number(m[2]) - 1] : [-1, -1];
}

function formatCoord(col: number, row: number): string {
  return String.fromCharCode(65 + col) + String(row + 1);
}

function fillShadowOval(ctx: WxCanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number): void {
  if (rx <= 0 || ry <= 0) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const STANCE_LABELS: Record<string, string> = {
  aggressive: '激进',
  balanced: '均衡',
  defensive: '防御',
};

const STANCE_ORDER: Array<'aggressive' | 'balanced' | 'defensive'> = [
  'aggressive',
  'balanced',
  'defensive',
];

interface BoardCacheMeta {
  gx: number;
  gy: number;
  cols: number;
  rows: number;
  cellSize: number;
  canEditBoard: boolean;
  terrainSig: string;
  deploySig: string;
  textSize: TextSizePreset;
  themeId: ThemeId;
  padLeft: number;
  padTop: number;
  canvas: WxCanvas;
}

export class MatchScene {
  private readonly host: MatchHost;
  private authoritativeMatch: AutoChessMatchState | null = null;
  private room: AutoChessRoomState | null = null;
  private spectateCid: string | null = null;
  private roomVersion = -1;
  private roomPoller: LongPoller | null = null;
  private combatTimer: number | null = null;
  private prepTimer: number | null = null;
  private roundResultTimer: number | null = null;
  private roundResultFallbackDeadline = 0;
  private combatSpeed: 1 | 2 | 4 = DEFAULT_COMBAT_SPEED;
  private viewSession = 0;
  private pendingSpectate = false;
  private busy = false;
  private selectedUnitId: string | null = null;
  private hideRoundResult = false;

  // Kept for full test-harness & protocol compatibility
  private readonly motion = new CombatMotion();
  private readonly playback = new CombatPlayback(() => this.motion.time);
  private readonly uiMotion = new PrepMotionController();
  private readonly vfx = new VfxEngine();
  private readonly combatVfx = new AutoChessCombatVfx();
  private readonly endgame = new EndgameChoreographer();
  private readonly qualityMonitor = new HysteresisQuality();

  private foreground = true;
  private baselineNext = false;
  private retryAfter = 0;
  private phaseAt = 0;
  private enterAt = 0;
  private spectateAnimAt = -Infinity;
  private resultSounded = false;
  private lastUpdate = 0;
  private rawWall = 0;
  private pacedClock = 0;
  private currentQuality: Quality = 'standard';

  private boardGeometry: { gx: number; gy: number; cell: number; cols: number; rows: number } | null = null;
  private readonly benchRects = new Map<number, { x: number; y: number; w: number; h: number }>();
  private readonly shopPoints = new Map<number, Point>();
  private readonly commanderPoints = new Map<string, Point>();
  private standingsScroll = 0;
  private goldHudPoint: Point = { x: 520, y: 29 };
  private hpHudPoint: Point = { x: 400, y: 29 };

  private drag: {
    source: PrepDragSource;
    x: number;
    y: number;
    lastX: number;
    phase: 'dragging' | 'submitting' | 'returning';
    started: number;
    from: Point;
  } | null = null;
  private readonly dragTilt = new SpringValue(0);

  private boardCache: BoardCacheMeta | null = null;
  private economyNotice = '';
  private economyAt = 0;
  private shopAt = 0;
  private lockAnimAt = -Infinity;
  private levelUpAt = -Infinity;
  private synergyAt = 0;
  private upgradedSynergies = new Map<string, number>();
  private highlightedSynergyId: string | null = null;
  private highlightedSynergyUntil = 0;
  private lastUrgentSec = -1;
  private urgentPulseAt = -Infinity;
  private augmentModalAt = 0;
  private lastAugmentSig = '';
  private playerHpFlashAt = -Infinity;
  private lastGold = new RollingNumber(0);
  private lastHp = new RollingNumber(100);
  private volleyTriggeredRound = -1;
  private rankedCelebrated = false;

  private frameView = '';
  private readonly wikiModal = new WikiModal();
  private readonly cutin = new UltimateCutinPlayer();

  constructor(host: MatchHost) {
    this.host = host;
  }

  /** Used by MiniGameApp to run 60fps during active motion and save battery at 30fps when idle. */
  get animating(): boolean {
    const m = this.authoritativeMatch;
    if (!m) return false;
    const now = Date.now();
    if (m.phase === 'combat' || this.playback.pending > 0 || this.playback.settling) return true;
    if (this.drag || this.uiMotion.hasActive || this.combatVfx.hasActiveFx || this.endgame.hasActive || this.cutin.hasActive) return true;
    if (now - this.enterAt < 400 || now - this.phaseAt < 900 || now - this.shopAt < 500 || now - this.spectateAnimAt < 260) return true;
    if (m.phase === 'prep') {
      const left = this.getPrepRemainingSec(m);
      if (left !== null && left <= 5) return true;
      if (m.player.pending_augments?.length) return true;
    }
    if (m.phase === 'round_result' || m.phase === 'finished') return true;
    return false;
  }

  onEnter(match: AutoChessMatchState, room?: AutoChessRoomState): void {
    const now = Date.now();
    this.authoritativeMatch = match;
    this.room = room || null;
    this.spectateCid = null;
    this.pendingSpectate = false;
    this.viewSession += 1;
    this.busy = false;
    this.combatSpeed = DEFAULT_COMBAT_SPEED;
    this.roomVersion = -1;
    this.selectedUnitId = null;
    this.standingsScroll = 0;
    this.hideRoundResult = false;

    const frames = match.combat_frames || [];
    this.motion.clear(now);
    this.combatVfx.clear(now);
    this.cutin.clear();
    void portraitRegistry.ensureSubpackage();
    const catUnits = this.host.getCatalog(match.ruleset)?.units ?? [];
    portraitRegistry.preload([
      ...catUnits.map(u => u.serial),
      ...(match.player.board ?? []).map(u => u.serial),
      ...(match.player.bench ?? []).map(u => u.serial),
      ...(match.player.shop ?? []).map(s => s?.serial),
    ]);
    this.endgame.clear();
    this.qualityMonitor.reset();
    this.host.stage.feedback.setCombat(match.phase === 'combat');
    this.playback.reset(
      `${match.id}:${match.round_num}:${match.watching_cid ?? match.player.id}`,
      match.live_snapshot ?? frames[frames.length - 1]?.snapshot ?? null,
      frames[frames.length - 1]?.seq ?? -1,
    );
    this.playback.setSpeed(this.combatSpeed);

    this.foreground = true;
    this.baselineNext = false;
    this.lastUpdate = 0;
    this.rawWall = 0;
    this.pacedClock = 0;
    this.phaseAt = now;
    this.enterAt = now;
    this.spectateAnimAt = -Infinity;
    this.shopAt = now;
    this.lockAnimAt = -Infinity;
    this.levelUpAt = -Infinity;
    this.synergyAt = 0;
    this.upgradedSynergies.clear();
    this.highlightedSynergyId = null;
    this.highlightedSynergyUntil = 0;
    this.lastUrgentSec = -1;
    this.urgentPulseAt = -Infinity;
    this.augmentModalAt = match.player.pending_augments?.length ? now : 0;
    this.lastAugmentSig = (match.player.pending_augments ?? []).map(a => a.id).join(',');
    this.playerHpFlashAt = -Infinity;
    this.lastGold.snap(match.player.gold);
    this.lastHp.snap(match.player.hp);
    this.volleyTriggeredRound = match.phase === 'round_result' || match.phase === 'finished' ? match.round_num : -1;
    this.rankedCelebrated = false;
    this.resultSounded = true;
    this.currentQuality = this.host.stage.feedback.settings.quality;

    this.drag = null;
    this.dragTilt.snap(0);
    this.uiMotion.clear();
    this.frameView = `${match.id}:${match.round_num}:${match.watching_cid ?? match.player.id}`;
    this.roundResultFallbackDeadline = match.phase === 'round_result' ? now / 1000 + 15 : 0;
    this.vfx.clear();
    this.wikiModal.close();
    this.stopTimers();

    if (this.room) {
      this.startRoomPoller(this.room.code);
    } else if (match.phase === 'prep') {
      this.schedulePrepAutoStart();
    } else if (match.phase === 'combat') {
      this.combatVfx.onCombatStart(now);
      this.scheduleCombatStep();
    } else if (match.phase === 'round_result') {
      this.scheduleRoundResultAutoNext();
    }
  }

  onLeave(): void {
    this.viewSession += 1;
    this.pendingSpectate = false;
    this.authoritativeMatch = null;
    this.playback.dispose();
    this.uiMotion.clear();
    this.drag = null;
    this.dragTilt.snap(0);
    this.boardCache = null;
    this.motion.clear();
    this.combatVfx.clear();
    this.cutin.clear();
    this.endgame.clear();
    this.qualityMonitor.reset();
    badgeSpriteCache.clear();
    this.host.stage.feedback.setCombat(false);
    this.host.stage.cancelTouch();
    this.host.stage.feedback.mixer.stop();
    this.room = null;
    this.stopTimers();
    this.vfx.clear();
    this.wikiModal.close();
  }

  setForeground(active: boolean): void {
    this.foreground = active;
    this.lastUpdate = 0;
    this.rawWall = 0;
    this.pacedClock = 0;
    this.baselineNext = true;
    this.vfx.clear();
    this.uiMotion.clear();
    this.drag = null;
    this.dragTilt.snap(0);
    this.host.stage.cancelTouch();
    this.motion.clear();
    this.combatVfx.clear();
    this.cutin.clear();
    this.endgame.clear();
    if (!active) badgeSpriteCache.clear();
    this.playback.skipToLatest(this.authoritativeMatch?.live_snapshot ?? this.playback.snapshot);
    this.roomPoller?.setForeground(active);
    this.clearPrepTimer();
    this.clearRoundResultTimer();
    if (this.combatTimer !== null) {
      clearTimeout(this.combatTimer);
      this.combatTimer = null;
    }
    if (!active) {
      this.viewSession++;
      this.busy = false;
      return;
    }
    if (this.room) {
      this.roomVersion = -1;
    } else if (this.authoritativeMatch) {
      this.pendingSpectate = true;
      void this.refreshSpectate();
    }
  }

  private get quality(): Quality {
    return this.currentQuality;
  }

  private cellCenterFor(coord: string): Point | null {
    const g = this.boardGeometry;
    if (!g) return null;
    const [c, r] = parseCoord(coord);
    if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return null;
    return {
      x: g.gx + c * g.cell + g.cell / 2,
      y: g.gy + r * g.cell + g.cell / 2,
    };
  }

  private update(now: number): void {
    if (!this.foreground) return;
    const requested = this.host.stage.feedback.settings.quality;
    const activeAnim =
      this.authoritativeMatch?.phase === 'combat' ||
      this.playback.pending > 0 ||
      this.uiMotion.hasActive ||
      this.combatVfx.hasActiveFx;
    this.currentQuality = this.qualityMonitor.sample(now, activeAnim, requested);

    const dt = this.lastUpdate ? Math.min(80, Math.max(0, now - this.lastUpdate)) : 16;
    this.lastUpdate = now;

    if (this.quality === 'minimal') {
      this.uiMotion.clear();
      this.dragTilt.snap(0);
    } else {
      this.dragTilt.step(dt, 240, 22);
      if (this.drag?.phase !== 'dragging') this.dragTilt.target = 0;
    }

    this.uiMotion.update(now, this.quality);
    const m = this.authoritativeMatch;
    const celebrateChamp =
      Boolean(m && m.phase === 'finished' && !this.playback.settling) &&
      (m!.player.placement === 1 || m!.winner_id === m!.player.id);
    this.endgame.update(now, this.quality, celebrateChamp);

    // Content-adaptive combat visual clock (leaves shared CombatPlayback untouched)
    this.playback.setSpeed(this.combatSpeed);
    const rawDt = this.rawWall ? Math.min(80, Math.max(0, now - this.rawWall)) : 0;
    this.rawWall = now;
    const pace = framePaceMultiplier(this.playback.frame, this.playback.pending, this.combatSpeed, this.quality);
    this.pacedClock = this.pacedClock ? this.pacedClock + rawDt * pace : now;

    const previous = this.playback.frame;
    const visualNow = this.motion.tick(this.pacedClock, this.quality, this.combatSpeed);
    for (const frame of this.playback.update(visualNow)) {
      this.vfx.trigger(frame.vfx_events, frame, this.playback.previous);
    }
    const frame = this.playback.frame;
    if (!frame && previous) this.vfx.clear();

    this.motion.observe(frame, this.playback.progress, this.playback.slotMs, this.quality, this.combatSpeed);
    const combatSnap = m && m.phase !== 'prep' ? this.playback.snapshot ?? frame?.snapshot ?? null : null;
    this.combatVfx.update(
      visualNow,
      this.quality,
      combatSnap,
      frame,
      this.playback.previous,
      this.playback.progress,
      this.playback.slotMs,
      coord => this.cellCenterFor(coord),
      this.boardGeometry?.cell ?? 46,
      this.host.stage.feedback.settings,
      this.combatSpeed,
      (step, activeFrame, idx, siblingSteps) => {
        if (!m || m.phase !== 'combat') return;
        const uid = step.uid;
        if (!uid) return;
        const unit =
          combatSnap?.units.find(u => u.uid === uid) ??
          activeFrame.snapshot.units.find(u => u.uid === uid);
        if (!unit || unit.is_summon || !unit.serial) return;
        const triggered = this.cutin.observeStep(
          step,
          {
            uid: unit.uid,
            serial: unit.serial,
            name: unit.name || unit.serial,
            team: unit.team === 'X' ? 'X' : 'Y',
            color: this.unitAccent(unit.serial),
            emblem: this.unitEmblem(unit.serial),
          },
          `ac:${m.id}:${m.round_num}:${activeFrame.seq}:${idx}`,
          now,
          this.combatSpeed,
          this.quality,
          activeFrame.round,
          siblingSteps,
        );
        if (triggered) {
          this.combatVfx.triggerUltimateImpact(
            unit.coord,
            coord => this.cellCenterFor(coord),
            this.boardGeometry?.cell ?? 46,
            unit.team === 'X' ? 'X' : 'Y',
            this.unitAccent(unit.serial),
            visualNow,
            this.quality,
            this.combatSpeed,
          );
          this.host.stage.feedback.triggerCombatImpact('ultimate', this.combatSpeed, this.host.stage.bgm);
        }
      },
      tier => {
        if (!m || m.phase !== 'combat') return;
        this.host.stage.feedback.triggerCombatImpact(tier, this.combatSpeed, this.host.stage.bgm);
      },
    );
    // Keep motion.particles accurate for matrix tests (<= 72 / 24 / 0)
    this.motion.particles = this.combatVfx.sparks.active;

    if (this.drag?.phase === 'returning' && now - this.drag.started >= 180) {
      this.drag = null;
    }

    if (m && ['round_result', 'finished'].includes(m.phase) && now - this.phaseAt >= 1000 && this.playback.settling) {
      this.playback.skipToLatest(m.live_snapshot ?? this.playback.snapshot);
      this.motion.clear(now);
      this.combatVfx.clear(now);
      this.cutin.clear();
      this.vfx.clear();
    }

    // Trigger post-combat survivor damage volley once combat playback finishes settling
    if (
      m &&
      ['round_result', 'finished'].includes(m.phase) &&
      !this.playback.settling &&
      this.volleyTriggeredRound !== m.round_num
    ) {
      this.volleyTriggeredRound = m.round_num;
      const rep = m.last_round_report;
      if (rep && rep.hp_damage > 0 && this.quality !== 'minimal') {
        const opp = (m.commanders || []).find(c => c.name === rep.opponent_name && c.id !== m.player.id);
        const targetPt = rep.won
          ? (opp ? this.commanderPoints.get(opp.id) : undefined) ?? { x: 1140, y: 180 }
          : this.commanderPoints.get(m.player.id) ?? this.hpHudPoint;
        this.endgame.launchCommanderVolley(
          combatSnap ?? m.live_snapshot,
          rep.won,
          rep.hp_damage,
          coord => this.cellCenterFor(coord),
          targetPt,
          now,
          this.quality,
          () => {
            if (!rep.won) this.playerHpFlashAt = Date.now();
          },
        );
      }
    }

    // Prep countdown 3-2-1 pulse & light haptic
    if (m?.phase === 'prep' && !m.player.pending_augments?.length) {
      const leftSec = this.getPrepRemainingSec(m);
      if (leftSec !== null && leftSec >= 1 && leftSec <= 3 && leftSec !== this.lastUrgentSec) {
        this.lastUrgentSec = leftSec;
        this.urgentPulseAt = now;
        if (this.quality !== 'minimal' && this.host.stage.feedback.settings.vibration) {
          try {
            wx.vibrateShort?.({ type: 'light', fail: () => {} });
          } catch {
            /* Optional hardware. */
          }
        }
      } else if (leftSec === null || leftSec > 3) {
        this.lastUrgentSec = -1;
      }
    }

    // Ranked promotion / shield burst timed with LP bar fill
    if (m?.phase === 'finished' && !this.playback.settling && m.ranked_settlement && !this.rankedCelebrated) {
      if (now - this.phaseAt >= 520) {
        this.rankedCelebrated = true;
        const rs = m.ranked_settlement;
        if (rs.promoted) {
          this.endgame.triggerPromotionBurst(640, 352, tierColor(rs.new_rank.tier_id), this.quality);
        } else if (rs.shield_card_used) {
          this.endgame.triggerShieldShatter(640, 352, this.quality);
        }
      }
    }

    this.host.stage.feedback.setCombat(m?.phase === 'combat' || this.playback.settling);
    if (m?.phase === 'combat') this.scheduleCombatStep();
    if (m && ['round_result', 'finished'].includes(m.phase) && !this.playback.settling && !this.resultSounded) {
      this.resultSounded = true;
      this.host.stage.feedback.play(
        (m.phase === 'finished' ? m.winner_id === m.player.id : m.last_round_report?.won) ? 'win' : 'lose',
        true,
      );
    }
  }

  private clearPrepTimer(): void {
    if (this.prepTimer !== null) {
      clearTimeout(this.prepTimer);
      this.prepTimer = null;
    }
  }

  private clearRoundResultTimer(): void {
    if (this.roundResultTimer !== null) {
      clearTimeout(this.roundResultTimer);
      this.roundResultTimer = null;
    }
  }

  private stopTimers(): void {
    if (this.roomPoller) {
      this.roomPoller.stop();
      this.roomPoller = null;
    }
    if (this.combatTimer !== null) {
      clearTimeout(this.combatTimer);
      this.combatTimer = null;
    }
    this.clearPrepTimer();
    this.clearRoundResultTimer();
  }

  private getRoundResultRemainingSec(m: AutoChessMatchState): number | null {
    if (m.phase !== 'round_result') return null;
    const deadline =
      typeof m.round_result_deadline === 'number' && Number.isFinite(m.round_result_deadline) && m.round_result_deadline > 0
        ? m.round_result_deadline
        : this.roundResultFallbackDeadline;
    if (!(deadline > 0)) return null;
    return Math.max(0, Math.ceil(deadline - Date.now() / 1000));
  }

  private scheduleRoundResultAutoNext(minDelayMs = 250): void {
    this.clearRoundResultTimer();
    if (this.room || !this.authoritativeMatch || this.authoritativeMatch.phase !== 'round_result') return;
    if (
      !(typeof this.authoritativeMatch.round_result_deadline === 'number' && Number.isFinite(this.authoritativeMatch.round_result_deadline) && this.authoritativeMatch.round_result_deadline > 0) &&
      this.roundResultFallbackDeadline <= 0
    ) {
      this.roundResultFallbackDeadline = Date.now() / 1000 + 15;
    }
    const deadline =
      typeof this.authoritativeMatch.round_result_deadline === 'number' && Number.isFinite(this.authoritativeMatch.round_result_deadline) && this.authoritativeMatch.round_result_deadline > 0
        ? this.authoritativeMatch.round_result_deadline
        : this.roundResultFallbackDeadline;

    const delay = Math.max(minDelayMs, deadline * 1000 - Date.now() + 250);
    this.roundResultTimer = setTimeout(() => {
      this.roundResultTimer = null;
      const cur = this.authoritativeMatch;
      if (!cur || cur.phase !== 'round_result' || this.room) return;
      if (this.busy) {
        this.scheduleRoundResultAutoNext(300);
        return;
      }
      const curDeadline =
        typeof cur.round_result_deadline === 'number' && Number.isFinite(cur.round_result_deadline) && cur.round_result_deadline > 0
          ? cur.round_result_deadline
          : this.roundResultFallbackDeadline;
      if (curDeadline * 1000 - Date.now() > 50) {
        this.scheduleRoundResultAutoNext(250);
        return;
      }
      this.host.stage.showToast('结算倒计时结束，自动进入下一回合');
      void this.dispatchAction('next_round', {}, true);
    }, delay) as unknown as number;
  }

  private getPrepRemainingSec(m: AutoChessMatchState): number | null {
    if (m.phase !== 'prep' || typeof m.prep_deadline !== 'number' || !Number.isFinite(m.prep_deadline) || m.prep_deadline <= 0) {
      return null;
    }
    return Math.max(0, Math.ceil(m.prep_deadline - Date.now() / 1000));
  }

  private schedulePrepAutoStart(minDelayMs = 250): void {
    this.clearPrepTimer();
    if (this.room || !this.authoritativeMatch || this.authoritativeMatch.phase !== 'prep') return;
    const deadline = this.authoritativeMatch.prep_deadline;
    if (typeof deadline !== 'number' || !Number.isFinite(deadline) || deadline <= 0) return;

    const delay = Math.max(minDelayMs, deadline * 1000 - Date.now() + 250);
    this.prepTimer = setTimeout(() => {
      this.prepTimer = null;
      const cur = this.authoritativeMatch;
      if (!cur || cur.phase !== 'prep' || this.room) return;
      if (this.busy) {
        this.schedulePrepAutoStart(300);
        return;
      }
      if (typeof cur.prep_deadline === 'number' && cur.prep_deadline * 1000 - Date.now() > 50) {
        this.schedulePrepAutoStart(250);
        return;
      }
      const firstAugment = cur.player.pending_augments?.[0];
      if (firstAugment) {
        void this.dispatchAction('pick_augment', { augment_id: firstAugment.id }, true);
      } else {
        this.host.stage.showToast('备战倒计时结束，自动进入战斗');
        void this.dispatchAction('start_combat', {}, true);
      }
    }, delay) as unknown as number;
  }

  private startRoomPoller(code: string): void {
    if (this.roomPoller) this.roomPoller.stop();
    this.roomPoller = new LongPoller(
      async () => {
        const session = this.viewSession;
        const target = this.spectateCid;
        const res = await pollRoom(code, this.roomVersion, 8, target);
        if (session !== this.viewSession || target !== this.spectateCid) return 'timeout';
        this.roomVersion = res.version;
        if (res.changed && res.room) {
          this.applyRoomUpdate(res.room);
          return 'changed';
        }
        return 'timeout';
      },
      err => {
        if (err instanceof ApiError && (err.status === 404 || (err.status === 403 && err.message.includes('房间')))) {
          this.stopTimers();
          this.host.stage.showToast('联机房间已不存在，请点击左上角返回大厅');
          return;
        }
        this.host.stage.showToast(`联机同步重试中：${err.message}`);
      },
    );
    this.roomPoller.start();
  }

  private applyRoomUpdate(room: AutoChessRoomState): void {
    this.room = room;
    if (room.match) {
      this.applyMatchUpdate(room.match);
    }
  }

  private applyMatchUpdate(next: AutoChessMatchState): void {
    if (
      next.phase === 'prep' &&
      !this.room &&
      !this.pendingSpectate &&
      next.watching_cid === next.player.id &&
      this.spectateCid
    ) {
      this.spectateCid = null;
    }
    const prev = this.authoritativeMatch;
    const prevPhase = prev?.phase;
    this.authoritativeMatch = next;

    if (this.drag?.phase === 'dragging' && !validDragSource(next, this.drag.source)) {
      this.drag = null;
      this.host.stage.cancelTouch();
    }

    const now = Date.now();
    this.lastGold.set(next.player.gold, now, 300);
    if (next.player.hp < this.lastHp.target) {
      this.playerHpFlashAt = now;
    }
    this.lastHp.set(next.player.hp, now, 340);

    // Augment appearance timestamp for staggered card rise
    const augSig = (next.player.pending_augments ?? []).map(a => a.id).join(',');
    if (augSig && augSig !== this.lastAugmentSig) {
      this.augmentModalAt = now;
    }
    this.lastAugmentSig = augSig;

    if (prevPhase !== next.phase) {
      this.phaseAt = now;
      this.resultSounded = false;
      this.rankedCelebrated = false;
      this.drag = null;
      this.dragTilt.snap(0);
      this.host.stage.cancelTouch();
      this.uiMotion.clear();
      this.host.stage.feedback.setCombat(next.phase === 'combat');
      this.host.stage.bgm.setSceneContext(
        next.phase === 'combat'
          ? 'combat'
          : next.phase === 'round_result' || next.phase === 'finished'
            ? 'victory'
            : 'prep',
      );
      if (prevPhase === 'prep' && next.phase === 'combat' && !this.baselineNext) {
        this.combatVfx.onCombatStart(now);
        this.host.stage.feedback.play('augment', true);
        const aliveCount = (next.commanders || []).filter(c => !c.eliminated).length;
        const isFinalDuel = next.mode !== 'pve12' && aliveCount === 2;
        const isPveBoss = next.mode === 'pve12' && (next.round_num % 4 === 0 || next.round_num >= 12);
        const opp = next.opponent_name || next.pve_wave?.name || next.arena_name || '';
        this.host.stage.triggerBattleTransition({
          kind: 'round_combat',
          title: isFinalDuel
            ? `★ 第 ${next.round_num} 回合 · 巅峰对决 ★`
            : isPveBoss
              ? `第 ${next.round_num} 关 · 星序首领战`
              : `第 ${next.round_num} 回合 · 开战`,
          subtitle: opp ? `VS ${opp}` : undefined,
          accent: isFinalDuel ? '#ffe081' : isPveBoss ? '#ff7d6b' : PALETTE.gold,
        });
      }
      if (next.phase === 'prep') {
        this.shopAt = now;
      }
    }

    if (prev && prev.round_num === next.round_num) {
      const leveledUp = next.player.level > prev.player.level;
      if (leveledUp) {
        this.economyNotice = '人口 +1';
        this.economyAt = now;
        this.levelUpAt = now;
        const g = this.boardGeometry;
        if (g && this.quality !== 'minimal') {
          const deployCols = next.map.deploy_cols?.Y ?? [0, 1, 2];
          const minC = Math.min(...deployCols);
          const maxC = Math.max(...deployCols);
          this.uiMotion.triggerBoardSweep(
            { x: g.gx + minC * g.cell, y: g.gy, w: (maxC - minC + 1) * g.cell, h: g.rows * g.cell },
            PALETTE.gold,
            now,
          );
          this.uiMotion.rings.spawn(this.goldHudPoint.x + 115, 29, 10, 56, PALETTE.gold, 420, 2.4, true);
        }
      }

      // Detect individual upgraded synergies for targeted row highlight & board constellation beams
      for (const s of next.player.synergies ?? []) {
        const oldTier = prev.player.synergies.find(p => p.id === s.id)?.active_tier?.count ?? 0;
        const newTier = s.active_tier?.count ?? 0;
        if (newTier > oldTier) {
          this.synergyAt = now;
          this.upgradedSynergies.set(s.id, now);
          const pts = next.player.board
            .filter(u => u.coord && u.traits.includes(s.id))
            .map(u => this.cellCenterFor(u.coord!))
            .filter((pt): pt is Point => !!pt);
          this.uiMotion.triggerSynergyResonance(s.id, pts, this.quality);
        }
      }
    }

    const frames = next.combat_frames || [];
    const latest = frames[frames.length - 1];
    const snapshot = next.live_snapshot ?? latest?.snapshot ?? null;
    const view = `${next.id}:${next.round_num}:${next.watching_cid ?? next.player.id}`;
    if (view !== this.frameView || this.baselineNext || next.phase === 'prep' || next.player.skip_combat) {
      this.motion.clear(now);
      this.combatVfx.clear(now);
      this.cutin.clear();
      this.rawWall = 0;
      this.pacedClock = 0;
      this.playback.reset(view, snapshot, latest?.seq ?? -1);
      this.vfx.clear();
      this.baselineNext = false;
    } else {
      if (!this.playback.snapshot && frames[0]) {
        this.playback.reset(view, frames[0].snapshot, frames[0].seq ?? -1);
      }
      if (!this.playback.enqueue(frames, snapshot, !!this.room)) {
        this.vfx.clear();
        this.motion.clear(now);
        this.combatVfx.clear(now);
        this.cutin.clear();
      }
    }
    this.frameView = view;
    if (next.phase === 'round_result' || next.phase === 'finished') {
      this.playback.finish();
    }

    if (prevPhase !== 'round_result' && next.phase === 'round_result') {
      this.hideRoundResult = false;
      this.roundResultFallbackDeadline = Date.now() / 1000 + 15;
    }
    if (next.phase !== 'round_result') {
      this.roundResultFallbackDeadline = 0;
      this.clearRoundResultTimer();
    } else if (!this.room) {
      this.scheduleRoundResultAutoNext();
    }
    if (next.phase !== 'prep') {
      this.selectedUnitId = null;
      this.highlightedSynergyId = null;
    }

    if (!this.room && next.phase === 'prep') {
      this.schedulePrepAutoStart();
    } else if (next.phase !== 'prep') {
      this.clearPrepTimer();
    }

    if (!this.room && next.phase === 'combat') {
      this.scheduleCombatStep();
    } else if (next.phase !== 'combat' && this.combatTimer !== null) {
      clearTimeout(this.combatTimer);
      this.combatTimer = null;
    }
  }

  private scheduleCombatStep(): void {
    if (
      !this.foreground ||
      this.room ||
      !this.authoritativeMatch ||
      this.authoritativeMatch.phase !== 'combat' ||
      this.busy ||
      this.pendingSpectate ||
      this.combatTimer !== null ||
      this.playback.pending > 2 ||
      Date.now() < this.retryAfter
    ) {
      return;
    }
    this.combatTimer = setTimeout(() => {
      this.combatTimer = null;
      if (
        !this.foreground ||
        this.busy ||
        this.room ||
        this.authoritativeMatch?.phase !== 'combat' ||
        this.playback.pending > 2
      ) {
        return;
      }
      void this.dispatchAction('step_combat', { steps: 4 }, true);
    }, 0) as unknown as number;
  }

  private selectSpectate(cid: string): void {
    if (!this.authoritativeMatch) return;
    const target = cid === this.authoritativeMatch.player.id ? null : cid;
    if (target === this.spectateCid) return;
    this.spectateCid = target;
    this.spectateAnimAt = Date.now();
    this.baselineNext = true;
    this.playback.dispose();
    this.vfx.clear();
    this.combatVfx.clear();
    this.cutin.clear();
    this.uiMotion.clear();
    this.drag = null;
    this.dragTilt.snap(0);
    this.host.stage.cancelTouch();
    this.selectedUnitId = null;
    if (this.room) {
      this.roomVersion = -1;
      this.startRoomPoller(this.room.code);
    } else {
      this.pendingSpectate = true;
      void this.refreshSpectate();
    }
  }

  private async refreshSpectate(): Promise<void> {
    if (!this.authoritativeMatch || this.room || this.busy || !this.pendingSpectate) return;
    const session = this.viewSession;
    const target = this.spectateCid;
    this.pendingSpectate = false;
    this.busy = true;
    try {
      const next = await getAutoChessMatch(this.authoritativeMatch.id, undefined, target);
      if (session === this.viewSession && target === this.spectateCid) {
        this.pendingSpectate = false;
        this.applyMatchUpdate(next);
      }
    } catch (err) {
      if (session === this.viewSession && target === this.spectateCid) {
        this.pendingSpectate = false;
        const watching = this.authoritativeMatch?.watching_cid;
        this.spectateCid = watching && watching !== this.authoritativeMatch?.player.id ? watching : null;
        this.host.stage.showToast(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (session === this.viewSession) {
        this.busy = false;
        if (this.pendingSpectate) void this.refreshSpectate();
      }
    }
  }

  private async dispatchAction(
    action: string,
    payload: Record<string, unknown> = {},
    silentSuccess = false,
  ): Promise<void> {
    if (!this.authoritativeMatch || this.busy) return;
    this.busy = true;
    const session = this.viewSession;
    const target = this.spectateCid;
    const before = this.authoritativeMatch;

    // Capture source screen coordinate before sell/stance mutations remove or alter the unit
    let actionOriginPt: Point | null = null;
    if (action === 'sell' && typeof payload.unit_id === 'string') {
      const soldUnit = this.allOwnedUnits(before).find(u => u.id === payload.unit_id);
      if (this.drag?.source.kind === 'owned' && this.drag.source.position.id === payload.unit_id) {
        actionOriginPt = { x: this.drag.x, y: this.drag.y };
      } else if (soldUnit) {
        actionOriginPt = this.locate(soldUnit);
      }
    } else if (action === 'set_stance' && typeof payload.unit_id === 'string') {
      const u = this.allOwnedUnits(before).find(x => x.id === payload.unit_id);
      if (u) actionOriginPt = this.locate(u);
    }

    if (action === 'skip_combat' || action === 'resolve_combat') {
      this.playback.skipToLatest(this.authoritativeMatch.live_snapshot ?? this.playback.snapshot);
      this.vfx.clear();
      this.combatVfx.clear();
      this.cutin.clear();
      this.baselineNext = true;
    }

    let shouldBackoff = false;
    try {
      if (this.room) {
        const res = await sendRoomAction(this.room.code, action, payload, target);
        if (session !== this.viewSession) return;
        if (target === this.spectateCid) this.applyRoomUpdate(res.room);
        if (res.ok && target === this.spectateCid && res.room.match) {
          this.actionFeedback(
            action,
            preparationEvents(before, res.room.match, res.ui_events, action),
            before,
            res.room.match,
            payload,
            actionOriginPt,
          );
        }
        if (!res.ok) shouldBackoff = true;
        if (!res.ok || !silentSuccess) {
          if (res.message) this.host.stage.showToast(res.message);
        }
      } else {
        const res = await sendAutoChessAction(this.authoritativeMatch.id, action, payload, undefined, target);
        if (session !== this.viewSession) return;
        if (res.account) {
          this.host.setAccount(res.account);
        }
        if (res.ranked_settlement) {
          res.match.ranked_settlement = res.ranked_settlement;
        }
        if (target === this.spectateCid) this.applyMatchUpdate(res.match);
        if (res.ok && target === this.spectateCid) {
          this.actionFeedback(
            action,
            preparationEvents(before, res.match, res.ui_events, action),
            before,
            res.match,
            payload,
            actionOriginPt,
          );
        }
        if (!res.ok) shouldBackoff = true;
        if (!res.ok || !silentSuccess) {
          if (res.message) this.host.stage.showToast(res.message);
        }
      }
    } catch (err) {
      if (session !== this.viewSession) return;
      shouldBackoff = true;
      if (!this.room && action !== 'step_combat') {
        try {
          const fresh = await getAutoChessMatch(this.authoritativeMatch!.id, undefined, target);
          if (session === this.viewSession && target === this.spectateCid) {
            this.baselineNext = true;
            this.applyMatchUpdate(fresh);
          }
        } catch {
          /* The next user action can retry the read. */
        }
      } else if (this.room) {
        this.roomVersion = -1;
      }
      if (this.room && err instanceof ApiError && err.status === 404) {
        this.stopTimers();
      }
      this.host.stage.showToast(err instanceof Error ? err.message : String(err));
    } finally {
      if (session === this.viewSession) {
        this.busy = false;
        if (shouldBackoff) this.retryAfter = Date.now() + 1500;
        if (this.drag?.phase === 'submitting') {
          this.drag.phase = 'returning';
          this.drag.started = Date.now();
        }
        if (!this.room && this.authoritativeMatch?.phase === 'combat') {
          this.scheduleCombatStep();
        } else if (!this.room && this.authoritativeMatch?.phase === 'prep') {
          this.schedulePrepAutoStart(shouldBackoff ? 2500 : 250);
        } else if (!this.room && this.authoritativeMatch?.phase === 'round_result') {
          this.scheduleRoundResultAutoNext(shouldBackoff ? 2500 : 250);
        }
        if (this.pendingSpectate) void this.refreshSpectate();
      }
    }
  }

  private locate(source: AutoChessUiSource): Point | null {
    if (source.location === 'bench') {
      const r = this.benchRects.get(source.bench_idx ?? -1);
      return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
    }
    const g = this.boardGeometry;
    if (!g || !source.coord) return null;
    const [c, r] = parseCoord(source.coord);
    return { x: g.gx + (c + 0.5) * g.cell, y: g.gy + (r + 0.5) * g.cell };
  }

  private actionFeedback(
    action: string,
    events: AutoChessUiEvent[],
    before?: AutoChessMatchState,
    after?: AutoChessMatchState,
    payload?: Record<string, unknown>,
    originPt?: Point | null,
  ): void {
    const now = Date.now();
    const sounds: Record<string, Sound> = {
      buy: 'purchase',
      buy_to: 'purchase',
      reroll: 'reroll',
      sell: 'sell',
      deploy: 'drop',
      swap: 'drop',
      recall: 'drop',
      move_bench: 'drop',
      auto_arrange: 'drop',
      pick_augment: 'augment',
      buy_xp: 'purchase',
      lock_shop: 'click',
    };
    if (sounds[action]) this.host.stage.feedback.play(sounds[action], action === 'pick_augment');
    if (action === 'reroll') this.shopAt = now;
    if (action === 'lock_shop') this.lockAnimAt = now;

    if (this.quality === 'minimal' && events.some(e => e.type === 'merge')) {
      this.host.stage.feedback.play('merge', true);
    }
    if (this.quality !== 'minimal') {
      this.uiMotion.start(
        events,
        s => this.locate(s),
        i => this.shopPoints.get(i) ?? null,
        now,
      );

      // Synthesize smooth flights for deploy / recall / move_bench / auto_arrange (zero teleports!)
      if (before && after && ['deploy', 'recall', 'move_bench', 'auto_arrange'].includes(action)) {
        const stagger = action === 'auto_arrange' ? 28 : 0;
        const moved = this.uiMotion.diffRelocations(before, after, events, s => this.locate(s), now, stagger);
        if (action === 'auto_arrange' && moved > 0 && this.boardGeometry) {
          const g = this.boardGeometry;
          this.uiMotion.triggerBoardSweep(
            { x: g.gx, y: g.gy, w: g.cols * g.cell, h: g.rows * g.cell },
            PALETTE.cyan,
            now,
          );
        }
      }

      // Sell coins arc to top HUD Gold capsule
      if (action === 'sell' && originPt && before && after) {
        const refund = Math.max(1, after.player.gold - before.player.gold);
        this.uiMotion.triggerSellCoins(originPt, this.goldHudPoint, refund, this.quality);
      }

      // Stance pulse ripple
      if (action === 'set_stance' && originPt && typeof payload?.stance === 'string') {
        this.uiMotion.triggerStancePulse(originPt, payload.stance, this.quality);
      }
    }
    if (this.drag?.phase === 'submitting') this.drag = null;
  }

  private dragHandlers(
    item: AutoChessOwnedUnit | AutoChessShopSlot,
  ): Pick<import('../rendering/ui').HitRegion, 'onDragStart' | 'onDragMove' | 'onDrop' | 'onDragCancel'> {
    const initial = this.authoritativeMatch;
    const source = initial && ('id' in item ? ownedDragSource(initial, item) : shopDragSource(initial, item));
    return {
      onDragStart: (x, y) => {
        const m = this.authoritativeMatch;
        if (this.busy || !m || !source || !validDragSource(m, source)) return;
        const from = source.kind === 'owned' ? this.locate(source.position) : this.shopPoints.get(source.index);
        this.uiMotion.clear();
        this.selectedUnitId = null;
        this.dragTilt.snap(0);
        this.drag = { source, x, y, lastX: x, phase: 'dragging', started: Date.now(), from: from ?? { x, y } };
      },
      onDragMove: (x, y) => {
        if (this.drag?.phase !== 'dragging') return;
        const vx = x - this.drag.lastX;
        this.drag.lastX = x;
        this.drag.x = x;
        this.drag.y = y;
        this.dragTilt.target = Math.max(-0.22, Math.min(0.22, vx * 0.015));
      },
      onDrop: (x, y) => this.dropUnit(x, y),
      onDragCancel: () => {
        this.drag = null;
        this.dragTilt.target = 0;
      },
    };
  }

  private dropTargetAt(x: number, y: number): PrepDropTarget | null {
    if (pointInRect(x, y, this.cancelDragRect)) return { location: 'cancel' };
    if (pointInRect(x, y, this.sellRect)) return { location: 'sell' };
    if (this.drag?.source.kind === 'shop' && this.shopDragRect && pointInRect(x, y, this.shopDragRect)) {
      return { location: 'cancel' };
    }
    const g = this.boardGeometry;
    if (g && pointInRect(x, y, { x: g.gx, y: g.gy, w: g.cell * g.cols, h: g.cell * g.rows })) {
      const col = Math.floor((x - g.gx) / g.cell);
      const row = Math.floor((y - g.gy) / g.cell);
      if (col < g.cols && row < g.rows) return { location: 'board', coord: formatCoord(col, row) };
    }
    for (const [bench_idx, rect] of this.benchRects) {
      if (pointInRect(x, y, rect)) return { location: 'bench', bench_idx };
    }
    return null;
  }

  private readonly sellRect = { x: 250, y: 606, w: 980, h: 104 };
  private readonly cancelDragRect = { x: 45, y: 606, w: 190, h: 104 };
  private shopDragRect: { x: number; y: number; w: number; h: number } | null = null;

  private dropUnit(x: number, y: number): void {
    const drag = this.drag;
    const match = this.authoritativeMatch;
    if (!drag || drag.phase !== 'dragging' || !match) return;
    drag.x = x;
    drag.y = y;
    this.dragTilt.target = 0;
    const decision = this.busy ? {} : prepDrop(match, drag.source, this.dropTargetAt(x, y));
    if ('action' in decision) {
      drag.phase = 'submitting';
      if (decision.notice) this.host.stage.showToast(decision.notice);
      void this.dispatchAction(decision.action, decision.payload, true);
    } else {
      drag.phase = 'returning';
      drag.started = Date.now();
      if (decision.reason) this.host.stage.showToast(decision.reason);
    }
  }

  private isDraggedUnit(id: string): boolean {
    const source = this.drag?.source;
    return source?.kind === 'owned' && source.position.id === id;
  }

  private unitRange(serial: string): number {
    const meta = this.host.getCatalog(this.authoritativeMatch?.ruleset)?.units.find(u => u.serial === serial);
    if (meta?.range) return meta.range;
    const owned = this.authoritativeMatch && this.allOwnedUnits(this.authoritativeMatch).find(u => u.serial === serial);
    return owned?.range ?? 1;
  }

  private renderDrag(now: number): void {
    const drag = this.drag;
    const match = this.authoritativeMatch;
    if (!drag || !match) return;
    const { source } = drag;
    const ctx = this.host.stage.ctx;
    let { x, y } = drag;

    if (drag.phase === 'returning') {
      const t = this.quality === 'minimal' ? 1 : easeOut((now - drag.started) / 180);
      const current =
        source.kind === 'owned'
          ? this.allOwnedUnits(match).find(unit => unit.id === source.position.id)
          : undefined;
      if (source.kind === 'owned' && !current) {
        this.drag = null;
        return;
      }
      const destination = (current ? this.locate(current) : null) ?? drag.from;
      x += (destination.x - x) * t;
      y += (destination.y - y) * t;
      if (t >= 1) {
        this.drag = null;
        return;
      }
    }

    if (drag.phase === 'dragging') {
      const hoverTarget = this.dropTargetAt(drag.x, drag.y);
      const decision = prepDrop(match, source, hoverTarget);

      // Draw magnetic ghost preview & swap arc on board/bench hover
      if ('action' in decision && hoverTarget && (hoverTarget.location === 'board' || hoverTarget.location === 'bench')) {
        const destPt =
          hoverTarget.location === 'board'
            ? this.cellCenterFor(hoverTarget.coord)
            : (() => {
                const br = this.benchRects.get(hoverTarget.bench_idx);
                return br ? { x: br.x + br.w / 2, y: br.y + br.h / 2 } : null;
              })();
        if (destPt) {
          if (decision.action === 'swap') {
            if (this.quality !== 'minimal') {
              ctx.save();
              ctx.strokeStyle = hexToRgba(PALETTE.gold, 0.82);
              ctx.lineWidth = 2.2;
              ctx.setLineDash([6, 4]);
              const mx = (drag.from.x + destPt.x) / 2;
              const my = (drag.from.y + destPt.y) / 2 - 28;
              ctx.beginPath();
              ctx.moveTo(drag.from.x, drag.from.y);
              ctx.quadraticCurveTo(mx, my, destPt.x, destPt.y);
              ctx.stroke();
              ctx.setLineDash([]);
              // Crisp golden swap halo around target occupant
              ctx.strokeStyle = PALETTE.gold;
              ctx.lineWidth = 2.4;
              ctx.beginPath();
              ctx.arc(destPt.x, destPt.y - 2, 22, 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();
            }
          } else {
            ctx.save();
            ctx.globalAlpha = 0.42;
            badgeSpriteCache.draw(
              ctx,
              destPt.x,
              destPt.y - 2,
              17,
              this.unitEmblem(source.serial),
              this.unitAccent(source.serial),
              PALETTE.gold,
              this.unitCustomImage(source.serial, 'Y', false, match),
            );
            ctx.restore();
          }
        }
      }

      // Cancel drop zone
      const cancel = this.cancelDragRect;
      const cancelHover = pointInRect(drag.x, drag.y, cancel);
      fillRoundRect(ctx, cancel.x, cancel.y, cancel.w, cancel.h, 12, cancelHover ? PALETTE.bgCardHover : PALETTE.bgCard);
      strokeRoundRect(ctx, cancel.x, cancel.y, cancel.w, cancel.h, 12, cancelHover ? PALETTE.gold : PALETTE.borderBright, cancelHover ? 2.4 : 1.6);
      drawClippedText(
        ctx,
        '撤回拖拽',
        cancel.x + cancel.w / 2,
        cancel.y + cancel.h / 2,
        cancel.w - 24,
        cancelHover ? PALETTE.gold : PALETTE.textMain,
        '700 20px "PingFang SC", sans-serif',
        'center',
        'middle',
      );

      // Sell drop zone (owned units only)
      if (source.kind === 'owned') {
        const refund =
          source.star === 1 ? source.cost : Math.max(source.cost, Math.round(source.cost * 3 ** (source.star - 1) * 0.7));
        const rect = this.sellRect;
        const sellHover = pointInRect(drag.x, drag.y, rect);
        const pulse = this.quality === 'minimal' ? 0.5 : 0.5 + 0.5 * Math.sin(now / 180);
        fillRoundRect(
          ctx,
          rect.x,
          rect.y,
          rect.w,
          rect.h,
          12,
          sellHover ? `rgba(120, 38, 68, ${0.88 + pulse * 0.1})` : 'rgba(52, 26, 48, 0.92)',
        );
        strokeRoundRect(
          ctx,
          rect.x,
          rect.y,
          rect.w,
          rect.h,
          12,
          sellHover ? '#ff8ca8' : PALETTE.rose,
          sellHover ? 2.8 : 1.8,
        );
        drawClippedText(
          ctx,
          `出售 ${source.name} · 返还 +${refund}G · 松手确认`,
          rect.x + rect.w / 2,
          rect.y + rect.h / 2,
          rect.w - 60,
          sellHover ? '#ffe49e' : PALETTE.rose,
          `700 ${sellHover ? 25 : 23}px "PingFang SC", sans-serif`,
          'center',
          'middle',
        );
      }
    }

    // Lifted dragged token with soft shadow & spring tilt
    const badgeR = this.quality === 'minimal' ? 19 : 25;
    const tilt = this.quality === 'minimal' ? 0 : this.dragTilt.value;
    ctx.save();
    // Elevated ground shadow
    ctx.fillStyle = 'rgba(4, 6, 16, 0.48)';
    fillShadowOval(ctx, x, y + 10, badgeR * 0.85, badgeR * 0.42);

    ctx.translate(x, y - 16);
    if (tilt !== 0) ctx.rotate(tilt);
    badgeSpriteCache.draw(
      ctx,
      0,
      0,
      badgeR,
      this.unitEmblem(source.serial),
      this.unitAccent(source.serial),
      PALETTE.gold,
      this.unitCustomImage(source.serial, 'Y', false, match),
    );
    if (source.kind === 'owned' && source.star > 1) {
      drawClippedText(ctx, '★'.repeat(source.star), 0, -badgeR - 9, 64, PALETTE.gold, '700 15px sans-serif', 'center', 'middle');
    }
    ctx.restore();
  }

  private unitAccent(serial: string): string {
    const meta = this.host.getCatalog(this.authoritativeMatch?.ruleset)?.units.find(u => u.serial === serial);
    return meta?.accent || costColor(meta?.cost || 1);
  }

  private unitEmblem(serial: string, isSummon = false): string {
    const meta = this.host.getCatalog(this.authoritativeMatch?.ruleset)?.units.find(u => u.serial === serial);
    if (meta?.emblem) return meta.emblem;
    return isSummon ? 'star' : 'flame';
  }

  private unitCustomImage(serial: string, team: 'Y' | 'X', inCombat: boolean, m: AutoChessMatchState): WxImage | null {
    const url = inCombat
      ? m.bout_token_overrides?.[team]?.[serial]
      : this.host.getAccount()?.token_overrides?.[serial];
    return this.host.stage.getCachedImage(url);
  }

  private allOwnedUnits(m: AutoChessMatchState): AutoChessOwnedUnit[] {
    return [...m.player.board, ...m.player.bench];
  }

  private selectedOwnedUnit(m: AutoChessMatchState): AutoChessOwnedUnit | null {
    if (!this.selectedUnitId) return null;
    return this.allOwnedUnits(m).find(u => u.id === this.selectedUnitId) || null;
  }

  private isPlayerEliminated(m: AutoChessMatchState): boolean {
    const me = (m.commanders || []).find(c => c.id === m.player.id);
    return Boolean(me?.eliminated || m.player.hp <= 0);
  }

  private handleTapUnit(unit: AutoChessOwnedUnit): void {
    const m = this.authoritativeMatch;
    if (!m || m.phase !== 'prep') return;
    if (!this.selectedUnitId) {
      this.selectedUnitId = unit.id;
      return;
    }
    if (this.selectedUnitId === unit.id) {
      this.selectedUnitId = null;
      return;
    }
    const fromId = this.selectedUnitId;
    this.selectedUnitId = null;
    void this.dispatchAction('swap', { unit_a: fromId, unit_b: unit.id }, true);
  }

  private handleTapBoardCell(coord: string, unitOnCell: AutoChessOwnedUnit | undefined): void {
    const m = this.authoritativeMatch;
    if (!m || m.phase !== 'prep') return;
    if (unitOnCell) {
      this.handleTapUnit(unitOnCell);
      return;
    }
    if (!this.selectedUnitId) return;
    const terrain = m.map.terrain[coord];
    if (terrain === 'wall') {
      this.host.stage.showToast('墙体地形不可布阵');
      return;
    }
    const [col] = parseCoord(coord);
    const allowedCols = m.map.deploy_cols?.Y || [];
    if (allowedCols.length > 0 && !allowedCols.includes(col)) {
      this.host.stage.showToast('仅可在己方蓝色部署区布阵');
      return;
    }
    const uid = this.selectedUnitId;
    this.selectedUnitId = null;
    void this.dispatchAction('deploy', { unit_id: uid, coord }, true);
  }

  private renderAmbientBackdrop(ctx: WxCanvasRenderingContext2D, m: AutoChessMatchState, _now: number): void {
    ctx.fillStyle = PALETTE.bgDeep;
    ctx.fillRect(0, 0, 1280, 720);
    if (this.quality === 'minimal') return;

    const combatSnap = m.phase !== 'prep' ? this.playback.snapshot ?? this.playback.frame?.snapshot ?? null : null;
    const isOvertime =
      m.phase === 'combat' &&
      Boolean(combatSnap && combatSnap.overtime_start_round > 0 && combatSnap.round >= combatSnap.overtime_start_round);
    const isScouting = Boolean(m.lineup || (m.watching_cid && m.watching_cid !== m.player.id));

    // Crisp 2px phase accent line below top HUD (zero radial gradients, zero ambient stars)
    ctx.fillStyle = isOvertime
      ? 'rgba(255, 138, 84, 0.72)'
      : m.phase === 'combat'
        ? 'rgba(156, 134, 236, 0.45)'
        : isScouting
          ? 'rgba(176, 128, 240, 0.5)'
          : 'rgba(92, 225, 208, 0.36)';
    ctx.fillRect(0, 62, 1280, 2);
  }

  render(): void {
    const now = Date.now();
    this.update(now);
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const m = this.authoritativeMatch;
    if (!m) return;

    this.renderAmbientBackdrop(ctx, m, now);

    const padX = Math.max(16, stage.safeLeft);
    const rightX = 1280 - Math.max(16, stage.safeRight);

    // Subtle scene enter slide/fade (never blocks input)
    const enterT = this.quality === 'minimal' ? 1 : easeOutCubic((now - this.enterAt) / 240);
    const prepShake = this.uiMotion.shakeOffset(now, stage.feedback.settings.shake, this.quality);

    ctx.save();
    if (enterT < 1) ctx.globalAlpha = enterT;
    if (prepShake !== 0) ctx.translate(prepShake, 0);

    this.renderTopHud(padX, rightX, m, now);
    this.renderLeftSidebar(padX, 68, 244, 446, m, now);
    this.renderCommandersStrip(rightX - 244, 68, 244, 446, m, now);
    this.renderBoardArea(padX + 252, 68, rightX - padX - 504, 446, m, now);
    this.renderBottomDock(padX, rightX, 522, 188, m, now);
    ctx.restore();

    // L6: Cross-region preparation flights, 2-star / 3-star merges, sell coins, synergy links
    if (this.quality !== 'minimal') {
      this.uiMotion.render(ctx, now, this.quality, {
        badge: (serial, x, y, scale, star) => {
          badgeSpriteCache.draw(
            ctx,
            x,
            y,
            18 * scale,
            this.unitEmblem(serial),
            this.unitAccent(serial),
            star && star >= 3 ? '#ffe081' : PALETTE.gold,
            this.unitCustomImage(serial, 'Y', false, m),
          );
        },
        onMerge: () => {
          stage.feedback.play('merge', true);
        },
        flashEnabled: stage.feedback.settings.flash,
        shakeEnabled: stage.feedback.settings.shake,
      });
    }

    // Drag ghost & drop zones
    this.renderDrag(now);

    // Post-combat commander damage volleys & global sparks
    this.endgame.renderOverlay(ctx, this.quality);

    // Floating economy delta notice above HUD
    if (this.economyNotice && now - this.economyAt < 850) {
      const et = clamp01((now - this.economyAt) / 850);
      ctx.save();
      ctx.globalAlpha = 1 - clamp01((et - 0.5) / 0.5);
      drawClippedText(
        ctx,
        this.economyNotice,
        this.goldHudPoint.x,
        62 - easeOutCubic(et) * 20,
        300,
        PALETTE.gold,
        '700 19px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
      ctx.restore();
    }

    // Prep urgent 3-2-1 countdown pulse over board
    if (m.phase === 'prep' && !m.player.pending_augments?.length && this.lastUrgentSec >= 1 && this.lastUrgentSec <= 3) {
      const age = now - this.urgentPulseAt;
      if (age >= 0 && age < 650 && this.quality !== 'minimal') {
        const ut = age / 650;
        const scale = lerp(1.5, 0.85, easeOutCubic(ut));
        ctx.save();
        ctx.globalAlpha = (1 - ut) * 0.72;
        ctx.translate(640, 290);
        ctx.scale(scale, scale);
        ctx.font = '700 58px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 6;
        ctx.strokeStyle = 'rgba(24, 10, 22, 0.85)';
        ctx.strokeText(String(this.lastUrgentSec), 0, 0);
        ctx.fillStyle = '#ff7b98';
        ctx.fillText(String(this.lastUrgentSec), 0, 0);
        ctx.restore();
      }
    }

    if (m.motion_protocol !== 1) {
      drawClippedText(ctx, '服务器兼容模式 · 部分动效需更新后端', 1080, 708, 360, PALETTE.textMuted, '13px sans-serif', 'center', 'middle');
    }
    if (m.phase === 'combat' && this.playback.stalled) {
      drawClippedText(ctx, '同步战况中…', 640, 502, 280, PALETTE.textMuted, '16px sans-serif', 'center', 'middle');
    }

    // Diagonal astral combat opening ribbon banner
    this.renderCombatOpeningBanner(ctx, m, now);

    // Ultimate skill portrait cut-in animation (above board & HUD, below modals, non-blocking)
    if (m.phase === 'combat' && this.cutin.hasActive) {
      this.cutin.render(ctx, now, this.quality);
    }

    // Tap-to-skip overlay during brief post-combat damage volley
    const volleyBlocking =
      this.endgame.isVolleyBlocking(now) && ['round_result', 'finished'].includes(m.phase) && !this.playback.settling;
    if (volleyBlocking) {
      stage.addHitRegion({
        x: 0,
        y: 0,
        w: 1280,
        h: 720,
        onTap: () => this.endgame.skipVolley(),
      });
    }

    // L7: Modals (Augment / Round Result / Finished) with spring pop-in
    const hasAugment = m.phase === 'prep' && Boolean(m.player.pending_augments?.length);
    const hasRoundResult =
      m.phase === 'round_result' && Boolean(m.last_round_report) && !this.hideRoundResult && !this.playback.settling && !volleyBlocking;
    const hasFinished = m.phase === 'finished' && !this.playback.settling && !volleyBlocking;

    if (hasAugment || hasRoundResult || hasFinished) {
      ctx.save();
      const modalBaseAt = hasAugment ? this.augmentModalAt : this.phaseAt;
      if (this.quality !== 'minimal') {
        ctx.globalAlpha = easeOutCubic((now - modalBaseAt) / 200);
      }
      if (hasAugment) this.renderAugmentModal(m, now);
      else if (hasRoundResult) this.renderRoundResultModal(m, now);
      else if (hasFinished) this.renderFinishedModal(m, now);
      ctx.restore();
    }

    stage.menuFeedback = true;
    this.wikiModal.render(stage, this.host.getCatalog(m.ruleset), {
      getCatalog: ruleset => this.host.getCatalog(ruleset),
      setCatalog: cat => this.host.setCatalog?.(cat),
    });
    stage.menuFeedback = false;

    if (import.meta.env.DEV) {
      drawClippedText(
        ctx,
        `帧 ${this.playback.playedSeq}/${this.playback.receivedSeq} · 队列 ${this.playback.pending} · 追赶 ${this.playback.catchups} · 粒子 ${this.combatVfx.sparks.active} · 画质 ${this.quality} · 声道 ${stage.feedback.mixer.voices}`,
        94,
        708,
        1060,
        PALETTE.textMuted,
        '13px sans-serif',
      );
    }
  }

  private renderCombatOpeningBanner(ctx: WxCanvasRenderingContext2D, m: AutoChessMatchState, now: number): void {
    if (this.quality === 'minimal' || m.phase !== 'combat' || this.host.stage.battleTransition.active) return;
    const elapsed = now - this.phaseAt;
    if (elapsed < 0 || elapsed >= 740) return;

    const t = elapsed / 740;
    const enterT = clamp01(t / 0.25);
    const exitT = clamp01((t - 0.72) / 0.28);
    const alpha = easeOutCubic(enterT) * (1 - exitT);
    const slide = (1 - easeOutCubic(enterT)) * 60 - exitT * 40;

    const aliveCount = (m.commanders || []).filter(c => !c.eliminated).length;
    const isFinalDuel = m.mode !== 'pve12' && aliveCount === 2;
    const isPveBoss = m.mode === 'pve12' && (m.round_num % 4 === 0 || m.round_num >= 12);
    const accent = isFinalDuel ? '#ffe081' : isPveBoss ? '#ff7d6b' : PALETTE.gold;
    const title = isFinalDuel
      ? `★ 第 ${m.round_num} 回合 · 巅峰对决 ★`
      : isPveBoss
        ? `第 ${m.round_num} 关 · 星序首领战`
        : `第 ${m.round_num} 回合 · 星序开战`;
    const sub = m.opponent_name ? `VS ${m.opponent_name}` : m.arena_name;

    ctx.save();
    ctx.globalAlpha = alpha;
    // Full-width subtle astral ribbon slash
    const cy = 294;
    const rh = 78;
    const grad = ctx.createLinearGradient(160, cy, 1120, cy);
    grad.addColorStop(0, THEME.surfaces.ribbonEdge);
    grad.addColorStop(0.22, THEME.surfaces.ribbonMid);
    grad.addColorStop(0.78, THEME.surfaces.ribbonMid);
    grad.addColorStop(1, THEME.surfaces.ribbonEdge);
    ctx.fillStyle = grad;
    ctx.fillRect(160, cy - rh / 2, 960, rh);

    // Top & bottom glowing astral trim lines
    const lineW = 540 * easeOutCubic(enterT);
    ctx.strokeStyle = hexToRgba(accent, 0.85);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(640 - lineW / 2, cy - rh / 2);
    ctx.lineTo(640 + lineW / 2, cy - rh / 2);
    ctx.moveTo(640 - lineW / 2, cy + rh / 2);
    ctx.lineTo(640 + lineW / 2, cy + rh / 2);
    ctx.stroke();

    drawClippedText(ctx, title, 640 + slide * 0.4, cy - 13, 620, accent, '700 26px "PingFang SC", sans-serif', 'center', 'middle');
    drawClippedText(ctx, sub, 640 - slide * 0.4, cy + 19, 520, PALETTE.textMain, '600 17px "PingFang SC", sans-serif', 'center', 'middle');
    ctx.restore();
  }

  private renderTopHud(padX: number, rightX: number, m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    fillRoundRect(ctx, 0, 0, 1280, 62, 0, THEME.surfaces.topbarBg);
    stage.drawTopbarSheen(ctx, 62);
    ctx.fillStyle = THEME.surfaces.topbarBorder;
    ctx.fillRect(0, 61, 1280, 1);

    drawButton(
      stage,
      ctx,
      { x: padX, y: 12, w: 92, h: 38 },
      '← 大厅',
      () => {
        this.host.backToLobby();
      },
      { fontSize: 17, menuFeedback: true, menuCue: 'menu_tab' },
    );

    const lobbyCount = m.player_count || m.commanders?.length || 4;
    const modeLabel =
      m.mode === 'pve12'
        ? 'PvE 12关'
        : m.mode === 'ranked'
          ? '8人排位'
          : m.mode === 'pvp_room'
            ? `联机 ${this.room?.code || ''}`
            : m.ruleset === 'half_hs'
              ? `${lobbyCount}人演习`
              : `${lobbyCount}人常态`;
    const leftSec = this.getPrepRemainingSec(m);
    const resultLeftSec = this.getRoundResultRemainingSec(m);
    const urgentPrep = m.phase === 'prep' && leftSec !== null && leftSec <= 5;
    const urgentResult = m.phase === 'round_result' && resultLeftSec !== null && resultLeftSec <= 3;
    const urgentPhase = urgentPrep || urgentResult;
    const phaseLabel =
      m.phase === 'prep'
        ? leftSec !== null
          ? `备战 ${leftSec}s`
          : '备战布阵'
        : m.phase === 'combat'
          ? '战斗演算中'
          : m.phase === 'round_result'
            ? resultLeftSec !== null
              ? `结算 ${resultLeftSec}s`
              : '回合结算'
            : '已结束';

    const rulesetPrefix = m.ruleset === 'half_hs' ? '觉醒·' : '';
    drawPill(
      ctx,
      padX + 98,
      15,
      166,
      32,
      'rgba(156,134,236,0.16)',
      PALETTE.violet,
      `${rulesetPrefix}${modeLabel}·R${m.round_num}`,
      PALETTE.textMain,
      15,
    );

    // Phase pill with urgent breathing pulse
    const phasePillX = padX + 270;
    const phasePillW = 106;
    const pulse = this.quality === 'minimal' ? 0.5 : 0.5 + 0.5 * Math.sin(now / 180);
    if (urgentPhase && this.quality !== 'minimal') {
      ctx.save();
      strokeRoundRect(ctx, phasePillX - 2, 13, phasePillW + 4, 36, 18, hexToRgba(PALETTE.rose, 0.35 + pulse * 0.5), 2);
      ctx.restore();
    }
    drawPill(
      ctx,
      phasePillX,
      15,
      phasePillW,
      32,
      urgentPhase ? 'rgba(241, 108, 141, 0.22)' : 'rgba(92,225,208,0.12)',
      urgentPhase ? PALETTE.rose : PALETTE.cyan,
      phaseLabel,
      urgentPhase ? '#ff9db5' : PALETTE.cyan,
      16,
    );

    const isEliminated = this.isPlayerEliminated(m);
    const canPrepAct = m.phase === 'prep' && !isEliminated && !this.busy && !this.drag;

    let rx = stage.topbarRightEdge;
    if (m.phase !== 'finished') {
      rx -= 78;
      drawButton(
        stage,
        ctx,
        { x: rx, y: 12, w: 78, h: 38 },
        '投降',
        () => {
          void (async () => {
            if (await this.host.stage.confirm('确认投降', '确定放弃当前对局并直接结算排名吗？', { tone: 'danger', confirmText: '确认投降' })) {
              await this.dispatchAction('surrender');
            }
          })();
        },
        { fontSize: 17, border: PALETTE.rose, color: PALETTE.rose, disabled: isEliminated, menuFeedback: true, menuCue: 'menu_open' },
      );
    }

    if (m.phase === 'prep') {
      rx -= 104;
      drawButton(
        stage,
        ctx,
        { x: rx, y: 12, w: 98, h: 38 },
        '一键布阵',
        () => {
          void this.dispatchAction('auto_arrange', {}, true);
        },
        { fontSize: 16, disabled: !canPrepAct || Boolean(m.lineup) || m.player.board.length === 0 },
      );
    } else if (m.phase === 'combat') {
      if (!this.room) {
        rx -= 82;
        drawButton(
          stage,
          ctx,
          { x: rx, y: 12, w: 76, h: 38 },
          '跳过',
          () => {
            void this.dispatchAction('resolve_combat', {}, true);
          },
          { fontSize: 17, border: PALETTE.goldSoft, color: PALETTE.gold },
        );
        rx -= 94;
        drawButton(
          stage,
          ctx,
          { x: rx, y: 12, w: 88, h: 38 },
          `${this.combatSpeed}× 速度`,
          () => {
            this.combatSpeed = this.combatSpeed === 1 ? 2 : this.combatSpeed === 2 ? 4 : 1;
          },
          { fontSize: 16, border: PALETTE.cyan, color: PALETTE.cyan },
        );
      } else {
        const aliveHumans = (m.commanders || []).filter(c => c.is_human && !c.eliminated);
        const skippedCount = aliveHumans.filter(c => c.skip_combat).length;
        const mySkipped = Boolean(m.player.skip_combat);
        const skipLabel = mySkipped
          ? `已跳过 ${skippedCount}/${Math.max(1, aliveHumans.length)}`
          : skippedCount > 0
            ? `跳过(${skippedCount}/${Math.max(1, aliveHumans.length)})`
            : '跳过战斗';
        rx -= 130;
        drawButton(
          stage,
          ctx,
          { x: rx, y: 12, w: 124, h: 38 },
          skipLabel,
          () => {
            void this.dispatchAction('skip_combat', { skip: !mySkipped }, true);
          },
          {
            fontSize: 16,
            bg: mySkipped ? '#2d365a' : PALETTE.bgCard,
            border: mySkipped ? PALETTE.borderBright : PALETTE.goldSoft,
            color: mySkipped ? PALETTE.textSub : PALETTE.gold,
            disabled: isEliminated,
          },
        );
      }
    }

    // Structured dynamic player status capsules in the center HUD region
    const p = m.player;
    const statsStartX = phasePillX + phasePillW + 8;
    const availW = Math.max(180, rx - statsStartX - 8);
    const minimal = this.quality === 'minimal';
    const hpVal = this.lastHp.value(now, minimal);
    const goldVal = this.lastGold.value(now, minimal);

    if (availW >= 320) {
      let cx = statsStartX;
      const capGap = 6;
      const capScale = Math.min(1, (availW - capGap * 3) / 384);

      // 1. HP Capsule
      const hpW = Math.floor(92 * capScale);
      const hpHitFlash = !minimal && now - this.playerHpFlashAt < 450 ? 1 - (now - this.playerHpFlashAt) / 450 : 0;
      this.hpHudPoint = { x: cx + hpW / 2, y: 31 };
      fillRoundRect(ctx, cx, 12, hpW, 38, 10, hpHitFlash > 0 ? hexToRgba(PALETTE.rose, 0.25 + hpHitFlash * 0.4) : PALETTE.bgCard);
      strokeRoundRect(ctx, cx, 12, hpW, 38, 10, hpHitFlash > 0 ? PALETTE.rose : p.hp <= 25 ? PALETTE.rose : hexToRgba(PALETTE.emerald, 0.55), 1.2);
      drawClippedText(ctx, `♥ ${hpVal}`, cx + hpW / 2, 31.5, hpW - 8, p.hp <= 25 ? PALETTE.rose : PALETTE.emerald, '700 17px sans-serif', 'center', 'middle');
      cx += hpW + capGap;

      // 2. Gold Capsule (with rolling number + interest pips)
      const goldW = Math.floor(96 * capScale);
      const goldPulse = minimal ? 0 : this.lastGold.pulse(now);
      this.goldHudPoint = { x: cx + goldW / 2, y: 31 };
      ctx.save();
      if (goldPulse > 0) {
        ctx.translate(cx + goldW / 2, 31);
        ctx.scale(1 + goldPulse * 0.09, 1 + goldPulse * 0.09);
        ctx.translate(-(cx + goldW / 2), -31);
      }
      fillRoundRect(ctx, cx, 12, goldW, 38, 10, hexToRgba(PALETTE.gold, THEME.isLight ? 0.14 : 0.18));
      strokeRoundRect(ctx, cx, 12, goldW, 38, 10, goldPulse > 0 ? PALETTE.gold : PALETTE.goldSoft, 1.3);
      drawClippedText(ctx, `${goldVal} G`, cx + goldW / 2, 25.5, goldW - 8, PALETTE.gold, '700 17px sans-serif', 'center', 'middle');
      // Interest pips
      const maxInt = Math.min(7, p.max_interest || 5);
      const curInt = Math.min(maxInt, Math.floor(p.gold / 10));
      const pipSpan = maxInt * 7;
      const pipStart = cx + (goldW - pipSpan) / 2 + 3;
      for (let i = 0; i < maxInt; i += 1) {
        ctx.beginPath();
        ctx.arc(pipStart + i * 7, 42.5, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = i < curInt ? PALETTE.gold : THEME.surfaces.scrollTrack;
        ctx.fill();
      }
      ctx.restore();
      cx += goldW + capGap;

      // 3. Level & XP Progress Capsule
      const lvW = Math.floor(106 * capScale);
      const lvFlash = !minimal && now - this.levelUpAt < 650 ? 1 - (now - this.levelUpAt) / 650 : 0;
      fillRoundRect(ctx, cx, 12, lvW, 38, 10, lvFlash > 0 ? hexToRgba(PALETTE.gold, 0.2 + lvFlash * 0.28) : PALETTE.bgCard);
      strokeRoundRect(ctx, cx, 12, lvW, 38, 10, lvFlash > 0 ? PALETTE.gold : hexToRgba(PALETTE.violet, 0.55), 1.2);
      drawClippedText(
        ctx,
        `Lv.${p.level} ${p.xp_to_next > 0 ? `${p.xp}/${p.xp_to_next}` : 'MAX'}`,
        cx + lvW / 2,
        25,
        lvW - 8,
        PALETTE.textMain,
        '700 15px sans-serif',
        'center',
        'middle',
      );
      const xpRatio = p.xp_to_next > 0 ? p.xp / Math.max(1, p.xp_to_next) : 1;
      drawProgressBar(ctx, cx + 8, 39.5, lvW - 16, 4.5, xpRatio, PALETTE.bgInput, PALETTE.violet, 2);
      cx += lvW + capGap;

      // 4. Population Capsule (pulses gently when player has empty slot + bench units in prep)
      const popW = Math.floor(90 * capScale);
      const hasOpenSlot = m.phase === 'prep' && !m.lineup && p.board.length < p.max_pop && p.bench.length > 0;
      const popPulse = hasOpenSlot && !minimal ? 0.5 + 0.5 * Math.sin(now / 260) : 0;
      fillRoundRect(ctx, cx, 12, popW, 38, 10, hasOpenSlot ? hexToRgba(PALETTE.cyan, 0.12 + popPulse * 0.14) : PALETTE.bgCard);
      strokeRoundRect(ctx, cx, 12, popW, 38, 10, hasOpenSlot ? PALETTE.cyan : PALETTE.borderBright, hasOpenSlot ? 1.5 : 1.1);
      drawClippedText(ctx, `人口 ${p.board.length}/${p.max_pop}`, cx + popW / 2, 31.5, popW - 6, hasOpenSlot ? PALETTE.cyan : PALETTE.textMain, '700 16px "PingFang SC", sans-serif', 'center', 'middle');
      cx += popW + capGap;

      // 5. Streak Badge (if room permits and streak != 0)
      const remW = rx - 8 - cx;
      if (remW >= 72) {
        const winStreak = p.streak >= 2;
        const lossStreak = p.streak <= -2;
        const sColor = winStreak ? themeAccent('#ff9d47') : lossStreak ? themeAccent('#78d2ff') : PALETTE.textSub;
        const sText = p.streak > 0 ? `🔥${p.streak}连胜` : p.streak < 0 ? `❄${Math.abs(p.streak)}连败` : '连胜 0';
        const sw = Math.min(92, remW);
        fillRoundRect(ctx, cx, 12, sw, 38, 10, winStreak ? 'rgba(255, 145, 55, 0.16)' : lossStreak ? 'rgba(110, 200, 255, 0.14)' : PALETTE.bgCard);
        strokeRoundRect(ctx, cx, 12, sw, 38, 10, winStreak || lossStreak ? sColor : PALETTE.border, 1.1);
        drawClippedText(ctx, sText, cx + sw / 2, 31.5, sw - 6, sColor, '700 15px "PingFang SC", sans-serif', 'center', 'middle');
      }
    } else {
      // Compact fallback for narrow topbarRightEdge
      this.goldHudPoint = { x: statsStartX + 90, y: 31 };
      const statsText = `♥${hpVal} · ${goldVal}G · Lv.${p.level} · 人口${p.board.length}/${p.max_pop}`;
      drawClippedText(ctx, statsText, statsStartX, 31, availW, PALETTE.gold, '700 17px "PingFang SC", sans-serif');
    }
    void rightX;
  }

  private renderLeftSidebar(x: number, y: number, w: number, h: number, m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const minimal = this.quality === 'minimal';

    drawGlassPanel(ctx, { x, y, w, h }, { radius: 13 });
    if (!minimal && now - this.synergyAt < 650) {
      ctx.save();
      ctx.globalAlpha = 1 - (now - this.synergyAt) / 650;
      strokeRoundRect(ctx, x + 2, y + 2, w - 4, 248, 12, PALETTE.gold, 2);
      ctx.restore();
    }
    drawClippedText(ctx, '当前羁绊', x + 14, y + 22, w - 28, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');

    const synergies = m.lineup?.synergies ?? m.player.synergies ?? [];
    const maxSynergyRows = 6;
    if (this.highlightedSynergyId && now > this.highlightedSynergyUntil) {
      this.highlightedSynergyId = null;
    }

    if (synergies.length === 0) {
      drawClippedText(
        ctx,
        m.lineup ? '当前阵容暂无羁绊' : '上阵棋子激活羁绊',
        x + 14,
        y + 56,
        w - 28,
        PALETTE.textMuted,
        '16px "PingFang SC", sans-serif',
      );
    } else {
      synergies.slice(0, maxSynergyRows).forEach((s, idx) => {
        const sy = y + 38 + idx * 36;
        const active = Boolean(s.active_tier);
        const theme = SYNERGY_THEMES[s.id] ?? { color: PALETTE.gold, motif: 'star' as const };
        const upAt = this.upgradedSynergies.get(s.id) ?? -Infinity;
        const upAge = now - upAt;
        const upT = !minimal && upAge >= 0 && upAge < 700 ? upAge / 700 : 1;
        const isHighlighted = this.highlightedSynergyId === s.id;

        ctx.save();
        if (upT < 1) {
          const pop = 1 + Math.sin(upT * Math.PI) * 0.06;
          ctx.translate(x + w / 2, sy + 16);
          ctx.scale(pop, pop);
          ctx.translate(-(x + w / 2), -(sy + 16));
        }
        const synColor = themeAccent(theme.color);
        fillRoundRect(
          ctx,
          x + 10,
          sy,
          w - 20,
          32,
          8,
          isHighlighted ? hexToRgba(synColor, 0.24) : active ? hexToRgba(synColor, 0.14) : PALETTE.bgCard,
        );
        strokeRoundRect(
          ctx,
          x + 10,
          sy,
          w - 20,
          32,
          8,
          isHighlighted ? PALETTE.gold : active ? hexToRgba(synColor, 0.78) : PALETTE.border,
          isHighlighted || upT < 1 ? 1.7 : 1,
        );
        if (upT < 1) {
          drawShimmerSweep(ctx, x + 10, sy, w - 20, 32, 8, upT, '#ffe699', 0.42);
        }

        // Mini thematic motif emblem on left of synergy row
        ctx.save();
        ctx.strokeStyle = active ? (THEME.isLight ? synColor : liftHex(theme.color, 0.2)) : PALETTE.textMuted;
        ctx.lineWidth = 1.4;
        drawMotif(ctx, theme.motif, x + 24, sy + 16, 7.5, 0);
        ctx.restore();

        drawClippedText(
          ctx,
          `${s.name} ${s.count}${s.next_tier ? `/${s.next_tier}` : ''}`,
          x + 38,
          sy + 16.5,
          w - 52,
          active ? (THEME.isLight ? synColor : liftHex(theme.color, 0.3)) : PALETTE.textSub,
          '700 16px "PingFang SC", sans-serif',
        );
        ctx.restore();

        // Tap synergy row in prep to spotlight matching units on board/bench
        if (m.phase === 'prep' && !m.lineup) {
          stage.addHitRegion({
            x: x + 10,
            y: sy,
            w: w - 20,
            h: 32,
            onTap: () => {
              if (this.highlightedSynergyId === s.id) {
                this.highlightedSynergyId = null;
              } else {
                this.highlightedSynergyId = s.id;
                this.highlightedSynergyUntil = Date.now() + 2400;
              }
            },
          });
        }
      });
    }

    // Selected unit inspector card at bottom of left sidebar
    const sel = this.selectedOwnedUnit(m);
    const cardY = y + h - 186;
    drawGlassPanel(ctx, { x: x + 10, y: cardY, w: w - 20, h: 178 }, {
      radius: 10,
      fill: PALETTE.bgCard,
      border: sel ? costColor(sel.cost) : PALETTE.border,
    });

    if (!sel) {
      drawWrappedText(
        ctx,
        m.lineup
          ? '点击排行切换视角，切回自己后可调整站位。'
          : '操作提示：\n• 拖拽或点击棋子调整站位\n• 点击上方羁绊高亮同系\n• 拖拽至底部红区可出售',
        x + 18,
        cardY + 14,
        w - 36,
        25,
        PALETTE.textSub,
        '16px "PingFang SC", sans-serif',
        6,
      );
      return;
    }

    const selPortrait = portraitRegistry.get(sel.serial);
    if (selPortrait) {
      drawPortraitRounded(ctx, selPortrait, x + 11, cardY + 1, w - 22, 176, 9, {
        focusY: 0.16,
        alpha: 0.24,
        bottomScrim: 0.78,
      });
    }

    drawEmblemBadge(ctx, x + 29, cardY + 23, 12, this.unitEmblem(sel.serial), this.unitAccent(sel.serial), costColor(sel.cost));
    drawClippedText(
      ctx,
      `${sel.name} ${'★'.repeat(sel.star)}`,
      x + 46,
      cardY + 23,
      w - 122,
      costColor(sel.cost),
      '700 19px "PingFang SC", sans-serif',
    );
    drawButton(
      stage,
      ctx,
      { x: x + w - 74, y: cardY + 9, w: 56, h: 28 },
      '详情',
      () => {
        this.wikiModal.open('units', sel.serial, undefined, m.ruleset ?? 'standard');
      },
      { fontSize: 15, border: PALETTE.cyan, color: PALETTE.cyan, radius: 7 },
    );
    drawClippedText(
      ctx,
      `${AUTOCHESS_ROLE_LABELS[sel.role] || sel.role} · ${sel.traits.join('/')} · 射程${sel.range}`,
      x + 18,
      cardY + 48,
      w - 36,
      PALETTE.textSub,
      '15px "PingFang SC", sans-serif',
    );
    drawClippedText(
      ctx,
      `位置：${sel.location === 'board' ? sel.coord : `备战席#${(sel.bench_idx ?? 0) + 1}`}`,
      x + 18,
      cardY + 71,
      w - 36,
      PALETTE.textMuted,
      '15px "PingFang SC", sans-serif',
    );

    const isEliminated = this.isPlayerEliminated(m);
    const canPrepAct = m.phase === 'prep' && !isEliminated && !this.busy && !this.drag;
    const benchCap = m.player.bench_capacity ?? 6;
    const benchFull = m.player.bench.length >= benchCap;

    const stanceLabel = STANCE_LABELS[sel.stance] || sel.stance;
    const stanceBorder =
      sel.stance === 'aggressive' ? PALETTE.rose : sel.stance === 'defensive' ? PALETTE.amber : PALETTE.cyan;
    drawButton(
      stage,
      ctx,
      { x: x + 16, y: cardY + 89, w: w - 32, h: 37 },
      `姿态：${stanceLabel} (切换)`,
      () => {
        const nextStance = STANCE_ORDER[(STANCE_ORDER.indexOf(sel.stance) + 1) % STANCE_ORDER.length];
        void this.dispatchAction('set_stance', { unit_id: sel.id, stance: nextStance }, true);
      },
      { fontSize: 16, border: stanceBorder, disabled: !canPrepAct },
    );

    if (sel.location === 'board') {
      drawButton(
        stage,
        ctx,
        { x: x + 16, y: cardY + 132, w: (w - 38) / 2, h: 37 },
        benchFull ? '备战已满' : '撤回席',
        () => {
          const uid = sel.id;
          this.selectedUnitId = null;
          void this.dispatchAction('recall', { unit_id: uid }, true);
        },
        { fontSize: 16, disabled: !canPrepAct || benchFull },
      );
      drawButton(
        stage,
        ctx,
        { x: x + 22 + (w - 38) / 2, y: cardY + 132, w: (w - 38) / 2, h: 37 },
        '出售',
        () => {
          const uid = sel.id;
          this.selectedUnitId = null;
          void this.dispatchAction('sell', { unit_id: uid }, true);
        },
        { fontSize: 16, border: PALETTE.rose, color: PALETTE.rose, disabled: !canPrepAct },
      );
    } else {
      drawButton(
        stage,
        ctx,
        { x: x + 16, y: cardY + 132, w: w - 32, h: 37 },
        '出售该棋子',
        () => {
          const uid = sel.id;
          this.selectedUnitId = null;
          void this.dispatchAction('sell', { unit_id: uid }, true);
        },
        { fontSize: 16, border: PALETTE.rose, color: PALETTE.rose, disabled: !canPrepAct },
      );
    }
  }

  private renderCommandersStrip(x: number, y: number, w: number, h: number, m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;

    drawGlassPanel(ctx, { x, y, w, h }, { radius: 13 });
    const list = m.commanders || [];
    const visibleRows = Math.min(8, list.length);
    const listTop = y + 38;
    const listViewportH = Math.max(40, h - 44);
    const rowH = Math.min(47, Math.floor(listViewportH / Math.max(1, visibleRows)) - 3);
    const pitch = rowH + 3;
    const totalH = list.length * pitch;
    const scrollable = list.length > 8 && totalH > listViewportH;
    const maxScroll = scrollable ? Math.max(0, totalH - listViewportH) : 0;
    if (!scrollable) {
      this.standingsScroll = 0;
    } else if (this.standingsScroll > maxScroll) {
      this.standingsScroll = maxScroll;
    } else if (this.standingsScroll < 0) {
      this.standingsScroll = 0;
    }

    drawClippedText(
      ctx,
      this.room ? '玩家排行 (点击观战)' : scrollable ? `指挥官排行 (${list.length}人·可滑)` : '指挥官排行 (点击观战)',
      x + 14,
      y + 22,
      w - 28,
      PALETTE.textMain,
      '700 18px "PingFang SC", sans-serif',
    );

    if (scrollable) {
      stage.addScrollZone({
        x: x + 8,
        y: listTop,
        w: w - 16,
        h: listViewportH,
        key: 'match-standings',
        contentHeight: totalH,
        getOffset: () => this.standingsScroll,
        onScroll: next => {
          this.standingsScroll = Math.max(0, Math.min(maxScroll, next));
        },
      });
    }

    this.endgame.syncCommanders(list, listTop, pitch, now, this.quality);
    this.commanderPoints.clear();
    const scroll = this.standingsScroll;
    const cardW = scrollable ? w - 26 : w - 20;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 6, listTop, w - 12, listViewportH);
    ctx.clip();

    for (let i = 0; i < list.length; i += 1) {
      const c = list[i];
      const fallbackY = listTop + i * pitch;
      const anim = this.endgame.getCommanderAnim(c.id, fallbackY, now, this.quality);
      const ry = anim.y - scroll;
      const hitTop = fallbackY - scroll;
      const clampedPointY = Math.max(listTop + 12, Math.min(listTop + listViewportH - 12, ry + rowH * 0.5));
      this.commanderPoints.set(c.id, { x: x + w * 0.5, y: clampedPointY });

      if (ry + rowH < listTop - 4 || ry > listTop + listViewportH + 4) {
        continue;
      }

      const rx = x + 10 + anim.hitShake;
      const isMe = c.id === m.player.id;
      const isSpectating = m.watching_cid === c.id;

      ctx.save();
      fillRoundRect(
        ctx,
        rx,
        ry,
        cardW,
        rowH,
        8,
        anim.hitFlash > 0
          ? hexToRgba(PALETTE.rose, 0.25 + anim.hitFlash * 0.45)
          : isSpectating
            ? hexToRgba(PALETTE.violet, THEME.isLight ? 0.16 : 0.28)
            : isMe
              ? hexToRgba(PALETTE.cyan, THEME.isLight ? 0.14 : 0.22)
              : PALETTE.bgCard,
      );
      strokeRoundRect(
        ctx,
        rx,
        ry,
        cardW,
        rowH,
        8,
        anim.hitFlash > 0
          ? PALETTE.rose
          : c.eliminated
            ? THEME.surfaces.disabledBorder
            : isSpectating
              ? PALETTE.gold
              : isMe
                ? PALETTE.cyan
                : PALETTE.border,
        isSpectating || anim.hitFlash > 0 ? 1.6 : 1.1,
      );

      const labelColor = c.eliminated ? PALETTE.textMuted : isMe ? PALETTE.cyan : PALETTE.textMain;
      drawClippedText(
        ctx,
        `${c.name}${c.is_human && !isMe ? ' [人]' : ''}`,
        rx + 8,
        ry + rowH * 0.36,
        cardW - 74,
        labelColor,
        '700 16px "PingFang SC", sans-serif',
      );

      if (c.eliminated) {
        ctx.save();
        const sx = rx + cardW - 22;
        const sy = ry + rowH * 0.36;
        if (anim.elimStampScale !== 1) {
          ctx.translate(sx, sy);
          ctx.scale(anim.elimStampScale, anim.elimStampScale);
          ctx.translate(-sx, -sy);
        }
        drawClippedText(ctx, `#${c.placement || '-'}`, rx + cardW - 6, sy, 64, PALETTE.rose, '700 16px sans-serif', 'right', 'middle');
        ctx.restore();
      } else {
        drawClippedText(
          ctx,
          `${c.hp}HP`,
          rx + cardW - 6,
          ry + rowH * 0.36,
          72,
          c.hp <= 25 ? PALETTE.rose : PALETTE.emerald,
          '700 16px sans-serif',
          'right',
          'middle',
        );
      }

      // Smooth HP bar with amber ghost trail
      const barW = cardW - 16;
      const maxHp = Math.max(1, c.max_hp);
      drawProgressBar(ctx, rx + 8, ry + rowH - 9.5, barW, 4.5, anim.lagHp / maxHp, '#101528', '#f4dca1', 2);
      drawProgressBar(
        ctx,
        rx + 8,
        ry + rowH - 9.5,
        barW,
        4.5,
        c.hp / maxHp,
        'rgba(0,0,0,0)',
        c.eliminated ? '#444b66' : isMe ? PALETTE.cyan : PALETTE.emerald,
        2,
      );

      // Floating hit damage popup
      this.endgame.renderCommanderHitPopup(ctx, rx + cardW - 6, ry + 8, anim.hitDmg, anim.dmgPopupAlpha, anim.dmgPopupLift);
      ctx.restore();

      const visTop = Math.max(listTop, hitTop);
      const visBottom = Math.min(listTop + listViewportH, hitTop + rowH);
      if (visBottom - visTop >= 12 && m.phase !== 'finished' && (!c.eliminated || isMe)) {
        stage.addHitRegion({
          x: x + 10,
          y: visTop,
          w: cardW,
          h: visBottom - visTop,
          onTap: () => this.selectSpectate(c.id),
        });
      }
    }
    ctx.restore();

    if (scrollable && maxScroll > 0) {
      const trackX = x + w - 10;
      const trackY = listTop + 2;
      const trackH = Math.max(24, listViewportH - 4);
      const thumbH = Math.max(28, Math.round((listViewportH / totalH) * trackH));
      const thumbY = trackY + Math.round((scroll / maxScroll) * (trackH - thumbH));
      fillRoundRect(ctx, trackX, trackY, 4, trackH, 2, 'rgba(130, 145, 200, 0.22)');
      fillRoundRect(ctx, trackX, thumbY, 4, thumbH, 2, 'rgba(176, 152, 255, 0.78)');
    }

    if (m.pve_wave && m.phase !== 'finished') {
      const wave = m.pve_wave;
      drawButton(
        stage,
        ctx,
        { x: x + 10, y: listTop + 2 + visibleRows * pitch, w: w - 20, h: 42 },
        wave.name,
        () => this.selectSpectate(wave.id),
        {
          fontSize: 16,
          border: m.watching_cid === wave.id ? PALETTE.gold : PALETTE.border,
        },
      );
    }
  }

  private ensureBoardCache(
    gx: number,
    gy: number,
    cols: number,
    rows: number,
    cellSize: number,
    terrain: Record<string, string>,
    deployColsY: number[],
    canEditBoard: boolean,
  ): BoardCacheMeta | null {
    const terrainSig = Object.keys(terrain)
      .sort()
      .map(k => `${k}:${terrain[k]}`)
      .join(',');
    const deploySig = deployColsY.join(',');
    const textSize = getTextSizePreset();
    const themeId = getThemeId();

    if (
      this.boardCache &&
      this.boardCache.gx === gx &&
      this.boardCache.gy === gy &&
      this.boardCache.cols === cols &&
      this.boardCache.rows === rows &&
      this.boardCache.cellSize === cellSize &&
      this.boardCache.canEditBoard === canEditBoard &&
      this.boardCache.terrainSig === terrainSig &&
      this.boardCache.deploySig === deploySig &&
      this.boardCache.textSize === textSize &&
      this.boardCache.themeId === themeId
    ) {
      return this.boardCache;
    }

    const padLeft = 28;
    const padTop = 26;
    const gridW = cols * cellSize;
    const gridH = rows * cellSize;
    const canvas = wx.createCanvas();
    canvas.width = gridW + padLeft + 10;
    canvas.height = gridH + padTop + 10;
    const cctx = canvas.getContext('2d');
    if (!cctx) return null;

    const bt = THEME.surfaces.board;
    cctx.save();
    // Subtle outer frame around board grid
    strokeRoundRect(cctx, padLeft - 2, padTop - 2, gridW + 4, gridH + 4, 6, bt.frameBorder, 1.4);

    for (let r = 0; r < rows; r += 1) {
      drawClippedText(cctx, String(r + 1), padLeft - 14, padTop + r * cellSize + cellSize / 2, 22, PALETTE.textMuted, '600 15px sans-serif', 'center', 'middle');
      for (let c = 0; c < cols; c += 1) {
        if (r === 0) {
          drawClippedText(cctx, String.fromCharCode(65 + c), padLeft + c * cellSize + cellSize / 2, padTop - 12, 22, PALETTE.textMuted, '600 15px sans-serif', 'center', 'middle');
        }
        const coord = formatCoord(c, r);
        const cx = padLeft + c * cellSize;
        const cy = padTop + r * cellSize;
        const terr = terrain[coord];
        const isDeployY = canEditBoard && deployColsY.includes(c);

        let fill = (c + r) % 2 === 0 ? bt.cellLight : bt.cellDark;
        if (terr === 'wall') fill = bt.wall;
        else if (terr === 'cover') fill = bt.cover;
        else if (terr === 'leyline') fill = bt.leyline;
        else if (isDeployY) fill = (c + r) % 2 === 0 ? bt.deployLight : bt.deployDark;

        cctx.fillStyle = fill;
        cctx.fillRect(cx + 1, cy + 1, cellSize - 2, cellSize - 2);
        cctx.strokeStyle = isDeployY ? bt.deployBorder : bt.cellBorder;
        cctx.lineWidth = 1;
        cctx.strokeRect(cx + 1, cy + 1, cellSize - 2, cellSize - 2);

        if (terr === 'wall') {
          // 2.5D raised bevel & diagonal rock hatch
          cctx.fillStyle = bt.wallBevelTop;
          cctx.fillRect(cx + 3, cy + 3, cellSize - 6, 4);
          cctx.fillStyle = bt.wallBevelBottom;
          cctx.fillRect(cx + 3, cy + cellSize - 6, cellSize - 6, 3);
          cctx.strokeStyle = bt.wallHatch;
          cctx.beginPath();
          cctx.moveTo(cx + 7, cy + cellSize - 7);
          cctx.lineTo(cx + cellSize - 7, cy + 7);
          cctx.stroke();
        } else if (terr === 'cover') {
          // Subtle tactical shield chevron bevel
          cctx.strokeStyle = bt.coverAccent;
          cctx.lineWidth = 1.4;
          cctx.beginPath();
          cctx.moveTo(cx + cellSize * 0.28, cy + cellSize * 0.62);
          cctx.lineTo(cx + cellSize * 0.5, cy + cellSize * 0.36);
          cctx.lineTo(cx + cellSize * 0.72, cy + cellSize * 0.62);
          cctx.stroke();
        } else if (terr === 'leyline') {
          // Inlaid arcane ring
          cctx.strokeStyle = bt.leylineRing;
          cctx.lineWidth = 1.2;
          cctx.beginPath();
          cctx.arc(cx + cellSize / 2, cy + cellSize / 2, cellSize * 0.32, 0, Math.PI * 2);
          cctx.stroke();
        }

        if (terr) {
          const terrTag = terr === 'wall' ? '墙' : terr === 'cover' ? '掩' : '脉';
          drawClippedText(cctx, terrTag, cx + cellSize - 10, cy + 12, 18, bt.terrainTag, '600 14px sans-serif', 'center', 'middle');
        }
      }
    }

    // Highlight deployment zone right boundary divider in prep
    if (canEditBoard && deployColsY.length > 0) {
      const maxCol = Math.max(...deployColsY);
      const bx = padLeft + (maxCol + 1) * cellSize;
      cctx.strokeStyle = bt.deployDivider;
      cctx.lineWidth = 2;
      cctx.beginPath();
      cctx.moveTo(bx, padTop);
      cctx.lineTo(bx, padTop + gridH);
      cctx.stroke();
    }
    cctx.restore();

    this.boardCache = {
      gx,
      gy,
      cols,
      rows,
      cellSize,
      canEditBoard,
      terrainSig,
      deploySig,
      textSize,
      themeId,
      padLeft,
      padTop,
      canvas,
    };
    return this.boardCache;
  }

  private renderBoardArea(x: number, y: number, w: number, h: number, m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const scouting = Boolean(m.lineup || (m.watching_cid && m.watching_cid !== m.player.id));

    drawGlassPanel(ctx, { x, y, w, h }, {
      radius: 14,
      fill: THEME.surfaces.glassFill,
      border: scouting ? PALETTE.violet : THEME.surfaces.glassBorder,
    });

    const activeFrame = m.phase === 'prep' ? null : this.playback.frame;
    const combatSnap = m.phase !== 'prep' ? this.playback.snapshot ?? activeFrame?.snapshot ?? null : null;
    const displayBoard = m.lineup?.board ?? m.player.board;
    const canEditBoard = m.phase === 'prep' && !m.lineup;

    const cols = combatSnap?.width || m.map.width;
    const rows = combatSnap?.height || m.map.height;
    const terrain = combatSnap?.terrain || m.map.terrain || {};
    const deployColsY = m.map.deploy_cols?.Y || [];

    const bannerH = m.phase === 'combat' ? 40 : 32;
    const cellSize = Math.floor(Math.min((w - 56) / cols, (h - bannerH - 42) / rows));
    const gridW = cols * cellSize;
    const gridH = rows * cellSize;
    const gx = x + Math.floor((w - gridW) / 2);
    const gy = y + bannerH + Math.floor((h - bannerH - gridH) / 2);

    this.boardGeometry = { gx, gy, cell: cellSize, cols, rows };

    // Top status banner inside board
    const bannerText =
      m.phase === 'combat'
        ? this.room && m.player.skip_combat
          ? '你已跳过本轮战斗，等待其他玩家结束或跳过…'
          : activeFrame
            ? `[第${activeFrame.round}轮] ${activeFrame.actor_name}：${activeFrame.lines?.[0] || activeFrame.reason || ''}`
            : `战斗中 · 对手：${m.opponent_name || '星序敌军'}`
        : m.lineup
          ? '正在侦察对手阵容'
          : `${m.arena_name} · ${this.selectedUnitId ? '点击己方蓝色格部署或点击棋子换位' : '拖拽或点击棋子调整站位'}`;

    if (m.lineup) {
      drawClippedText(ctx, `${m.lineup.name} · ${bannerText}`, x + 14, y + 19, w - 126, '#cbbdff', '600 17px "PingFang SC", sans-serif');
      drawButton(stage, ctx, { x: x + w - 106, y: y + 5, w: 94, h: 28 }, '切回自己', () => this.selectSpectate(m.player.id), { fontSize: 15, border: PALETTE.gold, color: PALETTE.gold });
    } else {
      drawClippedText(ctx, bannerText, x + w / 2, y + 17, w - 32, m.phase === 'combat' ? PALETTE.textMain : PALETTE.textSub, '600 17px "PingFang SC", sans-serif', 'center', 'middle');
    }

    if (m.phase === 'combat' && combatSnap) {
      this.combatVfx.renderTugOfWarBar(ctx, x, y + 32, w);
    }

    // Spectate directional wipe transition
    const specT = this.quality === 'minimal' ? 1 : clamp01((now - this.spectateAnimAt) / 180);
    ctx.save();
    if (specT < 1) {
      ctx.globalAlpha = easeOutCubic(specT);
      ctx.translate((1 - easeOutCubic(specT)) * 18, 0);
    }

    const boardUnitByCoord = new Map<string, AutoChessOwnedUnit>();
    if (canEditBoard) {
      for (const u of displayBoard) {
        if (u.coord) boardUnitByCoord.set(u.coord, u);
      }
    }

    const cache = this.ensureBoardCache(gx, gy, cols, rows, cellSize, terrain, deployColsY, canEditBoard);
    if (cache) {
      ctx.drawImage(cache.canvas, gx - cache.padLeft, gy - cache.padTop);
    }

    // Determine attack-range highlight origin (hovered drag cell or selected board unit)
    let rangeOrigin: [number, number] | null = null;
    let rangeRadius = 0;
    if (canEditBoard) {
      if (this.drag?.phase === 'dragging') {
        const hover = this.dropTargetAt(this.drag.x, this.drag.y);
        if (hover?.location === 'board' && 'action' in prepDrop(m, this.drag.source, hover)) {
          rangeOrigin = parseCoord(hover.coord);
          rangeRadius = this.unitRange(this.drag.source.serial);
        }
      } else if (this.selectedUnitId) {
        const sel = this.selectedOwnedUnit(m);
        if (sel?.coord) {
          rangeOrigin = parseCoord(sel.coord);
          rangeRadius = sel.range || this.unitRange(sel.serial);
        }
      }
    }

    // Interactive board cell highlights, range overlay & dynamic leyline glow
    const hoverTarget = canEditBoard && this.drag?.phase === 'dragging' ? this.dropTargetAt(this.drag.x, this.drag.y) : null;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const coord = formatCoord(c, r);
        const cx = gx + c * cellSize;
        const cy = gy + r * cellSize;
        const unit = boardUnitByCoord.get(coord);
        if (canEditBoard) {
          stage.addHitRegion({
            x: cx,
            y: cy,
            w: cellSize,
            h: cellSize,
            onTap: () => this.handleTapBoardCell(coord, unit),
          });
        }

        // Attack range tile shading
        if (rangeOrigin && rangeRadius > 0 && terrain[coord] !== 'wall') {
          const dist = Math.max(Math.abs(c - rangeOrigin[0]), Math.abs(r - rangeOrigin[1]));
          if (dist > 0 && dist <= rangeRadius) {
            ctx.fillStyle = 'rgba(92, 225, 208, 0.10)';
            ctx.fillRect(cx + 2, cy + 2, cellSize - 4, cellSize - 4);
            ctx.strokeStyle = 'rgba(92, 225, 208, 0.28)';
            ctx.lineWidth = 1;
            ctx.strokeRect(cx + 2.5, cy + 2.5, cellSize - 5, cellSize - 5);
          }
        }

        // Valid drop target border & corner brackets
        if (canEditBoard && this.drag?.phase === 'dragging' && 'action' in prepDrop(m, this.drag.source, { location: 'board', coord })) {
          const hovering = hoverTarget?.location === 'board' && hoverTarget.coord === coord;
          strokeRoundRect(ctx, cx + 2, cy + 2, cellSize - 4, cellSize - 4, 4, hovering ? PALETTE.gold : 'rgba(92, 225, 208, 0.55)', hovering ? 2.5 : 1.1);
          if (hovering && this.quality !== 'minimal') {
            ctx.fillStyle = 'rgba(244, 200, 106, 0.16)';
            ctx.fillRect(cx + 3, cy + 3, cellSize - 6, cellSize - 6);
          }
        }
      }
    }

    const cellCenter = (coord: string) => this.cellCenterFor(coord);
    const boardBounds = { x: gx, y: gy, w: gridW, h: gridH };

    // Clipped battlefield layers (L2 -> L3 -> L4 -> L5)
    ctx.save();
    ctx.beginPath();
    ctx.rect(gx, gy, gridW, gridH);
    ctx.clip();

    const cam = this.combatVfx.cameraOffset(this.motion.time, stage.feedback.settings, this.quality);
    const fallbackShake = cam.x === 0 && cam.y === 0
      ? this.motion.shake(this.motion.time, stage.feedback.settings, this.quality)
      : 0;
    const camX = cam.x + fallbackShake;
    const camY = cam.y;
    if (cam.scale !== 1) {
      const cx = gx + gridW / 2;
      const cy = gy + gridH / 2;
      ctx.translate(cx + camX, cy + camY);
      ctx.scale(cam.scale, cam.scale);
      ctx.translate(-cx, -cy);
    } else if (camX !== 0 || camY !== 0) {
      ctx.translate(camX, camY);
    }

    // Prep board sweep overlay (auto_arrange / level_up)
    if (m.phase === 'prep') {
      this.uiMotion.renderSweeps(ctx, this.quality, now);
    }

    // Combat ground layer (zones, sunset anchors, chants, actor spotlight, dying pulse, dodge afterimages)
    if (m.phase !== 'prep' && combatSnap) {
      this.combatVfx.renderGroundLayer(
        ctx,
        cellCenter,
        combatSnap,
        activeFrame,
        this.playback.progress,
        cellSize,
        this.motion.time,
        this.quality,
        (serial, bx, by, br, team) => {
          badgeSpriteCache.draw(ctx, bx, by, br, this.unitEmblem(serial), this.unitAccent(serial), team === 'Y' ? PALETTE.cyan : PALETTE.rose);
        },
      );
    }

    if (combatSnap) {
      this.renderCombatUnits(ctx, combatSnap.units, cellCenter, cellSize, m, boardBounds);
      this.combatVfx.renderVignette(ctx, boardBounds, this.motion.time, this.quality);
    } else {
      this.renderPrepBoardUnits(ctx, displayBoard, cellCenter, cellSize, canEditBoard, m, now);
    }

    ctx.restore(); // end board clip

    // Overtime pulsing border & awakening banner
    if (m.phase === 'combat') {
      this.combatVfx.renderOvertimeOverlay(ctx, { x, y, w, h }, combatSnap, now, this.quality);
    }

    ctx.restore(); // end spectate wipe
  }

  private renderPrepBoardUnits(
    ctx: WxCanvasRenderingContext2D,
    displayBoard: AutoChessOwnedUnit[],
    cellCenter: (coord: string) => Point | null,
    cellSize: number,
    canEditBoard: boolean,
    m: AutoChessMatchState,
    now: number,
  ): void {
    const stage = this.host.stage;
    const minimal = this.quality === 'minimal';
    const pulse = minimal ? 0.5 : 0.5 + 0.5 * Math.sin(now / 260);

    for (const u of displayBoard) {
      if (!u.coord) continue;
      const center = cellCenter(u.coord);
      if (!center) continue;
      if (canEditBoard) {
        stage.addHitRegion({
          x: center.x - cellSize / 2,
          y: center.y - cellSize / 2,
          w: cellSize,
          h: cellSize,
          onTap: () => this.handleTapUnit(u),
          ...this.dragHandlers(u),
        });
      }
      if (this.isDraggedUnit(u.id) || (!minimal && this.uiMotion.hidden(u.id, now))) continue;

      const sel = canEditBoard && this.selectedUnitId === u.id;
      const synMatch = Boolean(this.highlightedSynergyId && u.traits.includes(this.highlightedSynergyId));
      const radius = Math.max(14, Math.floor(cellSize * 0.33));
      const accent = this.unitAccent(u.serial);
      const bounce = this.uiMotion.landingScale(u.id, now, this.quality);

      ctx.save();
      // Ground shadow
      ctx.fillStyle = 'rgba(4, 6, 16, 0.38)';
      fillShadowOval(ctx, center.x, center.y + radius * 0.72, radius * 0.78, radius * 0.34);

      // 3-star static crisp golden double-ring (no perpetual rotation)
      if (u.star >= 3) {
        ctx.strokeStyle = 'rgba(255, 224, 129, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(center.x, center.y - 3, radius + 4.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 224, 129, 0.34)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(center.x, center.y - 3, radius + 6.8, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Selection / synergy highlight halo
      if (sel) {
        ctx.save();
        ctx.translate(center.x, center.y - 3);
        if (!minimal) ctx.rotate(now / 680);
        ctx.strokeStyle = PALETTE.gold;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, radius + 5.5 + (minimal ? 0 : pulse * 1.8), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else if (synMatch) {
        const theme = SYNERGY_THEMES[this.highlightedSynergyId!] ?? { color: PALETTE.gold };
        ctx.strokeStyle = theme.color;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(center.x, center.y - 3, radius + 5 + pulse * 2, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Apply landing squash-and-stretch
      if (bounce.sx !== 1 || bounce.sy !== 1) {
        ctx.translate(center.x, center.y - 3);
        ctx.scale(bounce.sx, bounce.sy);
        ctx.translate(-center.x, -(center.y - 3));
      }

      badgeSpriteCache.draw(
        ctx,
        center.x,
        center.y - 3,
        radius,
        this.unitEmblem(u.serial),
        accent,
        u.star >= 3 ? '#ffe081' : PALETTE.cyan,
        this.unitCustomImage(u.serial, 'Y', Boolean(m.lineup), m),
      );

      // Compact stance indicator dot at bottom-right of badge
      const stanceColor =
        u.stance === 'aggressive' ? PALETTE.rose : u.stance === 'defensive' ? PALETTE.amber : PALETTE.cyan;
      ctx.fillStyle = stanceColor;
      ctx.strokeStyle = '#0e1120';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(center.x + radius * 0.72, center.y + radius * 0.48, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      drawClippedText(ctx, '★'.repeat(u.star), center.x, center.y - radius - 8, cellSize + 8, u.star >= 3 ? '#ffe699' : PALETTE.gold, '700 14px sans-serif', 'center', 'middle');
      const prepNameFs = resolveFontSize(15, { min: 12, max: 18 });
      const prepNameY = center.y + radius + 7;
      const prepMaxW = cellSize + 18;
      let prepEstW = 0;
      for (let ci = 0; ci < u.name.length; ci += 1) {
        prepEstW += u.name.charCodeAt(ci) > 0x7f ? prepNameFs : prepNameFs * 0.6;
      }
      const prepPillW = Math.min(prepMaxW + 6, Math.max(28, prepEstW + 8));
      const prepPillH = prepNameFs + 4;
      fillRoundRect(ctx, center.x - prepPillW / 2, prepNameY - prepPillH / 2, prepPillW, prepPillH, 4, 'rgba(8, 11, 24, 0.78)');
      ctx.font = `700 ${prepNameFs}px "PingFang SC", sans-serif`;
      ctx.fillStyle = PALETTE.textMain;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(u.name, center.x, prepNameY + 0.5, prepMaxW);
      ctx.restore();
    }
  }

  private renderCombatUnits(
    ctx: WxCanvasRenderingContext2D,
    _units: AutoChessCombatUnit[],
    cellCenter: (coord: string) => Point | null,
    cellSize: number,
    m: AutoChessMatchState,
    bounds: { x: number; y: number; w: number; h: number },
  ): void {
    const g = this.boardGeometry;
    if (!g) return;
    const now = this.motion.time;
    const wallNow = Date.now();
    const minimal = this.quality === 'minimal';

    // Map prep board stars as fallback when connected to an older backend without snapshot `star`
    const ownStarFallback = new Map<string, number>();
    for (const ou of m.player.board) {
      ownStarFallback.set(ou.serial, Math.max(ownStarFallback.get(ou.serial) ?? 1, ou.star));
    }

    const poses = unitPoses(
      this.playback.previous,
      this.playback.frame,
      this.playback.snapshot,
      this.playback.progress,
      minimal,
    );
    const renderPoses = collapseAutoChessSummonPoses(poses);
    const labels: {
      pose: (typeof poses)[number];
      stackCount: number;
      memberUids: string[];
      unitRadius: number;
      center: Point;
      entranceAlpha: number;
      hpBarShake: number;
      hpBarFlash: number;
    }[] = [];
    let enemyIndex = 0;

    // L3: Draw combat unit entities with opening warp-in, breathing, directional hit recoil & block shield arcs
    for (const item of renderPoses) {
      const { pose, stackCount, memberUids } = item;
      const u = pose.unit;
      if (pose.alpha <= 0) continue;

      const entrance =
        u.team === 'X' && !u.is_summon
          ? this.combatVfx.enemyEntranceProgress(enemyIndex++, wallNow, this.quality)
          : { alpha: 1, scale: 1, dropY: 0, beamAlpha: 0 };
      if (entrance.alpha <= 0.01) continue;

      const unitRadius = autoChessUnitRadius(cellSize, u.is_summon, u.size ?? 1);
      const center = {
        x: g.gx + (pose.x + 0.5) * cellSize,
        y: g.gy + (pose.y + 0.5) * cellSize + entrance.dropY,
      };

      const teamColor = u.team === 'Y' ? PALETTE.cyan : PALETTE.rose;
      const summonVisual = u.is_summon ? resolveSummonTokenVisual(u.name, this.unitAccent(u.serial)) : null;
      const accent = summonVisual ? summonVisual.accent : this.unitAccent(u.serial);
      const rig = this.combatVfx.unitTransform(u.uid, u.flying, now, this.quality);
      labels.push({
        pose,
        stackCount,
        memberUids,
        unitRadius,
        center,
        entranceAlpha: entrance.alpha,
        hpBarShake: rig.hpBarShake,
        hpBarFlash: rig.hpBarFlash,
      });
      const altitude = pose.height * cellSize + (rig.dy < 0 && u.flying ? -rig.dy : 0);

      ctx.save();
      ctx.globalAlpha = pose.alpha * entrance.alpha;

      // Ground shadow (shrinks & softens with flying altitude)
      const shadowScale = Math.max(0.42, 0.74 - altitude / Math.max(40, cellSize * 1.8));
      ctx.fillStyle = `rgba(4, 6, 16, ${Math.max(0.14, (u.is_summon ? 0.28 : 0.34) - altitude * 0.004)})`;
      fillShadowOval(
        ctx,
        center.x,
        center.y + pose.height * cellSize + unitRadius * 0.72,
        unitRadius * shadowScale,
        unitRadius * shadowScale * 0.45,
      );

      // Summon faint hexagram base contour
      if (u.is_summon && !minimal) {
        ctx.strokeStyle = `${accent}78`;
        ctx.lineWidth = 1.1;
        traceHexagonPath(ctx, center.x, center.y + unitRadius * 0.16, unitRadius * 1.24);
        ctx.stroke();
      }

      const tx = center.x + rig.dx;
      const ty = center.y + rig.dy;
      const sx = pose.scale * entrance.scale * rig.sx;
      const sy = pose.scale * entrance.scale * rig.sy;
      ctx.translate(tx, ty);
      ctx.scale(sx, sy);
      ctx.translate(-center.x, -center.y);

      if (u.is_summon && stackCount > 1) {
        drawSummonStackRings(ctx, center.x, center.y - 3, unitRadius, stackCount, teamColor, minimal);
      }

      const star = u.star ?? (u.team === 'Y' && !u.is_summon ? ownStarFallback.get(u.serial) ?? 1 : 1);
      badgeSpriteCache.draw(
        ctx,
        center.x,
        center.y - 3,
        unitRadius,
        summonVisual ? summonVisual.emblem : this.unitEmblem(u.serial, false),
        accent,
        star >= 3 && !u.is_summon ? '#ffe081' : teamColor,
        u.is_summon ? null : this.unitCustomImage(u.serial, u.team, true, m),
        u.is_summon,
      );

      // Hit white / crit gold flash
      const flashAlpha = Math.max(pose.hit * 0.48, rig.flashAlpha);
      if (flashAlpha > 0.02) {
        ctx.fillStyle = rig.flashColor || '#ffffff';
        ctx.globalAlpha = flashAlpha * pose.alpha * entrance.alpha;
        if (u.is_summon) {
          traceHexagonPath(ctx, center.x, center.y - 3, unitRadius * 1.06);
        } else {
          ctx.beginPath();
          ctx.arc(center.x, center.y - 3, unitRadius, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.restore();

      // Directional block energy shield arc in front of defending unit
      if (rig.blockArc && !minimal) {
        const ang = Math.atan2(rig.blockArc.dy, rig.blockArc.dx);
        ctx.save();
        ctx.globalAlpha = rig.blockArc.alpha;
        ctx.strokeStyle = '#8beeff';
        ctx.lineWidth = u.is_summon ? 2.4 : 3.2;
        ctx.beginPath();
        ctx.arc(center.x, center.y - 3, unitRadius + (u.is_summon ? 4 : 6), ang - 0.85, ang + 0.85);
        ctx.stroke();
        ctx.restore();
      }
    }

    // L4: Dual-glow skill shapes, projectiles, rings, and pooled physics sparks (below tactical labels)
    this.combatVfx.renderSkillLayer(ctx, cellCenter, cellSize, now, this.quality);

    // L5: Tactical unit bars (HP + lag ghost + Shield + MP + Star + Name + Stack count) always above VFX
    const activeActorUid = this.playback.frame?.actor_uid;
    for (const { pose, stackCount, memberUids, unitRadius, center, entranceAlpha, hpBarShake, hpBarFlash } of labels) {
      const u = pose.unit;
      const barW = autoChessBarWidth(cellSize, u.is_summon, u.size ?? 1);
      const hpH = u.is_summon ? 4 : 5;
      const subH = u.is_summon ? 2 : 2.5;
      const subStep = subH + 1;
      const barX = center.x - barW / 2 + hpBarShake;
      const barY = center.y + unitRadius + 1;
      const maxHp = Math.max(1, u.max_hp);
      const maxMp = Math.max(1, u.max_mp || Math.max(10, u.mp));
      const star = u.star ?? (u.team === 'Y' && !u.is_summon ? ownStarFallback.get(u.serial) ?? 1 : 1);

      ctx.save();
      ctx.globalAlpha = pose.alpha * entranceAlpha;

      // Dark backing plate for crisp legibility over bright VFX
      const hasShield = pose.shield > 0;
      const hasMp = u.mp > 0 || (u.max_mp ?? 0) > 0;
      const plateH = hpH + 2 + (hasMp ? subStep : 0) + (hasShield ? subStep : 0);
      fillRoundRect(ctx, barX - 1, barY - 1, barW + 2, plateH, 2.5, 'rgba(8, 11, 24, 0.86)');

      // HP ghost bar + live HP bar + impact white flash overlay
      drawProgressBar(ctx, barX, barY, barW, hpH, pose.lagHp / maxHp, '#14192e', hpBarFlash > 0.2 ? '#ffffff' : '#f4dca1', 2);
      drawProgressBar(ctx, barX, barY, barW, hpH, pose.hp / maxHp, 'rgba(0,0,0,0)', u.team === 'Y' ? PALETTE.emerald : PALETTE.rose, 2);
      if (hpBarFlash > 0.05) {
        ctx.save();
        ctx.globalAlpha = pose.alpha * entranceAlpha * hpBarFlash * 0.7;
        fillRoundRect(ctx, barX, barY, barW, hpH, 2, '#ffffff');
        ctx.restore();
      }

      let nextBarY = barY + hpH + 1;
      if (hasMp) {
        drawProgressBar(ctx, barX, nextBarY, barW, subH, Math.min(1, u.mp / maxMp), '#101426', '#98a8ff', 1.2);
        nextBarY += subStep;
      }
      if (hasShield) {
        drawProgressBar(ctx, barX, nextBarY, barW, subH, Math.min(1, pose.shield / maxHp), '#101426', '#7ce8ff', 1.2);
      }

      // Star badge (for 2-star / 3-star champions) + lightweight pill-backed name (zero strokeText / measureText)
      const nameFs = u.is_summon
        ? resolveFontSize(11, { min: 10, max: 13 })
        : resolveFontSize(14, { min: 11, max: 17 });
      const nameY = center.y - unitRadius - (u.is_summon ? 10 : 9);
      const isActor = Boolean(activeActorUid && (u.uid === activeActorUid || memberUids.includes(activeActorUid)));
      const starPrefix = !u.is_summon && star >= 2 ? `${'★'.repeat(star)} ` : '';
      const displayLabel = `${starPrefix}${u.name}`;
      const maxLabelW = u.is_summon ? cellSize * 1.24 : cellSize + 20;
      let estW = 0;
      for (let ci = 0; ci < displayLabel.length; ci += 1) {
        estW += displayLabel.charCodeAt(ci) > 0x7f ? nameFs : nameFs * 0.6;
      }
      const pillW = Math.min(maxLabelW + 6, Math.max(u.is_summon ? 24 : 28, estW + (u.is_summon ? 7 : 10)));
      const pillH = nameFs + (u.is_summon ? 3.5 : 5);
      fillRoundRect(ctx, center.x - pillW / 2, nameY - pillH / 2, pillW, pillH, 4, 'rgba(8, 11, 24, 0.78)');
      ctx.font = `700 ${nameFs}px "PingFang SC", sans-serif`;
      ctx.fillStyle = isActor ? PALETTE.gold : PALETTE.textMain;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayLabel, center.x, nameY + 0.5, maxLabelW);

      if (u.is_summon && stackCount > 1) {
        drawSummonStackBadge(ctx, center.x, center.y - 3, unitRadius, stackCount, '#ffd875', true);
      }
      ctx.restore();
    }

    // L5b: Glass-pill skill callouts & anti-overlap bouncing popups
    this.combatVfx.renderTacticalLayer(ctx, cellCenter, bounds, cellSize, now, this.quality);
  }

  private renderBottomDock(padX: number, rightX: number, y: number, h: number, m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const totalW = rightX - padX;
    const p = m.player;
    const minimal = this.quality === 'minimal';
    const pulse = minimal ? 0.5 : 0.5 + 0.5 * Math.sin(now / 260);

    drawGlassPanel(ctx, { x: padX, y, w: totalW, h }, { radius: 13 });

    // Top row inside dock: Bench slots
    const benchCap = p.bench_capacity ?? 6;
    const benchCount = Math.max(8, benchCap);
    const benchAreaW = totalW - 232;
    const slotGap = 7;
    const slotW = Math.floor((benchAreaW - (benchCount - 1) * slotGap) / benchCount);
    const slotH = 60;
    const bx0 = padX + 12;
    const by0 = y + 9;

    const ownedAll = this.allOwnedUnits(m);

    this.benchRects.clear();
    for (let i = 0; i < benchCount; i += 1) {
      const locked = i >= benchCap;
      const unit = locked ? undefined : p.bench.find(u => u.bench_idx === i);
      const sx = bx0 + i * (slotW + slotGap);
      if (!locked) this.benchRects.set(i, { x: sx, y: by0, w: slotW, h: slotH });
      const selected = Boolean(unit && this.selectedUnitId === unit.id);
      const synMatch = Boolean(unit && this.highlightedSynergyId && unit.traits.includes(this.highlightedSynergyId));

      fillRoundRect(ctx, sx, by0, slotW, slotH, 8, locked ? THEME.surfaces.disabledBg : unit ? PALETTE.bgCard : THEME.surfaces.glassFillMuted);
      strokeRoundRect(
        ctx,
        sx,
        by0,
        slotW,
        slotH,
        8,
        locked
          ? THEME.surfaces.disabledBorder
          : selected || synMatch
            ? PALETTE.gold
            : unit?.star && unit.star >= 3
              ? PALETTE.gold
              : unit
                ? costColor(unit.cost)
                : PALETTE.border,
        selected || synMatch ? 2 : 1.1,
      );

      if (
        !locked &&
        this.drag?.phase === 'dragging' &&
        'action' in prepDrop(m, this.drag.source, { location: 'bench', bench_idx: i })
      ) {
        const hover = this.drag.x >= sx && this.drag.x < sx + slotW && this.drag.y >= by0 && this.drag.y < by0 + slotH;
        strokeRoundRect(ctx, sx + 2, by0 + 2, slotW - 4, slotH - 4, 7, hover ? PALETTE.gold : PALETTE.cyan, hover ? 2.2 : 1.5);
      }

      if (unit) {
        stage.addHitRegion({
          x: sx,
          y: by0,
          w: slotW,
          h: slotH,
          onTap: () => this.handleTapUnit(unit),
          ...this.dragHandlers(unit),
        });
        if (this.isDraggedUnit(unit.id) || (!minimal && this.uiMotion.hidden(unit.id, now))) continue;
        const bounce = this.uiMotion.landingScale(unit.id, now, this.quality);
        ctx.save();
        if (bounce.sx !== 1 || bounce.sy !== 1) {
          ctx.translate(sx + 19, by0 + slotH / 2);
          ctx.scale(bounce.sx, bounce.sy);
          ctx.translate(-(sx + 19), -(by0 + slotH / 2));
        }
        badgeSpriteCache.draw(
          ctx,
          sx + 19,
          by0 + slotH / 2,
          14,
          this.unitEmblem(unit.serial),
          this.unitAccent(unit.serial),
          unit.star >= 3 ? '#ffe081' : undefined,
          this.unitCustomImage(unit.serial, 'Y', false, m),
        );
        ctx.restore();
        drawClippedText(ctx, unit.name, sx + 37, by0 + 20, slotW - 41, PALETTE.textMain, '700 16px "PingFang SC", sans-serif');
        drawClippedText(ctx, `${'★'.repeat(unit.star)} ${unit.cost}G`, sx + 37, by0 + 43, slotW - 41, unit.star >= 3 ? '#ffe699' : PALETTE.gold, '600 15px sans-serif');
      } else {
        drawClippedText(ctx, locked ? '未解锁' : `席${i + 1}`, sx + slotW / 2, by0 + slotH / 2, slotW - 8, locked ? PALETTE.textMuted : '#48547d', '15px sans-serif', 'center', 'middle');
      }
    }

    // Top right of dock: Primary Combat / Ready button with subtle ready glow
    const isEliminated = this.isPlayerEliminated(m);
    const canPrepAct = m.phase === 'prep' && !isEliminated && !this.busy && !this.drag;
    const hasPendingAugments = Boolean(p.pending_augments && p.pending_augments.length > 0);
    const readyBtnX = rightX - 210;
    if (m.phase === 'prep') {
      const label = isEliminated
        ? '已淘汰观战中'
        : this.room
          ? p.ready
            ? '已准备 (取消)'
            : '准备开战'
          : '开始战斗';
      drawButton(
        stage,
        ctx,
        { x: readyBtnX, y: by0, w: 198, h: slotH },
        label,
        () => {
          void this.dispatchAction('ready_combat', this.room ? { ready: !p.ready } : {}, true);
        },
        {
          bg: p.ready ? '#2d365a' : '#1b644a',
          border: p.ready ? PALETTE.borderBright : PALETTE.emerald,
          fontSize: 20,
          disabled: isEliminated || hasPendingAugments,
        },
      );
    } else if (m.phase === 'round_result') {
      const nextLabel = isEliminated
        ? '已淘汰观战中'
        : this.room
          ? p.next_ready
            ? '已就绪 (取消)'
            : '准备下一回合'
          : '进入下一回合';
      drawButton(
        stage,
        ctx,
        { x: readyBtnX, y: by0, w: 198, h: slotH },
        nextLabel,
        () => {
          void this.dispatchAction('ready_next', this.room ? { ready: !p.next_ready } : {}, true);
        },
        {
          bg: p.next_ready ? '#2d365a' : PALETTE.violetDark,
          border: p.next_ready ? PALETTE.borderBright : PALETTE.gold,
          fontSize: 19,
          disabled: isEliminated,
        },
      );
    } else {
      const combatWaitLabel =
        m.phase === 'combat'
          ? this.room && m.player.skip_combat
            ? '已跳过 · 等待结算'
            : '战斗演算中…'
          : '已结束';
      drawButton(stage, ctx, { x: readyBtnX, y: by0, w: 198, h: slotH }, combatWaitLabel, () => {}, {
        disabled: true,
        fontSize: 18,
      });
    }

    // Bottom row: Economy buttons + 5 Shop Cards
    const ctrlX = padX + 12;
    const shopY = y + 78;
    const ctrlH = 100;

    const xpMaxed = p.xp_to_next <= 0;
    const xpNoGold = !xpMaxed && p.gold < 4;
    const buyXpDisabled = !canPrepAct || xpMaxed || xpNoGold;
    drawButton(
      stage,
      ctx,
      { x: ctrlX, y: shopY, w: 132, h: 47 },
      xpMaxed ? '已达满级' : '升级 +4XP',
      () => {
        void this.dispatchAction('buy_xp', {}, true);
      },
      {
        sublabel: xpMaxed ? '满级' : xpNoGold && canPrepAct ? '4 金币 · 不足' : '4 金币',
        sublabelColor: xpNoGold && canPrepAct ? '#c8647e' : undefined,
        fontSize: 17,
        disabled: buyXpDisabled,
      },
    );

    const hasFreeReroll = p.free_rerolls > 0;
    const rerollNoGold = !hasFreeReroll && p.gold < 2;
    const rerollDisabled = !canPrepAct || rerollNoGold;
    const rerollLabel = hasFreeReroll ? `刷新 (免费${p.free_rerolls})` : '刷新商店';
    drawButton(
      stage,
      ctx,
      { x: ctrlX, y: shopY + 53, w: 132, h: 47 },
      rerollLabel,
      () => {
        void this.dispatchAction('reroll', {}, true);
      },
      {
        sublabel: hasFreeReroll ? '0 金币' : rerollNoGold && canPrepAct ? '2 金币 · 不足' : '2 金币',
        sublabelColor: rerollNoGold && canPrepAct ? '#c8647e' : undefined,
        fontSize: 17,
        border: hasFreeReroll && canPrepAct ? PALETTE.cyan : undefined,
        disabled: rerollDisabled,
      },
    );

    drawButton(
      stage,
      ctx,
      { x: ctrlX + 138, y: shopY, w: 74, h: ctrlH },
      p.shop_locked ? '已锁定' : '锁定',
      () => {
        void this.dispatchAction('lock_shop', {}, true);
      },
      {
        sublabel: '商店',
        fontSize: 17,
        bg: p.shop_locked ? '#3c2e1c' : PALETTE.bgCard,
        border: p.shop_locked ? PALETTE.gold : PALETTE.borderBright,
        disabled: !canPrepAct,
      },
    );

    const shopStartX = ctrlX + 220;
    const shopTotalW = rightX - 12 - shopStartX;
    const cardGap = 9;
    const cardW = Math.floor((shopTotalW - 4 * cardGap) / 5);
    const benchFull = p.bench.length >= benchCap;
    const boardFull = p.board.length >= p.max_pop;

    this.shopDragRect = { x: ctrlX, y: shopY, w: rightX - 12 - ctrlX, h: ctrlH };
    this.shopPoints.clear();

    for (let i = 0; i < 5; i += 1) {
      const slot = p.shop[i];
      const cx = shopStartX + i * (cardW + cardGap);
      this.shopPoints.set(i, { x: cx + cardW / 2, y: shopY + ctrlH / 2 });

      // Staggered card deal flip-up animation on reroll / new round
      const enterT = minimal || !this.shopAt ? 1 : clamp01((now - this.shopAt - i * 36) / 210);
      const liftY = minimal ? 0 : (1 - easeOutBack(enterT, 1.3)) * 12;
      const scaleY = minimal ? 1 : lerp(0.76, 1, easeOutCubic(enterT));

      ctx.save();
      if (enterT < 1) {
        ctx.globalAlpha = easeOutCubic(enterT);
        ctx.translate(cx + cardW / 2, shopY + ctrlH / 2 + liftY);
        ctx.scale(1, scaleY);
        ctx.translate(-(cx + cardW / 2), -(shopY + ctrlH / 2));
      }

      if (!slot || slot.bought) {
        fillRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, THEME.surfaces.disabledBg);
        strokeRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, THEME.surfaces.disabledBorder, 1);
        drawClippedText(ctx, slot?.bought ? '已购入' : '空槽', cx + cardW / 2, shopY + ctrlH / 2, cardW - 12, THEME.surfaces.disabledText, '17px "PingFang SC", sans-serif', 'center', 'middle');
        ctx.restore();
        continue;
      }

      const cantAfford = p.gold < slot.cost;
      const oneStarOwned = ownedAll.filter(u => u.serial === slot.serial && u.star === 1).length;
      const twoStarOwned = ownedAll.filter(u => u.serial === slot.serial && u.star === 2).length;
      const willMerge = oneStarOwned >= 2;
      const willMergeThree = willMerge && twoStarOwned >= 2;
      const noSpace = benchFull && boardFull && !willMerge;
      const cardDisabled = !canPrepAct || cantAfford || noSpace;
      const cColor = costColor(slot.cost);

      const shopPortrait = portraitRegistry.get(slot.serial);
      if (cardDisabled) {
        fillRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, THEME.surfaces.disabledBg);
        if (shopPortrait) {
          drawPortraitRounded(ctx, shopPortrait, cx + 1, shopY + 1, cardW - 2, ctrlH - 2, 9, {
            focusY: 0.16,
            alpha: 0.14,
            bottomScrim: 0.72,
          });
        }
        strokeRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, THEME.surfaces.disabledBorder, 1);

        ctx.save();
        ctx.globalAlpha *= 0.42;
        badgeSpriteCache.draw(
          ctx,
          cx + 24,
          shopY + 26,
          15,
          this.unitEmblem(slot.serial),
          this.unitAccent(slot.serial),
          undefined,
          this.unitCustomImage(slot.serial, 'Y', false, m),
        );
        drawClippedText(ctx, slot.name, cx + 45, shopY + 24, cardW - 88, PALETTE.textMuted, '700 18px "PingFang SC", sans-serif');
        drawClippedText(ctx, slot.traits.join(' · '), cx + 10, shopY + 56, cardW - 20, PALETTE.textMuted, '16px "PingFang SC", sans-serif');
        ctx.restore();

        drawClippedText(ctx, `${slot.cost}G`, cx + cardW - 10, shopY + 24, 46, canPrepAct && cantAfford ? PALETTE.rose : THEME.surfaces.disabledText, '700 18px sans-serif', 'right', 'middle');

        let bottomText: string;
        let bottomColor: string;
        if (canPrepAct && cantAfford) {
          bottomText = slot.hint ? `金币不足 · ${slot.hint}` : '金币不足';
          bottomColor = PALETTE.rose;
        } else if (canPrepAct && noSpace) {
          bottomText = '席位已满';
          bottomColor = PALETTE.amber;
        } else {
          bottomText = slot.hint ? `▲ ${slot.hint}` : AUTOCHESS_ROLE_LABELS[slot.role] || slot.role;
          bottomColor = THEME.surfaces.disabledSub;
        }
        drawClippedText(ctx, bottomText, cx + 10, shopY + 82, cardW - 20, bottomColor, '700 15px "PingFang SC", sans-serif');
      } else {
        fillRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, willMergeThree ? hexToRgba(PALETTE.violet, THEME.isLight ? 0.16 : 0.30) : PALETTE.bgCard);
        if (shopPortrait) {
          drawPortraitRounded(ctx, shopPortrait, cx + 1, shopY + 1, cardW - 2, ctrlH - 2, 9, {
            focusY: 0.16,
            alpha: 0.34,
            bottomScrim: 0.62,
            leftScrim: 0.78,
          });
        }
        // Cost-colored top rarity bar
        fillRoundRect(ctx, cx + 12, shopY + 1, cardW - 24, 2.5, 1.5, cColor);
        strokeRoundRect(
          ctx,
          cx,
          shopY,
          cardW,
          ctrlH,
          10,
          willMergeThree ? '#ffe699' : willMerge || slot.hint ? PALETTE.gold : cColor,
          willMerge || slot.hint ? 2 : 1.3,
        );

        // Merge-ready breathing inner rim
        if (willMerge && !minimal) {
          ctx.save();
          ctx.globalAlpha = 0.38 + pulse * 0.42;
          strokeRoundRect(ctx, cx + 3, shopY + 3, cardW - 6, ctrlH - 6, 8, willMergeThree ? '#ffe699' : PALETTE.gold, 2);
          ctx.restore();
        }

        badgeSpriteCache.draw(
          ctx,
          cx + 24,
          shopY + 26,
          15,
          this.unitEmblem(slot.serial),
          this.unitAccent(slot.serial),
          undefined,
          this.unitCustomImage(slot.serial, 'Y', false, m),
        );
        drawClippedText(ctx, slot.name, cx + 45, shopY + 24, cardW - 88, PALETTE.textMain, '700 18px "PingFang SC", sans-serif');
        drawClippedText(ctx, `${slot.cost}G`, cx + cardW - 10, shopY + 24, 46, PALETTE.gold, '700 18px sans-serif', 'right', 'middle');
        drawClippedText(ctx, slot.traits.join(' · '), cx + 10, shopY + 56, cardW - 20, PALETTE.textSub, '16px "PingFang SC", sans-serif');

        const footerText = willMergeThree
          ? '★ 追三听牌!'
          : willMerge
            ? '▲ 可升2★'
            : slot.hint
              ? `▲ ${slot.hint}`
              : AUTOCHESS_ROLE_LABELS[slot.role] || slot.role;
        const footerColor = willMergeThree ? '#ffe699' : willMerge || slot.hint ? PALETTE.gold : PALETTE.textMuted;
        drawClippedText(ctx, footerText, cx + 10, shopY + 82, cardW - 20, footerColor, '700 15px "PingFang SC", sans-serif');

        stage.addHitRegion({
          x: cx,
          y: shopY,
          w: cardW,
          h: ctrlH,
          onTap: () => void this.dispatchAction('buy', { slot_index: slot.slot_index }, true),
          ...(shopDragSource(m, slot) ? this.dragHandlers(slot) : {}),
        });
      }

      // Visual lock clasp along top edge when shop is locked
      if (p.shop_locked) {
        const lockT = minimal ? 1 : clamp01((now - this.lockAnimAt) / 200);
        ctx.save();
        ctx.globalAlpha = 0.72 * easeOutCubic(lockT);
        fillRoundRect(ctx, cx + cardW / 2 - 22, shopY - 4, 44, 9, 4.5, '#4c3818');
        strokeRoundRect(ctx, cx + cardW / 2 - 22, shopY - 4, 44, 9, 4.5, PALETTE.gold, 1);
        ctx.restore();
      }
      ctx.restore();
    }
  }

  private renderAugmentModal(m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const choices = m.player.pending_augments || [];
    const minimal = this.quality === 'minimal';

    fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
    stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, onTap: () => {} });

    drawClippedText(ctx, '星序海克斯祝福 · 请选择一项强化', 640, 96, 720, THEME.isLight ? '#ffffff' : PALETTE.gold, '700 26px "PingFang SC", sans-serif', 'center', 'middle');
    const leftSec = this.getPrepRemainingSec(m);
    if (leftSec !== null) {
      drawClippedText(
        ctx,
        `剩余 ${leftSec} 秒，超时自动选择第一项祝福并开战`,
        640,
        132,
        680,
        leftSec <= 5 ? PALETTE.rose : THEME.isLight ? '#f3f5fc' : PALETTE.textSub,
        '600 17px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
    }

    const cardW = 324;
    const cardH = 392;
    const gap = 26;
    const startX = (1280 - (choices.length * cardW + (choices.length - 1) * gap)) / 2;

    choices.forEach((aug, idx) => {
      const cx = startX + idx * (cardW + gap);
      const cy = 160;
      const rawTheme = AUGMENT_THEMES[aug.tier ?? ''] ?? { color: PALETTE.gold, motif: 'star' as const };
      const augColor = themeAccent(rawTheme.color);
      const cardT = minimal ? 1 : clamp01((now - this.augmentModalAt - idx * 80) / 280);
      const liftY = minimal ? 0 : (1 - easeOutBack(cardT, 1.3)) * 34;

      ctx.save();
      ctx.globalAlpha *= easeOutCubic(cardT);
      ctx.translate(0, liftY);

      drawGlassPanel(ctx, { x: cx, y: cy, w: cardW, h: cardH }, {
        radius: 16,
        fill: THEME.surfaces.glassFillSolid,
        border: augColor,
      });

      // Subtle flat tinted top band + static motif watermark (no radial gradient, no shimmer sweep)
      if (!minimal) {
        ctx.save();
        roundRectPath(ctx, cx, cy, cardW, cardH, 16);
        ctx.clip();
        ctx.fillStyle = hexToRgba(augColor, 0.12);
        ctx.fillRect(cx, cy, cardW, 78);

        ctx.globalAlpha = 0.11;
        ctx.strokeStyle = augColor;
        ctx.lineWidth = 2;
        drawMotif(ctx, rawTheme.motif, cx + cardW - 58, cy + 82, 42, 0);
        ctx.restore();
      }

      drawPill(ctx, cx + 20, cy + 20, 108, 30, hexToRgba(augColor, 0.16), augColor, aug.tier || '星序祝福', THEME.isLight ? augColor : liftHex(rawTheme.color, 0.35), 15);
      drawClippedText(ctx, aug.name, cx + 20, cy + 78, cardW - 40, PALETTE.textMain, '700 23px "PingFang SC", sans-serif');
      drawWrappedText(ctx, aug.desc || '', cx + 20, cy + 114, cardW - 40, 29, PALETTE.textSub, '18px "PingFang SC", sans-serif', 7);
      drawButton(
        stage,
        ctx,
        { x: cx + 20, y: cy + cardH - 66, w: cardW - 40, h: 48 },
        '选择此祝福',
        () => {
          this.uiMotion.triggerAugmentChosen(
            { x: cx + cardW / 2, y: cy + cardH / 2 },
            { x: 640, y: 290 },
            rawTheme.color,
            this.quality,
          );
          void this.dispatchAction('pick_augment', { augment_id: aug.id });
        },
        { bg: PALETTE.violetDark, border: augColor, color: THEME.surfaces.onAccent, fontSize: 19 },
      );
      ctx.restore();
    });
  }

  private renderRoundResultModal(m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const rep = m.last_round_report;
    if (!rep) return;
    const minimal = this.quality === 'minimal';

    fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
    stage.addHitRegion({
      x: 0,
      y: 0,
      w: 1280,
      h: 720,
      onTap: () => {
        this.hideRoundResult = true;
      },
    });

    const mw = 760;
    const mh = 490;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;
    const popT = minimal ? 1 : clamp01((now - this.phaseAt) / 240);
    const scale = minimal ? 1 : lerp(0.92, 1, easeOutBack(popT, 1.35));

    ctx.save();
    if (scale !== 1) {
      ctx.translate(640, 360);
      ctx.scale(scale, scale);
      ctx.translate(-640, -360);
    }

    if (rep.won) {
      this.endgame.renderVictoryCrown(ctx, 640, my + 24, 150, PALETTE.emerald, now, this.quality);
    }

    drawGlassPanel(ctx, { x: mx, y: my, w: mw, h: mh }, {
      radius: 16,
      fill: THEME.surfaces.glassFillSolid,
      border: rep.won ? PALETTE.emerald : PALETTE.rose,
    });
    fillRoundRect(ctx, mx + 24, my + 1, mw - 48, 3, 1.5, rep.won ? PALETTE.emerald : PALETTE.rose);
    stage.addHitRegion({ x: mx, y: my, w: mw, h: mh, onTap: () => {} });

    drawClippedText(
      ctx,
      `第 ${rep.round} 回合 · ${rep.won ? '胜利！' : '惜败'}（vs ${rep.opponent_name}）`,
      mx + 26,
      my + 36,
      mw - 60,
      rep.won ? PALETTE.emerald : PALETTE.rose,
      '700 24px "PingFang SC", sans-serif',
    );
    const resultLeftSec = this.getRoundResultRemainingSec(m);
    const resultCountdownNote = resultLeftSec !== null ? ` · ${resultLeftSec}s 后自动进入下回合` : '';
    drawClippedText(
      ctx,
      `激战 ${rep.battle_rounds} 轮${rep.timeout ? '（超时判定）' : ''} · 指挥官 HP 扣减 ${rep.hp_damage}${resultCountdownNote}`,
      mx + 26,
      my + 72,
      mw - 52,
      resultLeftSec !== null && resultLeftSec <= 3 ? PALETTE.rose : PALETTE.textSub,
      '18px "PingFang SC", sans-serif',
    );

    if (rep.mvp) {
      const mvpRect = { x: mx + 26, y: my + 96, w: mw - 52, h: 54 };
      fillRoundRect(ctx, mvpRect.x, mvpRect.y, mvpRect.w, mvpRect.h, 10, hexToRgba(PALETTE.gold, THEME.isLight ? 0.14 : 0.18));
      strokeRoundRect(ctx, mvpRect.x, mvpRect.y, mvpRect.w, mvpRect.h, 10, PALETTE.goldSoft, 1.2);
      badgeSpriteCache.draw(
        ctx,
        mvpRect.x + 28,
        mvpRect.y + 27,
        18,
        this.unitEmblem(rep.mvp.serial),
        this.unitAccent(rep.mvp.serial),
        PALETTE.gold,
      );
      drawPill(ctx, mvpRect.x + 54, mvpRect.y + 15, 50, 24, hexToRgba(PALETTE.gold, 0.2), PALETTE.gold, 'MVP', PALETTE.gold, 14);
      drawClippedText(
        ctx,
        `${rep.mvp.name} — 伤害 ${rep.mvp.dmg_dealt} · 治疗 ${rep.mvp.heal_done} · 击杀 ${rep.mvp.kills}`,
        mvpRect.x + 114,
        mvpRect.y + 27,
        mvpRect.w - 128,
        PALETTE.gold,
        '700 18px "PingFang SC", sans-serif',
      );
    }

    const topRows = [...(rep.telemetry || [])].sort((a, b) => b.dmg_dealt - a.dmg_dealt).slice(0, 5);
    const maxDmg = Math.max(1, topRows[0]?.dmg_dealt ?? 1);
    topRows.forEach((row, i) => {
      const ry = my + 164 + i * 42;
      fillRoundRect(ctx, mx + 26, ry, mw - 52, 36, 8, PALETTE.bgCard);
      const t = minimal ? 1 : easeOutCubic((now - this.phaseAt - i * 50) / 520);
      const fillW = Math.max(3, ((mw - 52) * row.dmg_dealt) / maxDmg * t);
      fillRoundRect(
        ctx,
        mx + 26,
        ry,
        fillW,
        36,
        8,
        row.team === 'Y'
          ? hexToRgba(PALETTE.cyan, THEME.isLight ? 0.22 : 0.36)
          : hexToRgba(PALETTE.rose, THEME.isLight ? 0.20 : 0.34),
      );
      drawClippedText(ctx, `${row.team === 'Y' ? '[己]' : '[敌]'} ${row.name}`, mx + 38, ry + 18, 250, row.team === 'Y' ? PALETTE.cyan : PALETTE.rose, '600 17px "PingFang SC", sans-serif');
      const dispDmg = Math.round(row.dmg_dealt * t);
      const dispTaken = Math.round(row.dmg_taken * t);
      const dispHeal = Math.round(row.heal_done * t);
      drawClippedText(ctx, `输出 ${dispDmg} · 承伤 ${dispTaken} · 治疗 ${dispHeal}`, mx + mw - 38, ry + 18, 410, PALETTE.textSub, '16px "PingFang SC", sans-serif', 'right', 'middle');
    });

    drawButton(
      stage,
      ctx,
      { x: mx + 26, y: my + mh - 68, w: 196, h: 46 },
      '查看棋盘',
      () => {
        this.hideRoundResult = true;
      },
      { fontSize: 18 },
    );

    const nextLabel = this.room
      ? m.player.next_ready
        ? '已就绪 (等待他人)'
        : '准备下一回合'
      : '进入下一回合';
    drawButton(
      stage,
      ctx,
      { x: mx + mw - 252, y: my + mh - 68, w: 226, h: 46 },
      nextLabel,
      () => {
        void this.dispatchAction('ready_next', this.room ? { ready: !m.player.next_ready } : {}, true);
      },
      { bg: PALETTE.violetDark, border: PALETTE.gold, color: THEME.surfaces.onAccent, fontSize: 19 },
    );
    ctx.restore();
  }

  private renderFinishedModal(m: AutoChessMatchState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const minimal = this.quality === 'minimal';

    fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
    stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, onTap: () => {} });

    const mw = 696;
    const mh = 452;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;
    const place = m.player.placement || (m.winner_id === m.player.id ? 1 : (m.player_count || m.commanders?.length || 4));
    const won = place === 1;

    const popT = minimal ? 1 : clamp01((now - this.phaseAt) / 260);
    const scale = minimal ? 1 : lerp(0.9, 1, easeOutBack(popT, 1.35));

    ctx.save();
    if (scale !== 1) {
      ctx.translate(640, 360);
      ctx.scale(scale, scale);
      ctx.translate(-640, -360);
    }

    if (won) {
      this.endgame.renderVictoryCrown(ctx, 640, my + 48, 210, PALETTE.gold, now, this.quality);
    }

    drawGlassPanel(ctx, { x: mx, y: my, w: mw, h: mh }, {
      radius: 18,
      fill: THEME.surfaces.glassFillSolid,
      border: PALETTE.gold,
    });

    drawClippedText(
      ctx,
      won ? '★ 星序夺魁 · 第 1 名！' : `对局结束 · 第 ${place} 名`,
      mx + mw / 2,
      my + 52,
      mw - 48,
      won ? PALETTE.gold : PALETTE.textMain,
      '700 28px "PingFang SC", sans-serif',
      'center',
      'middle',
    );
    drawClippedText(
      ctx,
      `总回合 R${m.round_num} · 剩余 HP ${m.player.hp}`,
      mx + mw / 2,
      my + 94,
      mw - 48,
      PALETTE.textSub,
      '19px "PingFang SC", sans-serif',
      'center',
      'middle',
    );

    const rs = m.ranked_settlement;
    if (rs) {
      const boxY = my + 126;
      const boxH = 186;
      const tColor = tierColor(rs.new_rank.tier_id);
      drawGlassPanel(ctx, { x: mx + 36, y: boxY, w: mw - 72, h: boxH }, {
        radius: 12,
        fill: PALETTE.bgCard,
        border: tColor,
      });

      const lpT = minimal ? 1 : easeOutCubic((now - this.phaseAt) / 720);
      const dispLp = Math.round(rs.new_lp - rs.net_delta * (1 - lpT));
      const deltaStr = rs.net_delta >= 0 ? `+${rs.net_delta}` : String(rs.net_delta);
      const promoPop = !minimal && rs.promoted && now - this.phaseAt > 500 && now - this.phaseAt < 860
        ? 1 + Math.sin(((now - this.phaseAt - 500) / 360) * Math.PI) * 0.12
        : 1;

      ctx.save();
      if (promoPop !== 1) {
        ctx.translate(mx + 54, boxY + 34);
        ctx.scale(promoPop, promoPop);
        ctx.translate(-(mx + 54), -(boxY + 34));
      }
      drawClippedText(
        ctx,
        `排位结算：${rs.new_rank.full_label} (${dispLp} LP，${deltaStr})`,
        mx + 54,
        boxY + 34,
        mw - 108,
        tColor,
        '700 21px "PingFang SC", sans-serif',
      );
      ctx.restore();

      // Animated LP Progress Bar
      const divMax = Math.max(1, rs.new_rank.next_division_lp || 100);
      const startRatio = clamp01((rs.old_rank?.division_lp ?? Math.max(0, (rs.new_rank.division_lp ?? dispLp) - rs.net_delta)) / divMax);
      const endRatio = clamp01((rs.new_rank.division_lp ?? (dispLp % divMax)) / divMax);
      const barRatio = rs.promoted
        ? lpT < 0.65
          ? lerp(startRatio, 1, lpT / 0.65)
          : lerp(0, endRatio, (lpT - 0.65) / 0.35)
        : lerp(startRatio, endRatio, lpT);
      drawProgressBar(ctx, mx + 54, boxY + 60, mw - 108, 11, barRatio, PALETTE.bgInput, tColor, 5.5);

      const dispCoins = Math.round((rs.coins_earned ?? 0) * lpT);
      drawClippedText(
        ctx,
        `局外星币 +${dispCoins}（当前 ${rs.coins_after}） · 保段卡 ${rs.shield_cards_after}`,
        mx + 54,
        boxY + 98,
        mw - 108,
        PALETTE.gold,
        '18px "PingFang SC", sans-serif',
      );

      if (rs.shield_card_used) {
        drawClippedText(ctx, '✦ 已触发保段卡护盾 · 免疫掉段！', mx + 54, boxY + 138, mw - 108, PALETTE.cyan, '700 17px "PingFang SC", sans-serif');
      } else if (rs.promoted) {
        if (!minimal) {
          drawStarburst(ctx, mx + 64, boxY + 138, 9, 4, '#ffe699', 0.9, now / 600);
        }
        drawClippedText(ctx, '恭喜晋升更高段位！', mx + 82, boxY + 138, mw - 136, PALETTE.emerald, '700 18px "PingFang SC", sans-serif');
      }
    }

    drawButton(
      stage,
      ctx,
      { x: mx + 150, y: my + mh - 76, w: mw - 300, h: 52 },
      '返回星序大厅',
      () => {
        this.host.backToLobby();
      },
      { bg: PALETTE.violetDark, border: PALETTE.gold, fontSize: 20 },
    );
    ctx.restore();

    // Render celebratory confetti & promotion rings over finished modal
    this.endgame.renderOverlay(ctx, this.quality);
  }
}
