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
  THEME,
  Stage,
  confirmAction,
  drawButton,
  drawCircleButton,
  drawClippedText,
  drawEmblemBadge,
  drawInteractiveCard,
  drawPill,
  drawWrappedText,
  fillRoundRect,
  promptInput,
  roundRectPath,
  strokeRoundRect,
  themeAccent,
  tierColor,
  type Rect,
} from '../rendering/ui';
import { clamp01, easeOutCubic } from '../rendering/motionPrimitives';
import { WikiModal } from '../components/wikiModal';
import {
  LOBBY_CATEGORIES,
  LOBBY_MODES,
  PRACTICE_PLAYER_OPTIONS,
  computeStripSnapTarget,
  getCategoryById,
  getFlatCategoryStartIndex,
  getItemScrollOffset,
  getModesByCategory,
  getRulesetDisplayName,
  getStripMetrics,
  type ClassicSetupMode,
  type LobbyCategoryDef,
  type LobbyCategoryId,
  type LobbyModeDef,
  type PracticePlayerCount,
  type StripLayoutMetrics,
} from '../components/lobbyConfig';

export interface LobbyHost {
  stage: Stage;
  getAccount(): AutoChessAccount | null;
  setAccount(acc: AutoChessAccount | null): void;
  getCatalog(ruleset?: AutoChessRuleset): AutoChessCatalog | null;
  setCatalog(cat: AutoChessCatalog): void;
  openMatch(match: AutoChessMatchState): void;
  openRanked?(ruleset: AutoChessRuleset, selectedArena?: string): void;
  openRooms(ruleset?: AutoChessRuleset): void;
  openClassic?(initialMode?: ClassicSetupMode): void;
  openClassicMelee?(): void;
}

type ModalState = 'none' | 'auth' | 'leaderboard' | 'practice';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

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
  private practicePlayerCount: PracticePlayerCount | null = null;
  private practiceRuleset: AutoChessRuleset = 'standard';
  private leaderboard: AutoChessLeaderboardResponse | null = null;
  private lbTier = 'all';
  private lbScroll = 0;
  private matchScroll = 0;
  private enterAt = 0;
  private tierTransitionAt = 0;
  private activeCategory: LobbyCategoryId | null = null;
  private drawerOpen = false;
  private stripScroll = 0;
  private stripAnimFrom = 0;
  private stripAnimTo = 0;
  private stripAnimStartAt = -Infinity;
  private stripAnimDuration = 240;
  private activeFlatGroup: 'all' | LobbyCategoryId = 'all';
  private lastLayoutSig = '';
  private readonly wikiModal = new WikiModal();

  constructor(host: LobbyHost) {
    this.host = host;
  }

  onEnter(): void {
    this.enterAt = Date.now();
    this.tierTransitionAt = this.enterAt;
    this.host.stage.pulseMenuMotion(250);
    this.host.stage.bgm.setSceneContext('lobby');
    void this.refreshAll();
  }

  onLeave(): void {
    this.modal = 'none';
    this.drawerOpen = false;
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
    if (ruleset === this.ruleset) return;
    this.ruleset = ruleset;
    this.leaderboard = null;
    this.wikiModal.close();
    if (this.host.getCatalog(ruleset) || this.busy || this.loading) return;
    void this.runBusy(async () => {
      if (!this.host.getCatalog(ruleset)) {
        const cat = await fetchAutoChessCatalog(ruleset);
        this.host.setCatalog(cat);
        if (cat.arenas.length > 0 && !cat.arenas.some(a => a.id === this.selectedArena)) {
          this.selectedArena = cat.arenas[0].id;
        }
      }
    });
  }

  private enterCategory(categoryId: LobbyCategoryId): void {
    this.activeCategory = categoryId;
    this.tierTransitionAt = Date.now();
    this.resetStripScroll();
    this.host.stage.pulseMenuMotion(240);
    if (categoryId === 'standard' || categoryId === 'half_hs') {
      this.selectRuleset(categoryId);
    }
  }

  private leaveCategory(): void {
    this.activeCategory = null;
    this.tierTransitionAt = Date.now();
    this.resetStripScroll();
    this.host.stage.pulseMenuMotion(240);
  }

  private resetStripScroll(): void {
    this.stripScroll = 0;
    this.stripAnimFrom = 0;
    this.stripAnimTo = 0;
    this.stripAnimStartAt = -Infinity;
  }

  private animateStripTo(targetOffset: number, maxScroll: number): void {
    const clamped = Math.max(0, Math.min(maxScroll, Math.round(targetOffset)));
    if (this.host.stage.feedback.settings.quality === 'minimal') {
      this.stripScroll = clamped;
      this.stripAnimStartAt = -Infinity;
      return;
    }
    this.stripAnimFrom = this.stripScroll;
    this.stripAnimTo = clamped;
    this.stripAnimStartAt = Date.now();
    this.stripAnimDuration = 220;
    this.host.stage.pulseMenuMotion(240);
  }

  private stepStripAnimation(maxScroll: number): void {
    if (this.stripAnimStartAt > 0) {
      const elapsed = Date.now() - this.stripAnimStartAt;
      if (elapsed >= this.stripAnimDuration || this.host.stage.feedback.settings.quality === 'minimal') {
        this.stripScroll = this.stripAnimTo;
        this.stripAnimStartAt = -Infinity;
      } else {
        const t = easeOutCubic(clamp01(elapsed / this.stripAnimDuration));
        this.stripScroll = this.stripAnimFrom + (this.stripAnimTo - this.stripAnimFrom) * t;
      }
    }
    this.stripScroll = Math.max(0, Math.min(maxScroll, this.stripScroll));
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
    const arenas =
      this.host.getCatalog(this.ruleset)?.arenas ||
      this.host.getCatalog('standard')?.arenas ||
      [];
    return arenas.find(a => a.id === this.selectedArena) || arenas[0] || null;
  }

  private cycleArena(): void {
    const arenas = this.host.getCatalog(this.ruleset)?.arenas || [];
    if (arenas.length <= 1) return;
    const idx = arenas.findIndex(a => a.id === this.selectedArena);
    this.selectedArena = arenas[(idx + 1) % arenas.length].id;
  }

  private async startMatch(
    mode: 'pve12' | 'lobby4' | 'ranked',
    ruleset: AutoChessRuleset = this.ruleset,
    playerCount?: PracticePlayerCount,
  ): Promise<void> {
    await this.runBusy(async () => {
      if (!this.host.getCatalog(ruleset)) {
        const cat = await fetchAutoChessCatalog(ruleset);
        this.host.setCatalog(cat);
      }
      this.ruleset = ruleset;
      if (mode === 'ranked') {
        if (!this.host.getAccount()) {
          this.drawerOpen = false;
          this.modal = 'auth';
          this.host.stage.showToast('请先微信一键登录或登录账号再参加排位赛');
          return;
        }
        const res = await createRankedMatch({ arena_preset: this.selectedArena, ruleset });
        if (res.resumed) {
          const rsLabel = getRulesetDisplayName(ruleset);
          this.host.stage.showToast(`已为你恢复进行中的 8 人${rsLabel}排位赛`);
        }
        this.modal = 'none';
        this.host.openMatch(res.match);
        return;
      }
      const acc = this.host.getAccount();
      const playerName = acc?.display_name || getSavedPlayerName();
      const match = await createAutoChessMatch({
        mode,
        ruleset,
        arena_preset: this.selectedArena,
        player_name: playerName,
        ...(mode === 'lobby4' && playerCount ? { player_count: playerCount } : {}),
      });
      this.modal = 'none';
      this.host.openMatch(match);
    });
  }

  private launchMode(mode: LobbyModeDef): void {
    const action = mode.action;
    if (action.kind === 'autochess_practice') {
      this.selectRuleset(action.ruleset);
      this.practiceRuleset = action.ruleset;
      this.practicePlayerCount = null;
      this.drawerOpen = false;
      this.modal = 'practice';
      return;
    }
    if (action.kind === 'autochess_match') {
      if (action.matchMode === 'ranked' && this.host.openRanked) {
        this.selectRuleset(action.ruleset);
        this.drawerOpen = false;
        this.modal = 'none';
        this.host.openRanked(action.ruleset, this.selectedArena);
        return;
      }
      void this.startMatch(action.matchMode, action.ruleset);
      return;
    }
    if (action.kind === 'autochess_rooms') {
      if (!this.host.getAccount()) {
        this.drawerOpen = false;
        this.modal = 'auth';
        this.host.stage.showToast('多人联机需要先登录或微信一键登录');
        return;
      }
      this.selectRuleset(action.ruleset);
      this.host.openRooms(action.ruleset);
      return;
    }
    if (action.kind === 'classic') {
      if (!this.host.openClassic) return;
      if (!this.host.getAccount()) {
        this.drawerOpen = false;
        this.modal = 'auth';
        this.host.stage.showToast('登录后可保存经典角色和金币');
        return;
      }
      this.host.openClassic(action.classicMode);
      return;
    }
    if (action.kind === 'classic_melee') {
      if (!this.host.openClassicMelee) return;
      if (!this.host.getAccount()) {
        this.drawerOpen = false;
        this.modal = 'auth';
        this.host.stage.showToast('登录后可参与多队混战与保存金币');
        return;
      }
      this.host.openClassicMelee();
    }
  }

  private findActiveMatchForMode(mode: LobbyModeDef): AutoChessMatchSummary | null {
    if (mode.action.kind === 'autochess_practice') {
      const ruleset = mode.action.ruleset;
      return this.matches.find(
        m => m.phase !== 'finished' && m.mode === 'lobby4' && (m.ruleset ?? 'standard') === ruleset,
      ) ?? null;
    }
    if (mode.action.kind !== 'autochess_match') return null;
    const { ruleset, matchMode } = mode.action;
    return this.matches.find(
      m => m.phase !== 'finished' && m.mode === matchMode && (m.ruleset ?? 'standard') === ruleset,
    ) ?? null;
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

  private async loadLeaderboard(tier = this.lbTier, ruleset: AutoChessRuleset = this.ruleset): Promise<void> {
    this.ruleset = ruleset;
    this.lbTier = tier;
    this.lbScroll = 0;
    this.drawerOpen = false;
    this.modal = 'leaderboard';
    await this.runBusy(async () => {
      this.leaderboard = await fetchRankedLeaderboard(tier, 50, ruleset);
    });
  }

  render(): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const padX = Math.max(24, stage.safeLeft);
    const rightX = 1280 - Math.max(24, stage.safeRight);
    const layoutMode = stage.lobbySettings.layout;
    stage.menuBgmExpanded = true;

    const layoutSig = `${layoutMode}:${stage.lobbySettings.density}:${this.activeCategory ?? 'root'}`;
    if (this.lastLayoutSig !== layoutSig) {
      const prevParts = this.lastLayoutSig.split(':');
      const layoutOrTierChanged = prevParts[0] !== layoutMode || prevParts[2] !== (this.activeCategory ?? 'root');
      this.lastLayoutSig = layoutSig;
      if (layoutOrTierChanged) {
        this.resetStripScroll();
        this.activeFlatGroup = 'all';
        this.tierTransitionAt = Date.now();
      }
    }

    // Dynamic ambient backdrop tint based on active category / ruleset
    const backdropTint =
      this.activeCategory === 'classic'
        ? '#8f6b2e'
        : this.activeCategory === 'half_hs' || (layoutMode === 'grid_classic' && this.ruleset === 'half_hs')
          ? '#7c3ea8'
          : '#5844b4';
    stage.drawMenuBackdrop(ctx, backdropTint);

    this.renderTopBar(padX, layoutMode !== 'grid_classic');

    if (layoutMode === 'grid_classic') {
      this.renderClassicGrid(padX, rightX);
    } else {
      this.renderStripStage(padX, rightX, layoutMode);
    }

    // Collapsible right drawer for account & saved matches (in strip layouts)
    const drawerT = stage.stepModalSpring('lobby-drawer', layoutMode !== 'grid_classic' && this.drawerOpen);
    if (drawerT > 0.02) {
      this.renderAccountDrawer(drawerT, layoutMode !== 'grid_classic' && this.drawerOpen);
    }

    const authT = stage.stepModalSpring('lobby-auth', this.modal === 'auth');
    if (authT > 0.02) {
      this.renderAuthModal(authT, this.modal === 'auth');
    }
    const lbT = stage.stepModalSpring('lobby-lb', this.modal === 'leaderboard');
    if (lbT > 0.02) {
      this.renderLeaderboardModal(lbT, this.modal === 'leaderboard');
    }
    const practiceT = stage.stepModalSpring('lobby-practice', this.modal === 'practice');
    if (practiceT > 0.02) {
      this.renderPracticeModal(practiceT, this.modal === 'practice');
    }
    this.wikiModal.render(stage, this.host.getCatalog(this.ruleset), {
      getCatalog: ruleset => this.host.getCatalog(ruleset),
      setCatalog: cat => this.host.setCatalog(cat),
    });
  }

  private renderTopBar(padX: number, showDrawerToggle: boolean): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();
    const halfHs = this.ruleset === 'half_hs';
    const ranked = halfHs ? acc?.ranked_half_hs : acc?.ranked;

    fillRoundRect(ctx, 0, 0, 1280, 68, 0, THEME.surfaces.topbarBg);
    stage.drawTopbarSheen(ctx, 68);
    ctx.fillStyle = PALETTE.border;
    ctx.fillRect(0, 67, 1280, 1);

    stage.drawLogo(ctx, padX, 13, 42);
    drawClippedText(ctx, '星序自走棋', padX + 52, 24, 152, PALETTE.textMain, '700 22px "PingFang SC", sans-serif');
    drawClippedText(ctx, 'STARLIGHT ARENA', padX + 52, 49, 152, PALETTE.textMuted, '600 13px sans-serif');

    // Compact connection pill
    drawPill(
      ctx,
      padX + 196,
      19,
      118,
      30,
      this.connected ? 'rgba(72, 214, 141, 0.14)' : 'rgba(241, 108, 141, 0.16)',
      this.connected ? PALETTE.emerald : PALETTE.rose,
      this.connected ? '● 引擎在线' : '○ 未连接',
      this.connected ? PALETTE.emerald : PALETTE.rose,
      14,
    );

    // Right actions (anchored clear of WeChat capsule + "更多游戏" floating pill)
    let rx = stage.topbarRightEdge;
    rx -= 90;
    drawButton(stage, ctx, { x: rx, y: 14, w: 90, h: 40 }, '百科图鉴', () => {
      this.modal = 'none';
      this.drawerOpen = false;
      this.wikiModal.open('units', undefined, undefined, this.ruleset);
    }, { fontSize: 16, menuFeedback: true, menuCue: 'menu_open' });

    rx -= 98;
    drawButton(stage, ctx, { x: rx, y: 14, w: 90, h: 40 }, '故事阅读', () => {
      this.modal = 'none';
      this.drawerOpen = false;
      this.wikiModal.open('stories', undefined, undefined, this.ruleset);
    }, { fontSize: 16, border: PALETTE.cyan, color: PALETTE.cyan, menuFeedback: true, menuCue: 'menu_open' });

    rx -= 86;
    drawButton(stage, ctx, { x: rx, y: 14, w: 78, h: 40 }, '排行榜', () => {
      void this.loadLeaderboard('all', this.ruleset);
    }, { fontSize: 16, border: PALETTE.goldSoft, color: PALETTE.gold, disabled: !this.connected || this.busy, menuFeedback: true, menuCue: 'menu_open' });

    if (showDrawerToggle) {
      const activeSaves = this.matches.filter(m => m.phase !== 'finished').length;
      const drawerLabel = activeSaves > 0 ? `战局档案(${activeSaves})` : '战局档案';
      rx -= 114;
      drawButton(stage, ctx, { x: rx, y: 14, w: 106, h: 40 }, drawerLabel, () => {
        this.modal = 'none';
        this.drawerOpen = !this.drawerOpen;
        this.host.stage.pulseMenuMotion(260);
      }, {
        fontSize: 15,
        bg: this.drawerOpen ? PALETTE.violetDark : activeSaves > 0 ? THEME.surfaces.dockActiveBg : PALETTE.bgCard,
        border: this.drawerOpen ? PALETTE.gold : activeSaves > 0 ? PALETTE.violet : PALETTE.borderBright,
        color: this.drawerOpen ? THEME.surfaces.activeTabText : PALETTE.textMain,
        menuFeedback: true,
        menuCue: this.drawerOpen ? 'menu_close' : 'menu_open',
        active: this.drawerOpen,
      });
    }

    rx -= 142;
    const accLabel = acc ? `${acc.display_name}${acc.wx_bound ? '[微]' : ''}` : '登录 / 绑定';
    drawButton(stage, ctx, { x: rx, y: 14, w: 134, h: 40 }, accLabel, () => {
      this.drawerOpen = false;
      this.modal = 'auth';
    }, {
      fontSize: 16,
      bg: acc ? PALETTE.bgCard : PALETTE.violetDark,
      border: acc ? PALETTE.violet : PALETTE.violet,
      disabled: !this.connected || this.busy,
      menuFeedback: true,
      menuCue: 'menu_open',
    });

    if (ranked) {
      rx -= 154;
      const rk = ranked.rank_info;
      if (rx > padX + 320) {
        const rsTag = halfHs ? '觉醒' : '常态';
        drawButton(stage, ctx, { x: rx, y: 14, w: 146, h: 40 }, `${rsTag}·${rk.full_label}`, () => {
          if (this.host.openRanked) {
            this.drawerOpen = false;
            this.modal = 'none';
            this.host.openRanked(this.ruleset, this.selectedArena);
          } else {
            void this.loadLeaderboard('all', this.ruleset);
          }
        }, {
          fontSize: 15,
          bg: PALETTE.bgCard,
          border: tierColor(rk.tier_id),
          color: tierColor(rk.tier_id),
          menuFeedback: true,
          menuCue: 'menu_open',
        });
      }
    }
  }

  private renderStripStage(padX: number, rightX: number, layoutMode: 'strip_two_tier' | 'strip_flat'): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const stageW = rightX - padX;
    const density = stage.lobbySettings.density;
    const swipeMode = stage.lobbySettings.swipeMode;
    const minimal = stage.feedback.settings.quality === 'minimal';
    const now = Date.now();

    const isTwoTier = layoutMode === 'strip_two_tier';
    const isL1 = isTwoTier && this.activeCategory === null;
    const activeCat = this.activeCategory ? getCategoryById(this.activeCategory) : null;
    const visibleModes = isTwoTier && activeCat ? getModesByCategory(activeCat.id) : LOBBY_MODES;
    const itemCount = isL1 ? LOBBY_CATEGORIES.length : visibleModes.length;

    const subBarY = 78;
    const subBarH = 48;
    const viewport: Rect = { x: padX, y: 136, w: stageW, h: 492 };
    const metrics = getStripMetrics(viewport.w, itemCount, density);
    this.stepStripAnimation(metrics.maxScroll);

    // Context Sub-bar
    fillRoundRect(ctx, padX, subBarY, stageW, subBarH, 12, THEME.surfaces.glassFill);
    strokeRoundRect(ctx, padX, subBarY, stageW, subBarH, 12, activeCat ? hexToRgba(themeAccent(activeCat.accent), 0.55) : PALETTE.border, 1.2);

    if (isL1) {
      drawClippedText(ctx, '选择对战体系', padX + 18, subBarY + 24, 150, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');
      drawClippedText(
        ctx,
        '三大玩法体系 · 点选竖条展开具体玩法（可在设置中切换单级平铺或调节竖条宽度）',
        padX + 162,
        subBarY + 24,
        stageW - 310,
        PALETTE.textSub,
        '15px "PingFang SC", sans-serif',
      );
      drawButton(stage, ctx, { x: rightX - 146, y: subBarY + 5, w: 136, h: 38 }, '⚙ 主页样式', () => {
        stage.setSettingsOpen(true);
      }, { fontSize: 16, border: PALETTE.cyan, color: PALETTE.cyan, menuFeedback: true, menuCue: 'menu_open' });
    } else if (isTwoTier && activeCat) {
      const catAccent = themeAccent(activeCat.accent);
      drawButton(stage, ctx, { x: padX + 10, y: subBarY + 7, w: 112, h: 34 }, '← 返回体系', () => {
        this.leaveCategory();
      }, { fontSize: 15, bg: PALETTE.bgCard, border: PALETTE.borderBright, menuFeedback: true, menuCue: 'menu_close' });

      drawPill(ctx, padX + 132, subBarY + 10, 166, 28, hexToRgba(catAccent, 0.16), catAccent, activeCat.title, catAccent, 15);
      const isAutoChess = activeCat.id === 'standard' || activeCat.id === 'half_hs';
      const rightReserve = isAutoChess ? 378 : 148;
      drawClippedText(
        ctx,
        activeCat.summaryBar,
        padX + 310,
        subBarY + 24,
        Math.max(120, stageW - 320 - rightReserve),
        PALETTE.textSub,
        '15px "PingFang SC", sans-serif',
      );

      if (isAutoChess) {
        const arena = this.currentArena();
        drawClippedText(
          ctx,
          `棋盘：${arena ? arena.name : this.selectedArena}`,
          rightX - 236,
          subBarY + 24,
          140,
          PALETTE.textMain,
          '600 15px "PingFang SC", sans-serif',
          'right',
          'middle',
        );
        drawButton(stage, ctx, { x: rightX - 226, y: subBarY + 7, w: 102, h: 34 }, '切换棋盘', () => this.cycleArena(), {
          fontSize: 15,
          disabled: (this.host.getCatalog(this.ruleset)?.arenas.length || 0) <= 1,
          menuFeedback: true,
          menuCue: 'menu_tab',
        });
        drawButton(stage, ctx, { x: rightX - 116, y: subBarY + 7, w: 106, h: 34 }, '本模式排行', () => {
          void this.loadLeaderboard('all', this.ruleset);
        }, {
          fontSize: 15,
          border: PALETTE.goldSoft,
          color: PALETTE.gold,
          disabled: !this.connected || this.busy,
          menuFeedback: true,
          menuCue: 'menu_open',
        });
      } else {
        drawButton(stage, ctx, { x: rightX - 134, y: subBarY + 7, w: 124, h: 34 }, '⚙ 主页样式', () => {
          stage.setSettingsOpen(true);
        }, { fontSize: 15, border: PALETTE.cyan, color: PALETTE.cyan, menuFeedback: true, menuCue: 'menu_open' });
      }
    } else {
      // Flat mode: 4 group anchor pills + arena toggle + style shortcut
      const anchors: Array<{ id: 'all' | LobbyCategoryId; label: string; accent: string }> = [
        { id: 'all', label: `全部玩法(${LOBBY_MODES.length})`, accent: PALETTE.violet },
        { id: 'standard', label: '常态自走棋', accent: LOBBY_CATEGORIES[0].accent },
        { id: 'half_hs', label: '觉醒自走棋', accent: LOBBY_CATEGORIES[1].accent },
        { id: 'classic', label: '经典对决', accent: LOBBY_CATEGORIES[2].accent },
      ];
      let ax = padX + 10;
      anchors.forEach(a => {
        const bw = a.id === 'all' ? 116 : 106;
        const active = this.activeFlatGroup === a.id;
        drawButton(stage, ctx, { x: ax, y: subBarY + 7, w: bw, h: 34 }, a.label, () => {
          this.activeFlatGroup = a.id;
          if (a.id === 'all') {
            this.animateStripTo(0, metrics.maxScroll);
          } else {
            if (a.id === 'standard' || a.id === 'half_hs') this.selectRuleset(a.id);
            const idx = getFlatCategoryStartIndex(a.id);
            const target = getItemScrollOffset(idx, viewport.w, metrics, 'start');
            this.animateStripTo(target, metrics.maxScroll);
          }
        }, {
          fontSize: 15,
          bg: active ? hexToRgba(a.accent, 0.24) : PALETTE.bgCard,
          border: active ? a.accent : PALETTE.border,
          color: active ? PALETTE.textMain : PALETTE.textSub,
          menuFeedback: true,
          menuCue: 'menu_tab',
          active,
        });
        ax += bw + 8;
      });

      const arena = this.currentArena();
      drawClippedText(
        ctx,
        `自走棋棋盘：${arena ? arena.name : this.selectedArena}`,
        rightX - 220,
        subBarY + 24,
        175,
        PALETTE.textSub,
        '15px "PingFang SC", sans-serif',
        'right',
        'middle',
      );
      drawButton(stage, ctx, { x: rightX - 210, y: subBarY + 7, w: 96, h: 34 }, '切换棋盘', () => this.cycleArena(), {
        fontSize: 15,
        disabled: (this.host.getCatalog(this.ruleset)?.arenas.length || 0) <= 1,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });
      drawButton(stage, ctx, { x: rightX - 106, y: subBarY + 5, w: 96, h: 38 }, '⚙ 样式', () => {
        stage.setSettingsOpen(true);
      }, { fontSize: 16, border: PALETTE.cyan, color: PALETTE.cyan, menuFeedback: true, menuCue: 'menu_open' });
    }

    // Horizontal ScrollZone for strip carousel
    if (metrics.maxScroll > 0) {
      stage.addScrollZone({
        ...viewport,
        key: 'lobby-strips',
        axis: 'x',
        contentWidth: metrics.contentW,
        contentHeight: viewport.h,
        getOffset: () => this.stripScroll,
        onScroll: next => {
          this.stripAnimStartAt = -Infinity;
          this.stripScroll = next;
        },
        onScrollEnd: velocity => {
          if (swipeMode === 'snap') {
            const snap = computeStripSnapTarget(this.stripScroll, velocity, viewport.w, metrics, itemCount);
            this.animateStripTo(snap.offset, metrics.maxScroll);
          } else if (Math.abs(velocity) > 80) {
            const coast = this.stripScroll - velocity * 0.14;
            this.animateStripTo(coast, metrics.maxScroll);
          }
        },
      });
    }

    // Find centered item index for subtle focus highlight & pagination dot
    const viewportCenter = this.stripScroll + viewport.w / 2;
    let focusedIndex = 0;
    let bestCenterDist = Infinity;
    for (let i = 0; i < itemCount; i += 1) {
      const cx = metrics.leadingPad + i * metrics.step + metrics.cardW / 2;
      const dist = Math.abs(cx - viewportCenter);
      if (dist < bestCenterDist) {
        bestCenterDist = dist;
        focusedIndex = i;
      }
    }

    // Clip and render vertical strips
    const cardY = viewport.y + 8;
    const cardH = viewport.h - 16;
    ctx.save();
    try {
      ctx.beginPath();
      ctx.rect(viewport.x, viewport.y, viewport.w, viewport.h);
      ctx.clip();

      if (isL1) {
        LOBBY_CATEGORIES.forEach((cat, idx) => {
          const x = viewport.x + metrics.leadingPad + idx * metrics.step - this.stripScroll;
          if (x + metrics.cardW <= viewport.x || x >= viewport.x + viewport.w) return;
          const enterProgress = minimal ? 1 : easeOutCubic(clamp01((now - this.tierTransitionAt - idx * 36) / 160));
          this.renderCategoryStripCard(
            cat,
            { x, y: cardY, w: metrics.cardW, h: cardH },
            viewport,
            idx,
            focusedIndex === idx && metrics.maxScroll > 0,
            enterProgress,
          );
        });
      } else {
        visibleModes.forEach((m, idx) => {
          const x = viewport.x + metrics.leadingPad + idx * metrics.step - this.stripScroll;
          if (x + metrics.cardW <= viewport.x || x >= viewport.x + viewport.w) return;
          const enterProgress = minimal ? 1 : easeOutCubic(clamp01((now - this.tierTransitionAt - idx * 28) / 150));
          this.renderModeStripCard(
            m,
            { x, y: cardY, w: metrics.cardW, h: cardH },
            viewport,
            idx,
            focusedIndex === idx && metrics.maxScroll > 0,
            !isTwoTier,
            enterProgress,
          );
        });
      }

      // Soft edge gradients when scrollable
      if (metrics.maxScroll > 0) {
        if (this.stripScroll > 6) {
          const leftFade = ctx.createLinearGradient(viewport.x, 0, viewport.x + 54, 0);
          leftFade.addColorStop(0, `rgba(${THEME.surfaces.edgeFadeRgb}, 0.88)`);
          leftFade.addColorStop(1, `rgba(${THEME.surfaces.edgeFadeRgb}, 0)`);
          ctx.fillStyle = leftFade;
          ctx.fillRect(viewport.x, viewport.y, 54, viewport.h);
        }
        if (this.stripScroll < metrics.maxScroll - 6) {
          const rightFade = ctx.createLinearGradient(viewport.x + viewport.w - 54, 0, viewport.x + viewport.w, 0);
          rightFade.addColorStop(0, `rgba(${THEME.surfaces.edgeFadeRgb}, 0)`);
          rightFade.addColorStop(1, `rgba(${THEME.surfaces.edgeFadeRgb}, 0.88)`);
          ctx.fillStyle = rightFade;
          ctx.fillRect(viewport.x + viewport.w - 54, viewport.y, 54, viewport.h);
        }
      }
    } finally {
      ctx.restore();
    }

    // Left / Right edge step chevron buttons when scrollable (registered after cards for tap priority)
    if (metrics.maxScroll > 0) {
      const midY = viewport.y + viewport.h / 2;
      if (this.stripScroll > 6) {
        drawCircleButton(stage, ctx, { cx: viewport.x + 26, cy: midY, r: 22 }, '‹', () => {
          const targetIdx = Math.max(0, focusedIndex - 1);
          this.animateStripTo(getItemScrollOffset(targetIdx, viewport.w, metrics, 'center'), metrics.maxScroll);
        }, { bg: THEME.surfaces.dockBg, border: PALETTE.goldSoft, color: PALETTE.gold, fontSize: 24, menuFeedback: true });
      }
      if (this.stripScroll < metrics.maxScroll - 6) {
        drawCircleButton(stage, ctx, { cx: viewport.x + viewport.w - 26, cy: midY, r: 22 }, '›', () => {
          const targetIdx = Math.min(itemCount - 1, focusedIndex + 1);
          this.animateStripTo(getItemScrollOffset(targetIdx, viewport.w, metrics, 'center'), metrics.maxScroll);
        }, { bg: THEME.surfaces.dockBg, border: PALETTE.goldSoft, color: PALETTE.gold, fontSize: 24, menuFeedback: true });
      }
    }

    // Bottom progress & pagination bar (positioned clear of bottom-left BGM/Settings dock at y=678)
    this.renderCarouselFooter(padX, rightX, metrics, itemCount, focusedIndex, isL1);
  }

  private renderCategoryStripCard(
    cat: LobbyCategoryDef,
    rect: Rect,
    viewport: Rect,
    idx: number,
    focused: boolean,
    enterProgress: number,
  ): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();
    const childCount = getModesByCategory(cat.id).length;

    let liveMeta = `包含 ${childCount} 种细分玩法`;
    if (cat.ruleset && acc) {
      const rkProfile = cat.ruleset === 'half_hs' ? acc.ranked_half_hs : acc.ranked;
      if (rkProfile) {
        liveMeta = `${rkProfile.rank_info.full_label} · ${rkProfile.total_lp} LP · ${rkProfile.coins}币`;
      }
    } else if (cat.id === 'classic') {
      liveMeta = acc ? '已登录 · 金币与角色进度互通' : '登录后可解锁角色与保存战绩';
    }

    this.drawVerticalStripShell(
      rect,
      viewport,
      {
        accent: cat.accent,
        emblem: cat.emblem,
        badge: cat.badge,
        topRight: cat.en,
        title: cat.title,
        tagline: cat.tagline,
        desc: cat.desc,
        highlights: cat.highlights,
        liveMeta,
        ctaLabel: `查看 ${childCount} 种玩法 →`,
        focused,
        enterProgress,
        shimmerOffset: idx * 1600,
      },
      () => this.enterCategory(cat.id),
    );
  }

  private renderModeStripCard(
    mode: LobbyModeDef,
    rect: Rect,
    viewport: Rect,
    idx: number,
    focused: boolean,
    showCategoryTag: boolean,
    enterProgress: number,
  ): void {
    const activeMatch = this.findActiveMatchForMode(mode);
    const isPractice = mode.action.kind === 'autochess_practice';
    const isRanked = mode.action.kind === 'autochess_match' && mode.action.matchMode === 'ranked';
    const liveMeta = activeMatch
      ? isPractice
        ? `存档进行中：${activeMatch.player_count || 4}人演习 R${activeMatch.round_num}（档案可续玩）`
        : `进行中：第 ${activeMatch.round_num} 回合 · HP ${activeMatch.hp}`
      : mode.requiresAuth
        ? (this.host.getAccount() ? '已登录 · 可立即参与' : '需要微信登录或账号登录')
        : '访客与账号均可直接开局';

    this.drawVerticalStripShell(
      rect,
      viewport,
      {
        accent: mode.accent,
        emblem: mode.emblem,
        badge: showCategoryTag ? `${mode.categoryTag} · ${mode.badge}` : mode.badge,
        topRight: mode.en,
        title: mode.title,
        tagline: mode.tagline,
        desc: mode.desc,
        highlights: mode.highlights,
        liveMeta,
        ctaLabel: isPractice
          ? '选择人数开局 →'
          : isRanked && this.host.openRanked
            ? (activeMatch ? '进入排位 · 可续玩 →' : '进入排位主页 →')
            : activeMatch
              ? '继续对局 →'
              : '点击进入 →',
        focused,
        hasActiveSave: Boolean(activeMatch),
        enterProgress,
        shimmerOffset: idx * 1150,
      },
      () => this.launchMode(mode),
    );
  }

  private drawVerticalStripShell(
    rect: Rect,
    viewport: Rect,
    spec: {
      accent: string;
      emblem: string;
      badge: string;
      topRight: string;
      title: string;
      tagline: string;
      desc: string;
      highlights: readonly string[];
      liveMeta: string;
      ctaLabel: string;
      focused: boolean;
      hasActiveSave?: boolean;
      enterProgress: number;
      shimmerOffset: number;
    },
    onTap: () => void,
  ): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const minimal = stage.feedback.settings.quality === 'minimal';
    const enter = minimal ? 1 : Math.max(0, Math.min(1, spec.enterProgress));
    if (enter <= 0.01) return;

    const compact = rect.w < 270;
    const pressed = stage.isPressed(rect);
    const key = `strip:${spec.title}:${Math.round(rect.w)}`;
    const pressScale = stage.getPressScale(key, pressed);
    const slideY = minimal ? 0 : (1 - enter) * 18;
    const scale = minimal ? 1 : pressScale * (0.97 + 0.03 * enter);
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2 + slideY;

    ctx.save();
    try {
      ctx.globalAlpha *= enter;
      if (slideY !== 0 || scale !== 1) {
        ctx.translate(cx, cy);
        if (scale !== 1) ctx.scale(scale, scale);
        ctx.translate(-rect.x - rect.w / 2, -rect.y - rect.h / 2);
      }

      // Card body gradient
      const accent = themeAccent(spec.accent);
      const bgGrad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
      bgGrad.addColorStop(0, THEME.surfaces.cardGradTop);
      bgGrad.addColorStop(0.45, THEME.surfaces.cardGradMid);
      bgGrad.addColorStop(1, THEME.surfaces.cardGradBottom);
      fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 16, bgGrad);

      // Clipped interior decorative glow & rings
      ctx.save();
      try {
        roundRectPath(ctx, rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, 15);
        ctx.clip();

        const topGlow = ctx.createRadialGradient(
          rect.x + rect.w / 2,
          rect.y + 106,
          12,
          rect.x + rect.w / 2,
          rect.y + 106,
          rect.w * 0.72,
        );
        topGlow.addColorStop(0, hexToRgba(accent, spec.focused ? (THEME.isLight ? 0.16 : 0.24) : (THEME.isLight ? 0.10 : 0.16)));
        topGlow.addColorStop(1, hexToRgba(accent, 0));
        ctx.fillStyle = topGlow;
        ctx.fillRect(rect.x, rect.y, rect.w, 240);

        // Subtle ornamental orbital rings behind emblem
        ctx.strokeStyle = hexToRgba(accent, 0.18);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(rect.x + rect.w / 2, rect.y + 122, compact ? 54 : 64, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = hexToRgba(accent, 0.12);
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.arc(rect.x + rect.w / 2, rect.y + 122, compact ? 72 : 86, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Top accent bar
        fillRoundRect(ctx, rect.x + 16, rect.y + 8, rect.w - 32, 4, 2, accent);
      } finally {
        ctx.restore();
      }

      // Outer border
      strokeRoundRect(
        ctx,
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        16,
        spec.focused ? accent : hexToRgba(accent, 0.58),
        spec.focused ? 2.2 : 1.4,
      );

      // Top badge & English subtitle
      const pad = compact ? 12 : 16;
      const badgeW = Math.min(rect.w - pad * 2, compact ? 124 : spec.badge.length > 6 ? 138 : 114);
      drawPill(ctx, rect.x + pad, rect.y + 22, badgeW, 26, hexToRgba(accent, 0.16), accent, spec.badge, accent, compact ? 13 : 14);
      if (!compact) {
        drawClippedText(
          ctx,
          spec.topRight,
          rect.x + rect.w - pad,
          rect.y + 35,
          rect.w - badgeW - pad * 2 - 8,
          PALETTE.textMuted,
          '700 12px sans-serif',
          'right',
          'middle',
        );
      }

      // Hero emblem medallion
      const emblemR = compact ? 36 : 42;
      drawEmblemBadge(ctx, rect.x + rect.w / 2, rect.y + 122, emblemR, spec.emblem, spec.accent, spec.accent);

      // Title & tagline
      drawClippedText(
        ctx,
        spec.title,
        rect.x + rect.w / 2,
        rect.y + 190,
        rect.w - pad * 2,
        PALETTE.textMain,
        `700 ${compact ? 21 : 24}px "PingFang SC", sans-serif`,
        'center',
        'middle',
      );
      drawClippedText(
        ctx,
        spec.tagline,
        rect.x + rect.w / 2,
        rect.y + 219,
        rect.w - pad * 2,
        spec.accent,
        `600 ${compact ? 14 : 15}px "PingFang SC", sans-serif`,
        'center',
        'middle',
      );

      // Hair divider
      ctx.fillStyle = hexToRgba(spec.accent, 0.25);
      ctx.fillRect(rect.x + pad + 8, rect.y + 238, rect.w - (pad + 8) * 2, 1);

      // Plain-language description
      drawWrappedText(
        ctx,
        spec.desc,
        rect.x + pad,
        rect.y + 250,
        rect.w - pad * 2,
        compact ? 22 : 24,
        PALETTE.textSub,
        `${compact ? 14 : 16}px "PingFang SC", sans-serif`,
        compact ? 5 : 4,
      );

      // Highlight feature pills
      const tagCount = Math.min(compact ? 2 : 3, spec.highlights.length);
      if (tagCount > 0) {
        const tagGap = 6;
        const availW = rect.w - pad * 2;
        const tagW = Math.floor((availW - tagGap * (tagCount - 1)) / tagCount);
        const tagY = rect.y + rect.h - 114;
        for (let i = 0; i < tagCount; i += 1) {
          drawPill(
            ctx,
            rect.x + pad + i * (tagW + tagGap),
            tagY,
            tagW,
            24,
            THEME.surfaces.subtleFill,
            PALETTE.border,
            spec.highlights[i],
            PALETTE.textSub,
            13,
          );
        }
      }

      // Live meta line
      drawClippedText(
        ctx,
        spec.liveMeta,
        rect.x + rect.w / 2,
        rect.y + rect.h - 72,
        rect.w - pad * 2,
        spec.hasActiveSave ? PALETTE.emerald : PALETTE.textMuted,
        `${spec.hasActiveSave ? '700' : '500'} 14px "PingFang SC", sans-serif`,
        'center',
        'middle',
      );

      // Bottom CTA footer bar
      const ctaY = rect.y + rect.h - 54;
      const ctaH = 40;
      fillRoundRect(ctx, rect.x + pad, ctaY, rect.w - pad * 2, ctaH, 10, hexToRgba(accent, spec.hasActiveSave ? 0.24 : 0.15));
      strokeRoundRect(ctx, rect.x + pad, ctaY, rect.w - pad * 2, ctaH, 10, accent, 1.3);
      const bob = minimal ? 0 : Math.sin(Date.now() * 0.004 + spec.shimmerOffset * 0.001) * 2;
      drawClippedText(
        ctx,
        spec.ctaLabel,
        rect.x + rect.w / 2 + bob,
        ctaY + ctaH / 2,
        rect.w - pad * 2 - 12,
        accent,
        '700 17px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
    } finally {
      ctx.restore();
    }

    // Clamped hit region inside carousel viewport so off-screen edges never hijack taps
    const hitLeft = Math.max(rect.x, viewport.x);
    const hitRight = Math.min(rect.x + rect.w, viewport.x + viewport.w);
    if (hitRight - hitLeft > 12) {
      stage.addHitRegion({
        x: hitLeft,
        y: rect.y,
        w: hitRight - hitLeft,
        h: rect.h,
        menuFeedback: true,
        menuCue: 'menu_tab',
        onTap,
      });
    }
  }

  private renderCarouselFooter(
    padX: number,
    rightX: number,
    metrics: StripLayoutMetrics,
    itemCount: number,
    focusedIndex: number,
    isL1: boolean,
  ): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const footerY = 646;
    const centerX = (padX + rightX) / 2;

    if (metrics.maxScroll > 0) {
      // Progress track + clickable dots
      const trackW = 280;
      const trackX = centerX - trackW / 2;
      fillRoundRect(ctx, trackX, footerY - 8, trackW, 5, 2.5, THEME.surfaces.scrollTrack);
      const thumbW = Math.max(36, Math.round(trackW * ((rightX - padX) / metrics.contentW)));
      const thumbX = trackX + Math.round((this.stripScroll / metrics.maxScroll) * (trackW - thumbW));
      fillRoundRect(ctx, thumbX, footerY - 8, thumbW, 5, 2.5, PALETTE.gold);

      // Pagination dots beneath track
      const dotGap = 16;
      const dotsW = (itemCount - 1) * dotGap;
      const startX = centerX - dotsW / 2;
      for (let i = 0; i < itemCount; i += 1) {
        const dx = startX + i * dotGap;
        const active = i === focusedIndex;
        ctx.fillStyle = active ? PALETTE.gold : THEME.surfaces.scrollTrack;
        ctx.beginPath();
        ctx.arc(dx, footerY + 10, active ? 4.2 : 2.8, 0, Math.PI * 2);
        ctx.fill();
        stage.addHitRegion({
          x: dx - 8,
          y: footerY,
          w: 16,
          h: 20,
          menuFeedback: true,
          menuCue: 'menu_tab',
          onTap: () => {
            this.animateStripTo(getItemScrollOffset(i, rightX - padX, metrics, 'center'), metrics.maxScroll);
          },
        });
      }

      drawClippedText(
        ctx,
        '← 左右滑动切换竖条 · 点击进入 →',
        rightX - 10,
        footerY + 2,
        280,
        PALETTE.textMuted,
        '14px "PingFang SC", sans-serif',
        'right',
        'middle',
      );
    } else {
      const hint = isL1
        ? '点选任意体系竖条展开具体玩法 · 右上「战局档案」可查看存档'
        : '点选任意竖条直接开启对局 · 左上可返回切换其他体系';
      drawClippedText(
        ctx,
        hint,
        centerX,
        footerY + 2,
        rightX - padX - 360,
        PALETTE.textMuted,
        '15px "PingFang SC", sans-serif',
        'center',
        'middle',
      );
    }
  }

  private renderAccountDrawer(drawerT: number, interactive: boolean): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const minimal = stage.feedback.settings.quality === 'minimal';
    const dw = 468;
    const dy = 68;
    const dh = 720 - dy;
    const slideOffset = minimal ? 0 : (1 - drawerT) * (dw + 24);
    const dx = 1280 - dw + slideOffset;

    ctx.save();
    try {
      ctx.globalAlpha *= drawerT;
      fillRoundRect(ctx, 0, dy, 1280, dh, 0, THEME.surfaces.scrimLight);
      if (interactive) {
        stage.addHitRegion({
          x: 0,
          y: dy,
          w: 1280,
          h: dh,
          menuFeedback: true,
          menuCue: 'menu_close',
          onTap: () => { this.drawerOpen = false; },
        });
      }

      fillRoundRect(ctx, dx, dy, dw, dh, 0, THEME.surfaces.glassFillSolid);
      ctx.fillStyle = PALETTE.borderBright;
      ctx.fillRect(dx, dy, 1.5, dh);
      if (interactive) {
        stage.addHitRegion({ x: dx, y: dy, w: dw, h: dh, onTap: () => {} });
      }

      drawClippedText(ctx, '指挥官档案与存档战局', dx + 20, dy + 28, dw - 86, PALETTE.gold, '700 21px "PingFang SC", sans-serif');
      drawButton(stage, ctx, { x: dx + dw - 54, y: dy + 10, w: 38, h: 34 }, '✕', () => {
        this.drawerOpen = false;
      }, { fontSize: 18, disabled: !interactive, menuFeedback: true, menuCue: 'menu_close' });

      this.renderAccountAndMatchesContent(
        { x: dx + 14, y: dy + 54, w: dw - 28, h: dh - 68 },
        'lobby-drawer-matches',
        interactive,
      );
    } finally {
      ctx.restore();
    }
  }

  private renderAccountAndMatchesContent(bounds: Rect, scrollKey: string, interactive: boolean): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const acc = this.host.getAccount();

    // Account summary card
    const accCardH = acc ? 168 : 144;
    fillRoundRect(ctx, bounds.x, bounds.y, bounds.w, accCardH, 10, PALETTE.bgCard);
    strokeRoundRect(ctx, bounds.x, bounds.y, bounds.w, accCardH, 10, PALETTE.border, 1);

    if (acc) {
      drawClippedText(ctx, acc.display_name, bounds.x + 14, bounds.y + 24, bounds.w - 110, PALETTE.textMain, '700 21px "PingFang SC", sans-serif');
      drawClippedText(ctx, `@${acc.username}`, bounds.x + 14, bounds.y + 50, bounds.w - 110, PALETTE.textMuted, '15px sans-serif');
      const st = acc.stats;
      drawClippedText(
        ctx,
        `对局 ${st.games} · 吃鸡 ${st.wins} · 前半段 ${st.top2} · 试炼通关 ${st.pve_clears}`,
        bounds.x + 14,
        bounds.y + 80,
        bounds.w - 28,
        PALETTE.textSub,
        '15px "PingFang SC", sans-serif',
      );
      if (acc.ranked) {
        const rk = acc.ranked.rank_info;
        drawClippedText(
          ctx,
          `常态排位：${rk.full_label} (${acc.ranked.total_lp} LP) · ${acc.ranked.coins}币 · 保段${acc.ranked.shield_cards}`,
          bounds.x + 14,
          bounds.y + 112,
          bounds.w - 28,
          tierColor(rk.tier_id),
          '700 15px "PingFang SC", sans-serif',
        );
      }
      if (acc.ranked_half_hs) {
        const rk2 = acc.ranked_half_hs.rank_info;
        drawClippedText(
          ctx,
          `觉醒排位：${rk2.full_label} (${acc.ranked_half_hs.total_lp} LP) · ${acc.ranked_half_hs.coins}币 · 保段${acc.ranked_half_hs.shield_cards}`,
          bounds.x + 14,
          bounds.y + 140,
          bounds.w - 28,
          tierColor(rk2.tier_id),
          '700 15px "PingFang SC", sans-serif',
        );
      }
      drawButton(stage, ctx, { x: bounds.x + bounds.w - 92, y: bounds.y + 12, w: 78, h: 34 }, '账号', () => {
        this.drawerOpen = false;
        this.modal = 'auth';
      }, { fontSize: 15, disabled: !interactive, menuFeedback: true, menuCue: 'menu_open' });
    } else {
      drawClippedText(ctx, `访客：${getSavedPlayerName()}`, bounds.x + 14, bounds.y + 24, bounds.w - 28, PALETTE.textMain, '700 20px "PingFang SC", sans-serif');
      drawWrappedText(ctx, '点击「微信一键登录」即可保存常态与觉醒双天梯段位、解锁联机房，也可绑定已有 Web 端账号。', bounds.x + 14, bounds.y + 44, bounds.w - 28, 22, PALETTE.textSub, '15px "PingFang SC", sans-serif', 2);
      drawButton(stage, ctx, { x: bounds.x + 14, y: bounds.y + 98, w: bounds.w - 28, h: 36 }, '微信一键登录 / 绑定账号', () => {
        this.drawerOpen = false;
        this.modal = 'auth';
      }, { fontSize: 16, bg: PALETTE.violetDark, border: '#a995ff', disabled: !interactive, menuFeedback: true, menuCue: 'menu_open' });
    }

    // Saved matches list
    const listHeaderY = bounds.y + accCardH + 16;
    drawClippedText(ctx, `存档战局 (${this.matches.length})`, bounds.x + 4, listHeaderY + 14, 240, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');
    drawButton(stage, ctx, { x: bounds.x + bounds.w - 78, y: listHeaderY - 2, w: 78, h: 32 }, '刷新', () => {
      void this.refreshAll();
    }, { fontSize: 15, disabled: !interactive || this.loading || this.busy, menuFeedback: true, menuCue: 'menu_tab' });

    const listRect = {
      x: bounds.x,
      y: listHeaderY + 38,
      w: bounds.w,
      h: Math.max(80, bounds.y + bounds.h - (listHeaderY + 38)),
    };
    const itemH = 84;
    const itemGap = 10;
    const totalH = this.matches.length * (itemH + itemGap);
    if (interactive) {
      stage.addScrollZone({
        ...listRect,
        key: scrollKey,
        contentHeight: totalH,
        getOffset: () => this.matchScroll,
        onScroll: next => {
          this.matchScroll = next;
        },
      });
    }

    ctx.save();
    try {
      ctx.beginPath();
      ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
      ctx.clip();

      if (this.loading) {
        drawClippedText(ctx, '正在加载存档…', listRect.x + listRect.w / 2, listRect.y + 56, listRect.w, PALETTE.textMuted, '17px "PingFang SC", sans-serif', 'center', 'middle');
      } else if (this.matches.length === 0) {
        drawWrappedText(ctx, '暂无未结束或已保存的单人战局。\n选择主页模式竖条即可开启新对局。', listRect.x + 10, listRect.y + 20, listRect.w - 20, 25, PALETTE.textMuted, '16px "PingFang SC", sans-serif', 3);
      } else {
        this.matches.forEach((m, idx) => {
          const iy = listRect.y + idx * (itemH + itemGap) - this.matchScroll;
          if (iy + itemH < listRect.y || iy > listRect.y + listRect.h) return;
          fillRoundRect(ctx, listRect.x, iy, listRect.w, itemH, 10, PALETTE.bgCard);
          strokeRoundRect(ctx, listRect.x, iy, listRect.w, itemH, 10, PALETTE.border, 1);
          const modeTitle =
            m.mode === 'ranked'
              ? '8人排位'
              : m.mode === 'pve12'
                ? '星界试炼'
                : `${m.player_count || 4}人演习`;
          const rulesetPrefix = m.ruleset === 'half_hs' ? '觉醒 · ' : '常态 · ';
          drawClippedText(ctx, `${rulesetPrefix}${modeTitle} · R${m.round_num}`, listRect.x + 14, iy + 27, listRect.w - 154, PALETTE.textMain, '700 18px "PingFang SC", sans-serif');
          drawClippedText(ctx, `阶段 ${m.phase} · HP ${m.hp}`, listRect.x + 14, iy + 57, listRect.w - 154, PALETTE.textSub, '15px "PingFang SC", sans-serif');
          const rowInteractive = interactive && iy >= listRect.y - 4 && iy + itemH <= listRect.y + listRect.h + 4;
          drawButton(stage, ctx, { x: listRect.x + listRect.w - 138, y: iy + 22, w: 66, h: 38 }, '继续', () => {
            void this.runBusy(async () => {
              const full = await getAutoChessMatch(m.id);
              this.drawerOpen = false;
              this.host.openMatch(full);
            });
          }, { fontSize: 16, bg: PALETTE.violetDark, border: PALETTE.violet, disabled: this.busy || !rowInteractive });

          if (m.mode !== 'ranked' || m.phase === 'finished') {
            drawButton(stage, ctx, { x: listRect.x + listRect.w - 64, y: iy + 22, w: 54, h: 38 }, '删', () => {
              void this.runBusy(async () => {
                if (await confirmAction('删除战局', '确定删除这条战局记录吗？')) {
                  await deleteAutoChessMatch(m.id);
                  this.matches = this.matches.filter(x => x.id !== m.id);
                }
              });
            }, { fontSize: 16, border: PALETTE.rose, color: PALETTE.rose, disabled: this.busy || !rowInteractive });
          }
        });
      }
    } finally {
      ctx.restore();
    }
  }

  /** Legacy 2x2 grid + permanent right panel layout (available via Settings). */
  private renderClassicGrid(padX: number, rightX: number): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const halfHs = this.ruleset === 'half_hs';
    const now = Date.now();
    const minimal = stage.feedback.settings.quality === 'minimal';

    const leftW = 736;
    const colY = 82;

    // Arena & ruleset bar
    const arena = this.currentArena();
    fillRoundRect(ctx, padX, colY, leftW, 64, 12, PALETTE.bgPanel);
    strokeRoundRect(ctx, padX, colY, leftW, 64, 12, PALETTE.border, 1.2);
    drawClippedText(ctx, `战场棋盘：${arena ? arena.name : this.selectedArena}`, padX + 18, colY + 21, 350, PALETTE.textMain, '700 20px "PingFang SC", sans-serif');
    drawClippedText(ctx, arena?.description || this.statusText, padX + 18, colY + 46, 350, PALETTE.textSub, '16px "PingFang SC", sans-serif');
    const tabX = stage.stepTabIndicator('lobby-ruleset', halfHs ? padX + leftW - 252 : padX + leftW - 356);
    fillRoundRect(ctx, tabX, colY + 12, 96, 40, 10, 'rgba(107, 83, 196, 0.32)');
    drawButton(stage, ctx, { x: padX + leftW - 356, y: colY + 12, w: 96, h: 40 }, '常态局', () => this.selectRuleset('standard'), {
      fontSize: 17, bg: halfHs ? PALETTE.bgPanel : PALETTE.violetDark, disabled: this.busy || this.loading, menuFeedback: true, menuCue: 'menu_tab', active: !halfHs,
    });
    drawButton(stage, ctx, { x: padX + leftW - 252, y: colY + 12, w: 96, h: 40 }, '觉醒局', () => this.selectRuleset('half_hs'), {
      fontSize: 17, bg: halfHs ? PALETTE.violetDark : PALETTE.bgPanel, disabled: this.busy || this.loading, menuFeedback: true, menuCue: 'menu_tab', active: halfHs,
    });
    drawButton(stage, ctx, { x: padX + leftW - 146, y: colY + 12, w: 132, h: 40 }, '切换棋盘', () => this.cycleArena(), {
      fontSize: 17,
      disabled: (this.host.getCatalog(this.ruleset)?.arenas.length || 0) <= 1,
      menuFeedback: true,
      menuCue: 'menu_tab',
    });

    const cardW = (leftW - 16) / 2;
    const cardH = 202;
    const cardTop = colY + 76;
    const visibleModes = getModesByCategory(halfHs ? 'half_hs' : 'standard');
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
        () => this.launchMode(m),
        (c, r) => {
          drawPill(c, r.x + 16, r.y + 14, 114, 28, hexToRgba(m.accent, 0.14), m.accent, m.badge, m.accent, 15);
          drawClippedText(c, m.en, r.x + r.w - 16, r.y + 28, 184, PALETTE.textMuted, '700 13px sans-serif', 'right', 'middle');
          drawClippedText(c, m.title, r.x + 16, r.y + 64, r.w - 32, PALETTE.textMain, '700 22px "PingFang SC", sans-serif');
          drawWrappedText(c, m.desc, r.x + 16, r.y + 88, r.w - 32, 26, PALETTE.textSub, '16px "PingFang SC", sans-serif', 3);
          const arrowBob = minimal ? 0 : Math.sin(now * 0.004 + idx) * 2;
          drawClippedText(c, '点击进入 →', r.x + r.w - 16 + arrowBob, r.y + r.h - 20, 140, m.accent, '700 17px "PingFang SC", sans-serif', 'right', 'middle');
        },
        {
          radius: 14,
          bg: PALETTE.bgPanel,
          border: m.accent,
          accent: m.accent,
          borderWidth: 1.5,
          enterProgress,
          shimmerOffset: idx * 1450,
          menuFeedback: true,
          menuCue: 'menu_tab',
        },
      );
    });

    if (this.host.openClassic) {
      drawButton(stage, ctx, { x: padX, y: 590, w: leftW, h: 68 }, '经典战术对决 · 自由／锦标赛／沙盒／3或5队混战', () => {
        if (!this.host.getAccount()) {
          this.modal = 'auth';
          this.host.stage.showToast('登录后可保存经典角色和金币');
        } else {
          this.host.openClassic?.();
        }
      }, { fontSize: 20, color: PALETTE.gold, border: PALETTE.goldSoft, menuFeedback: true, menuCue: 'menu_tab' });
    }

    // Right Column: Account Summary + Saved Matches
    const rightColX = padX + leftW + 20;
    const rightColW = rightX - rightColX;
    const panelY = colY;
    const panelH = 610;
    fillRoundRect(ctx, rightColX, panelY, rightColW, panelH, 14, PALETTE.bgPanel);
    strokeRoundRect(ctx, rightColX, panelY, rightColW, panelH, 14, PALETTE.border, 1.2);
    this.renderAccountAndMatchesContent(
      { x: rightColX + 14, y: panelY + 14, w: rightColW - 28, h: panelH - 28 },
      'lobby-matches',
      true,
    );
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
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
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
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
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

      drawClippedText(
        ctx,
        this.ruleset === 'half_hs' ? '觉醒局排位排行榜' : '常态局排位排行榜',
        mx + 24,
        my + 34,
        320,
        PALETTE.gold,
        '700 24px "PingFang SC", sans-serif',
      );

      // Ruleset toggle directly inside leaderboard modal
      drawButton(stage, ctx, { x: mx + 360, y: my + 16, w: 96, h: 34 }, '常态榜', () => {
        void this.loadLeaderboard(this.lbTier, 'standard');
      }, {
        fontSize: 15,
        bg: this.ruleset === 'standard' ? PALETTE.violetDark : PALETTE.bgCard,
        border: this.ruleset === 'standard' ? PALETTE.gold : PALETTE.border,
        disabled: !interactive || this.busy,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });
      drawButton(stage, ctx, { x: mx + 464, y: my + 16, w: 96, h: 34 }, '觉醒榜', () => {
        void this.loadLeaderboard(this.lbTier, 'half_hs');
      }, {
        fontSize: 15,
        bg: this.ruleset === 'half_hs' ? PALETTE.violetDark : PALETTE.bgCard,
        border: this.ruleset === 'half_hs' ? PALETTE.gold : PALETTE.border,
        disabled: !interactive || this.busy,
        menuFeedback: true,
        menuCue: 'menu_tab',
      });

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
          void this.loadLeaderboard(id, this.ruleset);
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

  private renderPracticeModal(modalT: number, interactive: boolean): void {
    const stage = this.host.stage;
    const ctx = stage.ctx;
    const minimal = stage.feedback.settings.quality === 'minimal';
    const halfHs = this.practiceRuleset === 'half_hs';
    const accent = themeAccent(halfHs ? '#e07cf9' : '#7aa2ff');
    const arena = this.currentArena();
    const mw = 860;
    const mh = 528;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;

    ctx.save();
    try {
      ctx.globalAlpha *= modalT;
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
      if (interactive) {
        stage.addHitRegion({
          x: 0,
          y: 0,
          w: 1280,
          h: 720,
          menuFeedback: true,
          menuCue: 'menu_close',
          onTap: () => {
            if (!this.busy) this.modal = 'none';
          },
        });
      }

      const scale = minimal ? 1 : 0.96 + 0.04 * modalT;
      const slideY = minimal ? 0 : (1 - modalT) * 12;
      if (scale !== 1 || slideY !== 0) {
        ctx.translate(mx + mw / 2, my + mh / 2 + slideY);
        ctx.scale(scale, scale);
        ctx.translate(-(mx + mw / 2), -(my + mh / 2));
      }

      fillRoundRect(ctx, mx, my, mw, mh, 18, PALETTE.bgPanel);
      strokeRoundRect(ctx, mx, my, mw, mh, 18, accent, 1.8);
      if (interactive) {
        stage.addHitRegion({ x: mx, y: my, w: mw, h: mh, onTap: () => {} });
      }

      // Header pills & title
      drawPill(
        ctx,
        mx + 24,
        my + 16,
        122,
        24,
        hexToRgba(accent, 0.2),
        accent,
        halfHs ? '觉醒局 · 半变身' : '常态局 · 原生',
        accent,
        13,
      );
      drawPill(
        ctx,
        mx + 154,
        my + 16,
        168,
        24,
        THEME.surfaces.subtleFillAlt,
        PALETTE.border,
        `棋盘：${arena ? arena.name : this.selectedArena}`,
        PALETTE.textSub,
        13,
      );
      drawClippedText(
        ctx,
        halfHs ? '选择觉醒演习人数' : '选择常态演习人数',
        mx + 24,
        my + 60,
        mw - 108,
        PALETTE.textMain,
        '700 24px "PingFang SC", sans-serif',
      );
      drawClippedText(
        ctx,
        '人数未预先锁定，选择后自动适配共享卡池规模与初始血量',
        mx + 24,
        my + 84,
        mw - 108,
        PALETTE.textSub,
        '15px "PingFang SC", sans-serif',
      );
      drawButton(
        stage,
        ctx,
        { x: mx + mw - 60, y: my + 18, w: 42, h: 38 },
        '✕',
        () => {
          this.modal = 'none';
        },
        { fontSize: 19, disabled: !interactive || this.busy, menuFeedback: true, menuCue: 'menu_close' },
      );

      // 2x2 player count cards (4 / 6 / 8 / 10)
      const gap = 16;
      const cw = (mw - 48 - gap) / 2;
      const ch = 152;
      const gridTop = my + 112;
      PRACTICE_PLAYER_OPTIONS.forEach((opt, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const cx = mx + 24 + col * (cw + gap);
        const cy = gridTop + row * (ch + gap);
        const active = this.practicePlayerCount === opt.count;
        const optColor = themeAccent(opt.color);
        fillRoundRect(ctx, cx, cy, cw, ch, 14, active ? hexToRgba(optColor, THEME.isLight ? 0.16 : 0.24) : PALETTE.bgCard);
        strokeRoundRect(ctx, cx, cy, cw, ch, 14, active ? optColor : PALETTE.border, active ? 2.4 : 1.2);
        if (interactive && !this.busy) {
          stage.addHitRegion({
            x: cx,
            y: cy,
            w: cw,
            h: ch,
            menuFeedback: true,
            menuCue: 'menu_tab',
            onTap: () => {
              this.practicePlayerCount = opt.count;
            },
          });
        }

        drawClippedText(ctx, `${opt.count} 人局`, cx + 18, cy + 32, 136, optColor, '700 26px "PingFang SC", sans-serif');
        drawPill(ctx, cx + 126, cy + 19, 86, 26, hexToRgba(optColor, 0.16), optColor, opt.badge, optColor, 14);
        if (active) {
          drawPill(ctx, cx + cw - 76, cy + 19, 60, 26, optColor, optColor, '✓ 已选', THEME.surfaces.onAccent, 13);
        }
        drawWrappedText(ctx, opt.desc, cx + 18, cy + 62, cw - 36, 23, PALETTE.textSub, '16px "PingFang SC", sans-serif', 2);
        drawClippedText(
          ctx,
          `初始 ${opt.hp} HP · ${opt.pool} · 前 ${opt.count / 2} 名计前半段`,
          cx + 18,
          cy + ch - 20,
          cw - 36,
          PALETTE.textMuted,
          '600 14px "PingFang SC", sans-serif',
        );
      });

      // Footer confirm bar
      const footerY = my + mh - 74;
      ctx.fillStyle = THEME.surfaces.divider;
      ctx.fillRect(mx + 24, footerY - 12, mw - 48, 1);

      const hint = this.practicePlayerCount
        ? `已选定 ${this.practicePlayerCount} 人${halfHs ? '觉醒' : '常态'}演习 · 前 ${this.practicePlayerCount / 2} 名计入前半段战绩`
        : '请先点击上方卡片选择 4 / 6 / 8 / 10 人';
      drawClippedText(
        ctx,
        hint,
        mx + 24,
        footerY + 24,
        mw - 294,
        this.practicePlayerCount ? PALETTE.textMain : PALETTE.textMuted,
        '600 16px "PingFang SC", sans-serif',
      );

      drawButton(
        stage,
        ctx,
        { x: mx + mw - 252, y: footerY + 2, w: 228, h: 46 },
        this.practicePlayerCount ? `开启 ${this.practicePlayerCount} 人演习` : '请先选择人数',
        () => {
          if (this.practicePlayerCount) {
            void this.startMatch('lobby4', this.practiceRuleset, this.practicePlayerCount);
          }
        },
        {
          fontSize: 19,
          bg: this.practicePlayerCount ? PALETTE.violetDark : PALETTE.bgCard,
          border: this.practicePlayerCount ? PALETTE.gold : PALETTE.border,
          color: this.practicePlayerCount ? THEME.surfaces.onAccent : PALETTE.textMuted,
          disabled: !interactive || this.busy || !this.practicePlayerCount,
          menuFeedback: true,
          menuCue: 'menu_tab',
        },
      );
    } finally {
      ctx.restore();
    }
  }
}
