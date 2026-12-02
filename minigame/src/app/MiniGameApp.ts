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
import { MatchScene } from '../scenes/MatchScene';
import { RoomScene } from '../scenes/RoomScene';
import { ClassicScene, type ClassicSetupMode } from '../scenes/ClassicScene';
import { ClassicMeleeScene } from '../scenes/ClassicMeleeScene';

type ActiveSceneName = 'lobby' | 'rooms' | 'match' | 'classic' | 'classic_melee';

class MiniGameApp {
  readonly stage: Stage;
  private account: AutoChessAccount | null = null;
  private readonly catalogs = new Map<AutoChessRuleset, AutoChessCatalog>();
  private activeName: ActiveSceneName = 'lobby';
  private foreground = true;
  private shareRoomCode: string | null = null;
  private shareMeleeRoomCode: string | null = null;
  private transitionAt = -Infinity;

  private readonly lobby: LobbyScene;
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
      openRooms: () => this.switchToRooms(),
      openClassic: (initialMode?: ClassicSetupMode) => {
        this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
        this.leaveCurrent();
        this.activeName = 'classic';
        this.transitionAt = Date.now();
        this.stage.bgm.setSceneContext('setup');
        this.classic.onEnter(initialMode);
      },
    });

    this.rooms = new RoomScene({
      stage: this.stage,
      getCatalog: () => this.catalogs.get('standard') ?? null,
      backToLobby: () => this.switchToLobby(),
      enterRoomMatch: room => {
        if (room.match) {
          this.switchToMatch(room.match, room);
        }
      },
      setShareRoomCode: code => {
        this.shareRoomCode = code;
      },
    });

    this.match = new MatchScene({
      stage: this.stage,
      getAccount: () => this.account,
      setAccount: acc => {
        this.account = acc;
      },
      getCatalog: (ruleset = 'standard') => this.catalogs.get(ruleset) ?? null,
      backToLobby: () => this.switchToLobby(),
    });
    this.classic = new ClassicScene(
      this.stage,
      () => this.switchToLobby(),
      () => this.account?.id ?? null,
      () => this.switchToClassicMelee(),
    );
    this.classicMelee = new ClassicMeleeScene({
      stage: this.stage,
      backToClassic: () => this.switchToClassic(),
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

  private switchToRooms(initialCode?: string): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'rooms';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('rooms');
    this.rooms.onEnter(initialCode);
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
    if (!this.catalogs.has(ruleset)) {
      void fetchAutoChessCatalog(ruleset).then(catalog => {
        this.catalogs.set(ruleset, catalog);
      }).catch(err => {
        if (this.activeName === 'match') this.stage.showToast(err instanceof Error ? err.message : String(err));
      });
    }
  }

  private switchToClassic(): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'classic';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('setup');
    this.classic.onEnter();
  }

  private switchToClassicMelee(initialLobbyCode?: string): void {
    this.stage.cancelTouch(); this.stage.feedback.mixer.stop();
    this.leaveCurrent();
    this.activeName = 'classic_melee';
    this.transitionAt = Date.now();
    this.stage.bgm.setSceneContext('setup');
    this.classicMelee.onEnter(initialLobbyCode);
  }

  private leaveCurrent(): void {
    this.stage.dismissDialog();
    if (this.activeName === 'lobby') this.lobby.onLeave();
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
      this.switchToClassicMelee(code);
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
        this.switchToRooms(code);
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
          title: `来星序自走棋开黑！房间码 ${this.shareRoomCode}`,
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
        (this.activeName === 'match' && this.match.animating) ||
        (this.activeName === 'classic' && this.classic.animating) ||
        (this.activeName === 'classic_melee' && this.classicMelee.animating);
      const interval = needs60 ? 0 : 1000 / 30;
      if (!this.foreground || time - lastFrame < interval) { requestAnimationFrame(tick); return; }
      lastFrame = time;
      this.stage.beginFrame();
      if (this.activeName === 'lobby') this.lobby.render();
      else if (this.activeName === 'rooms') this.rooms.render();
      else if (this.activeName === 'match') this.match.render();
      else if (this.activeName === 'classic') this.classic.render();
      else if (this.activeName === 'classic_melee') this.classicMelee.render();
      // Astral curtain transition on scene switches (200ms, zero allocations)
      const transElapsed = Date.now() - this.transitionAt;
      if (transElapsed >= 0 && transElapsed < 200 && this.stage.feedback.settings.quality !== 'minimal') {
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
