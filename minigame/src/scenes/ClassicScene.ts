import { classicCatalog, classicRequest as api, classicRequestId, getClassicProfile, getClassicRoom,
  type BattleEvent, type Character, type ClassicChoice, type ClassicPoll, type ClassicProfile, type ClassicRoom, type Effect } from '../net/classicApi';
import { ClassicPlayback } from '../rendering/classicPlayback';
import { ClassicVfx, classicPoses } from '../rendering/classicVfx';
import { MotionQuality, type Quality } from '../rendering/combatMotion';
import { ringHit, ringPage, ringPoints, type RingOption } from '../components/classicGesture';
import { classicSaveKey, recentClassicSaves, type ClassicSave } from '../components/classicSaves';
import { readStorage, writeStorage } from '../platform/wechat/storage';
import { LongPoller } from '../net/poller';
import { PALETTE as P, Stage, confirmAction, drawButton, drawClippedText, drawEmblemBadge,
  drawProgressBar, fillRoundRect, strokeRoundRect, promptInput, type Rect } from '../rendering/ui';
import { ApiError } from '../platform/wechat/transport';

type Side = 'Y' | 'X' | 'spectator';
type Mode = 'free' | 'tournament' | 'sandbox';
type Action = { command: string; target?: string; cake_item?: string; cake_source?: string; params?: Record<string, number | string> };
type Ring = { x: number; y: number; px: number; py: number; page: number; revision: number; options: RingOption<Action>[] };
const notice = '模拟沿用原规则；进入战斗后，主动食用／给予消耗主动作。';
const reactionLabels: Record<string, string> = { auto: '自动', dodge: '闪避', counter: '反击', block: '格挡' };
const formats: Record<string, string> = { playin12: '12 进 8', groups16: '16 队小组赛', hybrid12: '12 队混合淘汰',
  double16: '16 强双败', single16: '16 强单败', playin18: '18 队附加赛', groups18: '18 队小组赛', nba16: '两半区附加赛' };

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
  private overlay: 'wiki' | 'settings' | 'log' | 'saves' | 'items' | 'targets' | 'control' | '' = '';
  private wiki = '';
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
  private series = '';
  private bracketOffset = 0;
  private advanceAfterFollow = false;
  private readonly poller: LongPoller;
  private readonly playback = new ClassicPlayback();
  private readonly vfx = new ClassicVfx();
  private readonly motionQuality = new MotionQuality();
  private quality: Quality = 'standard';
  private baselineNext = false;
  private roomSession = 0;
  private recovery: Promise<void> | null = null;
  private resultSounded = true;
  private openingAt = 0;

  get animating(): boolean { return this.view === 'room' && this.playback.animating; }

  constructor(private stage: Stage, private back: () => void, private getAccountId: () => string | null = () => null) {
    this.poller = new LongPoller(() => this.poll(), err => {
      if (this.active && this.foreground) this.stage.showToast(err.message);
    });
  }

  onEnter(): void {
    this.active = true;
    this.epoch++;
    this.navigation++;
    this.busy = false;
    this.view = 'setup';
    this.room = null;
    this.roomSession++; this.playback.reset(null); this.vfx.clear(); this.motionQuality.reset();
    this.stage.feedback.setCombat(false);
    this.tournament = null;
    this.overlay = '';
    this.advanceAfterFollow = false;
    this.profile = null;
    this.rosterOffset = 0;
    void this.run(async () => {
      const epoch = this.epoch;
      const navigation = this.navigation, account = this.getAccountId();
      const [profile, catalog, matches, tournaments, settings] = await Promise.all([
        getClassicProfile(), classicCatalog(), api<{ matches: Effect[] }>('/classic/matches'),
        api<{ tournaments: Effect[] }>('/tournaments'), api<Effect>('/settings').catch((): Effect => ({})),
      ]);
      if (epoch !== this.epoch || account !== this.getAccountId()) return;
      this.profile = profile;
      this.catalog = catalog;
      this.matches = matches.matches;
      this.tournaments = tournaments.tournaments.filter(t => t.classic);
      const defaults = settings.values?.PLAYOFF_CONFIG ?? settings.effective?.PLAYOFF_CONFIG ?? settings.PLAYOFF_CONFIG;
      if (defaults) this.playoff = defaults;
      if (account && this.foreground && this.view === 'setup' && !this.overlay && navigation === this.navigation)
        await this.restoreRecent(account, navigation);
    });
  }

  onLeave(): void {
    this.navigation++;
    this.active = false; this.epoch++; this.roomSession++; this.poller.stop(); this.cancelGesture();
    this.playback.reset(null); this.vfx.clear(); this.recovery = null; this.stage.feedback.setCombat(false); this.stage.cancelTouch();
  }
  setForeground(value: boolean): void {
    this.foreground = value;
    this.roomSession++; this.baselineNext = true; this.recovery = null;
    this.choicesLoading = -1; this.choicesRevision = -1;
    this.playback.reset(this.room); this.vfx.clear(); this.motionQuality.reset(); this.cancelGesture();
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
      }
      if (room.snapshot.state.phase === 'ended' && previous?.snapshot.state.phase !== 'ended') this.resultSounded = false;
    }
    this.stage.feedback.setCombat(room.snapshot.state.phase === 'active' || this.playback.blocked);
    if (changed) {
      this.cancelGesture();
      this.choices = [];
      this.choicesRevision = -1;
      this.ringPage = 0;
      this.ringKey = '';
      if (this.overlay === 'targets' && room.revision !== this.targetRevision) this.overlay = '';
    }
    this.addLogs(rows);
    if (this.authoritativeHumanTurn) void this.loadChoices();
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
    this.side = room.classic.side || 'spectator';
    this.selected = this.units(room).filter(u => room.classic.started ? u.controller === room.me :
      u.team === this.side && !u.summon && (!room.classic.selected_serials || room.classic.selected_serials.includes(u.serial))).map(u => u.uid);
    this.inspected = this.selected[0] ?? '';
    this.skillPage = 0;
    this.roomState(room, [], true);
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
        if (this.tournament) { await this.openTournament(this.tournament.id); return 'changed'; }
        this.openRoom(await api<ClassicRoom>(`/classic/matches/${before.classic.id}`));
      }
      if (this.ended) { await this.refreshProfile(); return 'stop'; }
      return 'timeout';
    }
    if (this.view !== 'tournament' || !this.tournament) return 'stop';
    if (!['running', 'queued'].includes(this.tournament.status) && !this.advanceAfterFollow) return 'stop';
    await new Promise<void>(resolve => setTimeout(() => resolve(), 900));
    const t = await api<Effect>(this.tourPath);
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
      if (this.active && this.room?.code === room.code && !(err instanceof ApiError && err.status === 409)) {
        this.stage.showToast(err instanceof Error ? err.message : String(err));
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
    if (action.command !== '.i end') await this.post(`/rooms/${room.code}/preview`, payload);
    if (!this.active || !this.foreground || session !== this.roomSession || room.code !== this.room?.code || revision !== this.room.revision) return;
    const response = await this.post<ClassicRoom>(`/rooms/${room.code}/action`, payload);
    if (!this.active || !this.foreground || session !== this.roomSession || room.code !== this.room?.code || this.view !== 'room') return;
    this.roomState(response);
    if (this.ended) await this.refreshProfile();
  }

  private async control(op: string, data: Effect = {}): Promise<void> {
    if (!this.room) return;
    const code = this.room.code, session = this.roomSession;
    const response = await this.post<ClassicRoom>(`/rooms/${code}/control`, { op, ...data });
    if (this.foreground && session === this.roomSession && this.room?.code === code && this.view === 'room') this.roomState(response);
  }

  private async selectSide(side: Side): Promise<void> {
    const meta = this.room?.classic;
    if (!meta) return;
    const units = this.units().filter(u => !u.summon && u.team === side).map(u => u.uid);
    if (!meta.started && !meta.started_once && !meta.sandbox && side !== 'spectator' && side !== meta.registered_side) {
      const message = this.tournament ? '操作对方会转为沙盒，放弃锦标赛奖励。本场仍可赚取手动对战金币。' : '操作对方会转为沙盒。本场仍可赚取手动对战金币。';
      if (!await confirmAction('操作对方队伍', message)) return;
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
    this.tournament = t;
    this.view = 'tournament';
    this.roomSession++; this.playback.reset(null); this.vfx.clear(); this.stage.feedback.setCombat(false);
    this.room = null;
    this.overlay = '';
    this.series = '';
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
    this.navigation++; this.poller.stop(); this.roomSession++;
    this.playback.reset(null); this.vfx.clear(); this.stage.cancelTouch(); this.stage.feedback.setCombat(false);
    this.view = 'setup'; this.room = null; this.tournament = null; this.scroll = 0; this.overlay = '';
  }

  private async create(): Promise<void> {
    if (this.mode === 'tournament') {
      const t = await this.post<Effect>('/tournaments', { experience: 'classic_play', team_size: this.size,
        registered_team: this.teams.Y, playoff: this.playoff, seed: this.seeds });
      await this.openTournament(t.id);
      return;
    }
    this.tournament = null;
    const data = { team_size: this.size, team_a: this.teams.Y, team_b: this.teams.X, sandbox: this.mode === 'sandbox', request_id: classicRequestId() };
    this.openRoom(await this.post<ClassicRoom>('/classic/matches', data));
  }

  private async advance(op: string): Promise<void> {
    if (!this.tournament) return;
    this.tournament = await this.post<Effect>(`${this.tourPath}/advance`, { op, revision: this.tournament.revision,
      series: this.series || undefined, request_id: classicRequestId() });
    this.poller.start();
  }

  private async next(series?: string): Promise<void> {
    if (!this.tournament) return;
    const data = await this.post<{ room?: ClassicRoom; tournament: Effect }>(`/classic/tournaments/${this.tournament.id}/next`, { series });
    if (!this.active) return;
    this.tournament = data.tournament;
    if (data.room) this.openRoom(data.room);
    else {
      this.advanceAfterFollow = data.tournament.status === 'running';
      this.poller.start();
    }
  }

  private async participation(op: string): Promise<void> {
    if (!this.tournament) return;
    if (op === 'sandbox' && !await confirmAction('转为沙盒', '转换后将放弃本次锦标赛奖励。已获得的单场金币保留。')) return;
    this.tournament = await this.post<Effect>(`${this.tourPath}/participation`, { op, confirmed: true, revision: this.tournament.revision });
    if (op === 'claim') await this.refreshProfile();
  }

  private async settingsPreview(): Promise<void> {
    this.preview = (await this.post<Effect>('/tournaments/playoff-preview', { playoff: this.playoff })).series;
  }

  private label(text: string, x: number, y: number, w: number, color = P.textMain, size = 16): void {
    drawClippedText(this.stage.ctx, text, x, y, w, color, `600 ${size}px sans-serif`);
  }
  private button(rect: Rect, label: string, fn: () => void, selected = false, disabled = false): void {
    drawButton(this.stage, this.stage.ctx, rect, label, fn, { bg: selected ? P.violetDark : P.bgCard, disabled, fontSize: 16 });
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
    this.overlay = overlay;
  }
  private wikiFor(serial: string): void { this.wiki = serial; this.show('wiki'); }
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
    if (this.quality === 'minimal' || !this.playback.cues.length) this.vfx.clear();
    if (this.view === 'room' && this.room) {
      this.stage.feedback.setCombat(this.room.snapshot.state.phase === 'active' || this.playback.blocked);
      if (this.ended && !this.playback.blocked && !this.resultSounded) {
        this.resultSounded = true;
        const winner = this.room.snapshot.result?.winner;
        this.stage.feedback.play(this.side === 'spectator' || winner === this.side ? 'win' : 'lose', true);
      }
    }
    const ctx = this.stage.ctx;
    const left = Math.max(22, this.stage.safeLeft), right = 1280 - Math.max(22, this.stage.safeRight);
    ctx.fillStyle = P.bgDeep; ctx.fillRect(0, 0, 1280, 720);
    this.button({ x: left, y: 12, w: 105, h: 42 }, this.view === 'setup' ? '← 大厅' : '← 返回', () => {
      if (this.view === 'setup') this.back();
      else if (this.tournament && this.view === 'room') void this.run(() => this.openTournament(this.tournament!.id));
      else this.returnToSetup();
    });
    this.label(this.view === 'room' ? `经典战斗 · 第 ${this.playback.snapshot?.state.round ?? this.room?.snapshot.state.round ?? 0} 回合` : '经典战斗', left + 122, 35, 290, P.textMain, 22);
    if (this.view === 'room' && this.room?.classic.tournament_id) {
      const match = this.tournament?.series.find((s: Effect) => s.id === this.tournament?.current?.series);
      if (match) this.label(`${match.stage}  ${match.score.join(' : ')}  BO${match.best_of}`, left + 382, 35, 266, P.gold, 16);
    }
    this.label(`${this.profile?.coins ?? '…'} 金币`, Math.min(right - 180, this.stage.topbarRightEdge - 128), 35, 125, P.gold);
    if (this.view === 'setup') this.renderSetup(left, right);
    if (this.view === 'tournament') this.renderTournament(left, right);
    if (this.view === 'room') this.renderRoom(left, right);
    if (this.ring) this.renderRing();
    if (this.overlay) {
      this.stage.menuFeedback = ['wiki', 'settings', 'log', 'saves'].includes(this.overlay);
      this.renderOverlay(left, right); this.stage.menuFeedback = false;
    }
    if (this.playback.caughtUpUntil > now) this.label('已同步最新战况', 520, 516, 300, P.textSub, 12);
    if (this.view === 'room' && this.openingAt && now - this.openingAt < 650 && this.quality !== 'minimal') {
      ctx.save(); ctx.globalAlpha = Math.sin((now - this.openingAt) / 650 * Math.PI);
      fillRoundRect(ctx, 430, 260, 420, 70, 12, P.violetDark);
      drawClippedText(ctx, '经典对决 · 开战', 640, 304, 380, P.gold, '700 25px sans-serif', 'center'); ctx.restore();
    }
  }

  private renderSetup(left: number, right: number): void {
    const box = { x: left, y: 74, w: right - left, h: 621 };
    this.panel(box);
    const tabs: [Mode, string][] = [['free', '自由对战'], ['tournament', '锦标赛'], ['sandbox', '沙盒']];
    tabs.forEach(([mode, label], i) => this.button({ x: left + 18 + 132 * i, y: 91, w: 122, h: 46 }, label, () => {
      this.navigation++; this.mode = mode; this.rosterSide = 'Y'; this.teams = { Y: [], X: [] }; this.scroll = 0; this.rosterOffset = 0;
    }, this.mode === mode));
    this.button({ x: right - 151, y: 91, w: 132, h: 46 }, '赛事／存档', () => void this.run(async () => {
      const [m, t] = await Promise.all([api<{ matches: Effect[] }>('/classic/matches'), api<{ tournaments: Effect[] }>('/tournaments')]);
      this.matches = m.matches; this.tournaments = t.tournaments.filter(item => item.classic); this.show('saves');
    }));
    this.label('每队人数', left + 20, 171, 115, P.textSub);
    [1, 2, 3, 4].forEach((size, i) => this.button({ x: left + 121 + i * 87, y: 150, w: 80, h: 40 }, `${size} 人`, () => {
      this.size = size; this.teams.Y = this.teams.Y.slice(0, size); this.teams.X = this.teams.X.slice(0, size);
    }, this.size === size));
    if (this.mode === 'tournament') this.button({ x: right - 177, y: 150, w: 156, h: 40 }, '季后赛设置', () => {
      this.show('settings'); void this.run(() => this.settingsPreview());
    });
    const width = (box.w - 55) / 2;
    this.button({ x: left + 20, y: 206, w: width, h: 46 }, `报名队  ${this.teams.Y.map(s => this.name(s)).join('、') || '请选择'}`, () => { this.rosterSide = 'Y'; }, this.rosterSide === 'Y');
    if (this.mode !== 'tournament') this.button({ x: left + width + 35, y: 206, w: width, h: 46 }, `对方队  ${this.teams.X.map(s => this.name(s)).join('、') || '请选择'}`, () => { this.rosterSide = 'X'; }, this.rosterSide === 'X');
    this.renderRoster({ x: left + 18, y: 266, w: box.w - 36, h: 353 });
    this.label(this.mode === 'tournament' ? notice : '点击角色选人。沙盒可使用全部角色。', left + 22, 664, box.w - 245, P.textSub);
    this.button({ x: right - 196, y: 635, w: 176, h: 48 }, this.mode === 'tournament' ? '创建锦标赛' : '进入战斗', () => void this.run(() => this.create()),
      true, this.busy || this.teams.Y.length !== this.size || (this.mode !== 'tournament' && this.teams.X.length !== this.size));
  }

  private renderRoster(rect: Rect): void {
    const ctx = this.stage.ctx, width = 166, gap = 12, y = rect.y + 23;
    const contentWidth = Math.max(0, this.catalog.length * (width + gap) - gap);
    this.rosterOffset = Math.max(0, Math.min(this.rosterOffset, contentWidth - rect.w));
    ctx.save(); ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    this.catalog.forEach((c, index) => {
      const x = rect.x + index * (width + gap) - this.rosterOffset;
      if (x + width <= rect.x || x >= rect.x + rect.w) return;
      const selected = this.teams[this.rosterSide].includes(c.serial);
      const usable = this.profile?.unlocked.includes(c.serial) || this.mode === 'sandbox' || this.rosterSide === 'X';
      fillRoundRect(ctx, x, y, width, 253, 12, selected ? P.violetDark : P.bgCard);
      strokeRoundRect(ctx, x, y, width, 253, 12, selected ? P.gold : P.borderBright, selected ? 2 : 1);
      drawEmblemBadge(ctx, x + width / 2, y + 64, 37, c.emblem, c.color, selected ? P.gold : P.borderBright);
      drawClippedText(ctx, c.name, x + width / 2, y + 126, width - 18, P.textMain, '700 18px sans-serif', 'center');
      drawClippedText(ctx, c.role, x + width / 2, y + 154, width - 18, P.textSub, '13px sans-serif', 'center');
      drawClippedText(ctx, selected ? '✓ 已选择' : usable ? '点击选择' : `${this.profile?.prices[c.serial] ?? 300} 金币解锁`,
        x + width / 2, y + 186, width - 18, selected ? P.gold : usable ? P.textSub : P.amber, '600 14px sans-serif', 'center');
      fillRoundRect(ctx, x + 8, y + 208, width - 16, 36, 8, P.bgPanel);
      drawClippedText(ctx, '角色百科', x + width / 2, y + 231, width - 20, P.textSub, '14px sans-serif', 'center');
      const hitLeft = Math.max(x, rect.x), hitRight = Math.min(x + width, rect.x + rect.w);
      if (!this.busy) this.stage.addHitRegion({ x: hitLeft, y, w: hitRight - hitLeft, h: 201, onTap: () => this.selectRoster(c) });
      const wikiLeft = Math.max(x + 8, rect.x), wikiRight = Math.min(x + width - 8, rect.x + rect.w);
      if (wikiRight > wikiLeft) this.stage.addHitRegion({ x: wikiLeft, y: y + 208, w: wikiRight - wikiLeft, h: 36, onTap: () => this.wikiFor(c.serial) });
    });
    ctx.restore();
    this.stage.addScrollZone({ ...rect, key: 'classic-roster', axis: 'x', contentWidth, contentHeight: rect.h,
      getOffset: () => this.rosterOffset, onScroll: offset => { this.rosterOffset = offset; } });
    const max = Math.max(0, contentWidth - rect.w), thumb = contentWidth > rect.w ? Math.max(42, rect.w * rect.w / contentWidth) : rect.w;
    fillRoundRect(ctx, rect.x, rect.y + rect.h - 35, rect.w, 4, 2, P.border);
    fillRoundRect(ctx, rect.x + (max ? this.rosterOffset / max * (rect.w - thumb) : 0), rect.y + rect.h - 35, thumb, 4, 2, P.goldSoft);
    this.label(`${max ? '← 左右滑动选择角色 →' : '点击角色选择'}   ${this.teams[this.rosterSide].length}/${this.size} 人`, rect.x + 2, rect.y + rect.h - 8, rect.w - 4, P.textSub, 13);
  }

  private selectRoster(c: Character): void {
    const team = this.teams[this.rosterSide];
    const usable = this.profile?.unlocked.includes(c.serial) || this.mode === 'sandbox' || this.rosterSide === 'X';
    if (!usable) {
      void this.run(async () => {
        if (!await confirmAction('永久解锁', `使用 ${this.profile?.prices[c.serial] ?? 300} 金币解锁 ${c.name}？`)) return;
        this.profile = await this.post<ClassicProfile>('/classic/unlock', { serial: c.serial });
      });
    } else if (team.includes(c.serial)) this.teams[this.rosterSide] = team.filter(s => s !== c.serial);
    else if (team.length < this.size) team.push(c.serial);
    else this.stage.showToast('队伍已满，先取消一名角色');
  }

  private team(t: Effect, index: number | string | null): string {
    if (typeof index === 'number') return (t.teams[index] ?? []).map((s: string) => this.name(s)).join('·');
    return index == null ? '待定' : String(index).replace(/^W:/, '胜 ').replace(/^L:/, '负 ');
  }

  private renderTournament(left: number, right: number): void {
    const t = this.tournament;
    if (!t) return;
    const box = { x: left, y: 74, w: right - left, h: 624 };
    this.panel(box);
    const phase = t.phase === 'regular' ? '常规赛' : t.phase === 'done' ? '已完成' : '季后赛';
    const status = ({ running: '正在模拟', queued: '排队中', watching: '比赛进行中', paused: '已暂停' } as Record<string, string>)[t.status];
    this.label(`${t.format} 锦标赛 · ${phase} · ${status} ${t.classic.sandbox ? ' · 沙盒' : ''}`, left + 20, 108, box.w - 45, P.textMain, 22);
    this.label(`报名队 ${this.team(t, 0)}   常规赛 ${t.completed}/${t.schedule.length}${t.classic.placement ? `   最终名次 ${t.classic.placement}` : ''}`, left + 20, 141, box.w - 45, P.gold);
    this.label(t.message || notice, left + 20, 170, box.w - 45, P.textSub, 14);
    ['排名', '赛图', '轮次', '赛果'].forEach((name, i) => this.button({ x: left + 20 + 111 * i, y: 181, w: 102, h: 41 }, name, () => {
      this.tournamentTab = name; this.scroll = 0; this.bracketOffset = 0;
    }, this.tournamentTab === name));
    const list = { x: left + 20, y: 232, w: box.w - 40, h: 371 };
    if (this.tournamentTab === '排名') {
      this.label('排名', list.x + 8, list.y + 20, 60, P.textSub, 14);
      this.label('队伍', list.x + 76, list.y + 20, list.w * .6, P.textSub, 14);
      this.label('积分', list.x + list.w * .73, list.y + 20, list.w * .12, P.textSub, 14);
      this.label('胜 / 场', list.x + list.w * .86, list.y + 20, list.w * .12, P.textSub, 14);
      const body = { ...list, y: list.y + 32, h: list.h - 32 };
      this.scrollList(body, t.standings.length, 45, (i, y) => {
        const r = t.standings[i], color = r.id === 0 ? P.gold : P.textMain;
        this.label(String(i + 1), list.x + 12, y + 25, 52, color);
        this.label(this.team(t, r.id), list.x + 76, y + 25, list.w * .73 - 90, color);
        this.label(r.points.toFixed(2), list.x + list.w * .73, y + 25, list.w * .12, color);
        this.label(`${r.wins} / ${r.battles}`, list.x + list.w * .86, y + 25, list.w * .12 - 8, color);
      });
    }
    if (this.tournamentTab === '赛图' || this.tournamentTab === '轮次') {
      if (this.tournamentTab === '赛图') this.renderBracket(list, t);
      else this.renderSeries(list, t.series, t);
      if (!t.series.length) this.label('常规赛完成后生成赛图', list.x + 8, list.y + 25, list.w);
    }
    if (this.tournamentTab === '赛果') {
      const games: Effect[] = [...t.results, ...t.series.flatMap((s: Effect) => s.games)].reverse();
      this.scrollList(list, games.length, 43, (i, y) => {
        const g = games[i], match = g.match;
        const label = `${this.team(t, match.a)}  对  ${this.team(t, match.b)}    ${g.result.winner === 'Y' ? '左队胜' : '右队胜'}${g.manual ? ' · 手动' : ''}`;
        this.label(label, list.x + 8, y + 22, list.w - 130);
        if (g.replay_id && y >= list.y && y + 40 <= list.y + list.h) this.button({ x: list.x + list.w - 118, y, w: 106, h: 39 }, '战报', () => void this.run(async () => {
          const replay = await api<Effect>(`${this.tourPath}/replays/${g.replay_id}`);
          this.logs = [...(replay.lines ?? []), ...(replay.logs ?? [])]; this.show('log');
        }));
      });
    }
    const running = ['running', 'queued'].includes(t.status), pending = t.classic.pending_result;
    const controls: [string, () => Promise<void>, boolean?][] = [];
    if (pending) controls.push(['接受并转沙盒', () => this.participation('accept_result')], ['丢弃赛果重打', () => this.participation('discard_result')]);
    else if (!t.classic.claimed) {
      if (running) controls.push(['暂停模拟', () => this.advance('pause')]);
      else if (t.phase === 'regular') controls.push(['模拟常规赛', () => this.advance('regular')]);
      else if (t.phase === 'playoffs') {
        if (t.current?.room || t.classic.placement == null) controls.push([t.current?.room ? '回到战场' : '我的下一场', () => this.next()]);
        if (this.series) controls.push(['进入选中场次', () => this.next(this.series)], ['模拟选中场次', () => this.advance('game')]);
        if (t.classic.sandbox) controls.push(['模拟余下赛事', () => this.advance('playoffs')]);
      }
      if (t.classic.placement != null && !t.classic.sandbox) controls.push(['领奖并结束参赛', () => this.participation('claim')]);
      if (!t.classic.sandbox) controls.push(['转为沙盒', () => this.participation('sandbox')]);
    } else this.label(`已领取 ${t.classic.prize ?? 0} 金币`, left + 22, 656, 275, P.gold);
    const buttonWidth = Math.min(176, (box.w - 44) / Math.max(1, controls.length) - 9);
    controls.forEach(([label, fn, disabled], i) => this.button({ x: left + 20 + i * (buttonWidth + 9), y: 626, w: buttonWidth, h: 52 }, label,
      () => void this.run(fn), i === 0, disabled || this.busy));
  }

  private renderSeries(rect: Rect, series: Effect[], tournament?: Effect): void {
    this.scrollList(rect, series.length, 46, (i, y) => {
      const s = series[i];
      const a = tournament ? this.team(tournament, s.team_a ?? s.a) : this.source(s.a);
      const b = tournament ? this.team(tournament, s.team_b ?? s.b) : this.source(s.b);
      const label = `${s.stage} · ${s.id}     ${a}  ${s.score.join(' : ')}  ${b}    BO${s.best_of}`;
      if (y >= rect.y && y + 42 <= rect.y + rect.h) this.button({ x: rect.x + 3, y, w: rect.w - 6, h: 40 }, label,
        () => { if (tournament && s.team_a != null && s.team_b != null && s.winner == null && !s.skipped) this.series = s.id; },
        this.series === s.id || s.team_a === 0 || s.team_b === 0);
    });
  }

  private renderBracket(rect: Rect, t: Effect): void {
    const all: Effect[] = t.series;
    const rounds = [...new Set(all.map(s => s.stage))];
    const start = Math.min(this.bracketOffset, Math.max(0, rounds.length - 3));
    const columns = rounds.slice(start, start + 3).map(stage => all.filter(s => s.stage === stage));
    const width = rect.w / 3;
    const height = 60;
    const body = { ...rect, y: rect.y + 44, h: rect.h - 44 };
    const maxRows = Math.max(0, ...columns.map(column => column.length));
    const scroll = Math.max(0, Math.min(this.scroll, maxRows * height - body.h));
    const positions = new Map<string, { x: number; y: number }>();
    columns.forEach((column, i) => column.forEach((s, j) => positions.set(s.id, { x: rect.x + width * i, y: body.y + height * j - scroll })));
    const ctx = this.stage.ctx;
    ctx.save(); ctx.beginPath(); ctx.rect(body.x, body.y, body.w, body.h); ctx.clip();
    for (const column of columns) for (const s of column) {
      const next = positions.get(s.id)!;
      for (const ref of [s.a, s.b]) {
        const match = /^[WL]:(.+)$/.exec(String(ref));
        const from = match ? positions.get(match[1]) : undefined;
        if (!from || from.x >= next.x) continue;
        const gap = from.x + width - 12;
        ctx.strokeStyle = P.borderBright; ctx.lineWidth = 1.5; ctx.beginPath();
        ctx.moveTo(gap - 11, from.y + 25); ctx.lineTo(gap, from.y + 25);
        ctx.lineTo(gap, next.y + 25); ctx.lineTo(next.x + 4, next.y + 25); ctx.stroke();
      }
    }
    columns.forEach((column, i) => column.forEach(s => {
      const pos = positions.get(s.id)!;
      if (pos.y < body.y || pos.y + 52 > body.y + body.h) return;
      const a = this.team(t, s.team_a ?? s.a), b = this.team(t, s.team_b ?? s.b);
      this.button({ x: pos.x + 4, y: pos.y, w: width - 27, h: 51 }, '', () => {
        if (s.team_a != null && s.team_b != null && s.winner == null && !s.skipped) this.series = s.id;
      }, this.series === s.id || s.team_a === 0 || s.team_b === 0);
      this.label(`${s.id} · BO${s.best_of}    ${s.score.join(' : ')}`, pos.x + 13, pos.y + 17, width - 47, P.gold, 13);
      this.label(`${a}  对  ${b}`, pos.x + 13, pos.y + 37, width - 47, P.textMain, 14);
    }));
    ctx.restore();
    columns.forEach((column, i) => this.label(column[0].stage, rect.x + i * width + 66, rect.y + 18, width - 119, P.textSub, 15));
    this.button({ x: rect.x + 4, y: rect.y, w: 53, h: 36 }, '←', () => { this.bracketOffset = start - 1; this.scroll = 0; }, false, start <= 0);
    this.button({ x: rect.x + rect.w - 57, y: rect.y, w: 53, h: 36 }, '→', () => { this.bracketOffset = start + 1; this.scroll = 0; }, false, start + 3 >= rounds.length);
    this.stage.addScrollZone({ ...body, key: 'classic-bracket', contentHeight: maxRows * height, getOffset: () => this.scroll, onScroll: offset => { this.scroll = offset; } });
  }

  private source(source: number | string): string { return typeof source === 'number' ? `${source + 1} 号种子` : String(source).replace(/^W:/, '胜 ').replace(/^L:/, '负 ').replace(/^Q:/, '晋级 '); }

  private renderRoom(left: number, right: number): void {
    const room = this.room;
    if (!room) return;
    const snapshot = this.playback.snapshot ?? room.snapshot;
    const units = snapshot.units, actor = units.find(u => u.uid === snapshot.turn?.uid);
    const selected = units.find(u => u.uid === this.inspected) ?? actor;
    const info = { x: left, y: 66, w: 198, h: 460 }, arena = { x: left + 208, y: 66, w: right - left - 427, h: 460 };
    const orders = { x: right - 209, y: 66, w: 209, h: 460 }, dock = { x: left, y: 536, w: right - left, h: 164 };
    [info, arena, orders, dock].forEach(r => this.panel(r));
    this.label(actor ? `行动 · ${actor.name}` : '行动顺序', info.x + 12, 99, info.w - 24, P.gold);
    if (selected) {
      const c = this.character(selected.serial);
      drawEmblemBadge(this.stage.ctx, info.x + 60, 161, 31, c?.emblem ?? 'star', c?.color ?? P.violet, selected.team === 'Y' ? P.cyan : P.rose);
      this.label(selected.name, info.x + 12, 217, info.w - 24, P.textMain, 20);
      this.label(`HP ${selected.hp}/${selected.hp_max}`, info.x + 12, 245, info.w - 24);
      this.label(`MP ${selected.mp} · SAN ${selected.san}`, info.x + 12, 272, info.w - 24);
      this.label(`主 ${selected.actions?.['主动'] ?? 0} · 附 ${selected.actions?.['附加'] ?? 0}`, info.x + 12, 299, info.w - 24);
      this.label((selected.statuses ?? []).map((s: Effect) => s.auxType ?? s.name).filter(Boolean).join('、') || '无异常状态', info.x + 12, 325, info.w - 24, P.textSub, 13);
      this.button({ x: info.x + 12, y: 351, w: info.w - 24, h: 42 }, '角色百科', () => this.wikiFor(selected.serial), false, !c);
    }
    this.button({ x: info.x + 12, y: 470, w: info.w - 24, h: 43 }, '战斗日志', () => this.show('log'));
    this.drawBoard(arena, { ...room, snapshot });
    this.label('先攻与双方阵容', orders.x + 12, 99, orders.w - 24, P.textMain);
    const base = (snapshot.initiative ?? []).map((e: Effect) => units.find(u => u.uid === (e.baseUserId || e.userId))).filter(Boolean) as Effect[];
    const rows = [...new Map(base.map(u => [u.uid, u])).values()];
    rows.slice(0, 9).forEach((u, i) => this.button({ x: orders.x + 8, y: 111 + i * 38, w: orders.w - 16, h: 34 },
      `${u.team === 'Y' ? '左' : '右'} · ${u.name} ${u.controller === room.me ? '手动' : 'AI'}`, () => { this.inspected = u.uid; }, u.uid === actor?.uid));
    this.button({ x: orders.x + 8, y: 470, w: orders.w - 16, h: 43 }, '操控队伍', () => {
      this.side = room.classic.side;
      this.selected = units.filter(u => u.controller === room.me).map(u => u.uid);
      this.show('control');
    }, false, this.ended || !room.classic.started);
    if (!room.classic.started && !this.ended) { this.renderPreparation(dock, units); return; }
    if (this.ended && !this.playback.blocked) { this.renderResult(dock, room); return; }
    this.renderActions(dock, room, selected, actor);
  }

  private drawBoard(rect: Rect, room: ClassicRoom): void {
    const ctx = this.stage.ctx, map = room.snapshot.map;
    const now = this.playback.time;
    this.boardPoints.clear();
    if (!map?.width || !map?.height) return;
    const cell = Math.min((rect.w - 40) / map.width, (rect.h - 42) / map.height);
    const x0 = rect.x + (rect.w - cell * map.width) / 2, y0 = rect.y + (rect.h - cell * map.height) / 2;
    const bounds = { x: x0, y: y0, w: cell * map.width, h: cell * map.height };
    const center = (coord: string) => {
      const match = /^([A-Z])(\d+)$/.exec(coord);
      if (!match) return null;
      const x = match[1].charCodeAt(0) - 65, y = Number(match[2]) - 1;
      return x < 0 || y < 0 || x >= map.width || y >= map.height ? null : { x: x0 + (x + .5) * cell, y: y0 + (y + .5) * cell };
    };
    ctx.save(); ctx.beginPath(); ctx.rect(bounds.x, bounds.y, bounds.w, bounds.h); ctx.clip();
    const shake = this.vfx.motion.shake(now, this.stage.feedback.settings, this.quality);
    ctx.translate(shake, 0);
    const activeRing = this.ring && ringPage(this.ring.options, this.ring.page).find((_o, i) => i === ringHit(
      ringPoints(this.ring!.x, this.ring!.y, ringPage(this.ring!.options, this.ring!.page).length, this.stage.touchScale), this.ring!.px, this.ring!.py));
    const activeTarget = activeRing?.value?.target;
    const targets = new Set(this.ring?.options.map(o => o.value?.target));
    const zones = (room.snapshot.effects ?? []).flatMap((e: Effect) => {
      const center = e.type === 'zone' ? /^([A-P])(\d+)$/.exec(e.center ?? '') : null;
      return center ? [{ x: center[1].charCodeAt(0) - 65, y: Number(center[2]) - 1, radius: Number(e.radius ?? 0) }] : [];
    });
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
      const coord = String.fromCharCode(65 + x) + (y + 1), px = x0 + x * cell, py = y0 + y * cell;
      const usable = this.cells.includes(coord);
      const zone = zones.some((z: { x: number; y: number; radius: number }) => Math.max(Math.abs(z.x - x), Math.abs(z.y - y)) <= z.radius);
      ctx.fillStyle = usable ? '#235052' : map.obstacles?.[coord] ? '#404866' : zone ? '#453568' : (x + y) % 2 ? '#202944' : '#27324e';
      ctx.fillRect(px, py, cell - 1, cell - 1);
      if (usable) this.stage.addHitRegion({ x: px, y: py, w: cell, h: cell, onTap: () => void this.run(() => this.action({ command: `.a m ${coord}` })) });
    }
    this.vfx.anchors(ctx, room.snapshot, center, cell, now, this.quality);
    const poses = classicPoses(room.snapshot, this.playback.cues, now, this.quality);
    for (const pose of poses) {
      const u = pose.unit;
      if (pose.alpha <= 0) continue;
      const x = x0 + (pose.x + .5) * cell, y = y0 + (pose.y + .5) * cell;
      this.boardPoints.set(u.uid, { x, y });
      const c = this.character(u.serial);
      const border = activeTarget === u.uid ? P.gold : targets.has(u.uid) ? P.emerald : u.team === 'Y' ? P.cyan : P.rose;
      const deform = this.vfx.motion.deformation(u.uid, now, this.quality);
      ctx.save(); ctx.globalAlpha = pose.alpha;
      ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.arc(x, y + cell * .2, cell * .25, 0, Math.PI * 2); ctx.fill();
      ctx.translate(x + deform.x, y + deform.y); ctx.scale(pose.sx * deform.sx, pose.sy * deform.sy);
      drawEmblemBadge(ctx, 0, -2, cell * (u.size === 2 ? .58 : .34), c?.emblem ?? 'star', c?.color ?? P.violet, border, undefined, u.summon);
      ctx.restore();
      const hitSize = cell * (u.size === 2 ? 2 : 1);
      if (this.humanTurn) this.gestureRegion({ x: x - hitSize / 2, y: y - hitSize / 2, w: hitSize, h: hitSize }, `target:${u.uid}`,
        () => this.choices.filter(choice => choice.targets.includes(u.uid)).map(choice => ({ label: choice.name, value: { command: choice.command, target: u.uid } })),
        () => { this.inspected = u.uid; });
      else this.stage.addHitRegion({ x: x - hitSize / 2, y: y - hitSize / 2, w: hitSize, h: hitSize, onTap: () => { this.inspected = u.uid; } });
    }
    this.vfx.motion.render(ctx, center, cell, now, this.stage.feedback.settings, this.quality, true);
    // Tactical labels are always above the shapes and decorative particles.
    for (const pose of poses) {
      if (pose.alpha <= 0) continue;
      const { unit: u } = pose, x = x0 + (pose.x + .5) * cell, y = y0 + (pose.y + .5) * cell;
      ctx.save(); ctx.globalAlpha = pose.alpha;
      const barWidth = cell * (u.size === 2 ? 1.4 : .8), bottom = y + cell * (u.size === 2 ? .57 : .29);
      drawProgressBar(ctx, x - barWidth / 2, bottom, barWidth, 4, pose.lagHp / Math.max(1, u.hp_max), P.bgDeep, P.gold, 2);
      drawProgressBar(ctx, x - barWidth / 2, bottom, barWidth, 4, u.hp / Math.max(1, u.hp_max), 'rgba(0,0,0,0)', u.team === 'Y' ? P.emerald : P.rose, 2);
      if (pose.shield > 0) drawProgressBar(ctx, x - barWidth / 2, bottom + 6, barWidth, 3,
        Math.min(1, pose.shield / Math.max(1, u.hp_max)), P.bgDeep, P.cyan, 1);
      if (u.protected) { ctx.strokeStyle = P.gold; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(x, y, cell * .37, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
      drawClippedText(ctx, u.name, x, y - cell * (u.size === 2 ? .65 : .38), cell * 1.2, P.textMain, '600 10px sans-serif', 'center');
      ctx.restore();
    }
    if (activeTarget) {
      const origin = this.boardPoints.get(this.turn?.uid), tip = this.boardPoints.get(activeTarget);
      if (origin && tip) {
        ctx.strokeStyle = P.gold; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(origin.x, origin.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
      }
    }
    this.vfx.feedback(ctx, this.playback.cues, room.snapshot, center, cell, now, this.quality, bounds);
    ctx.restore();
  }

  private renderPreparation(dock: Rect, units: Effect[]): void {
    this.label('开战设置 · 选择操控的队伍和角色', dock.x + 12, dock.y + 25, dock.w - 24, P.gold);
    this.drawSides(dock.x + 12, dock.y + 37);
    const members = units.filter(u => !u.summon && u.team === this.side);
    members.forEach((u, i) => this.button({ x: dock.x + 12 + 162 * i, y: dock.y + 88, w: 154, h: 44 },
      `${this.selected.includes(u.uid) ? '✓ ' : ''}${u.name}`, () => this.toggleUnit(u.uid), this.selected.includes(u.uid)));
    this.label(notice, dock.x + 13, dock.y + 150, dock.w - 28, P.textSub, 13);
    this.button({ x: dock.x + dock.w - 172, y: dock.y + 86, w: 158, h: 46 }, '确认开战', () => void this.run(() => this.control('start', { side: this.side, units: this.selected })), true, this.busy);
  }

  private drawSides(x: number, y: number): void {
    const registered = this.room?.classic.registered_side;
    const labels: [Side, string][] = [['Y', `左队${registered === 'Y' ? ' · 报名队' : ''}`], ['X', `右队${registered === 'X' ? ' · 报名队' : ''}`], ['spectator', '观战席']];
    labels.forEach(([side, label], i) => this.button({ x: x + i * 139, y, w: 131, h: 41 }, label,
      () => void this.run(() => this.selectSide(side)), this.side === side, this.busy));
  }

  private toggleUnit(uid: string): void { this.selected = this.selected.includes(uid) ? this.selected.filter(id => id !== uid) : [...this.selected, uid]; }

  private renderResult(dock: Rect, room: ClassicRoom): void {
    const result = room.classic.result || room.snapshot.result;
    this.label(`${result?.winner === 'Y' ? '左队' : '右队'}获胜${room.classic.coins_earned ? `  ·  +${room.classic.coins_earned} 金币` : ''}`, dock.x + 15, dock.y + 45, dock.w - 30, P.gold, 26);
    if (room.classic.requires_decision) {
      this.label('检测到本场操控了对手。本场无金币，请确认是否计入赛果。', dock.x + 15, dock.y + 82, dock.w - 30, P.textSub);
      const resolveResult = (op: string) => void this.run(async () => {
        if (!this.tournament) return;
        await this.openTournament(this.tournament.id);
        await this.participation(op);
        if (op === 'discard_result') await this.next();
      });
      this.button({ x: dock.x + 15, y: dock.y + 99, w: 178, h: 49 }, '接受并转沙盒', () => resolveResult('accept_result'), true, this.busy);
      this.button({ x: dock.x + 204, y: dock.y + 99, w: 178, h: 49 }, '丢弃赛果重打', () => resolveResult('discard_result'), false, this.busy);
    }
    this.button({ x: dock.x + dock.w - 188, y: dock.y + 99, w: 168, h: 49 }, this.tournament ? '赛事总览' : '返回编队', () => {
      if (this.tournament) void this.run(() => this.openTournament(this.tournament!.id));
      else this.returnToSetup();
    }, true);
    if (this.tournament && !room.classic.requires_decision) this.button({ x: dock.x + dock.w - 367, y: dock.y + 99, w: 168, h: 49 }, '下一场', () => void this.run(async () => {
      await this.openTournament(this.tournament!.id);
      if (this.tournament?.phase === 'playoffs' && (this.tournament.classic.placement == null || this.tournament.classic.sandbox)) await this.next();
    }), true, this.busy);
  }

  private renderActions(dock: Rect, room: ClassicRoom, selected?: Effect, actor?: Effect): void {
    const x = dock.x + 12, y = dock.y + 43;
    this.label(this.playback.blocked ? '战斗演出中…' : this.humanTurn ? '轻点智能施放 · 按住滑选目标 · 按住角色反向选择技能' : room.snapshot.reaction ? '正在结算反应' : '等待 AI 行动',
      x, dock.y + 23, dock.w - 24, P.textSub, 14);
    const skills: Effect[] = (this.turn?.skills ?? []).filter((s: Effect) => s.index === 0 || /[23]/.test(s.timing));
    const slot = (dock.w - 32) / 6;
    const page = Math.min(this.skillPage, Math.max(0, Math.ceil(skills.length / 5) - 1));
    skills.slice(page * 5, page * 5 + 5).forEach((skill, i) => {
      const rect = { x: x + i * slot, y, w: slot - 8, h: 48 };
      const choice = () => this.choices.find(c => c.command === skill.command);
      const tap = () => {
        const c = choice();
        if (Object.keys(skill.inputs ?? {}).length) {
          this.parameterSkill = skill;
          this.parameters = {};
          this.optionActions = [];
          this.targetRevision = room.revision;
          this.show('targets');
          return;
        }
        if (!c) { this.stage.showToast(this.choicesRevision === room.revision ? '无合法目标' : '正在读取合法目标'); return; }
        if (skill.revive_candidates?.length || skill.effects?.some((e: Effect) => e.type === 8)) {
          this.parameterSkill = null;
          this.targetRevision = room.revision;
          const zoneOnly = skill.effects?.every((e: Effect) => e.type === 8);
          this.optionActions = zoneOnly ? [{ label: `在 ${actor?.coord ?? '当前格'} 展开领域`, action: { command: c.command } }]
            : c.targets.map(target => ({ label: this.targetName(target), action: { command: c.command, target } }));
          if (!this.optionActions.length) this.optionActions = [{ label: '确认施放', action: { command: c.command } }];
          this.show('targets');
        } else void this.run(() => this.action({ command: c.command, target: c.recommended || undefined }));
      };
      const disabled = !this.humanTurn || this.busy || !skill.available;
      this.button(rect, skill.name, tap, false, disabled);
      if (!disabled) this.gestureRegion(rect, `skill:${skill.command}`, () => (choice()?.targets ?? []).map(target => ({
        label: this.targetName(target), value: { command: skill.command, target },
      })), tap);
    });
    if (skills.length > 5) this.button({ x: x + 5 * slot, y, w: slot - 8, h: 48 }, `技能 ${page + 1}/${Math.ceil(skills.length / 5)}`, () => { this.skillPage = (page + 1) % Math.ceil(skills.length / 5); });
    const foot: [string, () => void, boolean][] = [
      ['移动', () => void this.run(async () => { const r = await this.post<Effect>(`/rooms/${room.code}/options`, { revision: room.revision, command: 'move' }); if (this.room?.revision === r.revision) this.cells = r.cells; }), !this.humanTurn],
      ['食用／给予', () => this.show('items'), !this.humanTurn || Boolean(this.turn?.cake_unavailable_reason)],
      ['结束行动', () => void this.run(() => this.action({ command: '.i end' })), !this.humanTurn],
      [room.running ? '暂停' : '继续', () => void this.run(() => this.control(room.running ? 'pause' : 'play')), false],
      [`${room.speed}×`, () => void this.run(() => this.control('speed', { speed: room.speed === 4 ? 1 : room.speed * 2 })), false],
    ];
    const who = selected?.controller === room.me ? selected : actor?.controller === room.me ? actor : this.units().find(u => u.controller === room.me);
    const policy = who?.auto_reaction?.choice ?? 'auto';
    foot.push([`反应 · ${reactionLabels[policy]}`, () => {
      if (!who) return;
      const all: string[] = ['auto', ...who.reaction_choices];
      void this.run(() => this.control('reaction', { uid: who.uid, choice: all[(all.indexOf(policy) + 1) % all.length] }));
    }, !who]);
    foot.forEach(([label, fn, disabled], i) => this.button({ x: x + i * slot, y: y + 58, w: slot - 8, h: 49 }, label, fn, i === 2 || i === 5, disabled || this.busy));
  }

  private targetName(uid: string): string {
    const u = this.units().find(unit => unit.uid === uid);
    if (u) return `${u.name}${u.coord ? ` ${u.coord}` : ''}`;
    const grave = (this.room?.snapshot.graveyard ?? []).find((g: Effect) => g.uid === uid);
    return grave?.name ?? grave?.entry?.name ?? uid;
  }

  private gestureRegion(rect: Rect, key: string, options: () => RingOption<Action>[], tap: () => void): void {
    const revision = this.room?.revision ?? -1;
    const begin = (x: number, y: number) => {
      if (!this.foreground || this.room?.revision !== revision) return;
      if (this.ringKey !== key) { this.ringPage = 0; this.ringKey = key; }
      this.ring = { x, y, px: x, py: y, page: this.ringPage, revision, options: options() };
    };
    this.stage.addHitRegion({ ...rect, onTap: tap, onHold: begin,
      onDragStart: () => begin(rect.x + rect.w / 2, rect.y + rect.h / 2),
      onDragMove: (x, y) => { if (this.ring) { this.ring.px = x; this.ring.py = y; } },
      onDragCancel: () => this.cancelGesture(),
      onDrop: (x, y) => {
        if (!this.ring) return;
        const ring = this.ring;
        this.ring = null;
        const page = ringPage(ring.options, ring.page);
        if (Math.hypot(x - ring.x, y - ring.y) < 25) return;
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
    const width = options.length >= 4 ? 70 : 124;
    points.forEach((p, i) => {
      fillRoundRect(ctx, p.x - width / 2, p.y - 19, width, 38, 12, i === hovered ? P.violetDark : P.bgCard);
      strokeRoundRect(ctx, p.x - width / 2, p.y - 19, width, 38, 12, i === hovered ? P.gold : P.borderBright, 1.5);
      drawClippedText(ctx, options[i].label, p.x, p.y, width - 8, P.textMain, '600 15px sans-serif', 'center', 'middle');
    });
    if (hovered >= 0 && options.length >= 4) {
      const x = Math.max(140, Math.min(1140, r.x));
      const y = Math.max(30, Math.min(690, r.y));
      fillRoundRect(ctx, x - 130, y - 20, 260, 40, 12, P.bgDeep);
      drawClippedText(ctx, options[hovered].label, x, y, 245, P.gold, '700 17px sans-serif', 'center', 'middle');
    }
  }

  private renderOverlay(left: number, right: number): void {
    const ctx = this.stage.ctx;
    this.stage.clearHits();
    ctx.fillStyle = 'rgba(0,0,0,0.72)'; ctx.fillRect(0, 0, 1280, 720);
    const rect = { x: left + 62, y: 55, w: right - left - 124, h: 610 };
    this.panel(rect);
    this.button({ x: rect.x + rect.w - 111, y: 70, w: 94, h: 43 }, '关闭', () => this.show(''));
    const titles = { wiki: '经典角色百科', settings: '季后赛设置', saves: '赛事与存档', log: '战斗记录', items: '食用与给予 · 主动作', targets: '选择目标', control: '操控队伍' };
    if (!this.overlay) return;
    this.label(titles[this.overlay], rect.x + 20, 96, rect.w - 155, P.gold, 22);
    const body = { x: rect.x + 20, y: 125, w: rect.w - 40, h: 514 };
    if (this.overlay === 'wiki') {
      const c = this.character(this.wiki);
      if (!c) return;
      const clean = (s: string) => s.replace(/\[\[([^|\]]+)(?:\|[^\]]+)?\]\]/g, '$1');
      const lines = [c.name + ' · ' + c.role, ...c.traits.map(t => `${t.name}　${t.description}`), c.basic, ...c.passives,
        ...c.skills.flatMap(skill => [`${skill.name} · ${skill.timing}　${skill.cost}　${skill.limits}`, skill.description, ...skill.facts])].filter(Boolean);
      const charWidth = Math.max(20, Math.floor(body.w / 17));
      const wrapped = lines.flatMap(line => clean(line).split('\n').flatMap(part => Array.from({ length: Math.max(1, Math.ceil(part.length / charWidth)) }, (_, i) => part.slice(i * charWidth, (i + 1) * charWidth))));
      this.scrollList(body, wrapped.length, 27, (i, y) => this.label(wrapped[i], body.x + 5, y + 18, body.w - 10, i === 0 ? P.gold : P.textMain, 16));
    } else if (this.overlay === 'settings') this.renderSettings(body);
    else if (this.overlay === 'log') {
      const n = Math.max(12, Math.floor(body.w / 16));
      const rows = this.logs.flatMap(line => line.split('\n').flatMap(part => Array.from({ length: Math.max(1, Math.ceil(part.length / n)) }, (_, i) => part.slice(i * n, (i + 1) * n))));
      this.scrollList(body, rows.length, 24, (i, y) => this.label(rows[i], body.x + 4, y + 18, body.w - 10, P.textSub, 15));
    } else if (this.overlay === 'saves') {
      const rows = [
        ...this.tournaments.map(t => ({ label: `${t.format} 锦标赛 · ${this.team(t, 0)} · ${t.phase === 'regular' ? '常规赛' : t.phase === 'done' ? '已完成' : '季后赛'}`, open: () => this.openTournament(t.id) })),
        ...this.matches.map(m => ({ label: `${m.sandbox ? '沙盒' : '自由对战'} · ${m.params.team_a.map((s: string) => this.name(s)).join('·')} 对 ${m.params.team_b.map((s: string) => this.name(s)).join('·')} · ${m.result ? '已完成' : '继续'}`, open: async () => { this.tournament = null; this.openRoom(await api<ClassicRoom>(`/classic/matches/${m.id}`)); } })),
      ];
      if (!rows.length) this.label('还没有经典对局', body.x, body.y + 36, body.w, P.textSub);
      this.scrollList(body, rows.length, 51, (i, y) => {
        if (y >= body.y && y + 46 <= body.y + body.h) this.button({ x: body.x, y, w: body.w, h: 46 }, rows[i].label, () => void this.run(rows[i].open));
      });
    } else if (this.overlay === 'control') {
      this.drawSides(body.x, body.y);
      const units = this.units().filter(u => u.team === this.side && (!u.summon || u.uid === u.representative));
      units.slice(0, 24).forEach((u, i) => this.button({ x: body.x + (i % 4) * (body.w / 4), y: body.y + 58 + Math.floor(i / 4) * 52,
        w: body.w / 4 - 9, h: 46 }, `${this.selected.includes(u.uid) ? '✓ ' : ''}${u.name}`, () => this.toggleUnit(u.uid), this.selected.includes(u.uid)));
      const switched = this.side !== 'spectator' && this.side !== (this.room?.classic.reward_side || this.room?.classic.registered_side);
      if (switched) this.label('切换操作队伍后，本场无单场金币。正常赛事将在赛后确认如何处理赛果。', body.x, body.y + 429, body.w, P.rose);
      this.button({ x: body.x, y: body.y + 451, w: 214, h: 48 }, '应用控制设置', () => void this.run(async () => {
        await this.control('selection', { side: this.side, units: this.selected }); this.show('');
      }), true, this.busy);
      if (this.tournament && !this.room?.classic.sandbox) this.button({ x: body.x + 225, y: body.y + 451, w: 180, h: 48 }, '转为沙盒', () => void this.run(async () => {
        this.tournament = await api<Effect>(this.tourPath);
        await this.participation('sandbox');
        if (this.room) this.roomState(await getClassicRoom(this.room.code));
        this.show('');
      }), false, this.busy);
    } else {
      const items = (this.turn?.cake_options ?? []).map((item: Effect) => ({ label: `食用 · ${item.item} ×${item.count} · ${item.source === 'shared' ? '队伍库存' : '个人库存'}`,
        action: { command: '.a eat', cake_item: item.item, cake_source: item.source } }));
      const actor = this.units().find(u => u.uid === this.turn?.uid);
      const give = this.units().filter(u => u.team === actor?.team && u.uid !== actor?.uid && u.life_state !== 'defeated').map(u => ({ label: `给予 · ${u.name}`, action: { command: '.a give', target: u.uid } }));
      const rows = this.overlay === 'items' ? [...items, ...give] : this.optionActions;
      const top = this.overlay === 'targets' && this.parameterSkill ? this.renderParameters(body, this.parameterSkill) : 0;
      const list = { ...body, y: body.y + top, h: body.h - top };
      this.scrollList(list, rows.length, 50, (i, y) => {
        if (y >= list.y && y + 44 <= list.y + list.h) this.button({ x: list.x, y, w: list.w, h: 44 }, rows[i].label, () => void this.run(() => this.action(rows[i].action, this.overlay === 'targets' ? this.targetRevision : undefined)));
      });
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
      const seed = await promptInput('赛事种子', '留空使用随机种子', String(this.seeds ?? ''));
      if (seed === null) return;
      if (seed && (!/^\d+$/.test(seed) || Number(seed) >= 2 ** 31)) throw Error('请输入 0–2147483647');
      this.seeds = seed ? Number(seed) : undefined;
    }));
    this.label('赛图预览 · 点击任一场次可设置该轮 BO', body.x, body.y + 169, body.w, P.textSub, 14);
    const list = { x: body.x, y: body.y + 183, w: body.w, h: body.h - 183 };
    this.scrollList(list, this.preview.length, 45, (i, y) => {
      if (y < list.y || y + 40 > list.y + list.h) return;
      const s = this.preview[i];
      this.button({ x: list.x, y, w: list.w, h: 40 }, `${s.stage} · ${s.id}    ${this.source(s.a)} 对 ${this.source(s.b)}    BO${s.best_of}`, () => void this.run(async () => {
        const bo = await promptInput(`${s.stage} · BO`, '输入正奇数，留空恢复默认', String(s.best_of));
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
          const input = await promptInput(labels[key], '留空采用技能默认值', String(value ?? ''));
          if (input === null) return;
          if (input && !/^\d{1,8}$/.test(input)) throw Error('请填写非负整数');
          if (input) this.parameters[key] = Number(input);
          else delete this.parameters[key];
          this.optionActions = [];
        });
      }, value !== undefined);
    });
    this.button({ x: rect.x + fields.length * col, y: rect.y, w: col - 9, h: 45 }, '查找合法目标', () => void this.run(async () => {
      if (this.room?.revision !== this.targetRevision) throw Error('战况已更新，请重新选择技能');
      const params = { ...this.parameters };
      const out = await this.post<{ choices: ClassicChoice[] }>(`/classic/rooms/${this.room.code}/choices`, { revision: this.targetRevision, command: skill.command, params });
      const choice = out.choices[0];
      if (!choice) { this.stage.showToast('该参数组合当前无法使用'); return; }
      this.optionActions = choice.targets.length
        ? choice.targets.map(target => ({ label: this.targetName(target), action: { command: skill.command, target, params } }))
        : [{ label: '确认施放', action: { command: skill.command, params } }];
    }), true, this.busy || this.room?.revision !== this.targetRevision);
    return 56;
  }
}
