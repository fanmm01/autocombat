import {
  bindWeChatAccount,
  createAutoChessMatch,
  createRankedMatch,
  deleteAutoChessMatch,
  ensureSession,
  fetchAutoChessCatalog,
  fetchRankedLeaderboard,
  getAuthMe,
  getAutoChessMatch,
  listAutoChessMatches,
  loginAccount,
  loginWithWeChat,
  logoutAccount,
  registerAccount,
  type AutoChessAccount,
  type AutoChessArenaPreset,
  type AutoChessCatalog,
  type AutoChessLeaderboardResponse,
  type AutoChessMatchState,
  type AutoChessMatchSummary,
  type AutoChessRuleset,
} from '../net/autochessApi';
import { getSavedPlayerName, setSavedPlayerName } from '../platform/wechat/transport';
import {
  PALETTE,
  Stage,
  confirmAction,
  drawButton,
  drawClippedText,
  drawInteractiveCard,
  drawPill,
  drawWrappedText,
  fillRoundRect,
  promptInput,
  strokeRoundRect,
  tierColor,
} from '../rendering/ui';
import { clamp01, easeOutCubic } from '../rendering/motionPrimitives';
import { WikiModal } from '../components/wikiModal';

export interface LobbyHost {
  stage: Stage;
  getAccount(): AutoChessAccount | null;
  setAccount(acc: AutoChessAccount | null): void;
  getCatalog(ruleset?: AutoChessRuleset): AutoChessCatalog | null;
  setCatalog(cat: AutoChessCatalog): void;
  openMatch(match: AutoChessMatchState): void;
  openRooms(): void;
  openClassic?(): void;
}

type ModalState = 'none' | 'auth' | 'leaderboard';

export class LobbyScene {
  private readonly host: LobbyHost;
  private connected = false;
  private loading = true;
  private busy = false;
  private statusText = '正在连接星序云端引擎…';
  private matches: AutoChessMatchSummary[] = [];
  private ruleset: AutoChessRuleset = 'standard';
  private selectedArena = 'autochess_standard';
  private modal: ModalState = 'none';
  private leaderboard: AutoChessLeaderboardResponse | null = null;
  private lbTier = 'all';
  private lbScroll = 0;
  private matchScroll = 0;
  private enterAt = 0;
  private readonly wikiModal = new WikiModal();

  constructor(host: LobbyHost) {
    this.host = host;
  }

  onEnter(): void {
    this.enterAt = Date.now();
    this.host.stage.pulseMenuMotion(250);
    this.host.stage.bgm.setSceneContext('lobby');
    void this.refreshAll();
  }

  onLeave(): void {
    this.modal = 'none';
    this.wikiModal.close();
  }

  async refreshAll(): Promise<void> {
    this.loading = true;
    try {
      const name = getSavedPlayerName();
      await ensureSession(name);
      this.connected = true;
      const ruleset = this.ruleset;
      const [cat, auth, savedMatches] = await Promise.all([
        this.host.getCatalog(ruleset) ?? fetchAutoChessCatalog(ruleset),
        getAuthMe().catch(() => ({ authenticated: false, account: null })),
        listAutoChessMatches(name).catch(() => []),
      ]);
      this.host.setCatalog(cat);
      if (cat.arenas.length > 0 && !cat.arenas.some(a => a.id === this.selectedArena)) {
        this.selectedArena = cat.arenas[0].id;
      }
      this.host.setAccount(auth.authenticated ? auth.account : null);
      this.matches = savedMatches;
      this.statusText = '星序引擎已就绪';
    } catch (err) {
      this.connected = false;
      this.statusText = err instanceof Error ? err.message : '连接引擎失败';
    } finally {
      this.loading = false;
    }
  }

  private selectRuleset(ruleset: AutoChessRuleset): void {
    if (ruleset === this.ruleset || this.busy || this.loading) return;
    void this.runBusy(async () => {
      if (!this.host.getCatalog(ruleset)) {
        this.host.setCatalog(await fetchAutoChessCatalog(ruleset));
      }
      this.ruleset = ruleset;
      this.leaderboard = null;
      this.wikiModal.close();
    });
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

  private currentArena(): AutoChessArenaPreset | null {
    const arenas = this.host.getCatalog(this.ruleset)?.arenas || [];
    return arenas.find(a => a.id === this.selectedArena) || arenas[0] || null;
  }

  private cycleArena(): void {
    const arenas = this.host.getCatalog(this.ruleset)?.arenas || [];
    if (arenas.length <= 1) return;
    const idx = arenas.findIndex(a => a.id === this.selectedArena);
    this.selectedArena = arenas[(idx + 1) % arenas.length].id;
  }

  private async startMatch(mode: 'pve12' | 'lobby4' | 'ranked'): Promise<void> {
    await this.runBusy(async () => {
      if (mode === 'ranked') {
        if (!this.host.getAccount()) {
          this.modal = 'auth';
          this.host.stage.showToast('请先微信一键登录或登录账号再参加排位赛');
          return;
        }
        const res = await createRankedMatch({ arena_preset: this.selectedArena, ruleset: this.ruleset });
        if (res.resumed) {
          this.host.stage.showToast('已为你恢复进行中的 8 人排位赛');
        }
        this.host.openMatch(res.match);
        return;
      }
      const acc = this.host.getAccount();
      const playerName = acc?.display_name || getSavedPlayerName();
      const match = await createAutoChessMatch({
        mode,
        ruleset: this.ruleset,
        arena_preset: this.selectedArena,
        player_name: playerName,
      });
      this.host.openMatch(match);
    });
  }

  private async handleWeChatLogin(): Promise<void> {
    await this.runBusy(async () => {
      const res = await loginWithWeChat();
      if (res.authenticated && res.account) {
        this.host.setAccount(res.account);
        setSavedPlayerName(res.account.display_name);
        this.matches = await listAutoChessMatches(res.account.display_name).catch(() => []);
        this.host.stage.showToast(res.created ? '已通过微信创建星序棋手账号' : '微信登录成功');
        this.modal = 'none';
      }
    });
  }

  private async handlePasswordLogin(isRegister: boolean, isBind: boolean): Promise<void> {
    const username = await promptInput(
      isBind ? '绑定已有账号 - 用户名' : isRegister ? '注册账号 - 用户名' : '账号登录 - 用户名',
      '3-20 位字母/数字/中文',
    );
    if (!username) return;
    const password = await promptInput('请输入密码', '至少 6 位字符');
    if (!password) return;

    await this.runBusy(async () => {
      let res;
      if (isBind) {
        res = await bindWeChatAccount({ username, password });
        this.host.stage.showToast('已成功将当前微信绑定到原有账号');
      } else if (isRegister) {
        const displayName = await promptInput('设置游戏昵称（可选）', '留空则默认用户名', username);
        res = await registerAccount({ username, password, display_name: displayName || undefined });
        this.host.stage.showToast('注册并登录成功');
      } else {
        res = await loginAccount({ username, password });
        this.host.stage.showToast('登录成功');
      }
      if (res.authenticated && res.account) {
        this.host.setAccount(res.account);
        setSavedPlayerName(res.account.display_name);
        this.matches = await listAutoChessMatches(res.account.display_name).catch(() => []);
        this.modal = 'none';
      }
    });
  }

  private async loadLeaderboard(tier = this.lbTier): Promise<void> {
    this.lbTier = tier;
    this.lbScroll = 0;
    this.modal = 'leaderboard';
    await this.runBusy(async () => {
      this.leaderboard = await fetchRankedLeaderboard(tier, 50, this.ruleset);
    });
  }

  render(): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();
    const halfHs = this.ruleset === 'half_hs';
    const ranked = halfHs ? acc?.ranked_half_hs : acc?.ranked;
    const padX = Math.max(24, stage.safeLeft);
    const rightX = 1280 - Math.max(24, stage.safeRight);
    const now = Date.now();
    const minimal = stage.feedback.settings.quality === 'minimal';
    stage.menuBgmExpanded = true;

    // Astral starlight backdrop (30fps ambient, zero allocations)
    stage.drawMenuBackdrop(ctx, '#5844b4');

    // Top bar
    fillRoundRect(ctx, 0, 0, 1280, 68, 0, 'rgba(19, 24, 46, 0.94)');
    stage.drawTopbarSheen(ctx, 68);
    ctx.fillStyle = PALETTE.border;
    ctx.fillRect(0, 67, 1280, 1);

    stage.drawLogo(ctx, padX, 13, 42);
    drawClippedText(ctx, '星序自走棋', padX + 54, 24, 176, PALETTE.textMain, '700 23px "PingFang SC", sans-serif');
    drawClippedText(ctx, 'STARLIGHT AUTO-CHESS', padX + 54, 49, 176, PALETTE.textMuted, '600 14px sans-serif');

    // Connection pill
    drawPill(
      ctx,
      padX + 226,
      18,
      148,
      32,
      this.connected ? 'rgba(72, 214, 141, 0.14)' : 'rgba(241, 108, 141, 0.16)',
      this.connected ? PALETTE.emerald : PALETTE.rose,
      this.connected ? '● 引擎已连接' : '○ 未连接后端',
      this.connected ? PALETTE.emerald : PALETTE.rose,
      15,
    );

    // Right actions (anchored clear of WeChat capsule + "更多游戏" floating pill)
    let rx = stage.topbarRightEdge;
    rx -= 98;
    drawButton(stage, ctx, { x: rx, y: 14, w: 98, h: 40 }, '百科图鉴', () => {
      this.modal = 'none';
      this.wikiModal.open('units');
    }, { fontSize: 17, menuFeedback: true, menuCue: 'menu_open' });

    rx -= 106;
    drawButton(stage, ctx, { x: rx, y: 14, w: 98, h: 40 }, '故事阅读', () => {
      this.modal = 'none';
      this.wikiModal.open('stories');
    }, { fontSize: 17, border: PALETTE.cyan, color: PALETTE.cyan, menuFeedback: true, menuCue: 'menu_open' });

    rx -= 94;
    drawButton(stage, ctx, { x: rx, y: 14, w: 86, h: 40 }, '排行榜', () => {
      void this.loadLeaderboard('all');
    }, { fontSize: 17, border: PALETTE.goldSoft, color: PALETTE.gold, disabled: !this.connected || this.busy, menuFeedback: true, menuCue: 'menu_open' });

    rx -= 160;
    const accLabel = acc ? `${acc.display_name}${acc.wx_bound ? ' [微信]' : ''}` : '登录 / 绑定';
    drawButton(stage, ctx, { x: rx, y: 14, w: 152, h: 40 }, accLabel, () => {
      this.modal = 'auth';
    }, {
      fontSize: 17,
      bg: acc ? '#20294c' : PALETTE.violetDark,
      border: acc ? PALETTE.violet : '#a995ff',
      disabled: !this.connected || this.busy,
      menuFeedback: true,
      menuCue: 'menu_open',
    });

    if (ranked) {
      rx -= 170;
      const rk = ranked.rank_info;
      if (rx > padX + 378) {
        drawButton(stage, ctx, { x: rx, y: 14, w: 162, h: 40 }, `${rk.full_label} · ${ranked.coins}币`, () => {
          void this.loadLeaderboard('all');
        }, {
          fontSize: 16,
          bg: '#1c223b',
          border: tierColor(rk.tier_id),
          color: tierColor(rk.tier_id),
          menuFeedback: true,
          menuCue: 'menu_open',
        });
      }
    }

    // Left Column: Mode Cards + Arena Selector
    const leftW = 736;
    const colY = 82;

    // Arena bar
    const arena = this.currentArena();
    fillRoundRect(ctx, padX, colY, leftW, 64, 12, PALETTE.bgPanel);
    strokeRoundRect(ctx, padX, colY, leftW, 64, 12, PALETTE.border, 1.2);
    drawClippedText(ctx, `战场棋盘：${arena ? arena.name : this.selectedArena}`, padX + 18, colY + 21, 350, PALETTE.textMain, '700 20px "PingFang SC", sans-serif');
    drawClippedText(ctx, arena?.description || this.statusText, padX + 18, colY + 46, 350, PALETTE.textSub, '16px "PingFang SC", sans-serif');
    const tabX = stage.stepTabIndicator('lobby-ruleset', halfHs ? padX + leftW - 252 : padX + leftW - 356);
    fillRoundRect(ctx, tabX, colY + 12, 96, 40, 10, 'rgba(107, 83, 196, 0.32)');
    drawButton(stage, ctx, { x: padX + leftW - 356, y: colY + 12, w: 96, h: 40 }, '标准', () => this.selectRuleset('standard'), {
      fontSize: 17, bg: halfHs ? PALETTE.bgPanel : PALETTE.violetDark, disabled: this.busy || this.loading, menuFeedback: true, menuCue: 'menu_tab', active: !halfHs,
    });
    drawButton(stage, ctx, { x: padX + leftW - 252, y: colY + 12, w: 96, h: 40 }, '半变身', () => this.selectRuleset('half_hs'), {
      fontSize: 17, bg: halfHs ? PALETTE.violetDark : PALETTE.bgPanel, disabled: this.busy || this.loading, menuFeedback: true, menuCue: 'menu_tab', active: halfHs,
    });
    drawButton(stage, ctx, { x: padX + leftW - 146, y: colY + 12, w: 132, h: 40 }, '切换棋盘', () => this.cycleArena(), {
      fontSize: 17,
      disabled: (this.host.getCatalog(this.ruleset)?.arenas.length || 0) <= 1,
      menuFeedback: true,
      menuCue: 'menu_tab',
    });

    // 2x2 Mode Grid
    const cardW = (leftW - 16) / 2;
    const cardH = 202;
    const cardTop = colY + 76;
    const modes: Array<{
      title: string;
      en: string;
      desc: string;
      badge: string;
      color: string;
      onTap: () => void;
    }> = [
      {
        title: 'PvE 星界试炼（12 关）',
        en: 'PVE 12 WAVES',
        desc: '单人迎战 12 波递增星序幻象阵容，每波可调试羁绊与站位，通关计入胜场。',
        badge: '单人闯关',
        color: PALETTE.cyan,
        onTap: () => void this.startMatch('pve12'),
      },
      {
        title: halfHs ? '半变身 4 人演习局' : '4 人标准演习局',
        en: '4-PLAYER LOBBY',
        desc: '1 名人类指挥官 + 3 名不同流派 AI 同台竞技，快速检验经济运营与追三星策略。',
        badge: '快速对战',
        color: PALETTE.violet,
        onTap: () => void this.startMatch('lobby4'),
      },
      {
        title: halfHs ? '半变身 8 人排位' : '8 人排位混战',
        en: 'RANKED 8-PLAYER',
        desc: '冲刺青铜到王者段位，支持保段卡与局外星币结算，需登录账号参与。',
        badge: '段位积分',
        color: PALETTE.gold,
        onTap: () => void this.startMatch('ranked'),
      },
      {
        title: '好友联机房间',
        en: 'MULTIPLAYER ROOM',
        desc: '创建或输入 6 位房间码联机开黑，支持微信好友卡片直接邀战、AI 补位与观战。',
        badge: '多人联机',
        color: PALETTE.rose,
        onTap: () => {
          if (!this.host.getAccount()) {
            this.modal = 'auth';
            this.host.stage.showToast('多人联机需要先登录或微信一键登录');
            return;
          }
          this.host.openRooms();
        },
      },
    ];

    const visibleModes = halfHs ? modes.slice(1, 3) : modes;
    visibleModes.forEach((m, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = padX + col * (cardW + 16);
      const y = cardTop + row * (cardH + 16);
      const enterProgress = minimal ? 1 : easeOutCubic(clamp01((now - this.enterAt - idx * 32) / 140));
      drawInteractiveCard(
        stage,
        ctx,
        { x, y, w: cardW, h: cardH },
        m.onTap,
        (c, r) => {
          drawPill(c, r.x + 16, r.y + 14, 108, 28, `${m.color}22`, m.color, m.badge, m.color, 15);
          drawClippedText(c, m.en, r.x + r.w - 16, r.y + 28, 190, PALETTE.textMuted, '700 14px sans-serif', 'right', 'middle');
          drawClippedText(c, m.title, r.x + 16, r.y + 64, r.w - 32, PALETTE.textMain, '700 23px "PingFang SC", sans-serif');
          drawWrappedText(c, m.desc, r.x + 16, r.y + 88, r.w - 32, 27, PALETTE.textSub, '18px "PingFang SC", sans-serif', 3);
          const arrowBob = minimal ? 0 : Math.sin(now * 0.004 + idx) * 2;
          drawClippedText(c, '点击进入 →', r.x + r.w - 16 + arrowBob, r.y + r.h - 20, 140, m.color, '700 18px "PingFang SC", sans-serif', 'right', 'middle');
        },
        {
          radius: 14,
          bg: PALETTE.bgPanel,
          border: m.color,
          accent: m.color,
          borderWidth: 1.5,
          enterProgress,
          shimmerOffset: idx * 1450,
          menuFeedback: true,
          menuCue: 'menu_tab',
        },
      );
    });
    if (this.host.openClassic) drawButton(stage, ctx, { x: padX, y: 590, w: leftW, h: 68 }, '经典战斗 · 自由对战／锦标赛／沙盒', () => {
      if (!this.host.getAccount()) {
        this.modal = 'auth';
        this.host.stage.showToast('登录后可保存经典角色和金币');
      } else this.host.openClassic?.();
    }, { fontSize: 22, color: PALETTE.gold, border: PALETTE.goldSoft, menuFeedback: true, menuCue: 'menu_tab' });

    // Right Column: Account Summary + Saved Matches
    const rightColX = padX + leftW + 20;
    const rightColW = rightX - rightColX;
    const panelY = colY;
    const panelH = 610;
    fillRoundRect(ctx, rightColX, panelY, rightColW, panelH, 14, PALETTE.bgPanel);
    strokeRoundRect(ctx, rightColX, panelY, rightColW, panelH, 14, PALETTE.border, 1.2);

    // Account card inside right column
    fillRoundRect(ctx, rightColX + 14, panelY + 14, rightColW - 28, 144, 10, PALETTE.bgCard);
    if (acc) {
      drawClippedText(ctx, acc.display_name, rightColX + 26, panelY + 38, rightColW - 134, PALETTE.textMain, '700 22px "PingFang SC", sans-serif');
      drawClippedText(ctx, `@${acc.username}`, rightColX + 26, panelY + 66, rightColW - 134, PALETTE.textMuted, '16px sans-serif');
      const st = acc.stats;
      drawClippedText(
        ctx,
        `对局 ${st.games} · 吃鸡 ${st.wins} · 前二 ${st.top2} · PvE通关 ${st.pve_clears}`,
        rightColX + 26,
        panelY + 98,
        rightColW - 52,
        PALETTE.textSub,
        '16px "PingFang SC", sans-serif',
      );
      if (ranked) {
        const rk = ranked.rank_info;
        drawClippedText(
          ctx,
          `排位 ${rk.full_label} (${ranked.total_lp} LP) · 保段卡 ${ranked.shield_cards}`,
          rightColX + 26,
          panelY + 128,
          rightColW - 52,
          tierColor(rk.tier_id),
          '700 16px "PingFang SC", sans-serif',
        );
      }
      drawButton(stage, ctx, { x: rightColX + rightColW - 106, y: panelY + 24, w: 80, h: 34 }, '账号', () => {
        this.modal = 'auth';
      }, { fontSize: 16 });
    } else {
      drawClippedText(ctx, `访客：${getSavedPlayerName()}`, rightColX + 26, panelY + 36, rightColW - 52, PALETTE.textMain, '700 21px "PingFang SC", sans-serif');
      drawWrappedText(ctx, '点击「微信一键登录」即可保存排位段位、解锁联机房，也可绑定原有 Web 账号。', rightColX + 26, panelY + 56, rightColW - 52, 23, PALETTE.textSub, '16px "PingFang SC", sans-serif', 2);
      drawButton(stage, ctx, { x: rightColX + 26, y: panelY + 112, w: rightColW - 52, h: 36 }, '微信一键登录 / 绑定账号', () => {
        this.modal = 'auth';
      }, { fontSize: 17, bg: PALETTE.violetDark, border: '#a995ff' });
    }

    // Saved matches list
    const listHeaderY = panelY + 174;
    drawClippedText(ctx, `存档战局 (${this.matches.length})`, rightColX + 18, listHeaderY + 14, 240, PALETTE.textMain, '700 20px "PingFang SC", sans-serif');
    drawButton(stage, ctx, { x: rightColX + rightColW - 94, y: listHeaderY - 2, w: 78, h: 32 }, '刷新', () => {
      void this.refreshAll();
    }, { fontSize: 16, disabled: this.loading || this.busy });

    const listRect = {
      x: rightColX + 14,
      y: listHeaderY + 40,
      w: rightColW - 28,
      h: panelY + panelH - (listHeaderY + 54),
    };
    const itemH = 86;
    const itemGap = 10;
    const totalH = this.matches.length * (itemH + itemGap);
    stage.addScrollZone({
      ...listRect,
      key: 'lobby-matches',
      contentHeight: totalH,
      getOffset: () => this.matchScroll,
      onScroll: next => {
        this.matchScroll = next;
      },
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
    ctx.clip();

    if (this.loading) {
      drawClippedText(ctx, '正在加载存档…', listRect.x + listRect.w / 2, listRect.y + 60, listRect.w, PALETTE.textMuted, '18px "PingFang SC", sans-serif', 'center', 'middle');
    } else if (this.matches.length === 0) {
      drawWrappedText(ctx, '暂无未结束或已保存的单人战局。\n点击左侧模式卡即可开启新对局。', listRect.x + 12, listRect.y + 24, listRect.w - 24, 26, PALETTE.textMuted, '17px "PingFang SC", sans-serif', 3);
    } else {
      this.matches.forEach((m, idx) => {
        const iy = listRect.y + idx * (itemH + itemGap) - this.matchScroll;
        if (iy + itemH < listRect.y || iy > listRect.y + listRect.h) return;
        fillRoundRect(ctx, listRect.x, iy, listRect.w, itemH, 10, PALETTE.bgCard);
        strokeRoundRect(ctx, listRect.x, iy, listRect.w, itemH, 10, PALETTE.border, 1);
        const modeTitle = m.mode === 'ranked' ? '8人排位' : m.mode === 'pve12' ? 'PvE 12关' : '4人标准局';
        const rulesetPrefix = m.ruleset === 'half_hs' ? '半变身 · ' : '';
        drawClippedText(ctx, `${rulesetPrefix}${modeTitle} · R${m.round_num}`, listRect.x + 14, iy + 27, listRect.w - 156, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');
        drawClippedText(ctx, `阶段 ${m.phase} · HP ${m.hp}`, listRect.x + 14, iy + 58, listRect.w - 156, PALETTE.textSub, '16px "PingFang SC", sans-serif');
        drawButton(stage, ctx, { x: listRect.x + listRect.w - 140, y: iy + 23, w: 68, h: 38 }, '继续', () => {
          void this.runBusy(async () => {
            const full = await getAutoChessMatch(m.id);
            this.host.openMatch(full);
          });
        }, { fontSize: 17, bg: PALETTE.violetDark, border: PALETTE.violet, disabled: this.busy });

        if (m.mode !== 'ranked' || m.phase === 'finished') {
          drawButton(stage, ctx, { x: listRect.x + listRect.w - 66, y: iy + 23, w: 56, h: 38 }, '删', () => {
            void this.runBusy(async () => {
              if (await confirmAction('删除战局', '确定删除这条战局记录吗？')) {
                await deleteAutoChessMatch(m.id);
                this.matches = this.matches.filter(x => x.id !== m.id);
              }
            });
          }, { fontSize: 17, border: PALETTE.rose, color: PALETTE.rose, disabled: this.busy });
        }
      });
    }
    ctx.restore();

    const authT = stage.stepModalSpring('lobby-auth', this.modal === 'auth');
    if (authT > 0.02) {
      this.renderAuthModal(authT, this.modal === 'auth');
    }
    const lbT = stage.stepModalSpring('lobby-lb', this.modal === 'leaderboard');
    if (lbT > 0.02) {
      this.renderLeaderboardModal(lbT, this.modal === 'leaderboard');
    }
    this.wikiModal.render(stage, this.host.getCatalog(this.ruleset));
  }

  private renderAuthModal(modalT: number, interactive: boolean): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();
    const minimal = stage.feedback.settings.quality === 'minimal';
    const mw = 668;
    const mh = 486;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;

    ctx.save();
    try {
      ctx.globalAlpha *= modalT;
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, 'rgba(6, 8, 16, 0.78)');
      if (interactive) {
        stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, menuFeedback: true, menuCue: 'menu_close', onTap: () => { this.modal = 'none'; } });
      }
      const scale = minimal ? 1 : 0.985 + 0.015 * modalT;
      const slideY = minimal ? 0 : (1 - modalT) * 8;
      if (scale !== 1 || slideY !== 0) {
        ctx.translate(mx + mw / 2, my + mh / 2 + slideY);
        ctx.scale(scale, scale);
        ctx.translate(-(mx + mw / 2), -(my + mh / 2));
      }
      fillRoundRect(ctx, mx, my, mw, mh, 16, PALETTE.bgPanel);
      strokeRoundRect(ctx, mx, my, mw, mh, 16, PALETTE.violet, 1.8);
      if (interactive) {
        stage.addHitRegion({ x: mx, y: my, w: mw, h: mh, onTap: () => {} });
      }

      drawClippedText(ctx, '星序账号与微信登录', mx + 26, my + 36, 480, PALETTE.textMain, '700 24px "PingFang SC", sans-serif');
      drawButton(stage, ctx, { x: mx + mw - 60, y: my + 16, w: 42, h: 38 }, '✕', () => { this.modal = 'none'; }, { fontSize: 19, disabled: !interactive, menuFeedback: true, menuCue: 'menu_close' });

      if (acc) {
        drawClippedText(ctx, `当前已登录：${acc.display_name} (@${acc.username})`, mx + 26, my + 90, mw - 52, PALETTE.emerald, '700 20px "PingFang SC", sans-serif');
        drawClippedText(ctx, acc.wx_bound ? '微信绑定状态：已绑定当前微信 OpenID' : '微信绑定状态：尚未绑定微信', mx + 26, my + 126, mw - 52, PALETTE.textSub, '18px "PingFang SC", sans-serif');

        if (!acc.wx_bound) {
          drawButton(stage, ctx, { x: mx + 26, y: my + 170, w: mw - 52, h: 52 }, '将当前账号与微信绑定', () => {
            void this.handlePasswordLogin(false, true);
          }, { bg: PALETTE.violetDark, border: '#b39eff', fontSize: 19, disabled: this.busy || !interactive, menuFeedback: true, menuCue: 'menu_tab' });
        }
        drawButton(stage, ctx, { x: mx + 26, y: my + 242, w: mw - 52, h: 52 }, '切换账号（密码登录）', () => {
          void this.handlePasswordLogin(false, false);
        }, { fontSize: 19, disabled: this.busy || !interactive, menuFeedback: true, menuCue: 'menu_tab' });
        drawButton(stage, ctx, { x: mx + 26, y: my + 312, w: mw - 52, h: 52 }, '退出当前账号', () => {
          void this.runBusy(async () => {
            await logoutAccount();
            this.host.setAccount(null);
            this.matches = await listAutoChessMatches().catch(() => []);
            this.host.stage.showToast('已退出登录');
          });
        }, { border: PALETTE.rose, color: PALETTE.rose, fontSize: 19, disabled: this.busy || !interactive, menuFeedback: true, menuCue: 'menu_close' });
      } else {
        drawWrappedText(ctx, '使用微信一键登录可自动创建云端棋手档案并同步排位战绩；如果你已有 Web 端星序账号，点击「微信绑定已有账号」即可打通双端数据。', mx + 26, my + 74, mw - 52, 27, PALETTE.textSub, '18px "PingFang SC", sans-serif', 3);

        drawButton(stage, ctx, { x: mx + 26, y: my + 174, w: mw - 52, h: 56 }, '微信一键登录 / 自动建号', () => {
          void this.handleWeChatLogin();
        }, { bg: '#1a6b4e', border: PALETTE.emerald, fontSize: 20, disabled: this.busy || !interactive, menuFeedback: true, menuCue: 'menu_tab' });

        drawButton(stage, ctx, { x: mx + 26, y: my + 246, w: mw - 52, h: 52 }, '微信绑定已有 Web 端账号', () => {
          void this.handlePasswordLogin(false, true);
        }, { bg: PALETTE.violetDark, border: '#b39eff', fontSize: 19, disabled: this.busy || !interactive, menuFeedback: true, menuCue: 'menu_tab' });

        drawButton(stage, ctx, { x: mx + 26, y: my + 316, w: (mw - 68) / 2, h: 48 }, '用户名密码登录', () => {
          void this.handlePasswordLogin(false, false);
        }, { fontSize: 18, disabled: this.busy || !interactive, menuFeedback: true, menuCue: 'menu_tab' });

        drawButton(stage, ctx, { x: mx + 42 + (mw - 68) / 2, y: my + 316, w: (mw - 68) / 2, h: 48 }, '注册新账号', () => {
          void this.handlePasswordLogin(true, false);
        }, { fontSize: 18, disabled: this.busy || !interactive, menuFeedback: true, menuCue: 'menu_tab' });

        drawButton(stage, ctx, { x: mx + 26, y: my + 382, w: mw - 52, h: 46 }, `修改访客昵称（当前：${getSavedPlayerName()}）`, () => {
          void (async () => {
            const next = await promptInput('修改访客称呼', '最多 20 字', getSavedPlayerName());
            if (next) {
              setSavedPlayerName(next);
              await ensureSession(next).catch(() => {});
              this.host.stage.showToast(`访客称呼已改为 ${next}`);
            }
          })();
        }, { fontSize: 17, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
      }
    } finally {
      ctx.restore();
    }
  }

  private renderLeaderboardModal(modalT: number, interactive: boolean): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const minimal = stage.feedback.settings.quality === 'minimal';
    const mw = 1020;
    const mh = 610;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;

    ctx.save();
    try {
      ctx.globalAlpha *= modalT;
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, 'rgba(6, 8, 16, 0.78)');
      if (interactive) {
        stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, menuFeedback: true, menuCue: 'menu_close', onTap: () => { this.modal = 'none'; } });
      }
      const scale = minimal ? 1 : 0.985 + 0.015 * modalT;
      const slideY = minimal ? 0 : (1 - modalT) * 8;
      if (scale !== 1 || slideY !== 0) {
        ctx.translate(mx + mw / 2, my + mh / 2 + slideY);
        ctx.scale(scale, scale);
        ctx.translate(-(mx + mw / 2), -(my + mh / 2));
      }
      fillRoundRect(ctx, mx, my, mw, mh, 16, PALETTE.bgPanel);
      strokeRoundRect(ctx, mx, my, mw, mh, 16, PALETTE.goldSoft, 1.8);
      if (interactive) {
        stage.addHitRegion({ x: mx, y: my, w: mw, h: mh, onTap: () => {} });
      }

      drawClippedText(ctx, this.ruleset === 'half_hs' ? '半变身排位排行榜' : '标准排位排行榜', mx + 24, my + 34, 480, PALETTE.gold, '700 24px "PingFang SC", sans-serif');
      drawButton(stage, ctx, { x: mx + mw - 58, y: my + 14, w: 42, h: 38 }, '✕', () => { this.modal = 'none'; }, { fontSize: 19, disabled: !interactive, menuFeedback: true, menuCue: 'menu_close' });

      const tiers = [
        ['all', '全部'],
        ['king', '王者'],
        ['diamond', '钻石'],
        ['platinum', '铂金'],
        ['gold', '黄金'],
        ['silver', '白银'],
        ['bronze', '青铜'],
      ];
      const activeTierIdx = Math.max(0, tiers.findIndex(([id]) => id === this.lbTier));
      const tierPillX = stage.stepTabIndicator('lb-tier', mx + 24 + activeTierIdx * 102);
      fillRoundRect(ctx, tierPillX, my + 66, 94, 36, 10, 'rgba(107, 83, 196, 0.34)');
      tiers.forEach(([id, label], i) => {
        const tx = mx + 24 + i * 102;
        const active = this.lbTier === id;
        drawButton(stage, ctx, { x: tx, y: my + 66, w: 94, h: 36 }, label, () => {
          void this.loadLeaderboard(id);
        }, {
          fontSize: 17,
          bg: active ? PALETTE.violetDark : PALETTE.bgCard,
          border: active ? PALETTE.gold : PALETTE.border,
          disabled: !interactive,
          menuFeedback: true,
          menuCue: 'menu_tab',
          active,
        });
      });

      const entries = this.leaderboard?.entries || [];
      const listRect = { x: mx + 24, y: my + 116, w: mw - 48, h: mh - 138 };
      const rowH = 56;
      if (interactive) {
        stage.addScrollZone({
          ...listRect,
          key: 'lb-scroll',
          contentHeight: entries.length * (rowH + 8),
          getOffset: () => this.lbScroll,
          onScroll: v => { this.lbScroll = v; },
        });
      }

      ctx.save();
      try {
        ctx.beginPath();
        ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
        ctx.clip();
        if (entries.length === 0) {
          drawClippedText(ctx, '暂无排位记录，快去开启首局 8 人排位吧！', listRect.x + listRect.w / 2, listRect.y + 80, listRect.w, PALETTE.textMuted, '19px "PingFang SC", sans-serif', 'center', 'middle');
        } else {
          entries.forEach((e, i) => {
            const y = listRect.y + i * (rowH + 8) - this.lbScroll;
            if (y + rowH < listRect.y || y > listRect.y + listRect.h) return;
            fillRoundRect(ctx, listRect.x, y, listRect.w, rowH, 8, PALETTE.bgCard);
            drawClippedText(ctx, `#${e.rank}`, listRect.x + 18, y + 28, 60, i < 3 ? PALETTE.gold : PALETTE.textSub, '700 19px sans-serif');
            drawClippedText(ctx, e.display_name, listRect.x + 84, y + 28, 240, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');
            drawClippedText(ctx, e.rank_info.full_label, listRect.x + 340, y + 28, 176, tierColor(e.rank_info.tier_id), '700 18px "PingFang SC", sans-serif');
            drawClippedText(ctx, `${e.total_lp} LP`, listRect.x + 530, y + 28, 120, PALETTE.textMain, '600 18px sans-serif');
            drawClippedText(ctx, `胜率 ${Number((e.win_rate || 0).toFixed(1))}% (${e.wins}/${e.games})`, listRect.x + 668, y + 28, 280, PALETTE.textSub, '17px "PingFang SC", sans-serif');
          });
        }
      } finally {
        ctx.restore();
      }
    } finally {
      ctx.restore();
    }
  }
}
