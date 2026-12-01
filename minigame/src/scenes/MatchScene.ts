import { CombatPlayback, clamp01, easeOut } from '@shared/autochess/playback/CombatPlayback';
import { CombatMotion } from '../rendering/combatMotion';
import { DEFAULT_COMBAT_SPEED } from '@shared/shared/playbackSettings';
import { unitPoses, type Point } from '@shared/autochess/playback/visuals';
import type { AutoChessUiEvent, AutoChessUiSource } from '@shared/autochess/types';
import type { Sound } from '@shared/autochess/playback/feedback';
import { UiMotion } from '../rendering/uiMotion';
import { preparationEvents, synergyUpgraded } from '@shared/autochess/playback/prepFeedback';
import { ownedDragSource, prepDrop, shopDragSource, validDragSource,
  type PrepDragSource, type PrepDropTarget } from '@shared/autochess/playback/prepDrag';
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
  Stage,
  confirmAction,
  costColor,
  drawButton,
  drawClippedText,
  drawEmblemBadge,
  drawPill,
  drawProgressBar,
  drawWrappedText,
  fillRoundRect,
  pointInRect,
  strokeRoundRect,
  tierColor,
} from '../rendering/ui';
import { VfxEngine } from '../rendering/vfx';
import { WikiModal } from '../components/wikiModal';

export interface MatchHost {
  stage: Stage;
  getAccount(): AutoChessAccount | null;
  setAccount(acc: AutoChessAccount | null): void;
  getCatalog(ruleset?: AutoChessRuleset): AutoChessCatalog | null;
  backToLobby(): void;
}

function parseCoord(coord: string): [number, number] {
  const m = /^([A-Z])(\d+)$/.exec(coord);
  return m ? [m[1].charCodeAt(0) - 65, Number(m[2]) - 1] : [-1, -1];
}

function formatCoord(col: number, row: number): string {
  return String.fromCharCode(65 + col) + String(row + 1);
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
  private readonly motion = new CombatMotion();
  private readonly playback = new CombatPlayback(() => this.motion.time);
  private readonly uiMotion = new UiMotion();
  private foreground = true;
  private baselineNext = false;
  private retryAfter = 0;
  private phaseAt = 0;
  private resultSounded = false;
  private lastUpdate = 0;
  private perfWindowAt = 0;
  private perfFrames = 0;
  private autoQuality: 'standard' | 'smooth' | 'minimal' = 'standard';
  private boardGeometry: { gx: number; gy: number; cell: number; cols: number; rows: number } | null = null;
  private readonly benchRects = new Map<number, { x: number; y: number; w: number; h: number }>();
  private readonly shopPoints = new Map<number, Point>();
  private drag: { source: PrepDragSource; x: number; y: number; phase: 'dragging' | 'submitting' | 'returning'; started: number; from: Point } | null = null;
  private boardCache: { key: string; canvas: WxCanvas } | null = null;
  private economyNotice = '';
  private economyAt = 0;
  private shopAt = 0;
  private synergyAt = 0;
  private frameView = '';
  private readonly vfx = new VfxEngine();
  private readonly wikiModal = new WikiModal();

  constructor(host: MatchHost) {
    this.host = host;
  }

  onEnter(match: AutoChessMatchState, room?: AutoChessRoomState): void {
    this.authoritativeMatch = match;
    this.room = room || null;
    this.spectateCid = null;
    this.pendingSpectate = false;
    this.viewSession += 1;
    this.busy = false;
    this.combatSpeed = DEFAULT_COMBAT_SPEED;
    this.roomVersion = -1;
    this.selectedUnitId = null;
    this.hideRoundResult = false;
    const frames = match.combat_frames || [];
    this.motion.clear();
    this.host.stage.feedback.setCombat(match.phase === 'combat');
    this.playback.reset(`${match.id}:${match.round_num}:${match.watching_cid ?? match.player.id}`,
      match.live_snapshot ?? frames[frames.length - 1]?.snapshot ?? null, frames[frames.length - 1]?.seq ?? -1);
    this.playback.setSpeed(this.combatSpeed);
    this.foreground = true; this.baselineNext = false; this.lastUpdate = 0;
    this.phaseAt = Date.now(); this.resultSounded = true; this.autoQuality = 'standard'; this.perfWindowAt = 0; this.perfFrames = 0;
    this.drag = null; this.uiMotion.clear();
    this.frameView = `${match.id}:${match.round_num}:${match.watching_cid ?? match.player.id}`;
    this.roundResultFallbackDeadline = match.phase === 'round_result' ? Date.now() / 1000 + 15 : 0;
    this.vfx.clear();
    this.wikiModal.close();
    this.stopTimers();

    if (this.room) {
      this.startRoomPoller(this.room.code);
    } else if (match.phase === 'prep') {
      this.schedulePrepAutoStart();
    } else if (match.phase === 'combat') {
      this.scheduleCombatStep();
    } else if (match.phase === 'round_result') {
      this.scheduleRoundResultAutoNext();
    }
  }

  onLeave(): void {
    this.viewSession += 1;
    this.pendingSpectate = false;
    this.authoritativeMatch = null;
    this.playback.dispose(); this.uiMotion.clear(); this.drag = null; this.boardCache = null;
    this.motion.clear(); this.host.stage.feedback.setCombat(false);
    this.host.stage.cancelTouch(); this.host.stage.feedback.mixer.stop();
    this.room = null;
    this.stopTimers();
    this.vfx.clear();
    this.wikiModal.close();
  }

  setForeground(active: boolean): void {
    this.foreground = active; this.lastUpdate = 0; this.baselineNext = true;
    this.vfx.clear(); this.uiMotion.clear(); this.drag = null; this.host.stage.cancelTouch();
    this.motion.clear();
    this.playback.skipToLatest(this.authoritativeMatch?.live_snapshot ?? this.playback.snapshot);
    this.roomPoller?.setForeground(active);
    this.clearPrepTimer(); this.clearRoundResultTimer();
    if (this.combatTimer !== null) { clearTimeout(this.combatTimer); this.combatTimer = null; }
    if (!active) { this.viewSession++; this.busy = false; return; }
    if (this.room) { this.roomVersion = -1; }
    else if (this.authoritativeMatch) { this.pendingSpectate = true; void this.refreshSpectate(); }
  }

  private get quality(): 'standard' | 'smooth' | 'minimal' {
    const requested = this.host.stage.feedback.settings.quality;
    const order = ['standard', 'smooth', 'minimal'] as const;
    return order[Math.max(order.indexOf(requested), order.indexOf(this.autoQuality))];
  }

  private update(now: number): void {
    if (!this.foreground) return;
    if (this.quality === 'minimal') this.uiMotion.clear();
    const dt = this.lastUpdate ? now - this.lastUpdate : 16; this.lastUpdate = now;
    if (!this.perfWindowAt || dt >= 1000) { this.perfWindowAt = now; this.perfFrames = 0; }
    this.perfFrames++;
    if (now - this.perfWindowAt >= 3000) {
      if (this.perfFrames * 1000 / (now - this.perfWindowAt) < 35) this.autoQuality = this.quality === 'standard' ? 'smooth' : 'minimal';
      this.perfWindowAt = now; this.perfFrames = 0;
    }
    this.playback.setSpeed(this.combatSpeed);
    const previous = this.playback.frame;
    const visualNow = this.motion.tick(now, this.quality, this.combatSpeed);
    for (const frame of this.playback.update(visualNow)) this.vfx.trigger(frame.vfx_events, frame, this.playback.previous);
    const frame = this.playback.frame;
    if (!frame && previous) this.vfx.clear();
    this.motion.observe(frame, this.playback.progress, this.playback.slotMs, this.quality, this.combatSpeed);
    if (this.drag?.phase === 'returning' && now - this.drag.started >= 180) this.drag = null;
    const m = this.authoritativeMatch;
    if (m && ['round_result', 'finished'].includes(m.phase) && now - this.phaseAt >= 1000 && this.playback.settling) {
      this.playback.skipToLatest(m.live_snapshot ?? this.playback.snapshot); this.motion.clear(); this.vfx.clear();
    }
    this.host.stage.feedback.setCombat(m?.phase === 'combat' || this.playback.settling);
    if (m?.phase === 'combat') this.scheduleCombatStep();
    if (m && ['round_result', 'finished'].includes(m.phase) && !this.playback.settling && !this.resultSounded) {
      this.resultSounded = true;
      this.host.stage.feedback.play((m.phase === 'finished' ? m.winner_id === m.player.id : m.last_round_report?.won) ? 'win' : 'lose', true);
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
    if (next.phase === 'prep' && !this.room && !this.pendingSpectate &&
        next.watching_cid === next.player.id && this.spectateCid) {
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
    if (prevPhase !== next.phase) {
      this.phaseAt = now; this.resultSounded = false; this.drag = null;
      this.host.stage.cancelTouch(); this.uiMotion.clear();
      this.host.stage.feedback.setCombat(next.phase === 'combat');
      if (prevPhase === 'prep' && next.phase === 'combat' && !this.baselineNext) this.host.stage.feedback.play('augment', true);
    }
    if (prev && prev.round_num === next.round_num) {
      const delta = next.player.gold - prev.player.gold;
      if (delta || next.player.level !== prev.player.level) {
        this.economyNotice = `${delta ? `${delta > 0 ? '+' : ''}${delta}G` : ''}${next.player.level > prev.player.level ? ' 人口 +1' : ''}`;
        this.economyAt = now;
      }
      if (synergyUpgraded(prev, next)) this.synergyAt = now;

    }
    const frames = next.combat_frames || [];
    const latest = frames[frames.length - 1];
    const snapshot = next.live_snapshot ?? latest?.snapshot ?? null;
    const view = `${next.id}:${next.round_num}:${next.watching_cid ?? next.player.id}`;
    if (view !== this.frameView || this.baselineNext || next.phase === 'prep' || next.player.skip_combat) {
      this.motion.clear(); this.playback.reset(view, snapshot, latest?.seq ?? -1); this.vfx.clear();
      this.baselineNext = false;
    } else {
      if (!this.playback.snapshot && frames[0]) this.playback.reset(view, frames[0].snapshot, frames[0].seq ?? -1);
      if (!this.playback.enqueue(frames, snapshot, !!this.room)) { this.vfx.clear(); this.motion.clear(); }
    }
    this.frameView = view;
    if (next.phase === 'round_result' || next.phase === 'finished') this.playback.finish();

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
    if (!this.foreground || this.room || !this.authoritativeMatch || this.authoritativeMatch.phase !== 'combat' ||
      this.busy || this.pendingSpectate || this.combatTimer !== null || this.playback.pending > 2 || Date.now() < this.retryAfter) return;
    this.combatTimer = setTimeout(() => {
      this.combatTimer = null;
      if (!this.foreground || this.busy || this.room || this.authoritativeMatch?.phase !== 'combat' || this.playback.pending > 2) return;
      void this.dispatchAction('step_combat', { steps: 4 }, true);
    }, 0) as unknown as number;
  }

  private selectSpectate(cid: string): void {
    if (!this.authoritativeMatch) return;
    const target = cid === this.authoritativeMatch.player.id ? null : cid;
    if (target === this.spectateCid) return;
    this.spectateCid = target;
    this.baselineNext = true; this.playback.dispose(); this.vfx.clear(); this.uiMotion.clear();
    this.drag = null; this.host.stage.cancelTouch();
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
    if (action === 'skip_combat' || action === 'resolve_combat') {
      this.playback.skipToLatest(this.authoritativeMatch.live_snapshot ?? this.playback.snapshot); this.vfx.clear(); this.baselineNext = true;
    }
    let shouldBackoff = false;
    try {
      if (this.room) {
        const res = await sendRoomAction(this.room.code, action, payload, target);
        if (session !== this.viewSession) return;
        if (target === this.spectateCid) this.applyRoomUpdate(res.room);
        if (res.ok && target === this.spectateCid && res.room.match) this.actionFeedback(action, preparationEvents(before, res.room.match, res.ui_events, action));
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
        if (res.ok && target === this.spectateCid) this.actionFeedback(action, preparationEvents(before, res.match, res.ui_events, action));
        if (!res.ok) shouldBackoff = true;
        if (!res.ok || !silentSuccess) {
          if (res.message) this.host.stage.showToast(res.message);
        }
      }
    } catch (err) {
      if (session !== this.viewSession) return;
      shouldBackoff = true;
      // A timed-out action may have committed. Read state; never resend an economic action.
      if (!this.room && action !== 'step_combat') {
        try {
          const fresh = await getAutoChessMatch(this.authoritativeMatch!.id, undefined, target);
          if (session === this.viewSession && target === this.spectateCid) { this.baselineNext = true; this.applyMatchUpdate(fresh); }
        } catch { /* The next user action can retry the read. */ }
      } else if (this.room) { this.roomVersion = -1; }
      if (this.room && err instanceof ApiError && err.status === 404) {
        this.stopTimers();
      }
      this.host.stage.showToast(err instanceof Error ? err.message : String(err));
    } finally {
      if (session === this.viewSession) {
        this.busy = false;
        if (shouldBackoff) this.retryAfter = Date.now() + 1500;
        if (this.drag?.phase === 'submitting') { this.drag.phase = 'returning'; this.drag.started = Date.now(); }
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
      const r = this.benchRects.get(source.bench_idx ?? -1); return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
    }
    const g = this.boardGeometry; if (!g || !source.coord) return null;
    const [c, r] = parseCoord(source.coord); return { x: g.gx + (c + 0.5) * g.cell, y: g.gy + (r + 0.5) * g.cell };
  }
  private actionFeedback(action: string, events: AutoChessUiEvent[]): void {
    const sounds: Record<string, Sound> = { buy: 'purchase', buy_to: 'purchase', reroll: 'reroll', sell: 'sell', deploy: 'drop', swap: 'drop', recall: 'drop', move_bench: 'drop', pick_augment: 'augment' };
    if (sounds[action]) this.host.stage.feedback.play(sounds[action], action === 'pick_augment');
    if (action === 'reroll') this.shopAt = Date.now();
    if (this.quality === 'minimal' && events.some(e => e.type === 'merge')) this.host.stage.feedback.play('merge', true);
    if (this.quality !== 'minimal') this.uiMotion.start(events, s => this.locate(s), i => this.shopPoints.get(i) ?? null, Date.now());
    if (this.drag?.phase === 'submitting') this.drag = null;
  }

  private dragHandlers(item: AutoChessOwnedUnit | AutoChessShopSlot): Pick<import('../rendering/ui').HitRegion, 'onDragStart' | 'onDragMove' | 'onDrop' | 'onDragCancel'> {
    const initial = this.authoritativeMatch;
    const source = initial && ('id' in item ? ownedDragSource(initial, item) : shopDragSource(initial, item));
    return {
      onDragStart: (x, y) => {
        const m = this.authoritativeMatch;
        if (this.busy || !m || !source || !validDragSource(m, source)) return;
        const from = source.kind === 'owned' ? this.locate(source.position) : this.shopPoints.get(source.index);
        this.uiMotion.clear();
        this.selectedUnitId = null;
        this.drag = { source, x, y, phase: 'dragging', started: Date.now(), from: from ?? { x, y } };
      },
      onDragMove: (x, y) => {
        if (this.drag?.phase !== 'dragging') return;
        this.drag.x = x;
        this.drag.y = y;
      },
      onDrop: (x, y) => this.dropUnit(x, y),
      onDragCancel: () => { this.drag = null; },
    };
  }

  private dropTargetAt(x: number, y: number): PrepDropTarget | null {
    if (pointInRect(x, y, this.cancelDragRect)) return { location: 'cancel' };
    if (pointInRect(x, y, this.sellRect)) return { location: 'sell' };
    if (this.drag?.source.kind === 'shop' && this.shopDragRect &&
      pointInRect(x, y, this.shopDragRect)) return { location: 'cancel' };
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
    const drag = this.drag, match = this.authoritativeMatch;
    if (!drag || drag.phase !== 'dragging' || !match) return;
    drag.x = x;
    drag.y = y;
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

  private renderDrag(now: number): void {
    const drag = this.drag, match = this.authoritativeMatch;
    if (!drag || !match) return;
    const { source } = drag;
    const ctx = this.host.stage.ctx;
    let { x, y } = drag;
    if (drag.phase === 'returning') {
      const t = this.quality === 'minimal' ? 1 : easeOut((now - drag.started) / 180);
      const current = source.kind === 'owned'
        ? this.allOwnedUnits(match).find(unit => unit.id === source.position.id)
        : undefined;
      if (source.kind === 'owned' && !current) { this.drag = null; return; }
      const destination = (current ? this.locate(current) : null) ?? drag.from;
      x += (destination.x - x) * t;
      y += (destination.y - y) * t;
      if (t >= 1) { this.drag = null; return; }
    }
    if (drag.phase === 'dragging') {
      const cancel = this.cancelDragRect;
      const hover = pointInRect(drag.x, drag.y, cancel);
      fillRoundRect(ctx, cancel.x, cancel.y, cancel.w, cancel.h, 12, hover ? '#424269' : PALETTE.bgCard);
      strokeRoundRect(ctx, cancel.x, cancel.y, cancel.w, cancel.h, 12, hover ? PALETTE.gold : PALETTE.borderBright, 2);
      drawClippedText(ctx, '撤回拖拽', cancel.x + cancel.w / 2, cancel.y + cancel.h / 2,
        cancel.w - 24, PALETTE.textMain, '700 17px sans-serif', 'center', 'middle');
    }
    if (drag.phase === 'dragging' && source.kind === 'owned') {
      const refund = source.star === 1 ? source.cost : Math.max(source.cost, Math.round(source.cost * 3 ** (source.star - 1) * 0.7));
      const rect = this.sellRect;
      const hover = pointInRect(drag.x, drag.y, rect);
      fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12, hover ? '#672a43' : '#341e35');
      strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12, PALETTE.rose, 2);
      drawClippedText(ctx, '出售 ' + source.name + ' · 返还 ' + refund + 'G · 松手确认',
        rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w - 60, PALETTE.rose, '700 22px sans-serif', 'center', 'middle');
    }
    drawEmblemBadge(ctx, x, y - 15, this.quality === 'minimal' ? 19 : 24,
      this.unitEmblem(source.serial), this.unitAccent(source.serial), PALETTE.gold, this.unitCustomImage(source.serial, 'Y', false, match));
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

  render(): void {
    const now = Date.now(); this.update(now);
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const m = this.authoritativeMatch;
    if (!m) return;

    ctx.fillStyle = PALETTE.bgDeep;
    ctx.fillRect(0, 0, 1280, 720);

    const padX = Math.max(16, stage.safeLeft);
    const rightX = 1280 - Math.max(16, stage.safeRight);

    this.renderTopHud(padX, rightX, m);
    this.renderLeftSidebar(padX, 66, 206, 456, m);
    this.renderCommandersStrip(rightX - 216, 66, 216, 456, m);
    this.renderBoardArea(padX + 216, 66, rightX - padX - 442, 456, m);
    this.renderBottomDock(padX, rightX, 532, 178, m);

    if (this.quality !== 'minimal') this.uiMotion.render(ctx, now,
      (serial, x, y, scale) => drawEmblemBadge(ctx, x, y, 18 * scale, this.unitEmblem(serial), this.unitAccent(serial), PALETTE.gold),
      () => { stage.feedback.play('merge', true);
        if (stage.feedback.settings.flash) { ctx.save(); ctx.globalAlpha = 0.1; ctx.fillStyle = '#ffe6ae'; ctx.fillRect(0, 0, 1280, 720); ctx.restore(); }
      });
    this.renderDrag(now);
    if (this.economyNotice && now - this.economyAt < 800) {
      ctx.save(); ctx.globalAlpha = 1 - clamp01((now - this.economyAt - 400) / 400);
      drawClippedText(ctx, this.economyNotice, 600, 57 - (now - this.economyAt) / 70, 300, PALETTE.gold, '700 16px sans-serif', 'center', 'middle'); ctx.restore();
    }
    if (m.motion_protocol !== 1) drawClippedText(ctx, '服务器兼容模式 · 部分动效需更新后端', 1100, 708, 310, PALETTE.textMuted, '10px sans-serif', 'center', 'middle');
    if (m.phase === 'combat' && this.playback.stalled) drawClippedText(ctx, '同步战况中…', 640, 510, 260, PALETTE.textMuted, '12px sans-serif', 'center', 'middle');
    if (this.quality !== 'minimal' && now - this.phaseAt < 650 && m.phase === 'combat') {
      ctx.save(); ctx.globalAlpha = Math.sin(clamp01((now - this.phaseAt) / 650) * Math.PI);
      fillRoundRect(ctx, 375, 260, 530, 70, 12, '#272042');
      drawClippedText(ctx, `第 ${m.round_num} 回合 · 星序开战`, 640, 295, 480, PALETTE.gold, '700 24px sans-serif', 'center', 'middle'); ctx.restore();
    }
    // Overlays
    ctx.save();
    if (this.quality !== 'minimal') ctx.globalAlpha = easeOut((now - this.phaseAt) / 180);
    if (m.phase === 'prep' && m.player.pending_augments && m.player.pending_augments.length > 0) {
      this.renderAugmentModal(m);
    } else if (m.phase === 'round_result' && m.last_round_report && !this.hideRoundResult && !this.playback.settling) {
      this.renderRoundResultModal(m);
    } else if (m.phase === 'finished' && !this.playback.settling) {
      this.renderFinishedModal(m);
    }
    ctx.restore();
    stage.menuFeedback = true;
    this.wikiModal.render(stage, this.host.getCatalog(m.ruleset));
    stage.menuFeedback = false;
    if (import.meta.env.DEV) drawClippedText(ctx,
      `帧 ${this.playback.playedSeq}/${this.playback.receivedSeq} · 队列 ${this.playback.pending} · 追赶 ${this.playback.catchups} · 粒子 ${this.vfx.particles.active} · 声道 ${stage.feedback.mixer.voices}`,
      70, 708, 1100, PALETTE.textMuted, '10px sans-serif');
  }

  private renderTopHud(padX: number, rightX: number, m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    fillRoundRect(ctx, 0, 0, 1280, 58, 0, 'rgba(18, 23, 44, 0.96)');
    ctx.fillStyle = PALETTE.border;
    ctx.fillRect(0, 57, 1280, 1);

    drawButton(stage, ctx, { x: padX, y: 11, w: 84, h: 36 }, '← 大厅', () => {
      this.host.backToLobby();
    }, { fontSize: 13 });

    const modeLabel =
      m.mode === 'pve12'
        ? 'PvE 12关'
        : m.mode === 'ranked'
          ? '8人排位'
          : m.mode === 'pvp_room'
            ? `联机房 ${this.room?.code || ''}`
            : m.ruleset === 'half_hs' ? '4人演习' : '4人标准';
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

    const rulesetPrefix = m.ruleset === 'half_hs' ? '半变身 · ' : '';
    drawPill(ctx, padX + 90, 15, 138, 28, 'rgba(156,134,236,0.16)', PALETTE.violet, `${rulesetPrefix}${modeLabel} · R${m.round_num}`, PALETTE.textMain, 12);
    drawPill(
      ctx,
      padX + 234,
      15,
      92,
      28,
      urgentPhase ? 'rgba(241, 108, 141, 0.18)' : 'rgba(92,225,208,0.12)',
      urgentPhase ? PALETTE.rose : PALETTE.cyan,
      phaseLabel,
      urgentPhase ? PALETTE.rose : PALETTE.cyan,
      12,
    );

    const isEliminated = this.isPlayerEliminated(m);
    const canPrepAct = m.phase === 'prep' && !isEliminated && !this.busy && !this.drag;

    let rx = stage.topbarRightEdge;
    if (m.phase !== 'finished') {
      rx -= 76;
      drawButton(stage, ctx, { x: rx, y: 11, w: 76, h: 36 }, '投降', () => {
        void (async () => {
          if (await confirmAction('确认投降', '确定放弃当前对局并直接结算排名吗？')) {
            await this.dispatchAction('surrender');
          }
        })();
      }, { fontSize: 13, border: PALETTE.rose, color: PALETTE.rose, disabled: isEliminated });
    }

    if (m.phase === 'prep') {
      rx -= 92;
      drawButton(stage, ctx, { x: rx, y: 11, w: 84, h: 36 }, '一键布阵', () => {
        void this.dispatchAction('auto_arrange', {}, true);
      }, { fontSize: 13, disabled: !canPrepAct || Boolean(m.lineup) || m.player.board.length === 0 });
    } else if (m.phase === 'combat') {
      if (!this.room) {
        rx -= 78;
        drawButton(stage, ctx, { x: rx, y: 11, w: 70, h: 36 }, '跳过', () => {
          void this.dispatchAction('resolve_combat', {}, true);
        }, { fontSize: 13, border: PALETTE.goldSoft, color: PALETTE.gold });
        rx -= 80;
        drawButton(stage, ctx, { x: rx, y: 11, w: 72, h: 36 }, `${this.combatSpeed}x 速度`, () => {
          this.combatSpeed = this.combatSpeed === 1 ? 2 : this.combatSpeed === 2 ? 4 : 1;
        }, { fontSize: 13, border: PALETTE.cyan, color: PALETTE.cyan });
      } else {
        const aliveHumans = (m.commanders || []).filter(c => c.is_human && !c.eliminated);
        const skippedCount = aliveHumans.filter(c => c.skip_combat).length;
        const mySkipped = Boolean(m.player.skip_combat);
        const skipLabel = mySkipped
          ? `已跳过 ${skippedCount}/${Math.max(1, aliveHumans.length)}`
          : skippedCount > 0
            ? `跳过 (${skippedCount}/${Math.max(1, aliveHumans.length)})`
            : '跳过战斗';
        rx -= 120;
        drawButton(stage, ctx, { x: rx, y: 11, w: 112, h: 36 }, skipLabel, () => {
          void this.dispatchAction('skip_combat', { skip: !mySkipped }, true);
        }, {
          fontSize: 12,
          bg: mySkipped ? '#2d365a' : PALETTE.bgCard,
          border: mySkipped ? PALETTE.borderBright : PALETTE.goldSoft,
          color: mySkipped ? PALETTE.textSub : PALETTE.gold,
          disabled: isEliminated,
        });
      }
    }

    const p = m.player;
    const statsText = `HP ${p.hp}/${p.max_hp} · ${p.gold}G · Lv.${p.level}(${p.xp}/${p.xp_to_next}) · 人口 ${p.board.length}/${p.max_pop} · 连胜${p.streak}`;
    const statsX = padX + 336;
    const statsMaxW = Math.max(120, rx - statsX - 12);
    drawClippedText(ctx, statsText, statsX, 29, statsMaxW, PALETTE.gold, '700 13px "PingFang SC", sans-serif');
    void rightX;
  }

  private renderLeftSidebar(x: number, y: number, w: number, h: number, m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;

    fillRoundRect(ctx, x, y, w, h, 12, PALETTE.bgPanel);
    strokeRoundRect(ctx, x, y, w, h, 12, PALETTE.border, 1.2);
    if (this.quality !== 'minimal' && Date.now() - this.synergyAt < 650) {
      ctx.save(); ctx.globalAlpha = 1 - (Date.now() - this.synergyAt) / 650;
      strokeRoundRect(ctx, x + 2, y + 2, w - 4, 170, 12, PALETTE.gold, 2); ctx.restore();
    }
    drawClippedText(ctx, '当前羁绊', x + 14, y + 22, w - 28, PALETTE.textMain, '700 15px "PingFang SC", sans-serif');

    const synergies = m.lineup?.synergies ?? m.player.synergies ?? [];
    const maxSynergyRows = 6;
    if (synergies.length === 0) {
      drawClippedText(ctx, m.lineup ? '当前阵容暂无羁绊' : '上阵棋子激活羁绊',
        x + 14, y + 54, w - 28, PALETTE.textMuted, '12px "PingFang SC", sans-serif');
    } else {
      synergies.slice(0, maxSynergyRows).forEach((s, idx) => {
        const sy = y + 40 + idx * 36;
        const active = Boolean(s.active_tier);
        fillRoundRect(ctx, x + 10, sy, w - 20, 30, 8, active ? 'rgba(244,200,106,0.14)' : PALETTE.bgCard);
        strokeRoundRect(ctx, x + 10, sy, w - 20, 30, 8, active ? PALETTE.goldSoft : PALETTE.border, 1);
        drawClippedText(
          ctx,
          `${s.name} ${s.count}${s.next_tier ? `/${s.next_tier}` : ''}`,
          x + 18,
          sy + 15,
          w - 36,
          active ? PALETTE.gold : PALETTE.textSub,
          '700 12px "PingFang SC", sans-serif',
        );
      });
    }

    // Selected unit inspector card at bottom of left sidebar
    const sel = this.selectedOwnedUnit(m);
    const cardY = y + h - 186;
    fillRoundRect(ctx, x + 10, cardY, w - 20, 176, 10, PALETTE.bgCard);
    strokeRoundRect(ctx, x + 10, cardY, w - 20, 176, 10, sel ? costColor(sel.cost) : PALETTE.border, 1.2);

    if (!sel) {
      drawWrappedText(
        ctx,
        m.lineup ? '点击排行切换视角，切回自己后可调整站位。' : '操作提示：\n• 点备战/棋盘棋子选中\n• 点蓝色部署格上阵\n• 点另一棋子互换位置',
        x + 20,
        cardY + 18,
        w - 40,
        22,
        PALETTE.textSub,
        '12px "PingFang SC", sans-serif',
        5,
      );
      return;
    }

    drawClippedText(ctx, `${sel.name} ${'★'.repeat(sel.star)}`, x + 20, cardY + 22, w - 92, costColor(sel.cost), '700 15px "PingFang SC", sans-serif');
    drawButton(stage, ctx, { x: x + w - 66, y: cardY + 10, w: 48, h: 24 }, '详情', () => {
      this.wikiModal.open('units', sel.serial);
    }, { fontSize: 11, border: PALETTE.cyan, color: PALETTE.cyan, radius: 6 });
    drawClippedText(
      ctx,
      `${AUTOCHESS_ROLE_LABELS[sel.role] || sel.role} · ${sel.traits.join('/')} · 射程${sel.range}`,
      x + 20,
      cardY + 44,
      w - 40,
      PALETTE.textSub,
      '12px "PingFang SC", sans-serif',
    );
    drawClippedText(
      ctx,
      `位置：${sel.location === 'board' ? sel.coord : `备战席#${(sel.bench_idx ?? 0) + 1}`}`,
      x + 20,
      cardY + 66,
      w - 40,
      PALETTE.textMuted,
      '12px "PingFang SC", sans-serif',
    );

    const isEliminated = this.isPlayerEliminated(m);
    const canPrepAct = m.phase === 'prep' && !isEliminated && !this.busy && !this.drag;
    const benchCap = m.player.bench_capacity ?? 6;
    const benchFull = m.player.bench.length >= benchCap;

    const stanceLabel = STANCE_LABELS[sel.stance] || sel.stance;
    drawButton(stage, ctx, { x: x + 18, y: cardY + 84, w: w - 36, h: 36 }, `姿态：${stanceLabel} (切换)`, () => {
      const nextStance = STANCE_ORDER[(STANCE_ORDER.indexOf(sel.stance) + 1) % STANCE_ORDER.length];
      void this.dispatchAction('set_stance', { unit_id: sel.id, stance: nextStance }, true);
    }, { fontSize: 12, disabled: !canPrepAct });

    if (sel.location === 'board') {
      drawButton(stage, ctx, { x: x + 18, y: cardY + 128, w: (w - 42) / 2, h: 36 }, benchFull ? '备战已满' : '撤回席', () => {
        const uid = sel.id;
        this.selectedUnitId = null;
        void this.dispatchAction('recall', { unit_id: uid }, true);
      }, { fontSize: 12, disabled: !canPrepAct || benchFull });
      drawButton(stage, ctx, { x: x + 24 + (w - 42) / 2, y: cardY + 128, w: (w - 42) / 2, h: 36 }, '出售', () => {
        const uid = sel.id;
        this.selectedUnitId = null;
        void this.dispatchAction('sell', { unit_id: uid }, true);
      }, { fontSize: 12, border: PALETTE.rose, color: PALETTE.rose, disabled: !canPrepAct });
    } else {
      drawButton(stage, ctx, { x: x + 18, y: cardY + 128, w: w - 36, h: 36 }, '出售该棋子', () => {
        const uid = sel.id;
        this.selectedUnitId = null;
        void this.dispatchAction('sell', { unit_id: uid }, true);
      }, { fontSize: 12, border: PALETTE.rose, color: PALETTE.rose, disabled: !canPrepAct });
    }
  }

  private renderCommandersStrip(x: number, y: number, w: number, h: number, m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;

    fillRoundRect(ctx, x, y, w, h, 12, PALETTE.bgPanel);
    strokeRoundRect(ctx, x, y, w, h, 12, PALETTE.border, 1.2);
    drawClippedText(
      ctx,
      this.room ? '玩家排行 (点击观战)' : '指挥官排行 (点击查看 / 观战)',
      x + 14,
      y + 22,
      w - 28,
      PALETTE.textMain,
      '700 14px "PingFang SC", sans-serif',
    );

    const list = m.commanders || [];
    const maxRows = Math.min(8, list.length);
    const rowH = Math.min(48, Math.floor((h - 46) / Math.max(1, maxRows)) - 4);

    for (let i = 0; i < maxRows; i += 1) {
      const c = list[i];
      const ry = y + 38 + i * (rowH + 4);
      const isMe = c.id === m.player.id;
      const isSpectating = m.watching_cid === c.id;
      fillRoundRect(
        ctx,
        x + 10,
        ry,
        w - 20,
        rowH,
        8,
        isSpectating ? '#2b244e' : isMe ? '#1f2b48' : PALETTE.bgCard,
      );
      strokeRoundRect(
        ctx,
        x + 10,
        ry,
        w - 20,
        rowH,
        8,
        c.eliminated ? '#292c3e' : isSpectating ? PALETTE.gold : isMe ? PALETTE.cyan : PALETTE.border,
        1.1,
      );

      const labelColor = c.eliminated ? PALETTE.textMuted : isMe ? PALETTE.cyan : PALETTE.textMain;
      drawClippedText(
        ctx,
        `${c.name}${c.is_human && !isMe ? ' [人]' : ''}`,
        x + 18,
        ry + rowH * 0.34,
        w - 86,
        labelColor,
        '700 12px "PingFang SC", sans-serif',
      );
      drawClippedText(
        ctx,
        c.eliminated ? `#${c.placement || '-'}` : `${c.hp}HP`,
        x + w - 18,
        ry + rowH * 0.34,
        62,
        c.eliminated ? PALETTE.rose : PALETTE.emerald,
        '700 12px sans-serif',
        'right',
        'middle',
      );
      drawProgressBar(
        ctx,
        x + 18,
        ry + rowH - 10,
        w - 36,
        4,
        c.hp / Math.max(1, c.max_hp),
        '#111629',
        c.eliminated ? '#444b66' : isMe ? PALETTE.cyan : PALETTE.emerald,
        2,
      );

      if (m.phase !== 'finished' && (!c.eliminated || isMe)) {
        stage.addHitRegion({
          x: x + 10,
          y: ry,
          w: w - 20,
          h: rowH,
          onTap: () => this.selectSpectate(c.id),
        });
      }
    }

    if (m.pve_wave && m.phase !== 'finished') {
      const wave = m.pve_wave;
      drawButton(stage, ctx, { x: x + 10, y: y + 40 + maxRows * (rowH + 4), w: w - 20, h: 40 },
        wave.name, () => this.selectSpectate(wave.id), {
          fontSize: 12, border: m.watching_cid === wave.id ? PALETTE.gold : PALETTE.border,
        });
    }
  }

  private renderBoardArea(x: number, y: number, w: number, h: number, m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;

    fillRoundRect(ctx, x, y, w, h, 14, PALETTE.bgPanel);
    strokeRoundRect(ctx, x, y, w, h, 14, PALETTE.border, 1.2);

    const frames = m.combat_frames || [];
    const activeFrame = m.phase === 'prep' ? null : this.playback.frame;
    const combatSnap = m.phase !== 'prep' ? this.playback.snapshot ?? activeFrame?.snapshot ?? null : null;
    const scouting = Boolean(m.lineup);
    const displayBoard = m.lineup?.board ?? m.player.board;
    const canEditBoard = m.phase === 'prep' && !scouting;

    const cols = combatSnap?.width || m.map.width;
    const rows = combatSnap?.height || m.map.height;
    const terrain = combatSnap?.terrain || m.map.terrain || {};
    const deployColsY = m.map.deploy_cols?.Y || [];

    const bannerH = 32;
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
        : scouting
          ? '当前上阵阵容'
          : `${m.arena_name} · ${this.selectedUnitId ? '点击己方蓝色格部署或点击棋子换位' : '点击棋子选中并调整站位'}`;
    if (m.lineup) {
      drawClippedText(ctx, `${m.lineup.name} · ${bannerText}`, x + 14, y + 18, w - 118, PALETTE.textSub, '600 13px "PingFang SC", sans-serif');
      drawButton(stage, ctx, { x: x + w - 98, y: y + 6, w: 84, h: 24 }, '切回自己',
        () => this.selectSpectate(m.player.id), { fontSize: 11 });
    } else {
      drawClippedText(ctx, bannerText, x + w / 2, y + 18, w - 32, PALETTE.textSub, '600 13px "PingFang SC", sans-serif', 'center', 'middle');
    }

    const boardUnitByCoord = new Map<string, AutoChessOwnedUnit>();
    if (canEditBoard) {
      for (const u of displayBoard) {
        if (u.coord) boardUnitByCoord.set(u.coord, u);
      }
    }

    const cacheKey = JSON.stringify([gx, gy, cols, rows, cellSize, terrain, deployColsY, canEditBoard, stage.canvas.width, stage.canvas.height]);
    if (this.boardCache?.key !== cacheKey) {
      const canvas = wx.createCanvas(); canvas.width = 1280; canvas.height = 720;
      const cacheCtx = canvas.getContext('2d');
      if (cacheCtx) {
        const ctx = cacheCtx;
    for (let r = 0; r < rows; r += 1) {
      drawClippedText(ctx, String(r + 1), gx - 14, gy + r * cellSize + cellSize / 2, 16, PALETTE.textMuted, '600 11px sans-serif', 'center', 'middle');
      for (let c = 0; c < cols; c += 1) {
        if (r === 0) {
          drawClippedText(ctx, String.fromCharCode(65 + c), gx + c * cellSize + cellSize / 2, gy - 12, 18, PALETTE.textMuted, '600 11px sans-serif', 'center', 'middle');
        }
        const coord = formatCoord(c, r);
        const cx = gx + c * cellSize;
        const cy = gy + r * cellSize;
        const terr = terrain[coord];
        const isDeployY = canEditBoard && deployColsY.includes(c);

        let fill = (c + r) % 2 === 0 ? '#181e36' : '#14192e';
        if (terr === 'wall') fill = '#2e344d';
        else if (terr === 'cover') fill = '#1e3847';
        else if (terr === 'leyline') fill = '#2f2352';
        else if (isDeployY) fill = (c + r) % 2 === 0 ? '#1d2849' : '#192341';

        ctx.fillStyle = fill;
        ctx.fillRect(cx + 1, cy + 1, cellSize - 2, cellSize - 2);
        ctx.strokeStyle = isDeployY ? '#384c82' : '#262e4d';
        ctx.lineWidth = 1;
        ctx.strokeRect(cx + 1, cy + 1, cellSize - 2, cellSize - 2);

        if (terr) {
          const terrTag = terr === 'wall' ? '墙' : terr === 'cover' ? '掩' : '脉';
          drawClippedText(ctx, terrTag, cx + cellSize - 8, cy + 10, 14, 'rgba(255,255,255,0.28)', '600 10px sans-serif', 'center', 'middle');
        }


      }
    }

        this.boardCache = { key: cacheKey, canvas };
      }
    }
    if (this.boardCache) ctx.drawImage(this.boardCache.canvas, 0, 0);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const coord = formatCoord(c, r), cx = gx + c * cellSize, cy = gy + r * cellSize;
      const unit = boardUnitByCoord.get(coord);
      if (canEditBoard) stage.addHitRegion({ x: cx, y: cy, w: cellSize, h: cellSize, onTap: () => this.handleTapBoardCell(coord, unit) });
      if (canEditBoard && this.drag?.phase === 'dragging' &&
        'action' in prepDrop(m, this.drag.source, { location: 'board', coord })) {
        const hover = this.dropTargetAt(this.drag.x, this.drag.y);
        const hovering = hover?.location === 'board' && hover.coord === coord;
        strokeRoundRect(ctx, cx + 2, cy + 2, cellSize - 4, cellSize - 4, 3, hovering ? PALETTE.gold : '#487886', hovering ? 2.5 : 1);
      }
      if (terrain[coord] === 'leyline' && this.quality === 'standard') {
        ctx.save(); ctx.globalAlpha = 0.12 + (Math.sin(Date.now() / 700) + 1) * 0.08;
        ctx.strokeStyle = PALETTE.violet; ctx.beginPath(); ctx.arc(cx + cellSize / 2, cy + cellSize / 2, cellSize * 0.3, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
    }

    const cellCenter = (coord: string) => {
      const [c, r] = parseCoord(coord);
      if (c < 0 || r < 0 || c >= cols || r >= rows) return null;
      return {
        x: gx + c * cellSize + cellSize / 2,
        y: gy + r * cellSize + cellSize / 2,
      };
    };

    ctx.save(); ctx.beginPath(); ctx.rect(gx, gy, gridW, gridH); ctx.clip();
    const p = this.playback.progress;
    ctx.translate(this.motion.shake(this.motion.time, this.host.stage.feedback.settings, this.quality), 0);
    if (m.phase === 'combat') this.vfx.renderAnchors(ctx, cellCenter, combatSnap, activeFrame, p);
    // Draw units
    if (combatSnap) {
      this.renderCombatUnits(ctx, combatSnap.units, cellCenter, cellSize, m);
    } else {
      for (const u of displayBoard) {
        if (!u.coord) continue;
        const center = cellCenter(u.coord);
        if (!center) continue;
        if (canEditBoard) stage.addHitRegion({ x: center.x - cellSize / 2, y: center.y - cellSize / 2, w: cellSize, h: cellSize,
          onTap: () => this.handleTapUnit(u), ...this.dragHandlers(u) });
        if (this.isDraggedUnit(u.id) || (this.quality !== 'minimal' && this.uiMotion.hidden(u.id, Date.now()))) continue;
        const sel = !scouting && this.selectedUnitId === u.id;
        const radius = Math.max(14, Math.floor(cellSize * 0.33));
        const accent = this.unitAccent(u.serial);
        if (sel) {
          ctx.save();
          ctx.strokeStyle = PALETTE.gold;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(center.x, center.y, radius + 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        drawEmblemBadge(
          ctx,
          center.x,
          center.y - 3,
          radius,
          this.unitEmblem(u.serial),
          accent,
          PALETTE.cyan,
          this.unitCustomImage(u.serial, 'Y', scouting, m),
        );
        drawClippedText(ctx, '★'.repeat(u.star), center.x, center.y - radius - 6, cellSize, PALETTE.gold, '700 10px sans-serif', 'center', 'middle');
        drawClippedText(ctx, u.name, center.x, center.y + radius + 5, cellSize + 6, PALETTE.textMain, '600 11px "PingFang SC", sans-serif', 'center', 'middle');
      }
    }
    ctx.restore();
  }

  private renderCombatUnits(
    ctx: WxCanvasRenderingContext2D,
    units: AutoChessCombatUnit[],
    cellCenter: (coord: string) => { x: number; y: number } | null,
    cellSize: number,
    m: AutoChessMatchState,
  ): void {
    const radius = Math.max(13, Math.floor(cellSize * 0.31));
    const g = this.boardGeometry; if (!g) return;
    const labels: { pose: ReturnType<typeof unitPoses>[number]; center: Point }[] = [];
    for (const pose of unitPoses(this.playback.previous, this.playback.frame, this.playback.snapshot, this.playback.progress, this.quality === 'minimal')) {
      const u = pose.unit; if (pose.alpha <= 0) continue;
      const center = { x: g.gx + (pose.x + 0.5) * cellSize, y: g.gy + (pose.y + 0.5) * cellSize };
      labels.push({ pose, center });
      const teamColor = u.team === 'Y' ? PALETTE.cyan : PALETTE.rose;
      const accent = this.unitAccent(u.serial);

      ctx.save();
      ctx.globalAlpha = pose.alpha;
      ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.arc(center.x, center.y + pose.height * cellSize + radius * 0.7, radius * 0.7, 0, Math.PI * 2); ctx.fill();
      const deform = this.motion.deformation(u.uid, this.motion.time, this.quality);
      ctx.translate(center.x + deform.x, center.y + deform.y); ctx.scale(pose.scale * deform.sx, pose.scale * deform.sy); ctx.translate(-center.x, -center.y);
      drawEmblemBadge(
        ctx,
        center.x,
        center.y - 3,
        radius,
        this.unitEmblem(u.serial, u.is_summon),
        accent,
        teamColor,
        this.unitCustomImage(u.serial, u.team, true, m),
        u.is_summon,
      );
      if (pose.hit > 0) {
        ctx.fillStyle = '#ffffff'; ctx.globalAlpha = pose.hit * 0.55 * pose.alpha;
        ctx.beginPath(); ctx.arc(center.x, center.y - 3, radius, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    // All foreground skill shapes are below the tactical labels.
    this.vfx.render(ctx, cellCenter, this.playback.progress, this.playback.slotMs, this.quality, Date.now(), false);
    this.motion.render(ctx, cellCenter, cellSize, this.motion.time, this.host.stage.feedback.settings, this.quality);
    for (const { pose, center } of labels) {
      const u = pose.unit, barW = Math.max(26, cellSize * 0.72);
      ctx.save(); ctx.globalAlpha = pose.alpha;
      drawProgressBar(ctx, center.x - barW / 2, center.y + radius + 1, barW, 5, pose.lagHp / Math.max(1, u.max_hp), '#101424', '#f4dca1', 2);
      drawProgressBar(ctx, center.x - barW / 2, center.y + radius + 1, barW, 5, pose.hp / Math.max(1, u.max_hp), 'rgba(0,0,0,0)', u.team === 'Y' ? PALETTE.emerald : PALETTE.rose, 2);
      if (pose.shield > 0) drawProgressBar(ctx, center.x - barW / 2, center.y + radius + 7, barW, 3, Math.min(1, pose.shield / Math.max(1, u.max_hp)), '#101424', '#7cc8ff', 1.5);
      drawClippedText(ctx, u.name, center.x, center.y - radius - 7, cellSize + 8, PALETTE.textMain, '600 10px sans-serif', 'center', 'middle');
      ctx.restore();
    }
    this.vfx.renderInformation(ctx, cellCenter, this.playback.progress);
  }

  private renderBottomDock(padX: number, rightX: number, y: number, h: number, m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const totalW = rightX - padX;
    const p = m.player;

    fillRoundRect(ctx, padX, y, totalW, h, 12, PALETTE.bgPanel);
    strokeRoundRect(ctx, padX, y, totalW, h, 12, PALETTE.border, 1.2);

    // Top row inside dock: Bench slots
    const benchCap = p.bench_capacity ?? 6;
    const benchCount = Math.max(8, benchCap);
    const benchAreaW = totalW - 240;
    const slotGap = 8;
    const slotW = Math.floor((benchAreaW - (benchCount - 1) * slotGap) / benchCount);
    const slotH = 54;
    const bx0 = padX + 14;
    const by0 = y + 10;

    this.benchRects.clear();
    for (let i = 0; i < benchCount; i += 1) {
      const locked = i >= benchCap;
      const unit = locked ? undefined : p.bench.find(u => u.bench_idx === i);
      const sx = bx0 + i * (slotW + slotGap);
      if (!locked) this.benchRects.set(i, { x: sx, y: by0, w: slotW, h: slotH });
      const selected = Boolean(unit && this.selectedUnitId === unit.id);
      fillRoundRect(ctx, sx, by0, slotW, slotH, 8, locked ? '#151722' : unit ? PALETTE.bgCard : '#12172b');
      strokeRoundRect(
        ctx,
        sx,
        by0,
        slotW,
        slotH,
        8,
        locked ? '#292c3a' : selected ? PALETTE.gold : unit ? costColor(unit.cost) : '#252e4c',
        selected ? 2 : 1.1,
      );
      if (!locked && this.drag?.phase === 'dragging' &&
        'action' in prepDrop(m, this.drag.source, { location: 'bench', bench_idx: i })) strokeRoundRect(ctx, sx + 2, by0 + 2, slotW - 4, slotH - 4, 7,
        this.drag.x >= sx && this.drag.x < sx + slotW && this.drag.y >= by0 && this.drag.y < by0 + slotH ? PALETTE.gold : PALETTE.cyan, 1.7);
      if (unit) {
        stage.addHitRegion({ x: sx, y: by0, w: slotW, h: slotH, onTap: () => this.handleTapUnit(unit), ...this.dragHandlers(unit) });
        if (this.isDraggedUnit(unit.id) || (this.quality !== 'minimal' && this.uiMotion.hidden(unit.id, Date.now()))) continue;
        drawEmblemBadge(
          ctx,
          sx + 22,
          by0 + slotH / 2,
          15,
          this.unitEmblem(unit.serial),
          this.unitAccent(unit.serial),
          undefined,
          this.unitCustomImage(unit.serial, 'Y', false, m),
        );
        drawClippedText(ctx, unit.name, sx + 42, by0 + 18, slotW - 48, PALETTE.textMain, '700 12px "PingFang SC", sans-serif');
        drawClippedText(ctx, `${'★'.repeat(unit.star)} ${unit.cost}G`, sx + 42, by0 + 38, slotW - 48, PALETTE.gold, '600 11px sans-serif');
      } else {
        drawClippedText(ctx, locked ? '未解锁' : `席${i + 1}`, sx + slotW / 2, by0 + slotH / 2, slotW - 8,
          locked ? PALETTE.textMuted : '#3d476c', '11px sans-serif', 'center', 'middle');
      }
    }

    // Top right of dock: Primary Combat / Ready button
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
      drawButton(stage, ctx, { x: readyBtnX, y: by0, w: 196, h: slotH }, label, () => {
        void this.dispatchAction('ready_combat', this.room ? { ready: !p.ready } : {}, true);
      }, {
        bg: p.ready ? '#2d365a' : '#1b644a',
        border: p.ready ? PALETTE.borderBright : PALETTE.emerald,
        fontSize: 16,
        disabled: isEliminated || hasPendingAugments,
      });
    } else if (m.phase === 'round_result') {
      const nextLabel = isEliminated
        ? '已淘汰观战中'
        : this.room
          ? p.next_ready
            ? '已就绪 (取消)'
            : '准备下一回合'
          : '进入下一回合';
      drawButton(stage, ctx, { x: readyBtnX, y: by0, w: 196, h: slotH }, nextLabel, () => {
        void this.dispatchAction('ready_next', this.room ? { ready: !p.next_ready } : {}, true);
      }, {
        bg: p.next_ready ? '#2d365a' : PALETTE.violetDark,
        border: p.next_ready ? PALETTE.borderBright : PALETTE.gold,
        fontSize: 15,
        disabled: isEliminated,
      });
    } else {
      const combatWaitLabel =
        m.phase === 'combat'
          ? this.room && m.player.skip_combat
            ? '已跳过 · 等待结算'
            : '战斗演算中…'
          : '已结束';
      drawButton(stage, ctx, { x: readyBtnX, y: by0, w: 196, h: slotH }, combatWaitLabel, () => {}, {
        disabled: true,
        fontSize: 14,
      });
    }

    // Bottom row: Economy buttons + 5 Shop Cards
    const ctrlX = padX + 14;
    const shopY = y + 74;
    const ctrlH = 92;

    const xpMaxed = p.xp_to_next <= 0;
    const xpNoGold = !xpMaxed && p.gold < 4;
    const buyXpDisabled = !canPrepAct || xpMaxed || xpNoGold;
    drawButton(stage, ctx, { x: ctrlX, y: shopY, w: 126, h: 42 }, xpMaxed ? '已达满级' : '升级 +4XP', () => {
      void this.dispatchAction('buy_xp', {}, true);
    }, {
      sublabel: xpMaxed ? '满级' : xpNoGold && canPrepAct ? '4 金币 · 不足' : '4 金币',
      sublabelColor: xpNoGold && canPrepAct ? '#c8647e' : undefined,
      fontSize: 13,
      disabled: buyXpDisabled,
    });

    const hasFreeReroll = p.free_rerolls > 0;
    const rerollNoGold = !hasFreeReroll && p.gold < 2;
    const rerollDisabled = !canPrepAct || rerollNoGold;
    const rerollLabel = hasFreeReroll ? `刷新 (免费${p.free_rerolls})` : '刷新商店';
    drawButton(stage, ctx, { x: ctrlX, y: shopY + 48, w: 126, h: 44 }, rerollLabel, () => {
      void this.dispatchAction('reroll', {}, true);
    }, {
      sublabel: hasFreeReroll ? '0 金币' : rerollNoGold && canPrepAct ? '2 金币 · 不足' : '2 金币',
      sublabelColor: rerollNoGold && canPrepAct ? '#c8647e' : undefined,
      fontSize: 13,
      disabled: rerollDisabled,
    });

    drawButton(stage, ctx, { x: ctrlX + 134, y: shopY, w: 72, h: 92 }, p.shop_locked ? '已锁定' : '锁定', () => {
      void this.dispatchAction('lock_shop', {}, true);
    }, {
      sublabel: '商店',
      fontSize: 13,
      bg: p.shop_locked ? '#3c2e1c' : PALETTE.bgCard,
      border: p.shop_locked ? PALETTE.gold : PALETTE.borderBright,
      disabled: !canPrepAct,
    });

    const shopStartX = ctrlX + 216;
    const shopTotalW = rightX - 14 - shopStartX;
    const cardGap = 10;
    const cardW = Math.floor((shopTotalW - 4 * cardGap) / 5);

    const benchFull = p.bench.length >= benchCap;
    const boardFull = p.board.length >= p.max_pop;
    const ownedAll = this.allOwnedUnits(m);

    this.shopDragRect = { x: ctrlX, y: shopY, w: rightX - 14 - ctrlX, h: ctrlH };
    this.shopPoints.clear();
    for (let i = 0; i < 5; i += 1) {
      const slot = p.shop[i];
      const cx = shopStartX + i * (cardW + cardGap);
      this.shopPoints.set(i, { x: cx + cardW / 2, y: shopY + ctrlH / 2 });
      ctx.save();
      if (this.quality !== 'minimal' && this.shopAt) ctx.globalAlpha = clamp01((Date.now() - this.shopAt - i * 35) / 150);
      if (!slot || slot.bought) {
        fillRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, '#12172b');
        strokeRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, '#232b47', 1);
        drawClippedText(ctx, slot?.bought ? '已购入' : '空槽', cx + cardW / 2, shopY + ctrlH / 2, cardW - 12, '#434d73', '13px "PingFang SC", sans-serif', 'center', 'middle');
        ctx.restore(); continue;
      }

      const cantAfford = p.gold < slot.cost;
      const willMerge = ownedAll.filter(u => u.serial === slot.serial && u.star === 1).length >= 2;
      const noSpace = benchFull && boardFull && !willMerge;
      const cardDisabled = !canPrepAct || cantAfford || noSpace;

      const cColor = costColor(slot.cost);
      if (cardDisabled) {
        fillRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, '#121626');
        strokeRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, '#252c44', 1);

        ctx.save();
        ctx.globalAlpha = 0.4;
        drawEmblemBadge(
          ctx,
          cx + 26,
          shopY + 28,
          16,
          this.unitEmblem(slot.serial),
          this.unitAccent(slot.serial),
          undefined,
          this.unitCustomImage(slot.serial, 'Y', false, m),
        );
        drawClippedText(ctx, slot.name, cx + 50, shopY + 22, cardW - 92, PALETTE.textMuted, '700 14px "PingFang SC", sans-serif');
        drawClippedText(ctx, slot.traits.join(' · '), cx + 12, shopY + 54, cardW - 24, PALETTE.textMuted, '12px "PingFang SC", sans-serif');
        ctx.restore();

        drawClippedText(
          ctx,
          `${slot.cost}G`,
          cx + cardW - 12,
          shopY + 22,
          42,
          canPrepAct && cantAfford ? '#d96480' : '#5b6482',
          '700 14px sans-serif',
          'right',
          'middle',
        );

        let bottomText: string;
        let bottomColor: string;
        if (canPrepAct && cantAfford) {
          bottomText = slot.hint ? `金币不足 · ${slot.hint}` : '金币不足';
          bottomColor = '#c8647e';
        } else if (canPrepAct && noSpace) {
          bottomText = '席位已满';
          bottomColor = '#c98c3a';
        } else {
          bottomText = slot.hint ? `▲ ${slot.hint}` : AUTOCHESS_ROLE_LABELS[slot.role] || slot.role;
          bottomColor = '#4d5673';
        }
        drawClippedText(
          ctx,
          bottomText,
          cx + 12,
          shopY + 76,
          cardW - 24,
          bottomColor,
          '700 11px "PingFang SC", sans-serif',
        );
      } else {
        fillRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, PALETTE.bgCard);
        strokeRoundRect(ctx, cx, shopY, cardW, ctrlH, 10, slot.hint ? PALETTE.gold : cColor, slot.hint ? 2 : 1.3);
        if (willMerge && this.quality !== 'minimal') {
          ctx.save(); ctx.globalAlpha = 0.35 + (Math.sin(Date.now() / 220) + 1) * 0.25;
          strokeRoundRect(ctx, cx + 3, shopY + 3, cardW - 6, ctrlH - 6, 8, PALETTE.gold, 2); ctx.restore();
        }

        drawEmblemBadge(
          ctx,
          cx + 26,
          shopY + 28,
          16,
          this.unitEmblem(slot.serial),
          this.unitAccent(slot.serial),
          undefined,
          this.unitCustomImage(slot.serial, 'Y', false, m),
        );
        drawClippedText(ctx, slot.name, cx + 50, shopY + 22, cardW - 92, PALETTE.textMain, '700 14px "PingFang SC", sans-serif');
        drawClippedText(ctx, `${slot.cost}G`, cx + cardW - 12, shopY + 22, 42, PALETTE.gold, '700 14px sans-serif', 'right', 'middle');
        drawClippedText(ctx, slot.traits.join(' · '), cx + 12, shopY + 54, cardW - 24, PALETTE.textSub, '12px "PingFang SC", sans-serif');
        drawClippedText(
          ctx,
          slot.hint ? `▲ ${slot.hint}` : AUTOCHESS_ROLE_LABELS[slot.role] || slot.role,
          cx + 12,
          shopY + 76,
          cardW - 24,
          slot.hint ? PALETTE.gold : PALETTE.textMuted,
          '700 11px "PingFang SC", sans-serif',
        );

        stage.addHitRegion({
          x: cx,
          y: shopY,
          w: cardW,
          h: ctrlH,
          onTap: () => void this.dispatchAction('buy', { slot_index: slot.slot_index }, true),
          ...(shopDragSource(m, slot) ? this.dragHandlers(slot) : {}),
        });
      }
      ctx.restore();
    }
  }

  private renderAugmentModal(m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const choices = m.player.pending_augments || [];
    fillRoundRect(ctx, 0, 0, 1280, 720, 0, 'rgba(6, 8, 16, 0.8)');
    stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, onTap: () => {} });

    drawClippedText(ctx, '星序海克斯祝福 · 请选择一项强化', 640, 118, 600, PALETTE.gold, '700 24px "PingFang SC", sans-serif', 'center', 'middle');
    const leftSec = this.getPrepRemainingSec(m);
    if (leftSec !== null) {
      drawClippedText(
        ctx,
        `剩余 ${leftSec} 秒，超时自动选择第一项祝福并开战`,
        640,
        148,
        600,
        leftSec <= 5 ? PALETTE.rose : PALETTE.textSub,
        '600 13px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
    }

    const cardW = 300;
    const cardH = 340;
    const gap = 28;
    const startX = (1280 - (choices.length * cardW + (choices.length - 1) * gap)) / 2;

    choices.forEach((aug, idx) => {
      const cx = startX + idx * (cardW + gap);
      const cy = 174;
      fillRoundRect(ctx, cx, cy, cardW, cardH, 16, PALETTE.bgPanel);
      strokeRoundRect(ctx, cx, cy, cardW, cardH, 16, PALETTE.gold, 1.8);
      drawPill(ctx, cx + 22, cy + 24, 90, 26, 'rgba(244,200,106,0.16)', PALETTE.gold, aug.tier || '星序祝福', PALETTE.gold, 12);
      drawClippedText(ctx, aug.name, cx + 22, cy + 78, cardW - 44, PALETTE.textMain, '700 20px "PingFang SC", sans-serif');
      drawWrappedText(ctx, aug.desc || '', cx + 22, cy + 112, cardW - 44, 24, PALETTE.textSub, '14px "PingFang SC", sans-serif', 6);
      drawButton(stage, ctx, { x: cx + 22, y: cy + cardH - 64, w: cardW - 44, h: 44 }, '选择此祝福', () => {
        void this.dispatchAction('pick_augment', { augment_id: aug.id });
      }, { bg: PALETTE.violetDark, border: PALETTE.gold, fontSize: 15 });
    });
  }

  private renderRoundResultModal(m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const rep = m.last_round_report;
    if (!rep) return;

    fillRoundRect(ctx, 0, 0, 1280, 720, 0, 'rgba(6, 8, 16, 0.72)');
    stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, onTap: () => { this.hideRoundResult = true; } });

    const mw = 680;
    const mh = 430;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;
    fillRoundRect(ctx, mx, my, mw, mh, 16, PALETTE.bgPanel);
    strokeRoundRect(ctx, mx, my, mw, mh, 16, rep.won ? PALETTE.emerald : PALETTE.rose, 1.8);
    stage.addHitRegion({ x: mx, y: my, w: mw, h: mh, onTap: () => {} });

    drawClippedText(
      ctx,
      `第 ${rep.round} 回合 · ${rep.won ? '胜利！' : '惜败'}（vs ${rep.opponent_name}）`,
      mx + 26,
      my + 36,
      mw - 100,
      rep.won ? PALETTE.emerald : PALETTE.rose,
      '700 20px "PingFang SC", sans-serif',
    );
    const resultLeftSec = this.getRoundResultRemainingSec(m);
    const resultCountdownNote = resultLeftSec !== null ? ` · ${resultLeftSec}s 后自动进入下回合` : '';
    drawClippedText(
      ctx,
      `激战 ${rep.battle_rounds} 轮${rep.timeout ? '（超时判定）' : ''} · 指挥官 HP 扣减 ${rep.hp_damage}${resultCountdownNote}`,
      mx + 26,
      my + 68,
      mw - 52,
      resultLeftSec !== null && resultLeftSec <= 3 ? PALETTE.rose : PALETTE.textSub,
      '14px "PingFang SC", sans-serif',
    );

    if (rep.mvp) {
      fillRoundRect(ctx, mx + 26, my + 92, mw - 52, 46, 10, '#232b4c');
      drawClippedText(
        ctx,
        `本轮 MVP：${rep.mvp.name} — 伤害 ${rep.mvp.dmg_dealt} · 治疗 ${rep.mvp.heal_done} · 击杀 ${rep.mvp.kills}`,
        mx + 42,
        my + 115,
        mw - 84,
        PALETTE.gold,
        '700 14px "PingFang SC", sans-serif',
      );
    }

    const topRows = [...(rep.telemetry || [])]
      .sort((a, b) => b.dmg_dealt - a.dmg_dealt)
      .slice(0, 5);
    topRows.forEach((row, i) => {
      const ry = my + 150 + i * 36;
      fillRoundRect(ctx, mx + 26, ry, mw - 52, 30, 6, PALETTE.bgCard);
      const t = this.quality === 'minimal' ? 1 : easeOut((Date.now() - this.phaseAt - i * 45) / 500);
      fillRoundRect(ctx, mx + 26, ry, Math.max(2, (mw - 52) * row.dmg_dealt / Math.max(1, topRows[0]?.dmg_dealt ?? 1) * t), 30, 6, '#303557');
      drawClippedText(ctx, `${row.team === 'Y' ? '[己]' : '[敌]'} ${row.name}`, mx + 38, ry + 15, 220, row.team === 'Y' ? PALETTE.cyan : PALETTE.rose, '600 13px "PingFang SC", sans-serif');
      drawClippedText(ctx, `输出 ${row.dmg_dealt} · 承伤 ${row.dmg_taken} · 治疗 ${row.heal_done}`, mx + mw - 38, ry + 15, 340, PALETTE.textSub, '12px "PingFang SC", sans-serif', 'right', 'middle');
    });

    drawButton(stage, ctx, { x: mx + 26, y: my + mh - 64, w: 180, h: 42 }, '查看棋盘', () => {
      this.hideRoundResult = true;
    }, { fontSize: 14 });

    const nextLabel = this.room
      ? m.player.next_ready
        ? '已就绪 (等待他人)'
        : '准备下一回合'
      : '进入下一回合';
    drawButton(stage, ctx, { x: mx + mw - 236, y: my + mh - 64, w: 210, h: 42 }, nextLabel, () => {
      void this.dispatchAction('ready_next', this.room ? { ready: !m.player.next_ready } : {}, true);
    }, { bg: PALETTE.violetDark, border: PALETTE.gold, fontSize: 15 });
  }

  private renderFinishedModal(m: AutoChessMatchState): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    fillRoundRect(ctx, 0, 0, 1280, 720, 0, 'rgba(6, 8, 16, 0.8)');
    stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, onTap: () => {} });

    const mw = 620;
    const mh = 390;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;
    fillRoundRect(ctx, mx, my, mw, mh, 16, PALETTE.bgPanel);
    strokeRoundRect(ctx, mx, my, mw, mh, 16, PALETTE.gold, 2);

    const place = m.player.placement || (m.winner_id === m.player.id ? 1 : 4);
    const won = place === 1;
    drawClippedText(
      ctx,
      won ? '★ 星序夺魁 · 第 1 名！' : `对局结束 · 第 ${place} 名`,
      mx + mw / 2,
      my + 52,
      mw - 48,
      won ? PALETTE.gold : PALETTE.textMain,
      '700 26px "PingFang SC", sans-serif',
      'center',
      'middle',
    );
    drawClippedText(
      ctx,
      `总回合 R${m.round_num} · 剩余 HP ${m.player.hp}`,
      mx + mw / 2,
      my + 92,
      mw - 48,
      PALETTE.textSub,
      '15px "PingFang SC", sans-serif',
      'center',
      'middle',
    );

    const rs = m.ranked_settlement;
    if (rs) {
      const boxY = my + 124;
      fillRoundRect(ctx, mx + 36, boxY, mw - 72, 148, 12, PALETTE.bgCard);
      strokeRoundRect(ctx, mx + 36, boxY, mw - 72, 148, 12, tierColor(rs.new_rank.tier_id), 1.4);
      const deltaStr = rs.net_delta >= 0 ? `+${rs.net_delta}` : String(rs.net_delta);
      drawClippedText(ctx, `排位结算：${rs.new_rank.full_label} (${Math.round(rs.new_lp - rs.net_delta * (1 - (this.quality === 'minimal' ? 1 : easeOut((Date.now() - this.phaseAt) / 600))))} LP，${deltaStr})`, mx + 54, boxY + 34, mw - 108, tierColor(rs.new_rank.tier_id), '700 17px "PingFang SC", sans-serif');
      drawClippedText(ctx, `局外星币 +${rs.coins_earned}（当前 ${rs.coins_after}） · 保段卡 ${rs.shield_cards_after}`, mx + 54, boxY + 70, mw - 108, PALETTE.gold, '14px "PingFang SC", sans-serif');
      if (rs.shield_card_used) {
        drawClippedText(ctx, '已触发保段卡护盾！', mx + 54, boxY + 104, mw - 108, PALETTE.cyan, '700 13px "PingFang SC", sans-serif');
      } else if (rs.promoted) {
        drawClippedText(ctx, '恭喜晋升更高段位！', mx + 54, boxY + 104, mw - 108, PALETTE.emerald, '700 13px "PingFang SC", sans-serif');
      }
    }

    drawButton(stage, ctx, { x: mx + 150, y: my + mh - 74, w: mw - 300, h: 48 }, '返回星序大厅', () => {
      this.host.backToLobby();
    }, { bg: PALETTE.violetDark, border: PALETTE.gold, fontSize: 16 });
  }
}
