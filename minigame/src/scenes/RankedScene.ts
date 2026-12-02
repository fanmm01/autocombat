import {
  createRankedMatch,
  fetchAutoChessCatalog,
  fetchRankedLeaderboard,
  getAuthMe,
  listAutoChessMatches,
  loginAccount,
  loginWithWeChat,
  type AutoChessAccount,
  type AutoChessArenaPreset,
  type AutoChessCatalog,
  type AutoChessLeaderboardResponse,
  type AutoChessMatchState,
  type AutoChessMatchSummary,
  type AutoChessRuleset,
} from '../net/autochessApi';
import { getSavedPlayerName, setSavedPlayerName } from '../platform/wechat/transport';
import { clamp01, easeOutCubic } from '../rendering/motionPrimitives';
import { drawRankCrest } from '../rendering/rankCrest';
import {
  PALETTE,
  THEME,
  Stage,
  drawButton,
  drawClippedText,
  drawPill,
  drawProgressBar,
  drawWrappedText,
  fillRoundRect,
  promptInput,
  strokeRoundRect,
  themeAccent,
  tierColor,
} from '../rendering/ui';
import { getRulesetDisplayName } from '../components/lobbyConfig';

export interface RankedHost {
  stage: Stage;
  getAccount(): AutoChessAccount | null;
  setAccount(acc: AutoChessAccount | null): void;
  getCatalog(ruleset?: AutoChessRuleset): AutoChessCatalog | null;
  setCatalog(cat: AutoChessCatalog): void;
  openMatch(match: AutoChessMatchState): void;
  backToLobby(ruleset?: AutoChessRuleset): void;
}

type MatchPhase = 'idle' | 'searching' | 'found';

const TIER_FILTERS: readonly [string, string][] = [
  ['all', '全部'],
  ['king', '王者'],
  ['diamond', '钻石'],
  ['platinum', '铂金'],
  ['gold', '黄金'],
  ['silver', '白银'],
  ['bronze', '青铜'],
];

const LADDER_PREVIEW: readonly { id: string; name: string; lp: string }[] = [
  { id: 'bronze', name: '青铜', lp: '0+' },
  { id: 'silver', name: '白银', lp: '300+' },
  { id: 'gold', name: '黄金', lp: '700+' },
  { id: 'platinum', name: '铂金', lp: '1200+' },
  { id: 'diamond', name: '钻石', lp: '1700+' },
  { id: 'king', name: '王者', lp: '2200+' },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(244, 200, 106, ${Math.max(0, Math.min(1, alpha))})`;
  }
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export class RankedScene {
  private readonly host: RankedHost;
  private ruleset: AutoChessRuleset = 'standard';
  private selectedArena = 'autochess_standard';
  private leaderboard: AutoChessLeaderboardResponse | null = null;
  private matches: AutoChessMatchSummary[] = [];
  private lbTier = 'all';
  private lbScroll = 0;
  private loading = false;
  private busy = false;
  private active = false;
  private loadToken = 0;

  // Symbolic matchmaking overlay state
  private matchPhase: MatchPhase = 'idle';
  private matchToken = 0;
  private matchStartAt = 0;
  private matchFoundAt = 0;
  private resumingActive = false;
  private pendingMatch: AutoChessMatchState | null = null;
  private pendingResumed = false;

  constructor(host: RankedHost) {
    this.host = host;
  }

  get animating(): boolean {
    return this.matchPhase !== 'idle';
  }

  onEnter(initialRuleset: AutoChessRuleset = 'standard', arenaId?: string): void {
    this.active = true;
    this.ruleset = initialRuleset;
    if (arenaId) this.selectedArena = arenaId;
    this.lbTier = 'all';
    this.lbScroll = 0;
    this.cancelMatchmaking();
    this.host.stage.pulseMenuMotion(240);
    this.host.stage.bgm.setSceneContext('lobby');
    void this.refreshData();
  }

  onLeave(): void {
    this.active = false;
    this.loadToken++;
    this.cancelMatchmaking();
  }

  private cancelMatchmaking(): void {
    this.matchToken++;
    this.matchPhase = 'idle';
    this.matchStartAt = 0;
    this.matchFoundAt = 0;
    this.resumingActive = false;
    this.pendingMatch = null;
    this.pendingResumed = false;
  }

  async refreshData(): Promise<void> {
    const token = ++this.loadToken;
    const ruleset = this.ruleset;
    const tier = this.lbTier;
    this.loading = true;
    try {
      const acc = this.host.getAccount();
      const playerName = acc?.display_name || getSavedPlayerName();
      const [cat, auth, lb, saved] = await Promise.all([
        this.host.getCatalog(ruleset) ?? fetchAutoChessCatalog(ruleset),
        getAuthMe().catch(() => ({ authenticated: Boolean(acc), account: acc })),
        fetchRankedLeaderboard(tier, 50, ruleset).catch(() => null),
        listAutoChessMatches(playerName).catch(() => this.matches),
      ]);
      if (!this.active || token !== this.loadToken) return;
      if (cat) {
        this.host.setCatalog(cat);
        if (cat.arenas.length > 0 && !cat.arenas.some(a => a.id === this.selectedArena)) {
          this.selectedArena = cat.arenas[0].id;
        }
      }
      if (auth?.authenticated && auth.account) {
        this.host.setAccount(auth.account);
      }
      if (lb) {
        this.leaderboard = lb;
      }
      this.matches = saved;
    } catch (err) {
      if (this.active && token === this.loadToken) {
        this.host.stage.showToast(err instanceof Error ? err.message : '加载排位数据失败');
      }
    } finally {
      if (token === this.loadToken) {
        this.loading = false;
      }
    }
  }

  private switchRuleset(next: AutoChessRuleset): void {
    if (next === this.ruleset || this.matchPhase !== 'idle') return;
    this.ruleset = next;
    this.lbTier = 'all';
    this.lbScroll = 0;
    this.leaderboard = null;
    void this.refreshData();
  }

  private async selectTierFilter(tier: string): Promise<void> {
    if (this.matchPhase !== 'idle') return;
    this.lbTier = tier;
    this.lbScroll = 0;
    const token = ++this.loadToken;
    this.loading = true;
    try {
      const lb = await fetchRankedLeaderboard(tier, 50, this.ruleset);
      if (this.active && token === this.loadToken) {
        this.leaderboard = lb;
      }
    } catch (err) {
      if (this.active && token === this.loadToken) {
        this.host.stage.showToast(err instanceof Error ? err.message : '加载排行榜失败');
      }
    } finally {
      if (token === this.loadToken) {
        this.loading = false;
      }
    }
  }

  private currentArena(): AutoChessArenaPreset | null {
    const arenas =
      this.host.getCatalog(this.ruleset)?.arenas ||
      this.host.getCatalog('standard')?.arenas ||
      [];
    return arenas.find(a => a.id === this.selectedArena) || arenas[0] || null;
  }

  private cycleArena(): void {
    const arenas =
      this.host.getCatalog(this.ruleset)?.arenas ||
      this.host.getCatalog('standard')?.arenas ||
      [];
    if (arenas.length <= 1) return;
    const idx = arenas.findIndex(a => a.id === this.selectedArena);
    this.selectedArena = arenas[(idx + 1) % arenas.length].id;
  }

  private activeRankedSave(): AutoChessMatchSummary | null {
    return (
      this.matches.find(
        m => m.phase !== 'finished' && m.mode === 'ranked' && (m.ruleset ?? 'standard') === this.ruleset,
      ) ?? null
    );
  }

  private startMatchmaking(): void {
    if (this.matchPhase !== 'idle' || this.busy) return;
    if (!this.host.getAccount()) {
      this.host.stage.showToast('请先登录后再开启排位匹配');
      return;
    }
    const token = ++this.matchToken;
    const ruleset = this.ruleset;
    const arena = this.selectedArena;
    this.resumingActive = Boolean(this.activeRankedSave());
    this.matchPhase = 'searching';
    this.matchStartAt = Date.now();
    this.matchFoundAt = 0;
    this.pendingMatch = null;
    this.pendingResumed = false;
    this.host.stage.pulseMenuMotion(320);

    void createRankedMatch({ arena_preset: arena, ruleset })
      .then(res => {
        if (!this.active || token !== this.matchToken) return;
        this.pendingMatch = res.match;
        this.pendingResumed = Boolean(res.resumed);
      })
      .catch(err => {
        if (!this.active || token !== this.matchToken) return;
        this.cancelMatchmaking();
        this.host.stage.showToast(err instanceof Error ? err.message : '排位匹配失败，请重试');
      });
  }

  private stepMatchmaking(now: number): void {
    if (this.matchPhase === 'idle') return;
    const minimal = this.host.stage.feedback.settings.quality === 'minimal';
    const searchMinMs = minimal ? 0 : this.resumingActive ? 620 : 1280;
    const foundHoldMs = minimal ? 0 : 580;

    if (this.matchPhase === 'searching') {
      if (this.pendingMatch && now - this.matchStartAt >= searchMinMs) {
        this.matchPhase = 'found';
        this.matchFoundAt = now;
        if (!minimal) {
          this.host.stage.feedback.play('augment', true);
          this.host.stage.pulseMenuMotion(foundHoldMs + 60);
        }
      }
    }

    if (this.matchPhase === 'found') {
      if (this.pendingMatch && now - this.matchFoundAt >= foundHoldMs) {
        const match = this.pendingMatch;
        const resumed = this.pendingResumed;
        const rsLabel = getRulesetDisplayName(this.ruleset);
        this.cancelMatchmaking();
        if (resumed) {
          this.host.stage.showToast(`已为你恢复进行中的 8 人${rsLabel}排位赛`);
        }
        this.host.openMatch(match);
      }
    }
  }

  private async handleWeChatLogin(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const res = await loginWithWeChat();
      if (res.authenticated && res.account) {
        this.host.setAccount(res.account);
        setSavedPlayerName(res.account.display_name);
        this.host.stage.showToast(res.created ? '已通过微信创建星序棋手账号' : '微信登录成功');
        void this.refreshData();
      }
    } catch (err) {
      this.host.stage.showToast(err instanceof Error ? err.message : '微信登录失败');
    } finally {
      this.busy = false;
    }
  }

  private async handlePasswordLogin(): Promise<void> {
    if (this.busy) return;
    const username = await promptInput('排位账号登录 - 用户名', '3-20 位字母/数字/中文');
    if (!username) return;
    const password = await promptInput('请输入密码', '至少 6 位字符');
    if (!password) return;
    this.busy = true;
    try {
      const res = await loginAccount({ username, password });
      if (res.authenticated && res.account) {
        this.host.setAccount(res.account);
        setSavedPlayerName(res.account.display_name);
        this.host.stage.showToast('登录成功');
        void this.refreshData();
      }
    } catch (err) {
      this.host.stage.showToast(err instanceof Error ? err.message : '登录失败');
    } finally {
      this.busy = false;
    }
  }

  render(): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const now = Date.now();
    const minimal = stage.feedback.settings.quality === 'minimal';
    const halfHs = this.ruleset === 'half_hs';
    const accent = halfHs ? themeAccent('#e07cf9') : PALETTE.gold;
    const padX = Math.max(24, stage.safeLeft);
    const rightX = 1280 - Math.max(24, stage.safeRight);
    stage.menuBgmExpanded = true;

    this.stepMatchmaking(now);

    // Backdrop
    stage.drawMenuBackdrop(ctx, halfHs ? '#7c3ea8' : '#7b6229');

    // Top bar
    fillRoundRect(ctx, 0, 0, 1280, 68, 0, THEME.surfaces.topbarBg);
    stage.drawTopbarSheen(ctx, 68);
    ctx.fillStyle = PALETTE.border;
    ctx.fillRect(0, 67, 1280, 1);

    drawButton(
      stage,
      ctx,
      { x: padX, y: 14, w: 118, h: 40 },
      '← 返回大厅',
      () => this.host.backToLobby(this.ruleset),
      {
        fontSize: 16,
        bg: PALETTE.bgCard,
        border: PALETTE.borderBright,
        disabled: this.matchPhase !== 'idle',
        menuFeedback: true,
        menuCue: 'menu_close',
      },
    );

    drawClippedText(
      ctx,
      '星序排位赛',
      padX + 134,
      25,
      154,
      PALETTE.gold,
      '700 22px "PingFang SC", sans-serif',
    );
    drawClippedText(
      ctx,
      halfHs ? 'AWAKENED RANKED LADDER' : 'STANDARD RANKED LADDER',
      padX + 134,
      49,
      196,
      PALETTE.textMuted,
      '600 12px sans-serif',
    );

    // Dual-ladder ruleset switch in top bar
    const switchX = padX + 324;
    const indX = stage.stepTabIndicator('ranked-ruleset', halfHs ? switchX + 114 : switchX);
    fillRoundRect(ctx, indX, 14, 108, 40, 10, hexToRgba(accent, 0.28));
    drawButton(
      stage,
      ctx,
      { x: switchX, y: 14, w: 108, h: 40 },
      '常态排位',
      () => this.switchRuleset('standard'),
      {
        fontSize: 16,
        bg: halfHs ? PALETTE.bgPanel : PALETTE.violetDark,
        border: halfHs ? PALETTE.border : PALETTE.gold,
        color: halfHs ? PALETTE.textSub : THEME.surfaces.activeTabText,
        disabled: this.matchPhase !== 'idle',
        menuFeedback: true,
        menuCue: 'menu_tab',
        active: !halfHs,
      },
    );
    drawButton(
      stage,
      ctx,
      { x: switchX + 114, y: 14, w: 108, h: 40 },
      '觉醒排位',
      () => this.switchRuleset('half_hs'),
      {
        fontSize: 16,
        bg: halfHs ? PALETTE.violetDark : PALETTE.bgPanel,
        border: halfHs ? themeAccent('#e07cf9') : PALETTE.border,
        color: halfHs ? THEME.surfaces.onAccent : PALETTE.textSub,
        disabled: this.matchPhase !== 'idle',
        menuFeedback: true,
        menuCue: 'menu_tab',
        active: halfHs,
      },
    );

    // Topbar right actions
    let rx = stage.topbarRightEdge;
    rx -= 84;
    drawButton(
      stage,
      ctx,
      { x: rx, y: 14, w: 84, h: 40 },
      '刷新',
      () => void this.refreshData(),
      {
        fontSize: 16,
        disabled: this.loading || this.matchPhase !== 'idle',
        menuFeedback: true,
        menuCue: 'menu_tab',
      },
    );

    const acc = this.host.getAccount();
    rx -= 152;
    drawButton(
      stage,
      ctx,
      { x: rx, y: 14, w: 144, h: 40 },
      acc ? acc.display_name : '微信一键登录',
      () => {
        if (!acc) void this.handleWeChatLogin();
      },
      {
        fontSize: 16,
        bg: acc ? PALETTE.bgCard : '#1a6b4e',
        border: acc ? PALETTE.violet : PALETTE.emerald,
        disabled: Boolean(acc) || this.busy || this.matchPhase !== 'idle',
        menuFeedback: true,
        menuCue: 'menu_open',
      },
    );

    // Main 2-column body (clear of bottom-left BGM/Settings dock at y=678)
    const bodyY = 80;
    const bodyH = 584;
    const leftW = 516;
    const rightColX = padX + leftW + 18;
    const rightColW = rightX - rightColX;

    this.renderLeftRankPanel(padX, bodyY, leftW, bodyH, now, minimal, accent);
    this.renderRightLeaderboardPanel(rightColX, bodyY, rightColW, bodyH, minimal, accent);

    // Symbolic matchmaking overlay
    const mmT = stage.stepModalSpring('ranked-matchmaking', this.matchPhase !== 'idle');
    if (mmT > 0.02 || this.matchPhase !== 'idle') {
      this.renderMatchmakingOverlay(Math.max(mmT, this.matchPhase !== 'idle' && minimal ? 1 : 0), now, minimal, accent);
    }
  }

  private renderLeftRankPanel(
    x: number,
    y: number,
    w: number,
    h: number,
    now: number,
    minimal: boolean,
    accent: string,
  ): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();
    const halfHs = this.ruleset === 'half_hs';
    const ranked = halfHs ? acc?.ranked_half_hs : acc?.ranked;
    const activeSave = this.activeRankedSave();
    const interactive = this.matchPhase === 'idle';

    fillRoundRect(ctx, x, y, w, h, 16, THEME.surfaces.glassFill);
    strokeRoundRect(ctx, x, y, w, h, 16, hexToRgba(accent, 0.6), 1.6);
    fillRoundRect(ctx, x + 20, y + 6, w - 40, 4, 2, accent);

    if (acc && ranked) {
      const rk = ranked.rank_info;
      const tColor = tierColor(rk.tier_id);

      // Hero Crest + Rank Identity
      drawRankCrest(ctx, x + 96, y + 104, 52, rk.tier_id, {
        divisionLabel: rk.division_label,
        kingLevel: rk.king_level,
        minimal,
        now,
      });

      drawPill(
        ctx,
        x + 174,
        y + 26,
        122,
        24,
        hexToRgba(accent, 0.18),
        accent,
        halfHs ? '觉醒 8人天梯' : '常态 8人天梯',
        accent,
        13,
      );

      const myRankLabel = this.leaderboard?.my_rank ? `全服第 ${this.leaderboard.my_rank} 名` : '排位统计中';
      drawPill(
        ctx,
        x + 304,
        y + 26,
        118,
        24,
        'rgba(244, 200, 106, 0.14)',
        PALETTE.goldSoft,
        myRankLabel,
        PALETTE.gold,
        13,
      );

      drawClippedText(
        ctx,
        rk.full_label,
        x + 174,
        y + 76,
        w - 196,
        tColor,
        '700 30px "PingFang SC", sans-serif',
      );
      drawClippedText(
        ctx,
        `${ranked.total_lp} LP · 历史最高 ${ranked.peak_lp ?? ranked.total_lp} LP`,
        x + 174,
        y + 112,
        w - 196,
        PALETTE.textMain,
        '600 17px "PingFang SC", sans-serif',
      );
      drawPill(
        ctx,
        x + 174,
        y + 132,
        134,
        28,
        'rgba(244, 200, 106, 0.14)',
        PALETTE.goldSoft,
        `✦ ${ranked.coins} 星币`,
        PALETTE.gold,
        15,
      );
      drawPill(
        ctx,
        x + 316,
        y + 132,
        142,
        28,
        'rgba(92, 225, 208, 0.12)',
        PALETTE.cyan,
        `保段卡 ${ranked.shield_cards}/${ranked.shield_card_cap ?? 3}`,
        PALETTE.cyan,
        14,
      );

      // Division LP Progress Bar
      const progY = y + 188;
      const divLp = Math.max(0, Math.min(100, rk.division_lp ?? 0));
      fillRoundRect(ctx, x + 20, progY, w - 40, 56, 12, PALETTE.bgCard);
      strokeRoundRect(ctx, x + 20, progY, w - 40, 56, 12, PALETTE.border, 1);
      drawClippedText(
        ctx,
        `本小段进度 ${divLp} / 100`,
        x + 34,
        progY + 18,
        180,
        PALETTE.textMain,
        '600 15px "PingFang SC", sans-serif',
      );
      drawClippedText(
        ctx,
        ranked.silver_floor_unlocked ? '✓ 白银永不降青铜保护已激活' : '升至白银(300分)永不降青铜',
        x + w - 34,
        progY + 18,
        240,
        ranked.silver_floor_unlocked ? PALETTE.emerald : PALETTE.textMuted,
        '14px "PingFang SC", sans-serif',
        'right',
        'middle',
      );
      drawProgressBar(ctx, x + 34, progY + 34, w - 68, 10, divLp / 100, PALETTE.bgInput, tColor, 5);

      // 3-Column Stats Strip
      const statY = y + 258;
      const statGap = 10;
      const statW = Math.floor((w - 40 - statGap * 2) / 3);
      const winRate = ranked.games > 0 ? Math.round((ranked.wins / ranked.games) * 100) : 0;
      const tiles: Array<{ label: string; value: string; sub: string; color: string }> = [
        {
          label: '前4胜率',
          value: `${winRate}%`,
          sub: `${ranked.wins}/${ranked.games} · ${ranked.firsts}吃鸡`,
          color: PALETTE.emerald,
        },
        {
          label: '当前连胜',
          value: `${ranked.win_streak} 胜`,
          sub: `最高 ${ranked.best_win_streak} 连胜`,
          color: PALETTE.gold,
        },
        {
          label: '段位结算',
          value: '8人混战',
          sub: '前4上分赢星币',
          color: accent,
        },
      ];
      tiles.forEach((tile, idx) => {
        const tx = x + 20 + idx * (statW + statGap);
        fillRoundRect(ctx, tx, statY, statW, 74, 12, PALETTE.bgCard);
        strokeRoundRect(ctx, tx, statY, statW, 74, 12, PALETTE.border, 1);
        drawClippedText(ctx, tile.label, tx + statW / 2, statY + 18, statW - 12, PALETTE.textMuted, '13px "PingFang SC", sans-serif', 'center', 'middle');
        drawClippedText(ctx, tile.value, tx + statW / 2, statY + 41, statW - 12, tile.color, '700 20px "PingFang SC", sans-serif', 'center', 'middle');
        drawClippedText(ctx, tile.sub, tx + statW / 2, statY + 61, statW - 12, PALETTE.textSub, '12px "PingFang SC", sans-serif', 'center', 'middle');
      });

      // Recent Ranked History Chips
      const histY = y + 346;
      fillRoundRect(ctx, x + 20, histY, w - 40, 44, 10, THEME.surfaces.glassFillMuted);
      strokeRoundRect(ctx, x + 20, histY, w - 40, 44, 10, PALETTE.border, 1);
      drawClippedText(ctx, '近期战绩', x + 32, histY + 22, 74, PALETTE.textMuted, '600 14px "PingFang SC", sans-serif');
      const hist = (ranked.history || []).slice(-5).reverse();
      if (hist.length === 0) {
        drawClippedText(ctx, '尚未完成排位定级，点击下方「开始匹配」开启首战！', x + 108, histY + 22, w - 140, PALETTE.textSub, '14px "PingFang SC", sans-serif');
      } else {
        let hx = x + 106;
        hist.forEach(h => {
          const isWin = h.placement <= 4;
          const chipW = 72;
          if (hx + chipW > x + w - 26) return;
          const deltaTxt = h.net_delta >= 0 ? `+${h.net_delta}` : `${h.net_delta}`;
          drawPill(
            ctx,
            hx,
            histY + 9,
            chipW,
            26,
            isWin ? 'rgba(72, 214, 141, 0.14)' : 'rgba(241, 108, 141, 0.14)',
            isWin ? PALETTE.emerald : PALETTE.rose,
            `#${h.placement} ${deltaTxt}`,
            isWin ? PALETTE.emerald : PALETTE.rose,
            13,
          );
          hx += chipW + 6;
        });
      }

      // Arena Selector Bar
      const arenaY = y + 404;
      const arena = this.currentArena();
      fillRoundRect(ctx, x + 20, arenaY, w - 40, 48, 12, PALETTE.bgCard);
      strokeRoundRect(ctx, x + 20, arenaY, w - 40, 48, 12, PALETTE.border, 1);
      drawClippedText(
        ctx,
        `对称战场：${arena ? arena.name : this.selectedArena}`,
        x + 34,
        arenaY + 24,
        w - 178,
        PALETTE.textMain,
        '600 16px "PingFang SC", sans-serif',
      );
      drawButton(
        stage,
        ctx,
        { x: x + w - 132, y: arenaY + 7, w: 102, h: 34 },
        '切换棋盘',
        () => this.cycleArena(),
        {
          fontSize: 15,
          disabled: !interactive || (this.host.getCatalog(this.ruleset)?.arenas.length || 0) <= 1,
          menuFeedback: true,
          menuCue: 'menu_tab',
        },
      );

      // Primary Matchmaking CTA Button
      const ctaY = y + 470;
      const ctaLabel = activeSave
        ? `继续排位赛（第 ${activeSave.round_num} 回合 · HP ${activeSave.hp}）`
        : '开始匹配';
      drawButton(
        stage,
        ctx,
        { x: x + 20, y: ctaY, w: w - 40, h: 64 },
        ctaLabel,
        () => this.startMatchmaking(),
        {
          fontSize: activeSave ? 20 : 24,
          radius: 14,
          bg: halfHs ? '#5e2c8a' : PALETTE.violetDark,
          border: accent,
          color: '#ffffff',
          disabled: !interactive || this.busy,
          menuFeedback: true,
          menuCue: 'menu_open',
          active: interactive,
        },
      );

      drawClippedText(
        ctx,
        activeSave
          ? '检测到未结束的排位对局，点击将通过匹配重连回到战场'
          : `8 人${halfHs ? '觉醒' : '常态'}天梯混战 · 匹配 7 名同段位差异化流派 AI`,
        x + w / 2,
        y + h - 24,
        w - 40,
        PALETTE.textMuted,
        '14px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
    } else {
      // Guest / Locked Ranked Preview
      drawRankCrest(ctx, x + w / 2, y + 84, 46, 'unranked', { minimal, now });
      drawClippedText(
        ctx,
        '登录开启星序排位赛',
        x + w / 2,
        y + 156,
        w - 40,
        PALETTE.gold,
        '700 24px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
      drawWrappedText(
        ctx,
        '参与 8 人天梯混战，从青铜一路冲击王者！每小段 100 积分，连胜可获额外加分与保段卡，晋级白银后永久不会掉回青铜，前 4 还可赢取局外星币。',
        x + 28,
        y + 184,
        w - 56,
        24,
        PALETTE.textSub,
        '15px "PingFang SC", sans-serif',
        3,
      );

      // 6-Tier Crest Ladder Showcase
      const ladderY = y + 278;
      const cellW = Math.floor((w - 40) / 6);
      LADDER_PREVIEW.forEach((tier, idx) => {
        const cx = x + 20 + idx * cellW + cellW / 2;
        drawRankCrest(ctx, cx, ladderY + 28, 22, tier.id, { minimal: true });
        drawClippedText(ctx, tier.name, cx, ladderY + 66, cellW - 4, tierColor(tier.id), '700 14px "PingFang SC", sans-serif', 'center', 'middle');
        drawClippedText(ctx, tier.lp, cx, ladderY + 86, cellW - 4, PALETTE.textMuted, '12px sans-serif', 'center', 'middle');
      });

      drawButton(
        stage,
        ctx,
        { x: x + 24, y: y + 408, w: w - 48, h: 56 },
        '微信一键登录 · 立即参与排位',
        () => void this.handleWeChatLogin(),
        {
          fontSize: 19,
          radius: 12,
          bg: '#1a6b4e',
          border: PALETTE.emerald,
          color: '#ffffff',
          disabled: !interactive || this.busy,
          menuFeedback: true,
          menuCue: 'menu_tab',
        },
      );
      drawButton(
        stage,
        ctx,
        { x: x + 24, y: y + 478, w: w - 48, h: 48 },
        '使用用户名密码登录',
        () => void this.handlePasswordLogin(),
        {
          fontSize: 17,
          radius: 12,
          disabled: !interactive || this.busy,
          menuFeedback: true,
          menuCue: 'menu_tab',
        },
      );
      drawClippedText(
        ctx,
        '右侧可实时预览全服排位排行榜',
        x + w / 2,
        y + h - 24,
        w - 40,
        PALETTE.textMuted,
        '14px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
    }
  }

  private renderRightLeaderboardPanel(
    x: number,
    y: number,
    w: number,
    h: number,
    minimal: boolean,
    accent: string,
  ): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();
    const halfHs = this.ruleset === 'half_hs';
    const interactive = this.matchPhase === 'idle';

    fillRoundRect(ctx, x, y, w, h, 16, THEME.surfaces.glassFill);
    strokeRoundRect(ctx, x, y, w, h, 16, PALETTE.border, 1.3);

    // Header
    drawClippedText(
      ctx,
      halfHs ? '全服觉醒排位排行榜' : '全服常态排位排行榜',
      x + 20,
      y + 28,
      300,
      accent,
      '700 22px "PingFang SC", sans-serif',
    );
    const totalPlayers = this.leaderboard?.total_players ?? 0;
    drawPill(
      ctx,
      x + w - 152,
      y + 15,
      132,
      26,
      THEME.surfaces.subtleFillAlt,
      PALETTE.border,
      `上榜 ${totalPlayers} 位棋手`,
      PALETTE.textSub,
      13,
    );

    // 7-tier filter strip
    const tabY = y + 54;
    const tabGap = 6;
    const tabW = Math.floor((w - 40 - tabGap * (TIER_FILTERS.length - 1)) / TIER_FILTERS.length);
    const activeTierIdx = Math.max(0, TIER_FILTERS.findIndex(([id]) => id === this.lbTier));
    const pillX = stage.stepTabIndicator('ranked-hub-tier', x + 20 + activeTierIdx * (tabW + tabGap));
    fillRoundRect(ctx, pillX, tabY, tabW, 34, 9, hexToRgba(accent, 0.28));

    TIER_FILTERS.forEach(([id, label], i) => {
      const tx = x + 20 + i * (tabW + tabGap);
      const active = this.lbTier === id;
      drawButton(
        stage,
        ctx,
        { x: tx, y: tabY, w: tabW, h: 34 },
        label,
        () => void this.selectTierFilter(id),
        {
          fontSize: 15,
          radius: 9,
          bg: active ? PALETTE.violetDark : PALETTE.bgCard,
          border: active ? accent : PALETTE.border,
          color: active ? '#ffffff' : PALETTE.textSub,
          disabled: !interactive,
          menuFeedback: true,
          menuCue: 'menu_tab',
          active,
        },
      );
    });

    // Leaderboard rows viewport
    const listRect = { x: x + 20, y: y + 100, w: w - 40, h: h - 116 };
    const entries = this.leaderboard?.entries || [];
    const rowH = 54;
    const rowGap = 7;
    const contentHeight = entries.length * (rowH + rowGap);
    const maxScroll = Math.max(0, contentHeight - listRect.h);
    this.lbScroll = Math.max(0, Math.min(maxScroll, this.lbScroll));

    if (interactive && maxScroll > 0) {
      stage.addScrollZone({
        ...listRect,
        key: 'ranked-hub-lb',
        axis: 'y',
        contentHeight,
        getOffset: () => this.lbScroll,
        onScroll: next => {
          this.lbScroll = next;
        },
      });
    }

    ctx.save();
    try {
      ctx.beginPath();
      ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
      ctx.clip();

      if (this.loading && entries.length === 0) {
        drawClippedText(
          ctx,
          '正在同步全服排位榜单…',
          listRect.x + listRect.w / 2,
          listRect.y + 84,
          listRect.w,
          PALETTE.textMuted,
          '18px "PingFang SC", sans-serif',
          'center',
          'middle',
        );
      } else if (entries.length === 0) {
        drawClippedText(
          ctx,
          '当前筛选段位暂无上榜记录，快来成为第一位上榜指挥官！',
          listRect.x + listRect.w / 2,
          listRect.y + 84,
          listRect.w - 24,
          PALETTE.textMuted,
          '17px "PingFang SC", sans-serif',
          'center',
          'middle',
        );
      } else {
        entries.forEach((e, idx) => {
          const ry = listRect.y + idx * (rowH + rowGap) - this.lbScroll;
          if (ry + rowH < listRect.y || ry > listRect.y + listRect.h) return;
          const isSelf = Boolean(acc && e.account_id === acc.id);
          const rowW = maxScroll > 0 ? listRect.w - 10 : listRect.w;
          fillRoundRect(
            ctx,
            listRect.x,
            ry,
            rowW,
            rowH,
            10,
            isSelf ? hexToRgba(PALETTE.violet, THEME.isLight ? 0.18 : 0.34) : PALETTE.bgCard,
          );
          if (isSelf || idx < 3) {
            strokeRoundRect(
              ctx,
              listRect.x,
              ry,
              rowW,
              rowH,
              10,
              isSelf ? PALETTE.gold : idx === 0 ? PALETTE.goldSoft : PALETTE.border,
              isSelf ? 1.6 : 1,
            );
          }

          const rankColor = idx === 0 ? PALETTE.gold : idx === 1 ? themeAccent('#b2bfd4') : idx === 2 ? themeAccent('#df9967') : PALETTE.textSub;
          drawClippedText(ctx, `#${e.rank}`, listRect.x + 14, ry + rowH / 2, 46, rankColor, '700 18px sans-serif');

          // Mini tier crest next to player name
          drawRankCrest(ctx, listRect.x + 76, ry + rowH / 2, 14, e.rank_info.tier_id, { minimal: true });

          const nameText = isSelf ? `${e.display_name}（我）` : e.display_name;
          drawClippedText(
            ctx,
            nameText,
            listRect.x + 102,
            ry + rowH / 2,
            178,
            isSelf ? PALETTE.gold : PALETTE.textMain,
            '700 17px "PingFang SC", sans-serif',
          );
          drawClippedText(
            ctx,
            e.rank_info.full_label,
            listRect.x + 286,
            ry + rowH / 2,
            110,
            tierColor(e.rank_info.tier_id),
            '700 16px "PingFang SC", sans-serif',
          );
          drawClippedText(
            ctx,
            `${e.total_lp} LP`,
            listRect.x + 402,
            ry + rowH / 2,
            92,
            PALETTE.textMain,
            '600 16px sans-serif',
          );
          drawClippedText(
            ctx,
            `胜率 ${Number((e.win_rate || 0).toFixed(1))}% (${e.wins}/${e.games})`,
            listRect.x + rowW - 14,
            ry + rowH / 2,
            156,
            PALETTE.textSub,
            '15px "PingFang SC", sans-serif',
            'right',
            'middle',
          );
        });
      }
    } finally {
      ctx.restore();
    }

    // Right scrollbar thumb
    if (maxScroll > 0) {
      const trackX = listRect.x + listRect.w - 4;
      const trackY = listRect.y + 4;
      const trackH = listRect.h - 8;
      const thumbH = Math.max(36, Math.round((listRect.h / contentHeight) * trackH));
      const thumbY = trackY + Math.round((this.lbScroll / maxScroll) * (trackH - thumbH));
      fillRoundRect(ctx, trackX, trackY, 4, trackH, 2, THEME.surfaces.scrollTrack);
      fillRoundRect(ctx, trackX, thumbY, 4, thumbH, 2, minimal ? PALETTE.violet : accent);
    }
  }

  private renderMatchmakingOverlay(modalT: number, now: number, minimal: boolean, accent: string): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();
    const halfHs = this.ruleset === 'half_hs';
    const ranked = halfHs ? acc?.ranked_half_hs : acc?.ranked;
    const rk = ranked?.rank_info;
    const arena = this.currentArena();
    const isFound = this.matchPhase === 'found';

    const mw = 580;
    const mh = 468;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;
    const dialCx = mx + mw / 2;
    const dialCy = my + 186;
    const ringR = 104;

    ctx.save();
    try {
      ctx.globalAlpha *= Math.max(0.01, modalT);
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
      if (this.matchPhase !== 'idle') {
        stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, onTap: () => {} });
      }

      const scale = minimal ? 1 : 0.94 + 0.06 * modalT;
      if (scale !== 1) {
        ctx.translate(mx + mw / 2, my + mh / 2);
        ctx.scale(scale, scale);
        ctx.translate(-(mx + mw / 2), -(my + mh / 2));
      }

      fillRoundRect(ctx, mx, my, mw, mh, 20, THEME.surfaces.glassFillSolid);
      strokeRoundRect(ctx, mx, my, mw, mh, 20, isFound ? PALETTE.gold : accent, isFound ? 2.4 : 1.6);

      // Compute symbolic seated players count (1..7 while searching, 8 on found)
      const elapsedSec = Math.max(0, (now - this.matchStartAt) / 1000);
      const litSeats = isFound
        ? 8
        : Math.min(7, 1 + Math.floor(elapsedSec * 5.2));

      // Outer celestial ring + rotating radar sweep
      ctx.strokeStyle = isFound ? PALETTE.gold : hexToRgba(accent, 0.32);
      ctx.lineWidth = isFound ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.arc(dialCx, dialCy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      if (!minimal) {
        if (!isFound) {
          const sweepAngle = (now * 0.0042) % (Math.PI * 2);
          ctx.save();
          ctx.translate(dialCx, dialCy);
          ctx.rotate(sweepAngle);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, ringR - 2, -0.55, 0);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(accent, 0.16);
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(ringR - 2, 0);
          ctx.stroke();
          ctx.restore();
        } else {
          const fp = clamp01((now - this.matchFoundAt) / 560);
          const pulseR = ringR + easeOutCubic(fp) * 46;
          ctx.save();
          ctx.globalAlpha *= (1 - fp) * 0.7;
          ctx.strokeStyle = PALETTE.gold;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(dialCx, dialCy, pulseR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 8 Commander seat nodes around ring
      for (let i = 0; i < 8; i += 1) {
        const angle = (i * Math.PI * 2) / 8 - Math.PI / 2;
        const sx = dialCx + Math.cos(angle) * ringR;
        const sy = dialCy + Math.sin(angle) * ringR;
        const lit = i < litSeats;
        const isPlayer = i === 0;
        const nodeColor = isFound ? PALETTE.gold : isPlayer ? PALETTE.emerald : accent;
        ctx.beginPath();
        ctx.arc(sx, sy, lit ? 11 : 8, 0, Math.PI * 2);
        ctx.fillStyle = lit ? nodeColor : PALETTE.bgCard;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = lit ? (THEME.isLight ? PALETTE.bgPanel : '#fff4cf') : PALETTE.border;
        ctx.stroke();
      }

      // Center Rank Crest
      drawRankCrest(ctx, dialCx, dialCy, 44, rk?.tier_id ?? 'bronze', {
        divisionLabel: rk?.division_label,
        kingLevel: rk?.king_level,
        minimal,
        now,
      });

      // Status title & details
      const statusTitle = isFound
        ? '8/8 匹配成功 · 全员就位！'
        : this.resumingActive
          ? '正在重连进行中的排位战场…'
          : `正在匹配同段位指挥官 (${litSeats}/8)…`;
      drawClippedText(
        ctx,
        statusTitle,
        dialCx,
        my + 332,
        mw - 48,
        isFound ? PALETTE.gold : PALETTE.textMain,
        '700 23px "PingFang SC", sans-serif',
        'center',
        'middle',
      );

      const secStr = String(Math.floor(elapsedSec)).padStart(2, '0');
      const subText = isFound
        ? `即将前往「${arena ? arena.name : this.selectedArena}」· ${halfHs ? '觉醒排位' : '常态排位'}`
        : `目标段位：${rk?.full_label ?? '青铜 III'} · 战场：${arena ? arena.name : this.selectedArena} · 00:${secStr}`;
      drawClippedText(
        ctx,
        subText,
        dialCx,
        my + 368,
        mw - 48,
        isFound ? PALETTE.emerald : PALETTE.textSub,
        '16px "PingFang SC", sans-serif',
        'center',
        'middle',
      );

      if (!isFound) {
        drawButton(
          stage,
          ctx,
          { x: dialCx - 96, y: my + 398, w: 192, h: 44 },
          '取消匹配',
          () => this.cancelMatchmaking(),
          {
            fontSize: 17,
            border: PALETTE.rose,
            color: PALETTE.rose,
            menuFeedback: true,
            menuCue: 'menu_close',
          },
        );
      } else {
        drawPill(
          ctx,
          dialCx - 110,
          my + 404,
          220,
          32,
          'rgba(244, 200, 106, 0.16)',
          PALETTE.gold,
          '✦ 战场传送通道已开启',
          PALETTE.gold,
          15,
        );
      }
    } finally {
      ctx.restore();
    }
  }
}
