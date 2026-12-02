import { Stage } from '../rendering/ui';
import {
  fetchAutoChessCatalog,
  joinRoom,
  type AutoChessAccount,
  type AutoChessCatalog,
  type AutoChessMatchState,
  type AutoChessRuleset,
  type AutoChessRoomState,
} from '../net/autochessApi';
import { ensureCloudInitialized } from '../platform/wechat/transport';
import { LobbyScene } from '../scenes/LobbyScene';
import { RankedScene } from '../scenes/RankedScene';
import { MatchScene } from '../scenes/MatchScene';
import { RoomScene } from '../scenes/RoomScene';
import { ClassicScene, type ClassicSetupMode } from '../scenes/ClassicScene';
import { ClassicMeleeScene } from '../scenes/ClassicMeleeScene';

type ActiveSceneName = 'lobby' | 'ranked' | 'rooms' | 'match' | 'classic' | 'classic_melee';

class MiniGameApp {
  readonly stage: Stage;
  private account: AutoChessAccount | null = null;
  private readonly catalogs = new Map<AutoChessRuleset, AutoChessCatalog>();
  private activeName: ActiveSceneName = 'lobby';
  private foreground = true;
  private shareRoomCode: string | null = null;
  private shareRoomRuleset: AutoChessRuleset = 'standard';
  private shareMeleeRoomCode: string | null = null;
  private meleeReturnTarget: 'lobby' | 'classic' = 'classic';
  private transitionAt = -Infinity;

  private readonly lobby: LobbyScene;
  private readonly ranked: RankedScene;
  private readonly rooms: RoomScene;
  private readonly match: MatchScene;
  private readonly classic: ClassicScene;
  private readonly classicMelee: ClassicMeleeScene;

  constructor() {
    ensureCloudInitialized();
    this.stage = new Stage();

    this.lobby = new LobbyScene({
      stage: this.stage,
      getAccount: () => this.account,
      setAccount: acc => {
        this.account = acc;
      },
      getCatalog: (ruleset = 'standard') => this.catalogs.get(ruleset) ?? null,
      setCatalog: cat => {
        this.catalogs.set(cat.ruleset ?? 'standard', cat);
      },
      openMatch: match => this.switchToMatch(match),
      openRanked: (ruleset, arenaId) => this.switchToRanked(ruleset, arenaId),
      openRooms: (ruleset = 'standard') => this.switchToRooms(undefined, ruleset),
      openClassic: (initialMode?: ClassicSetupMode) => this.switchToClassic(initialMode),
      openClassicMelee: () => this.switchToClassicMelee(undefined, 'lobby'),
    });

    this.ranked = new RankedScene({
      stage: this.stage,
      getAccount: () => this.account,
      setAccount: acc => {
        this.account = acc;
      },
      getCatalog: (ruleset = 'standard') => this.catalogs.get(ruleset) ?? null,
      setCatalog: cat => {
        this.catalogs.set(cat.ruleset ?? 'standard', cat);
      },
      openMatch: match => this.switchToMatch(match),
      backToLobby: () => this.switchToLobby(),
    });

    this.rooms = new RoomScene({
      stage: this.stage,
      getCatalog: (ruleset = 'standard') => this.catalogs.get(ruleset) ?? this.catalogs.get('standard') ?? null,
      backToLobby: () => this.switchToLobby(),
      enterRoomMatch: room => {
        if (room.match) {
          this.switchToMatch(room.match, room);
        }
      },
      setShareRoomCode: (code, ruleset = 'standard') => {
        this.shareRoomCode = code;
        this.shareRoomRuleset = code ? ruleset : 'standard';
      },
    });

    this.match = new MatchScene({
      stage: this.stage,
      getAccount: () => this.account,
      setAccount: acc => {
        this.account = acc;
      },
      getCatalog: (ruleset = 'standard') => this.catalogs.get(ruleset) ?? null,
      setCatalog: cat => {
        this.catalogs.set(cat.ruleset ?? 'standard', cat);
      },
      backToLobby: () => this.switchToLobby(),
    });
    this.classic = new ClassicScene(
      this.stage,
      () => this.switchToLobby(),
      () => this.account?.id ?? null,
      () => this.switchToClassicMelee(undefined, 'classic'),
    );
    this.classicMelee = new ClassicMeleeScene({
      stage: this.stage,
      backToClassic: () => {
        if (this.meleeReturnTarget === 'lobby') this.switchToLobby();
        else this.switchToClassic();
      },
      getBackLabel: () => (this.meleeReturnTarget === 'lobby' ? '← 大厅' : '← 经典'),
      getAccountId: () => this.account?.id ?? null,
      setShareMeleeRoomCode: code => {
        this.shareMeleeRoomCode = code;
      },
    });

    this.setupLifecycle();
    this.setupShare();
    this.lobby.onEnter();

    const launch = wx.getLaunchOptionsSync();
    if (launch.query?.melee_room) {
      void this.tryJoinInviteMeleeRoom(launch.query.melee_room);
    } else if (launch.query?.room) {
      void this.tryJoinInviteRoom(launch.query.room);
    }

    this.startLoop();
  }

  private switchToLobby(): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'lobby';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('lobby');
    this.lobby.onEnter();
  }

  private switchToRanked(ruleset: AutoChessRuleset = 'standard', arenaId?: string): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'ranked';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('lobby');
    this.ranked.onEnter(ruleset, arenaId);
  }

  private switchToRooms(initialCode?: string, ruleset: AutoChessRuleset = 'standard'): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'rooms';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('rooms');
    this.rooms.onEnter(initialCode, ruleset);
    if (!this.catalogs.has(ruleset)) {
      void fetchAutoChessCatalog(ruleset).then(catalog => {
        this.catalogs.set(ruleset, catalog);
      }).catch(() => {});
    }
  }

  private switchToMatch(match: AutoChessMatchState, room?: AutoChessRoomState): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'match';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext(
      match.phase === 'combat' ? 'combat' : match.phase === 'finished' || match.phase === 'round_result' ? 'victory' : 'prep',
    );
    this.match.onEnter(match, room);
    const ruleset = match.ruleset ?? 'standard';
    const rsLabel = ruleset === 'half_hs' ? '觉醒' : '常态';
    const arenaName = match.arena_name || match.arena_preset || '星序竞技场';
    if (match.mode === 'ranked') {
      const rk = ruleset === 'half_hs' ? this.account?.ranked_half_hs?.rank_info : this.account?.ranked?.rank_info;
      this.stage.triggerBattleTransition({
        kind: 'enter_match',
        title: `星序${rsLabel}排位 · 进入战场`,
        subtitle: `${rk ? rk.full_label + ' · ' : ''}8人排位混战 · ${arenaName}`,
        accent: ruleset === 'half_hs' ? '#e07cf9' : '#f4c86a',
        tierId: rk?.tier_id ?? 'bronze',
        divisionLabel: rk?.division_label,
        kingLevel: rk?.king_level,
      });
    } else if (match.mode === 'pve12') {
      this.stage.triggerBattleTransition({
        kind: 'enter_match',
        title: '星界试炼 · 启程',
        subtitle: `12 关单人试炼 · 第 ${match.round_num} 回合 · ${arenaName}`,
        accent: '#5ce1d0',
        emblem: 'meteor',
      });
    } else if (match.mode === 'pvp_room' || room) {
      this.stage.triggerBattleTransition({
        kind: 'enter_match',
        title: ruleset === 'half_hs' ? '觉醒联机 · 战场展开' : '好友联机 · 战场展开',
        subtitle: `${room?.code ? `房间 ${room.code} · ` : ''}${rsLabel}局 · ${arenaName}`,
        accent: ruleset === 'half_hs' ? '#e07cf9' : '#f16c8d',
        emblem: ruleset === 'half_hs' ? 'bloodmoon' : 'portal',
      });
    } else {
      const pCount = match.player_count || match.commanders?.length || 4;
      this.stage.triggerBattleTransition({
        kind: 'enter_match',
        title: `${pCount}人${rsLabel}演习 · 进入战场`,
        subtitle: `${arenaName} · 第 ${match.round_num} 回合`,
        accent: ruleset === 'half_hs' ? '#c084fc' : '#9c86ec',
        emblem: ruleset === 'half_hs' ? 'phoenixleaf' : 'star',
      });
    }
    if (!this.catalogs.has(ruleset)) {
      void fetchAutoChessCatalog(ruleset).then(catalog => {
        this.catalogs.set(ruleset, catalog);
      }).catch(err => {
        if (this.activeName === 'match') this.stage.showToast(err instanceof Error ? err.message : String(err));
      });
    }
  }

  private switchToClassic(initialMode?: ClassicSetupMode): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'classic';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('setup');
    this.classic.onEnter(initialMode);
    const meta =
      initialMode === 'tournament'
        ? { title: '星光锦标赛 · 报名编队', subtitle: '组建参赛小队 · 征战常规赛与多赛制季后赛', accent: '#f4c86a', emblem: 'giant' }
        : initialMode === 'sandbox'
          ? { title: '全角沙盒实验 · 阵容调配', subtitle: '全角色无门槛开放 · 自由试招与机制实验', accent: '#48d68d', emblem: 'quill' }
          : initialMode === 'free'
            ? { title: '经典自由对战 · 集结编队', subtitle: '自由编组星辉与晨曦阵容 · 手动走位择招', accent: '#f59e0b', emblem: 'flame' }
            : { title: '经典战术对决 · 集结编队', subtitle: '选择参战角色 · 开启回合制战术博弈', accent: '#f4c86a', emblem: 'scythe' };
    this.stage.triggerBattleTransition({
      kind: 'roster_entry',
      ...meta,
    });
  }

  private switchToClassicMelee(
    initialLobbyCode?: string,
    returnTarget: 'lobby' | 'classic' = 'classic',
  ): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.meleeReturnTarget = returnTarget;
    this.activeName = 'classic_melee';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('setup');
    this.classicMelee.onEnter(initialLobbyCode);
    this.stage.triggerBattleTransition({
      kind: 'roster_entry',
      title: '多队混战 · 阵营集结',
      subtitle: initialLobbyCode
        ? `正在前往联机混战房 ${initialLobbyCode}`
        : '3 队 / 5 队同屏乱斗 · 单人与 3~5 人联机',
      accent: '#fb7185',
      emblem: 'horn',
    });
  }

  private leaveCurrent(): void {
    this.stage.dismissDialog();
    if (this.activeName === 'lobby') this.lobby.onLeave();
    else if (this.activeName === 'ranked') this.ranked.onLeave();
    else if (this.activeName === 'rooms') this.rooms.onLeave();
    else if (this.activeName === 'match') this.match.onLeave();
    else if (this.activeName === 'classic') this.classic.onLeave();
    else if (this.activeName === 'classic_melee') this.classicMelee.onLeave();
  }

  private async tryJoinInviteMeleeRoom(code: string): Promise<void> {
    try {
      await this.lobby.refreshAll();
      if (!this.account) {
        this.stage.showToast(`收到混战房间邀请 ${code}，请先登录账号`);
        return;
      }
      this.switchToClassicMelee(code, 'lobby');
    } catch (err) {
      this.stage.showToast(err instanceof Error ? err.message : `加入混战房间 ${code} 失败`);
    }
  }

  private async tryJoinInviteRoom(code: string): Promise<void> {
    try {
      await this.lobby.refreshAll();
      if (!this.account) {
        this.stage.showToast(`收到房间邀请 ${code}，请先登录账号`);
        return;
      }
      const room = await joinRoom(code);
      if (room.status === 'playing' && room.match) {
        this.switchToMatch(room.match, room);
      } else {
        this.switchToRooms(code, room.ruleset ?? 'standard');
      }
    } catch (err) {
      this.stage.showToast(err instanceof Error ? err.message : `加入房间 ${code} 失败`);
    }
  }

  private setupLifecycle(): void {
    wx.onWindowResize?.(() => this.stage.resize());
    wx.onShow(res => {
      this.foreground = true; this.stage.feedback.setForeground(true); this.stage.bgm.handleShow();
      this.stage.resize();
      if (this.activeName === 'rooms') this.rooms.setForeground(true);
      if (this.activeName === 'match') this.match.setForeground(true);
      if (this.activeName === 'classic') this.classic.setForeground(true);
      if (this.activeName === 'classic_melee') this.classicMelee.setForeground(true);
      if (res?.query?.melee_room) {
        void this.tryJoinInviteMeleeRoom(res.query.melee_room);
      } else if (res?.query?.room) {
        void this.tryJoinInviteRoom(res.query.room);
      }
    });
    wx.onHide(() => {
      this.foreground = false; this.stage.cancelTouch(); this.stage.feedback.setForeground(false); this.stage.bgm.handleHide();
      if (this.activeName === 'rooms') this.rooms.setForeground(false);
      if (this.activeName === 'match') this.match.setForeground(false);
      if (this.activeName === 'classic') this.classic.setForeground(false);
      if (this.activeName === 'classic_melee') this.classicMelee.setForeground(false);
    });
  }

  private setupShare(): void {
    wx.showShareMenu?.({
      withShareTicket: true,
      menus: ['shareAppMessage', 'shareTimeline'],
    });
    wx.onShareAppMessage?.(() => {
      if (this.shareMeleeRoomCode) {
        return {
          title: `来经典 3/5 队混战开黑！房间码 ${this.shareMeleeRoomCode}`,
          query: `melee_room=${this.shareMeleeRoomCode}`,
        };
      }
      if (this.shareRoomCode) {
        return {
          title: this.shareRoomRuleset === 'half_hs'
            ? `来星序自走棋【觉醒局】开黑！房间码 ${this.shareRoomCode}`
            : `来星序自走棋开黑！房间码 ${this.shareRoomCode}`,
          query: `room=${this.shareRoomCode}`,
        };
      }
      return {
        title: '星序自走棋 — 魔法少女战术对决',
        query: '',
      };
    });
  }

  private startLoop(): void {
    let lastFrame = -Infinity;
    const tick = (time: number) => {
      // Run 60fps during active animations/interactions; ease to 30fps on calm menus/idle prep.
      const minimal = this.stage.feedback.settings.quality === 'minimal';
      const transitioning = !minimal && Date.now() - this.transitionAt < 220;
      const needs60 =
        transitioning ||
        this.stage.needs60 ||
        (this.activeName === 'ranked' && this.ranked.animating) ||
        (this.activeName === 'match' && this.match.animating) ||
        (this.activeName === 'classic' && this.classic.animating) ||
        (this.activeName === 'classic_melee' && this.classicMelee.animating);
      const interval = needs60 ? 0 : 1000 / 30;
      if (!this.foreground || time - lastFrame < interval) { requestAnimationFrame(tick); return; }
      lastFrame = time;
      this.stage.beginFrame();
      if (this.activeName === 'lobby') this.lobby.render();
      else if (this.activeName === 'ranked') this.ranked.render();
      else if (this.activeName === 'rooms') this.rooms.render();
      else if (this.activeName === 'match') this.match.render();
      else if (this.activeName === 'classic') this.classic.render();
      else if (this.activeName === 'classic_melee') this.classicMelee.render();
      // Astral curtain transition on scene switches (skip if a richer battleTransition is active)
      const transElapsed = Date.now() - this.transitionAt;
      if (
        transElapsed >= 0 &&
        transElapsed < 200 &&
        this.stage.feedback.settings.quality !== 'minimal' &&
        !this.stage.battleTransition.active
      ) {
        const ctx = this.stage.ctx;
        const p = transElapsed / 200;
        const ease = 1 - (1 - p) ** 2;
        ctx.save();
        try {
          ctx.globalAlpha = (1 - ease) * 0.52;
          ctx.fillStyle = '#0c1024';
          ctx.fillRect(0, 0, 1280, 720);
          const sweepX = -220 + p * 1720;
          const beam = ctx.createLinearGradient(sweepX - 180, 0, sweepX + 180, 0);
          beam.addColorStop(0, 'rgba(156, 134, 236, 0)');
          beam.addColorStop(0.5, 'rgba(244, 200, 106, 0.22)');
          beam.addColorStop(1, 'rgba(156, 134, 236, 0)');
          ctx.globalAlpha = Math.sin(p * Math.PI) * 0.85;
          ctx.fillStyle = beam;
          ctx.fillRect(Math.max(0, sweepX - 180), 0, 360, 720);
        } finally {
          ctx.restore();
        }
      }
      this.stage.endFrame();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

new MiniGameApp();
