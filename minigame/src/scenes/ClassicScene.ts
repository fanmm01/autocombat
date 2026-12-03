import { classicCatalog, classicRequest as api, classicRequestId, getClassicProfile, getClassicRoom,
  type BattleEvent, type Character, type ClassicChoice, type ClassicPoll, type ClassicProfile, type ClassicRoom, type Effect } from '../net/classicApi';
import { ClassicPlayback } from '../rendering/classicPlayback';
import { ClassicVfx, classicPoses, classifyClassicCueImpact } from '../rendering/classicVfx';
import {
  drawPortraitCircleWithEmblem,
  drawPortraitWithEmblem,
  portraitRegistry,
} from '../rendering/portraits';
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
import { classicSaveKey, recentClassicSaves, type ClassicSave } from '../components/classicSaves';
import {
  buildTournamentResults,
  extractPodium,
  filterSeriesList,
  findFocusRoundOffset,
  findFocusSeries,
  groupAdvancementSet,
  isSeriesFinished,
  isSeriesPlayable,
  qualificationZone,
  traceSeriesPath,
  type TournamentResultFilter,
  type TournamentSeriesFilter,
} from '../components/classicTournament';
import { DEFAULT_COMBAT_SPEED, PLAYBACK_SPEEDS, TOURNAMENT_SIMULATION_MODES, type PlaybackSpeed,
  type TournamentSimulationMode } from '@shared/shared/playbackSettings';
import { signatureFor, type SkillVfx } from '@shared/classic/skillVfx';
import { pickRandomRoster } from '@shared/classic/randomSelection';
import { resolveClassicSkillDetail, stripEncyclopediaMarkup } from '@shared/encyclopedia/skillDetail';
import { renderSkillDetailView, wrapCanvasLines } from '../components/skillDetailView';
import { readStorage, writeStorage } from '../platform/wechat/storage';
import { LongPoller } from '../net/poller';
import { PALETTE as P, THEME, Stage, drawButton, drawCircleButton, drawClippedText, drawEmblemBadge,
  drawGlassPanel, drawPill, drawProgressBar, fillRoundRect, hexToRgba, resolveFontSize, resolveTacticalButton,
  resolveWheelAnchor, strokeRoundRect, type Circle, type Rect } from '../rendering/ui';
import { ApiError, getSavedPlayerName } from '../platform/wechat/transport';

type Side = 'Y' | 'X' | 'spectator';
export type ClassicSetupMode = 'free' | 'tournament' | 'sandbox';
type Mode = ClassicSetupMode;
type Action = { command: string; target?: string; cake_item?: string; cake_source?: string; params?: Record<string, number | string> };
type Ring = { x: number; y: number; px: number; py: number; page: number; revision: number; options: RingOption<Action>[] };
const notice = '模拟沿用原规则；进入战斗后，主动食用／给予消耗主动作。';
const reactionLabels: Record<string, string> = { auto: '自动', dodge: '闪避', counter: '反击', block: '格挡' };
const formats: Record<string, string> = { playin12: '12 进 8', groups16: '16 队小组赛', hybrid12: '12 队混合淘汰',
  double16: '16 强双败', single16: '16 强单败', playin18: '18 队附加赛', groups18: '18 队小组赛', nba16: '两半区附加赛' };
const classicManualNotes: Record<string, string[]> = {
  Y14: [
    '【经典手动精简规则（仅玩家操控生效）】',
    '· 卡带切换：3 个形态切换合为 1 键（冷却与消耗不变）。',
    '· 魂斗罗：S弹幕·散射 / 集中合为 1 键。',
    '· 最终幻想：迅捷/勇气模式切换改为被动「自动架势」（敌人在 2 格内自动切勇气，否则切迅捷），重剑自动匹配当前架势，三连斩·散/聚合为 1 键。',
    '· 音速索尼克：音速冲刺改为被动（回合开始 MP≥5 时自动触发），金环回收自动按金环数释放壹/贰。',
  ],
  Y16: [
    '【经典手动精简规则（仅玩家操控生效）】',
    '· 灵感大爆发：改为常驻被动「灵感涌动」（每回合消耗 MP 后自动返还 1d3 MP）。',
    '· 切换兵武：法杖 / 弓 / 剑切换合为 1 键；月影召唤：虚假之月 / 月中的倒影合为 1 键。',
  ],
  Y17: [
    '【经典手动精简规则（仅玩家操控生效）】',
    '· 凝血式-幻 / 守 / 存、血染披风改为回合自动被动（血刃与护甲开局自动凝聚，低魔高血自动回蓝，轻伤自动疗愈）。',
    '· 祭炼式-破改为每场 1 次被动「祭炼遗愿」（首次生命归零时自动向敌方造成自身最大体力 50% 的必中贯穿伤害）。',
    '· 主动保留：血月斩击、血色突刺、污血战争、阿瑞卡纳律动。',
  ],
};

function classicSkillManualNotes(serial: string, skillName: string): string[] {
  const n = String(skillName || '');
  if (serial === 'Y14') {
    if (/(卡带|魂斗罗|最终幻想|音速索尼克)/.test(n) && !/(弹幕|模式|重剑|三连斩|冲刺|金环)/.test(n)) {
      return ['经典手动模式下，3 个卡带形态切换合为 1 键（冷却与消耗不变）。'];
    }
    if (/S弹幕/.test(n)) {
      return ['经典手动模式下，S弹幕·散射与集中合为 1 键释放。'];
    }
    if (/(迅捷模式|勇气模式)/.test(n)) {
      return ['经典手动模式下改为被动「自动架势」（敌人在 2 格内自动切勇气，否则切迅捷）。'];
    }
    if (/重剑/.test(n)) {
      return ['经典手动模式下自动匹配当前「自动架势」状态施放。'];
    }
    if (/三连斩/.test(n)) {
      return ['经典手动模式下，三连斩·散与重合为 1 键释放。'];
    }
    if (/音速冲刺/.test(n)) {
      return ['经典手动模式下改为被动（回合开始 MP≥5 时自动触发）。'];
    }
    if (/金环回收/.test(n)) {
      return ['经典手动模式下自动按当前金环数量释放壹/贰对应档位。'];
    }
  }
  if (serial === 'Y16') {
    if (/灵感大爆发/.test(n)) {
      return ['经典手动模式下改为常驻被动「灵感涌动」（每回合消耗 MP 后自动返还 1d3 MP）。'];
    }
    if (/(切换兵武|法杖|弓|剑)/.test(n) && !/(月|影)/.test(n)) {
      return ['经典手动模式下，法杖 / 弓 / 剑兵武切换合为 1 键。'];
    }
    if (/(虚假之月|月中的倒影)/.test(n)) {
      return ['经典手动模式下，虚假之月与月中的倒影合为 1 键召唤。'];
    }
  }
  if (serial === 'Y17') {
    if (/(凝血式-[幻守存]|血染披风)/.test(n)) {
      return ['经典手动模式下改为回合自动被动（血刃与护甲开局自动凝聚，低魔高血自动回蓝，轻伤自动疗愈）。'];
    }
    if (/祭炼式-破/.test(n)) {
      return ['经典手动模式下改为每场 1 次被动「祭炼遗愿」（首次生命归零时自动向敌方造成自身最大体力 50% 的必中贯穿伤害）。'];
    }
  }
  return [];
}

export class ClassicScene {
  private profile: ClassicProfile | null = null;
  private catalog: Character[] = [];
  private matches: Effect[] = [];
  private tournaments: Effect[] = [];
  private tournament: Effect | null = null;
  private room: ClassicRoom | null = null;
  private mode: Mode = 'free';
  private size = 1;
  private teams: Record<'Y' | 'X', string[]> = { Y: [], X: [] };
  private rosterSide: 'Y' | 'X' = 'Y';
  private side: Side = 'Y';
  private selected: string[] = [];
  private inspected = '';
  private view: 'setup' | 'tournament' | 'room' = 'setup';
  private overlay: 'wiki' | 'settings' | 'log' | 'saves' | 'items' | 'targets' | 'control' | 'fallen' | '' = '';
  private lastOverlay: 'wiki' | 'settings' | 'log' | 'saves' | 'items' | 'targets' | 'control' | 'fallen' | '' = '';
  private wiki = '';
  private lastWikiSerial = '';
  private wikiSkillIndex: number | null = null;
  private wikiSkillScroll = 0;
  private wikiReturnOverlay: 'fallen' | '' = '';
  private trackedControlled = new Map<string, { name: string; team: 'Y' | 'X' }>();
  private deathPromptedUids = new Set<string>();
  private pendingFallen: { names: string[]; side: 'Y' | 'X' } | null = null;
  private fallenNotice: { names: string[]; side: 'Y' | 'X' } | null = null;
  private fallenPaused = false;
  private busy = false;
  private runToken = 0;
  private active = false;
  private foreground = true;
  private epoch = 0;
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
  private scroll = 0;
  private initiativeScroll = 0;
  private prepScroll = 0;
  private rosterOffset = 0;
  private navigation = 0;
  private skillPage = 0;
  private parameterSkill: Effect | null = null;
  private parameters: Record<string, number | string> = {};
  private targetRevision = -1;
  private boardPoints = new Map<string, { x: number; y: number }>();
  private playoff: Effect = { format: 'playin12', draw: 'weighted', display: 'graph', reset_final: false, round_bo: {} };
  private preview: Effect[] = [];
  private seeds: number | undefined;
  private tournamentTab = '排名';
  private tournamentSimulationMode: TournamentSimulationMode = 'direct';
  private series = '';
  private bracketOffset = 0;
  private groupFilter = 'ALL';
  private seriesFilter: TournamentSeriesFilter = 'all';
  private resultFilter: TournamentResultFilter = 'all';
  private replayModal: { title: string; lines: string[]; logs: string[]; tab: 'hp' | 'logs'; live: boolean } | null = null;
  private advanceAfterFollow = false;
  private readonly poller: LongPoller;
  private readonly playback = new ClassicPlayback();
  private readonly vfx = new ClassicVfx();
  private readonly cutin = new UltimateCutinPlayer();
  private readonly motionQuality = new MotionQuality();
  private quality: Quality = 'standard';
  private baselineNext = false;
  private roomSession = 0;
  private recovery: Promise<void> | null = null;
  private resultSounded = true;
  private openingAt = 0;

  get animating(): boolean { return this.view === 'room' && (this.playback.animating || this.cutin.hasActive); }

  constructor(
    private stage: Stage,
    private back: () => void,
    private getAccountId: () => string | null = () => null,
    private openMelee?: () => void,
  ) {
    this.poller = new LongPoller(() => this.poll(), err => {
      if (this.active && this.foreground) this.stage.showToast(err.message);
    });
  }

  onEnter(initialMode?: ClassicSetupMode): void {
    this.active = true;
    this.epoch++;
    this.navigation++;
    this.busy = false;
    this.view = 'setup';
    if (initialMode) {
      if (this.mode !== initialMode) {
        this.rosterSide = 'Y';
        this.teams = { Y: [], X: [] };
      }
      this.mode = initialMode;
    }
    this.room = null;
    this.roomSession++; this.playback.reset(null); this.vfx.clear(); this.cutin.clear(); this.motionQuality.reset();
    void portraitRegistry.ensureSubpackage();
    this.stage.feedback.setCombat(false);
    this.stage.bgm.setSceneContext('setup');
    this.tournament = null;
    this.overlay = '';
    this.wikiSkillIndex = null;
    this.wikiSkillScroll = 0;
    this.wikiReturnOverlay = '';
    this.resetFallenState();
    this.advanceAfterFollow = false;
    this.profile = null;
    this.rosterOffset = 0;
    void this.run(async () => {
      const epoch = this.epoch;
      const navigation = this.navigation, account = this.getAccountId();
      const [profile, catalog, matches, tournaments, settings] = await Promise.all([
        getClassicProfile(), classicCatalog(), api<{ matches: Effect[] }>('/classic/matches'),
        this.fetchClassicTournaments(), api<Effect>('/settings').catch((): Effect => ({})),
      ]);
      if (epoch !== this.epoch || account !== this.getAccountId()) return;
      this.profile = profile;
      this.catalog = catalog;
      portraitRegistry.preload(catalog.map(c => c.serial));
      this.matches = matches.matches;
      this.tournaments = tournaments;
      const defaults = settings.values?.PLAYOFF_CONFIG ?? settings.effective?.PLAYOFF_CONFIG ?? settings.PLAYOFF_CONFIG;
      if (defaults) this.playoff = defaults;
      if (account && this.foreground && this.view === 'setup' && !this.overlay && navigation === this.navigation)
        await this.restoreRecent(account, navigation);
    });
  }

  onLeave(): void {
    this.navigation++;
    this.active = false; this.epoch++; this.roomSession++; this.poller.stop(); this.cancelGesture();
    this.playback.reset(null); this.vfx.clear(); this.cutin.clear(); this.recovery = null; this.stage.feedback.setCombat(false); this.stage.cancelTouch();
  }
  setForeground(value: boolean): void {
    this.foreground = value;
    this.roomSession++; this.baselineNext = true; this.recovery = null;
    this.choicesLoading = -1; this.choicesRevision = -1;
    this.playback.reset(this.room); this.vfx.clear(); this.cutin.clear(); this.motionQuality.reset(); this.cancelGesture();
    this.stage.cancelTouch(); this.busy = false;
    this.poller.setForeground(value);
    if (value && this.room) void this.recoverHistory(true);
  }

  private cancelGesture(): void { this.ring = null; this.cells = []; }
  private async run(fn: () => Promise<void>): Promise<void> {
    if (this.busy || !this.active) return;
    this.busy = true;
    const token = ++this.runToken;
    const epoch = this.epoch;
    try { await fn(); }
    catch (err) {
      if (epoch === this.epoch && token === this.runToken && this.foreground) this.stage.showToast(err instanceof Error ? err.message : String(err));
    } finally { if (epoch === this.epoch && token === this.runToken) this.busy = false; }
  }

  private post<T>(path: string, data: Effect): Promise<T> { return api<T>(path, { method: 'POST', data }); }
  private character(serial: string): Character | undefined { return this.catalog.find(c => c.serial === serial); }
  private name(serial: string): string { return this.character(serial)?.name ?? serial; }
  private units(room = this.room): Effect[] { return room?.snapshot.units ?? []; }
  private get turn(): Effect | undefined { return this.room?.snapshot.turn ?? undefined; }
  private get ended(): boolean { return this.room?.snapshot.state.phase === 'ended'; }
  private get authoritativeHumanTurn(): boolean { return Boolean(this.room?.classic.started && this.room.me === this.turn?.controller && !this.ended && !this.room.snapshot.reaction); }
  private get humanTurn(): boolean { return this.foreground && !this.baselineNext && !this.playback.blocked && this.authoritativeHumanTurn; }
  private get tourPath(): string { return `/tournaments/${this.tournament?.id}`; }

  private roomState(room: ClassicRoom, events: BattleEvent[] = [], baseline = false): void {
    if (!this.active) return;
    const rows = [...(room.history ?? []), ...(room.latest_event ? [room.latest_event] : []), ...events];
    if (this.room?.code === room.code && room.revision < this.room.revision) {
      this.playback.ingest(this.room, rows); return;
    }
    const previous = this.room;
    const reset = baseline || this.baselineNext || this.playback.code !== room.code;
    const changed = this.room?.revision !== room.revision || this.room?.code !== room.code;
    this.room = room;
    if (reset) {
      this.playback.reset(room); this.vfx.clear(); this.baselineNext = false;
      this.resultSounded = room.snapshot.state.phase === 'ended'; this.openingAt = 0;
    } else {
      const outcome = this.playback.ingest(room, rows);
      if (outcome === 'synced') this.vfx.clear();
      if (outcome === 'gap' && !this.recovery) void this.recoverHistory();
      if (previous && !previous.classic.started && room.classic.started && room.snapshot.state.phase === 'active') {
        this.openingAt = Date.now(); this.stage.feedback.setCombat(true); this.stage.feedback.play('augment', true);
        this.stage.triggerBattleTransition({
          kind: 'round_combat',
          title: '经典对决 · 正式开战',
          subtitle: `${this.sideTeamName('Y', room)} VS ${this.sideTeamName('X', room)}`,
          accent: P.gold,
        });
      }
      if (room.snapshot.state.phase === 'ended' && previous?.snapshot.state.phase !== 'ended') this.resultSounded = false;
    }
    this.stage.feedback.setCombat(room.snapshot.state.phase === 'active' || this.playback.blocked);
    this.stage.bgm.setSceneContext(
      room.snapshot.state.phase === 'ended'
        ? 'victory'
        : room.snapshot.state.phase === 'active'
          ? 'battle'
          : 'setup',
    );
    if (changed) {
      this.cancelGesture();
      this.choices = [];
      this.choicesRevision = -1;
      this.ringPage = 0;
      this.ringKey = '';
      if (this.overlay === 'targets' && room.revision !== this.targetRevision) this.overlay = '';
    }
    this.addLogs(rows);
    this.updateFallenTracking(room, reset);
    if (this.authoritativeHumanTurn) void this.loadChoices();
  }

  private resetFallenState(): void {
    this.trackedControlled.clear();
    this.deathPromptedUids.clear();
    this.pendingFallen = null;
    this.fallenNotice = null;
    this.fallenPaused = false;
    this.wikiReturnOverlay = '';
  }

  private ownSideTeamSize(room: ClassicRoom, side: 'Y' | 'X'): number {
    const paramSize = Number(side === 'Y' ? room.classic.params?.team_a?.length : room.classic.params?.team_b?.length) || 0;
    const tourMatch = /^(\d+)v\d+$/.exec(String(this.tournament?.format ?? ''));
    const tourSize = tourMatch ? Number(tourMatch[1]) : 0;
    const ids = new Set<string>();
    for (const u of room.snapshot.units ?? []) {
      if (!u.summon && u.team === side) ids.add(u.uid);
    }
    for (const g of room.snapshot.graveyard ?? []) {
      const entry = g.entry ?? g.member ?? {};
      const team = g.team ?? entry.team;
      if (!entry.isSummon && team === side && g.uid) ids.add(g.uid);
    }
    return Math.max(paramSize, tourSize, ids.size);
  }

  private updateFallenTracking(room: ClassicRoom, reset: boolean): void {
    if (!room.classic.started || room.snapshot.state.phase !== 'active') {
      if (this.ended) {
        this.pendingFallen = null;
        this.fallenNotice = null;
        this.fallenPaused = false;
        if (this.overlay === 'fallen') this.overlay = '';
      } else {
        this.trackedControlled.clear();
      }
      return;
    }
    const units = room.snapshot.units ?? [];
    const byUid = new Map<string, Effect>(units.map(u => [u.uid, u]));
    const deadGraves = new Set<string>((room.snapshot.graveyard ?? []).filter((g: Effect) => !g.revived).map((g: Effect) => g.uid));

    for (const u of units) {
      if (!u.summon && u.life_state !== 'defeated' && u.hp > 0 && !deadGraves.has(u.uid)) {
        this.deathPromptedUids.delete(u.uid);
      }
    }

    const newlyFallen: { uid: string; name: string; team: 'Y' | 'X' }[] = [];
    if (!reset) {
      for (const [uid, info] of this.trackedControlled) {
        const cur = byUid.get(uid);
        const isDead = deadGraves.has(uid) || !cur || cur.life_state === 'defeated';
        if (isDead && !this.deathPromptedUids.has(uid)) {
          this.deathPromptedUids.add(uid);
          newlyFallen.push({ uid, name: info.name, team: info.team });
        }
      }
    }

    this.trackedControlled.clear();
    for (const u of units) {
      if (!u.summon && u.controller === room.me && u.life_state !== 'defeated' && !deadGraves.has(u.uid) && (u.team === 'Y' || u.team === 'X')) {
        this.trackedControlled.set(u.uid, { name: u.name, team: u.team });
      }
    }

    if (!newlyFallen.length) return;
    const ownSide = room.classic.side;
    if (ownSide !== 'Y' && ownSide !== 'X') return;
    if (this.ownSideTeamSize(room, ownSide) <= 1) return;

    const fallenOwn = newlyFallen.filter(item => item.team === ownSide);
    if (!fallenOwn.length) return;
    const livingOwn = units.filter(u => !u.summon && u.team === ownSide && u.life_state !== 'defeated' && !deadGraves.has(u.uid) && u.hp > 0);
    if (!livingOwn.length) return;

    const mergedNames = [
      ...(this.pendingFallen && this.pendingFallen.side === ownSide ? this.pendingFallen.names : []),
      ...fallenOwn.map(f => f.name),
    ];
    this.pendingFallen = { names: [...new Set(mergedNames)], side: ownSide };
    this.maybeOpenFallenModal();
  }

  private maybeOpenFallenModal(): void {
    const room = this.room;
    if (!room || this.view !== 'room' || !this.pendingFallen || this.ended || this.playback.blocked) return;
    const notice = this.pendingFallen;
    this.pendingFallen = null;
    if (room.classic.side !== notice.side || this.ownSideTeamSize(room, notice.side) <= 1) return;
    const deadGraves = new Set<string>((room.snapshot.graveyard ?? []).filter((g: Effect) => !g.revived).map((g: Effect) => g.uid));
    const livingOwn = this.units(room).filter(u => !u.summon && u.team === notice.side && u.life_state !== 'defeated' && !deadGraves.has(u.uid) && u.hp > 0);
    if (!livingOwn.length) return;
    this.fallenNotice = notice;
    this.side = notice.side;
    this.selected = livingOwn.filter(u => u.controller === room.me).map(u => u.uid);
    this.show('fallen');
    if (room.running && !this.busy) {
      this.fallenPaused = true;
      void this.pauseRoomSilently();
    }
  }

  private async pauseRoomSilently(): Promise<void> {
    const room = this.room;
    if (!room || this.ended) return;
    try {
      const response = await this.post<ClassicRoom>(`/rooms/${room.code}/control`, { op: 'pause' });
      if (this.active && this.room?.code === room.code && this.view === 'room') this.roomState(response);
    } catch {
      this.fallenPaused = false;
    }
  }

  private async resumeIfFallenPaused(): Promise<void> {
    if (!this.fallenPaused) return;
    this.fallenPaused = false;
    if (!this.room || this.ended || this.room.running) return;
    try {
      await this.control('play');
    } catch {
      // Ignore if match ended or paused state already settled.
    }
  }

  private fallenTeamUnits(room: ClassicRoom, side: 'Y' | 'X'): Effect[] {
    const units = (room.snapshot.units ?? []).filter(u => !u.summon && u.team === side);
    const seen = new Set(units.map(u => u.uid));
    const fallenFromGrave: Effect[] = [];
    for (const g of room.snapshot.graveyard ?? []) {
      const entry = g.entry ?? g.member ?? {};
      const team = g.team ?? entry.team;
      if (g.revived || entry.isSummon || team !== side || !g.uid || seen.has(g.uid)) continue;
      seen.add(g.uid);
      fallenFromGrave.push({
        uid: g.uid,
        serial: g.serial ?? entry.serial ?? '',
        name: g.name ?? entry.name ?? g.uid,
        team: side,
        coord: entry.coord ?? '',
        hp: 0,
        hp_max: Math.max(1, Number(g.hp_max ?? entry.hp_max ?? 1)),
        mp: 0,
        mp_max: Math.max(1, Number(g.mp_max ?? entry.mp_max ?? 1)),
        san: Number(g.san ?? 0),
        life_state: 'defeated',
        summon: false,
        statuses: [],
        buffs: [],
        controller: 'ai',
      });
    }
    return [...units, ...fallenFromGrave];
  }

  private async recoverHistory(baseline = false): Promise<void> {
    if (!this.room || this.recovery) return;
    const code = this.room.code, session = this.roomSession;
    const work = (async () => {
      try {
        const restored = await getClassicRoom(code);
        if (!this.active || !this.foreground || session !== this.roomSession || this.room?.code !== code || this.view !== 'room') return;
        if (baseline) this.roomState(restored.revision >= this.room.revision ? restored : this.room, [], true);
        else {
          this.roomState(restored);
          if (this.playback.received < this.room.revision) { this.playback.reset(this.room, true); this.vfx.clear(); }
        }
      } catch {
        if (session === this.roomSession && this.room?.code === code && this.foreground) {
          this.playback.reset(this.room, true); this.vfx.clear(); this.baselineNext = false;
        }
      }
    })();
    this.recovery = work;
    try { await work; } finally { if (this.recovery === work) this.recovery = null; }
  }

  private addLogs(rows: Effect[]): void {
    for (const event of rows) if (event.output) this.logRows.set(event.id, event as BattleEvent);
    const retained = [...this.logRows.values()].sort((a, b) => a.id - b.id).slice(-60);
    this.logRows.clear(); for (const event of retained) this.logRows.set(event.id, event);
    this.logs = retained.map(event => event.output);
  }

  private openRoom(room: ClassicRoom): void {
    if (!this.active) return;
    this.navigation++;
    this.roomSession++; this.recovery = null;
    this.choicesLoading = -1;
    this.motionQuality.reset();
    this.logs = [];
    this.logRows.clear();
    this.view = 'room';
    this.overlay = '';
    this.resetFallenState();
    this.side = room.classic.side || 'spectator';
    this.selected = this.units(room).filter(u => room.classic.started ? u.controller === room.me :
      u.team === this.side && !u.summon && (!room.classic.selected_serials || room.classic.selected_serials.includes(u.serial))).map(u => u.uid);
    this.inspected = this.selected[0] ?? '';
    this.skillPage = 0;
    this.initiativeScroll = 0;
    this.prepScroll = 0;
    this.roomState(room, [], true);
    this.stage.triggerBattleTransition({
      kind: 'enter_match',
      title: room.classic.tournament_id ? '星光锦标赛 · 进入战场' : '经典对决 · 进入战场',
      subtitle: `${this.sideTeamName('Y', room)} VS ${this.sideTeamName('X', room)}`,
      accent: P.gold,
      emblem: room.classic.tournament_id ? 'giant' : 'scythe',
    });
    const tournamentId = room.classic.tournament_id;
    const id = tournamentId ?? room.classic.id;
    if (typeof id === 'string') this.rememberSave({ kind: tournamentId ? 'tournament' : 'match', id, view: 'room', roomCode: room.code, openedAt: Date.now() });
    this.poller.stop();
    this.poller.start();
  }

  private async refreshProfile(): Promise<void> { const next = await getClassicProfile(); if (this.active) this.profile = next; }

  private async poll(): Promise<'changed' | 'timeout' | 'stop'> {
    if (!this.active) return 'stop';
    const epoch = this.epoch;
    if (this.view === 'room' && this.room) {
      if (this.ended) return 'stop';
      const before = this.room;
      try {
        const session = this.roomSession;
        const result = await api<ClassicPoll>(`/rooms/${before.code}/poll?after=${before.revision}&timeout=8`, { timeout: 13000 });
        if (epoch !== this.epoch || session !== this.roomSession || this.room?.code !== before.code || this.view !== 'room' || !this.foreground) return 'timeout';
        if (result.reset) { this.baselineNext = true; await this.recoverHistory(true); }
        else if (result.events.length) {
          const last = result.events[result.events.length - 1];
          this.addLogs(result.events);
          this.roomState({ ...before, ...result, revision: last.id, snapshot: last.snapshot, history: result.events, latest_event: last }, result.events);
        } else if (this.room.revision === before.revision) {
          this.roomState({ ...this.room, ...result, history: [] });
        }
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404 || epoch !== this.epoch) throw err;
        const recovered = await this.recoverRoomMissing(before, true);
        return recovered ? 'changed' : 'stop';
      }
      if (this.ended) { await this.refreshProfile(); return 'stop'; }
      return 'timeout';
    }
    if (this.view !== 'tournament' || !this.tournament) return 'stop';
    if (!['running', 'queued'].includes(this.tournament.status) && !this.advanceAfterFollow) return 'stop';
    const tid = this.tournament.id;
    await new Promise<void>(resolve => setTimeout(() => resolve(), 900));
    if (epoch !== this.epoch || this.view !== 'tournament' || this.tournament?.id !== tid || !this.foreground) return 'timeout';
    let t: Effect;
    try {
      t = await api<Effect>(this.tourPath);
    } catch (err) {
      if (epoch === this.epoch && this.view === 'tournament' && this.tournament?.id === tid && this.handleTournamentError(err, tid)) {
        return err instanceof ApiError && err.status === 503 ? 'timeout' : 'stop';
      }
      throw err;
    }
    if (epoch !== this.epoch || this.view !== 'tournament' || this.tournament?.id !== t.id || !this.foreground) return 'timeout';
    if (t.revision >= this.tournament.revision) this.tournament = t;
    if (this.advanceAfterFollow && this.tournament.status === 'paused' && !this.busy) {
      this.advanceAfterFollow = false;
      if (this.tournament.classic.placement == null) await this.run(() => this.next());
    }
    return 'timeout';
  }

  private async loadChoices(): Promise<void> {
    const room = this.room;
    if (!room || this.choicesLoading === room.revision || this.choicesRevision === room.revision) return;
    this.choicesLoading = room.revision;
    const session = this.roomSession;
    try {
      const reply = await api<{ revision: number; choices: ClassicChoice[] }>(`/classic/rooms/${room.code}/choices`);
      if (this.active && this.foreground && session === this.roomSession && this.room?.code === room.code && this.room.revision === reply.revision) {
        this.choices = reply.choices;
        this.choicesRevision = reply.revision;
      }
    } catch (err) {
      if (this.active && session === this.roomSession && this.room?.code === room.code) {
        if (err instanceof ApiError && err.status === 404) {
          await this.recoverRoomMissing(room, true);
          return;
        }
        if (!(err instanceof ApiError && err.status === 409)) {
          this.stage.showToast(err instanceof Error ? err.message : String(err));
        }
      }
    } finally { if (session === this.roomSession && this.choicesLoading === room.revision) this.choicesLoading = -1; }
  }

  private async action(action: Action, revision = this.room?.revision): Promise<void> {
    const room = this.room;
    if (!room || !this.foreground || this.room?.revision !== revision || !this.humanTurn) return;
    this.cancelGesture();
    this.overlay = '';
    const payload = { ...action, revision, request_id: classicRequestId() };
    const session = this.roomSession;
    try {
      if (action.command !== '.i end') await this.post(`/rooms/${room.code}/preview`, payload);
      if (!this.active || !this.foreground || session !== this.roomSession || room.code !== this.room?.code || revision !== this.room.revision) return;
      const response = await this.post<ClassicRoom>(`/rooms/${room.code}/action`, payload);
      if (!this.active || !this.foreground || session !== this.roomSession || room.code !== this.room?.code || this.view !== 'room') return;
      this.roomState(response);
      if (this.ended) await this.refreshProfile();
    } catch (err) {
      if (this.active && session === this.roomSession && this.room?.code === room.code && err instanceof ApiError && err.status === 404) {
        await this.recoverRoomMissing(room, true);
        return;
      }
      throw err;
    }
  }

  private async control(op: string, data: Effect = {}): Promise<void> {
    const room = this.room;
    if (!room) return;
    const code = room.code, session = this.roomSession;
    try {
      const response = await this.post<ClassicRoom>(`/rooms/${code}/control`, { op, ...data });
      if (this.foreground && session === this.roomSession && this.room?.code === code && this.view === 'room') this.roomState(response);
    } catch (err) {
      if (this.active && session === this.roomSession && this.room?.code === code && err instanceof ApiError && err.status === 404) {
        await this.recoverRoomMissing(room, true);
        return;
      }
      throw err;
    }
  }

  private async selectSide(side: Side): Promise<void> {
    const meta = this.room?.classic;
    if (!meta) return;
    const units = this.units().filter(u => !u.summon && u.team === side).map(u => u.uid);
    if (!meta.started && !meta.started_once && !meta.sandbox && side !== 'spectator' && side !== meta.registered_side) {
      const message = this.tournament ? '操作对方会转为沙盒，放弃锦标赛奖励。本场仍可赚取手动对战金币。' : '操作对方会转为沙盒。本场仍可赚取手动对战金币。';
      if (!await this.stage.confirm('操作对方队伍', message, { tone: 'warning', confirmText: '转为沙盒' })) return;
      await this.control('selection', { side, units, confirm_sandbox: true });
    }
    this.side = side;
    this.selected = units;
  }

  private async openTournament(id: string): Promise<void> {
    const navigation = ++this.navigation, epoch = this.epoch, account = this.getAccountId();
    const t = await api<Effect>(`/tournaments/${id}`);
    if (!this.active || !this.foreground || navigation !== this.navigation || epoch !== this.epoch || account !== this.getAccountId()) return;
    this.applyTournament(t);
  }

  private applyTournament(t: Effect): void {
    this.tournamentSimulationMode = t.operation?.startsWith('turn_') ? 'turn' : 'direct';
    this.tournament = t;
    this.view = 'tournament';
    this.roomSession++; this.playback.reset(null); this.vfx.clear(); this.stage.feedback.setCombat(false);
    this.room = null;
    this.overlay = '';
    this.replayModal = null;
    this.series = '';
    this.groupFilter = 'ALL';
    this.seriesFilter = 'all';
    this.resultFilter = 'all';
    this.bracketOffset = 0;
    this.tournamentTab = t.phase === 'regular' ? '排名' : '赛图';
    this.scroll = 0;
    this.poller.stop();
    this.poller.start();
    this.rememberSave({ kind: 'tournament', id: t.id, view: 'tournament', openedAt: Date.now() });
  }

  private rememberSave(save: ClassicSave): void {
    const account = this.getAccountId();
    if (account) writeStorage(classicSaveKey(account), save);
  }

  private async restoreRecent(account: string, navigation: number): Promise<void> {
    const candidates = recentClassicSaves(this.matches, this.tournaments, readStorage(classicSaveKey(account)));
    const current = () => this.active && this.foreground && this.getAccountId() === account && this.navigation === navigation && this.view === 'setup' && !this.overlay;
    for (const save of candidates.slice(0, 3)) {
      try {
        if (save.kind === 'match') {
          const room = await api<ClassicRoom>(`/classic/matches/${encodeURIComponent(save.id)}`);
          if (!current()) return;
          this.tournament = null; this.openRoom(room);
        } else {
          const tournament = await api<Effect>(`/tournaments/${encodeURIComponent(save.id)}`);
          if (!current()) return;
          if (save.view === 'room' && save.roomCode && tournament.current?.room === save.roomCode) {
            try {
              const room = await getClassicRoom(save.roomCode);
              if (!current()) return;
              if (room.classic.tournament_id === save.id) {
                this.tournament = tournament; this.openRoom(room); return;
              }
            } catch (err) {
              if (!(err instanceof ApiError) || ![403, 404].includes(err.status)) throw err;
            }
          }
          if (!current()) return;
          this.applyTournament(tournament);
        }
        return;
      } catch (err) {
        if (!current()) return;
        if (!(err instanceof ApiError) || ![403, 404].includes(err.status)) break;
      }
    }
    if (candidates.length && current()) { this.show('saves'); this.stage.showToast('最近存档暂时无法打开，请选择其他存档'); }
  }

  private returnToSetup(): void {
    this.navigation++; this.runToken++; this.busy = false; this.poller.stop(); this.roomSession++;
    this.advanceAfterFollow = false;
    this.playback.reset(null); this.vfx.clear(); this.cutin.clear(); this.stage.cancelTouch(); this.stage.feedback.setCombat(false);
    this.stage.bgm.setSceneContext('setup');
    this.view = 'setup'; this.room = null; this.tournament = null; this.scroll = 0; this.overlay = ''; this.replayModal = null;
  }

  private async fetchClassicTournaments(): Promise<Effect[]> {
    try {
      const res = await api<{ tournaments: Effect[] }>('/tournaments');
      return res.tournaments.filter(item => item.classic);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
        await api('/session', { method: 'POST', data: { name: getSavedPlayerName().slice(0, 20) } }).catch(() => undefined);
        const retry = await api<{ tournaments: Effect[] }>('/tournaments');
        return retry.tournaments.filter(item => item.classic);
      }
      throw err;
    }
  }

  private handleTournamentError(err: unknown, id: string): boolean {
    if (!(err instanceof ApiError)) return false;
    if (err.status === 404) {
      this.exitToSetup('赛事不存在或服务已重启，已返回经典编队', { kind: 'tournament', id });
      return true;
    }
    if (err.status === 403 || err.status === 503) {
      if (this.active && this.foreground) {
        this.stage.showToast(err.message || (err.status === 503 ? '云端存档正在同步，请稍后重试' : '请先在大厅登录账号或重新建立会话'));
      }
      return true;
    }
    return false;
  }

  private exitToSetup(toastMsg?: string, stale?: { kind: 'tournament' | 'match'; id?: string }): void {
    if (stale?.id) {
      if (stale.kind === 'tournament') this.tournaments = this.tournaments.filter(t => t.id !== stale.id);
      else this.matches = this.matches.filter(m => m.id !== stale.id);
    }
    this.returnToSetup();
    if (toastMsg && this.active && this.foreground) this.stage.showToast(toastMsg);
  }

  private async recoverRoomMissing(before: ClassicRoom, _toastOnTournament = true): Promise<boolean> {
    const epoch = this.epoch, session = this.roomSession;
    const tournamentId = this.tournament?.id ?? (typeof before.classic?.tournament_id === 'string' ? before.classic.tournament_id : '');
    if (tournamentId) {
      try {
        await this.openTournament(tournamentId);
        return true;
      } catch (err) {
        if (epoch !== this.epoch || !this.active) return false;
        if (this.handleTournamentError(err, tournamentId)) {
          return false;
        }
        throw err;
      }
    }
    const matchId = typeof before.classic?.id === 'string' ? before.classic.id : '';
    if (!matchId) {
      this.exitToSetup('对局不存在或服务已重启，已返回经典编队');
      return false;
    }
    try {
      const reopened = await api<ClassicRoom>(`/classic/matches/${encodeURIComponent(matchId)}`);
      if (epoch !== this.epoch || session !== this.roomSession || !this.active) return false;
      this.openRoom(reopened);
      return true;
    } catch (err) {
      if (epoch !== this.epoch || !this.active) return false;
      if (err instanceof ApiError && err.status === 404) {
        this.exitToSetup('对局不存在或服务已重启，已返回经典编队', { kind: 'match', id: matchId });
        return false;
      }
      if (err instanceof ApiError && (err.status === 403 || err.status === 503)) {
        if (this.foreground) this.stage.showToast(err.message || '请先在大厅登录账号');
        return false;
      }
      throw err;
    }
  }

  private async leaveRoom(openBracketTab = false): Promise<void> {
    if (!this.active) return;
    const beforeRoom = this.room;
    const cachedTournament = this.tournament;
    const tournamentId = cachedTournament?.id ?? (typeof beforeRoom?.classic?.tournament_id === 'string' ? beforeRoom.classic.tournament_id : '');
    if (!tournamentId) {
      this.returnToSetup();
      return;
    }
    const cancelUnstartedPrep = Boolean(
      beforeRoom
      && !beforeRoom.classic.started
      && !beforeRoom.classic.started_once
      && !beforeRoom.classic.participated
      && !beforeRoom.classic.result,
    );
    // Returning from a room must never be blocked by a hung/slow room request.
    this.poller.stop();
    this.roomSession++;
    this.cancelGesture();
    const token = ++this.runToken;
    const epoch = this.epoch;
    const navigation = ++this.navigation;
    const account = this.getAccountId();
    this.busy = true;
    try {
      if (cancelUnstartedPrep && beforeRoom) {
        try {
          const reply = await this.post<{ tournament: Effect }>(`/classic/tournaments/${tournamentId}/cancel_prep`, { room: beforeRoom.code });
          if (!this.active || !this.foreground || epoch !== this.epoch || token !== this.runToken || navigation !== this.navigation || account !== this.getAccountId()) return;
          this.tournamentTab = '赛图';
          this.applyTournament(reply.tournament);
          return;
        } catch (err) {
          if (!this.active || epoch !== this.epoch || token !== this.runToken) return;
          if (err instanceof ApiError && err.status === 404) {
            this.exitToSetup('赛事不存在或服务已重启，已返回经典编队', { kind: 'tournament', id: tournamentId });
            return;
          }
          if (!(err instanceof ApiError && err.status === 409)) throw err;
        }
      }
      if (openBracketTab) this.tournamentTab = '赛图';
      await this.openTournament(tournamentId);
    } catch (err) {
      if (!this.active || epoch !== this.epoch || token !== this.runToken) return;
      if (err instanceof ApiError && err.status === 404) {
        this.exitToSetup('赛事不存在或服务已重启，已返回经典编队', { kind: 'tournament', id: tournamentId });
        return;
      }
      if (cachedTournament) this.applyTournament(cachedTournament);
      else this.returnToSetup();
      if (this.foreground) this.stage.showToast(err instanceof Error ? err.message : String(err));
    } finally {
      if (epoch === this.epoch && token === this.runToken) this.busy = false;
    }
  }

  private async create(): Promise<void> {
    if (this.mode === 'tournament') {
      const t = await this.post<Effect>('/tournaments', { experience: 'classic_play', team_size: this.size,
        registered_team: this.teams.Y, playoff: this.playoff, seed: this.seeds });
      if (!this.active) return;
      this.tournaments = [t, ...this.tournaments.filter(item => item.id !== t.id)];
      this.applyTournament(t);
      return;
    }
    this.tournament = null;
    const data = { team_size: this.size, team_a: this.teams.Y, team_b: this.teams.X, sandbox: this.mode === 'sandbox', request_id: classicRequestId() };
    this.openRoom(await this.post<ClassicRoom>('/classic/matches', data));
  }

  private async advance(op: string): Promise<void> {
    if (!this.tournament) return;
    if (op === 'pause') this.advanceAfterFollow = false;
    const id = this.tournament.id, navigation = this.navigation;
    try {
      const updated = await this.post<Effect>(`${this.tourPath}/advance`, { op, revision: this.tournament.revision,
        series: this.series || undefined, request_id: classicRequestId() });
      if (!this.active || !this.foreground || navigation !== this.navigation || this.tournament?.id !== id) return;
      if (updated.revision >= this.tournament.revision) this.tournament = updated;
      this.poller.start();
    } catch (err) {
      if (this.active && navigation === this.navigation && this.tournament?.id === id && this.handleTournamentError(err, id)) {
        return;
      }
      throw err;
    }
  }

  private async setTournamentSpeed(speed: PlaybackSpeed): Promise<void> {
    if (!this.tournament) return;
    const id = this.tournament.id, navigation = this.navigation;
    try {
      const updated = await this.post<Effect>(`${this.tourPath}/advance`, { op: 'speed', speed, request_id: classicRequestId() });
      if (!this.active || !this.foreground || navigation !== this.navigation || this.tournament?.id !== id) return;
      if (updated.revision >= this.tournament.revision) this.tournament = updated;
      this.poller.start();
    } catch (err) {
      if (this.active && navigation === this.navigation && this.tournament?.id === id && this.handleTournamentError(err, id)) {
        return;
      }
      throw err;
    }
  }

  private async next(series?: string): Promise<void> {
    if (!this.tournament) return;
    const id = this.tournament.id;
    try {
      const data = await this.post<{ room?: ClassicRoom; tournament: Effect }>(`/classic/tournaments/${id}/next`, { series });
      if (!this.active) return;
      this.tournament = data.tournament;
      if (data.room) this.openRoom(data.room);
      else {
        this.advanceAfterFollow = data.tournament.status === 'running';
        this.poller.start();
      }
    } catch (err) {
      if (this.active && this.tournament?.id === id && this.handleTournamentError(err, id)) {
        return;
      }
      throw err;
    }
  }

  private async participation(op: string): Promise<void> {
    if (!this.tournament) return;
    if (op === 'sandbox' && !await this.stage.confirm('转为沙盒', '转换后将放弃本次锦标赛奖励。已获得的单场金币保留。', { tone: 'warning', confirmText: '确认转换' })) return;
    const id = this.tournament.id;
    try {
      this.tournament = await this.post<Effect>(`${this.tourPath}/participation`, { op, confirmed: true, revision: this.tournament.revision });
      if (op === 'claim') await this.refreshProfile();
    } catch (err) {
      if (this.active && this.tournament?.id === id && this.handleTournamentError(err, id)) {
        return;
      }
      throw err;
    }
  }

  private async settingsPreview(): Promise<void> {
    this.preview = (await this.post<Effect>('/tournaments/playoff-preview', { playoff: this.playoff })).series;
  }

  private label(text: string, x: number, y: number, w: number, color = P.textMain, size = 19): void {
    drawClippedText(this.stage.ctx, text, x, y, w, color, `600 ${size}px sans-serif`);
  }
  private button(rect: Rect, label: string, fn: () => void, selected = false, disabled = false): void {
    drawButton(this.stage, this.stage.ctx, rect, label, fn, {
      bg: selected ? P.violetDark : P.bgCard,
      border: selected ? '#bba7ff' : undefined,
      disabled,
      fontSize: 19,
      active: selected,
      menuFeedback: this.view !== 'room' || this.stage.menuFeedback,
      menuCue: 'menu_tab',
    });
  }
  private panel(rect: Rect): void {
    fillRoundRect(this.stage.ctx, rect.x, rect.y, rect.w, rect.h, 12, P.bgPanel);
    strokeRoundRect(this.stage.ctx, rect.x, rect.y, rect.w, rect.h, 12, P.border, 1);
  }
  private show(overlay: typeof this.overlay): void {
    if (this.view === 'setup') this.navigation++;
    this.stage.cancelTouch();
    this.ring = null;
    this.scroll = 0;
    this.prepScroll = 0;
    if (overlay) this.lastOverlay = overlay;
    this.overlay = overlay;
  }
  private wikiFor(serial: string): void {
    this.wikiReturnOverlay = this.overlay === 'fallen' ? 'fallen' : '';
    this.wiki = serial;
    this.lastWikiSerial = serial;
    this.wikiSkillIndex = null;
    this.wikiSkillScroll = 0;
    this.show('wiki');
  }
  private closeOverlay(): void {
    this.wikiSkillIndex = null;
    this.wikiSkillScroll = 0;
    if (this.overlay === 'wiki' && this.wikiReturnOverlay === 'fallen' && this.fallenNotice && !this.ended) {
      this.wikiReturnOverlay = '';
      this.show('fallen');
      return;
    }
    const wasFallen = this.overlay === 'fallen';
    if (this.overlay === 'log') this.replayModal = null;
    this.wikiReturnOverlay = '';
    this.show('');
    if (wasFallen) {
      this.fallenNotice = null;
      void this.resumeIfFallenPaused();
    }
  }
  private scrollList(rect: Rect, count: number, height: number, draw: (index: number, y: number) => void): void {
    const ctx = this.stage.ctx;
    ctx.save(); ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    const scroll = Math.max(0, Math.min(this.scroll, count * height - rect.h));
    this.scroll = scroll;
    for (let i = 0; i < count; i++) {
      const y = rect.y + i * height - scroll;
      if (y + height > rect.y && y < rect.y + rect.h) draw(i, y);
    }
    ctx.restore();
    if (count * height > rect.h) {
      const thumbHeight = Math.max(24, rect.h * rect.h / (count * height));
      fillRoundRect(ctx, rect.x + rect.w - 5, rect.y, 4, rect.h, 2, P.border);
      fillRoundRect(ctx, rect.x + rect.w - 5, rect.y + (rect.h - thumbHeight) * scroll / (count * height - rect.h), 4, thumbHeight, 2, P.goldSoft);
    }
    this.stage.addScrollZone({ ...rect, key: `classic-${this.view}-${this.overlay}`, contentHeight: count * height,
      getOffset: () => this.scroll, onScroll: value => { this.scroll = value; } });
  }

  render(): void {
    const now = Date.now();
    this.quality = this.motionQuality.sample(now, this.animating, this.stage.feedback.settings.quality);
    const started = this.playback.update(now, this.quality === 'minimal', this.quality === 'standard');
    this.vfx.add(started, this.quality, this.room?.speed ?? 1);
    if (this.view === 'room' && this.room && started.length) {
      const siblingSteps = started.map(c => c.step);
      const liveUnits = this.room.snapshot.units;
      const round = this.room.snapshot.state.round;
      for (const cue of started) {
        const impactTier = classifyClassicCueImpact(cue.step, this.room.snapshot);
        if (impactTier) {
          this.stage.feedback.triggerCombatImpact(impactTier, this.room.speed ?? 1, this.stage.bgm);
        }
        const uid = cue.step.uid;
        if (!uid) continue;
        const unit = liveUnits.find(u => u.uid === uid) ?? cue.before.units.find(u => u.uid === uid);
        if (!unit || unit.summon || !unit.serial) continue;
        const ch = this.character(unit.serial);
        const triggered = this.cutin.observeStep(
          cue.step,
          {
            uid: unit.uid,
            serial: unit.serial,
            name: unit.name || ch?.name || unit.serial,
            team: unit.team === 'X' ? 'X' : 'Y',
            color: ch?.color,
            emblem: ch?.emblem,
          },
          `classic:${this.room.code}:${cue.id}`,
          now,
          this.room.speed ?? 1,
          this.quality,
          round,
          siblingSteps,
        );
        if (triggered) {
          this.vfx.motion.triggerUltimateImpact(
            this.playback.time,
            this.quality,
            this.room.speed ?? 1,
            unit.team === 'X' ? -1 : 1,
            this.boardPoints.get(unit.uid),
            ch?.color ?? '#f4c86a',
          );
          this.stage.feedback.triggerCombatImpact('ultimate', this.room.speed ?? 1, this.stage.bgm);
        }
      }
    }
    if (this.quality === 'minimal' || !this.playback.cues.length) this.vfx.clear();
    if (this.view === 'room' && this.room) {
      this.stage.feedback.setCombat(this.room.snapshot.state.phase === 'active' || this.playback.blocked);
      this.maybeOpenFallenModal();
      if (this.ended && !this.playback.blocked && !this.resultSounded) {
        this.resultSounded = true;
        const winner = this.room.snapshot.result?.winner;
        this.stage.feedback.play(this.side === 'spectator' || winner === this.side ? 'win' : 'lose', true);
      }
    }
    const ctx = this.stage.ctx;
    const left = Math.max(22, this.stage.safeLeft), right = 1280 - Math.max(22, this.stage.safeRight);
    if (this.view === 'room') {
      ctx.fillStyle = P.bgDeep; ctx.fillRect(0, 0, 1280, 720);
      if (THEME.surfaces.showBackdropStars) {
        const glow = ctx.createRadialGradient(640, 380, 40, 640, 380, 560);
        glow.addColorStop(0, 'rgba(42, 54, 96, 0.36)');
        glow.addColorStop(0.65, 'rgba(20, 26, 52, 0.16)');
        glow.addColorStop(1, 'rgba(14, 17, 32, 0)');
        ctx.fillStyle = glow; ctx.fillRect(0, 0, 1280, 720);
      }
      this.renderBattleTopHud(left, right);
    } else {
      this.stage.menuBgmExpanded = true;
      this.stage.drawMenuBackdrop(ctx, '#4f3fa2');
      fillRoundRect(ctx, 0, 0, 1280, 64, 0, THEME.surfaces.topbarBg);
      this.stage.drawTopbarSheen(ctx, 64);
      ctx.fillStyle = THEME.surfaces.topbarBorder;
      ctx.fillRect(0, 63, 1280, 1);
      drawButton(this.stage, ctx, { x: left, y: 12, w: 114, h: 42 }, this.view === 'setup' ? '← 大厅' : '← 返回', () => {
        if (this.view === 'setup') this.back();
        else this.returnToSetup();
      }, { bg: P.bgCard, fontSize: 19, menuFeedback: true, menuCue: 'menu_tab' });
      this.label('经典战斗', left + 132, 35, 290, P.textMain, 24);
      this.label(`${this.profile?.coins ?? '…'} 金币`, Math.min(right - 190, this.stage.topbarRightEdge - 140), 35, 140, P.gold, 19);
    }
    if (this.view === 'setup') this.renderSetup(left, right);
    if (this.view === 'tournament') this.renderTournament(left, right);
    if (this.view === 'room') this.renderRoom(left, right);
    if (this.ring) this.renderRing();
    if (this.view === 'room' && this.cutin.hasActive) {
      this.cutin.render(ctx, now, this.quality);
    }
    const overlayT = this.stage.stepModalSpring('classic-overlay', Boolean(this.overlay));
    const overlayKind = this.overlay || this.lastOverlay;
    if ((this.overlay || overlayT > 0.02) && overlayKind) {
      this.stage.menuFeedback = ['wiki', 'settings', 'log', 'saves'].includes(overlayKind);
      this.renderOverlay(left, right, overlayKind, overlayT, Boolean(this.overlay));
      this.stage.menuFeedback = false;
    }
    if (this.playback.caughtUpUntil > now) {
      drawPill(ctx, 540, 664, 200, 30, THEME.surfaces.toastBg, P.borderBright, '已同步最新战况', P.textSub, 16);
    }
  }

  private renderSetup(left: number, right: number): void {
    const ctx = this.stage.ctx;
    const box = { x: left, y: 74, w: right - left, h: 621 };
    this.panel(box);
    const tabs: [Mode, string][] = [['free', '自由对战'], ['tournament', '锦标赛'], ['sandbox', '沙盒']];
    const modeIdx = Math.max(0, tabs.findIndex(([m]) => m === this.mode));
    const modeIndX = this.stage.stepTabIndicator('classic-mode', left + 18 + 132 * modeIdx);
    fillRoundRect(ctx, modeIndX - 2, 89, 126, 50, 12, 'rgba(156, 134, 236, 0.24)');
    tabs.forEach(([mode, label], i) => this.button({ x: left + 18 + 132 * i, y: 91, w: 122, h: 46 }, label, () => {
      this.navigation++; this.mode = mode; this.rosterSide = 'Y'; this.teams = { Y: [], X: [] }; this.scroll = 0; this.rosterOffset = 0;
    }, this.mode === mode));
    if (this.openMelee) {
      drawButton(this.stage, ctx, { x: left + 18 + 132 * tabs.length + 12, y: 91, w: 156, h: 46 }, '3/5 队混战', () => {
        this.openMelee?.();
      }, { bg: '#242b52', border: P.cyan, color: P.cyan, fontSize: 18, menuFeedback: true, menuCue: 'menu_open' });
    }
    this.button({ x: right - 151, y: 91, w: 132, h: 46 }, '赛事／存档', () => void this.run(async () => {
      const [m, t] = await Promise.all([api<{ matches: Effect[] }>('/classic/matches'), this.fetchClassicTournaments()]);
      this.matches = m.matches; this.tournaments = t; this.show('saves');
    }));
    this.label('每队人数', left + 20, 171, 115, P.textSub);
    const sizeIndX = this.stage.stepTabIndicator('classic-size', left + 121 + (this.size - 1) * 87);
    fillRoundRect(ctx, sizeIndX - 2, 148, 84, 44, 11, 'rgba(156, 134, 236, 0.24)');
    [1, 2, 3, 4].forEach((size, i) => this.button({ x: left + 121 + i * 87, y: 150, w: 80, h: 40 }, `${size} 人`, () => {
      this.size = size; this.teams.Y = this.teams.Y.slice(0, size); this.teams.X = this.teams.X.slice(0, size);
    }, this.size === size));
    const canRandomCurrent = !this.busy && this.usableRoster(this.rosterSide).length > 0;
    const canRandomBoth = !this.busy && (this.usableRoster('Y').length > 0 || this.usableRoster('X').length > 0);
    if (this.mode === 'tournament') {
      this.button({ x: right - 317, y: 150, w: 128, h: 40 }, '随机选人', () => this.randomizeCurrentRoster(), false, !canRandomCurrent);
      this.button({ x: right - 177, y: 150, w: 156, h: 40 }, '季后赛设置', () => {
        this.show('settings'); void this.run(() => this.settingsPreview());
      });
    } else {
      this.button({ x: right - 294, y: 150, w: 132, h: 40 }, '随机当前队', () => this.randomizeCurrentRoster(), false, !canRandomCurrent);
      this.button({ x: right - 151, y: 150, w: 132, h: 40 }, '随机双方', () => this.randomizeBothRosters(), false, !canRandomBoth);
    }
    const width = (box.w - 55) / 2;
    this.button({ x: left + 20, y: 206, w: width, h: 46 }, `报名队  ${this.teams.Y.map(s => this.name(s)).join('、') || '请选择'}`, () => { this.rosterSide = 'Y'; }, this.rosterSide === 'Y');
    if (this.mode !== 'tournament') this.button({ x: left + width + 35, y: 206, w: width, h: 46 }, `对方队  ${this.teams.X.map(s => this.name(s)).join('、') || '请选择'}`, () => { this.rosterSide = 'X'; }, this.rosterSide === 'X');
    this.renderRoster({ x: left + 18, y: 266, w: box.w - 36, h: 353 });
    this.label('点击角色或随机选人。沙盒可使用全部角色。', left + 22, 664, box.w - 245, P.textSub);
    this.button({ x: right - 196, y: 635, w: 176, h: 48 }, this.mode === 'tournament' ? '创建锦标赛' : '进入战斗', () => void this.run(() => this.create()),
      true, this.busy || this.teams.Y.length !== this.size || (this.mode !== 'tournament' && this.teams.X.length !== this.size));
  }

  private sortedRoster(): Character[] {
    const unlocked = new Set(this.profile?.unlocked ?? []);
    return this.catalog
      .map((c, i) => ({ c, i, owned: unlocked.has(c.serial) ? 0 : 1 }))
      .sort((a, b) => a.owned - b.owned || a.i - b.i)
      .map(item => item.c);
  }

  private usableRoster(side: 'Y' | 'X' = this.rosterSide): Character[] {
    const unlocked = new Set(this.profile?.unlocked ?? []);
    return this.sortedRoster().filter(c => this.mode === 'sandbox' || side === 'X' || unlocked.has(c.serial));
  }

  private randomizeSide(side: 'Y' | 'X', avoid?: readonly string[]): { picked: string[]; available: number } {
    const pool = this.usableRoster(side).map(c => c.serial);
    if (!pool.length) return { picked: [], available: 0 };
    const picked = pickRandomRoster(pool, this.size, { current: this.teams[side], avoid });
    this.teams[side] = picked;
    return { picked, available: pool.length };
  }

  private randomizeCurrentRoster(): void {
    const side = this.rosterSide;
    const label = side === 'Y' ? '报名队' : '对方队';
    const { picked, available } = this.randomizeSide(side);
    if (!available) {
      this.stage.showToast('当前没有可选角色');
      return;
    }
    const names = picked.map(s => this.name(s)).join('、');
    if (available < this.size) {
      this.stage.showToast(`${label}可选角色不足 ${this.size} 人，已选全部 ${picked.length} 人：${names}`);
      return;
    }
    this.stage.showToast(`已为${label}随机选取：${names}`);
  }

  private randomizeBothRosters(): void {
    const resY = this.randomizeSide('Y');
    const resX = this.randomizeSide('X', resY.picked);
    if (!resY.available && !resX.available) {
      this.stage.showToast('当前没有可选角色');
      return;
    }
    if (resY.available < this.size) {
      this.stage.showToast(`报名队可选角色不足 ${this.size} 人（已选 ${resY.picked.length} 人），对方队已随机选取`);
      return;
    }
    if (resX.available < this.size) {
      this.stage.showToast(`对方队可选角色不足 ${this.size} 人（已选 ${resX.picked.length} 人），报名队已随机选取`);
      return;
    }
    this.stage.showToast('已为双方随机选取可选角色');
  }

  private renderRoster(rect: Rect): void {
    const ctx = this.stage.ctx, width = 184, gap = 12, y = rect.y + 18;
    const roster = this.sortedRoster();
    const contentWidth = Math.max(0, roster.length * (width + gap) - gap);
    this.rosterOffset = Math.max(0, Math.min(this.rosterOffset, contentWidth - rect.w));
    ctx.save(); ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    roster.forEach((c, index) => {
      const x = rect.x + index * (width + gap) - this.rosterOffset;
      if (x + width <= rect.x || x >= rect.x + rect.w) return;
      const selected = this.teams[this.rosterSide].includes(c.serial);
      const owned = Boolean(this.profile?.unlocked.includes(c.serial));
      const usable = owned || this.mode === 'sandbox' || this.rosterSide === 'X';
      const cardRect = { x, y, w: width, h: 266 };
      const pressed = !this.busy && this.stage.isPressed(cardRect);
      const cardScale = this.busy ? 1 : this.stage.getPressScale(`roster:${c.serial}`, pressed);
      const minimal = this.stage.feedback.settings.quality === 'minimal';
      ctx.save();
      try {
        if (cardScale !== 1 && !minimal) {
          ctx.translate(x + width / 2, y + 133);
          ctx.scale(cardScale, cardScale);
          ctx.translate(-(x + width / 2), -(y + 133));
        }
        fillRoundRect(ctx, x, y, width, 266, 12, selected ? P.violetDark : owned ? P.bgCard : '#161b2f');
        const rosterPortrait = portraitRegistry.get(c.serial);
        if (rosterPortrait) {
          drawPortraitWithEmblem(
            ctx,
            rosterPortrait,
            x + 2,
            y + 2,
            width - 4,
            142,
            10,
            {
              name: c.emblem || 'star',
              accent: c.color || P.violet,
              border: selected ? P.gold : owned ? P.borderBright : '#3b4466',
              corner: 'top-left',
              badgeRadius: 15,
            },
            {
              focusY: 0.14,
              alpha: owned || usable ? 0.94 : 0.45,
              bottomScrim: 0.88,
            },
          );
        }
        if (selected && !minimal) {
          const glowAlpha = 0.25 + 0.2 * Math.sin(Date.now() * 0.004 + index);
          strokeRoundRect(ctx, x - 1.5, y - 1.5, width + 3, 269, 13, `rgba(244, 200, 106, ${glowAlpha.toFixed(2)})`, 2.5);
        }
        strokeRoundRect(ctx, x, y, width, 266, 12, selected ? P.gold : owned ? P.borderBright : '#2c3452', selected ? 2 : 1);
        if (this.profile) {
          drawPill(ctx, x + width - 68, y + 8, 60, 22,
            owned ? 'rgba(20, 44, 38, 0.82)' : 'rgba(42, 30, 16, 0.82)',
            owned ? 'rgba(72, 214, 141, 0.65)' : 'rgba(245, 158, 11, 0.55)',
            owned ? '已获取' : '未获取', owned ? P.emerald : P.amber, 14);
        }
        if (!rosterPortrait) {
          drawEmblemBadge(ctx, x + width / 2, y + 68, 36, c.emblem, c.color, selected ? P.gold : owned ? P.borderBright : '#3b4466');
        }
        drawClippedText(ctx, c.name, x + width / 2, y + 128, width - 16, owned || usable ? P.textMain : P.textSub, '700 21px sans-serif', 'center');
        drawClippedText(ctx, c.role, x + width / 2, y + 158, width - 16, P.textSub, '17px sans-serif', 'center');
        drawClippedText(ctx, selected ? '✓ 已选择' : usable ? '点击选择' : `${this.profile?.prices[c.serial] ?? 300} 金币解锁`,
          x + width / 2, y + 190, width - 16, selected ? P.gold : usable ? P.textSub : P.amber, '600 17px sans-serif', 'center');
        fillRoundRect(ctx, x + 8, y + 216, width - 16, 40, 8, P.bgPanel);
        drawClippedText(ctx, '角色百科', x + width / 2, y + 236, width - 20, P.textSub, '17px sans-serif', 'center');
      } finally {
        ctx.restore();
      }
      const hitLeft = Math.max(x, rect.x), hitRight = Math.min(x + width, rect.x + rect.w);
      if (!this.busy) this.stage.addHitRegion({ x: hitLeft, y, w: hitRight - hitLeft, h: 210, menuFeedback: true, menuCue: 'menu_tab', onTap: () => this.selectRoster(c) });
      const wikiLeft = Math.max(x + 8, rect.x), wikiRight = Math.min(x + width - 8, rect.x + rect.w);
      if (wikiRight > wikiLeft) this.stage.addHitRegion({ x: wikiLeft, y: y + 216, w: wikiRight - wikiLeft, h: 40, menuFeedback: true, menuCue: 'menu_open', onTap: () => this.wikiFor(c.serial) });
    });
    ctx.restore();
    this.stage.addScrollZone({ ...rect, key: 'classic-roster', axis: 'x', contentWidth, contentHeight: rect.h,
      getOffset: () => this.rosterOffset, onScroll: offset => { this.rosterOffset = offset; } });
    const max = Math.max(0, contentWidth - rect.w), thumb = contentWidth > rect.w ? Math.max(42, rect.w * rect.w / contentWidth) : rect.w;
    fillRoundRect(ctx, rect.x, rect.y + rect.h - 36, rect.w, 4, 2, P.border);
    fillRoundRect(ctx, rect.x + (max ? this.rosterOffset / max * (rect.w - thumb) : 0), rect.y + rect.h - 36, thumb, 4, 2, P.goldSoft);
    this.label(`${max ? '← 左右滑动选择角色 →' : '点击角色选择'}   ${this.teams[this.rosterSide].length}/${this.size} 人`, rect.x + 2, rect.y + rect.h - 8, rect.w - 4, P.textSub, 17);
  }

  private selectRoster(c: Character): void {
    const team = this.teams[this.rosterSide];
    const usable = this.profile?.unlocked.includes(c.serial) || this.mode === 'sandbox' || this.rosterSide === 'X';
    if (!usable) {
      void this.run(async () => {
        if (!await this.stage.confirm('永久解锁', `使用 ${this.profile?.prices[c.serial] ?? 300} 金币解锁 ${c.name}？`, { confirmText: '确认解锁' })) return;
        this.profile = await this.post<ClassicProfile>('/classic/unlock', { serial: c.serial });
      });
    } else if (team.includes(c.serial)) this.teams[this.rosterSide] = team.filter(s => s !== c.serial);
    else if (team.length < this.size) team.push(c.serial);
    else this.stage.showToast('队伍已满，先取消一名角色');
  }

  private team(t: Effect, index: number | string | null): string {
    if (typeof index === 'number') return (t.teams[index] ?? []).map((s: string) => this.name(s)).join('·');
    if (index == null) return '待定';
    const raw = String(index);
    if (raw.startsWith('D:')) return `小组晋级 #${Number(raw.slice(2)) + 1}`;
    if (raw.startsWith('N:')) return `${raw[2]}区第${raw.slice(3)}名`;
    return raw.replace(/^W:/, '胜 ').replace(/^L:/, '负 ');
  }

  private sideTeamName(side: 'Y' | 'X', room = this.room): string {
    const paramList: string[] | undefined = side === 'Y' ? room?.classic?.params?.team_a : room?.classic?.params?.team_b;
    if (Array.isArray(paramList) && paramList.length) {
      return paramList.map(s => this.name(s)).join('·');
    }
    const t = this.tournament;
    const seriesId = room?.tournament?.series ?? t?.current?.series;
    if (t && seriesId) {
      const s = (t.series ?? []).find((item: Effect) => item.id === seriesId);
      if (s) {
        const ref = side === 'Y' ? (s.team_a ?? s.a) : (s.team_b ?? s.b);
        if (typeof ref === 'number') {
          const resolved = this.team(t, ref);
          if (resolved) return resolved;
        }
      }
    }
    const names: string[] = [];
    const seen = new Set<string>();
    for (const u of room?.snapshot.units ?? []) {
      if (!u.summon && u.team === side && !seen.has(u.uid)) {
        seen.add(u.uid);
        names.push(u.name || this.name(u.serial));
      }
    }
    for (const g of room?.snapshot.graveyard ?? []) {
      const entry = g.entry ?? g.member ?? {};
      const team = g.team ?? entry.team;
      if (!entry.isSummon && team === side && g.uid && !seen.has(g.uid)) {
        seen.add(g.uid);
        names.push(g.name ?? entry.name ?? this.name(g.serial ?? entry.serial ?? ''));
      }
    }
    return names.length ? names.join('·') : (side === 'Y' ? '队伍A' : '队伍B');
  }

  private tournamentResultScore(room: ClassicRoom, winner?: string): [number, number] | null {
    const classicScore = room.classic?.series_score;
    if (Array.isArray(classicScore) && classicScore.length >= 2) {
      return [Number(classicScore[0]) || 0, Number(classicScore[1]) || 0];
    }
    const roomScore = room.tournament?.score;
    if (Array.isArray(roomScore) && roomScore.length >= 2) {
      const base: [number, number] = [Number(roomScore[0]) || 0, Number(roomScore[1]) || 0];
      if (room.classic?.requires_decision) {
        if (winner === 'Y') base[0] += 1;
        else if (winner === 'X') base[1] += 1;
      }
      return base;
    }
    const t = this.tournament;
    const seriesId = room.tournament?.series ?? t?.current?.series;
    if (!t || !seriesId) return null;
    const s = (t.series ?? []).find((item: Effect) => item.id === seriesId);
    if (!s || !Array.isArray(s.score)) return null;
    const score: [number, number] = [Number(s.score[0]) || 0, Number(s.score[1]) || 0];
    if (t.current?.room === room.code) {
      if (winner === 'Y') score[0] += 1;
      else if (winner === 'X') score[1] += 1;
    }
    return score;
  }

  private async openTournamentReplay(replayId: string, title: string): Promise<void> {
    const replay = await api<Effect>(`${this.tourPath}/replays/${replayId}`);
    const lines: string[] = Array.isArray(replay.lines) ? replay.lines : [];
    const logs: string[] = Array.isArray(replay.logs) ? replay.logs : [];
    this.logs = [...lines, ...logs];
    this.replayModal = {
      title,
      lines,
      logs,
      tab: lines.length ? 'hp' : 'logs',
      live: false,
    };
    this.show('log');
  }

  private openLiveTournamentReplay(t: Effect): void {
    const lines: string[] = Array.isArray(t.current?.replay) ? t.current.replay : [];
    const logs: string[] = Array.isArray(t.logs) ? t.logs : [];
    const title = `${t.current?.series || '常规赛'} · 实时逐回合战报`;
    this.logs = [...lines, ...logs];
    this.replayModal = {
      title,
      lines,
      logs,
      tab: lines.length ? 'hp' : 'logs',
      live: true,
    };
    this.show('log');
  }

  private renderTournament(left: number, right: number): void {
    const t = this.tournament;
    if (!t) return;
    const ctx = this.stage.ctx;
    const box = { x: left, y: 74, w: right - left, h: 624 };
    drawGlassPanel(ctx, box, {
      radius: 14,
      fill: 'rgba(18, 23, 44, 0.94)',
      border: 'rgba(98, 118, 178, 0.42)',
      topGlow: 'rgba(156, 134, 236, 0.22)',
    });

    const phase = t.phase === 'regular' ? '常规赛' : t.phase === 'done' ? '已完成' : '季后赛';
    const statusMap: Record<string, { text: string; bg: string; border: string; color: string }> = {
      running: { text: '正在模拟', bg: 'rgba(92, 225, 208, 0.16)', border: P.cyan, color: P.cyan },
      queued: { text: '排队中', bg: 'rgba(245, 158, 11, 0.16)', border: P.amber, color: P.amber },
      watching: { text: '比赛进行中', bg: 'rgba(156, 134, 236, 0.20)', border: P.violet, color: '#d5c8ff' },
      paused: { text: '已暂停', bg: 'rgba(115, 126, 166, 0.16)', border: P.borderBright, color: P.textSub },
    };
    const statusStyle = statusMap[t.status] ?? statusMap.paused;
    const running = ['running', 'queued'].includes(t.status);
    const pending = t.classic?.pending_result;
    const isSandbox = Boolean(t.classic?.sandbox);
    const isClaimed = Boolean(t.classic?.claimed);

    // Row 1: Title + semantic status pills + top-right secondary actions
    this.label(`${t.format} 锦标赛`, left + 20, 102, 165, P.textMain, 23);
    let px = left + 168;
    const fmtLabel = t.playoff?.format ? formats[t.playoff.format] : '';
    if (fmtLabel) {
      drawPill(ctx, px, 88, 132, 28, 'rgba(156, 134, 236, 0.16)', P.violet, fmtLabel, '#dfd4ff', 14);
      px += 140;
    }
    const phaseBg = t.phase === 'done' ? 'rgba(244, 200, 106, 0.18)' : t.phase === 'playoffs' ? 'rgba(92, 225, 208, 0.14)' : 'rgba(115, 126, 166, 0.16)';
    const phaseBorder = t.phase === 'done' ? P.gold : t.phase === 'playoffs' ? P.cyan : P.borderBright;
    const phaseColor = t.phase === 'done' ? P.gold : t.phase === 'playoffs' ? P.cyan : P.textMain;
    drawPill(ctx, px, 88, 82, 28, phaseBg, phaseBorder, phase, phaseColor, 14);
    px += 90;
    drawPill(ctx, px, 88, 104, 28, statusStyle.bg, statusStyle.border, statusStyle.text, statusStyle.color, 14);
    px += 112;
    if (isSandbox) {
      drawPill(ctx, px, 88, 88, 28, 'rgba(245, 158, 11, 0.16)', P.amber, '沙盒模式', P.amber, 14);
      px += 96;
    }
    if (pending) {
      drawPill(ctx, px, 88, 102, 28, 'rgba(241, 108, 141, 0.18)', P.rose, '待确认赛果', P.rose, 14);
    }

    let topRx = right - 20;
    if (!isSandbox && !isClaimed && !pending && t.phase !== 'done') {
      topRx -= 104;
      drawButton(this.stage, ctx, { x: topRx, y: 86, w: 104, h: 32 }, '转为沙盒', () => {
        void this.run(() => this.participation('sandbox'));
      }, {
        bg: 'rgba(245, 158, 11, 0.10)',
        border: P.amber,
        color: P.amber,
        fontSize: 15,
        radius: 16,
        disabled: this.busy,
        menuFeedback: true,
      });
      topRx -= 10;
    }
    const hasLiveTurn = Boolean(
      t.current
      && !t.current.room
      && (t.operation?.startsWith('turn_') || (t.current.replay?.length ?? 0) > 0 || (t.logs?.length ?? 0) > 0),
    );
    if (hasLiveTurn) {
      topRx -= 108;
      drawButton(this.stage, ctx, { x: topRx, y: 86, w: 108, h: 32 }, '实时战报', () => {
        this.openLiveTournamentReplay(t);
      }, {
        bg: 'rgba(92, 225, 208, 0.14)',
        border: P.cyan,
        color: P.cyan,
        fontSize: 15,
        radius: 16,
        disabled: this.busy,
        menuFeedback: true,
      });
    }

    // Row 2: Phase-aware summary banner (Progress bar / Playoff focus / Podium)
    const banner: Rect = { x: left + 20, y: 124, w: box.w - 40, h: 50 };
    const ownTeam = this.team(t, 0);
    const totalSched = Math.max(1, (t.schedule ?? []).length);
    const completedSched = t.completed ?? 0;
    const ownRankIdx = (t.standings ?? []).findIndex((r: Effect) => r.id === 0);

    if (t.phase === 'done') {
      fillRoundRect(ctx, banner.x, banner.y, banner.w, banner.h, 10, 'rgba(244, 200, 106, 0.10)');
      strokeRoundRect(ctx, banner.x, banner.y, banner.w, banner.h, 10, 'rgba(244, 200, 106, 0.45)', 1.2);
      const podium = extractPodium(t);
      const champText = podium.champion != null ? this.team(t, podium.champion) : '—';
      const runnerText = podium.runnerUp != null ? this.team(t, podium.runnerUp) : '—';
      const thirdText = podium.third != null ? this.team(t, podium.third) : '';
      this.label(`🏆 冠军 ${champText}`, banner.x + 14, banner.y + 17, 360, P.gold, 18);
      const subPodium = `亚军 ${runnerText}${thirdText ? `   ·   季军 ${thirdText}` : ''}`;
      this.label(subPodium, banner.x + 14, banner.y + 38, banner.w - 390, P.textSub, 14);
      const ownRight = `报名队 ${ownTeam}${t.classic?.placement ? ` · 最终第 ${t.classic.placement} 名` : ''}`;
      drawClippedText(ctx, ownRight, banner.x + banner.w - 14, banner.y + 17, 360, P.gold, '600 16px "PingFang SC", "Microsoft YaHei", sans-serif', 'right');
      const prizeRight = isClaimed ? `已领取 ${t.classic?.prize ?? 0} 金币` : (t.message || '赛事已圆满结束');
      drawClippedText(ctx, prizeRight, banner.x + banner.w - 14, banner.y + 38, 360, isClaimed ? P.emerald : P.textSub, '500 14px "PingFang SC", "Microsoft YaHei", sans-serif', 'right');
    } else if (t.phase === 'regular') {
      fillRoundRect(ctx, banner.x, banner.y, banner.w, banner.h, 10, 'rgba(26, 33, 60, 0.85)');
      strokeRoundRect(ctx, banner.x, banner.y, banner.w, banner.h, 10, P.border, 1);
      const rankSuffix = ownRankIdx >= 0 ? `  ·  暂列第 ${ownRankIdx + 1} 名` : '';
      this.label(`报名队 ${ownTeam}${rankSuffix}`, banner.x + 14, banner.y + 17, banner.w - 390, P.gold, 17);
      this.label(t.message || notice, banner.x + 14, banner.y + 38, banner.w - 390, P.textSub, 14);
      const ratio = Math.min(1, completedSched / totalSched);
      const pct = Math.round(ratio * 100);
      const barW = 340;
      const barX = banner.x + banner.w - barW - 14;
      this.label(`常规赛进度  ${completedSched}/${(t.schedule ?? []).length} (${pct}%)`, barX, banner.y + 16, barW, P.textMain, 14);
      drawProgressBar(ctx, barX, banner.y + 30, barW, 10, ratio, P.bgInput, running ? P.cyan : P.gold, 5);
    } else {
      const focus = findFocusSeries(t, this.series);
      const focusSelected = Boolean(focus && this.series === focus.id);
      fillRoundRect(ctx, banner.x, banner.y, banner.w, banner.h, 10, 'rgba(26, 33, 60, 0.85)');
      strokeRoundRect(ctx, banner.x, banner.y, banner.w, banner.h, 10, focusSelected ? 'rgba(92, 225, 208, 0.48)' : P.border, 1.1);
      const totalSeries = (t.series ?? []).length;
      const doneSeries = (t.series ?? []).filter(isSeriesFinished).length;
      const ownLine = `报名队 ${ownTeam}   ·   季后赛 ${doneSeries}/${totalSeries}${t.classic?.placement ? `   ·   最终名次 ${t.classic.placement}` : ''}`;
      this.label(ownLine, banner.x + 14, banner.y + 17, 520, P.gold, 16);
      this.label(t.message || notice, banner.x + 14, banner.y + 38, 520, P.textSub, 14);

      const divX = banner.x + 546;
      ctx.fillStyle = 'rgba(98, 118, 178, 0.34)';
      ctx.fillRect(divX, banner.y + 8, 1, banner.h - 16);

      if (focus) {
        const fx = divX + 14;
        const focusReplay = [...(focus.games ?? [])].reverse().find((g: Effect) => g.replay_id);
        const rightReserve = focusReplay ? 104 : 12;
        const fw = banner.x + banner.w - fx - rightReserve;
        const fStatus = t.current?.series === focus.id
          ? { text: '进行中', color: P.violet }
          : focus.skipped
            ? { text: '已跳过', color: P.textMuted }
            : focus.winner != null
              ? { text: '已结束', color: P.emerald }
              : isSeriesPlayable(focus)
                ? { text: '可进行', color: P.cyan }
                : { text: '待前序', color: P.textMuted };
        const tagPrefix = focusSelected ? '已选场次' : '焦点场次';
        this.label(`${tagPrefix} · ${focus.stage} ${focus.id} (BO${focus.best_of}) · ${fStatus.text}`, fx, banner.y + 16, fw, fStatus.color, 14);
        const fa = this.team(t, focus.team_a ?? focus.a);
        const fb = this.team(t, focus.team_b ?? focus.b);
        this.label(`${fa}  ${(focus.score ?? [0, 0]).join(' : ')}  ${fb}`, fx, banner.y + 37, fw, P.textMain, 16);
        if (focusReplay) {
          drawButton(this.stage, ctx, { x: banner.x + banner.w - 98, y: banner.y + 9, w: 88, h: 32 }, '查看战报', () => {
            void this.run(() => this.openTournamentReplay(focusReplay.replay_id, `${focus.stage} ${focus.id} · 战报`));
          }, { bg: P.bgCard, border: P.borderBright, color: P.textMain, fontSize: 14, radius: 8, disabled: this.busy, menuFeedback: true });
        }
      } else {
        this.label('常规赛结束后生成季后赛赛图', divX + 14, banner.y + 26, banner.w - 570, P.textSub, 15);
      }
    }

    // Tab strip + Speed / Simulation mode controls (preserving existing speed/mode hit coords)
    const hasGroups = (t.group_tables ?? []).length > 0;
    const hasNbaHalves = t.playoff?.format === 'nba16' && (t.nba_halves ?? []).length >= 2;
    const tabs = hasGroups
      ? ['排名', '小组', '赛图', '轮次', '赛果']
      : hasNbaHalves
        ? ['排名', '半区', '赛图', '轮次', '赛果']
        : ['排名', '赛图', '轮次', '赛果'];
    if (!tabs.includes(this.tournamentTab)) {
      this.tournamentTab = t.phase === 'regular' ? '排名' : '赛图';
    }
    const tabW = tabs.length > 4 ? 96 : 102;
    const tabGap = tabs.length > 4 ? 8 : 9;
    tabs.forEach((name, i) => {
      const tx = left + 20 + (tabW + tabGap) * i;
      const active = this.tournamentTab === name;
      drawButton(this.stage, ctx, { x: tx, y: 184, w: tabW, h: 42 }, name, () => {
        this.tournamentTab = name;
        this.scroll = 0;
        this.bracketOffset = 0;
      }, {
        bg: active ? P.violetDark : P.bgCard,
        border: active ? '#bba7ff' : P.border,
        color: active ? P.textMain : P.textSub,
        fontSize: 18,
        active,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });
      if (active) {
        fillRoundRect(ctx, tx + 18, 222, tabW - 36, 3, 2, P.gold);
      }
    });

    const mode = TOURNAMENT_SIMULATION_MODES.find(option => option.value === (t.phase === 'regular' ? 'direct' : this.tournamentSimulationMode))!;
    const speedMuted = t.phase === 'regular';
    this.label('逐回合速度', right - 510, 206, 104, speedMuted ? P.textMuted : P.textSub, 16);
    PLAYBACK_SPEEDS.forEach((speed, i) => {
      const active = (t.speed ?? DEFAULT_COMBAT_SPEED) === speed;
      drawButton(this.stage, ctx, { x: right - 401 + i * 52, y: 185, w: 46, h: 38 }, `${speed}×`, () => {
        void this.run(() => this.setTournamentSpeed(speed));
      }, {
        bg: active ? (speedMuted ? '#242c4a' : P.violetDark) : P.bgCard,
        border: active ? (speedMuted ? P.borderBright : P.cyan) : P.border,
        color: active ? P.textMain : P.textSub,
        fontSize: 16,
        active: active && !speedMuted,
        disabled: this.busy || !!pending || isClaimed,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });
    });
    const modeIsTurn = mode.value === 'turn';
    drawButton(this.stage, ctx, { x: right - 232, y: 185, w: 210, h: 38 }, mode.label, () => {
      this.tournamentSimulationMode = this.tournamentSimulationMode === 'direct' ? 'turn' : 'direct';
    }, {
      bg: modeIsTurn ? 'rgba(92, 225, 208, 0.16)' : P.bgCard,
      border: modeIsTurn ? P.cyan : P.borderBright,
      color: modeIsTurn ? P.cyan : P.textMain,
      fontSize: 17,
      disabled: this.busy || running || !!t.current || !!pending || isClaimed || t.phase !== 'playoffs',
      menuFeedback: true,
      menuCue: 'menu_tab',
    });

    const list: Rect = { x: left + 20, y: 234, w: box.w - 40, h: 369 };

    if (this.tournamentTab === '排名') {
      fillRoundRect(ctx, list.x, list.y, list.w, 32, 6, 'rgba(30, 37, 64, 0.86)');
      this.label('排名', list.x + 12, list.y + 17, 56, P.textSub, 16);
      this.label('队伍', list.x + 80, list.y + 17, list.w * 0.44, P.textSub, 16);
      this.label('资格区', list.x + list.w * 0.54, list.y + 17, 108, P.textSub, 16);
      this.label('积分', list.x + list.w * 0.66, list.y + 17, 96, P.textSub, 16);
      this.label('胜 / 场', list.x + list.w * 0.76, list.y + 17, 100, P.textSub, 16);
      this.label('胜率', list.x + list.w * 0.87, list.y + 17, 120, P.textSub, 16);

      const body: Rect = { ...list, y: list.y + 34, h: list.h - 34 };
      const standings: Effect[] = t.standings ?? [];
      const playoffFmt = t.playoff?.format;
      this.scrollList(body, standings.length, 48, (i, y) => {
        const r = standings[i];
        const isOwn = r.id === 0;
        const zone = qualificationZone(playoffFmt, i + 1, standings.length);
        const prevZone = i > 0 ? qualificationZone(playoffFmt, i, standings.length) : zone;

        if (i > 0 && zone.group !== prevZone.group) {
          ctx.save();
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = 'rgba(244, 200, 106, 0.45)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(list.x + 6, y);
          ctx.lineTo(list.x + list.w - 10, y);
          ctx.stroke();
          ctx.restore();
        }

        if (isOwn) {
          fillRoundRect(ctx, list.x + 2, y + 3, list.w - 10, 42, 7, 'rgba(244, 200, 106, 0.11)');
          fillRoundRect(ctx, list.x + 2, y + 6, 4, 36, 2, P.gold);
        } else if (i % 2 === 1) {
          fillRoundRect(ctx, list.x + 2, y + 3, list.w - 10, 42, 6, 'rgba(255, 255, 255, 0.025)');
        }

        const color = isOwn ? P.gold : P.textMain;
        this.label(String(i + 1), list.x + 14, y + 25, 52, isOwn ? P.gold : i < 3 ? P.goldSoft : P.textSub, 18);
        const teamMaxW = isOwn ? list.w * 0.44 - 64 : list.w * 0.44;
        this.label(this.team(t, r.id), list.x + 80, y + 25, teamMaxW, color, 18);
        if (isOwn) {
          drawPill(ctx, list.x + list.w * 0.54 - 64, y + 13, 52, 22, 'rgba(244, 200, 106, 0.18)', P.gold, '报名', P.gold, 13);
        }
        drawPill(ctx, list.x + list.w * 0.54, y + 12, 96, 24, 'rgba(255, 255, 255, 0.04)', zone.color, zone.label, zone.color, 13);
        this.label(Number(r.points ?? 0).toFixed(2), list.x + list.w * 0.66, y + 25, 96, color, 18);
        this.label(`${r.wins} / ${r.battles}`, list.x + list.w * 0.76, y + 25, 100, color, 17);

        const winRatio = r.battles > 0 ? r.wins / r.battles : 0;
        const rateX = list.x + list.w * 0.87;
        drawProgressBar(ctx, rateX, y + 20, 74, 8, winRatio, P.bgInput, isOwn ? P.gold : P.cyan, 4);
        this.label(`${Math.round(winRatio * 100)}%`, rateX + 82, y + 25, 52, P.textSub, 15);
      });
    } else if (this.tournamentTab === '小组') {
      this.renderGroupTables(list, t);
    } else if (this.tournamentTab === '半区') {
      this.renderNbaHalves(list, t);
    } else if (this.tournamentTab === '赛图' || this.tournamentTab === '轮次') {
      if (this.tournamentTab === '赛图') this.renderBracket(list, t);
      else this.renderSeries(list, t.series ?? [], t);
      if (!(t.series ?? []).length) this.label('常规赛完成后生成赛图', list.x + 8, list.y + 25, list.w);
    } else if (this.tournamentTab === '赛果') {
      this.renderTournamentResults(list, t);
    }

    // Bottom primary control bar (y: 626..678)
    type ControlItem = {
      label: string;
      fn: () => Promise<void>;
      disabled?: boolean;
      tone?: 'primary' | 'danger' | 'gold' | 'secondary';
    };
    const controls: ControlItem[] = [];
    const selectedObj = (t.series ?? []).find((s: Effect) => s.id === this.series);
    const canActOnSelected = Boolean(this.series) && (!selectedObj || isSeriesPlayable(selectedObj));

    if (pending) {
      controls.push(
        { label: '接受并转沙盒', fn: () => this.participation('accept_result'), tone: 'gold' },
        { label: '丢弃赛果重打', fn: () => this.participation('discard_result'), tone: 'danger' },
      );
    } else if (!isClaimed) {
      if (running) {
        controls.push({ label: '暂停模拟', fn: () => this.advance('pause'), tone: 'danger' });
      } else if (t.status === 'paused' && t.current && !t.current.room) {
        controls.push({ label: '继续当前模拟', fn: () => this.advance('resume'), tone: 'primary' });
      } else if (t.phase === 'regular') {
        controls.push({ label: '模拟常规赛', fn: () => this.advance('regular'), tone: 'primary' });
      } else if (t.phase === 'playoffs') {
        if (t.current?.room || t.classic?.placement == null) {
          controls.push({
            label: t.current?.room ? '回到战场' : '我的下一场',
            fn: () => this.next(),
            tone: 'primary',
          });
        }
        if (canActOnSelected) {
          controls.push(
            { label: '进入选中场次', fn: () => this.next(this.series), tone: controls.length === 0 ? 'primary' : 'secondary' },
            {
              label: mode.value === 'turn' ? '逐回合模拟选中场次' : '模拟选中场次',
              fn: () => this.advance(mode.game),
              tone: 'secondary',
            },
          );
          if (mode.value === 'direct') {
            controls.push({ label: '模拟本系列赛', fn: () => this.advance('series'), tone: 'secondary' });
          }
        }
        if (mode.value === 'direct' && (isSandbox || t.classic?.placement != null)) {
          controls.push({ label: '模拟本轮', fn: () => this.advance('round'), tone: 'secondary' });
        }
        if (isSandbox) {
          controls.push({
            label: mode.value === 'turn' ? '逐回合模拟余下赛事' : '模拟余下赛事',
            fn: () => this.advance(mode.playoffs),
            tone: 'secondary',
          });
        }
      }
    }
    const showClaim = !pending && !isClaimed && t.classic?.placement != null && !isSandbox;
    const claimW = 264;
    const claimH = 62;
    const claimReserve = showClaim ? claimW + 16 : 0;

    if (isClaimed) {
      this.label(`已领取 ${t.classic?.prize ?? 0} 金币`, left + 22, 638, 320, P.gold, 19);
    }

    const availableW = Math.max(120, box.w - 44 - claimReserve);
    const buttonWidth = Math.min(196, availableW / Math.max(1, controls.length) - 10);
    controls.forEach((ctrl, i) => {
      const style = ctrl.tone === 'primary'
        ? { bg: P.violetDark, border: '#bba7ff', color: P.textMain, active: true }
        : ctrl.tone === 'gold'
          ? { bg: 'rgba(244, 200, 106, 0.22)', border: P.gold, color: P.gold, active: true }
          : ctrl.tone === 'danger'
            ? { bg: 'rgba(241, 108, 141, 0.16)', border: P.rose, color: P.rose, active: false }
            : { bg: P.bgCard, border: P.borderBright, color: P.textMain, active: false };
      drawButton(this.stage, ctx, { x: left + 20 + i * (buttonWidth + 10), y: 614, w: buttonWidth, h: 48 }, ctrl.label, () => {
        void this.run(ctrl.fn);
      }, {
        ...style,
        fontSize: controls.length >= 5 ? 16 : 18,
        disabled: Boolean(ctrl.disabled) || this.busy,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });
    });

    if (showClaim) {
      drawButton(
        this.stage,
        ctx,
        { x: right - 20 - claimW, y: 616, w: claimW, h: claimH },
        '领奖并结束参赛',
        () => { void this.run(() => this.participation('claim')); },
        {
          bg: 'rgba(244, 200, 106, 0.24)',
          border: P.gold,
          color: P.gold,
          fontSize: 22,
          radius: 14,
          active: true,
          disabled: this.busy,
          menuFeedback: true,
          menuCue: 'menu_tab',
        },
      );
    }
  }

  private renderGroupTables(rect: Rect, t: Effect): void {
    const ctx = this.stage.ctx;
    const tables: Effect[] = t.group_tables ?? [];
    if (!tables.length) {
      this.label('当前赛制不包含小组赛积分表', rect.x + 8, rect.y + 26, rect.w, P.textSub, 17);
      return;
    }
    const filterKeys = ['ALL', ...tables.map((g: Effect) => String(g.id))];
    if (!filterKeys.includes(this.groupFilter)) this.groupFilter = 'ALL';
    filterKeys.forEach((key, i) => {
      const groupObj = tables.find((g: Effect) => String(g.id) === key);
      const label = key === 'ALL' ? '全部小组' : `${key} 组${groupObj?.complete ? ' · 完' : ''}`;
      const active = this.groupFilter === key;
      drawButton(this.stage, ctx, { x: rect.x + i * 116, y: rect.y, w: 108, h: 32 }, label, () => {
        this.groupFilter = key;
        this.scroll = 0;
      }, {
        bg: active ? P.violetDark : P.bgCard,
        border: active ? P.cyan : P.border,
        color: active ? P.textMain : P.textSub,
        fontSize: 15,
        radius: 16,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });
    });

    const visibleTables = this.groupFilter === 'ALL' ? tables : tables.filter((g: Effect) => String(g.id) === this.groupFilter);
    const advanced = groupAdvancementSet(t);
    type GroupRowItem =
      | { kind: 'header'; group: Effect }
      | { kind: 'team'; group: Effect; row: Effect; rank: number };
    const flatRows: GroupRowItem[] = [];
    for (const g of visibleTables) {
      flatRows.push({ kind: 'header', group: g });
      (g.rows ?? []).forEach((row: Effect, idx: number) => {
        flatRows.push({ kind: 'team', group: g, row, rank: idx + 1 });
      });
    }

    const body: Rect = { x: rect.x, y: rect.y + 40, w: rect.w, h: rect.h - 40 };
    this.scrollList(body, flatRows.length, 44, (i, y) => {
      const item = flatRows[i];
      if (item.kind === 'header') {
        fillRoundRect(ctx, body.x, y + 4, body.w - 10, 36, 7, 'rgba(38, 47, 82, 0.92)');
        this.label(`${item.group.id} 组积分表`, body.x + 14, y + 22, 220, P.gold, 17);
        drawPill(
          ctx,
          body.x + 150,
          y + 10,
          76,
          24,
          item.group.complete ? 'rgba(72, 214, 141, 0.14)' : 'rgba(92, 225, 208, 0.12)',
          item.group.complete ? P.emerald : P.cyan,
          item.group.complete ? '已结束' : '进行中',
          item.group.complete ? P.emerald : P.cyan,
          13,
        );
        this.label('胜 / 场', body.x + body.w * 0.56, y + 22, 90, P.textSub, 15);
        this.label('局分', body.x + body.w * 0.68, y + 22, 90, P.textSub, 15);
        this.label('净胜局', body.x + body.w * 0.79, y + 22, 90, P.textSub, 15);
        this.label('出线', body.x + body.w * 0.89, y + 22, 90, P.textSub, 15);
        return;
      }

      const r = item.row;
      const isOwn = r.id === 0;
      const isAdv = advanced.has(r.id);
      if (isOwn) {
        fillRoundRect(ctx, body.x + 2, y + 2, body.w - 12, 38, 6, 'rgba(244, 200, 106, 0.11)');
        fillRoundRect(ctx, body.x + 2, y + 5, 4, 32, 2, P.gold);
      } else if (item.rank % 2 === 0) {
        fillRoundRect(ctx, body.x + 2, y + 2, body.w - 12, 38, 6, 'rgba(255, 255, 255, 0.025)');
      }
      const color = isOwn ? P.gold : P.textMain;
      this.label(`#${item.rank}`, body.x + 16, y + 21, 48, isAdv ? P.emerald : P.textSub, 16);
      this.label(this.team(t, r.id), body.x + 74, y + 21, body.w * 0.48 - 74, color, 17);
      this.label(`${r.wins} / ${r.played}`, body.x + body.w * 0.56, y + 21, 90, color, 16);
      this.label(`${r.game_wins} : ${r.game_losses}`, body.x + body.w * 0.68, y + 21, 90, color, 16);
      const diff = (r.game_wins ?? 0) - (r.game_losses ?? 0);
      this.label(`${diff > 0 ? '+' : ''}${diff}`, body.x + body.w * 0.79, y + 21, 80, diff > 0 ? P.emerald : diff < 0 ? P.rose : P.textSub, 16);
      drawPill(
        ctx,
        body.x + body.w * 0.88,
        y + 10,
        74,
        22,
        isAdv ? 'rgba(72, 214, 141, 0.14)' : 'rgba(115, 126, 166, 0.12)',
        isAdv ? P.emerald : P.border,
        isAdv ? '晋级' : '淘汰',
        isAdv ? P.emerald : P.textMuted,
        13,
      );
    });
  }

  private renderNbaHalves(rect: Rect, t: Effect): void {
    const ctx = this.stage.ctx;
    const halves: number[][] = t.nba_halves ?? [];
    if (halves.length < 2) {
      this.label('当前赛制不包含半区种子表', rect.x + 8, rect.y + 26, rect.w, P.textSub, 17);
      return;
    }
    const maxLen = Math.max(halves[0].length, halves[1].length);
    const colW = Math.floor((rect.w - 22) / 2);
    fillRoundRect(ctx, rect.x, rect.y, colW, 32, 6, 'rgba(38, 47, 82, 0.9)');
    fillRoundRect(ctx, rect.x + colW + 14, rect.y, colW, 32, 6, 'rgba(38, 47, 82, 0.9)');
    this.label('A 半区 · 1–6 直通 / 7–10 附加赛', rect.x + 14, rect.y + 17, colW - 24, P.gold, 16);
    this.label('B 半区 · 1–6 直通 / 7–10 附加赛', rect.x + colW + 28, rect.y + 17, colW - 24, P.cyan, 16);

    const body: Rect = { x: rect.x, y: rect.y + 38, w: rect.w, h: rect.h - 38 };
    this.scrollList(body, maxLen, 44, (i, y) => {
      [0, 1].forEach(side => {
        const teamId = halves[side]?.[i];
        if (teamId == null) return;
        const cx = side === 0 ? body.x : body.x + colW + 14;
        const isOwn = teamId === 0;
        if (isOwn) {
          fillRoundRect(ctx, cx, y + 2, colW - 4, 38, 6, 'rgba(244, 200, 106, 0.12)');
          fillRoundRect(ctx, cx, y + 5, 4, 32, 2, P.gold);
        } else if (i % 2 === 1) {
          fillRoundRect(ctx, cx, y + 2, colW - 4, 38, 6, 'rgba(255, 255, 255, 0.025)');
        }
        const seedNo = i + 1;
        const zoneColor = seedNo <= 6 ? P.emerald : seedNo <= 10 ? P.cyan : P.textMuted;
        const zoneText = seedNo <= 6 ? '直通' : seedNo <= 10 ? '附加赛' : '未入围';
        this.label(`${side === 0 ? 'A' : 'B'}${seedNo}`, cx + 14, y + 21, 44, zoneColor, 16);
        this.label(this.team(t, teamId), cx + 64, y + 21, colW - 160, isOwn ? P.gold : P.textMain, 17);
        drawPill(ctx, cx + colW - 88, y + 10, 74, 22, 'rgba(255,255,255,0.04)', zoneColor, zoneText, zoneColor, 13);
      });
    });
  }

  private renderTournamentResults(rect: Rect, t: Effect): void {
    const ctx = this.stage.ctx;
    const filters: { key: TournamentResultFilter; label: string }[] = [
      { key: 'all', label: '全部赛果' },
      { key: 'playoffs', label: '仅季后赛' },
      { key: 'regular', label: '仅常规赛' },
      { key: 'own', label: '仅报名队' },
    ];
    filters.forEach((f, i) => {
      const active = this.resultFilter === f.key;
      drawButton(this.stage, ctx, { x: rect.x + i * 112, y: rect.y, w: 104, h: 32 }, f.label, () => {
        this.resultFilter = f.key;
        this.scroll = 0;
      }, {
        bg: active ? P.violetDark : P.bgCard,
        border: active ? P.cyan : P.border,
        color: active ? P.textMain : P.textSub,
        fontSize: 15,
        radius: 16,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });
    });

    const games = buildTournamentResults(t, this.resultFilter);
    this.label(`共 ${games.length} 场`, rect.x + rect.w - 110, rect.y + 17, 106, P.textSub, 15);

    const body: Rect = { x: rect.x, y: rect.y + 40, w: rect.w, h: rect.h - 40 };
    if (!games.length) {
      this.label('当前筛选下暂无已完成赛果', body.x + 8, body.y + 24, body.w, P.textSub, 17);
      return;
    }
    this.scrollList(body, games.length, 46, (i, y) => {
      const { game: g, seriesId, stage, gameIndex, seriesScore } = games[i];
      const match = g.match;
      const isOwn = match.a === 0 || match.b === 0;
      if (isOwn) {
        fillRoundRect(ctx, body.x + 2, y + 3, body.w - 12, 40, 7, 'rgba(244, 200, 106, 0.09)');
        fillRoundRect(ctx, body.x + 2, y + 6, 4, 34, 2, P.gold);
      } else if (i % 2 === 1) {
        fillRoundRect(ctx, body.x + 2, y + 3, body.w - 12, 40, 6, 'rgba(255, 255, 255, 0.025)');
      }

      const winnerId = g.result?.winner === 'Y' ? match.a : match.b;
      const winnerName = this.team(t, winnerId);
      const scoreTag = seriesScore ? `（大比分 ${seriesScore[0]}:${seriesScore[1]}）` : '';
      const roundTag = g.result?.rounds ? ` · ${g.result.rounds}回合` : '';
      const prefix = seriesId ? `${stage ?? seriesId} ` : '常规赛 ';
      const label = `${prefix}${this.team(t, match.a)}  对  ${this.team(t, match.b)}    ${winnerName}胜${scoreTag}${roundTag}${g.manual ? ' · 手动' : ''}`;
      this.label(label, body.x + 14, y + 23, body.w - 144, isOwn ? P.gold : P.textMain, 17);

      if (g.replay_id && y >= body.y && y + 40 <= body.y + body.h) {
        const title = seriesId ? `${stage ?? seriesId} ${seriesId} 第 ${gameIndex} 场 · 战报` : `常规赛 第 ${gameIndex} 场 · 战报`;
        drawButton(this.stage, ctx, { x: body.x + body.w - 118, y: y + 4, w: 102, h: 36 }, '战报', () => {
          void this.run(() => this.openTournamentReplay(g.replay_id, title));
        }, {
          bg: P.bgCard,
          border: P.borderBright,
          color: P.textMain,
          fontSize: 16,
          radius: 8,
          menuFeedback: true,
        });
      }
    });
  }

  private renderSeries(rect: Rect, series: Effect[], tournament?: Effect): void {
    const ctx = this.stage.ctx;
    let body = rect;
    let visible = series;
    if (tournament) {
      const filters: { key: TournamentSeriesFilter; label: string }[] = [
        { key: 'all', label: '全部场次' },
        { key: 'ready', label: '可进行' },
        { key: 'own', label: '报名队' },
        { key: 'done', label: '已结束' },
      ];
      filters.forEach((f, i) => {
        const active = this.seriesFilter === f.key;
        drawButton(this.stage, ctx, { x: rect.x + i * 110, y: rect.y, w: 102, h: 32 }, f.label, () => {
          this.seriesFilter = f.key;
          this.scroll = 0;
        }, {
          bg: active ? P.violetDark : P.bgCard,
          border: active ? P.cyan : P.border,
          color: active ? P.textMain : P.textSub,
          fontSize: 15,
          radius: 16,
          menuFeedback: true,
          menuCue: 'menu_tab',
        });
      });
      visible = filterSeriesList(series, this.seriesFilter);
      this.label(`共 ${visible.length} 场`, rect.x + rect.w - 110, rect.y + 17, 106, P.textSub, 15);
      body = { x: rect.x, y: rect.y + 40, w: rect.w, h: rect.h - 40 };
    }
    if (!visible.length && tournament && series.length) {
      this.label('当前筛选下暂无匹配系列赛', body.x + 8, body.y + 24, body.w, P.textSub, 17);
      return;
    }
    this.scrollList(body, visible.length, 48, (i, y) => {
      const s = visible[i];
      if (y < body.y - 4 || y + 42 > body.y + body.h + 4) return;
      const a = tournament ? this.team(tournament, s.team_a ?? s.a) : this.source(s.a);
      const b = tournament ? this.team(tournament, s.team_b ?? s.b) : this.source(s.b);
      const isSelected = Boolean(tournament && this.series === s.id);
      const isOwn = Boolean(tournament && (s.team_a === 0 || s.team_b === 0));
      const isCurrent = Boolean(tournament && tournament.current?.series === s.id);
      const playable = isSeriesPlayable(s);
      const statusText = isCurrent ? '进行中' : s.skipped ? '已跳过' : s.winner != null ? '已结束' : playable ? '可进行' : '待前序';
      const statusColor = isCurrent ? P.violet : s.skipped ? P.textMuted : s.winner != null ? P.emerald : playable ? P.cyan : P.textMuted;

      const cardRect: Rect = { x: body.x + 2, y: y + 2, w: body.w - 12, h: 42 };
      fillRoundRect(ctx, cardRect.x, cardRect.y, cardRect.w, cardRect.h, 8, isSelected ? 'rgba(92, 225, 208, 0.13)' : isOwn ? 'rgba(244, 200, 106, 0.08)' : P.bgCard);
      strokeRoundRect(ctx, cardRect.x, cardRect.y, cardRect.w, cardRect.h, 8, isSelected ? P.cyan : isCurrent ? P.violet : P.border, isSelected || isCurrent ? 1.8 : 1);
      if (isOwn) fillRoundRect(ctx, cardRect.x, cardRect.y + 4, 4, cardRect.h - 8, 2, P.gold);

      if (tournament && y >= body.y && y + 42 <= body.y + body.h) {
        this.stage.addHitRegion({
          ...cardRect,
          menuFeedback: true,
          menuCue: 'menu_tab',
          onTap: () => { this.series = s.id; },
        });
      }

      this.label(`${s.stage} · ${s.id}`, cardRect.x + 14, cardRect.y + 21, 210, P.textSub, 16);
      this.label(`${a}  ${(s.score ?? [0, 0]).join(' : ')}  ${b}`, cardRect.x + 230, cardRect.y + 21, cardRect.w - 430, isOwn ? P.gold : P.textMain, 17);
      this.label(`BO${s.best_of}`, cardRect.x + cardRect.w - 184, cardRect.y + 21, 64, P.textSub, 15);
      drawPill(ctx, cardRect.x + cardRect.w - 112, cardRect.y + 9, 98, 24, 'rgba(255,255,255,0.04)', statusColor, isOwn ? `★ ${statusText}` : statusText, statusColor, 13);
    });
  }

  private renderBracket(rect: Rect, t: Effect): void {
    const all: Effect[] = t.series ?? [];
    if (!all.length) return;
    const rounds = [...new Set(all.map(s => s.stage))];
    const start = Math.min(this.bracketOffset, Math.max(0, rounds.length - 3));
    const columns = rounds.slice(start, start + 3).map(stage => all.filter(s => s.stage === stage));
    const width = rect.w / 3;
    const cardW = Math.floor(width - 28);
    const cardH = 76;
    const rowH = 86;
    const body: Rect = { ...rect, y: rect.y + 44, h: rect.h - 44 };
    const maxRows = Math.max(0, ...columns.map(column => column.length));
    const scroll = Math.max(0, Math.min(this.scroll, Math.max(0, maxRows * rowH - body.h)));
    this.scroll = scroll;
    const positions = new Map<string, { x: number; y: number }>();
    columns.forEach((column, i) => column.forEach((s, j) => positions.set(s.id, { x: rect.x + width * i, y: body.y + rowH * j - scroll })));

    const traceTarget = this.series || t.current?.series || '';
    const traced = traceSeriesPath(all, traceTarget);
    const hasTrace = traced.nodes.size > 0;
    const ctx = this.stage.ctx;

    ctx.save();
    ctx.beginPath();
    ctx.rect(body.x, body.y, body.w, body.h);
    ctx.clip();

    // Draw W: (solid) and L: (dashed) connectors with path highlighting
    for (const column of columns) {
      for (const s of column) {
        const next = positions.get(s.id)!;
        for (const field of ['a', 'b'] as const) {
          const ref = String(s[field] ?? '');
          const match = /^([WL]):(.+)$/.exec(ref);
          const from = match ? positions.get(match[2]) : undefined;
          if (!match || !from || from.x >= next.x) continue;
          const isLoser = match[1] === 'L';
          const edgeKey = `${match[2]}->${s.id}:${field}`;
          const inTrace = traced.edges.has(edgeKey);
          const fromX = from.x + 4 + cardW;
          const fromY = from.y + cardH / 2;
          const toX = next.x + 4;
          const toY = next.y + (field === 'a' ? cardH * 0.42 : cardH * 0.72);
          const midX = Math.round((fromX + toX) / 2);

          ctx.save();
          if (isLoser) ctx.setLineDash([5, 4]);
          if (hasTrace) {
            ctx.globalAlpha = inTrace ? 1 : 0.24;
            ctx.strokeStyle = inTrace ? (isLoser ? P.rose : P.gold) : P.border;
            ctx.lineWidth = inTrace ? 2.4 : 1.1;
          } else {
            ctx.strokeStyle = isLoser ? 'rgba(241, 108, 141, 0.58)' : P.borderBright;
            ctx.lineWidth = 1.5;
          }
          ctx.beginPath();
          ctx.moveTo(fromX, fromY);
          ctx.lineTo(midX, fromY);
          ctx.lineTo(midX, toY);
          ctx.lineTo(toX, toY);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // Draw upgraded 2-row score cards with separated Selected vs Registered styling
    columns.forEach(column => column.forEach(s => {
      const pos = positions.get(s.id)!;
      if (pos.y + cardH < body.y || pos.y > body.y + body.h) return;
      const cardX = pos.x + 4;
      const cardY = pos.y;
      const isSelected = this.series === s.id;
      const isOwn = s.team_a === 0 || s.team_b === 0;
      const isCurrent = t.current?.series === s.id;
      const isSkipped = Boolean(s.skipped);
      const isDone = s.winner != null;
      const playable = isSeriesPlayable(s);
      const dimmed = hasTrace && !traced.nodes.has(s.id);

      const bg = isSelected
        ? 'rgba(92, 225, 208, 0.14)'
        : isOwn
          ? 'rgba(244, 200, 106, 0.09)'
          : isSkipped
            ? 'rgba(18, 22, 38, 0.65)'
            : P.bgCard;
      const border = isSelected
        ? P.cyan
        : isCurrent
          ? P.violet
          : playable
            ? P.borderBright
            : P.border;

      ctx.save();
      // Opaque backing masks any cross-column connector passing behind a dimmed card
      fillRoundRect(ctx, cardX, cardY, cardW, cardH, 9, P.bgPanel);
      if (dimmed) ctx.globalAlpha = 0.45;
      fillRoundRect(ctx, cardX, cardY, cardW, cardH, 9, bg);
      if (isSkipped) ctx.setLineDash([5, 4]);
      strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 9, border, isSelected || isCurrent ? 2.2 : 1.2);
      ctx.setLineDash([]);

      // Left gold bar for registered team (distinct from cyan selection outline)
      if (isOwn) {
        fillRoundRect(ctx, cardX, cardY + 5, 4, cardH - 10, 2, P.gold);
      }

      // Header line: ID + BO + status + own badge
      const statusLabel = isCurrent ? '进行中' : isSkipped ? '已跳过' : isDone ? '完赛' : playable ? '可打' : '待定';
      const statusColor = isCurrent ? P.violet : isSkipped ? P.textMuted : isDone ? P.emerald : playable ? P.cyan : P.textMuted;
      this.label(`${s.id} · BO${s.best_of}`, cardX + 12, cardY + 13, cardW - 120, isSelected ? P.cyan : P.textSub, 13);
      const rightMeta = `${isOwn ? '★报名 · ' : ''}${statusLabel}`;
      drawClippedText(ctx, rightMeta, cardX + cardW - 10, cardY + 13, 128, isOwn ? P.gold : statusColor, '600 13px "PingFang SC", "Microsoft YaHei", sans-serif', 'right');

      ctx.fillStyle = 'rgba(98, 118, 178, 0.24)';
      ctx.fillRect(cardX + 10, cardY + 24, cardW - 20, 1);

      // Two-row matchup: Team A + score[0], Team B + score[1]
      const aName = this.team(t, s.team_a ?? s.a);
      const bName = this.team(t, s.team_b ?? s.b);
      const score = s.score ?? [0, 0];
      const aWin = isDone && s.winner === s.team_a;
      const bWin = isDone && s.winner === s.team_b;
      const aLose = isDone && !aWin;
      const bLose = isDone && !bWin;

      const aColor = aWin ? P.gold : aLose ? P.textMuted : s.team_a === 0 ? '#ffe199' : P.textMain;
      const bColor = bWin ? P.gold : bLose ? P.textMuted : s.team_b === 0 ? '#ffe199' : P.textMain;
      this.label(`${aWin ? '▸ ' : ''}${aName}`, cardX + 12, cardY + 39, cardW - 52, aColor, 16);
      drawClippedText(ctx, String(score[0]), cardX + cardW - 12, cardY + 39, 32, aWin ? P.gold : aLose ? P.textMuted : P.textMain, '700 16px "PingFang SC", "Microsoft YaHei", sans-serif', 'right');

      this.label(`${bWin ? '▸ ' : ''}${bName}`, cardX + 12, cardY + 62, cardW - 52, bColor, 16);
      drawClippedText(ctx, String(score[1]), cardX + cardW - 12, cardY + 62, 32, bWin ? P.gold : bLose ? P.textMuted : P.textMain, '700 16px "PingFang SC", "Microsoft YaHei", sans-serif', 'right');
      ctx.restore();

      const hitTop = Math.max(body.y, cardY);
      const hitBottom = Math.min(body.y + body.h, cardY + cardH);
      if (hitBottom - hitTop >= 18) {
        this.stage.addHitRegion({
          x: cardX,
          y: hitTop,
          w: cardW,
          h: hitBottom - hitTop,
          menuFeedback: true,
          menuCue: 'menu_tab',
          onTap: () => { this.series = s.id; },
        });
      }
    }));
    ctx.restore();

    // Column stage titles + paging & "定位当前" controls
    columns.forEach((column, i) => {
      const stageLeft = rect.x + i * width + (i === 0 ? 60 : 8);
      const stageMaxW = i === 2 ? Math.max(80, width - 256) : width - 66;
      this.label(column[0].stage, stageLeft, rect.y + 18, stageMaxW, P.textMain, 17);
    });
    this.button({ x: rect.x + 4, y: rect.y, w: 50, h: 36 }, '←', () => { this.bracketOffset = Math.max(0, start - 1); this.scroll = 0; }, false, start <= 0);
    const pageText = `${start + 1}-${Math.min(rounds.length, start + 3)}/${rounds.length}轮`;
    drawPill(ctx, rect.x + rect.w - 252, rect.y + 4, 82, 28, 'rgba(30, 37, 64, 0.92)', P.border, pageText, P.textSub, 13);
    drawButton(this.stage, ctx, { x: rect.x + rect.w - 162, y: rect.y, w: 98, h: 36 }, '定位当前', () => {
      const focus = findFocusSeries(t, this.series);
      if (focus && !this.series) this.series = focus.id;
      this.bracketOffset = findFocusRoundOffset(rounds, all, t, this.series, 3);
      this.scroll = 0;
    }, { bg: P.bgCard, border: P.cyan, color: P.cyan, fontSize: 15, radius: 9, menuFeedback: true, menuCue: 'menu_tab' });
    this.button({ x: rect.x + rect.w - 56, y: rect.y, w: 52, h: 36 }, '→', () => { this.bracketOffset = start + 1; this.scroll = 0; }, false, start + 3 >= rounds.length);
    this.stage.addScrollZone({ ...body, key: 'classic-bracket', contentHeight: maxRows * rowH, getOffset: () => this.scroll, onScroll: offset => { this.scroll = offset; } });
  }

  private source(source: number | string): string {
    if (typeof source === 'number') return `${source + 1} 号种子`;
    const raw = String(source);
    if (raw.startsWith('D:')) return `小组晋级 #${Number(raw.slice(2)) + 1}`;
    if (raw.startsWith('N:')) return `${raw[2]}区第${raw.slice(3)}名`;
    return raw.replace(/^W:/, '胜 ').replace(/^L:/, '负 ').replace(/^Q:/, '晋级 ');
  }

  private liftColor(hex: string): string {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
    return '#' + [1, 3, 5].map(i =>
      Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.65 + 255 * 0.35).toString(16).padStart(2, '0')).join('');
  }

  private renderBattleTopHud(left: number, right: number): void {
    const ctx = this.stage.ctx;
    const room = this.room;
    const snapshot = this.playback.snapshot ?? room?.snapshot;
    fillRoundRect(ctx, 0, 0, 1280, 58, 0, THEME.surfaces.topbarBg);
    this.stage.drawTopbarSheen(ctx, 58);
    ctx.fillStyle = THEME.surfaces.topbarBorder;
    ctx.fillRect(0, 57, 1280, 1);

    drawButton(this.stage, ctx, { x: left, y: 11, w: 92, h: 36 }, '← 返回', () => {
      void this.leaveRoom();
    }, { fontSize: 17, radius: 18, bg: P.bgCard, border: P.borderBright, menuFeedback: true, menuCue: 'menu_tab' });

    let lx = left + 98;
    const roundNum = snapshot?.state.round ?? 0;
    drawPill(ctx, lx, 13, 168, 32, 'rgba(156, 134, 236, 0.16)', P.violet, `经典对决 · 第 ${roundNum} 回合`, P.textMain, 16);
    lx += 174;

    if (room?.classic.tournament_id) {
      const match = this.tournament?.series.find((s: Effect) => s.id === this.tournament?.current?.series);
      if (match) {
        const label = `${match.stage} ${match.score.join(':')} BO${match.best_of}`;
        drawPill(ctx, lx, 13, 154, 32, 'rgba(244, 200, 106, 0.12)', P.goldSoft, label, P.gold, 15);
        lx += 160;
      }
    }

    const phasePill = this.ended && !this.playback.blocked
      ? { text: '战斗结束', bg: 'rgba(244, 200, 106, 0.16)', border: P.gold, color: P.gold }
      : !room?.classic.started
        ? { text: '开战准备', bg: 'rgba(92, 225, 208, 0.14)', border: P.cyan, color: P.cyan }
        : this.playback.blocked
          ? { text: '战斗演出中', bg: 'rgba(92, 225, 208, 0.14)', border: P.cyan, color: P.cyan }
          : room.snapshot.reaction
            ? { text: '反应结算中', bg: 'rgba(241, 108, 141, 0.16)', border: P.rose, color: P.rose }
            : this.humanTurn
              ? { text: '你的回合', bg: 'rgba(244, 200, 106, 0.20)', border: P.gold, color: P.gold }
              : { text: 'AI 行动中', bg: 'rgba(115, 126, 166, 0.16)', border: P.borderBright, color: P.textSub };
    drawPill(ctx, lx, 13, 108, 32, phasePill.bg, phasePill.border, phasePill.text, phasePill.color, 16);
    lx += 114;

    let rx = Math.min(right, this.stage.topbarRightEdge);
    if (room) {
      const units = snapshot?.units ?? [];
      rx -= 64;
      drawButton(this.stage, ctx, { x: rx, y: 11, w: 64, h: 36 }, '操控', () => {
        this.side = room.classic.side;
        this.selected = units.filter(u => u.controller === room.me).map(u => u.uid);
        this.show('control');
      }, { fontSize: 16, radius: 18, disabled: this.ended || !room.classic.started, menuFeedback: true });

      const isSpectator = room.classic.side === 'spectator';
      rx -= 96;
      drawButton(this.stage, ctx, { x: rx, y: 11, w: 90, h: 36 }, '转为观战', () => {
        void this.run(async () => {
          this.side = 'spectator';
          this.selected = [];
          this.pendingFallen = null;
          this.fallenNotice = null;
          if (this.overlay === 'fallen') this.overlay = '';
          await this.control('selection', { side: 'spectator', units: [] });
          await this.resumeIfFallenPaused();
          this.stage.showToast('已转为观战');
        });
      }, {
        fontSize: 16,
        radius: 18,
        border: isSpectator ? P.border : P.cyan,
        color: isSpectator ? P.textMuted : P.cyan,
        disabled: this.ended || !room.classic.started || this.busy || isSpectator,
        menuFeedback: true,
      });

      rx -= 70;
      drawButton(this.stage, ctx, { x: rx, y: 11, w: 64, h: 36 }, '日志', () => { this.replayModal = null; this.show('log'); }, { fontSize: 16, radius: 18, menuFeedback: true });

      rx -= 64;
      drawButton(this.stage, ctx, { x: rx, y: 11, w: 58, h: 36 }, `${room.speed}×`, () => {
        void this.run(() => this.control('speed', { speed: room.speed === 4 ? 1 : room.speed * 2 }));
      }, { fontSize: 16, radius: 18, border: P.cyan, color: P.cyan, disabled: this.busy });

      rx -= 74;
      drawButton(this.stage, ctx, { x: rx, y: 11, w: 68, h: 36 }, room.running ? '暂停' : '继续', () => {
        void this.run(() => this.control(room.running ? 'pause' : 'play'));
      }, { fontSize: 16, radius: 18, bg: room.running ? P.bgCard : '#223836', border: room.running ? P.goldSoft : P.emerald, color: room.running ? P.gold : P.emerald, disabled: this.busy });
    }

    if (rx - lx >= 102) {
      drawPill(ctx, rx - 100, 13, 94, 32, 'rgba(244, 200, 106, 0.10)', 'rgba(244, 200, 106, 0.40)', `${this.profile?.coins ?? '…'} 金币`, P.gold, 16);
    }
  }

  private renderRoom(left: number, right: number): void {
    const room = this.room;
    if (!room) return;
    const snapshot = this.playback.snapshot ?? room.snapshot;
    const units = snapshot.units, actor = units.find(u => u.uid === snapshot.turn?.uid);
    const selected = units.find(u => u.uid === this.inspected) ?? actor;

    if (!room.classic.started && !this.ended) {
      this.renderPreparation({ x: left, y: 66, w: right - left, h: 638 }, room, units);
      return;
    }

    const info: Rect = { x: left, y: 66, w: 238, h: 422 };
    const orders: Rect = { x: right - 260, y: 66, w: 260, h: 350 };
    const arena: Rect = { x: left + 250, y: 66, w: right - left - 522, h: 638 };

    this.renderUnitInspector(info, selected, actor);
    this.drawBoard(arena, { ...room, snapshot }, actor, selected);
    this.renderInitiativeStrip(orders, room, snapshot, units, actor);

    if (this.ended && !this.playback.blocked) {
      this.renderResult({ x: arena.x + 10, y: 554, w: arena.w - 20, h: 142 }, room);
      return;
    }
    this.renderTacticalCluster(left, room, selected, actor);
    this.renderSkillWheel(right, room, actor);
  }

  private renderUnitInspector(rect: Rect, selected?: Effect, actor?: Effect): void {
    const ctx = this.stage.ctx;
    drawGlassPanel(ctx, rect);
    if (!selected) {
      drawClippedText(ctx, '点击棋子或先攻栏\n查看角色状态', rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w - 24, P.textMuted, '18px "PingFang SC", sans-serif', 'center', 'middle');
      return;
    }
    const isActor = selected.uid === actor?.uid;
    const teamColor = selected.team === 'Y' ? P.cyan : P.rose;
    const c = this.character(selected.serial);

    // Top accent bar
    fillRoundRect(ctx, rect.x + 14, rect.y + 1, rect.w - 28, 2.5, 1.5, isActor ? P.gold : teamColor);

    const unitSide: 'Y' | 'X' = selected.team === 'Y' ? 'Y' : 'X';
    const teamLabel = this.sideTeamName(unitSide);
    drawClippedText(ctx, isActor ? '当前行动' : '单位详情', rect.x + 14, rect.y + 23, rect.w - 132, isActor ? P.gold : P.textSub, '700 16px "PingFang SC", sans-serif', 'left', 'middle');
    drawPill(ctx, rect.x + rect.w - 114, rect.y + 10, 102, 26, unitSide === 'Y' ? 'rgba(92,225,208,0.14)' : 'rgba(241,108,141,0.14)', teamColor, teamLabel, teamColor, 14);

    // Emblem with subtle glow
    const cx = rect.x + rect.w / 2, cy = rect.y + 72;
    ctx.save();
    const aura = ctx.createRadialGradient(cx, cy, 8, cx, cy, 40);
    aura.addColorStop(0, selected.team === 'Y' ? 'rgba(92, 225, 208, 0.24)' : 'rgba(241, 108, 141, 0.24)');
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath(); ctx.arc(cx, cy, 40, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const selectedStack = selected.summon ? classicSummonStackCount(selected, this.units()) : 1;
    const inspectorBadgeR = selected.summon ? 22 : 28;
    const inspectorVisual = selected.summon ? resolveSummonTokenVisual(selected.name, c?.color ?? P.violet) : null;
    const inspectorPortrait = !selected.summon ? portraitRegistry.get(selected.serial) : null;
    if (inspectorPortrait) {
      drawPortraitCircleWithEmblem(
        ctx,
        inspectorPortrait,
        cx,
        cy,
        inspectorBadgeR + 2,
        {
          name: c?.emblem ?? 'star',
          accent: c?.color ?? P.violet,
          border: isActor ? P.gold : teamColor,
          badgeRadius: 11,
        },
        isActor ? P.gold : teamColor,
      );
    } else {
      drawEmblemBadge(
        ctx,
        cx,
        cy,
        inspectorBadgeR,
        inspectorVisual ? inspectorVisual.emblem : c?.emblem ?? 'star',
        inspectorVisual ? inspectorVisual.accent : c?.color ?? P.violet,
        isActor ? P.gold : teamColor,
        undefined,
        selected.summon,
      );
    }
    if (selected.summon && selectedStack > 1) {
      drawSummonStackBadge(ctx, cx, cy, inspectorBadgeR, selectedStack, '#ffd875', false);
    }

    drawClippedText(ctx, selected.name, cx, rect.y + 118, rect.w - 20, P.textMain, '700 21px "PingFang SC", sans-serif', 'center', 'middle');
    const summonLabel = selected.summon ? `召唤单位 ×${selectedStack}` : '';
    const subInfo = [c?.role || summonLabel, selected.coord ? `位置 ${selected.coord}` : ''].filter(Boolean).join(' · ');
    drawClippedText(ctx, subInfo || '战斗单位', cx, rect.y + 141, rect.w - 20, P.textMuted, '16px "PingFang SC", sans-serif', 'center', 'middle');

    // Resource bars (HP / MP / SAN)
    const bx = rect.x + 14, bw = rect.w - 28;
    const hpMax = Math.max(1, selected.hp_max || 1);
    const mpMax = Math.max(1, selected.mp_max || selected.mp || 1);

    drawClippedText(ctx, 'HP', bx, rect.y + 167, 42, P.textSub, '700 16px sans-serif');
    drawClippedText(ctx, `${selected.hp} / ${selected.hp_max}`, bx + bw, rect.y + 167, 150, selected.hp / hpMax <= 0.3 ? P.rose : P.textMain, '700 16px sans-serif', 'right');
    drawProgressBar(ctx, bx, rect.y + 179, bw, 7, selected.hp / hpMax, '#101528', selected.team === 'Y' ? P.emerald : P.rose, 3.5);

    drawClippedText(ctx, 'MP', bx, rect.y + 202, 42, P.textSub, '700 16px sans-serif');
    drawClippedText(ctx, `${selected.mp}${selected.mp_max ? ` / ${selected.mp_max}` : ''}`, bx + bw, rect.y + 202, 150, '#a8b5ff', '700 16px sans-serif', 'right');
    drawProgressBar(ctx, bx, rect.y + 214, bw, 6, selected.mp / mpMax, '#101528', P.violet, 3);

    drawClippedText(ctx, 'SAN', bx, rect.y + 236, 48, P.textSub, '700 16px sans-serif');
    drawClippedText(ctx, `${selected.san}`, bx + bw, rect.y + 236, 140, P.gold, '700 16px sans-serif', 'right');
    drawProgressBar(ctx, bx, rect.y + 248, bw, 5, Math.min(1, Math.max(0, selected.san) / 100), '#101528', '#e5b567', 2.5);

    // Action pips (主动作 / 附加动作)
    const mainAct = Number(selected.actions?.['主动'] ?? 0);
    const bonusAct = Number(selected.actions?.['附加'] ?? 0);
    const pipY = rect.y + 276;
    fillRoundRect(ctx, bx, pipY - 14, bw, 30, 8, 'rgba(14, 19, 36, 0.72)');
    strokeRoundRect(ctx, bx, pipY - 14, bw, 30, 8, 'rgba(72, 86, 136, 0.35)', 1);
    ctx.fillStyle = 'rgba(72, 86, 136, 0.45)';
    ctx.fillRect(bx + bw / 2, pipY - 9, 1, 18);
    const halfW = bw / 2;
    const drawPipGroup = (label: string, count: number, x0: number, color: string) => {
      drawClippedText(ctx, label, x0 + 8, pipY + 1, 24, P.textSub, '600 15px "PingFang SC", sans-serif');
      const dots = Math.min(3, Math.max(1, count));
      for (let i = 0; i < dots; i++) {
        ctx.beginPath();
        ctx.arc(x0 + 36 + i * 11, pipY + 1, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = i < count ? color : '#28304d';
        ctx.fill();
      }
      drawClippedText(ctx, String(count), x0 + halfW - 10, pipY + 1, 24, count > 0 ? color : P.textMuted, '700 16px sans-serif', 'right');
    };
    drawPipGroup('主', mainAct, bx, P.gold);
    drawPipGroup('附', bonusAct, bx + halfW, P.cyan);

    // Status & buff pills
    const tags: { text: string; buff: boolean }[] = [
      ...(selected.statuses ?? []).map((s: Effect) => ({ text: String(s.auxType ?? s.name ?? ''), buff: false })),
      ...(selected.buffs ?? []).map((b: Effect) => ({ text: String(b.auxType ?? b.spellName ?? b.name ?? ''), buff: true })),
    ].filter(t => t.text);
    const tagTop = rect.y + 300;
    if (!tags.length) {
      drawClippedText(ctx, '状态良好 · 无异常效果', cx, tagTop + 30, bw, P.textMuted, '16px "PingFang SC", sans-serif', 'center', 'middle');
    } else {
      const colW = (bw - 6) / 2;
      tags.slice(0, 6).forEach((tag, i) => {
        const tx = bx + (i % 2) * (colW + 6);
        const ty = tagTop + Math.floor(i / 2) * 26;
        drawPill(ctx, tx, ty, colW, 24,
          tag.buff ? 'rgba(72, 214, 141, 0.14)' : 'rgba(241, 108, 141, 0.15)',
          tag.buff ? 'rgba(72, 214, 141, 0.55)' : 'rgba(241, 108, 141, 0.55)',
          tag.text, tag.buff ? P.emerald : '#ff99b2', 14);
      });
    }

    drawButton(this.stage, ctx, { x: bx, y: rect.y + rect.h - 44, w: bw, h: 36 }, '角色百科', () => this.wikiFor(selected.serial), {
      fontSize: 17, radius: 18, bg: 'rgba(28, 36, 64, 0.92)', border: c ? P.borderBright : '#252c44', disabled: !c, menuFeedback: true,
    });
  }

  private renderInitiativeStrip(rect: Rect, room: ClassicRoom, snapshot: Effect, units: Effect[], actor?: Effect): void {
    const ctx = this.stage.ctx;
    drawGlassPanel(ctx, rect);
    const aliveY = units.filter(u => u.team === 'Y' && u.life_state !== 'defeated' && u.hp > 0).length;
    const aliveX = units.filter(u => u.team === 'X' && u.life_state !== 'defeated' && u.hp > 0).length;
    drawClippedText(ctx, '先攻顺序', rect.x + 14, rect.y + 23, 120, P.textMain, '700 18px "PingFang SC", sans-serif');
    drawClippedText(ctx, `左 ${aliveY} · 右 ${aliveX}`, rect.x + rect.w - 14, rect.y + 23, 110, P.textSub, '600 16px "PingFang SC", sans-serif', 'right');

    const base = (snapshot.initiative ?? []).map((e: Effect) => units.find(u => u.uid === (e.baseUserId || e.userId))).filter(Boolean) as Effect[];
    const rows = base.length ? [...new Map(base.map(u => [u.uid, u])).values()] : units;
    const body: Rect = { x: rect.x + 8, y: rect.y + 40, w: rect.w - 16, h: rect.h - 48 };
    const rowH = 50;
    const contentH = rows.length * rowH;
    this.initiativeScroll = Math.max(0, Math.min(this.initiativeScroll, Math.max(0, contentH - body.h)));

    ctx.save();
    ctx.beginPath(); ctx.rect(body.x, body.y, body.w, body.h); ctx.clip();
    rows.forEach((u, i) => {
      const y = body.y + i * rowH - this.initiativeScroll;
      if (y + rowH <= body.y || y >= body.y + body.h) return;
      const isActor = u.uid === actor?.uid;
      const isInspected = u.uid === this.inspected;
      const dead = u.life_state === 'defeated' || u.hp <= 0;
      const teamColor = u.team === 'Y' ? P.cyan : P.rose;
      const card: Rect = { x: body.x + 2, y: y + 2, w: body.w - (contentH > body.h ? 10 : 4), h: rowH - 5 };

      fillRoundRect(ctx, card.x, card.y, card.w, card.h, 9, isActor ? hexToRgba(P.violet, THEME.isLight ? 0.16 : 0.30) : dead ? THEME.surfaces.disabledBg : P.bgCard);
      strokeRoundRect(ctx, card.x, card.y, card.w, card.h, 9, isActor ? P.gold : isInspected ? P.cyan : P.border, isActor ? 1.6 : 1);
      fillRoundRect(ctx, card.x + 1, card.y + 6, 3.5, card.h - 12, 2, dead ? '#3d4563' : teamColor);

      const stackCount = u.summon ? classicSummonStackCount(u, units) : 1;
      const prefix = isActor ? '▶ ' : '';
      const stackSuffix = u.summon && stackCount > 1 ? ` ×${stackCount}` : '';
      drawClippedText(ctx, `${prefix}${u.name}${stackSuffix}`, card.x + 11, card.y + 15, card.w - 64, dead ? P.textMuted : isActor ? P.gold : P.textMain, '700 16px "PingFang SC", sans-serif');
      const ctrl = u.controller === room.me ? '手' : 'AI';
      drawPill(ctx, card.x + card.w - 44, card.y + 5, 36, 20,
        u.controller === room.me ? 'rgba(92, 225, 208, 0.16)' : 'rgba(115, 126, 166, 0.16)',
        u.controller === room.me ? 'rgba(92, 225, 208, 0.55)' : 'rgba(115, 126, 166, 0.4)',
        ctrl, u.controller === room.me ? P.cyan : P.textSub, 14);

      const hpRatio = u.hp / Math.max(1, u.hp_max);
      const mpVal = Math.max(0, Number(u.mp ?? 0));
      const mpMax = Number(u.mp_max ?? 0);
      const hasMp = !u.summon || mpVal > 0 || mpMax > 0;
      const hpBarY = hasMp ? card.y + card.h - 13 : card.y + card.h - 10;
      drawProgressBar(ctx, card.x + 11, hpBarY, card.w - 64, 4, hpRatio, '#0f1324', dead ? '#3a425e' : u.team === 'Y' ? P.emerald : P.rose, 2);
      if (hasMp) {
        const mpDenom = Math.max(1, mpMax || Math.max(10, mpVal));
        drawProgressBar(ctx, card.x + 11, hpBarY + 5.5, card.w - 64, 2.5, Math.min(1, mpVal / mpDenom), '#0f1324', dead ? '#34415e' : '#6ca8ff', 1.2);
      }
      drawClippedText(ctx, dead ? '阵亡' : `${u.hp}`, card.x + card.w - 8, card.y + card.h - 10, 44, dead ? P.rose : P.textSub, '600 14px sans-serif', 'right');

      if (card.y >= body.y - 4 && card.y + card.h <= body.y + body.h + 4) {
        this.stage.addHitRegion({ x: card.x, y: Math.max(card.y, body.y), w: card.w, h: Math.min(card.y + card.h, body.y + body.h) - Math.max(card.y, body.y), onTap: () => { this.inspected = u.uid; } });
      }
    });
    ctx.restore();

    if (contentH > body.h) {
      const thumbH = Math.max(24, body.h * body.h / contentH);
      const trackX = body.x + body.w - 5;
      fillRoundRect(ctx, trackX, body.y, 4, body.h, 2, P.border);
      fillRoundRect(ctx, trackX, body.y + (body.h - thumbH) * this.initiativeScroll / (contentH - body.h), 4, thumbH, 2, P.goldSoft);
    }
    this.stage.addScrollZone({ ...body, key: 'classic-initiative', contentHeight: contentH, getOffset: () => this.initiativeScroll, onScroll: v => { this.initiativeScroll = v; } });
  }

  private drawBoard(rect: Rect, room: ClassicRoom, actor?: Effect, selected?: Effect): void {
    const ctx = this.stage.ctx, map = room.snapshot.map;
    const now = this.playback.time;
    const wall = Date.now();
    this.boardPoints.clear();
    drawGlassPanel(ctx, rect, { fill: THEME.surfaces.glassFillMuted });
    if (!map?.width || !map?.height) return;

    // Top subtle tactical guidance strip inside arena
    const hint = !room.classic.started && !this.ended
      ? '开战准备 · 选择操控队伍与角色后点击确认开战'
      : this.cells.length
        ? '点击青绿色高亮格移动 · 再次轻点「移动」取消'
        : this.playback.blocked
          ? '战斗演出中…'
          : this.humanTurn
            ? '轻点招式一键智能施放 · 长按招式调参/选目标 · 长按棋子反选招式'
            : room.snapshot.reaction
              ? '正在结算防御反应…'
              : actor ? `等待 ${actor.name}（AI）行动…` : '等待行动…';
    drawClippedText(ctx, hint, rect.x + rect.w / 2, rect.y + 19, rect.w - 28, this.cells.length ? P.cyan : P.textSub, '600 16px "PingFang SC", sans-serif', 'center', 'middle');

    const topPad = 48, sidePad = 36, bottomPad = 24;
    const rawCell = Math.min((rect.w - sidePad * 2) / map.width, (rect.h - topPad - bottomPad) / map.height);
    const cell = Math.floor(Math.min(66, rawCell));
    const gridW = cell * map.width, gridH = cell * map.height;
    const x0 = Math.round(rect.x + (rect.w - gridW) / 2);
    const y0 = Math.round(rect.y + topPad + (rect.h - topPad - bottomPad - gridH) / 2);
    const bounds = { x: x0, y: y0, w: gridW, h: gridH };

    // Coordinate labels & subtle frame around chessboard
    for (let x = 0; x < map.width; x++) {
      drawClippedText(ctx, String.fromCharCode(65 + x), x0 + (x + 0.5) * cell, y0 - 12, 24, P.textMuted, '600 15px sans-serif', 'center', 'middle');
    }
    for (let y = 0; y < map.height; y++) {
      drawClippedText(ctx, String(y + 1), x0 - 15, y0 + (y + 0.5) * cell, 24, P.textMuted, '600 15px sans-serif', 'center', 'middle');
    }
    const bt = THEME.surfaces.board;
    strokeRoundRect(ctx, x0 - 2, y0 - 2, gridW + 4, gridH + 4, 6, bt.frameBorder, 1.4);

    const center = (coord: string) => {
      const match = /^([A-Z])(\d+)$/.exec(coord);
      if (!match) return null;
      const x = match[1].charCodeAt(0) - 65, y = Number(match[2]) - 1;
      return x < 0 || y < 0 || x >= map.width || y >= map.height ? null : { x: x0 + (x + .5) * cell, y: y0 + (y + .5) * cell };
    };

    ctx.save(); ctx.beginPath(); ctx.rect(bounds.x, bounds.y, bounds.w, bounds.h); ctx.clip();
    const cam = this.vfx.motion.shake2d(now, this.stage.feedback.settings, this.quality);
    if (cam.scale !== 1) {
      const cx = bounds.x + bounds.w / 2;
      const cy = bounds.y + bounds.h / 2;
      ctx.translate(cx + cam.x, cy + cam.y);
      ctx.scale(cam.scale, cam.scale);
      ctx.translate(-cx, -cy);
    } else if (cam.x !== 0 || cam.y !== 0) {
      ctx.translate(cam.x, cam.y);
    }

    const activeRing = this.ring && ringPage(this.ring.options, this.ring.page).find((_o, i) => i === ringHit(
      ringPoints(this.ring!.x, this.ring!.y, ringPage(this.ring!.options, this.ring!.page).length, this.stage.touchScale), this.ring!.px, this.ring!.py));
    const activeTarget = activeRing?.value?.target;
    const targets = new Set(this.ring?.options.map(o => o.value?.target));
    const zones = (room.snapshot.effects ?? []).flatMap((e: Effect) => {
      const c = e.type === 'zone' ? /^([A-P])(\d+)$/.exec(e.center ?? '') : null;
      return c ? [{ x: c[1].charCodeAt(0) - 65, y: Number(c[2]) - 1, radius: Number(e.radius ?? 0), name: String(e.spellName ?? '') }] : [];
    });

    const pulse = this.quality === 'minimal' ? 0.6 : 0.5 + 0.5 * Math.sin(wall / 360);
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
      const coord = String.fromCharCode(65 + x) + (y + 1), px = x0 + x * cell, py = y0 + y * cell;
      const usable = this.cells.includes(coord);
      const obstacle = Boolean(map.obstacles?.[coord]);
      const zone = zones.some((z: { x: number; y: number; radius: number }) => Math.max(Math.abs(z.x - x), Math.abs(z.y - y)) <= z.radius);

      ctx.fillStyle = obstacle ? bt.wall : zone ? bt.zone : (x + y) % 2 ? bt.cellDark : bt.cellLight;
      ctx.fillRect(px, py, cell, cell);
      ctx.strokeStyle = bt.cellBorder;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);

      if (obstacle) {
        ctx.fillStyle = bt.wallBevelTop;
        ctx.fillRect(px + 3, py + 3, cell - 6, cell - 6);
        ctx.strokeStyle = bt.wallHatch;
        ctx.beginPath();
        ctx.moveTo(px + 6, py + cell - 6); ctx.lineTo(px + cell - 6, py + 6);
        ctx.stroke();
      } else if (usable) {
        ctx.fillStyle = `rgba(72, 214, 141, ${0.16 + pulse * 0.12})`;
        ctx.fillRect(px + 2, py + 2, cell - 4, cell - 4);
        ctx.strokeStyle = `rgba(92, 225, 208, ${0.55 + pulse * 0.35})`;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(px + 2.5, py + 2.5, cell - 5, cell - 5);
        ctx.fillStyle = P.cyan;
        ctx.beginPath(); ctx.arc(px + cell / 2, py + cell / 2, Math.max(2.5, cell * 0.07), 0, Math.PI * 2); ctx.fill();
        this.stage.addHitRegion({ x: px, y: py, w: cell, h: cell, onTap: () => void this.run(() => this.action({ command: `.a m ${coord}` })) });
      }
    }

    // Subtle zone perimeter frames
    for (const z of zones) {
      const zx = x0 + Math.max(0, z.x - z.radius) * cell;
      const zy = y0 + Math.max(0, z.y - z.radius) * cell;
      const zw = (Math.min(map.width - 1, z.x + z.radius) - Math.max(0, z.x - z.radius) + 1) * cell;
      const zh = (Math.min(map.height - 1, z.y + z.radius) - Math.max(0, z.y - z.radius) + 1) * cell;
      ctx.save();
      ctx.strokeStyle = `rgba(176, 142, 255, ${0.42 + pulse * 0.25})`;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(zx + 2, zy + 2, zw - 4, zh - 4);
      ctx.setLineDash([]);
      if (z.name) drawClippedText(ctx, z.name, zx + zw / 2, zy + 12, zw - 8, 'rgba(214, 194, 255, 0.85)', '600 14px "PingFang SC", sans-serif', 'center', 'middle');
      ctx.restore();
    }

    this.vfx.anchors(ctx, room.snapshot, center, cell, now, this.quality);
    const renderPoses = collapseClassicSummonPoses(
      classicPoses(room.snapshot, this.playback.cues, now, this.quality),
      room.snapshot,
    );
    const minimal = this.quality === 'minimal';
    for (const { pose, stackCount, memberUids } of renderPoses) {
      const u = pose.unit;
      if (pose.alpha <= 0) continue;
      const x = x0 + (pose.x + .5) * cell, y = y0 + (pose.y + .5) * cell;
      for (const mid of memberUids) this.boardPoints.set(mid, { x, y });
      const c = this.character(u.serial);
      const isActor = Boolean(actor && (u.uid === actor.uid || memberUids.includes(actor.uid)));
      const isSelected = Boolean(selected && (u.uid === selected.uid || memberUids.includes(selected.uid)));
      const isActiveTarget = Boolean(activeTarget && (u.uid === activeTarget || memberUids.includes(activeTarget)));
      const isTarget = memberUids.some(id => targets.has(id));
      const teamColor = u.team === 'Y' ? P.cyan : P.rose;
      const summonVisual = u.summon ? resolveSummonTokenVisual(u.name, c?.color ?? P.violet) : null;
      const badgeR = classicUnitRadius(cell, Boolean(u.summon), u.size ?? 1);
      const border = isActiveTarget ? P.gold : isTarget ? P.emerald : isActor ? P.gold : teamColor;
      const deform = this.vfx.motion.deformation(u.uid, now, this.quality);

      ctx.save(); ctx.globalAlpha = pose.alpha;
      // Active actor breathing floor aura
      if (isActor) {
        const ringR = badgeR + (u.summon ? 3.5 : 4) + (minimal ? 0 : pulse * 2.5);
        ctx.beginPath(); ctx.arc(x, y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(244, 200, 106, ${0.42 + pulse * 0.36})`;
        ctx.lineWidth = u.summon ? 1.8 : 2.2;
        ctx.stroke();
      } else if (isSelected) {
        const sR = badgeR + (u.summon ? 4 : 5);
        ctx.strokeStyle = 'rgba(92, 225, 208, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x, y, sR, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = u.summon ? 'rgba(0,0,0,.32)' : 'rgba(0,0,0,.38)';
      ctx.beginPath(); ctx.arc(x, y + badgeR * .62, badgeR * .78, 0, Math.PI * 2); ctx.fill();
      if (u.summon && !minimal) {
        ctx.strokeStyle = `${summonVisual?.accent ?? '#cca2ff'}78`;
        ctx.lineWidth = 1.1;
        traceHexagonPath(ctx, x, y + badgeR * .14, badgeR * 1.24);
        ctx.stroke();
      }
      ctx.translate(x + deform.x, y + deform.y); ctx.scale(pose.sx * deform.sx, pose.sy * deform.sy);
      if (u.summon && stackCount > 1) {
        drawSummonStackRings(ctx, 0, -2, badgeR, stackCount, teamColor, minimal);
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
      if (this.humanTurn) this.gestureRegion({ x: x - hitSize / 2, y: y - hitSize / 2, w: hitSize, h: hitSize }, `target:${u.uid}`,
        () => this.choices.flatMap(choice => choice.merged_options?.length
          ? choice.merged_options.flatMap(opt => {
            const matched = matchTargetUid(opt.targets);
            return matched ? [{ label: opt.label, value: { command: opt.command, target: matched } }] : [];
          })
          : (() => {
            const matched = matchTargetUid(choice.targets);
            return matched ? [{
              label: choice.name,
              value: {
                command: choice.recommended_command || choice.command,
                target: matched,
                ...(choice.recommended_params && Object.keys(choice.recommended_params).length ? { params: choice.recommended_params } : {}),
              },
            }] : [];
          })()),
        () => { this.inspected = u.uid; });
      else this.stage.addHitRegion({ x: x - hitSize / 2, y: y - hitSize / 2, w: hitSize, h: hitSize, onTap: () => { this.inspected = u.uid; } });
    }
    this.vfx.motion.render(ctx, center, cell, now, this.stage.feedback.settings, this.quality, true);

    // Tactical labels are always above the shapes and decorative particles.
    for (const { pose, stackCount, memberUids } of renderPoses) {
      if (pose.alpha <= 0) continue;
      const { unit: u } = pose, x = x0 + (pose.x + .5) * cell, y = y0 + (pose.y + .5) * cell;
      const badgeR = classicUnitRadius(cell, Boolean(u.summon), u.size ?? 1);
      const isActor = Boolean(actor && (u.uid === actor.uid || memberUids.includes(actor.uid)));
      const deform = this.vfx.motion.deformation(u.uid, now, this.quality);
      ctx.save(); ctx.globalAlpha = pose.alpha;
      const barWidth = classicBarWidth(cell, Boolean(u.summon), u.size ?? 1);
      const hpH = u.summon ? 4 : 5;
      const subH = u.summon ? 2 : 2.5;
      const subStep = subH + 1;
      const mpVal = Math.max(0, Number(u.mp ?? 0));
      const mpMax = Number(u.mp_max ?? 0);
      const hasMp = !u.summon || mpVal > 0 || mpMax > 0;
      const hasShield = pose.shield > 0;
      const plateH = hpH + 2 + (hasMp ? subStep : 0) + (hasShield ? subStep : 0);
      const bottom = y + badgeR + 2;
      const barX = x - barWidth / 2 + deform.hpBarShake;
      fillRoundRect(ctx, barX - 1, bottom - 1, barWidth + 2, plateH, 2.5, 'rgba(8, 11, 24, 0.90)');
      drawProgressBar(ctx, barX, bottom, barWidth, hpH, pose.lagHp / Math.max(1, u.hp_max), '#13182d', deform.hpBarFlash > 0.2 ? '#ffffff' : P.gold, 2);
      drawProgressBar(ctx, barX, bottom, barWidth, hpH, u.hp / Math.max(1, u.hp_max), 'rgba(0,0,0,0)', u.team === 'Y' ? P.emerald : P.rose, 2);
      if (deform.hpBarFlash > 0.05) {
        ctx.save();
        ctx.globalAlpha = pose.alpha * deform.hpBarFlash * 0.7;
        fillRoundRect(ctx, barX, bottom, barWidth, hpH, 2, '#ffffff');
        ctx.restore();
      }
      let nextBarY = bottom + hpH + 1;
      if (hasMp) {
        const mpDenom = Math.max(1, mpMax || Math.max(10, mpVal));
        drawProgressBar(ctx, barX, nextBarY, barWidth, subH, Math.min(1, mpVal / mpDenom), '#101426', '#6ca8ff', 1.2);
        nextBarY += subStep;
      }
      if (hasShield) {
        drawProgressBar(ctx, barX, nextBarY, barWidth, subH, Math.min(1, pose.shield / Math.max(1, u.hp_max)), '#101528', P.cyan, 1.2);
      }
      if (u.protected) {
        ctx.strokeStyle = P.gold; ctx.lineWidth = 1.6; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(x, y, badgeR + (u.summon ? 3 : 4), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      // Compact status/buff indicator dots right of token
      const hasDebuff = (u.statuses ?? []).length > 0;
      const hasBuff = (u.buffs ?? []).length > 0;
      if (hasDebuff || hasBuff) {
        const dx = x + badgeR + 4;
        const dotOffsetY = u.summon && stackCount > 1 ? 6 : 0;
        if (hasDebuff) { ctx.fillStyle = P.rose; ctx.beginPath(); ctx.arc(dx, y - 5 + dotOffsetY, 2.8, 0, Math.PI * 2); ctx.fill(); }
        if (hasBuff) { ctx.fillStyle = P.emerald; ctx.beginPath(); ctx.arc(dx, y + 4 + dotOffsetY, 2.8, 0, Math.PI * 2); ctx.fill(); }
      }
      const nameY = y - badgeR - (u.summon ? 8 : 10);
      const nameFs = u.summon
        ? resolveFontSize(cell >= 50 ? 12 : 11, { min: 10, max: 14 })
        : resolveFontSize(cell >= 50 ? 15 : 14, { min: 11, max: 18 });
      ctx.font = `700 ${nameFs}px "PingFang SC", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = u.summon ? 2.6 : 3.2; ctx.strokeStyle = 'rgba(8, 11, 24, 0.92)';
      ctx.strokeText(u.name, x, nameY, cell * (u.summon ? 1.35 : 1.6));
      ctx.fillStyle = isActor ? P.gold : P.textMain;
      ctx.fillText(u.name, x, nameY, cell * (u.summon ? 1.35 : 1.6));
      if (u.summon && stackCount > 1) {
        drawSummonStackBadge(ctx, x, y - 2, badgeR, stackCount, '#ffd875', true);
      }
      ctx.restore();
    }

    if (activeTarget) {
      const origin = this.boardPoints.get(this.turn?.uid), tip = this.boardPoints.get(activeTarget);
      if (origin && tip) {
        const mx = (origin.x + tip.x) / 2, my = (origin.y + tip.y) / 2 - Math.min(48, Math.hypot(tip.x - origin.x, tip.y - origin.y) * 0.18);
        ctx.save();
        ctx.strokeStyle = P.gold; ctx.lineWidth = 2.4; ctx.setLineDash([7, 5]);
        ctx.beginPath(); ctx.moveTo(origin.x, origin.y); ctx.quadraticCurveTo(mx, my, tip.x, tip.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(244, 200, 106, 0.85)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(tip.x, tip.y, cell * 0.44 + pulse * 3, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }
    this.vfx.motion.renderVignette(ctx, bounds, now, this.quality);
    this.vfx.feedback(ctx, this.playback.cues, room.snapshot, center, cell, now, this.quality, bounds);
    ctx.restore();
  }

  private renderParticipantCards(
    rect: Rect,
    units: Effect[],
    options: { compact?: boolean; lockSide?: 'Y' | 'X'; interactive?: boolean } = {},
  ): void {
    const ctx = this.stage.ctx;
    const compact = Boolean(options.compact);
    const interactive = options.interactive ?? true;
    const activeSide = options.lockSide ?? this.side;
    const leftUnits = units.filter(u => u.team === 'Y');
    const rightUnits = units.filter(u => u.team === 'X');
    const items: (Effect | 'VS')[] = [
      ...leftUnits,
      ...(leftUnits.length && rightUnits.length ? ['VS' as const] : []),
      ...rightUnits,
    ];
    const unitCount = leftUnits.length + rightUnits.length;
    const cardW = compact
      ? (unitCount <= 3 ? 182 : 166)
      : (unitCount <= 4 ? 196 : unitCount <= 6 ? 174 : 156);
    const gap = compact ? 10 : 12, vsW = 38;
    const cardH = compact ? Math.min(286, rect.h - 20) : Math.min(378, rect.h - 32);
    const y = rect.y + 4;
    const contentWidth = items.reduce((sum, item, idx) => sum + (item === 'VS' ? vsW : cardW) + (idx > 0 ? gap : 0), 0);
    const maxScroll = Math.max(0, contentWidth - rect.w);
    this.prepScroll = Math.max(0, Math.min(this.prepScroll, maxScroll));
    const baseStartX = maxScroll > 0 ? rect.x : rect.x + Math.floor((rect.w - contentWidth) / 2);

    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    let cursor = baseStartX - this.prepScroll;
    for (const item of items) {
      if (item === 'VS') {
        const vx = cursor + vsW / 2, vy = y + cardH / 2;
        if (cursor + vsW > rect.x && cursor < rect.x + rect.w) {
          ctx.strokeStyle = 'rgba(130, 150, 210, 0.25)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(vx, y + 36); ctx.lineTo(vx, vy - 24);
          ctx.moveTo(vx, vy + 24); ctx.lineTo(vx, y + cardH - 36);
          ctx.stroke();
          ctx.beginPath(); ctx.arc(vx, vy, 16, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(26, 33, 58, 0.96)'; ctx.fill();
          ctx.strokeStyle = P.goldSoft; ctx.lineWidth = 1.4; ctx.stroke();
          drawClippedText(ctx, 'VS', vx, vy + 0.5, 32, P.gold, '700 16px sans-serif', 'center', 'middle');
        }
        cursor += vsW + gap;
        continue;
      }

      const u = item;
      const x = cursor;
      cursor += cardW + gap;
      if (x + cardW <= rect.x || x >= rect.x + rect.w) continue;

      const isOwnTeam = u.team === activeSide;
      const dead = u.life_state === 'defeated' || u.hp <= 0;
      const isSelected = isOwnTeam && !dead && this.selected.includes(u.uid);
      const teamColor = u.team === 'Y' ? P.cyan : P.rose;
      const c = this.character(u.serial);
      const cx = x + cardW / 2;

      drawGlassPanel(ctx, { x, y, w: cardW, h: cardH }, {
        radius: 14,
        fill: isSelected ? hexToRgba(P.violet, THEME.isLight ? 0.16 : 0.34) : dead ? THEME.surfaces.disabledBg : isOwnTeam ? P.bgCard : THEME.surfaces.glassFillMuted,
        border: isSelected ? P.gold : dead ? 'rgba(241, 108, 141, 0.35)' : isOwnTeam ? teamColor : P.border,
      });
      if (isSelected) strokeRoundRect(ctx, x, y, cardW, cardH, 14, P.gold, 2);
      fillRoundRect(ctx, x + 14, y + 1, cardW - 28, 3, 1.5, isSelected ? P.gold : dead ? P.rose : teamColor);

      // Top team & status pills
      const cardTeamSide: 'Y' | 'X' = u.team === 'Y' ? 'Y' : 'X';
      const cardTeamLabel = this.sideTeamName(cardTeamSide);
      drawPill(ctx, x + 8, y + (compact ? 9 : 11), Math.max(58, cardW - 88), 24, cardTeamSide === 'Y' ? 'rgba(92,225,208,0.14)' : 'rgba(241,108,141,0.14)', teamColor, cardTeamLabel, teamColor, 14);
      const topBadge = dead
        ? { text: '阵亡', bg: 'rgba(241,108,141,0.16)', border: P.rose, color: P.rose }
        : isSelected
          ? { text: '✓ 手动', bg: 'rgba(244,200,106,0.20)', border: P.gold, color: P.gold }
          : isOwnTeam
            ? { text: 'AI 托管', bg: 'rgba(115,126,166,0.16)', border: P.borderBright, color: P.textSub }
            : { text: activeSide === 'spectator' ? '观战' : '敌方', bg: 'rgba(115,126,166,0.14)', border: 'rgba(115,126,166,0.4)', color: P.textMuted };
      drawPill(ctx, x + cardW - 72, y + (compact ? 9 : 11), 64, 24, topBadge.bg, topBadge.border, topBadge.text, topBadge.color, 14);

      // Emblem with subtle glow
      const ey = y + (compact ? 54 : 68);
      const cardStack = u.summon ? classicSummonStackCount(u, this.units()) : 1;
      const emblemR = u.summon ? (compact ? 16 : 21) : (compact ? 20 : 26);
      ctx.save();
      const aura = ctx.createRadialGradient(cx, ey, 6, cx, ey, compact ? 28 : 36);
      aura.addColorStop(0, isSelected ? 'rgba(244, 200, 106, 0.28)' : u.team === 'Y' ? 'rgba(92, 225, 208, 0.22)' : 'rgba(241, 108, 141, 0.22)');
      aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(cx, ey, compact ? 28 : 36, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      const cardVisual = u.summon ? resolveSummonTokenVisual(u.name, c?.color ?? P.violet) : null;
      const cardPortrait = !u.summon ? portraitRegistry.get(u.serial) : null;
      if (cardPortrait) {
        drawPortraitCircleWithEmblem(
          ctx,
          cardPortrait,
          cx,
          ey,
          emblemR + 2,
          {
            name: c?.emblem ?? 'star',
            accent: c?.color ?? P.violet,
            border: isSelected ? P.gold : dead ? P.rose : teamColor,
            badgeRadius: compact ? 8 : 10,
          },
          isSelected ? P.gold : dead ? P.rose : teamColor,
        );
      } else {
        drawEmblemBadge(
          ctx,
          cx,
          ey,
          emblemR,
          cardVisual ? cardVisual.emblem : c?.emblem ?? 'star',
          cardVisual ? cardVisual.accent : c?.color ?? P.violet,
          isSelected ? P.gold : dead ? P.rose : teamColor,
          undefined,
          u.summon,
        );
      }
      if (u.summon && cardStack > 1) {
        drawSummonStackBadge(ctx, cx, ey, emblemR, cardStack, '#ffd875', compact);
      }

      // Name & role
      drawClippedText(ctx, u.name, cx, y + (compact ? 88 : 112), cardW - 14, dead ? P.textMuted : isSelected ? P.gold : P.textMain, `700 ${compact ? 18 : 20}px "PingFang SC", sans-serif`, 'center', 'middle');
      const roleText = [c?.role || (u.summon ? `召唤单位 ×${cardStack}` : '参战角色'), u.coord || ''].filter(Boolean).join(' · ');
      drawClippedText(ctx, roleText, cx, y + (compact ? 107 : 135), cardW - 14, P.textMuted, '15px "PingFang SC", sans-serif', 'center', 'middle');

      // HP / MP / SAN bars matching in-battle left inspector
      const bx = x + 12, bw = cardW - 24;
      const hpMax = Math.max(1, u.hp_max || 1);
      const mpMax = Math.max(1, u.mp_max || u.mp || 1);

      const hpY = y + (compact ? 126 : 158);
      const mpY = y + (compact ? 150 : 190);
      const sanY = y + (compact ? 174 : 221);

      drawClippedText(ctx, 'HP', bx, hpY, 36, P.textSub, '700 15px sans-serif');
      drawClippedText(ctx, `${u.hp}/${u.hp_max}`, bx + bw, hpY, bw - 36, u.hp / hpMax <= 0.3 ? P.rose : P.textMain, '700 15px sans-serif', 'right');
      drawProgressBar(ctx, bx, hpY + 9, bw, compact ? 6 : 7, u.hp / hpMax, '#101528', dead ? '#3d4563' : u.team === 'Y' ? P.emerald : P.rose, 3);

      drawClippedText(ctx, 'MP', bx, mpY, 36, P.textSub, '700 15px sans-serif');
      drawClippedText(ctx, `${u.mp}${u.mp_max ? `/${u.mp_max}` : ''}`, bx + bw, mpY, bw - 36, '#a8b5ff', '700 15px sans-serif', 'right');
      drawProgressBar(ctx, bx, mpY + 9, bw, compact ? 5 : 6, u.mp / mpMax, '#101528', P.violet, 2.5);

      drawClippedText(ctx, 'SAN', bx, sanY, 42, P.textSub, '700 15px sans-serif');
      drawClippedText(ctx, `${u.san}`, bx + bw, sanY, bw - 42, P.gold, '700 15px sans-serif', 'right');
      drawProgressBar(ctx, bx, sanY + 9, bw, compact ? 4.5 : 5, Math.min(1, Math.max(0, u.san) / 100), '#101528', '#e5b567', 2);

      // Compact trait / status line
      const statusSummary = [
        ...(u.statuses ?? []).map((s: Effect) => s.auxType ?? s.name),
        ...(u.buffs ?? []).map((b: Effect) => b.auxType ?? b.spellName ?? b.name),
      ].filter(Boolean).slice(0, 2).join(' · ');
      const extraText = dead ? '已阵亡' : statusSummary || (u.move_remaining ? `移动力 ${u.move_remaining}` : '状态良好');
      drawClippedText(ctx, extraText, cx, y + (compact ? 202 : 254), bw, dead ? P.rose : statusSummary ? '#ffb6c8' : P.textMuted, '15px "PingFang SC", sans-serif', 'center', 'middle');

      // Interactive tap-to-toggle hint pill
      const hintY = y + cardH - (compact ? 68 : 80);
      if (dead && options.lockSide) {
        drawPill(ctx, bx, hintY, bw, compact ? 26 : 28, 'rgba(241, 108, 141, 0.12)', 'rgba(241, 108, 141, 0.42)', '已阵亡 · 无法操控', P.rose, 14);
      } else if (isOwnTeam) {
        drawPill(ctx, bx, hintY, bw, compact ? 26 : 28,
          isSelected ? 'rgba(244, 200, 106, 0.20)' : 'rgba(92, 225, 208, 0.10)',
          isSelected ? P.gold : 'rgba(92, 225, 208, 0.45)',
          isSelected ? '✓ 已选 · 点按取消' : '点按选择操控',
          isSelected ? P.gold : P.cyan, compact ? 14 : 15);
      } else {
        drawPill(ctx, bx, hintY, bw, compact ? 26 : 28, 'rgba(18, 23, 42, 0.65)', 'rgba(72, 86, 136, 0.32)',
          activeSide === 'spectator' ? '观战模式 · AI' : '对方参战者', P.textMuted, compact ? 14 : 15);
      }

      // Bottom wiki pill button (independent hit region)
      const wikiH = compact ? 28 : 34;
      const wikiY = y + cardH - (compact ? 35 : 44);
      fillRoundRect(ctx, bx, wikiY, bw, wikiH, wikiH / 2, 'rgba(28, 36, 64, 0.92)');
      strokeRoundRect(ctx, bx, wikiY, bw, wikiH, wikiH / 2, c ? P.borderBright : '#252c44', 1);
      drawClippedText(ctx, '角色百科', cx, wikiY + wikiH / 2 + 0.5, bw - 12, c ? P.textSub : P.textMuted, `600 ${compact ? 15 : 16}px "PingFang SC", sans-serif`, 'center', 'middle');

      const hitLeft = Math.max(x, rect.x), hitRight = Math.min(x + cardW, rect.x + rect.w);
      if (hitRight > hitLeft && !this.busy && interactive) {
        this.stage.addHitRegion({
          x: hitLeft, y, w: hitRight - hitLeft, h: cardH - (compact ? 40 : 48),
          onTap: () => {
            if (options.lockSide && dead) {
              this.stage.showToast('该角色已阵亡，请选择存活队友');
            } else if (isOwnTeam) {
              this.toggleUnit(u.uid);
            } else if (!options.lockSide && activeSide !== 'spectator') {
              this.stage.showToast(`可点击下方「${this.sideTeamName('Y')}／${this.sideTeamName('X')}」切换操控阵营`);
            }
          },
        });
      }
      const wikiLeft = Math.max(bx, rect.x), wikiRight = Math.min(bx + bw, rect.x + rect.w);
      if (wikiRight > wikiLeft && c && interactive) {
        this.stage.addHitRegion({ x: wikiLeft, y: wikiY, w: wikiRight - wikiLeft, h: wikiH, onTap: () => this.wikiFor(u.serial), menuFeedback: true });
      }
    }
    ctx.restore();

    if (maxScroll > 0) {
      this.stage.addScrollZone({ ...rect, key: compact ? 'classic-fallen-cards' : 'classic-prep-cards', axis: 'x', contentWidth, contentHeight: rect.h,
        getOffset: () => this.prepScroll, onScroll: offset => { this.prepScroll = offset; } });
      const thumb = Math.max(48, rect.w * rect.w / contentWidth);
      const trackY = rect.y + rect.h - 14;
      fillRoundRect(ctx, rect.x, trackY, rect.w, 4, 2, P.border);
      fillRoundRect(ctx, rect.x + this.prepScroll / maxScroll * (rect.w - thumb), trackY, thumb, 4, 2, P.goldSoft);
      if (!compact) {
        drawClippedText(ctx, '← 左右滑动查看全部参战者 →', rect.x + rect.w / 2, rect.y + rect.h - 4, rect.w, P.textMuted, '15px "PingFang SC", sans-serif', 'center', 'middle');
      }
    }
  }

  private renderPreparation(box: Rect, room: ClassicRoom, units: Effect[]): void {
    const ctx = this.stage.ctx;
    drawGlassPanel(ctx, box, { radius: 16, fill: THEME.surfaces.glassFillSolid, border: THEME.surfaces.glassBorder });

    const combatants = units.filter(u => !u.summon);
    const ownMembers = combatants.filter(u => u.team === this.side);
    const pickedNames = ownMembers.filter(u => this.selected.includes(u.uid)).map(u => u.name);

    drawClippedText(ctx, '开战准备 · 点按我方角色卡片选择或取消操控', box.x + 20, box.y + 28, box.w - 350, P.gold, '700 22px "PingFang SC", sans-serif');
    const map = room.snapshot.map;
    if (map?.width && map?.height) {
      drawPill(ctx, box.x + box.w - 294, box.y + 13, 118, 30, 'rgba(92, 225, 208, 0.10)', 'rgba(92, 225, 208, 0.42)', `棋盘 ${map.width}×${map.height}`, P.cyan, 15);
    }
    const countLabel = this.side === 'spectator' ? '观战席 · 全员 AI' : `已选手动 ${pickedNames.length}/${ownMembers.length}`;
    drawPill(ctx, box.x + box.w - 168, box.y + 13, 150, 30, 'rgba(244, 200, 106, 0.14)', P.goldSoft, countLabel, P.gold, 15);

    // Upper vertical participant cards showcase
    this.renderParticipantCards({ x: box.x + 18, y: box.y + 52, w: box.w - 36, h: 422 }, combatants);

    // Divider & lower control strip
    ctx.fillStyle = 'rgba(98, 118, 178, 0.28)';
    ctx.fillRect(box.x + 18, box.y + 480, box.w - 36, 1);

    const footX = box.x + 22;
    drawClippedText(ctx, '操控阵营', footX, box.y + 514, 92, P.textSub, '600 17px "PingFang SC", sans-serif');
    this.drawSides(footX + 94, box.y + 495);

    const summary = this.side === 'spectator'
      ? '观战模式：双方参战者均由 AI 自动操作。'
      : pickedNames.length
        ? `当前手动操控：${pickedNames.join('、')}`
        : '当前未选手动角色：我方也将由 AI 自动行动（点按上方我方卡片可开启手动）。';
    const inTournament = Boolean(this.tournament || room.classic.tournament_id);
    const footTextW = box.w - (inTournament ? 388 : 246);
    drawClippedText(ctx, summary, footX, box.y + 564, footTextW, pickedNames.length ? P.textMain : P.textSub, '600 17px "PingFang SC", sans-serif');
    drawClippedText(ctx, notice, footX, box.y + 596, footTextW, P.textMuted, '16px "PingFang SC", sans-serif');

    if (inTournament) {
      drawButton(this.stage, ctx, { x: box.x + box.w - 350, y: box.y + 524, w: 144, h: 54 }, '返回赛图',
        () => void this.leaveRoom(true),
        { bg: P.bgCard, border: P.borderBright, radius: 27, fontSize: 19, menuFeedback: true, menuCue: 'menu_tab' });
    }
    drawButton(this.stage, ctx, { x: box.x + box.w - 196, y: box.y + 524, w: 174, h: 54 }, '确认开战',
      () => void this.run(() => this.control('start', { side: this.side, units: this.selected })),
      { bg: P.violetDark, border: P.gold, radius: 27, fontSize: 21, disabled: this.busy });
  }

  private drawSides(x: number, y: number): void {
    const registered = this.room?.classic.registered_side;
    const yName = this.sideTeamName('Y');
    const xName = this.sideTeamName('X');
    const specs: { side: Side; label: string; w: number }[] = [
      { side: 'Y', label: `${yName}${registered === 'Y' ? '·报名' : ''}`, w: 158 },
      { side: 'X', label: `${xName}${registered === 'X' ? '·报名' : ''}`, w: 158 },
      { side: 'spectator', label: '观战席', w: 102 },
    ];
    let cx = x;
    for (const item of specs) {
      drawButton(this.stage, this.stage.ctx, { x: cx, y, w: item.w, h: 40 }, item.label,
        () => void this.run(() => this.selectSide(item.side)),
        {
          bg: this.side === item.side ? P.violetDark : P.bgCard,
          border: this.side === item.side ? '#bba7ff' : undefined,
          disabled: this.busy,
          fontSize: 17,
          active: this.side === item.side,
          menuFeedback: this.view !== 'room' || this.stage.menuFeedback,
          menuCue: 'menu_tab',
        });
      cx += item.w + 8;
    }
  }

  private toggleUnit(uid: string): void { this.selected = this.selected.includes(uid) ? this.selected.filter(id => id !== uid) : [...this.selected, uid]; }

  private renderResult(dock: Rect, room: ClassicRoom): void {
    const ctx = this.stage.ctx;
    drawGlassPanel(ctx, dock, { radius: 16, fill: THEME.surfaces.glassFillSolid, border: P.gold });
    const result = room.classic.result || room.snapshot.result;
    const winnerSide: 'Y' | 'X' = result?.winner === 'Y' ? 'Y' : 'X';
    const winnerName = this.sideTeamName(winnerSide, room);
    const seriesScore = this.tournamentResultScore(room, result?.winner);
    const scoreTag = seriesScore ? `（大比分 ${seriesScore[0]}:${seriesScore[1]}）` : '';
    this.label(`${winnerName}胜${scoreTag}${room.classic.coins_earned ? `  ·  +${room.classic.coins_earned} 金币` : ''}`, dock.x + 18, dock.y + 38, dock.w - 36, P.gold, 25);
    if (room.classic.requires_decision) {
      this.label('检测到本场操控了对手。本场无金币，请确认是否计入赛果。', dock.x + 18, dock.y + 70, dock.w - 36, P.textSub, 17);
      const resolveResult = (op: string) => void this.run(async () => {
        if (!this.tournament) return;
        const tid = this.tournament.id;
        try {
          await this.openTournament(tid);
        } catch (err) {
          if (this.handleTournamentError(err, tid)) return;
          throw err;
        }
        await this.participation(op);
        if (op === 'discard_result') await this.next();
      });
      this.button({ x: dock.x + 18, y: dock.y + 86, w: 166, h: 44 }, '接受并转沙盒', () => resolveResult('accept_result'), true, this.busy);
      this.button({ x: dock.x + 194, y: dock.y + 86, w: 166, h: 44 }, '丢弃赛果重打', () => resolveResult('discard_result'), false, this.busy);
    }
    drawButton(this.stage, ctx, { x: dock.x + dock.w - 172, y: dock.y + 86, w: 154, h: 44 }, this.tournament ? '赛事总览' : '返回编队', () => {
      void this.leaveRoom();
    }, { bg: P.violetDark, border: P.gold, radius: 22, fontSize: 19 });
    if (this.tournament && !room.classic.requires_decision) {
      drawButton(this.stage, ctx, { x: dock.x + dock.w - 338, y: dock.y + 86, w: 154, h: 44 }, '下一场', () => void this.run(async () => {
        if (!this.tournament) return;
        const tid = this.tournament.id;
        try {
          await this.openTournament(tid);
        } catch (err) {
          if (this.handleTournamentError(err, tid)) return;
          throw err;
        }
        if (this.tournament?.phase === 'playoffs' && (this.tournament.classic.placement == null || this.tournament.classic.sandbox)) await this.next();
      }), { bg: P.violetDark, border: P.cyan, radius: 22, fontSize: 19, disabled: this.busy });
    }
  }

  private renderTacticalCluster(left: number, room: ClassicRoom, selected?: Effect, actor?: Effect): void {
    const ctx = this.stage.ctx;
    const dimmed = !this.humanTurn;
    const moveActive = this.cells.length > 0;
    const moveRem = Number(actor?.move_remaining ?? 0);
    const layout = this.stage.battleLayout;
    const moveCircle = resolveTacticalButton('move', left, layout);
    const itemsCircle = resolveTacticalButton('items', left, layout);
    const reactionCircle = resolveTacticalButton('reaction', left, layout);
    const endCircle = resolveTacticalButton('end', left, layout);

    // Subtle curved tactical deck backdrop following custom center
    const deckCx = Math.round((moveCircle.cx + itemsCircle.cx + reactionCircle.cx + endCircle.cx) / 4);
    const deckCy = Math.round((moveCircle.cy + itemsCircle.cy + reactionCircle.cy + endCircle.cy) / 4);
    ctx.save();
    ctx.beginPath();
    ctx.arc(deckCx, deckCy, Math.round(92 * layout.scale), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(98, 118, 178, 0.16)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    // 1. Move orb (top-left)
    drawCircleButton(this.stage, ctx, moveCircle, '移动', () => {
      if (this.cells.length) { this.cells = []; return; }
      void this.run(async () => {
        const session = this.roomSession;
        try {
          const r = await this.post<Effect>(`/rooms/${room.code}/options`, { revision: room.revision, command: 'move' });
          if (this.room?.revision === r.revision) this.cells = r.cells;
        } catch (err) {
          if (this.active && session === this.roomSession && this.room?.code === room.code && err instanceof ApiError && err.status === 404) {
            await this.recoverRoomMissing(room, true);
            return;
          }
          throw err;
        }
      });
    }, {
      accent: P.cyan, motif: 'wing', active: moveActive, pulse: moveActive,
      sublabel: moveActive ? '取消' : this.humanTurn && moveRem > 0 ? `${moveRem}步` : undefined,
      sublabelColor: P.cyan, disabled: !this.humanTurn || this.busy, dimmed, fontSize: Math.round(19 * layout.scale),
    });

    // 2. Items orb (top-right)
    const cakeCount = (this.turn?.cake_options ?? []).reduce((sum: number, item: Effect) => sum + Number(item.count ?? 0), 0);
    const cakeDisabled = !this.humanTurn || this.busy || Boolean(this.turn?.cake_unavailable_reason);
    drawCircleButton(this.stage, ctx, itemsCircle, '道具', () => this.show('items'), {
      accent: '#f2a666', motif: 'cake', sublabel: '食/赠',
      badge: cakeCount > 0 ? `×${cakeCount}` : undefined, badgeColor: '#ffd29d',
      disabled: cakeDisabled, dimmed, fontSize: Math.round(18 * layout.scale),
    });

    // 3. Reaction orb (bottom-left, safely clear of bottom-left ⚙ / ♪ icons at y>=666)
    const who = selected?.controller === room.me ? selected : actor?.controller === room.me ? actor : this.units().find(u => u.controller === room.me);
    const policy = who?.auto_reaction?.choice ?? 'auto';
    drawCircleButton(this.stage, ctx, reactionCircle, '反应', () => {
      if (!who) return;
      const all: string[] = ['auto', ...(who.reaction_choices ?? [])];
      void this.run(() => this.control('reaction', { uid: who.uid, choice: all[(all.indexOf(policy) + 1) % all.length] }));
    }, {
      accent: P.violet, motif: 'ward', sublabel: reactionLabels[policy] ?? '自动',
      sublabelColor: '#d2c7ff', disabled: !who || this.busy, fontSize: Math.round(18 * layout.scale),
    });

    // 4. End Turn orb (bottom-right primary)
    const mainSpent = this.humanTurn && Number(actor?.actions?.['主动'] ?? 1) <= 0;
    drawCircleButton(this.stage, ctx, endCircle, '结束', () => {
      void this.run(() => this.action({ command: '.i end' }));
    }, {
      accent: P.gold, motif: 'star', sublabel: '回合', sublabelColor: P.gold,
      active: mainSpent, pulse: mainSpent, disabled: !this.humanTurn || this.busy, dimmed, fontSize: Math.round(21 * layout.scale),
    });
  }

  private skillVisual(skill: Effect): { accent: string; motif: SkillVfx[0]; badge?: string; badgeColor?: string } {
    if (skill.index === 0) return { accent: P.gold, motif: 'slash', badge: '主', badgeColor: P.gold };
    const sig = signatureFor(skill.skill_id === 'Y6-S001' ? 'Y60-S001' : skill.skill_id);
    let accent = sig ? this.liftColor(sig[1]) : P.violet;
    let motif: SkillVfx[0] = sig ? sig[0] : 'flare';
    if (!sig) {
      const effects: Effect[] = skill.effects ?? [];
      if (skill.timing === '3') { accent = P.cyan; motif = 'star'; }
      else if (effects.some(e => e.type === 19 || e.type === 2)) { accent = P.emerald; motif = 'flower'; }
      else if (effects.some(e => e.type === 8 || e.type === 5)) { accent = '#82d8ff'; motif = 'ward'; }
      else if (effects.some(e => e.type === 12)) { accent = '#c7a4ff'; motif = 'summon'; }
      else { accent = '#f2a46c'; motif = 'flare'; }
    }
    let badge: string | undefined;
    let badgeColor = accent;
    if (skill.once) { badge = '终'; badgeColor = P.gold; }
    else if (skill.mp_cost && String(skill.mp_cost) !== '0') { badge = `${skill.mp_cost}MP`; badgeColor = '#b4c6ff'; }
    else if (skill.san_cost && String(skill.san_cost) !== '0') { badge = `${skill.san_cost}SAN`; badgeColor = '#ffd08a'; }
    else if (skill.timing === '3') { badge = '附'; badgeColor = P.cyan; }
    return { accent, motif, badge, badgeColor };
  }

  private arcAngles(count: number, startDeg: number, endDeg: number, fullCount: number): number[] {
    if (count <= 0) return [];
    if (count === 1) return [(startDeg + endDeg) / 2];
    const step = (endDeg - startDeg) / Math.max(1, fullCount - 1);
    const span = step * (count - 1);
    const mid = (startDeg + endDeg) / 2;
    return Array.from({ length: count }, (_, i) => mid - span / 2 + i * step);
  }

  private renderSkillWheel(right: number, room: ClassicRoom, actor?: Effect): void {
    const ctx = this.stage.ctx;
    const skills: Effect[] = (this.turn?.skills ?? []).filter((s: Effect) => s.index === 0 || /[23]/.test(s.timing));
    const basic = skills.find(s => s.index === 0);
    const spells = skills.filter(s => s.index !== 0);
    const layout = this.stage.classicWheelLayout;
    const dimmed = !this.humanTurn;

    const wheel = resolveWheelAnchor(right, this.stage.battleLayout);
    const cx0 = wheel.cx, cy0 = wheel.cy, r0 = wheel.r0, wScale = wheel.scale;
    const drawGuideArc = (radius: number, alpha = 0.18) => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx0, cy0, radius, 166 * Math.PI / 180, 282 * Math.PI / 180);
      ctx.strokeStyle = `rgba(130, 150, 210, ${alpha})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    };

    const drawSkillOrb = (skill: Effect, circle: Circle, isPrimary = false) => {
      const choice = () => this.choices.find(c => c.command === skill.command);
      const hasInputs = Object.keys(skill.inputs ?? {}).length > 0;
      const openSelector = () => {
        const c = choice();
        if (hasInputs) {
          this.parameterSkill = skill;
          this.parameters = { ...(c?.recommended_params ?? {}) };
          this.optionActions = [];
          this.targetRevision = room.revision;
          this.show('targets');
          return;
        }
        if (!c) { this.stage.showToast(this.choicesRevision === room.revision ? '无合法目标' : '正在读取合法目标'); return; }
        if (c.merged_options?.length) {
          this.parameterSkill = null;
          this.targetRevision = room.revision;
          if (!c.merged_targeted) {
            this.optionActions = c.merged_options.map(opt => ({ label: opt.label, action: { command: opt.command } }));
          } else {
            this.optionActions = c.merged_options.flatMap(opt => {
              const ordered = opt.recommended && opt.targets.includes(opt.recommended)
                ? [opt.recommended, ...opt.targets.filter(t => t !== opt.recommended)]
                : opt.targets;
              return ordered.map((target, idx) => ({
                label: `${opt.label} → ${this.targetName(target)}${idx === 0 && ordered.length > 1 ? '（推荐）' : ''}`,
                action: { command: opt.command, target },
              }));
            });
          }
          this.show('targets');
          return;
        }
        if (skill.revive_candidates?.length || skill.effects?.some((e: Effect) => e.type === 8)) {
          this.parameterSkill = null;
          this.targetRevision = room.revision;
          const zoneOnly = skill.effects?.every((e: Effect) => e.type === 8);
          this.optionActions = zoneOnly ? [{ label: `在 ${actor?.coord ?? '当前格'} 展开领域`, action: { command: c.command } }]
            : c.targets.map(target => ({ label: this.targetName(target), action: { command: c.command, target } }));
          if (!this.optionActions.length) this.optionActions = [{ label: '确认施放', action: { command: c.command } }];
          this.show('targets');
        }
      };
      const tap = () => {
        const c = choice();
        if (!c) { this.stage.showToast(this.choicesRevision === room.revision ? '无合法目标' : '正在读取合法目标'); return; }
        if (c.merged_options?.length) {
          const best = c.merged_options[0];
          void this.run(() => this.action({ command: best.command, target: best.recommended || undefined }));
          return;
        }
        const params = c.recommended_params && Object.keys(c.recommended_params).length ? c.recommended_params : undefined;
        void this.run(() => this.action({
          command: c.recommended_command || c.command,
          target: c.recommended || undefined,
          ...(params ? { params } : {}),
        }));
      };
      const hasSelector = hasInputs || Boolean(skill.merged_options?.length) || Boolean(skill.revive_candidates?.length) || Boolean(skill.effects?.some((e: Effect) => e.type === 8));
      const disabled = !this.humanTurn || this.busy || !skill.available;
      const visual = this.skillVisual(skill);
      const label = isPrimary && skill.name === '基本攻击' ? '普攻' : skill.name;
      drawCircleButton(this.stage, ctx, circle, label, tap, {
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
        fontSize: isPrimary ? 21 : circle.r >= 34 ? 18 : circle.r >= 30 ? 16 : 15,
      });
      if (!disabled) {
        this.gestureRegion(
          { x: circle.cx - circle.r, y: circle.cy - circle.r, w: circle.r * 2, h: circle.r * 2 },
          `skill:${skill.command}`,
          () => {
            const c = choice();
            if (c?.merged_options?.length) {
              return c.merged_options.map(opt => ({
                label: opt.label,
                value: { command: opt.command, target: opt.recommended || undefined },
              }));
            }
            return (c?.targets ?? []).map(target => ({ label: this.targetName(target), value: { command: skill.command, target } }));
          },
          tap,
          circle,
          hasSelector ? openSelector : undefined,
          hasInputs,
        );
      }
    };

    const placeRing = (items: Effect[], radius: number, orbR: number, startDeg: number, endDeg: number, fullCount: number) => {
      if (!items.length) return;
      const scaledR = Math.round(radius * wScale);
      const scaledOrbR = Math.round(orbR * wScale * 2) / 2;
      drawGuideArc(scaledR, dimmed ? 0.10 : 0.22);
      const angles = this.arcAngles(items.length, startDeg, endDeg, fullCount);
      items.forEach((skill, i) => {
        const rad = angles[i] * Math.PI / 180;
        drawSkillOrb(skill, { cx: cx0 + Math.cos(rad) * scaledR, cy: cy0 + Math.sin(rad) * scaledR, r: scaledOrbR });
      });
    };

    if (layout === 'dual_arc') {
      const pageSize = 10;
      const pageCount = Math.max(1, Math.ceil(spells.length / pageSize));
      const page = Math.min(this.skillPage, pageCount - 1);
      const visible = spells.slice(page * pageSize, page * pageSize + pageSize);
      if (visible.length <= 4) {
        placeRing(visible, 142, 37, 166, 280, 4);
      } else {
        placeRing(visible.slice(0, 4), 124, 32, 170, 278, 4);
        placeRing(visible.slice(4, 10), 200, 29.5, 170, 280, 6);
      }
      if (spells.length > pageSize) {
        drawCircleButton(this.stage, ctx, { cx: Math.round(cx0 - 168 * wScale), cy: Math.round(cy0 - 188 * wScale), r: Math.round(26 * wScale) }, `${page + 1}/${pageCount}`, () => {
          this.skillPage = (page + 1) % pageCount;
        }, { accent: P.gold, sublabel: '换页', fontSize: 15, menuFeedback: true });
      }
    } else if (layout === 'arc5') {
      const pageSize = 5;
      const pageCount = Math.max(1, Math.ceil(spells.length / pageSize));
      const page = Math.min(this.skillPage, pageCount - 1);
      placeRing(spells.slice(page * pageSize, page * pageSize + pageSize), 158, 33, 168, 280, 5);
      if (spells.length > pageSize) {
        drawCircleButton(this.stage, ctx, { cx: Math.round(cx0 - 164 * wScale), cy: Math.round(cy0 - 156 * wScale), r: Math.round(26 * wScale) }, `${page + 1}/${pageCount}`, () => {
          this.skillPage = (page + 1) % pageCount;
        }, { accent: P.gold, sublabel: '换页', fontSize: 15, menuFeedback: true });
      }
    } else {
      const pageSize = 4;
      const pageCount = Math.max(1, Math.ceil(spells.length / pageSize));
      const page = Math.min(this.skillPage, pageCount - 1);
      placeRing(spells.slice(page * pageSize, page * pageSize + pageSize), 142, 37, 166, 280, 4);
      if (spells.length > pageSize) {
        drawCircleButton(this.stage, ctx, { cx: Math.round(cx0 - 156 * wScale), cy: Math.round(cy0 - 148 * wScale), r: Math.round(26 * wScale) }, `${page + 1}/${pageCount}`, () => {
          this.skillPage = (page + 1) % pageCount;
        }, { accent: P.gold, sublabel: '换页', fontSize: 15, menuFeedback: true });
      }
    }

    // Primary anchor: Basic attack orb (or resting placeholder when AI turn has no skills)
    if (basic) {
      drawSkillOrb(basic, { cx: cx0, cy: cy0, r: r0 }, true);
    } else {
      drawCircleButton(this.stage, ctx, { cx: cx0, cy: cy0, r: r0 }, '普攻', () => {}, {
        accent: P.gold, motif: 'slash', sublabel: '待命', disabled: true, dimmed: true, fontSize: 20,
      });
    }
  }

  private targetName(uid: string): string {
    const u = this.units().find(unit => unit.uid === uid);
    if (u) return `${u.name}${u.coord ? ` ${u.coord}` : ''}`;
    const grave = (this.room?.snapshot.graveyard ?? []).find((g: Effect) => g.uid === uid);
    return grave?.name ?? grave?.entry?.name ?? uid;
  }

  private gestureRegion(
    rect: Rect,
    key: string,
    options: () => RingOption<Action>[],
    tap: () => void,
    circle?: Circle,
    holdSelector?: () => void,
    holdImmediateSelector = false,
  ): void {
    const revision = this.room?.revision ?? -1;
    const begin = (x: number, y: number, fromHold: boolean) => {
      if (!this.foreground || this.room?.revision !== revision) return;
      if (holdSelector && holdImmediateSelector) {
        this.cancelGesture();
        holdSelector();
        return;
      }
      const list = options();
      if (!list.length && fromHold && holdSelector) {
        this.cancelGesture();
        holdSelector();
        return;
      }
      if (this.ringKey !== key) { this.ringPage = 0; this.ringKey = key; }
      this.ring = { x, y, px: x, py: y, page: this.ringPage, revision, options: list };
    };
    this.stage.addHitRegion({ ...rect, circle, onTap: tap, onHold: (x, y) => begin(x, y, true),
      onDragStart: () => begin(circle ? circle.cx : rect.x + rect.w / 2, circle ? circle.cy : rect.y + rect.h / 2, false),
      onDragMove: (x, y) => { if (this.ring) { this.ring.px = x; this.ring.py = y; } },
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
        const option = page[ringHit(ringPoints(ring.x, ring.y, page.length, this.stage.touchScale), x, y)];
        if (option?.next) { this.ringPage++; this.stage.showToast('再按住查看下一组'); }
        if (option?.value) void this.run(() => this.action(option.value!, ring.revision));
      },
    });
  }

  private renderRing(): void {
    if (!this.ring) return;
    const r = this.ring, ctx = this.stage.ctx, options = ringPage(r.options, r.page);
    const points = ringPoints(r.x, r.y, options.length, this.stage.touchScale);
    const hovered = ringHit(points, r.px, r.py);

    ctx.save();
    // Anchor halo & radial spokes
    ctx.beginPath(); ctx.arc(r.x, r.y, 16, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(244, 200, 106, 0.16)'; ctx.fill();
    ctx.strokeStyle = 'rgba(244, 200, 106, 0.55)'; ctx.lineWidth = 1.5; ctx.stroke();

    points.forEach((p, i) => {
      ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(p.x, p.y);
      ctx.strokeStyle = i === hovered ? 'rgba(244, 200, 106, 0.65)' : 'rgba(130, 150, 210, 0.24)';
      ctx.lineWidth = i === hovered ? 2 : 1;
      ctx.setLineDash(i === hovered ? [] : [3, 4]);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Active finger pointer beam
    if (Math.hypot(r.px - r.x, r.py - r.y) > 12) {
      ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.px, r.py);
      ctx.strokeStyle = 'rgba(244, 200, 106, 0.85)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(r.px, r.py, 5, 0, Math.PI * 2);
      ctx.fillStyle = P.gold; ctx.fill();
    }

    const width = options.length >= 4 ? 100 : 144;
    const height = 46;
    points.forEach((p, i) => {
      const opt = options[i];
      const isHover = i === hovered;
      const isCancel = !opt.value && !opt.next;
      const fill = isHover
        ? (isCancel ? hexToRgba(P.rose, 0.28) : hexToRgba(P.violet, 0.30))
        : isCancel
          ? hexToRgba(P.rose, 0.14)
          : THEME.surfaces.glassFillSolid;
      const stroke = isHover ? P.gold : isCancel ? P.rose : opt.next ? P.cyan : P.borderBright;
      fillRoundRect(ctx, p.x - width / 2, p.y - height / 2, width, height, height / 2, fill);
      strokeRoundRect(ctx, p.x - width / 2, p.y - height / 2, width, height, height / 2, stroke, isHover ? 2 : 1.4);
      drawClippedText(ctx, opt.label, p.x, p.y + 0.5, width - 12, isHover ? P.gold : isCancel ? P.rose : P.textMain, '700 17px "PingFang SC", sans-serif', 'center', 'middle');
    });

    if (hovered >= 0 && options.length >= 4) {
      const x = Math.max(150, Math.min(1130, r.x));
      const y = Math.max(30, Math.min(690, r.y));
      fillRoundRect(ctx, x - 142, y - 22, 284, 44, 22, THEME.surfaces.toastBg);
      strokeRoundRect(ctx, x - 142, y - 22, 284, 44, 22, P.gold, 1.5);
      drawClippedText(ctx, options[hovered].label, x, y + 0.5, 260, P.gold, '700 19px "PingFang SC", sans-serif', 'center', 'middle');
    }
    ctx.restore();
  }

  private renderOverlay(
    left: number,
    right: number,
    overlayKind: Exclude<typeof this.overlay, ''>,
    modalT: number,
    interactive: boolean,
  ): void {
    const ctx = this.stage.ctx;
    const minimal = this.stage.feedback.settings.quality === 'minimal';
    if (interactive) this.stage.clearHits();
    const isFallen = overlayKind === 'fallen';
    const rect = isFallen
      ? (() => {
          const w = Math.min(860, right - left - 160);
          const h = 492;
          return { x: Math.round((left + right - w) / 2), y: Math.round((720 - h) / 2), w, h };
        })()
      : { x: left + 62, y: 55, w: right - left - 124, h: 610 };
    ctx.save();
    try {
      ctx.globalAlpha *= modalT;
      ctx.fillStyle = THEME.surfaces.scrim; ctx.fillRect(0, 0, 1280, 720);
      const scale = minimal ? 1 : 0.985 + 0.015 * modalT;
      const slideY = minimal ? 0 : (1 - modalT) * 8;
      if (scale !== 1 || slideY !== 0) {
        ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2 + slideY);
        ctx.scale(scale, scale);
        ctx.translate(-(rect.x + rect.w / 2), -(rect.y + rect.h / 2));
      }
      if (isFallen) {
        drawGlassPanel(ctx, rect, { radius: 16, fill: THEME.surfaces.glassFillSolid, border: P.goldSoft });
      } else {
        this.panel(rect);
      }
      const wikiChar = overlayKind === 'wiki' ? this.character(this.wiki) : undefined;
      if (overlayKind === 'wiki' && this.wiki !== this.lastWikiSerial) {
        this.lastWikiSerial = this.wiki;
        this.wikiSkillIndex = null;
        this.wikiSkillScroll = 0;
      }
      const inWikiSkill = Boolean(
        overlayKind === 'wiki' &&
          wikiChar &&
          this.wikiSkillIndex !== null &&
          this.wikiSkillIndex >= 0 &&
          this.wikiSkillIndex < wikiChar.skills.length,
      );

      drawButton(this.stage, ctx, { x: rect.x + rect.w - 114, y: rect.y + 14, w: 96, h: 42 }, '关闭', () => this.closeOverlay(), {
        bg: P.bgCard,
        fontSize: 19,
        disabled: !interactive,
        menuFeedback: true,
        menuCue: 'menu_close',
      });
      const titles = {
        wiki: '经典角色百科', settings: '季后赛设置', saves: '赛事与存档', log: '战斗记录',
        items: '食用与给予 · 主动作', targets: '选择目标', control: '操控队伍', fallen: '角色阵亡 · 切换操控',
      };
      if (inWikiSkill && wikiChar) {
        const idx = this.wikiSkillIndex!;
        drawButton(this.stage, ctx, { x: rect.x + 18, y: rect.y + 14, w: 132, h: 42 }, '← 返回角色', () => {
          this.wikiSkillIndex = null;
          this.wikiSkillScroll = 0;
        }, { bg: P.bgCard, fontSize: 17, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
        this.label(
          `经典角色百科 · 技能详解 (${idx + 1}/${wikiChar.skills.length})`,
          rect.x + 162,
          rect.y + 37,
          rect.w - 520,
          P.gold,
          21,
        );
        if (wikiChar.skills.length > 1) {
          drawButton(this.stage, ctx, { x: rect.x + rect.w - 332, y: rect.y + 14, w: 100, h: 42 }, '‹ 上一技能', () => {
            this.wikiSkillIndex = (idx - 1 + wikiChar.skills.length) % wikiChar.skills.length;
            this.wikiSkillScroll = 0;
          }, { bg: P.bgCard, fontSize: 15, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
          drawButton(this.stage, ctx, { x: rect.x + rect.w - 224, y: rect.y + 14, w: 100, h: 42 }, '下一技能 ›', () => {
            this.wikiSkillIndex = (idx + 1) % wikiChar.skills.length;
            this.wikiSkillScroll = 0;
          }, { bg: P.bgCard, fontSize: 15, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
        }
      } else {
        this.label(titles[overlayKind], rect.x + 20, rect.y + 39, rect.w - 160, P.gold, isFallen ? 23 : 24);
      }
      const body = { x: rect.x + 20, y: rect.y + (isFallen ? 66 : 70), w: rect.w - 40, h: rect.h - (isFallen ? 84 : 96) };
      if (overlayKind === 'wiki') {
        if (!wikiChar) return;
        if (inWikiSkill) {
          const skill = wikiChar.skills[this.wikiSkillIndex!];
          const detail = resolveClassicSkillDetail(
            wikiChar,
            skill,
            classicSkillManualNotes(wikiChar.serial, skill.name),
          );
          renderSkillDetailView(
            this.stage,
            body,
            detail,
            {
              key: 'classic-wiki-skill-detail',
              get: () => this.wikiSkillScroll,
              set: v => {
                this.wikiSkillScroll = v;
              },
            },
            { accent: wikiChar.color || P.violet, interactive },
          );
        } else {
          this.renderClassicWikiOverview(body, wikiChar, interactive);
        }
      } else if (overlayKind === 'settings') this.renderSettings(body);
      else if (overlayKind === 'log') {
        const logFs = resolveFontSize(18, { min: 14, max: 22 });
        const n = Math.max(12, Math.floor((body.w - 16) / (logFs + 1)));
        if (this.replayModal) {
          const modal = this.replayModal;
          const liveLines = modal.live && this.tournament?.current?.replay ? (this.tournament.current.replay as string[]) : modal.lines;
          const liveLogs = modal.live && this.tournament?.logs ? (this.tournament.logs as string[]) : modal.logs;
          this.label(modal.title, body.x, body.y + 15, body.w - 370, P.textMain, 17);
          drawButton(this.stage, ctx, { x: body.x + body.w - 348, y: body.y - 2, w: 168, h: 34 }, `逐回合血量 (${liveLines.length})`, () => {
            modal.tab = 'hp';
            this.scroll = 0;
          }, {
            bg: modal.tab === 'hp' ? P.violetDark : P.bgCard,
            border: modal.tab === 'hp' ? P.cyan : P.border,
            color: modal.tab === 'hp' ? P.textMain : P.textSub,
            fontSize: 15,
            radius: 17,
            disabled: !interactive,
            menuFeedback: true,
            menuCue: 'menu_tab',
          });
          drawButton(this.stage, ctx, { x: body.x + body.w - 172, y: body.y - 2, w: 172, h: 34 }, `详细战斗记录 (${liveLogs.length})`, () => {
            modal.tab = 'logs';
            this.scroll = 0;
          }, {
            bg: modal.tab === 'logs' ? P.violetDark : P.bgCard,
            border: modal.tab === 'logs' ? P.cyan : P.border,
            color: modal.tab === 'logs' ? P.textMain : P.textSub,
            fontSize: 15,
            radius: 17,
            disabled: !interactive,
            menuFeedback: true,
            menuCue: 'menu_tab',
          });
          const contentRect: Rect = { x: body.x, y: body.y + 42, w: body.w, h: body.h - 42 };
          const sourceLines = modal.tab === 'hp' ? liveLines : liveLogs;
          if (!sourceLines.length) {
            const emptyMsg = modal.tab === 'hp'
              ? (modal.live ? '等待当前回合血量数据…' : '暂无逐回合血量记录')
              : (modal.live ? '等待详细战斗记录…' : '直接模拟仅提供逐回合血量变化；逐回合模拟会记录详细战斗日志');
            this.label(emptyMsg, contentRect.x + 6, contentRect.y + 24, contentRect.w - 12, P.textSub, 17);
          } else {
            const rows = sourceLines.flatMap(line => String(line).split('\n').flatMap(part => Array.from({ length: Math.max(1, Math.ceil(part.length / n)) }, (_, i) => part.slice(i * n, (i + 1) * n))));
            this.scrollList(contentRect, rows.length, logFs + 10, (i, y) => {
              const row = rows[i];
              const isHighlight = modal.tab === 'hp' && (/第\s*\d+\s*回合|胜|结算/.test(row));
              this.label(row, contentRect.x + 4, y + Math.round((logFs + 10) / 2), contentRect.w - 10, isHighlight ? P.gold : P.textSub, 18);
            });
          }
        } else {
          const rows = this.logs.flatMap(line => line.split('\n').flatMap(part => Array.from({ length: Math.max(1, Math.ceil(part.length / n)) }, (_, i) => part.slice(i * n, (i + 1) * n))));
          this.scrollList(body, rows.length, logFs + 10, (i, y) => this.label(rows[i], body.x + 4, y + Math.round((logFs + 10) / 2), body.w - 10, P.textSub, 18));
        }
      } else if (overlayKind === 'saves') {
        const rows = [
          ...this.tournaments.map(t => ({ label: `${t.format} 锦标赛 · ${this.team(t, 0)} · ${t.phase === 'regular' ? '常规赛' : t.phase === 'done' ? '已完成' : '季后赛'}`, open: () => this.openTournament(t.id) })),
          ...this.matches.map(m => ({ label: `${m.sandbox ? '沙盒' : '自由对战'} · ${m.params.team_a.map((s: string) => this.name(s)).join('·')} 对 ${m.params.team_b.map((s: string) => this.name(s)).join('·')} · ${m.result ? '已完成' : '继续'}`, open: async () => { this.tournament = null; this.openRoom(await api<ClassicRoom>(`/classic/matches/${m.id}`)); } })),
        ];
        if (!rows.length) this.label('还没有经典对局', body.x, body.y + 36, body.w, P.textSub);
        this.scrollList(body, rows.length, 54, (i, y) => {
          if (y >= body.y && y + 48 <= body.y + body.h) this.button({ x: body.x, y, w: body.w, h: 48 }, rows[i].label, () => void this.run(rows[i].open), false, !interactive);
        });
      } else if (overlayKind === 'fallen') {
        const room = this.room;
        const ownSide = this.fallenNotice?.side ?? (room?.classic.side === 'Y' || room?.classic.side === 'X' ? room.classic.side : 'Y');
        const fallenNames = (this.fallenNotice?.names ?? []).join('、') || '操控角色';
        const teamUnits = room ? this.fallenTeamUnits(room, ownSide) : [];
        const livingUnits = teamUnits.filter(u => u.life_state !== 'defeated' && u.hp > 0);
        const livingIds = new Set(livingUnits.map(u => u.uid));
        const selectedLiving = livingUnits.filter(u => this.selected.includes(u.uid));

        drawClippedText(
          ctx,
          `「${fallenNames}」已阵亡 · 点按我方存活队友切换操控，或切换至观战（不可换边到对手队）`,
          body.x, body.y + 8, body.w, P.textSub, '600 17px "PingFang SC", sans-serif',
        );

        this.renderParticipantCards(
          { x: body.x, y: body.y + 26, w: body.w, h: 308 },
          teamUnits,
          { compact: true, lockSide: ownSide, interactive },
        );

        ctx.fillStyle = 'rgba(98, 118, 178, 0.28)';
        ctx.fillRect(body.x, body.y + 340, body.w, 1);

        const summary = selectedLiving.length
          ? `已选切换操控：${selectedLiving.map(u => u.name).join('、')}`
          : '未选择新角色 · 点按上方存活队友卡片，或直接切换至观战';
        drawClippedText(
          ctx, summary, body.x, body.y + 362, body.w - 350,
          selectedLiving.length ? P.gold : P.textSub, '600 17px "PingFang SC", sans-serif',
        );
        drawClippedText(
          ctx, `当前阵营已锁定为「${this.sideTeamName(ownSide)}」，不计入换边惩罚`,
          body.x, body.y + 390, body.w - 350, P.textMuted, '16px "PingFang SC", sans-serif',
        );

        drawButton(this.stage, ctx, { x: body.x + body.w - 332, y: body.y + 354, w: 158, h: 48 }, '切换至观战', () => void this.run(async () => {
          this.side = 'spectator';
          this.selected = [];
          await this.control('selection', { side: 'spectator', units: [] });
          this.fallenNotice = null;
          this.show('');
          await this.resumeIfFallenPaused();
        }), { bg: P.bgCard, border: P.cyan, color: P.cyan, radius: 24, fontSize: 18, disabled: this.busy || !interactive });

        drawButton(this.stage, ctx, { x: body.x + body.w - 166, y: body.y + 354, w: 166, h: 48 }, '确认切换角色', () => void this.run(async () => {
          const validUnits = this.selected.filter(id => livingIds.has(id));
          if (!validUnits.length) return;
          this.side = ownSide;
          this.selected = validUnits;
          await this.control('selection', { side: ownSide, units: validUnits });
          this.fallenNotice = null;
          this.show('');
          await this.resumeIfFallenPaused();
        }), { bg: P.violetDark, border: P.gold, radius: 24, fontSize: 18, disabled: this.busy || !interactive || selectedLiving.length === 0 });
      } else if (overlayKind === 'control') {
        const units = this.units().filter(u => !u.summon || u.uid === u.representative);
        this.renderParticipantCards({ x: body.x, y: body.y, w: body.w, h: 388 }, units);
        ctx.fillStyle = 'rgba(98, 118, 178, 0.28)';
        ctx.fillRect(body.x, body.y + 394, body.w, 1);
        this.drawSides(body.x, body.y + 404);
        const switched = this.side !== 'spectator' && this.side !== (this.room?.classic.reward_side || this.room?.classic.registered_side);
        if (switched) {
          drawClippedText(ctx, '切换操作队伍后本场无单场金币；正常赛事将在赛后确认赛果处理。', body.x + 440, body.y + 423, body.w - 444, P.rose, '600 17px "PingFang SC", sans-serif');
        } else {
          drawClippedText(ctx, '点按上方我方角色卡片即可直接选择或取消手动操控', body.x + 440, body.y + 423, body.w - 444, P.textSub, '17px "PingFang SC", sans-serif');
        }
        drawButton(this.stage, ctx, { x: body.x, y: body.y + 456, w: 214, h: 48 }, '应用控制设置', () => void this.run(async () => {
          await this.control('selection', { side: this.side, units: this.selected }); this.show('');
        }), { bg: P.violetDark, border: P.gold, radius: 24, fontSize: 19, disabled: this.busy || !interactive });
        if (this.tournament && !this.room?.classic.sandbox) {
          drawButton(this.stage, ctx, { x: body.x + 226, y: body.y + 456, w: 172, h: 48 }, '转为沙盒', () => void this.run(async () => {
            const tid = this.tournament?.id;
            try {
              this.tournament = await api<Effect>(this.tourPath);
            } catch (err) {
              if (tid && this.handleTournamentError(err, tid)) return;
              throw err;
            }
            await this.participation('sandbox');
            if (this.room) {
              try {
                this.roomState(await getClassicRoom(this.room.code));
              } catch (err) {
                if (err instanceof ApiError && err.status === 404) {
                  await this.recoverRoomMissing(this.room, true);
                  return;
                }
                throw err;
              }
            }
            this.show('');
          }), { radius: 24, fontSize: 19, disabled: this.busy || !interactive });
        }
      } else {
        const items = (this.turn?.cake_options ?? []).map((item: Effect) => ({ label: `食用 · ${item.item} ×${item.count} · ${item.source === 'shared' ? '队伍库存' : '个人库存'}`,
          action: { command: '.a eat', cake_item: item.item, cake_source: item.source } }));
        const actor = this.units().find(u => u.uid === this.turn?.uid);
        const give = this.units().filter(u => u.team === actor?.team && u.uid !== actor?.uid && u.life_state !== 'defeated').map(u => ({ label: `给予 · ${u.name}`, action: { command: '.a give', target: u.uid } }));
        const rows = overlayKind === 'items' ? [...items, ...give] : this.optionActions;
        const top = overlayKind === 'targets' && this.parameterSkill ? this.renderParameters(body, this.parameterSkill) : 0;
        const list = { ...body, y: body.y + top, h: body.h - top };
        this.scrollList(list, rows.length, 50, (i, y) => {
          if (y >= list.y && y + 44 <= list.y + list.h) this.button({ x: list.x, y, w: list.w, h: 44 }, rows[i].label, () => void this.run(() => this.action(rows[i].action, overlayKind === 'targets' ? this.targetRevision : undefined)), false, !interactive);
        });
      }
    } finally {
      ctx.restore();
    }
  }

  private renderClassicWikiOverview(body: Rect, c: Character, interactive: boolean): void {
    const ctx = this.stage.ctx;
    const contentW = body.w - 14;
    const bodyFs = resolveFontSize(16, { min: 13, max: 20 });
    const smallFs = resolveFontSize(14, { min: 12, max: 18 });
    const lh = bodyFs + 8;
    const smallLh = smallFs + 7;
    const fontFamily = '"PingFang SC", "Microsoft YaHei", sans-serif';
    const bodyFont = `${bodyFs}px ${fontFamily}`;
    const smallFont = `${smallFs}px ${fontFamily}`;
    const accent = c.color || P.violet;

    const headerH = 66;
    const classicNotes = classicManualNotes[c.serial] ?? [];
    const noteLines = classicNotes.map(line => wrapCanvasLines(ctx, line, contentW - 32, smallFont));
    const noteCardH =
      noteLines.length > 0
        ? 18 + noteLines.reduce((s, ls) => s + Math.max(1, ls.length) * smallLh + 5, 0) + 10
        : 0;

    const traitItems = (c.traits || []).map(t =>
      wrapCanvasLines(ctx, `${t.name}：${stripEncyclopediaMarkup(t.description)}`, contentW - 32, smallFont),
    );
    const basicLines = c.basic ? wrapCanvasLines(ctx, `普通攻击：${stripEncyclopediaMarkup(c.basic)}`, contentW - 32, bodyFont) : [];
    const passiveItems = (c.passives || [])
      .filter(Boolean)
      .map(p => wrapCanvasLines(ctx, `• ${stripEncyclopediaMarkup(p)}`, contentW - 32, smallFont));
    const hasOverviewInfo = traitItems.length > 0 || basicLines.length > 0 || passiveItems.length > 0;
    const overviewCardH = hasOverviewInfo
      ? 36 +
        traitItems.reduce((s, ls) => s + Math.max(1, ls.length) * smallLh + 6, 0) +
        (basicLines.length > 0 ? basicLines.length * lh + 10 : 0) +
        passiveItems.reduce((s, ls) => s + Math.max(1, ls.length) * smallLh + 6, 0) +
        14
      : 0;

    const skillCards = (c.skills || []).map((skill, index) => {
      const previewText = stripEncyclopediaMarkup(skill.description || '').replace(/\s+/g, ' ').trim();
      const previewLines = wrapCanvasLines(ctx, previewText || '点击查看技能详解', contentW - 32, smallFont).slice(0, 2);
      const height = 48 + Math.max(1, previewLines.length) * smallLh + 14;
      return { skill, index, previewLines, height };
    });

    const totalH =
      headerH +
      12 +
      (noteCardH > 0 ? noteCardH + 12 : 0) +
      (overviewCardH > 0 ? overviewCardH + 12 : 0) +
      36 +
      skillCards.reduce((s, it) => s + it.height + 10, 0) +
      16;

    const maxScroll = Math.max(0, totalH - body.h);
    const offset = Math.max(0, Math.min(maxScroll, this.scroll));
    this.scroll = offset;

    if (interactive) {
      this.stage.addScrollZone({
        key: `classic-${this.view}-wiki`,
        x: body.x,
        y: body.y,
        w: body.w,
        h: body.h,
        contentHeight: totalH,
        getOffset: () => this.scroll,
        onScroll: value => {
          this.scroll = value;
        },
      });
    }

    const drawLines = (lines: string[], x: number, y: number, lineH: number, color: string, font: string) => {
      ctx.fillStyle = color;
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i]) ctx.fillText(lines[i], x, y + i * lineH);
      }
    };

    ctx.save();
    try {
      ctx.beginPath();
      ctx.rect(body.x, body.y, body.w, body.h);
      ctx.clip();

      let curY = body.y - offset;

      // 1. Character header
      fillRoundRect(ctx, body.x, curY, contentW, headerH, 12, P.bgCard);
      strokeRoundRect(ctx, body.x, curY, contentW, headerH, 12, accent, 1.4);
      const wikiPortrait = portraitRegistry.get(c.serial);
      if (wikiPortrait) {
        const ph = Math.min(60, headerH - 12);
        const pw = Math.round(ph * 0.75);
        const px = body.x + 12;
        const py = curY + Math.round((headerH - ph) / 2);
        drawPortraitWithEmblem(
          ctx,
          wikiPortrait,
          px,
          py,
          pw,
          ph,
          7,
          { name: c.emblem || 'star', accent, border: accent, corner: 'bottom-right', badgeRadius: 10 },
          { focusY: 0.16 },
        );
        strokeRoundRect(ctx, px, py, pw, ph, 7, accent, 1.2);
      } else {
        drawEmblemBadge(ctx, body.x + 34, curY + headerH / 2, 22, c.emblem || c.serial, accent);
      }
      drawClippedText(
        ctx,
        `${c.name} · ${c.role}`,
        body.x + 68,
        curY + 24,
        contentW - 180,
        P.gold,
        `700 20px ${fontFamily}`,
      );
      const attrs = c.attrs || {};
      const hp = attrs['体力'] ?? attrs.HP;
      const mp = attrs['魔力'] ?? attrs.MP;
      const san = attrs['理智'] ?? attrs.SAN;
      const mov = attrs['行动'] ?? attrs.MOV;
      const statLine = [
        hp ? `HP ${hp}` : '',
        mp ? `MP ${mp}` : '',
        san ? `SAN ${san}` : '',
        mov ? `MOV ${mov}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      if (statLine) {
        drawClippedText(ctx, statLine, body.x + 68, curY + 48, contentW - 180, P.textSub, `600 14px ${fontFamily}`);
      }
      drawPill(ctx, body.x + contentW - 86, curY + 20, 72, 26, '#252c4e', P.borderBright, c.serial, P.textMain, 14);
      curY += headerH + 12;

      // 2. Classic manual streamlining notes (Y14/Y16/Y17 only)
      if (noteCardH > 0) {
        fillRoundRect(ctx, body.x, curY, contentW, noteCardH, 11, 'rgba(244, 200, 106, 0.10)');
        strokeRoundRect(ctx, body.x, curY, contentW, noteCardH, 11, 'rgba(244, 200, 106, 0.48)', 1.2);
        let ny = curY + 14;
        noteLines.forEach((ls, idx) => {
          drawLines(ls, body.x + 16, ny, smallLh, idx === 0 ? P.gold : '#f6dfb0', idx === 0 ? `700 ${smallFs}px ${fontFamily}` : smallFont);
          ny += Math.max(1, ls.length) * smallLh + 5;
        });
        curY += noteCardH + 12;
      }

      // 3. Traits, basic attack & passives
      if (overviewCardH > 0) {
        fillRoundRect(ctx, body.x, curY, contentW, overviewCardH, 11, P.bgCard);
        strokeRoundRect(ctx, body.x, curY, contentW, overviewCardH, 11, P.border, 1);
        drawClippedText(ctx, '特质、普攻与被动', body.x + 16, curY + 20, 320, P.cyan, `700 16px ${fontFamily}`);
        let oy = curY + 38;
        for (const ls of traitItems) {
          drawLines(ls, body.x + 16, oy, smallLh, P.textMain, smallFont);
          oy += Math.max(1, ls.length) * smallLh + 6;
        }
        if (basicLines.length > 0) {
          drawLines(basicLines, body.x + 16, oy, lh, P.goldSoft, bodyFont);
          oy += basicLines.length * lh + 10;
        }
        for (const ls of passiveItems) {
          drawLines(ls, body.x + 16, oy, smallLh, P.textSub, smallFont);
          oy += Math.max(1, ls.length) * smallLh + 6;
        }
        curY += overviewCardH + 12;
      }

      // 4. Clickable skill cards
      drawClippedText(
        ctx,
        `角色技能 (${skillCards.length}) · 点按任意技能查看详解`,
        body.x + 4,
        curY + 14,
        contentW - 12,
        P.violet,
        `700 18px ${fontFamily}`,
      );
      curY += 36;

      for (const item of skillCards) {
        const { skill, index, previewLines, height } = item;
        fillRoundRect(ctx, body.x, curY, contentW, height, 10, P.bgCard);
        strokeRoundRect(ctx, body.x, curY, contentW, height, 10, '#4d5b93', 1.2);
        drawClippedText(ctx, skill.name, body.x + 16, curY + 22, 320, P.textMain, `700 18px ${fontFamily}`);
        const meta = [skill.timing, skill.cost].filter(Boolean).join(' · ');
        if (meta) {
          drawClippedText(
            ctx,
            meta,
            body.x + contentW - 110,
            curY + 22,
            440,
            P.gold,
            `600 14px ${fontFamily}`,
            'right',
            'middle',
          );
        }
        drawPill(ctx, body.x + contentW - 98, curY + 10, 84, 24, '#2b2458', '#8d74e6', '详解 ›', '#d7c9ff', 13);
        drawLines(previewLines, body.x + 16, curY + 44, smallLh, P.textSub, smallFont);

        if (interactive) {
          const visTop = Math.max(body.y, curY);
          const visBottom = Math.min(body.y + body.h, curY + height);
          if (visBottom > visTop) {
            this.stage.addHitRegion({
              x: body.x,
              y: visTop,
              w: contentW,
              h: visBottom - visTop,
              menuFeedback: true,
              menuCue: 'menu_tab',
              onTap: () => {
                this.wikiSkillIndex = index;
                this.wikiSkillScroll = 0;
              },
            });
          }
        }
        curY += height + 10;
      }
    } finally {
      ctx.restore();
    }

    if (totalH > body.h) {
      const thumbH = Math.max(24, (body.h * body.h) / totalH);
      fillRoundRect(ctx, body.x + body.w - 5, body.y, 4, body.h, 2, P.border);
      fillRoundRect(
        ctx,
        body.x + body.w - 5,
        body.y + ((body.h - thumbH) * offset) / maxScroll,
        4,
        thumbH,
        2,
        P.goldSoft,
      );
    }
  }

  private renderSettings(body: Rect): void {
    const choices = Object.keys(formats), split = body.w / 4;
    choices.forEach((format, i) => this.button({ x: body.x + (i % 4) * split, y: body.y + Math.floor(i / 4) * 46, w: split - 8, h: 41 }, formats[format], () => {
      this.playoff = { ...this.playoff, format, draw: format === 'playin12' ? this.playoff.draw : this.playoff.draw === 'weighted' ? 'tiered' : this.playoff.draw, round_bo: {} };
      this.scroll = 0; void this.run(() => this.settingsPreview());
    }, this.playoff.format === format, this.busy));
    const draws = this.playoff.format === 'playin12' ? ['weighted', 'ranked', 'tiered', 'random'] : ['ranked', 'tiered', 'random'];
    const drawNames: Record<string, string> = { weighted: '加权', ranked: '排位', tiered: '分档', random: '随机' };
    this.button({ x: body.x, y: body.y + 102, w: split - 8, h: 41 }, `抽签 · ${drawNames[this.playoff.draw]}`, () => {
      this.playoff.draw = draws[(draws.indexOf(this.playoff.draw) + 1) % draws.length]; void this.run(() => this.settingsPreview());
    });
    this.button({ x: body.x + split, y: body.y + 102, w: split - 8, h: 41 }, `决赛重置 · ${this.playoff.reset_final ? '开' : '关'}`, () => {
      this.playoff.reset_final = !this.playoff.reset_final; void this.run(() => this.settingsPreview());
    }, false, !['hybrid12', 'double16'].includes(this.playoff.format));
    this.button({ x: body.x + split * 2, y: body.y + 102, w: split - 8, h: 41 }, `种子 · ${this.seeds ?? '随机'}`, () => void this.run(async () => {
      const seed = await this.stage.prompt('赛事种子', '留空使用随机种子', String(this.seeds ?? ''), { maxLength: 16 });
      if (seed === null) return;
      if (seed && (!/^\d+$/.test(seed) || Number(seed) >= 2 ** 31)) throw Error('请输入 0–2147483647');
      this.seeds = seed ? Number(seed) : undefined;
    }));
    this.label('赛图预览 · 点击任一场次可设置该轮 BO', body.x, body.y + 169, body.w, P.textSub, 17);
    const list = { x: body.x, y: body.y + 183, w: body.w, h: body.h - 183 };
    this.scrollList(list, this.preview.length, 45, (i, y) => {
      if (y < list.y || y + 40 > list.y + list.h) return;
      const s = this.preview[i];
      this.button({ x: list.x, y, w: list.w, h: 40 }, `${s.stage} · ${s.id}    ${this.source(s.a)} 对 ${this.source(s.b)}    BO${s.best_of}`, () => void this.run(async () => {
        const bo = await this.stage.prompt(`${s.stage} · BO`, '输入正奇数，留空恢复默认', String(s.best_of), { maxLength: 6 });
        if (bo === null) return;
        const key = `${this.playoff.format}/${s.round}`;
        if (!bo) delete this.playoff.round_bo[key];
        else if (/^\d+$/.test(bo) && Number.isSafeInteger(Number(bo)) && Number(bo) > 0 && Number(bo) % 2 === 1) this.playoff.round_bo[key] = Number(bo);
        else throw Error('BO 必须为正奇数');
        await this.settingsPreview();
      }));
    });
  }

  private renderParameters(rect: Rect, skill: Effect): number {
    const labels: Record<string, string> = { blood: '血液投入', moon: '月能投入', units: '份数', extra_mp: '额外魔力', mode: '使用方式', form: '武器形态' };
    const values: Record<string, string> = { sword: '剑', bow: '弓', cancel: '结束吟唱', create: '制造', throw: '投掷' };
    const fields = Object.entries(skill.inputs ?? {}) as [string, string[]][];
    const col = rect.w / (fields.length + 1);
    fields.forEach(([key, options], i) => {
      const value = this.parameters[key];
      this.button({ x: rect.x + i * col, y: rect.y, w: col - 9, h: 45 }, `${labels[key]} · ${value === undefined ? '默认' : values[value] ?? value}`, () => {
        if (options.length) {
          const next = options[options.indexOf(String(value)) + 1];
          if (next === undefined) delete this.parameters[key];
          else this.parameters[key] = next;
          this.optionActions = [];
          return;
        }
        void this.run(async () => {
          const input = await this.stage.prompt(labels[key], '留空采用技能默认值', String(value ?? ''), { maxLength: 10 });
          if (input === null) return;
          if (input && !/^\d{1,8}$/.test(input)) throw Error('请填写非负整数');
          if (input) this.parameters[key] = Number(input);
          else delete this.parameters[key];
          this.optionActions = [];
        });
      }, value !== undefined);
    });
    this.button({ x: rect.x + fields.length * col, y: rect.y, w: col - 9, h: 45 }, '查找合法目标', () => void this.run(async () => {
      if (!this.room || this.room.revision !== this.targetRevision) throw Error('战况已更新，请重新选择技能');
      const room = this.room, session = this.roomSession;
      const params = { ...this.parameters };
      let out: { choices: ClassicChoice[] };
      try {
        out = await this.post<{ choices: ClassicChoice[] }>(`/classic/rooms/${room.code}/choices`, { revision: this.targetRevision, command: skill.command, params });
      } catch (err) {
        if (this.active && session === this.roomSession && this.room?.code === room.code && err instanceof ApiError && err.status === 404) {
          await this.recoverRoomMissing(room, true);
          return;
        }
        throw err;
      }
      const choice = out.choices[0];
      if (!choice) { this.stage.showToast('该参数组合当前无法使用'); return; }
      this.optionActions = choice.targets.length
        ? choice.targets.map(target => ({ label: this.targetName(target), action: { command: skill.command, target, params } }))
        : [{ label: '确认施放', action: { command: skill.command, params } }];
    }), true, this.busy || this.room?.revision !== this.targetRevision);
    return 56;
  }
}
