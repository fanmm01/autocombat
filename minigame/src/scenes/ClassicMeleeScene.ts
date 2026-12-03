import {
  classicCatalog,
  classicRequest as api,
  classicRequestId,
  getClassicProfile,
  type BattleEvent,
  type Character,
  type ClassicChoice,
  type ClassicProfile,
  type Effect,
} from '../net/classicApi';
import {
  controlMeleeLobbyRoom,
  createMeleeLobbyRoom,
  createSoloMeleeMatch,
  getMeleeBattleChoices,
  getMeleeBattleRoom,
  joinMeleeBattleRoom,
  joinMeleeLobbyRoom,
  listMeleeLobbyRooms,
  listSoloMeleeMatches,
  pollMeleeBattleRoom,
  pollMeleeLobbyRoom,
  resumeSoloMeleeMatch,
  type MeleeBattleMeta,
  type MeleeBattleRoom,
  type MeleeLobbyRoom,
  type MeleeLobbySummary,
  type MeleeTeamSummary,
} from '../net/classicMeleeApi';
import {
  MELEE_TEAM_VISUALS,
  meleeTeamIdsFor,
  placementMedalColor,
  placementMedalLabel,
  resolveMeleeTeamVisual,
} from '../rendering/meleePalette';
import { ClassicPlayback } from '../rendering/classicPlayback';
import { ClassicVfx, classicPoses, classifyClassicCueImpact } from '../rendering/classicVfx';
import { drawPortraitRounded, drawPortraitWithEmblem, portraitRegistry } from '../rendering/portraits';
import { UltimateCutinPlayer } from '../rendering/ultimateCutin';
import {
  classicBarWidth,
  classicSummonStackCount,
  classicUnitRadius,
  collapseClassicSummonPoses,
  drawSummonStackBadge,
  drawSummonStackRings,
  resolveSummonTokenVisual,
  traceHexagonPath,
} from '../rendering/summonDisplay';
import { MotionQuality, type Quality } from '../rendering/combatMotion';
import { ringHit, ringPage, ringPoints, type RingOption } from '../components/classicGesture';
import { signatureFor, type SkillVfx } from '@shared/classic/skillVfx';
import { pickRandomRoster } from '@shared/classic/randomSelection';
import { resolveClassicSkillDetail, stripEncyclopediaMarkup } from '@shared/encyclopedia/skillDetail';
import { renderSkillDetailView, wrapCanvasLines } from '../components/skillDetailView';
import { LongPoller } from '../net/poller';
import {
  PALETTE as P,
  THEME,
  Stage,
  confirmAction,
  drawButton,
  drawCircleButton,
  drawClippedText,
  drawEmblemBadge,
  drawGlassPanel,
  drawPill,
  drawProgressBar,
  fillRoundRect,
  hexToRgba,
  promptInput,
  resolveFontSize,
  resolveTacticalButton,
  resolveWheelAnchor,
  strokeRoundRect,
  type Circle,
  type Rect,
} from '../rendering/ui';
import { ApiError } from '../platform/wechat/transport';

type HubTab = 'solo' | 'rooms' | 'saves';
type ViewKind = 'hub' | 'lobby' | 'battle';
type OverlayKind = '' | 'log' | 'items' | 'targets' | 'wiki';
type Action = {
  command: string;
  target?: string;
  cake_item?: string;
  cake_source?: string;
  params?: Record<string, number | string>;
};
type Ring = {
  x: number;
  y: number;
  px: number;
  py: number;
  page: number;
  revision: number;
  options: RingOption<Action>[];
};

const REACTION_LABELS: Record<string, string> = { auto: '自动', dodge: '闪避', counter: '反击', block: '格挡' };

export interface ClassicMeleeHost {
  stage: Stage;
  backToClassic(): void;
  getBackLabel?(): string;
  getAccountId(): string | null;
  setShareMeleeRoomCode(code: string | null): void;
}

export class ClassicMeleeScene {
  private readonly host: ClassicMeleeHost;
  private profile: ClassicProfile | null = null;
  private catalog: Character[] = [];
  private soloSaves: MeleeBattleMeta[] = [];
  private lobbyList: MeleeLobbySummary[] = [];
  private lobby: MeleeLobbyRoom | null = null;
  private lobbyVersion = -1;
  private battle: MeleeBattleRoom | null = null;

  private view: ViewKind = 'hub';
  private hubTab: HubTab = 'solo';
  private overlay: OverlayKind = '';
  private teamCount: 3 | 5 = 3;
  private teamSize = 1;
  private sandbox = false;
  private editTeam = 'Y';
  private soloTeams: Record<string, string[]> = { Y: [], X: [], Z: [], W: [], V: [] };
  private lobbyEditSlot = '';

  private active = false;
  private foreground = true;
  private busy = false;
  private epoch = 0;
  private runToken = 0;
  private roomSession = 0;

  private inspected = '';
  private choices: ClassicChoice[] = [];
  private choicesRevision = -1;
  private choicesLoading = -1;
  private ring: Ring | null = null;
  private ringPage = 0;
  private ringKey = '';
  private cells: string[] = [];
  private logs: string[] = [];
  private readonly logRows = new Map<number, BattleEvent>();
  private optionActions: { label: string; action: Action }[] = [];
  private targetRevision = -1;
  private boardPoints = new Map<string, { x: number; y: number }>();

  private rosterOffset = 0;
  private listScroll = 0;
  private initiativeScroll = 0;
  private overlayScroll = 0;
  private skillPage = 0;
  private wikiSerial = '';
  private wikiSkillIndex: number | null = null;
  private wikiSkillScroll = 0;

  private readonly poller: LongPoller;
  private readonly playback = new ClassicPlayback();
  private readonly vfx = new ClassicVfx();
  private readonly cutin = new UltimateCutinPlayer();
  private readonly motionQuality = new MotionQuality();
  private quality: Quality = 'standard';
  private resultSounded = true;

  get animating(): boolean {
    return this.view === 'battle' && (this.playback.animating || this.cutin.hasActive);
  }

  constructor(host: ClassicMeleeHost) {
    this.host = host;
    this.poller = new LongPoller(
      () => this.poll(),
      err => {
        if (this.active && this.foreground) this.host.stage.showToast(err.message);
      },
    );
  }

  onEnter(initialLobbyCode?: string): void {
    this.active = true;
    this.epoch++;
    this.busy = false;
    this.view = 'hub';
    this.hubTab = initialLobbyCode ? 'rooms' : 'solo';
    this.overlay = '';
    this.lobby = null;
    this.lobbyVersion = -1;
    this.battle = null;
    this.roomSession++;
    this.playback.reset(null);
    this.vfx.clear();
    this.cutin.clear();
    this.motionQuality.reset();
    this.cancelGesture();
    this.host.setShareMeleeRoomCode(null);
    this.host.stage.feedback.setCombat(false);
    this.host.stage.bgm.setSceneContext('setup');
    void portraitRegistry.ensureSubpackage();

    void this.run(async () => {
      const epoch = this.epoch;
      const [profile, catalog, saves, rooms] = await Promise.all([
        getClassicProfile(),
        classicCatalog(),
        listSoloMeleeMatches().catch(() => ({ matches: [] })),
        listMeleeLobbyRooms().catch(() => ({ rooms: [] })),
      ]);
      if (epoch !== this.epoch || !this.active) return;
      this.profile = profile;
      this.catalog = catalog;
      portraitRegistry.preload(catalog.map(c => c.serial));
      this.soloSaves = saves.matches;
      this.lobbyList = rooms.rooms;
      if (!this.soloTeams.Y.length && profile.unlocked.length) {
        this.soloTeams.Y = [profile.unlocked[0]];
      }
      if (initialLobbyCode) {
        await this.joinLobbyByCode(initialLobbyCode);
      }
    });
  }

  onLeave(): void {
    this.active = false;
    this.epoch++;
    this.roomSession++;
    this.poller.stop();
    this.cancelGesture();
    this.playback.reset(null);
    this.vfx.clear();
    this.cutin.clear();
    this.host.setShareMeleeRoomCode(null);
    this.host.stage.feedback.setCombat(false);
    this.host.stage.cancelTouch();
  }

  setForeground(value: boolean): void {
    this.foreground = value;
    this.cancelGesture();
    this.host.stage.cancelTouch();
    this.poller.setForeground(value);
    if (value && this.view === 'battle' && this.battle) {
      this.choicesLoading = -1;
      this.choicesRevision = -1;
      void this.refreshBattleSnapshot();
    }
  }

  private cancelGesture(): void {
    this.ring = null;
    this.cells = [];
  }

  private async run(fn: () => Promise<void>): Promise<void> {
    if (this.busy || !this.active) return;
    this.busy = true;
    const token = ++this.runToken;
    const epoch = this.epoch;
    try {
      await fn();
    } catch (err) {
      if (epoch === this.epoch && token === this.runToken && this.foreground) {
        this.host.stage.showToast(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (epoch === this.epoch && token === this.runToken) this.busy = false;
    }
  }

  private character(serial: string): Character | undefined {
    return this.catalog.find(c => c.serial === serial);
  }

  private charName(serial: string): string {
    return this.character(serial)?.name ?? serial;
  }

  private maxTeamSizeFor(count: 3 | 5): number {
    return count === 3 ? 4 : 3;
  }

  private defaultMapSizeFor(count: 3 | 5): string {
    return count === 3 ? '12x12' : '14x14';
  }

  private sortedRoster(): Character[] {
    const unlocked = new Set(this.profile?.unlocked ?? []);
    return this.catalog
      .map((c, i) => ({ c, i, owned: unlocked.has(c.serial) ? 0 : 1 }))
      .sort((a, b) => a.owned - b.owned || a.i - b.i)
      .map(x => x.c);
  }

  private usableSoloSerials(tid: string): string[] {
    const unlocked = new Set(this.profile?.unlocked ?? []);
    const allowAll = this.sandbox || tid !== 'Y';
    return this.sortedRoster()
      .filter(c => allowAll || unlocked.has(c.serial))
      .map(c => c.serial);
  }

  private randomizeSoloTeam(tid: string): void {
    const pool = this.usableSoloSerials(tid);
    if (!pool.length) {
      this.host.stage.showToast('当前没有可选角色');
      return;
    }
    const picked = pickRandomRoster(pool, this.teamSize, { current: this.soloTeams[tid] ?? [] });
    this.soloTeams[tid] = picked;
    const vis = resolveMeleeTeamVisual(tid);
    const names = picked.map(s => this.charName(s)).join('、');
    if (pool.length < this.teamSize) {
      this.host.stage.showToast(`${vis.short}可选角色不足 ${this.teamSize} 人，已选全部 ${picked.length} 人：${names}`);
      return;
    }
    this.host.stage.showToast(`已为${vis.short}随机选取：${names}`);
  }

  private randomizeSoloAiTeams(): void {
    const all = this.catalog.map(c => c.serial);
    if (!all.length) return;
    const ids = meleeTeamIdsFor(this.teamCount).filter(t => t !== 'Y');
    const used = new Set(this.soloTeams.Y);
    for (const tid of ids) {
      const picked = pickRandomRoster(all, this.teamSize, {
        current: this.soloTeams[tid] ?? [],
        avoid: Array.from(used),
      });
      this.soloTeams[tid] = picked;
      picked.forEach(s => used.add(s));
    }
    this.host.stage.showToast('已随机补齐所有 AI 队伍阵容');
  }

  private async startSoloBattle(): Promise<void> {
    if (this.soloTeams.Y.length !== this.teamSize) {
      this.host.stage.showToast(`请先为我方队伍选满 ${this.teamSize} 名角色`);
      return;
    }
    const teamsPayload: Record<string, string[]> = {};
    for (const tid of meleeTeamIdsFor(this.teamCount)) {
      const list = this.soloTeams[tid] ?? [];
      if (tid === 'Y' || list.length === this.teamSize) {
        teamsPayload[tid] = [...list];
      }
    }
    const room = await createSoloMeleeMatch({
      team_count: this.teamCount,
      team_size: this.teamSize,
      sandbox: this.sandbox,
      map_size: this.defaultMapSizeFor(this.teamCount),
      teams: teamsPayload,
      request_id: classicRequestId(),
    });
    if (!this.active) return;
    this.openBattleRoom(room);
  }

  private async createLobby(): Promise<void> {
    const res = await createMeleeLobbyRoom({
      team_count: this.teamCount,
      team_size: Math.min(this.teamSize, this.maxTeamSizeFor(this.teamCount)),
      sandbox: this.sandbox,
      map_size: this.defaultMapSizeFor(this.teamCount),
    });
    if (!this.active) return;
    this.enterLobby(res.room);
  }

  private async joinLobbyByCode(codeInput?: string): Promise<void> {
    const code = (codeInput || (await promptInput('加入混战房间', '输入 6 位混战房间码')))?.trim().toUpperCase();
    if (!code) return;
    const res = await joinMeleeLobbyRoom(code);
    if (!this.active) return;
    if (res.room.status === 'playing' && res.room.battle_room_code) {
      const bRoom = await joinMeleeBattleRoom(res.room.battle_room_code);
      if (this.active) this.openBattleRoom(bRoom);
      return;
    }
    this.enterLobby(res.room);
  }

  private enterLobby(room: MeleeLobbyRoom): void {
    this.poller.stop();
    this.view = 'lobby';
    this.overlay = '';
    this.lobby = room;
    this.lobbyVersion = room.version;
    this.lobbyEditSlot = room.my_slot && room.my_slot !== 'spectator' ? room.my_slot : room.slots[0]?.id ?? 'Y';
    this.host.setShareMeleeRoomCode(room.code);
    this.host.stage.bgm.setSceneContext('rooms');
    this.poller.start();
  }

  private async leaveLobby(): Promise<void> {
    const code = this.lobby?.code;
    this.poller.stop();
    this.lobby = null;
    this.lobbyVersion = -1;
    this.host.setShareMeleeRoomCode(null);
    this.view = 'hub';
    this.hubTab = 'rooms';
    this.host.stage.bgm.setSceneContext('setup');
    if (code) {
      await controlMeleeLobbyRoom(code, 'leave').catch(() => undefined);
    }
    const list = await listMeleeLobbyRooms().catch(() => ({ rooms: [] }));
    if (this.active) this.lobbyList = list.rooms;
  }

  private openBattleRoom(room: MeleeBattleRoom): void {
    this.poller.stop();
    this.roomSession++;
    this.view = 'battle';
    this.overlay = '';
    this.battle = room;
    this.lobby = null;
    this.host.setShareMeleeRoomCode(null);
    this.logs = [];
    this.logRows.clear();
    this.choices = [];
    this.choicesRevision = -1;
    this.choicesLoading = -1;
    this.cancelGesture();
    this.motionQuality.reset();
    this.resultSounded = Boolean(room.classic_melee.result || room.snapshot.result);
    this.addLogs(room.history ?? []);
    const ownUnit = room.snapshot.units.find(u => u.controller === room.me);
    this.inspected = ownUnit?.uid ?? room.snapshot.units[0]?.uid ?? '';
    this.playback.reset(room, true);
    this.vfx.clear();
    this.cutin.clear();
    this.host.stage.bgm.setSceneContext('combat');
    const teamTotal = room.classic_melee.team_count || 3;
    this.host.stage.triggerBattleTransition({
      kind: 'enter_match',
      title: `${teamTotal} 队多队混战 · 进入战场`,
      subtitle: room.classic_melee.sandbox ? '全角沙盒混战 · 阵营混斗' : '五色阵营混战 · 冲刺梯度金币',
      accent: '#fb7185',
      emblem: 'horn',
    });
    if (this.authoritativeHumanTurn) void this.loadChoices();
    this.poller.start();
  }

  private async leaveBattle(): Promise<void> {
    const room = this.battle;
    this.poller.stop();
    this.roomSession++;
    this.cancelGesture();
    this.playback.reset(null);
    this.vfx.clear();
    this.cutin.clear();
    this.host.stage.feedback.setCombat(false);
    this.host.stage.bgm.setSceneContext('setup');
    if (room && !room.classic_melee.local && !this.ended) {
      await api(`/rooms/${room.code}/control`, { method: 'POST', data: { op: 'leave' } }).catch(() => undefined);
    }
    this.battle = null;
    this.view = 'hub';
    this.overlay = '';
    const [profile, saves, rooms] = await Promise.all([
      getClassicProfile().catch(() => this.profile),
      listSoloMeleeMatches().catch(() => ({ matches: this.soloSaves })),
      listMeleeLobbyRooms().catch(() => ({ rooms: this.lobbyList })),
    ]);
    if (this.active) {
      if (profile) this.profile = profile;
      this.soloSaves = saves.matches;
      this.lobbyList = rooms.rooms;
    }
  }

  private async refreshBattleSnapshot(): Promise<void> {
    if (!this.battle) return;
    try {
      const fresh = await getMeleeBattleRoom(this.battle.code);
      if (this.active && this.view === 'battle' && this.battle?.code === fresh.code) {
        this.battle = fresh;
        this.addLogs(fresh.history ?? []);
        this.playback.reset(fresh, true);
        this.cutin.clear();
        if (this.authoritativeHumanTurn) void this.loadChoices();
      }
    } catch {
      // Ignore transient foreground sync errors; poller will catch up.
    }
  }

  private addLogs(rows: BattleEvent[]): void {
    for (const ev of rows) {
      if (ev.output) this.logRows.set(ev.id, ev);
    }
    const retained = [...this.logRows.values()].sort((a, b) => a.id - b.id).slice(-60);
    this.logRows.clear();
    for (const ev of retained) this.logRows.set(ev.id, ev);
    this.logs = retained.map(ev => ev.output);
  }

  private get ended(): boolean {
    if (!this.battle) return false;
    return Boolean(
      this.battle.classic_melee.result ||
        this.battle.snapshot.result ||
        this.battle.snapshot.state?.phase === 'ended',
    );
  }

  private get turn(): Effect | null {
    return (this.battle?.snapshot.turn as Effect | null) ?? null;
  }

  private get authoritativeHumanTurn(): boolean {
    const room = this.battle;
    if (!room || this.ended) return false;
    if (room.snapshot.reaction) return false;
    return Boolean(this.turn && this.turn.controller === room.me);
  }

  private get humanTurn(): boolean {
    return this.foreground && !this.playback.blocked && this.authoritativeHumanTurn;
  }

  private units(room = this.battle): Effect[] {
    return (room?.snapshot.units as Effect[] | undefined) ?? [];
  }

  private myParticipant(room = this.battle) {
    const aid = this.host.getAccountId();
    if (!room || !aid) return null;
    return room.classic_melee.participants?.[aid] ?? null;
  }

  private async poll(): Promise<'changed' | 'timeout' | 'stop'> {
    if (!this.active) return 'stop';
    const epoch = this.epoch;

    if (this.view === 'lobby' && this.lobby) {
      const code = this.lobby.code;
      try {
        const res = await pollMeleeLobbyRoom(code, this.lobbyVersion, 8);
        if (!this.active || epoch !== this.epoch || this.view !== 'lobby' || this.lobby?.code !== code) {
          return 'timeout';
        }
        this.lobbyVersion = res.version;
        if (res.changed && res.room) {
          this.lobby = res.room;
          if (res.room.status === 'playing' && res.room.battle_room_code) {
            const bRoom = await joinMeleeBattleRoom(res.room.battle_room_code);
            if (this.active && epoch === this.epoch) this.openBattleRoom(bRoom);
            return 'stop';
          }
          return 'changed';
        }
        return 'timeout';
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          this.host.stage.showToast('混战房间已解散');
          this.lobby = null;
          this.host.setShareMeleeRoomCode(null);
          this.view = 'hub';
          return 'stop';
        }
        throw err;
      }
    }

    if (this.view === 'battle' && this.battle) {
      if (this.ended) return 'stop';
      const before = this.battle;
      const session = this.roomSession;
      const res = await pollMeleeBattleRoom(before.code, before.revision, 8);
      if (!this.active || epoch !== this.epoch || session !== this.roomSession || this.view !== 'battle' || this.battle?.code !== before.code) {
        return 'timeout';
      }
      if (res.reset) {
        await this.refreshBattleSnapshot();
        return 'changed';
      }
      if (res.events.length) {
        const last = res.events[res.events.length - 1];
        this.addLogs(res.events);
        this.applyBattleUpdate(
          {
            ...before,
            running: res.running,
            speed: res.speed,
            controls: res.controls,
            classic_melee: res.classic_melee ?? before.classic_melee,
            revision: last.id,
            snapshot: last.snapshot,
            history: res.events,
            latest_event: last,
          },
          res.events,
        );
        if (this.ended) {
          const profile = await getClassicProfile().catch(() => null);
          if (profile && this.active) this.profile = profile;
          return 'stop';
        }
        return 'changed';
      }
      if (this.battle.revision === before.revision) {
        this.battle = {
          ...this.battle,
          running: res.running,
          speed: res.speed,
          controls: res.controls,
          classic_melee: res.classic_melee ?? this.battle.classic_melee,
        };
      }
      return 'timeout';
    }

    return 'stop';
  }

  private applyBattleUpdate(next: MeleeBattleRoom, events: BattleEvent[] = []): void {
    const prevRev = this.battle?.revision ?? -1;
    this.battle = next;
    if (events.length) {
      const outcome = this.playback.ingest(next, events);
      if (outcome === 'gap') {
        this.playback.reset(next, true);
        this.cutin.clear();
      }
    } else if (next.revision !== prevRev) {
      this.playback.reset(next, true);
      this.cutin.clear();
    }
    if (next.revision !== prevRev) {
      this.choicesRevision = -1;
      this.cancelGesture();
    }
    if (this.authoritativeHumanTurn) {
      void this.loadChoices();
    }
  }

  private async loadChoices(): Promise<void> {
    const room = this.battle;
    if (!room || this.choicesLoading === room.revision || this.choicesRevision === room.revision) return;
    this.choicesLoading = room.revision;
    const session = this.roomSession;
    try {
      const reply = await getMeleeBattleChoices(room.code);
      if (this.active && session === this.roomSession && this.battle?.code === room.code && this.battle.revision === reply.revision) {
        this.choices = reply.choices;
        this.choicesRevision = reply.revision;
      }
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409) && this.active && this.foreground) {
        this.host.stage.showToast(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (session === this.roomSession && this.choicesLoading === room.revision) this.choicesLoading = -1;
    }
  }

  private async submitAction(action: Action, revision = this.battle?.revision): Promise<void> {
    const room = this.battle;
    if (!room || !this.foreground || room.revision !== revision || !this.humanTurn) return;
    this.cancelGesture();
    this.overlay = '';
    const payload = { ...action, revision, request_id: classicRequestId() };
    const session = this.roomSession;
    if (action.command !== '.i end') {
      await api(`/rooms/${room.code}/preview`, { method: 'POST', data: payload });
    }
    if (!this.active || session !== this.roomSession || this.battle?.code !== room.code || this.battle.revision !== revision) return;
    const response = await api<MeleeBattleRoom>(`/rooms/${room.code}/action`, { method: 'POST', data: payload });
    if (!this.active || session !== this.roomSession || this.battle?.code !== room.code) return;
    this.addLogs(response.latest_event ? [response.latest_event] : []);
    this.applyBattleUpdate(response, response.latest_event ? [response.latest_event] : []);
    if (this.ended) {
      const profile = await getClassicProfile().catch(() => null);
      if (profile && this.active) this.profile = profile;
    }
  }

  private async controlBattle(op: string, data: Effect = {}): Promise<void> {
    const room = this.battle;
    if (!room) return;
    const res = await api<MeleeBattleRoom>(`/rooms/${room.code}/control`, {
      method: 'POST',
      data: { op, ...data },
    });
    if (this.active && this.view === 'battle' && this.battle?.code === room.code) {
      this.applyBattleUpdate(res, res.latest_event ? [res.latest_event] : []);
    }
  }

  private label(text: string, x: number, y: number, w: number, color = P.textMain, size = 19): void {
    drawClippedText(this.host.stage.ctx, text, x, y, w, color, `600 ${size}px "PingFang SC", sans-serif`);
  }

  private button(rect: Rect, text: string, onTap: () => void, selected = false, disabled = false): void {
    drawButton(this.host.stage, this.host.stage.ctx, rect, text, onTap, {
      bg: selected ? P.violetDark : P.bgCard,
      border: selected ? '#bba7ff' : undefined,
      disabled,
      fontSize: 18,
      active: selected,
      menuFeedback: this.view !== 'battle',
      menuCue: 'menu_tab',
    });
  }

  // ── Main Render Loop ──

  render(): void {
    const now = Date.now();
    const stage = this.host.stage;
    const ctx = stage.ctx;
    this.quality = this.motionQuality.sample(now, this.animating, stage.feedback.settings.quality);

    if (this.view === 'battle' && this.battle) {
      const started = this.playback.update(now, this.quality === 'minimal', this.quality === 'standard');
      this.vfx.add(started, this.quality, this.battle.speed ?? 1);
      if (started.length) {
        const siblingSteps = started.map(c => c.step);
        const liveUnits = this.battle.snapshot.units ?? [];
        const round = this.battle.snapshot.state?.round ?? 0;
        const myTeam = this.myParticipant()?.team || 'Y';
        for (const cue of started) {
          const impactTier = classifyClassicCueImpact(
            cue.step,
            this.battle.snapshot as unknown as import('@shared/shared/types').Snapshot,
          );
          if (impactTier) {
            stage.feedback.triggerCombatImpact(impactTier, this.battle.speed ?? 1, stage.bgm);
          }
          const uid = cue.step.uid;
          if (!uid) continue;
          const unit = liveUnits.find(u => u.uid === uid) ?? cue.before.units.find(u => u.uid === uid);
          if (!unit || unit.summon || !unit.serial) continue;
          const ch = this.character(unit.serial);
          const isFriendly = unit.team === myTeam;
          const vis = resolveMeleeTeamVisual(unit.team, this.battle.snapshot);
          const triggered = this.cutin.observeStep(
            cue.step,
            {
              uid: unit.uid,
              serial: unit.serial,
              name: unit.name || ch?.name || unit.serial,
              team: isFriendly ? 'Y' : 'X',
              teamLabel: isFriendly ? '己方施放' : vis.short,
              teamColor: vis.color,
              color: ch?.color,
              emblem: ch?.emblem,
            },
            `melee:${this.battle.code}:${cue.id}`,
            now,
            this.battle.speed ?? 1,
            this.quality,
            round,
            siblingSteps,
          );
          if (triggered) {
            this.vfx.motion.triggerUltimateImpact(
              this.playback.time,
              this.quality,
              this.battle.speed ?? 1,
              isFriendly ? 1 : -1,
              this.boardPoints.get(unit.uid),
              ch?.color ?? vis.color,
            );
            stage.feedback.triggerCombatImpact('ultimate', this.battle.speed ?? 1, stage.bgm);
          }
        }
      }
      if (this.quality === 'minimal' || !this.playback.cues.length) this.vfx.clear();
      stage.feedback.setCombat(!this.ended || this.playback.blocked);
      if (this.ended && !this.playback.blocked && !this.resultSounded) {
        this.resultSounded = true;
        const winner = (this.battle.classic_melee.result ?? this.battle.snapshot.result)?.winner;
        const mine = this.myParticipant();
        stage.feedback.play(!mine || winner === mine.team ? 'win' : 'lose', true);
      }
    }

    const left = Math.max(22, stage.safeLeft);
    const right = 1280 - Math.max(22, stage.safeRight);

    if (this.view === 'battle') {
      ctx.fillStyle = P.bgDeep;
      ctx.fillRect(0, 0, 1280, 720);
      this.renderBattleTopHud(left, right);
      this.renderBattleBody(left, right);
      if (this.ring) this.renderRing();
      if (this.cutin.hasActive) {
        this.cutin.render(ctx, now, this.quality);
      }
    } else {
      stage.menuBgmExpanded = true;
      stage.drawMenuBackdrop(ctx, '#493c9c');
      fillRoundRect(ctx, 0, 0, 1280, 64, 0, THEME.surfaces.topbarBg);
      stage.drawTopbarSheen(ctx, 64);
      ctx.fillStyle = THEME.surfaces.topbarBorder;
      ctx.fillRect(0, 63, 1280, 1);

      drawButton(
        stage,
        ctx,
        { x: left, y: 12, w: 120, h: 42 },
        this.view === 'lobby' ? '← 离房' : (this.host.getBackLabel?.() ?? '← 经典'),
        () => {
          if (this.view === 'lobby') void this.run(() => this.leaveLobby());
          else this.host.backToClassic();
        },
        { bg: P.bgCard, fontSize: 18, menuFeedback: true, menuCue: 'menu_tab' },
      );
      const title = this.view === 'lobby' ? `多队混战联机房 · ${this.lobby?.code ?? ''}` : '经典多队混战（3队 / 5队）';
      this.label(title, left + 136, 34, 420, P.textMain, 23);
      this.label(
        `${this.profile?.coins ?? '…'} 金币`,
        Math.min(right - 190, stage.topbarRightEdge - 140),
        34,
        140,
        P.gold,
        19,
      );

      if (this.view === 'hub') this.renderHub(left, right);
      else if (this.view === 'lobby') this.renderLobby(left, right);
    }

    if (this.overlay) {
      this.renderOverlay(left, right);
    }
  }

  // ── Hub View (Solo / Rooms / Saves) ──

  private renderHub(left: number, right: number): void {
    const ctx = this.host.stage.ctx;
    const box: Rect = { x: left, y: 74, w: right - left, h: 626 };
    drawGlassPanel(ctx, box, { radius: 14, fill: P.bgPanel });

    const tabs: [HubTab, string][] = [
      ['solo', '单人混战'],
      ['rooms', '好友联机房'],
      ['saves', '混战存档'],
    ];
    tabs.forEach(([tab, text], i) => {
      this.button(
        { x: left + 18 + i * 144, y: 88, w: 134, h: 44 },
        text,
        () => {
          this.hubTab = tab;
          this.listScroll = 0;
          if (tab === 'rooms') {
            void this.run(async () => {
              this.lobbyList = (await listMeleeLobbyRooms()).rooms;
            });
          } else if (tab === 'saves') {
            void this.run(async () => {
              this.soloSaves = (await listSoloMeleeMatches()).matches;
            });
          }
        },
        this.hubTab === tab,
      );
    });

    if (this.hubTab === 'solo') this.renderSoloSetup(box);
    else if (this.hubTab === 'rooms') this.renderRoomBrowser(box);
    else this.renderSavesList(box);
  }

  private renderSoloSetup(box: Rect): void {
    const ctx = this.host.stage.ctx;
    const left = box.x + 18;
    const right = box.x + box.w - 18;

    // Row 1: Team count (3 vs 5) + team size + sandbox toggle + random AI button
    this.label('赛制', left, 160, 56, P.textSub, 18);
    ([3, 5] as const).forEach((cnt, idx) => {
      this.button(
        { x: left + 56 + idx * 118, y: 142, w: 110, h: 38 },
        `${cnt} 队混战`,
        () => {
          this.teamCount = cnt;
          const maxS = this.maxTeamSizeFor(cnt);
          if (this.teamSize > maxS) this.teamSize = maxS;
          for (const tid of Object.keys(this.soloTeams)) {
            this.soloTeams[tid] = this.soloTeams[tid].slice(0, this.teamSize);
          }
          if (!meleeTeamIdsFor(cnt).includes(this.editTeam)) this.editTeam = 'Y';
        },
        this.teamCount === cnt,
      );
    });

    const maxSize = this.maxTeamSizeFor(this.teamCount);
    const sizeStartX = left + 312;
    this.label('每队', sizeStartX, 160, 48, P.textSub, 18);
    for (let s = 1; s <= maxSize; s++) {
      this.button(
        { x: sizeStartX + 48 + (s - 1) * 72, y: 142, w: 64, h: 38 },
        `${s}人`,
        () => {
          this.teamSize = s;
          for (const tid of Object.keys(this.soloTeams)) {
            this.soloTeams[tid] = this.soloTeams[tid].slice(0, s);
          }
        },
        this.teamSize === s,
      );
    }

    this.button(
      { x: right - 294, y: 142, w: 122, h: 38 },
      this.sandbox ? '沙盒: 开' : '沙盒: 关',
      () => {
        this.sandbox = !this.sandbox;
        if (!this.sandbox) {
          const unlocked = new Set(this.profile?.unlocked ?? []);
          this.soloTeams.Y = this.soloTeams.Y.filter(s => unlocked.has(s));
        }
      },
      this.sandbox,
    );

    this.button(
      { x: right - 162, y: 142, w: 162, h: 38 },
      'AI 队随机阵容',
      () => this.randomizeSoloAiTeams(),
      false,
      this.busy,
    );

    // Row 2: 3 or 5 colored team selector tabs
    const teamIds = meleeTeamIdsFor(this.teamCount);
    const gap = 10;
    const tabW = (right - left - gap * (teamIds.length - 1)) / teamIds.length;
    teamIds.forEach((tid, i) => {
      const vis = resolveMeleeTeamVisual(tid);
      const tx = left + i * (tabW + gap);
      const members = this.soloTeams[tid] ?? [];
      const active = this.editTeam === tid;
      const roleTag = tid === 'Y' ? '我方' : 'AI';
      const labelText = `${vis.short}(${roleTag}) ${members.length ? members.map(s => this.charName(s)).join('·') : '自动随机'}`;
      drawButton(
        this.host.stage,
        ctx,
        { x: tx, y: 192, w: tabW, h: 46 },
        labelText,
        () => {
          this.editTeam = tid;
        },
        {
          bg: active ? 'rgba(46, 36, 92, 0.96)' : P.bgCard,
          border: active ? vis.color : 'rgba(84, 98, 148, 0.45)',
          color: active ? vis.color : P.textMain,
          fontSize: this.teamCount === 5 ? 15 : 17,
          active,
          menuFeedback: true,
        },
      );
      fillRoundRect(ctx, tx + 10, 193, tabW - 20, 3, 1.5, vis.color);
    });

    // Row 3: Character Roster Strip
    const allowAll = this.sandbox || this.editTeam !== 'Y';
    this.renderRosterStrip(
      { x: left, y: 252, w: right - left, h: 356 },
      this.soloTeams[this.editTeam] ?? [],
      allowAll,
      c => {
        const list = this.soloTeams[this.editTeam] ?? [];
        const owned = Boolean(this.profile?.unlocked.includes(c.serial));
        if (!owned && !allowAll) {
          void this.run(async () => {
            const price = this.profile?.prices[c.serial] ?? 300;
            if (!(await confirmAction('永久解锁', `使用 ${price} 金币解锁 ${c.name}？`))) return;
            this.profile = await api<ClassicProfile>('/classic/unlock', { method: 'POST', data: { serial: c.serial } });
          });
          return;
        }
        if (list.includes(c.serial)) {
          this.soloTeams[this.editTeam] = list.filter(s => s !== c.serial);
        } else if (list.length < this.teamSize) {
          this.soloTeams[this.editTeam] = [...list, c.serial];
        } else {
          this.host.stage.showToast('该队伍人数已满，请先点选取消一名角色');
        }
      },
    );

    // Bottom bar
    const desc = `${this.teamCount} 队混战 · 地图 ${this.defaultMapSizeFor(this.teamCount)} · 未手动配置的 AI 队开战时自动随机补齐 · 按最终名次发放金币`;
    this.label(desc, left, 658, right - left - 350, P.textSub, 16);
    this.button(
      { x: right - 332, y: 631, w: 130, h: 46 },
      '随机当前队',
      () => this.randomizeSoloTeam(this.editTeam),
      false,
      this.busy || this.usableSoloSerials(this.editTeam).length === 0,
    );
    drawButton(
      this.host.stage,
      ctx,
      { x: right - 190, y: 628, w: 190, h: 52 },
      '开始混战',
      () => void this.run(() => this.startSoloBattle()),
      {
        bg: P.violetDark,
        border: P.gold,
        radius: 26,
        fontSize: 20,
        disabled: this.busy || this.soloTeams.Y.length !== this.teamSize,
      },
    );
  }

  private renderRoomBrowser(box: Rect): void {
    const ctx = this.host.stage.ctx;
    const left = box.x + 18;
    const right = box.x + box.w - 18;

    this.button({ x: left, y: 146, w: 158, h: 44 }, '＋ 创建 3 队房', () => {
      this.teamCount = 3;
      this.teamSize = Math.min(this.teamSize, 4);
      void this.run(() => this.createLobby());
    }, true, this.busy);

    this.button({ x: left + 168, y: 146, w: 158, h: 44 }, '＋ 创建 5 队房', () => {
      this.teamCount = 5;
      this.teamSize = Math.min(this.teamSize, 3);
      void this.run(() => this.createLobby());
    }, true, this.busy);

    this.button({ x: left + 336, y: 146, w: 170, h: 44 }, '输入房间码加入', () => {
      void this.run(() => this.joinLobbyByCode());
    }, false, this.busy);

    this.button({ x: right - 110, y: 146, w: 110, h: 44 }, '刷新列表', () => {
      void this.run(async () => {
        this.lobbyList = (await listMeleeLobbyRooms()).rooms;
      });
    }, false, this.busy);

    const listRect: Rect = { x: left, y: 204, w: right - left, h: box.h - 148 };
    drawGlassPanel(ctx, listRect, { radius: 12, fill: THEME.surfaces.glassFillMuted });

    if (!this.lobbyList.length) {
      drawClippedText(
        ctx,
        '当前暂无开放中的混战联机房\n可点击上方创建 3 队或 5 队房间，转发给微信好友直接开黑！',
        listRect.x + listRect.w / 2,
        listRect.y + listRect.h / 2,
        listRect.w - 40,
        P.textSub,
        '600 18px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
      return;
    }

    const rowH = 74;
    const contentH = this.lobbyList.length * rowH;
    this.listScroll = Math.max(0, Math.min(this.listScroll, Math.max(0, contentH - listRect.h)));
    ctx.save();
    ctx.beginPath();
    ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
    ctx.clip();
    this.lobbyList.forEach((item, idx) => {
      const y = listRect.y + 8 + idx * rowH - this.listScroll;
      if (y + rowH < listRect.y || y > listRect.y + listRect.h) return;
      const r: Rect = { x: listRect.x + 12, y, w: listRect.w - 24, h: rowH - 10 };
      fillRoundRect(ctx, r.x, r.y, r.w, r.h, 10, P.bgCard);
      strokeRoundRect(ctx, r.x, r.y, r.w, r.h, 10, P.borderBright, 1);
      drawPill(ctx, r.x + 12, r.y + 16, 100, 32, 'rgba(92,225,208,0.14)', P.cyan, `${item.team_count}队 · ${item.team_size}人`, P.cyan, 15);
      this.label(`房主：${item.host_name}   房间码：${item.code}`, r.x + 126, r.y + 24, 380, P.textMain, 18);
      this.label(
        `真人 ${item.human_count}/${item.max_players} · 地图 ${item.map_size}${item.sandbox ? ' · 沙盒' : ' · 正式计奖'}`,
        r.x + 126,
        r.y + 48,
        420,
        P.textSub,
        15,
      );
      this.button(
        { x: r.x + r.w - 118, y: r.y + 12, w: 104, h: 40 },
        '加入房间',
        () => void this.run(() => this.joinLobbyByCode(item.code)),
        true,
        this.busy,
      );
    });
    ctx.restore();
    this.host.stage.addScrollZone({
      ...listRect,
      key: 'melee-rooms-list',
      contentHeight: contentH,
      getOffset: () => this.listScroll,
      onScroll: v => {
        this.listScroll = v;
      },
    });
  }

  private renderSavesList(box: Rect): void {
    const ctx = this.host.stage.ctx;
    const listRect: Rect = { x: box.x + 18, y: 146, w: box.w - 36, h: box.h - 90 };
    drawGlassPanel(ctx, listRect, { radius: 12, fill: THEME.surfaces.glassFillMuted });

    if (!this.soloSaves.length) {
      drawClippedText(
        ctx,
        '暂无单人混战存档',
        listRect.x + listRect.w / 2,
        listRect.y + listRect.h / 2,
        listRect.w - 40,
        P.textSub,
        '600 18px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
      return;
    }

    const rowH = 74;
    const contentH = this.soloSaves.length * rowH;
    this.listScroll = Math.max(0, Math.min(this.listScroll, Math.max(0, contentH - listRect.h)));
    ctx.save();
    ctx.beginPath();
    ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
    ctx.clip();
    this.soloSaves.forEach((m, idx) => {
      const y = listRect.y + 8 + idx * rowH - this.listScroll;
      if (y + rowH < listRect.y || y > listRect.y + listRect.h) return;
      const r: Rect = { x: listRect.x + 12, y, w: listRect.w - 24, h: rowH - 10 };
      fillRoundRect(ctx, r.x, r.y, r.w, r.h, 10, P.bgCard);
      strokeRoundRect(ctx, r.x, r.y, r.w, r.h, 10, P.borderBright, 1);
      const yTeam = m.params?.teams?.find(t => t.id === 'Y')?.serials ?? [];
      const done = Boolean(m.result);
      const winnerVis = m.result?.winner ? resolveMeleeTeamVisual(m.result.winner) : null;
      const title = `${m.team_count}队混战 (${m.team_size}人/队) · 我方：${yTeam.map(s => this.charName(s)).join('·')}`;
      this.label(title, r.x + 16, r.y + 24, r.w - 160, P.textMain, 18);
      const statusText = done
        ? `已结束 · ${winnerVis?.name ?? m.result?.winner} 夺冠`
        : `进行中 · 地图 ${m.params?.map_size ?? '12x12'}`;
      this.label(statusText, r.x + 16, r.y + 48, r.w - 160, done ? P.gold : P.cyan, 15);
      this.button(
        { x: r.x + r.w - 122, y: r.y + 12, w: 108, h: 40 },
        done ? '查看战果' : '继续混战',
        () =>
          void this.run(async () => {
            const room = await resumeSoloMeleeMatch(m.id);
            if (this.active) this.openBattleRoom(room);
          }),
        !done,
        this.busy,
      );
    });
    ctx.restore();
    this.host.stage.addScrollZone({
      ...listRect,
      key: 'melee-saves-list',
      contentHeight: contentH,
      getOffset: () => this.listScroll,
      onScroll: v => {
        this.listScroll = v;
      },
    });
  }

  // ── Multiplayer Lobby View ──

  private renderLobby(left: number, right: number): void {
    const lob = this.lobby;
    if (!lob) return;
    const ctx = this.host.stage.ctx;
    const box: Rect = { x: left, y: 74, w: right - left, h: 626 };
    drawGlassPanel(ctx, box, { radius: 14, fill: P.bgPanel });

    const bx = left + 18;
    const bw = box.w - 36;

    // Top config bar
    drawPill(ctx, bx, 88, 176, 38, 'rgba(244,200,106,0.14)', P.goldSoft, `房间码 ${lob.code}`, P.gold, 17);
    drawPill(
      ctx,
      bx + 186,
      88,
      210,
      38,
      'rgba(92,225,208,0.12)',
      P.cyan,
      `真人 ${lob.human_count}/${lob.team_count} · 空槽 AI 补位`,
      P.cyan,
      15,
    );

    if (lob.is_host) {
      let cx = bx + 408;
      ([3, 5] as const).forEach(cnt => {
        this.button(
          { x: cx, y: 88, w: 78, h: 38 },
          `${cnt}队`,
          () =>
            void this.run(async () => {
              const res = await controlMeleeLobbyRoom(lob.code, 'config', {
                team_count: cnt,
                team_size: Math.min(lob.team_size, this.maxTeamSizeFor(cnt)),
              });
              if (res.room) this.lobby = res.room;
            }),
          lob.team_count === cnt,
          this.busy,
        );
        cx += 84;
      });
      const maxS = this.maxTeamSizeFor(lob.team_count);
      for (let s = 1; s <= maxS; s++) {
        this.button(
          { x: cx, y: 88, w: 54, h: 38 },
          `${s}人`,
          () =>
            void this.run(async () => {
              const res = await controlMeleeLobbyRoom(lob.code, 'config', { team_size: s });
              if (res.room) this.lobby = res.room;
            }),
          lob.team_size === s,
          this.busy,
        );
        cx += 60;
      }
      this.button(
        { x: left + box.w - 18 - 122, y: 88, w: 122, h: 38 },
        lob.sandbox ? '沙盒: 开' : '沙盒: 关',
        () =>
          void this.run(async () => {
            const res = await controlMeleeLobbyRoom(lob.code, 'config', { sandbox: !lob.sandbox });
            if (res.room) this.lobby = res.room;
          }),
        lob.sandbox,
        this.busy,
      );
    } else {
      this.label(
        `${lob.team_count}队混战 · 每队${lob.team_size}人 · 地图 ${lob.map_size}${lob.sandbox ? ' · 沙盒模式(无金币)' : ' · 正式计奖'}`,
        bx + 410,
        107,
        bw - 420,
        P.textSub,
        16,
      );
    }

    // Slot cards row (3 or 5)
    const gap = 10;
    const slotW = (bw - gap * (lob.slots.length - 1)) / lob.slots.length;
    const slotH = 122;
    const slotY = 138;
    lob.slots.forEach((slot, i) => {
      const sx = bx + i * (slotW + gap);
      const vis = resolveMeleeTeamVisual(slot.id);
      const isMine = slot.id === lob.my_slot;
      const isEditing = slot.id === this.lobbyEditSlot;
      drawGlassPanel(ctx, { x: sx, y: slotY, w: slotW, h: slotH }, {
        radius: 12,
        fill: isEditing ? 'rgba(46, 36, 92, 0.94)' : P.bgCard,
        border: isMine ? P.gold : isEditing ? vis.color : 'rgba(84, 98, 148, 0.42)',
      });
      fillRoundRect(ctx, sx + 12, slotY + 1, slotW - 24, 3, 1.5, vis.color);
      this.label(vis.short, sx + 12, slotY + 22, slotW - 86, vis.color, 18);
      const badge = slot.is_ai
        ? { t: 'AI补位', bg: 'rgba(115,126,166,0.18)', c: P.textSub }
        : slot.ready
          ? { t: '已准备', bg: 'rgba(72,214,141,0.18)', c: P.emerald }
          : { t: '未准备', bg: 'rgba(245,166,66,0.16)', c: P.amber };
      drawPill(ctx, sx + slotW - 72, slotY + 10, 62, 22, badge.bg, badge.c, badge.t, badge.c, 13);

      const whoText = slot.is_ai ? '点击入座此队' : `${slot.player_name ?? '玩家'}${slot.is_host ? ' (房主)' : ''}`;
      this.label(whoText, sx + 12, slotY + 52, slotW - 24, slot.is_ai ? P.textMuted : P.textMain, 16);
      const lineup = slot.serials.length ? slot.serials.map(s => this.charName(s)).join('·') : '待选角色';
      this.label(lineup, sx + 12, slotY + 82, slotW - 24, slot.serials.length === lob.team_size ? P.gold : P.textSub, 15);
      this.label(`${slot.serials.length}/${lob.team_size}人`, sx + 12, slotY + 104, slotW - 24, P.textMuted, 14);

      if (!this.busy) {
        this.host.stage.addHitRegion({
          x: sx,
          y: slotY,
          w: slotW,
          h: slotH,
          menuFeedback: true,
          onTap: () => {
            if (isMine) {
              this.lobbyEditSlot = slot.id;
            } else if (slot.is_ai) {
              if (lob.is_host && this.lobbyEditSlot !== slot.id && lob.my_slot) {
                this.lobbyEditSlot = slot.id;
                this.host.stage.showToast(`正在为 AI 阵营「${vis.short}」配置阵容`);
              } else {
                void this.run(async () => {
                  const res = await controlMeleeLobbyRoom(lob.code, 'claim_slot', { slot: slot.id });
                  if (res.room) {
                    this.lobby = res.room;
                    this.lobbyEditSlot = slot.id;
                  }
                });
              }
            }
          },
        });
      }
    });

    // Character picker for current edited slot (my slot or host-selected AI slot)
    const activeSlot =
      lob.slots.find(s => s.id === this.lobbyEditSlot) ??
      lob.slots.find(s => s.id === lob.my_slot) ??
      lob.slots[0];
    const canEditSlot = Boolean(
      activeSlot && (activeSlot.id === lob.my_slot || (lob.is_host && activeSlot.is_ai)),
    );
    const allowAll = lob.sandbox || Boolean(activeSlot?.is_ai);

    this.renderRosterStrip(
      { x: bx, y: 270, w: bw, h: 344 },
      activeSlot?.serials ?? [],
      allowAll,
      c => {
        if (!activeSlot || !canEditSlot) {
          this.host.stage.showToast('请先选择自己的阵营槽位');
          return;
        }
        const owned = Boolean(this.profile?.unlocked.includes(c.serial));
        if (!owned && !allowAll) {
          this.host.stage.showToast('正式联机仅可选用已解锁角色');
          return;
        }
        const cur = [...activeSlot.serials];
        let next: string[];
        if (cur.includes(c.serial)) {
          next = cur.filter(s => s !== c.serial);
        } else if (cur.length < lob.team_size) {
          next = [...cur, c.serial];
        } else {
          this.host.stage.showToast('该队人数已满，请先取消一名角色');
          return;
        }
        if (next.length === lob.team_size) {
          void this.run(async () => {
            const res = await controlMeleeLobbyRoom(lob.code, 'set_team', { slot: activeSlot.id, serials: next });
            if (res.room) this.lobby = res.room;
          });
        } else {
          activeSlot.serials = next;
        }
      },
    );

    // Bottom lobby controls
    const editLabel = activeSlot
      ? `正在配置：${resolveMeleeTeamVisual(activeSlot.id).name}（右上角点微信转发邀请好友）`
      : '观战模式';
    this.label(editLabel, bx, 658, bw - 480, P.textSub, 16);

    if (activeSlot && canEditSlot) {
      this.button(
        { x: bx + bw - 460, y: 632, w: 122, h: 46 },
        '随机阵容',
        () =>
          void this.run(async () => {
            const res = await controlMeleeLobbyRoom(lob.code, 'set_team', { slot: activeSlot.id, random: true });
            if (res.room) this.lobby = res.room;
          }),
        false,
        this.busy,
      );
    }

    if (lob.my_slot && lob.my_slot !== 'spectator') {
      this.button(
        { x: bx + bw - 328, y: 632, w: 124, h: 46 },
        '切至观战',
        () =>
          void this.run(async () => {
            const res = await controlMeleeLobbyRoom(lob.code, 'claim_slot', { slot: 'spectator' });
            if (res.room) this.lobby = res.room;
          }),
        false,
        this.busy,
      );
    }

    if (lob.is_host) {
      drawButton(
        this.host.stage,
        ctx,
        { x: bx + bw - 194, y: 632, w: 194, h: 48 },
        '开始混战',
        () =>
          void this.run(async () => {
            const res = await controlMeleeLobbyRoom(lob.code, 'start');
            if (res.battle_room && this.active) {
              this.openBattleRoom(res.battle_room);
            }
          }),
        { bg: P.violetDark, border: P.gold, radius: 24, fontSize: 20, disabled: this.busy },
      );
    } else if (lob.my_slot && lob.my_slot !== 'spectator') {
      drawButton(
        this.host.stage,
        ctx,
        { x: bx + bw - 194, y: 632, w: 194, h: 48 },
        lob.my_ready ? '取消准备' : '准备就绪',
        () =>
          void this.run(async () => {
            const res = await controlMeleeLobbyRoom(lob.code, 'ready', { ready: !lob.my_ready });
            if (res.room) this.lobby = res.room;
          }),
        {
          bg: lob.my_ready ? P.bgCard : P.violetDark,
          border: lob.my_ready ? P.emerald : P.gold,
          radius: 24,
          fontSize: 20,
          disabled: this.busy,
        },
      );
    }
  }

  private renderRosterStrip(
    rect: Rect,
    selectedSerials: string[],
    allowAll: boolean,
    onPick: (c: Character) => void,
  ): void {
    const ctx = this.host.stage.ctx;
    const width = 180;
    const gap = 12;
    const y = rect.y + 12;
    const roster = this.sortedRoster();
    const contentWidth = Math.max(0, roster.length * (width + gap) - gap);
    this.rosterOffset = Math.max(0, Math.min(this.rosterOffset, Math.max(0, contentWidth - rect.w)));

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    roster.forEach((c, index) => {
      const x = rect.x + index * (width + gap) - this.rosterOffset;
      if (x + width <= rect.x || x >= rect.x + rect.w) return;
      const picked = selectedSerials.includes(c.serial);
      const owned = Boolean(this.profile?.unlocked.includes(c.serial));
      const usable = owned || allowAll;

      fillRoundRect(ctx, x, y, width, 260, 12, picked ? P.violetDark : owned ? P.bgCard : '#161b2f');
      const rosterPortrait = portraitRegistry.get(c.serial);
      if (rosterPortrait) {
        drawPortraitWithEmblem(
          ctx,
          rosterPortrait,
          x + 2,
          y + 2,
          width - 4,
          138,
          10,
          {
            name: c.emblem || 'star',
            accent: c.color || P.violet,
            border: picked ? P.gold : owned ? P.borderBright : '#3b4466',
            corner: 'top-left',
            badgeRadius: 15,
          },
          {
            focusY: 0.14,
            alpha: usable ? 0.94 : 0.45,
            bottomScrim: 0.88,
          },
        );
      }
      strokeRoundRect(ctx, x, y, width, 260, 12, picked ? P.gold : owned ? P.borderBright : '#2c3452', picked ? 2 : 1);
      if (this.profile) {
        drawPill(
          ctx,
          x + width - 66,
          y + 8,
          58,
          22,
          owned ? 'rgba(20, 44, 38, 0.82)' : 'rgba(42, 30, 16, 0.82)',
          owned ? 'rgba(72, 214, 141, 0.65)' : 'rgba(245, 158, 11, 0.55)',
          owned ? '已获取' : '未获取',
          owned ? P.emerald : P.amber,
          13,
        );
      }
      if (!rosterPortrait) {
        drawEmblemBadge(ctx, x + width / 2, y + 66, 34, c.emblem, c.color, picked ? P.gold : owned ? P.borderBright : '#3b4466');
      }
      drawClippedText(ctx, c.name, x + width / 2, y + 124, width - 16, usable ? P.textMain : P.textSub, '700 20px "PingFang SC", sans-serif', 'center');
      drawClippedText(ctx, c.role, x + width / 2, y + 152, width - 16, P.textSub, '16px "PingFang SC", sans-serif', 'center');
      drawClippedText(
        ctx,
        picked ? '✓ 已选' : usable ? '点击选择' : `${this.profile?.prices[c.serial] ?? 300} 币解锁`,
        x + width / 2,
        y + 184,
        width - 16,
        picked ? P.gold : usable ? P.textSub : P.amber,
        '600 16px "PingFang SC", sans-serif',
        'center',
      );
      fillRoundRect(ctx, x + 8, y + 212, width - 16, 38, 8, P.bgPanel);
      drawClippedText(ctx, '角色百科', x + width / 2, y + 231, width - 20, P.textSub, '16px "PingFang SC", sans-serif', 'center');

      const hitL = Math.max(x, rect.x);
      const hitR = Math.min(x + width, rect.x + rect.w);
      if (!this.busy && hitR > hitL) {
        this.host.stage.addHitRegion({
          x: hitL,
          y,
          w: hitR - hitL,
          h: 206,
          menuFeedback: true,
          onTap: () => onPick(c),
        });
        this.host.stage.addHitRegion({
          x: hitL,
          y: y + 212,
          w: hitR - hitL,
          h: 38,
          menuFeedback: true,
          onTap: () => {
            this.wikiSerial = c.serial;
            this.wikiSkillIndex = null;
            this.wikiSkillScroll = 0;
            this.overlay = 'wiki';
          },
        });
      }
    });
    ctx.restore();

    this.host.stage.addScrollZone({
      ...rect,
      key: `melee-roster-${this.view}`,
      axis: 'x',
      contentWidth,
      contentHeight: rect.h,
      getOffset: () => this.rosterOffset,
      onScroll: v => {
        this.rosterOffset = v;
      },
    });
    const maxOff = Math.max(0, contentWidth - rect.w);
    const thumb = contentWidth > rect.w ? Math.max(42, (rect.w * rect.w) / contentWidth) : rect.w;
    fillRoundRect(ctx, rect.x, rect.y + rect.h - 32, rect.w, 4, 2, P.border);
    fillRoundRect(
      ctx,
      rect.x + (maxOff ? (this.rosterOffset / maxOff) * (rect.w - thumb) : 0),
      rect.y + rect.h - 32,
      thumb,
      4,
      2,
      P.goldSoft,
    );
    this.label(`← 左右滑动选择角色 →   已选 ${selectedSerials.length}/${this.teamSize}`, rect.x, rect.y + rect.h - 8, rect.w, P.textSub, 16);
  }

  // ── Battle View ──

  private renderBattleTopHud(left: number, right: number): void {
    const ctx = this.host.stage.ctx;
    const room = this.battle;
    if (!room) return;
    const snapshot = (this.playback.snapshot as Effect | null) ?? room.snapshot;
    const teams: MeleeTeamSummary[] = snapshot.teams ?? [];
    const aliveTeams = teams.filter(t => !t.eliminated).length;
    const totalTeams = teams.length || room.classic_melee.team_count;

    fillRoundRect(ctx, 0, 0, 1280, 58, 0, THEME.surfaces.topbarBg);
    this.host.stage.drawTopbarSheen(ctx, 58);
    ctx.fillStyle = THEME.surfaces.topbarBorder;
    ctx.fillRect(0, 57, 1280, 1);

    drawButton(
      this.host.stage,
      ctx,
      { x: left, y: 11, w: 92, h: 36 },
      '← 退出',
      () => void this.run(() => this.leaveBattle()),
      { fontSize: 16, radius: 18, bg: P.bgCard, border: P.borderBright },
    );

    let lx = left + 98;
    const roundNum = snapshot.state?.round ?? 1;
    drawPill(ctx, lx, 13, 178, 32, 'rgba(156,134,236,0.16)', P.violet, `${totalTeams}队混战 · 第 ${roundNum} 轮`, P.textMain, 15);
    lx += 184;

    drawPill(ctx, lx, 13, 108, 32, 'rgba(92,225,208,0.14)', P.cyan, `存活 ${aliveTeams}/${totalTeams} 队`, P.cyan, 15);
    lx += 114;

    const deadline = snapshot.turn_deadline ?? room.classic_melee.turn_deadline;
    if (!room.classic_melee.local && deadline && !this.ended) {
      const remain = Math.max(0, Math.ceil(deadline - Date.now() / 1000));
      drawPill(
        ctx,
        lx,
        13,
        118,
        32,
        remain <= 10 ? 'rgba(241,108,141,0.22)' : 'rgba(244,200,106,0.14)',
        remain <= 10 ? P.rose : P.gold,
        `倒计时 ${remain}s`,
        remain <= 10 ? P.rose : P.gold,
        15,
      );
      lx += 124;
    }

    let rx = Math.min(right, this.host.stage.topbarRightEdge);
    const mine = this.myParticipant(room);
    if (mine && !this.ended) {
      rx -= 96;
      drawButton(
        this.host.stage,
        ctx,
        { x: rx, y: 11, w: 90, h: 36 },
        mine.ai_auto ? '恢复手动' : 'AI 托管',
        () => void this.run(() => this.controlBattle('toggle_ai', { ai: !mine.ai_auto })),
        {
          fontSize: 15,
          radius: 18,
          border: mine.ai_auto ? P.emerald : P.cyan,
          color: mine.ai_auto ? P.emerald : P.cyan,
          disabled: this.busy,
        },
      );
    }

    rx -= 70;
    drawButton(
      this.host.stage,
      ctx,
      { x: rx, y: 11, w: 64, h: 36 },
      '日志',
      () => {
        this.overlayScroll = 0;
        this.overlay = 'log';
      },
      { fontSize: 15, radius: 18 },
    );

    if (room.classic_melee.local || room.host === room.me) {
      rx -= 64;
      const nextSpeed = room.classic_melee.local ? (room.speed === 4 ? 1 : room.speed * 2) : room.speed === 2 ? 1 : 2;
      drawButton(
        this.host.stage,
        ctx,
        { x: rx, y: 11, w: 58, h: 36 },
        `${room.speed}×`,
        () => void this.run(() => this.controlBattle('speed', { speed: nextSpeed })),
        { fontSize: 15, radius: 18, border: P.cyan, color: P.cyan, disabled: this.busy },
      );
    }

    if (room.classic_melee.local && !this.ended) {
      rx -= 72;
      drawButton(
        this.host.stage,
        ctx,
        { x: rx, y: 11, w: 66, h: 36 },
        room.running ? '暂停' : '继续',
        () => void this.run(() => this.controlBattle(room.running ? 'pause' : 'play')),
        {
          fontSize: 15,
          radius: 18,
          bg: room.running ? P.bgCard : '#223836',
          border: room.running ? P.goldSoft : P.emerald,
          color: room.running ? P.gold : P.emerald,
          disabled: this.busy,
        },
      );
    }
  }

  private renderBattleBody(left: number, right: number): void {
    const room = this.battle;
    if (!room) return;
    const snapshot = (this.playback.snapshot as Effect | null) ?? room.snapshot;
    const units: Effect[] = snapshot.units ?? [];
    const actor = units.find(u => u.uid === snapshot.turn?.uid);
    const selected = units.find(u => u.uid === this.inspected) ?? actor ?? units[0];

    const teams: MeleeTeamSummary[] = snapshot.teams ?? [];
    const standingsH = Math.min(182, 34 + teams.length * 28);
    const standingsRect: Rect = { x: left, y: 66, w: 238, h: standingsH };
    const inspectorRect: Rect = { x: left, y: 66 + standingsH + 8, w: 238, h: 422 - standingsH - 8 };
    const ordersRect: Rect = { x: right - 260, y: 66, w: 260, h: 350 };
    const arenaRect: Rect = { x: left + 250, y: 66, w: right - left - 522, h: 638 };

    this.renderTeamStandings(standingsRect, teams, units);
    this.renderUnitInspector(inspectorRect, selected, actor, snapshot);
    this.drawBoard(arenaRect, room, snapshot, actor, selected);
    this.renderInitiativeStrip(ordersRect, room, snapshot, units, actor);

    if (this.ended && !this.playback.blocked) {
      this.renderMeleeResult({ x: arenaRect.x + 16, y: 150, w: arenaRect.w - 32, h: 430 }, room, snapshot);
      return;
    }

    this.renderTacticalCluster(left, room, selected, actor);
    this.renderSkillWheel(right, room, actor);
  }

  private renderTeamStandings(rect: Rect, teams: MeleeTeamSummary[], units: Effect[]): void {
    const ctx = this.host.stage.ctx;
    drawGlassPanel(ctx, rect);
    this.label('各阵营战况', rect.x + 12, rect.y + 18, rect.w - 24, P.textSub, 15);
    teams.forEach((t, idx) => {
      const y = rect.y + 32 + idx * 28;
      if (y + 24 > rect.y + rect.h) return;
      const dead = t.eliminated;
      ctx.fillStyle = dead ? '#495272' : t.color;
      ctx.beginPath();
      ctx.arc(rect.x + 16, y + 10, 5, 0, Math.PI * 2);
      ctx.fill();
      const label = `${t.short}${t.is_ai ? '' : '·人'}`;
      drawClippedText(ctx, label, rect.x + 26, y + 10, 86, dead ? P.textMuted : P.textMain, '600 14px "PingFang SC", sans-serif', 'left', 'middle');
      drawProgressBar(ctx, rect.x + 114, y + 6, 72, 8, t.hp / Math.max(1, t.max_hp), '#101528', dead ? '#39415e' : t.bar_color, 4);
      const rightText = dead ? (t.placement ? `#${t.placement}` : '淘汰') : `${t.alive}/${t.total}`;
      drawClippedText(ctx, rightText, rect.x + rect.w - 10, y + 10, 44, dead ? P.rose : t.color, '700 13px sans-serif', 'right', 'middle');
      this.host.stage.addHitRegion({
        x: rect.x + 4,
        y,
        w: rect.w - 8,
        h: 26,
        onTap: () => {
          const found = units.find(u => u.team === t.id && u.hp > 0) ?? units.find(u => u.team === t.id);
          if (found) this.inspected = found.uid;
        },
      });
    });
  }

  private renderUnitInspector(rect: Rect, selected: Effect | undefined, actor: Effect | undefined, snapshot: Effect): void {
    const ctx = this.host.stage.ctx;
    drawGlassPanel(ctx, rect);
    if (!selected) return;
    const isActor = selected.uid === actor?.uid;
    const vis = resolveMeleeTeamVisual(selected.team, snapshot);
    const c = this.character(selected.serial);
    const inspPortrait = !selected.summon ? portraitRegistry.get(selected.serial) : null;
    if (inspPortrait) {
      drawPortraitRounded(ctx, inspPortrait, rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, 11, {
        focusY: 0.16,
        alpha: 0.22,
        bottomScrim: 0.82,
      });
    }
    const inspVisual = selected.summon ? resolveSummonTokenVisual(selected.name, c?.color ?? vis.color) : null;

    fillRoundRect(ctx, rect.x + 12, rect.y + 1, rect.w - 24, 2.5, 1.5, isActor ? P.gold : vis.color);
    drawEmblemBadge(
      ctx,
      rect.x + 24,
      rect.y + 22,
      11,
      inspVisual ? inspVisual.emblem : c?.emblem ?? 'star',
      inspVisual ? inspVisual.accent : c?.color ?? vis.color,
      isActor ? P.gold : vis.color,
      undefined,
      selected.summon,
    );
    drawClippedText(ctx, selected.name, rect.x + 40, rect.y + 22, rect.w - 122, P.textMain, '700 18px "PingFang SC", sans-serif', 'left', 'middle');
    drawPill(ctx, rect.x + rect.w - 82, rect.y + 9, 72, 24, vis.badgeBg, vis.color, vis.short, vis.color, 13);

    const bx = rect.x + 12;
    const bw = rect.w - 24;
    const hpMax = Math.max(1, selected.hp_max || 1);
    const mpMax = Math.max(1, selected.mp_max || selected.mp || 1);

    drawClippedText(ctx, `HP ${selected.hp}/${selected.hp_max}`, bx, rect.y + 48, bw, P.textMain, '600 14px sans-serif');
    drawProgressBar(ctx, bx, rect.y + 58, bw, 6, selected.hp / hpMax, '#101528', vis.barColor, 3);

    drawClippedText(ctx, `MP ${selected.mp}/${selected.mp_max || selected.mp}  ·  SAN ${selected.san}`, bx, rect.y + 78, bw, '#b4c6ff', '600 13px sans-serif');
    drawProgressBar(ctx, bx, rect.y + 88, bw, 5, selected.mp / mpMax, '#101528', P.violet, 2.5);

    const mainAct = Number(selected.actions?.['主动'] ?? 0);
    const bonusAct = Number(selected.actions?.['附加'] ?? 0);
    drawClippedText(ctx, `位置 ${selected.coord || '-'}  ·  主 ${mainAct} / 附 ${bonusAct}`, bx, rect.y + 109, bw, P.gold, '600 14px "PingFang SC", sans-serif');

    const tags = [
      ...(selected.statuses ?? []).map((s: Effect) => String(s.auxType ?? s.name ?? '')),
      ...(selected.buffs ?? []).map((b: Effect) => String(b.auxType ?? b.spellName ?? b.name ?? '')),
    ].filter(Boolean);
    drawClippedText(
      ctx,
      tags.length ? tags.slice(0, 3).join(' · ') : '状态良好',
      bx,
      rect.y + 134,
      bw,
      tags.length ? '#ffb6c8' : P.textMuted,
      '14px "PingFang SC", sans-serif',
    );

    if (rect.h >= 195 && c) {
      drawButton(
        this.host.stage,
        ctx,
        { x: bx, y: rect.y + rect.h - 40, w: bw, h: 32 },
        '角色百科',
        () => {
          this.wikiSerial = selected.serial;
          this.wikiSkillIndex = null;
          this.wikiSkillScroll = 0;
          this.overlay = 'wiki';
        },
        { fontSize: 15, radius: 16, bg: 'rgba(28,36,64,0.92)', border: P.borderBright },
      );
    }
  }

  private drawBoard(rect: Rect, room: MeleeBattleRoom, snapshot: Effect, actor?: Effect, selected?: Effect): void {
    const ctx = this.host.stage.ctx;
    const map = snapshot.map;
    const now = this.playback.time;
    const wall = Date.now();
    this.boardPoints.clear();
    drawGlassPanel(ctx, rect, { fill: THEME.surfaces.glassFillMuted });
    if (!map?.width || !map?.height) return;

    const actorControllerName =
      actor && actor.controller !== 'ai'
        ? room.members?.find(m => m.id === actor.controller)?.name ?? '玩家'
        : 'AI';
    const hint = this.cells.length
      ? '点击青绿色高亮格移动 · 再次轻点「移动」取消'
      : this.playback.blocked
        ? '战斗演出中…'
        : this.humanTurn
          ? '你的回合：轻点招式智能施放 · 长按招式/棋子唤出目标轮盘'
          : actor
            ? `等待 ${actor.name}（${actorControllerName}）行动…`
            : '等待行动…';
    drawClippedText(
      ctx,
      hint,
      rect.x + rect.w / 2,
      rect.y + 19,
      rect.w - 28,
      this.cells.length ? P.cyan : this.humanTurn ? P.gold : P.textSub,
      '600 15px "PingFang SC", sans-serif',
      'center',
      'middle',
    );

    const topPad = 44;
    const sidePad = 32;
    const bottomPad = 20;
    const rawCell = Math.min((rect.w - sidePad * 2) / map.width, (rect.h - topPad - bottomPad) / map.height);
    const cell = Math.floor(Math.min(60, rawCell));
    const gridW = cell * map.width;
    const gridH = cell * map.height;
    const x0 = Math.round(rect.x + (rect.w - gridW) / 2);
    const y0 = Math.round(rect.y + topPad + (rect.h - topPad - bottomPad - gridH) / 2);
    const bounds: Rect = { x: x0, y: y0, w: gridW, h: gridH };

    for (let x = 0; x < map.width; x++) {
      drawClippedText(ctx, String.fromCharCode(65 + x), x0 + (x + 0.5) * cell, y0 - 11, 22, P.textMuted, '600 13px sans-serif', 'center', 'middle');
    }
    for (let y = 0; y < map.height; y++) {
      drawClippedText(ctx, String(y + 1), x0 - 14, y0 + (y + 0.5) * cell, 22, P.textMuted, '600 13px sans-serif', 'center', 'middle');
    }
    const bt = THEME.surfaces.board;
    strokeRoundRect(ctx, x0 - 2, y0 - 2, gridW + 4, gridH + 4, 6, bt.frameBorder, 1.4);

    const center = (coord: string) => {
      const m = /^([A-Z])(\d+)$/.exec(coord);
      if (!m) return null;
      const gx = m[1].charCodeAt(0) - 65;
      const gy = Number(m[2]) - 1;
      return gx < 0 || gy < 0 || gx >= map.width || gy >= map.height
        ? null
        : { x: x0 + (gx + 0.5) * cell, y: y0 + (gy + 0.5) * cell };
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(bounds.x, bounds.y, bounds.w, bounds.h);
    ctx.clip();
    const cam = this.vfx.motion.shake2d(now, this.host.stage.feedback.settings, this.quality);
    if (cam.scale !== 1) {
      const cx = bounds.x + bounds.w / 2;
      const cy = bounds.y + bounds.h / 2;
      ctx.translate(cx + cam.x, cy + cam.y);
      ctx.scale(cam.scale, cam.scale);
      ctx.translate(-cx, -cy);
    } else if (cam.x !== 0 || cam.y !== 0) {
      ctx.translate(cam.x, cam.y);
    }

    const activeRing =
      this.ring &&
      ringPage(this.ring.options, this.ring.page).find(
        (_o, i) =>
          i ===
          ringHit(
            ringPoints(this.ring!.x, this.ring!.y, ringPage(this.ring!.options, this.ring!.page).length, this.host.stage.touchScale),
            this.ring!.px,
            this.ring!.py,
          ),
      );
    const activeTarget = activeRing?.value?.target;
    const targets = new Set(this.ring?.options.map(o => o.value?.target));

    // Zones colored by caster team (supports full A-Z columns)
    const zones = (snapshot.effects ?? []).flatMap((e: Effect) => {
      const c = e.type === 'zone' ? /^([A-Z])(\d+)$/.exec(e.center ?? '') : null;
      if (!c) return [];
      const srcUnit = (snapshot.units ?? []).find((u: Effect) => u.uid === e.sourceUserId);
      const vis = resolveMeleeTeamVisual(srcUnit?.team ?? e.sourceTeam ?? 'Y', snapshot);
      return [
        {
          x: c[1].charCodeAt(0) - 65,
          y: Number(c[2]) - 1,
          radius: Number(e.radius ?? 0),
          name: String(e.spellName ?? ''),
          fill: vis.zoneFill,
          stroke: vis.zoneStroke,
        },
      ];
    });

    const pulse = this.quality === 'minimal' ? 0.6 : 0.5 + 0.5 * Math.sin(wall / 360);
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const coord = String.fromCharCode(65 + x) + (y + 1);
        const px = x0 + x * cell;
        const py = y0 + y * cell;
        const usable = this.cells.includes(coord);
        const obstacle = Boolean(map.obstacles?.[coord]);

        ctx.fillStyle = obstacle ? bt.wall : (x + y) % 2 ? bt.cellDark : bt.cellLight;
        ctx.fillRect(px, py, cell, cell);
        for (const z of zones) {
          if (Math.max(Math.abs(z.x - x), Math.abs(z.y - y)) <= z.radius) {
            ctx.fillStyle = z.fill;
            ctx.fillRect(px, py, cell, cell);
          }
        }
        ctx.strokeStyle = bt.cellBorder;
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);

        if (usable) {
          ctx.fillStyle = `rgba(72, 214, 141, ${0.16 + pulse * 0.12})`;
          ctx.fillRect(px + 2, py + 2, cell - 4, cell - 4);
          ctx.strokeStyle = `rgba(92, 225, 208, ${0.55 + pulse * 0.35})`;
          ctx.lineWidth = 1.6;
          ctx.strokeRect(px + 2.5, py + 2.5, cell - 5, cell - 5);
          this.host.stage.addHitRegion({
            x: px,
            y: py,
            w: cell,
            h: cell,
            onTap: () => void this.run(() => this.submitAction({ command: `.a m ${coord}` })),
          });
        }
      }
    }

    for (const z of zones) {
      const zx = x0 + Math.max(0, z.x - z.radius) * cell;
      const zy = y0 + Math.max(0, z.y - z.radius) * cell;
      const zw = (Math.min(map.width - 1, z.x + z.radius) - Math.max(0, z.x - z.radius) + 1) * cell;
      const zh = (Math.min(map.height - 1, z.y + z.radius) - Math.max(0, z.y - z.radius) + 1) * cell;
      ctx.save();
      ctx.strokeStyle = z.stroke;
      ctx.globalAlpha = 0.55 + pulse * 0.25;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(zx + 2, zy + 2, zw - 4, zh - 4);
      ctx.setLineDash([]);
      if (z.name) {
        drawClippedText(ctx, z.name, zx + zw / 2, zy + 11, zw - 8, z.stroke, '600 13px "PingFang SC", sans-serif', 'center', 'middle');
      }
      ctx.restore();
    }

    this.vfx.anchors(ctx, snapshot as unknown as MeleeBattleRoom['snapshot'], center, cell, now, this.quality);
    const renderPoses = collapseClassicSummonPoses(
      classicPoses(snapshot as unknown as MeleeBattleRoom['snapshot'], this.playback.cues, now, this.quality),
      snapshot as unknown as MeleeBattleRoom['snapshot'],
    );
    const minimal = this.quality === 'minimal';

    for (const { pose, stackCount, memberUids } of renderPoses) {
      const u = pose.unit;
      if (pose.alpha <= 0) continue;
      const x = x0 + (pose.x + 0.5) * cell;
      const y = y0 + (pose.y + 0.5) * cell;
      for (const mid of memberUids) this.boardPoints.set(mid, { x, y });
      const c = this.character(u.serial);
      const vis = resolveMeleeTeamVisual(u.team, snapshot);
      const isActor = Boolean(actor && (u.uid === actor.uid || memberUids.includes(actor.uid)));
      const isSelected = Boolean(selected && (u.uid === selected.uid || memberUids.includes(selected.uid)));
      const isActiveTarget = Boolean(activeTarget && (u.uid === activeTarget || memberUids.includes(activeTarget)));
      const isTarget = memberUids.some(id => targets.has(id));
      const badgeR = classicUnitRadius(cell, Boolean(u.summon), u.size ?? 1);
      const border = isActiveTarget ? P.gold : isTarget ? P.emerald : isActor ? P.gold : vis.color;
      const deform = this.vfx.motion.deformation(u.uid, now, this.quality);
      const summonVisual = u.summon ? resolveSummonTokenVisual(u.name, c?.color ?? P.violet) : null;

      ctx.save();
      ctx.globalAlpha = pose.alpha;
      if (isActor) {
        ctx.beginPath();
        ctx.arc(x, y, badgeR + 4 + (minimal ? 0 : pulse * 2.2), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(244,200,106,${0.45 + pulse * 0.35})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      } else if (isSelected) {
        ctx.strokeStyle = 'rgba(92,225,208,0.72)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(x, y, badgeR + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0,0,0,.38)';
      ctx.beginPath();
      ctx.arc(x, y + badgeR * 0.62, badgeR * 0.78, 0, Math.PI * 2);
      ctx.fill();
      if (u.summon && !minimal) {
        ctx.strokeStyle = `${summonVisual?.accent ?? '#cca2ff'}78`;
        ctx.lineWidth = 1.1;
        traceHexagonPath(ctx, x, y + badgeR * 0.14, badgeR * 1.24);
        ctx.stroke();
      }
      ctx.translate(x + deform.x, y + deform.y);
      ctx.scale(pose.sx * deform.sx, pose.sy * deform.sy);
      if (u.summon && stackCount > 1) {
        drawSummonStackRings(ctx, 0, -2, badgeR, stackCount, vis.color, minimal);
      }
      drawEmblemBadge(
        ctx,
        0,
        -2,
        badgeR,
        summonVisual ? summonVisual.emblem : c?.emblem ?? 'star',
        summonVisual ? summonVisual.accent : c?.color ?? P.violet,
        border,
        undefined,
        u.summon,
      );
      if (deform.flashAlpha > 0.02) {
        ctx.fillStyle = deform.flashColor || '#ffffff';
        ctx.globalAlpha = pose.alpha * deform.flashAlpha;
        if (u.summon) {
          traceHexagonPath(ctx, 0, -2, badgeR * 1.06);
        } else {
          ctx.beginPath();
          ctx.arc(0, -2, badgeR, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.restore();
      if (deform.blockArc && !minimal) {
        const ang = Math.atan2(deform.blockArc.dy, deform.blockArc.dx);
        ctx.save();
        ctx.globalAlpha = pose.alpha * deform.blockArc.alpha;
        ctx.strokeStyle = '#8beeff';
        ctx.lineWidth = u.summon ? 2.4 : 3.2;
        ctx.beginPath();
        ctx.arc(x, y - 2, badgeR + (u.summon ? 4 : 6), ang - 0.85, ang + 0.85);
        ctx.stroke();
        ctx.restore();
      }

      const hitSize = cell * (u.size === 2 ? 2 : 1);
      const matchTargetUid = (list: string[]) => (list.includes(u.uid) ? u.uid : memberUids.find(id => list.includes(id)));
      if (this.humanTurn) {
        this.gestureRegion(
          { x: x - hitSize / 2, y: y - hitSize / 2, w: hitSize, h: hitSize },
          `melee-target:${u.uid}`,
          () =>
            this.choices.flatMap(choice =>
              choice.merged_options?.length
                ? choice.merged_options.flatMap(opt => {
                    const matched = matchTargetUid(opt.targets);
                    return matched ? [{ label: opt.label, value: { command: opt.command, target: matched } }] : [];
                  })
                : (() => {
                    const matched = matchTargetUid(choice.targets);
                    return matched
                      ? [
                          {
                            label: choice.name,
                            value: {
                              command: choice.recommended_command || choice.command,
                              target: matched,
                              ...(choice.recommended_params && Object.keys(choice.recommended_params).length
                                ? { params: choice.recommended_params }
                                : {}),
                            },
                          },
                        ]
                      : [];
                  })(),
            ),
          () => {
            this.inspected = u.uid;
          },
        );
      } else {
        this.host.stage.addHitRegion({
          x: x - hitSize / 2,
          y: y - hitSize / 2,
          w: hitSize,
          h: hitSize,
          onTap: () => {
            this.inspected = u.uid;
          },
        });
      }
    }

    this.vfx.motion.render(ctx, center, cell, now, this.host.stage.feedback.settings, this.quality, true);

    // Tactical bars & team-coded nameplates
    for (const { pose, stackCount, memberUids } of renderPoses) {
      if (pose.alpha <= 0) continue;
      const u = pose.unit;
      const vis = resolveMeleeTeamVisual(u.team, snapshot);
      const x = x0 + (pose.x + 0.5) * cell;
      const y = y0 + (pose.y + 0.5) * cell;
      const badgeR = classicUnitRadius(cell, Boolean(u.summon), u.size ?? 1);
      const isActor = Boolean(actor && (u.uid === actor.uid || memberUids.includes(actor.uid)));
      const deform = this.vfx.motion.deformation(u.uid, now, this.quality);

      ctx.save();
      ctx.globalAlpha = pose.alpha;
      const barWidth = classicBarWidth(cell, Boolean(u.summon), u.size ?? 1);
      const hpH = u.summon ? 3.5 : 4.5;
      const bottom = y + badgeR + 2;
      const barX = x - barWidth / 2 + deform.hpBarShake;
      fillRoundRect(ctx, barX - 1, bottom - 1, barWidth + 2, hpH + 4, 2, 'rgba(8,11,24,0.90)');
      drawProgressBar(ctx, barX, bottom, barWidth, hpH, pose.lagHp / Math.max(1, u.hp_max), '#13182d', deform.hpBarFlash > 0.2 ? '#ffffff' : P.gold, 2);
      drawProgressBar(ctx, barX, bottom, barWidth, hpH, u.hp / Math.max(1, u.hp_max), 'rgba(0,0,0,0)', vis.barColor, 2);
      if (deform.hpBarFlash > 0.05) {
        ctx.save();
        ctx.globalAlpha = pose.alpha * deform.hpBarFlash * 0.7;
        fillRoundRect(ctx, barX, bottom, barWidth, hpH, 2, '#ffffff');
        ctx.restore();
      }

      const nameY = y - badgeR - (u.summon ? 7 : 9);
      const nameFs = resolveFontSize(cell >= 46 ? 13 : 11, { min: 10, max: 15 });
      ctx.font = `700 ${nameFs}px "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = 'rgba(8,11,24,0.92)';
      const displayName = `${u.team}·${u.name}`;
      ctx.strokeText(displayName, x, nameY, cell * 1.7);
      ctx.fillStyle = isActor ? P.gold : vis.color;
      ctx.fillText(displayName, x, nameY, cell * 1.7);
      if (u.summon && stackCount > 1) {
        drawSummonStackBadge(ctx, x, y - 2, badgeR, stackCount, '#ffd875', true);
      }
      ctx.restore();
    }

    if (activeTarget) {
      const origin = this.boardPoints.get(this.turn?.uid);
      const tip = this.boardPoints.get(activeTarget);
      if (origin && tip) {
        ctx.save();
        ctx.strokeStyle = P.gold;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    this.vfx.motion.renderVignette(ctx, bounds, now, this.quality);
    this.vfx.feedback(ctx, this.playback.cues, snapshot as unknown as MeleeBattleRoom['snapshot'], center, cell, now, this.quality, bounds);
    ctx.restore();
  }

  private renderInitiativeStrip(rect: Rect, room: MeleeBattleRoom, snapshot: Effect, units: Effect[], actor?: Effect): void {
    const ctx = this.host.stage.ctx;
    drawGlassPanel(ctx, rect);
    const teams: MeleeTeamSummary[] = snapshot.teams ?? [];
    const aliveTeams = teams.filter(t => !t.eliminated).length;
    drawClippedText(ctx, '先攻顺序', rect.x + 14, rect.y + 22, 110, P.textMain, '700 17px "PingFang SC", sans-serif');
    drawClippedText(ctx, `存活 ${aliveTeams} 队`, rect.x + rect.w - 14, rect.y + 22, 110, P.cyan, '600 15px "PingFang SC", sans-serif', 'right');

    const base = (snapshot.initiative ?? [])
      .map((e: Effect) => units.find(u => u.uid === (e.baseUserId || e.userId)))
      .filter(Boolean) as Effect[];
    const rows = base.length ? [...new Map(base.map(u => [u.uid, u])).values()] : units;
    const body: Rect = { x: rect.x + 8, y: rect.y + 38, w: rect.w - 16, h: rect.h - 46 };
    const rowH = 48;
    const contentH = rows.length * rowH;
    this.initiativeScroll = Math.max(0, Math.min(this.initiativeScroll, Math.max(0, contentH - body.h)));

    ctx.save();
    ctx.beginPath();
    ctx.rect(body.x, body.y, body.w, body.h);
    ctx.clip();
    rows.forEach((u, i) => {
      const y = body.y + i * rowH - this.initiativeScroll;
      if (y + rowH <= body.y || y >= body.y + body.h) return;
      const isActor = u.uid === actor?.uid;
      const isInspected = u.uid === this.inspected;
      const dead = u.life_state === 'defeated' || u.hp <= 0;
      const vis = resolveMeleeTeamVisual(u.team, snapshot);
      const card: Rect = { x: body.x + 2, y: y + 2, w: body.w - (contentH > body.h ? 10 : 4), h: rowH - 5 };

      fillRoundRect(ctx, card.x, card.y, card.w, card.h, 8, isActor ? hexToRgba(P.violet, THEME.isLight ? 0.16 : 0.30) : dead ? THEME.surfaces.disabledBg : P.bgCard);
      strokeRoundRect(ctx, card.x, card.y, card.w, card.h, 8, isActor ? P.gold : isInspected ? vis.color : P.border, isActor ? 1.5 : 1);
      fillRoundRect(ctx, card.x + 1, card.y + 5, 3.5, card.h - 10, 2, dead ? THEME.surfaces.disabledBorder : vis.color);

      const prefix = isActor ? '▶ ' : '';
      drawClippedText(ctx, `${prefix}[${u.team}] ${u.name}`, card.x + 10, card.y + 14, card.w - 64, dead ? P.textMuted : isActor ? P.gold : P.textMain, '700 15px "PingFang SC", sans-serif');

      const ctrlTag = u.controller === room.me ? '我' : u.controller === 'ai' ? 'AI' : '友';
      const ctrlColor = u.controller === room.me ? P.gold : u.controller === 'ai' ? P.textSub : P.violet;
      drawPill(ctx, card.x + card.w - 42, card.y + 5, 34, 19, P.bgPanel, ctrlColor, ctrlTag, ctrlColor, 13);

      drawProgressBar(ctx, card.x + 10, card.y + card.h - 11, card.w - 60, 4, u.hp / Math.max(1, u.hp_max), P.bgInput, dead ? THEME.surfaces.disabledBorder : vis.barColor, 2);
      drawClippedText(ctx, dead ? '阵亡' : `${u.hp}`, card.x + card.w - 8, card.y + card.h - 9, 44, dead ? P.rose : P.textSub, '600 13px sans-serif', 'right');

      if (card.y >= body.y - 4 && card.y + card.h <= body.y + body.h + 4) {
        this.host.stage.addHitRegion({
          x: card.x,
          y: Math.max(card.y, body.y),
          w: card.w,
          h: Math.min(card.y + card.h, body.y + body.h) - Math.max(card.y, body.y),
          onTap: () => {
            this.inspected = u.uid;
          },
        });
      }
    });
    ctx.restore();

    this.host.stage.addScrollZone({
      ...body,
      key: 'melee-initiative',
      contentHeight: contentH,
      getOffset: () => this.initiativeScroll,
      onScroll: v => {
        this.initiativeScroll = v;
      },
    });
  }

  private renderMeleeResult(rect: Rect, room: MeleeBattleRoom, snapshot: Effect): void {
    const ctx = this.host.stage.ctx;
    drawGlassPanel(ctx, rect, { radius: 16, fill: THEME.surfaces.glassFillSolid, border: P.gold });
    const res = room.classic_melee.result ?? room.snapshot.result;
    const winnerVis = resolveMeleeTeamVisual(res?.winner ?? 'Y', snapshot);
    const aid = this.host.getAccountId();
    const earned = aid ? room.classic_melee.rewards?.[aid] ?? 0 : 0;

    drawClippedText(
      ctx,
      `混战结算 · ${winnerVis.name} 夺冠！`,
      rect.x + rect.w / 2,
      rect.y + 34,
      rect.w - 36,
      P.gold,
      '700 24px "PingFang SC", sans-serif',
      'center',
      'middle',
    );
    const sub = earned > 0
      ? `本场获得名次奖励：+${earned} 金币`
      : room.classic_melee.sandbox && !room.classic_melee.local
        ? '联机沙盒模式不计金币奖励'
        : '观战或未出手无金币奖励';
    drawClippedText(ctx, sub, rect.x + rect.w / 2, rect.y + 64, rect.w - 36, earned > 0 ? P.emerald : P.textSub, '600 16px "PingFang SC", sans-serif', 'center', 'middle');

    const placements = room.classic_melee.result?.placements ?? (res as Effect)?.placements ?? [];
    const teams: MeleeTeamSummary[] = snapshot.teams ?? [];
    const rowH = Math.min(54, Math.floor((rect.h - 160) / Math.max(1, placements.length)));
    placements.forEach((p: { rank: number; team: string; status: string; eliminated_round?: number | null; ratio?: number }, idx: number) => {
      const y = rect.y + 88 + idx * (rowH + 6);
      const vis = resolveMeleeTeamVisual(p.team, snapshot);
      const tSummary = teams.find(t => t.id === p.team);
      const r: Rect = { x: rect.x + 24, y, w: rect.w - 48, h: rowH };
      fillRoundRect(ctx, r.x, r.y, r.w, r.h, 10, idx === 0 ? 'rgba(62,48,96,0.92)' : P.bgCard);
      strokeRoundRect(ctx, r.x, r.y, r.w, r.h, 10, idx === 0 ? P.gold : vis.color, idx === 0 ? 1.8 : 1);
      drawClippedText(ctx, placementMedalLabel(p.rank), r.x + 14, r.y + r.h / 2, 92, placementMedalColor(p.rank), '700 17px "PingFang SC", sans-serif', 'left', 'middle');
      drawClippedText(
        ctx,
        `${vis.name}（${tSummary?.owner_name ?? 'AI'}）`,
        r.x + 110,
        r.y + r.h / 2,
        r.w - 260,
        vis.color,
        '700 17px "PingFang SC", sans-serif',
        'left',
        'middle',
      );
      const rightLabel = p.status === 'alive'
        ? `存活 · 血比 ${Math.round((p.ratio ?? 0) * 100)}%`
        : p.eliminated_round
          ? `第 ${p.eliminated_round} 轮淘汰`
          : '已淘汰';
      drawClippedText(ctx, rightLabel, r.x + r.w - 14, r.y + r.h / 2, 140, P.textSub, '600 15px "PingFang SC", sans-serif', 'right', 'middle');
    });

    drawButton(
      this.host.stage,
      ctx,
      { x: rect.x + rect.w / 2 - 96, y: rect.y + rect.h - 58, w: 192, h: 46 },
      '返回混战大厅',
      () => void this.run(() => this.leaveBattle()),
      { bg: P.violetDark, border: P.gold, radius: 23, fontSize: 19 },
    );
  }

  private renderTacticalCluster(left: number, room: MeleeBattleRoom, selected?: Effect, actor?: Effect): void {
    const ctx = this.host.stage.ctx;
    const dimmed = !this.humanTurn;
    const moveActive = this.cells.length > 0;
    const moveRem = Number(actor?.move_remaining ?? 0);
    const layout = this.host.stage.battleLayout;
    const moveCircle = resolveTacticalButton('move', left, layout);
    const itemsCircle = resolveTacticalButton('items', left, layout);
    const reactionCircle = resolveTacticalButton('reaction', left, layout);
    const endCircle = resolveTacticalButton('end', left, layout);

    drawCircleButton(
      this.host.stage,
      ctx,
      moveCircle,
      '移动',
      () => {
        if (this.cells.length) {
          this.cells = [];
          return;
        }
        void this.run(async () => {
          const r = await api<Effect>(`/rooms/${room.code}/options`, {
            method: 'POST',
            data: { revision: room.revision, command: 'move' },
          });
          if (this.battle?.revision === r.revision) this.cells = r.cells;
        });
      },
      {
        accent: P.cyan,
        motif: 'wing',
        active: moveActive,
        pulse: moveActive,
        sublabel: moveActive ? '取消' : this.humanTurn && moveRem > 0 ? `${moveRem}步` : undefined,
        sublabelColor: P.cyan,
        disabled: !this.humanTurn || this.busy,
        dimmed,
        fontSize: Math.round(19 * layout.scale),
      },
    );

    const cakeCount = (this.turn?.cake_options ?? []).reduce((sum: number, item: Effect) => sum + Number(item.count ?? 0), 0);
    const cakeDisabled = !this.humanTurn || this.busy || Boolean(this.turn?.cake_unavailable_reason);
    drawCircleButton(
      this.host.stage,
      ctx,
      itemsCircle,
      '道具',
      () => {
        this.overlayScroll = 0;
        this.overlay = 'items';
      },
      {
        accent: '#f2a666',
        motif: 'cake',
        sublabel: '食/赠',
        badge: cakeCount > 0 ? `×${cakeCount}` : undefined,
        badgeColor: '#ffd29d',
        disabled: cakeDisabled,
        dimmed,
        fontSize: Math.round(18 * layout.scale),
      },
    );

    const who =
      selected?.controller === room.me
        ? selected
        : actor?.controller === room.me
          ? actor
          : this.units().find(u => u.controller === room.me);
    const policy = who?.auto_reaction?.choice ?? 'auto';
    drawCircleButton(
      this.host.stage,
      ctx,
      reactionCircle,
      '反应',
      () => {
        if (!who) return;
        const all: string[] = ['auto', ...(who.reaction_choices ?? [])];
        void this.run(() =>
          this.controlBattle('reaction', { uid: who.uid, choice: all[(all.indexOf(policy) + 1) % all.length] }),
        );
      },
      {
        accent: P.violet,
        motif: 'ward',
        sublabel: REACTION_LABELS[policy] ?? '自动',
        sublabelColor: '#d2c7ff',
        disabled: !who || this.busy,
        fontSize: Math.round(18 * layout.scale),
      },
    );

    const mainSpent = this.humanTurn && Number(actor?.actions?.['主动'] ?? 1) <= 0;
    drawCircleButton(
      this.host.stage,
      ctx,
      endCircle,
      '结束',
      () => void this.run(() => this.submitAction({ command: '.i end' })),
      {
        accent: P.gold,
        motif: 'star',
        sublabel: '回合',
        sublabelColor: P.gold,
        active: mainSpent,
        pulse: mainSpent,
        disabled: !this.humanTurn || this.busy,
        dimmed,
        fontSize: Math.round(21 * layout.scale),
      },
    );
  }

  private skillVisual(skill: Effect): { accent: string; motif: SkillVfx[0]; badge?: string; badgeColor?: string } {
    if (skill.index === 0) return { accent: P.gold, motif: 'slash', badge: '主', badgeColor: P.gold };
    const sig = signatureFor(skill.skill_id === 'Y6-S001' ? 'Y60-S001' : skill.skill_id);
    let accent = sig ? sig[1] : P.violet;
    let motif: SkillVfx[0] = sig ? sig[0] : 'flare';
    if (!sig) {
      const effects: Effect[] = skill.effects ?? [];
      if (skill.timing === '3') { accent = P.cyan; motif = 'star'; }
      else if (effects.some(e => e.type === 19 || e.type === 2)) { accent = P.emerald; motif = 'flower'; }
      else if (effects.some(e => e.type === 8 || e.type === 5)) { accent = '#82d8ff'; motif = 'ward'; }
      else if (effects.some(e => e.type === 12)) { accent = '#c7a4ff'; motif = 'summon'; }
      else { accent = '#f2a46c'; motif = 'flare'; }
    }
    const badge = skill.once
      ? '终'
      : skill.mp_cost && String(skill.mp_cost) !== '0'
        ? `${skill.mp_cost}MP`
        : skill.san_cost && String(skill.san_cost) !== '0'
          ? `${skill.san_cost}SAN`
          : undefined;
    return { accent, motif, badge, badgeColor: skill.once ? P.gold : '#b4c6ff' };
  }

  private arcAngles(count: number, startDeg: number, endDeg: number, fullCount: number): number[] {
    if (count <= 0) return [];
    if (count === 1) return [(startDeg + endDeg) / 2];
    const step = (endDeg - startDeg) / Math.max(1, fullCount - 1);
    const span = step * (count - 1);
    const mid = (startDeg + endDeg) / 2;
    return Array.from({ length: count }, (_, i) => mid - span / 2 + i * step);
  }

  private targetName(uid: string): string {
    const u = this.units().find(unit => unit.uid === uid);
    if (u) return `[${u.team}] ${u.name}${u.coord ? ` ${u.coord}` : ''}`;
    const grave = (this.battle?.snapshot.graveyard ?? []).find((g: Effect) => g.uid === uid);
    return grave?.name ?? grave?.entry?.name ?? uid;
  }

  private renderSkillWheel(right: number, room: MeleeBattleRoom, actor?: Effect): void {
    const ctx = this.host.stage.ctx;
    const skills: Effect[] = (this.turn?.skills ?? []).filter((s: Effect) => s.index === 0 || /[23]/.test(s.timing));
    const basic = skills.find(s => s.index === 0);
    const spells = skills.filter(s => s.index !== 0);
    const dimmed = !this.humanTurn;
    const wheel = resolveWheelAnchor(right, this.host.stage.battleLayout);
    const cx0 = wheel.cx;
    const cy0 = wheel.cy;
    const r0 = wheel.r0;
    const wScale = wheel.scale;

    const drawSkillOrb = (skill: Effect, circle: Circle, isPrimary = false) => {
      const choice = () => this.choices.find(c => c.command === skill.command);
      const openSelector = () => {
        const c = choice();
        if (!c) {
          this.host.stage.showToast(this.choicesRevision === room.revision ? '无合法目标' : '正在读取合法目标');
          return;
        }
        this.targetRevision = room.revision;
        if (c.merged_options?.length) {
          this.optionActions = c.merged_targeted
            ? c.merged_options.flatMap(opt =>
                opt.targets.map(t => ({
                  label: `${opt.label} → ${this.targetName(t)}`,
                  action: { command: opt.command, target: t },
                })),
              )
            : c.merged_options.map(opt => ({ label: opt.label, action: { command: opt.command } }));
        } else {
          this.optionActions = c.targets.length
            ? c.targets.map(t => ({ label: this.targetName(t), action: { command: c.recommended_command || c.command, target: t } }))
            : [{ label: `确认施放 ${skill.name}`, action: { command: c.recommended_command || c.command } }];
        }
        this.overlayScroll = 0;
        this.overlay = 'targets';
      };
      const tap = () => {
        const c = choice();
        if (!c) {
          this.host.stage.showToast(this.choicesRevision === room.revision ? '无合法目标' : '正在读取合法目标');
          return;
        }
        if (c.merged_options?.length) {
          const best = c.merged_options[0];
          void this.run(() => this.submitAction({ command: best.command, target: best.recommended || undefined }));
          return;
        }
        const params = c.recommended_params && Object.keys(c.recommended_params).length ? c.recommended_params : undefined;
        void this.run(() =>
          this.submitAction({
            command: c.recommended_command || c.command,
            target: c.recommended || undefined,
            ...(params ? { params } : {}),
          }),
        );
      };
      const disabled = !this.humanTurn || this.busy || !skill.available;
      const visual = this.skillVisual(skill);
      const label = isPrimary && skill.name === '基本攻击' ? '普攻' : skill.name;
      drawCircleButton(this.host.stage, ctx, circle, label, tap, {
        accent: visual.accent,
        motif: visual.motif,
        badge: visual.badge,
        badgeColor: visual.badgeColor,
        sublabel: isPrimary ? '基本攻击' : undefined,
        sublabelColor: P.gold,
        cooldown: Number(skill.cooldown ?? 0),
        pulse: isPrimary && !disabled,
        disabled,
        dimmed,
        skipHit: true,
        fontSize: isPrimary ? 21 : circle.r >= 32 ? 17 : 15,
      });
      if (!disabled) {
        this.gestureRegion(
          { x: circle.cx - circle.r, y: circle.cy - circle.r, w: circle.r * 2, h: circle.r * 2 },
          `melee-skill:${skill.command}`,
          () => {
            const c = choice();
            if (c?.merged_options?.length) {
              return c.merged_options.map(opt => ({
                label: opt.label,
                value: { command: opt.command, target: opt.recommended || undefined },
              }));
            }
            return (c?.targets ?? []).map(t => ({ label: this.targetName(t), value: { command: skill.command, target: t } }));
          },
          tap,
          circle,
          openSelector,
        );
      }
    };

    const pageSize = 5;
    const pageCount = Math.max(1, Math.ceil(spells.length / pageSize));
    const page = Math.min(this.skillPage, pageCount - 1);
    const visible = spells.slice(page * pageSize, page * pageSize + pageSize);
    const angles = this.arcAngles(visible.length, 168, 280, 5);
    visible.forEach((skill, i) => {
      const rad = (angles[i] * Math.PI) / 180;
      drawSkillOrb(skill, {
        cx: cx0 + Math.cos(rad) * Math.round(158 * wScale),
        cy: cy0 + Math.sin(rad) * Math.round(158 * wScale),
        r: Math.round(33 * wScale),
      });
    });
    if (spells.length > pageSize) {
      drawCircleButton(
        this.host.stage,
        ctx,
        { cx: Math.round(cx0 - 164 * wScale), cy: Math.round(cy0 - 156 * wScale), r: Math.round(26 * wScale) },
        `${page + 1}/${pageCount}`,
        () => {
          this.skillPage = (page + 1) % pageCount;
        },
        { accent: P.gold, sublabel: '换页', fontSize: 15 },
      );
    }

    if (basic) {
      drawSkillOrb(basic, { cx: cx0, cy: cy0, r: r0 }, true);
    } else {
      drawCircleButton(this.host.stage, ctx, { cx: cx0, cy: cy0, r: r0 }, '普攻', () => {}, {
        accent: P.gold,
        motif: 'slash',
        sublabel: actor ? '等待中' : '待命',
        disabled: true,
        dimmed: true,
        fontSize: 20,
      });
    }
  }

  private gestureRegion(
    rect: Rect,
    key: string,
    options: () => RingOption<Action>[],
    tap: () => void,
    circle?: Circle,
    holdSelector?: () => void,
  ): void {
    const revision = this.battle?.revision ?? -1;
    const begin = (x: number, y: number, fromHold: boolean) => {
      if (!this.foreground || this.battle?.revision !== revision) return;
      const list = options();
      if (!list.length && fromHold && holdSelector) {
        this.cancelGesture();
        holdSelector();
        return;
      }
      if (this.ringKey !== key) {
        this.ringPage = 0;
        this.ringKey = key;
      }
      this.ring = { x, y, px: x, py: y, page: this.ringPage, revision, options: list };
    };
    this.host.stage.addHitRegion({
      ...rect,
      circle,
      onTap: tap,
      onHold: (x, y) => begin(x, y, true),
      onDragStart: () => begin(circle ? circle.cx : rect.x + rect.w / 2, circle ? circle.cy : rect.y + rect.h / 2, false),
      onDragMove: (x, y) => {
        if (this.ring) {
          this.ring.px = x;
          this.ring.py = y;
        }
      },
      onDragCancel: () => this.cancelGesture(),
      onDrop: (x, y) => {
        if (!this.ring) return;
        const ring = this.ring;
        this.ring = null;
        const page = ringPage(ring.options, ring.page);
        if (Math.hypot(x - ring.x, y - ring.y) < 25) {
          if (holdSelector) holdSelector();
          return;
        }
        const opt = page[ringHit(ringPoints(ring.x, ring.y, page.length, this.host.stage.touchScale), x, y)];
        if (opt?.next) {
          this.ringPage++;
          this.host.stage.showToast('再按住查看下一组');
        }
        if (opt?.value) void this.run(() => this.submitAction(opt.value!, ring.revision));
      },
    });
  }

  private renderRing(): void {
    if (!this.ring) return;
    const r = this.ring;
    const ctx = this.host.stage.ctx;
    const options = ringPage(r.options, r.page);
    const points = ringPoints(r.x, r.y, options.length, this.host.stage.touchScale);
    const hovered = ringHit(points, r.px, r.py);
    ctx.save();
    const width = options.length >= 4 ? 112 : 154;
    const height = 44;
    points.forEach((p, i) => {
      const opt = options[i];
      const isHover = i === hovered;
      fillRoundRect(ctx, p.x - width / 2, p.y - height / 2, width, height, height / 2, isHover ? hexToRgba(P.violet, 0.28) : THEME.surfaces.glassFillSolid);
      strokeRoundRect(ctx, p.x - width / 2, p.y - height / 2, width, height, height / 2, isHover ? P.gold : P.borderBright, isHover ? 2 : 1.3);
      drawClippedText(ctx, opt.label, p.x, p.y, width - 14, isHover ? P.gold : P.textMain, '700 15px "PingFang SC", sans-serif', 'center', 'middle');
    });
    ctx.restore();
  }

  // ── Overlays (Log / Items / Targets / Wiki) ──

  private renderOverlay(left: number, right: number): void {
    const ctx = this.host.stage.ctx;
    ctx.fillStyle = THEME.surfaces.scrim;
    ctx.fillRect(0, 0, 1280, 720);
    const box: Rect = { x: left + 120, y: 78, w: right - left - 240, h: 564 };
    drawGlassPanel(ctx, box, { radius: 16, fill: THEME.surfaces.glassFillSolid, border: P.borderBright });

    const titles: Record<OverlayKind, string> = {
      '': '',
      log: '混战战斗日志',
      items: '使用 / 给予道具',
      targets: '选择目标与招式',
      wiki: `角色百科 · ${this.charName(this.wikiSerial)}`,
    };
    this.label(titles[this.overlay], box.x + 22, box.y + 28, box.w - 140, P.gold, 21);
    this.button({ x: box.x + box.w - 106, y: box.y + 10, w: 88, h: 38 }, '关闭', () => {
      this.overlay = '';
    });

    const body: Rect = { x: box.x + 18, y: box.y + 58, w: box.w - 36, h: box.h - 74 };

    if (this.overlay === 'log') {
      const lines = this.logs.flatMap(entry => wrapCanvasLines(ctx, entry, body.w - 24, '16px "PingFang SC", sans-serif'));
      const rowH = 26;
      const contentH = lines.length * rowH;
      this.overlayScroll = Math.max(0, Math.min(this.overlayScroll, Math.max(0, contentH - body.h)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(body.x, body.y, body.w, body.h);
      ctx.clip();
      lines.forEach((line, idx) => {
        const y = body.y + idx * rowH - this.overlayScroll;
        if (y + rowH >= body.y && y <= body.y + body.h) {
          this.label(line, body.x + 8, y + 12, body.w - 16, line.includes('队伍淘汰') ? P.gold : P.textMain, 16);
        }
      });
      ctx.restore();
      this.host.stage.addScrollZone({
        ...body,
        key: 'melee-log',
        contentHeight: contentH,
        getOffset: () => this.overlayScroll,
        onScroll: v => {
          this.overlayScroll = v;
        },
      });
      return;
    }

    if (this.overlay === 'items' && this.battle) {
      const cakes: Effect[] = this.turn?.cake_options ?? [];
      const actor = this.units().find(u => u.uid === this.turn?.uid);
      const allies = this.units().filter(u => actor && u.team === actor.team && u.uid !== actor.uid && !u.summon && u.hp > 0);
      let y = body.y + 8;
      cakes.forEach(cake => {
        this.button(
          { x: body.x, y, w: body.w, h: 46 },
          `食用 ${cake.item}（${cake.source === 'shared' ? '共享' : '个人'} ×${cake.count}）`,
          () => void this.run(() => this.submitAction({ command: '.a eat', cake_item: cake.item, cake_source: cake.source })),
          true,
          this.busy,
        );
        y += 54;
      });
      allies.forEach(ally => {
        this.button(
          { x: body.x, y, w: body.w, h: 46 },
          `给予蛋糕 → ${ally.name} (HP ${ally.hp}/${ally.hp_max})`,
          () => void this.run(() => this.submitAction({ command: '.a give', target: ally.uid })),
          false,
          this.busy,
        );
        y += 54;
      });
      return;
    }

    if (this.overlay === 'targets') {
      const rowH = 52;
      const contentH = this.optionActions.length * rowH;
      this.overlayScroll = Math.max(0, Math.min(this.overlayScroll, Math.max(0, contentH - body.h)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(body.x, body.y, body.w, body.h);
      ctx.clip();
      this.optionActions.forEach((opt, idx) => {
        const y = body.y + idx * rowH - this.overlayScroll;
        if (y + rowH >= body.y && y <= body.y + body.h) {
          this.button(
            { x: body.x, y, w: body.w - 8, h: 44 },
            opt.label,
            () => void this.run(() => this.submitAction(opt.action, this.targetRevision)),
            idx === 0,
            this.busy,
          );
        }
      });
      ctx.restore();
      this.host.stage.addScrollZone({
        ...body,
        key: 'melee-targets',
        contentHeight: contentH,
        getOffset: () => this.overlayScroll,
        onScroll: v => {
          this.overlayScroll = v;
        },
      });
      return;
    }

    if (this.overlay === 'wiki') {
      const ch = this.character(this.wikiSerial);
      if (!ch) return;
      const skills = ch.skills ?? [];
      if (this.wikiSkillIndex !== null && skills[this.wikiSkillIndex]) {
        const skill = skills[this.wikiSkillIndex];
        const detail = resolveClassicSkillDetail(ch, skill, []);
        this.button({ x: body.x, y: body.y, w: 120, h: 36 }, '← 技能列表', () => {
          this.wikiSkillIndex = null;
        });
        renderSkillDetailView(
          this.host.stage,
          { x: body.x, y: body.y + 44, w: body.w, h: body.h - 44 },
          detail,
          {
            key: 'melee-wiki-skill',
            get: () => this.wikiSkillScroll,
            set: v => {
              this.wikiSkillScroll = v;
            },
          },
          { accent: ch.color || P.violet, interactive: true },
        );
        return;
      }
      const headerH = 74;
      const accent = ch.color || P.violet;
      fillRoundRect(ctx, body.x, body.y, body.w, headerH, 10, P.bgCard);
      strokeRoundRect(ctx, body.x, body.y, body.w, headerH, 10, accent, 1.3);
      const wikiPortrait = portraitRegistry.get(ch.serial);
      if (wikiPortrait) {
        const ph = 60;
        const pw = 45;
        const px = body.x + 10;
        const py = body.y + Math.round((headerH - ph) / 2);
        drawPortraitWithEmblem(
          ctx,
          wikiPortrait,
          px,
          py,
          pw,
          ph,
          7,
          { name: ch.emblem || 'star', accent, border: accent, corner: 'bottom-right', badgeRadius: 10 },
          { focusY: 0.16 },
        );
        strokeRoundRect(ctx, px, py, pw, ph, 7, accent, 1.2);
      } else {
        drawEmblemBadge(ctx, body.x + 34, body.y + headerH / 2, 22, ch.emblem || 'star', accent);
      }
      this.label(`${ch.name}（${ch.serial}）· ${ch.role}`, body.x + 68, body.y + 22, body.w - 80, P.gold, 19);
      const summary = stripEncyclopediaMarkup(
        ch.traits?.map(t => `${t.name}：${t.description}`).join(' · ') || ch.basic || '',
      );
      this.label(summary, body.x + 68, body.y + 50, body.w - 80, P.textSub, 15);
      const listTop = body.y + headerH + 10;
      const listRect: Rect = { x: body.x, y: listTop, w: body.w, h: body.h - headerH - 10 };
      const rowH = 48;
      const contentH = skills.length * rowH;
      this.overlayScroll = Math.max(0, Math.min(this.overlayScroll, Math.max(0, contentH - listRect.h)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
      ctx.clip();
      skills.forEach((s, idx) => {
        const y = listRect.y + idx * rowH - this.overlayScroll;
        if (y + rowH >= listRect.y && y <= listRect.y + listRect.h) {
          this.button(
            { x: listRect.x, y, w: listRect.w - 8, h: 42 },
            `${s.name}（点击查看详情）`,
            () => {
              this.wikiSkillIndex = idx;
              this.wikiSkillScroll = 0;
            },
          );
        }
      });
      ctx.restore();
      this.host.stage.addScrollZone({
        ...listRect,
        key: 'melee-wiki-list',
        contentHeight: contentH,
        getOffset: () => this.overlayScroll,
        onScroll: v => {
          this.overlayScroll = v;
        },
      });
    }
  }
}
