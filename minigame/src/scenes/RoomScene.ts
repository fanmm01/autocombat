import {
  controlRoom,
  createRoom,
  getRoom,
  joinRoom,
  listRooms,
  pollRoom,
  type AutoChessCatalog,
  type AutoChessMatchState,
  type AutoChessRoomState,
  type AutoChessRoomSummary,
} from '../net/autochessApi';
import { LongPoller } from '../net/poller';
import { ApiError } from '../platform/wechat/transport';
import {
  PALETTE,
  Stage,
  drawButton,
  drawClippedText,
  drawGlassPanel,
  drawPill,
  drawWrappedText,
  fillRoundRect,
  strokeRoundRect,
} from '../rendering/ui';
import {
  clamp01,
  drawShimmerSweep,
  easeOutBack,
  easeOutCubic,
  hexToRgba,
  lerp,
} from '../rendering/motionPrimitives';

function isRoomMissingError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 404 || (err.status === 403 && err.message.includes('房间'));
  }
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('联机房间不存在') || msg.includes('请先加入该联机房间');
}

export interface RoomHost {
  stage: Stage;
  getCatalog(): AutoChessCatalog | null;
  backToLobby(): void;
  enterRoomMatch(room: AutoChessRoomState): void;
  setShareRoomCode(code: string | null): void;
}

export class RoomScene {
  private readonly host: RoomHost;
  private rooms: AutoChessRoomSummary[] = [];
  private activeRoom: AutoChessRoomState | null = null;
  private version = -1;
  private poller: LongPoller | null = null;
  private busy = false;
  private listScroll = 0;
  private enterAt = 0;
  private memberReadyAt = new Map<string, number>();
  private lastMemberReady = new Map<string, boolean>();

  constructor(host: RoomHost) {
    this.host = host;
  }

  onEnter(initialCode?: string): void {
    this.host.stage.bgm.setSceneContext('rooms');
    this.activeRoom = null;
    this.version = -1;
    this.enterAt = Date.now();
    this.memberReadyAt.clear();
    this.lastMemberReady.clear();
    this.host.setShareRoomCode(null);
    if (initialCode) {
      void this.handleJoinCode(initialCode);
    } else {
      void this.refreshList();
    }
  }

  onLeave(): void {
    this.stopPoller();
    this.activeRoom = null;
    this.version = -1;
    this.host.setShareRoomCode(null);
  }

  setForeground(active: boolean): void {
    this.poller?.setForeground(active);
  }

  private stopPoller(): void {
    if (this.poller) {
      this.poller.stop();
      this.poller = null;
    }
  }

  private exitRoomLocally(goToLobby: boolean, toastMsg?: string): void {
    this.stopPoller();
    this.activeRoom = null;
    this.version = -1;
    this.host.setShareRoomCode(null);
    if (toastMsg) {
      this.host.stage.showToast(toastMsg);
    }
    if (goToLobby) {
      this.host.backToLobby();
    } else {
      void listRooms()
        .then(rooms => {
          this.rooms = rooms;
        })
        .catch(() => {});
    }
  }

  private startPoller(code: string): void {
    this.stopPoller();
    this.poller = new LongPoller(
      async () => {
        const res = await pollRoom(code, this.version, 8);
        this.version = res.version;
        if (res.changed && res.room) {
          this.applyRoom(res.room);
          if (res.room.status === 'playing' && res.room.match) {
            return 'stop';
          }
          return 'changed';
        }
        return 'timeout';
      },
      err => {
        if (isRoomMissingError(err)) {
          this.exitRoomLocally(false, '联机房间已解散或不存在，已返回房间列表');
        }
      },
    );
    this.poller.start();
  }

  private applyRoom(room: AutoChessRoomState): void {
    const now = Date.now();
    for (const member of room.members) {
      const prev = this.lastMemberReady.get(member.account_id);
      if (prev === false && member.ready) {
        this.memberReadyAt.set(member.account_id, now);
      }
      this.lastMemberReady.set(member.account_id, member.ready);
    }
    this.activeRoom = room;
    this.host.setShareRoomCode(room.code);
    if (room.status === 'playing' && room.match) {
      this.stopPoller();
      this.host.enterRoomMatch(room);
    }
  }

  private async runBusy(fn: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await fn();
    } catch (err) {
      this.host.stage.showToast(err instanceof Error ? err.message : String(err));
    } finally {
      this.busy = false;
    }
  }

  async refreshList(): Promise<void> {
    await this.runBusy(async () => {
      this.rooms = await listRooms();
    });
  }

  async handleCreateRoom(): Promise<void> {
    const arenas = this.host.getCatalog()?.arenas || [];
    const arenaId = arenas[0]?.id || 'autochess_standard';
    await this.runBusy(async () => {
      const room = await createRoom({
        arena_preset: arenaId,
        max_players: 4,
        fill_bots: true,
        prep_duration: 30,
      });
      this.version = -1;
      this.applyRoom(room);
      this.startPoller(room.code);
    });
  }

  async handleJoinCode(codeInput?: string): Promise<void> {
    const code = codeInput || (await this.host.stage.prompt('加入联机房间', '输入 6 位房间码', '', { maxLength: 12 }));
    if (!code) return;
    await this.runBusy(async () => {
      const room = await joinRoom(code);
      this.version = -1;
      this.applyRoom(room);
      if (room.status === 'waiting') {
        this.startPoller(room.code);
      }
    });
  }

  private async handleBackToLobby(): Promise<void> {
    if (!this.activeRoom || this.activeRoom.status !== 'waiting') {
      this.exitRoomLocally(true);
      return;
    }
    if (this.busy) {
      this.exitRoomLocally(true);
      return;
    }
    const code = this.activeRoom.code;
    this.busy = true;
    this.stopPoller();
    try {
      await controlRoom(code, 'leave');
    } catch {
      // Ignore errors so the user is never trapped in a dead waiting room.
    } finally {
      this.busy = false;
      this.exitRoomLocally(true);
    }
  }

  private async handleControl(op: 'ready' | 'config' | 'leave' | 'start', payload: Record<string, unknown> = {}): Promise<void> {
    if (!this.activeRoom) return;
    const code = this.activeRoom.code;
    await this.runBusy(async () => {
      try {
        const res = await controlRoom(code, op, payload);
        if (op === 'leave' || res.disbanded) {
          this.exitRoomLocally(false);
          return;
        }
        if (res.room) {
          this.applyRoom(res.room);
        }
      } catch (err) {
        if (isRoomMissingError(err)) {
          this.exitRoomLocally(false, '联机房间已解散或不存在，已返回房间列表');
          return;
        }
        if (op === 'leave' && err instanceof ApiError && err.status === 0) {
          this.exitRoomLocally(false, '网络异常，已在本地退出房间');
          return;
        }
        throw err;
      }
    });
  }

  render(): void {
    const now = Date.now();
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const padX = Math.max(24, stage.safeLeft);
    const rightX = 1280 - Math.max(24, stage.safeRight);
    const minimal = stage.feedback.settings.quality === 'minimal';
    stage.menuBgmExpanded = true;

    stage.drawMenuBackdrop(ctx, '#4d3ca6');

    const enterT = minimal ? 1 : easeOutCubic((now - this.enterAt) / 220);
    ctx.save();
    try {
      if (enterT < 1) ctx.globalAlpha = enterT;

    // Header
    fillRoundRect(ctx, 0, 0, 1280, 68, 0, 'rgba(18, 23, 44, 0.95)');
    stage.drawTopbarSheen(ctx, 68);
    ctx.fillStyle = 'rgba(104, 124, 186, 0.35)';
    ctx.fillRect(0, 67, 1280, 1);

    drawButton(stage, ctx, { x: padX, y: 14, w: 126, h: 40 }, '← 返回大厅', () => {
      void this.handleBackToLobby();
    }, { fontSize: 18, menuFeedback: true, menuCue: 'menu_tab' });

    const topRight = stage.topbarRightEdge;
    drawClippedText(
      ctx,
      this.activeRoom ? `联机候战室 · ${this.activeRoom.name}` : '好友联机房间大厅',
      padX + 144,
      34,
      Math.max(180, topRight - (padX + 144) - (this.activeRoom ? 12 : 318)),
      PALETTE.textMain,
      '700 24px "PingFang SC", sans-serif',
    );

    if (!this.activeRoom) {
      drawButton(stage, ctx, { x: topRight - 302, y: 14, w: 146, h: 40 }, '房间码加入', () => {
        void this.handleJoinCode();
      }, { fontSize: 18, disabled: this.busy, menuFeedback: true, menuCue: 'menu_open' });
      drawButton(stage, ctx, { x: topRight - 148, y: 14, w: 148, h: 40 }, '+ 创建房间', () => {
        void this.handleCreateRoom();
      }, { fontSize: 18, bg: PALETTE.violetDark, border: '#b39eff', disabled: this.busy, menuFeedback: true, menuCue: 'menu_tab' });

      this.renderRoomList(padX, 86, rightX - padX, 588);
    } else {
      this.renderWaitingRoom(padX, 86, rightX - padX, 588, this.activeRoom, now);
    }
    } finally {
      ctx.restore();
    }
  }

  private renderRoomList(x: number, y: number, w: number, h: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;

    drawGlassPanel(ctx, { x, y, w, h }, { radius: 14 });
    drawClippedText(ctx, `开放与已加入房间 (${this.rooms.length})`, x + 22, y + 30, 420, PALETTE.textMain, '700 21px "PingFang SC", sans-serif');
    drawButton(stage, ctx, { x: x + w - 112, y: y + 12, w: 92, h: 36 }, '刷新', () => {
      void this.refreshList();
    }, { fontSize: 17, disabled: this.busy });

    const listRect = { x: x + 18, y: y + 60, w: w - 36, h: h - 76 };
    const rowH = 88;
    stage.addScrollZone({
      ...listRect,
      key: 'rooms-scroll',
      contentHeight: this.rooms.length * (rowH + 10),
      getOffset: () => this.listScroll,
      onScroll: v => { this.listScroll = v; },
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
    ctx.clip();

    if (this.rooms.length === 0) {
      drawClippedText(ctx, '当前没有等待中的联机房间，点击右上角「+ 创建房间」即可开房邀请好友！', listRect.x + listRect.w / 2, listRect.y + 120, listRect.w - 40, PALETTE.textMuted, '20px "PingFang SC", sans-serif', 'center', 'middle');
    } else {
      this.rooms.forEach((rm, idx) => {
        const ry = listRect.y + idx * (rowH + 10) - this.listScroll;
        if (ry + rowH < listRect.y || ry > listRect.y + listRect.h) return;
        fillRoundRect(ctx, listRect.x, ry, listRect.w, rowH, 10, PALETTE.bgCard);
        strokeRoundRect(ctx, listRect.x, ry, listRect.w, rowH, 10, PALETTE.border, 1);

        drawPill(ctx, listRect.x + 16, ry + 27, 100, 34, 'rgba(156,134,236,0.18)', PALETTE.violet, rm.code, PALETTE.violet, 17);
        drawClippedText(ctx, rm.name, listRect.x + 132, ry + 29, 440, PALETTE.textMain, '700 20px "PingFang SC", sans-serif');
        drawClippedText(
          ctx,
          `房主 ${rm.host_name || '未知'} · ${rm.member_count}/${rm.max_players} 人 · 备战 ${rm.prep_duration}s · ${rm.fill_bots ? 'AI补位' : '纯玩家'}`,
          listRect.x + 132,
          ry + 60,
          listRect.w - 300,
          PALETTE.textSub,
          '17px "PingFang SC", sans-serif',
        );

        const roomUnavailable = !rm.is_member && (rm.member_count >= rm.max_players || rm.status !== 'waiting');
        const btnLabel = rm.is_member
          ? '进入房间'
          : rm.status !== 'waiting'
            ? '对局中'
            : rm.member_count >= rm.max_players
              ? '已满员'
              : '加入房间';
        drawButton(stage, ctx, { x: listRect.x + listRect.w - 144, y: ry + 23, w: 126, h: 42 }, btnLabel, () => {
          void this.handleJoinCode(rm.code);
        }, { fontSize: 18, bg: PALETTE.violetDark, border: '#b39eff', disabled: this.busy || roomUnavailable });
      });
    }
    ctx.restore();
  }

  private renderWaitingRoom(x: number, y: number, w: number, h: number, room: AutoChessRoomState, now: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const quality = stage.feedback.settings.quality;
    const minimal = quality === 'minimal';
    const pulse = minimal ? 0.5 : 0.5 + 0.5 * Math.sin(now / 320);
    const leftW = Math.round(w * 0.60);
    const rightX = x + leftW + 18;
    const rightW = w - leftW - 18;

    // Left: Members
    drawGlassPanel(ctx, { x, y, w: leftW, h }, { radius: 14 });
    drawClippedText(ctx, `房间成员 (${room.members.length}/${room.max_players})`, x + 22, y + 30, 340, PALETTE.textMain, '700 22px "PingFang SC", sans-serif');
    drawPill(ctx, x + leftW - 164, y + 13, 144, 34, 'rgba(244,200,106,0.14)', PALETTE.gold, `房间码 ${room.code}`, PALETTE.gold, 17);

    room.members.forEach((m, idx) => {
      const my = y + 66 + idx * 88;
      const readyAt = this.memberReadyAt.get(m.account_id) ?? -Infinity;
      const readyT = !minimal && now - readyAt < 650 ? clamp01((now - readyAt) / 650) : 1;

      fillRoundRect(ctx, x + 20, my, leftW - 40, 76, 10, m.ready ? 'rgba(26, 42, 58, 0.94)' : 'rgba(28, 35, 62, 0.9)');
      strokeRoundRect(
        ctx,
        x + 20,
        my,
        leftW - 40,
        76,
        10,
        m.ready ? hexToRgba(PALETTE.emerald, 0.65 + pulse * 0.3) : PALETTE.border,
        m.ready ? 1.5 : 1.2,
      );
      if (readyT < 1) {
        drawShimmerSweep(ctx, x + 20, my, leftW - 40, 76, 10, readyT, '#7cf7b8', 0.36);
      }
      drawClippedText(
        ctx,
        `${m.display_name}${m.is_host ? ' [房主]' : ''}`,
        x + 38,
        my + 26,
        leftW - 210,
        PALETTE.textMain,
        '700 20px "PingFang SC", sans-serif',
      );
      drawClippedText(ctx, `@${m.username}`, x + 38, my + 54, leftW - 210, PALETTE.textMuted, '16px sans-serif');
      ctx.save();
      if (readyT < 0.45) {
        const s = lerp(0.82, 1.08, easeOutBack(readyT / 0.45));
        const px = x + leftW - 94;
        const py = my + 38;
        ctx.translate(px, py);
        ctx.scale(s, s);
        ctx.translate(-px, -py);
      }
      drawPill(
        ctx,
        x + leftW - 148,
        my + 22,
        112,
        32,
        m.ready ? 'rgba(72,214,141,0.18)' : 'rgba(115,126,166,0.18)',
        m.ready ? PALETTE.emerald : PALETTE.textMuted,
        m.is_host ? '房主就绪' : m.ready ? '已准备' : '未准备',
        m.ready ? PALETTE.emerald : PALETTE.textSub,
        16,
      );
      ctx.restore();
    });

    // Right: Room Config & Controls
    drawGlassPanel(ctx, { x: rightX, y, w: rightW, h }, { radius: 14 });
    drawClippedText(ctx, '房间规则与邀战', rightX + 22, y + 30, rightW - 44, PALETTE.textMain, '700 22px "PingFang SC", sans-serif');

    const arenas = this.host.getCatalog()?.arenas || [];
    const arenaName = arenas.find(a => a.id === room.arena_preset)?.name || room.arena_preset;
    drawWrappedText(
      ctx,
      `棋盘：${arenaName}\n人数上限：${room.max_players} 人\nAI 补位：${room.fill_bots ? '开启（自动补足 4 人）' : '关闭'}\n备战时长：${room.prep_duration} 秒`,
      rightX + 22,
      y + 62,
      rightW - 44,
      32,
      PALETTE.textSub,
      '18px "PingFang SC", sans-serif',
      5,
    );

    if (room.is_host) {
      drawButton(stage, ctx, { x: rightX + 22, y: y + 216, w: (rightW - 54) / 2, h: 42 }, room.fill_bots ? 'AI 补位：开' : 'AI 补位：关', () => {
        void this.handleControl('config', { fill_bots: !room.fill_bots });
      }, { fontSize: 17, disabled: this.busy });

      drawButton(stage, ctx, { x: rightX + 32 + (rightW - 54) / 2, y: y + 216, w: (rightW - 54) / 2, h: 42 }, `备战 ${room.prep_duration}s`, () => {
        const nextDur = room.prep_duration >= 60 ? 20 : room.prep_duration + 15;
        void this.handleControl('config', { prep_duration: nextDur });
      }, { fontSize: 17, disabled: this.busy });

      drawButton(stage, ctx, { x: rightX + 22, y: y + 270, w: rightW - 44, h: 42 }, '切换棋盘预设', () => {
        if (arenas.length > 1) {
          const idx = arenas.findIndex(a => a.id === room.arena_preset);
          const next = arenas[(idx + 1) % arenas.length].id;
          void this.handleControl('config', { arena_preset: next });
        }
      }, { fontSize: 17, disabled: this.busy || arenas.length <= 1 });
    }

    drawButton(stage, ctx, { x: rightX + 22, y: y + h - 196, w: rightW - 44, h: 46 }, '分享给微信好友 (直达本房)', () => {
      if (wx.shareAppMessage) {
        wx.shareAppMessage({
          title: `来星序自走棋开黑！房间码 ${room.code}`,
          query: `room=${room.code}`,
        });
      } else {
        this.host.stage.showToast(`请点击右上角「···」转发，房间码：${room.code}`);
      }
    }, { bg: '#1b5e47', border: PALETTE.emerald, fontSize: 18 });

    if (room.is_host) {
      const nonHostUnready = room.members.filter(m => !m.is_host && !m.ready);
      const needMorePlayers = !room.fill_bots && room.members.length < 2;
      const canStart = room.is_host && !needMorePlayers && nonHostUnready.length === 0;
      if (canStart && !minimal) {
        ctx.save();
        strokeRoundRect(ctx, rightX + 20, y + h - 138, rightW - 40, 56, 12, hexToRgba(PALETTE.gold, 0.25 + pulse * 0.4), 2.2);
        ctx.restore();
      }
      drawButton(stage, ctx, { x: rightX + 22, y: y + h - 136, w: rightW - 44, h: 52 }, '开始多人对局', () => {
        void this.handleControl('start');
      }, {
        bg: PALETTE.violetDark,
        border: PALETTE.gold,
        fontSize: 20,
        disabled: this.busy || !canStart,
        sublabel: !canStart
          ? needMorePlayers
            ? '至少需 2 名玩家'
            : `等待 ${nonHostUnready.length} 人准备`
          : undefined,
      });
    } else {
      const me = room.members.find(m => m.account_id === room.my_account_id);
      const isReady = Boolean(me?.ready);
      drawButton(stage, ctx, { x: rightX + 22, y: y + h - 136, w: rightW - 44, h: 52 }, isReady ? '取消准备' : '准备就绪', () => {
        void this.handleControl('ready', { ready: !isReady });
      }, {
        bg: isReady ? '#2d375c' : '#1b5e47',
        border: isReady ? PALETTE.borderBright : PALETTE.emerald,
        fontSize: 20,
        disabled: this.busy,
      });
    }

    drawButton(stage, ctx, { x: rightX + 22, y: y + h - 70, w: rightW - 44, h: 44 }, '离开房间', () => {
      void this.handleControl('leave');
    }, { border: PALETTE.rose, color: PALETTE.rose, fontSize: 18, disabled: this.busy });

    void getRoom;
    void (null as AutoChessMatchState | null);
  }
}
