import {
  AUTOCHESS_ROLE_LABELS,
  fetchAutoChessCatalog,
  fetchAutoChessStories,
  fetchAutoChessStoryDetail,
  resolveUnitWiki,
  type AutoChessAugment,
  type AutoChessCatalog,
  type AutoChessRuleset,
  type AutoChessStoryDetail,
  type AutoChessStoryIndexItem,
  type AutoChessStoryParagraph,
  type AutoChessSynergyDef,
  type AutoChessUnitWiki,
} from '../net/autochessApi';
import {
  PALETTE,
  THEME,
  Stage,
  costColor,
  drawButton,
  drawClippedText,
  drawEmblemBadge,
  drawPill,
  fillRoundRect,
  getTextSizePreset,
  getThemeId,
  hexToRgba,
  resolveFontSize,
  strokeRoundRect,
  themeAccent,
  type Rect,
} from '../rendering/ui';
import { clamp01, easeOutCubic } from '../rendering/motionPrimitives';
import { drawPortraitWithEmblem, portraitRegistry } from '../rendering/portraits';
import { resolveAutoChessSkillDetail } from '@shared/encyclopedia/skillDetail';
import type { BgmSceneContext } from '@shared/shared/bgm';
import { renderSkillDetailView } from './skillDetailView';

export type WikiTab = 'units' | 'synergies' | 'augments' | 'stories';

export interface WikiCatalogProvider {
  getCatalog(ruleset: AutoChessRuleset): AutoChessCatalog | null;
  setCatalog?(catalog: AutoChessCatalog): void;
  fetchCatalog?(ruleset: AutoChessRuleset): Promise<AutoChessCatalog>;
}

interface CachedStoryLine {
  y: number;
  text: string;
  color: string;
  font: string;
  speakerPrefix?: string;
  speakerWidth?: number;
  isDivider?: boolean;
  isNoteBg?: boolean;
  lineHeight: number;
}

interface CachedStoryLayout {
  totalHeight: number;
  lines: CachedStoryLine[];
}

function wrapTextLines(
  ctx: WxCanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string,
): string[] {
  ctx.font = font;
  const paragraphs = String(text || '').split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let line = '';
    for (let i = 0; i < para.length; i += 1) {
      const ch = para[i];
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line.length > 0) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line.length > 0) lines.push(line);
  }
  return lines;
}

function drawLines(
  ctx: WxCanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  color: string,
  font: string,
): void {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i], x, y + i * lineHeight);
  }
}

function drawClippedScrollButton(
  stage: Stage,
  ctx: WxCanvasRenderingContext2D,
  clipTop: number,
  clipBottom: number,
  rect: Rect,
  label: string,
  onTap: () => void,
  opts: { bg?: string; border?: string; color?: string; fontSize?: number } = {},
): void {
  const bg = opts.bg || PALETTE.violetDark;
  const border = opts.border || '#bba7ff';
  const color = opts.color || PALETTE.textMain;
  const fontSize = opts.fontSize ?? 16;

  fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8, bg);
  strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8, border, 1.3);
  drawClippedText(
    ctx,
    label,
    rect.x + rect.w / 2,
    rect.y + rect.h / 2 + 0.5,
    rect.w - 14,
    color,
    `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`,
    'center',
    'middle',
  );

  const visTop = Math.max(clipTop, rect.y);
  const visBottom = Math.min(clipBottom, rect.y + rect.h);
  if (visBottom > visTop) {
    stage.addHitRegion({
      x: rect.x,
      y: visTop,
      w: rect.w,
      h: visBottom - visTop,
      onTap,
    });
  }
}

export class WikiModal {
  private opened = false;
  private tab: WikiTab = 'units';
  private ruleset: AutoChessRuleset = 'standard';
  private rulesetInitialized = false;
  private readonly localCatalogs = new Map<AutoChessRuleset, AutoChessCatalog>();
  private loadingRuleset: AutoChessRuleset | null = null;
  private listScroll = 0;
  private detailScroll = 0;
  private skillDetailScroll = 0;
  private selectedUnitSerial: string | null = null;
  private selectedSkillKey: { name: string; phase: number } | null = null;
  private selectedSynergyId: string | null = null;
  private selectedAugmentId: string | null = null;

  // Story reader state
  private selectedStoryId: string | null = null;
  private selectedChapterId: string | null = null;
  private storyDetail: AutoChessStoryDetail | null = null;
  private storyLoadingKey = '';
  private storyLoading = false;
  private storyError = '';
  private storyFontSize: 18 | 21 | 24 = 21;
  private fallbackStories: AutoChessStoryIndexItem[] | null = null;
  private fallbackLoading = false;
  private storyLayoutCache = new Map<string, CachedStoryLayout>();
  private detailAt = 0;
  private prevBgmContext: BgmSceneContext | null = null;
  private lastDetailSig = '';

  open(tab: WikiTab = 'units', unitSerial?: string, storyId?: string, initialRuleset?: AutoChessRuleset): void {
    this.opened = true;
    this.tab = tab;
    if (initialRuleset) {
      this.ruleset = initialRuleset;
      this.rulesetInitialized = true;
    } else {
      this.rulesetInitialized = false;
    }
    this.listScroll = 0;
    this.detailScroll = 0;
    this.skillDetailScroll = 0;
    this.selectedUnitSerial = unitSerial || null;
    this.selectedSkillKey = null;
    this.selectedSynergyId = null;
    this.selectedAugmentId = null;
    this.selectedStoryId = storyId || null;
    this.selectedChapterId = null;
    this.storyError = '';
    this.detailAt = Date.now();
    if (storyId) {
      this.tab = 'stories';
      this.requestStoryLoad(storyId);
    }
  }

  getRuleset(): AutoChessRuleset {
    return this.ruleset;
  }

  setRuleset(next: AutoChessRuleset, provider?: WikiCatalogProvider): void {
    this.rulesetInitialized = true;
    if (this.ruleset === next) return;
    this.ruleset = next;
    this.ensureRulesetCatalog(next, provider);
  }

  private ensureRulesetCatalog(target: AutoChessRuleset, provider?: WikiCatalogProvider): AutoChessCatalog | null {
    const existing = provider?.getCatalog(target) ?? this.localCatalogs.get(target) ?? null;
    if (existing) {
      this.localCatalogs.set(target, existing);
      return existing;
    }
    if (this.loadingRuleset === target) return null;
    this.loadingRuleset = target;
    const loader = provider?.fetchCatalog ?? fetchAutoChessCatalog;
    Promise.resolve(loader(target))
      .then(cat => {
        const key: AutoChessRuleset = cat.ruleset ?? target;
        this.localCatalogs.set(key, cat);
        provider?.setCatalog?.(cat);
      })
      .catch(() => {})
      .finally(() => {
        if (this.loadingRuleset === target) {
          this.loadingRuleset = null;
        }
      });
    return null;
  }

  private resolveActiveCatalog(
    catalog: AutoChessCatalog | null,
    provider?: WikiCatalogProvider,
  ): AutoChessCatalog | null {
    if (catalog) {
      const catRuleset: AutoChessRuleset = catalog.ruleset ?? 'standard';
      this.localCatalogs.set(catRuleset, catalog);
      if (!this.rulesetInitialized) {
        this.ruleset = catRuleset;
        this.rulesetInitialized = true;
      }
    }
    const target = this.ruleset;
    const resolved =
      provider?.getCatalog(target) ??
      this.localCatalogs.get(target) ??
      (catalog && (catalog.ruleset ?? 'standard') === target ? catalog : null);
    if (resolved) {
      this.localCatalogs.set(target, resolved);
      return resolved;
    }
    this.ensureRulesetCatalog(target, provider);
    return catalog ?? this.localCatalogs.get('standard') ?? this.localCatalogs.get('half_hs') ?? null;
  }

  private renderModeToggle(
    stage: Stage,
    ctx: WxCanvasRenderingContext2D,
    rightEdge: number,
    y: number,
    interactive: boolean,
    provider?: WikiCatalogProvider,
  ): void {
    const w = 230;
    const h = 38;
    const x = rightEdge - w;
    const isAwakened = this.ruleset === 'half_hs';

    const modeAccent = themeAccent(isAwakened ? '#d882fa' : '#6d82cc');
    fillRoundRect(ctx, x, y, w, h, 10, PALETTE.bgCard);
    strokeRoundRect(ctx, x, y, w, h, 10, modeAccent, 1.2);
    drawClippedText(
      ctx,
      '切换模式',
      x + 48,
      y + h / 2,
      82,
      modeAccent,
      '700 15px "PingFang SC", sans-serif',
      'center',
      'middle',
    );

    if (interactive) {
      stage.addHitRegion({
        x,
        y,
        w: 92,
        h,
        menuFeedback: true,
        menuCue: 'menu_tab',
        onTap: () => {
          this.setRuleset(this.ruleset === 'half_hs' ? 'standard' : 'half_hs', provider);
        },
      });
    }

    drawButton(
      stage,
      ctx,
      { x: x + 94, y: y + 4, w: 64, h: 30 },
      '常规',
      () => this.setRuleset('standard', provider),
      {
        fontSize: 15,
        radius: 7,
        bg: !isAwakened ? '#475fc4' : PALETTE.bgPanel,
        border: !isAwakened ? themeAccent('#a5beff') : PALETTE.border,
        color: !isAwakened ? '#ffffff' : PALETTE.textMuted,
        disabled: !interactive,
        menuFeedback: true,
        menuCue: 'menu_tab',
        active: !isAwakened,
      },
    );

    drawButton(
      stage,
      ctx,
      { x: x + 162, y: y + 4, w: 64, h: 30 },
      '觉醒',
      () => this.setRuleset('half_hs', provider),
      {
        fontSize: 15,
        radius: 7,
        bg: isAwakened ? '#8a39b8' : PALETTE.bgPanel,
        border: isAwakened ? themeAccent('#f0a6ff') : PALETTE.border,
        color: isAwakened ? '#ffffff' : PALETTE.textMuted,
        disabled: !interactive,
        menuFeedback: true,
        menuCue: 'menu_tab',
        active: isAwakened,
      },
    );
  }

  close(): void {
    this.opened = false;
  }

  isOpen(): boolean {
    return this.opened;
  }

  private clearDetail(): void {
    this.selectedUnitSerial = null;
    this.selectedSkillKey = null;
    this.selectedSynergyId = null;
    this.selectedAugmentId = null;
    this.selectedStoryId = null;
    this.selectedChapterId = null;
    this.detailScroll = 0;
    this.skillDetailScroll = 0;
  }

  private resolveStories(cat: AutoChessCatalog): AutoChessStoryIndexItem[] {
    if (cat.story_index && cat.story_index.length > 0) {
      return cat.story_index;
    }
    if (this.fallbackStories) {
      return this.fallbackStories;
    }
    if (!this.fallbackLoading) {
      this.fallbackLoading = true;
      fetchAutoChessStories()
        .then(list => {
          this.fallbackStories = list;
        })
        .catch(() => {
          this.fallbackStories = [];
        })
        .finally(() => {
          this.fallbackLoading = false;
        });
    }
    return [];
  }

  private requestStoryLoad(storyId: string, chapterId?: string): void {
    const key = `${storyId}::${chapterId || ''}`;
    if (this.storyLoadingKey === key && this.storyLoading) return;
    if (
      this.storyDetail &&
      this.storyDetail.id === storyId &&
      (!chapterId || this.storyDetail.active_chapter_id === chapterId)
    ) {
      const ch = this.storyDetail.chapters.find(c => c.id === (chapterId || this.storyDetail!.active_chapter_id));
      if (ch && ch.paragraphs) return;
    }

    this.storyLoadingKey = key;
    this.storyLoading = true;
    this.storyError = '';
    fetchAutoChessStoryDetail(storyId, chapterId)
      .then(detail => {
        if (this.storyLoadingKey !== key) return;
        this.storyDetail = detail;
        this.selectedChapterId = detail.active_chapter_id;
        this.storyLoading = false;
      })
      .catch(err => {
        if (this.storyLoadingKey !== key) return;
        this.storyLoading = false;
        this.storyError = err instanceof Error ? err.message : '加载故事失败';
      });
  }

  private openStory(storyId: string, chapterId?: string): void {
    this.tab = 'stories';
    this.selectedUnitSerial = null;
    this.selectedSkillKey = null;
    this.selectedSynergyId = null;
    this.selectedAugmentId = null;
    this.selectedStoryId = storyId;
    this.selectedChapterId = chapterId || null;
    this.detailScroll = 0;
    this.skillDetailScroll = 0;
    this.requestStoryLoad(storyId, chapterId);
  }

  render(stage: Stage, catalog: AutoChessCatalog | null, provider?: WikiCatalogProvider): void {
    if (this.opened) {
      if (this.prevBgmContext === null) {
        this.prevBgmContext = stage.bgm.sceneContext;
      }
      const desiredCtx: BgmSceneContext =
        this.tab === 'stories' || this.selectedStoryId ? 'story' : 'library';
      if (this.prevBgmContext === 'lobby' && stage.bgm.sceneContext !== desiredCtx) {
        stage.bgm.setSceneContext(desiredCtx);
      }
    } else if (this.prevBgmContext !== null) {
      const restore = this.prevBgmContext;
      this.prevBgmContext = null;
      if (restore === 'lobby') {
        stage.bgm.setSceneContext(restore);
      }
    }

    const modalT = stage.stepModalSpring('wiki-modal', this.opened);
    if (!this.opened && modalT <= 0.02) return;
    const interactive = this.opened;
    const minimal = stage.feedback.settings.quality === 'minimal';
    const ctx = stage.ctx;
    const activeCatalog = this.resolveActiveCatalog(catalog, provider);
    const effectiveRuleset: AutoChessRuleset = activeCatalog?.ruleset ?? this.ruleset;
    const effectiveModeLabel = effectiveRuleset === 'half_hs' ? '觉醒' : '常规';
    const switchingMode = this.loadingRuleset === this.ruleset && effectiveRuleset !== this.ruleset;

    const mw = 1120;
    const mh = 646;
    const mx = (1280 - mw) / 2;
    const my = (720 - mh) / 2;

    const skillSig = this.selectedSkillKey ? `${this.selectedSkillKey.name}:${this.selectedSkillKey.phase}` : '';
    const detailSig = `${this.selectedStoryId || ''}|${this.selectedUnitSerial || ''}|${skillSig}|${this.selectedSynergyId || ''}|${this.selectedAugmentId || ''}`;
    if (detailSig !== this.lastDetailSig) {
      this.lastDetailSig = detailSig;
      this.detailAt = Date.now();
      if (interactive) stage.pulseMenuMotion(180);
    }

    ctx.save();
    try {
      ctx.globalAlpha *= modalT;
      fillRoundRect(ctx, 0, 0, 1280, 720, 0, THEME.surfaces.scrim);
      if (interactive) {
        stage.addHitRegion({ x: 0, y: 0, w: 1280, h: 720, menuFeedback: true, menuCue: 'menu_close', onTap: () => this.close() });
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

      const activeUnitWiki = activeCatalog && this.selectedUnitSerial ? resolveUnitWiki(activeCatalog, this.selectedUnitSerial) : null;
      const activeSkillIdx =
        activeUnitWiki && this.selectedSkillKey
          ? (() => {
              const exact = activeUnitWiki.skills.findIndex(
                s => s.name === this.selectedSkillKey!.name && s.phase === this.selectedSkillKey!.phase,
              );
              return exact >= 0
                ? exact
                : activeUnitWiki.skills.findIndex(s => s.name === this.selectedSkillKey!.name);
            })()
          : -1;
      const inSkillDetail = Boolean(activeUnitWiki && activeSkillIdx >= 0);

      const hasDetail = Boolean(
        this.selectedUnitSerial ||
          this.selectedSynergyId ||
          this.selectedAugmentId ||
          this.selectedStoryId,
      );

      if (inSkillDetail && activeUnitWiki) {
        drawButton(stage, ctx, { x: mx + 24, y: my + 12, w: 132, h: 38 }, '← 返回角色', () => {
          this.selectedSkillKey = null;
          this.skillDetailScroll = 0;
        }, { fontSize: 17, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
        drawClippedText(
          ctx,
          `星序自走棋百科 · 技能详解 (${activeSkillIdx + 1}/${activeUnitWiki.skills.length})${switchingMode ? ' · 切换中…' : ''}`,
          mx + 170,
          my + 31,
          420,
          PALETTE.textMain,
          '700 20px "PingFang SC", sans-serif',
        );
        const toggleRight = activeUnitWiki.skills.length > 1 ? mx + mw - 280 : mx + mw - 70;
        this.renderModeToggle(stage, ctx, toggleRight, my + 12, interactive, provider);
        if (activeUnitWiki.skills.length > 1) {
          drawButton(stage, ctx, { x: mx + mw - 270, y: my + 12, w: 96, h: 38 }, '‹ 上一技能', () => {
            const prev = activeUnitWiki.skills[(activeSkillIdx - 1 + activeUnitWiki.skills.length) % activeUnitWiki.skills.length];
            this.selectedSkillKey = { name: prev.name, phase: prev.phase };
            this.skillDetailScroll = 0;
          }, { fontSize: 15, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
          drawButton(stage, ctx, { x: mx + mw - 166, y: my + 12, w: 96, h: 38 }, '下一技能 ›', () => {
            const next = activeUnitWiki.skills[(activeSkillIdx + 1) % activeUnitWiki.skills.length];
            this.selectedSkillKey = { name: next.name, phase: next.phase };
            this.skillDetailScroll = 0;
          }, { fontSize: 15, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
        }
      } else if (hasDetail) {
        drawButton(stage, ctx, { x: mx + 24, y: my + 12, w: 132, h: 38 }, '← 返回列表', () => {
          this.clearDetail();
        }, { fontSize: 17, disabled: !interactive, menuFeedback: true, menuCue: 'menu_tab' });
        drawClippedText(
          ctx,
          this.selectedStoryId
            ? '纯文字故事阅读'
            : `星序自走棋百科 · 详情（${effectiveModeLabel}模式）${switchingMode ? ' · 切换中…' : ''}`,
          mx + 170,
          my + 31,
          560,
          PALETTE.textMain,
          '700 22px "PingFang SC", sans-serif',
        );
        if (!this.selectedStoryId) {
          this.renderModeToggle(stage, ctx, mx + mw - 70, my + 12, interactive, provider);
        }
      } else {
        drawClippedText(
          ctx,
          '星序自走棋百科与故事阅读（点击条目查看）',
          mx + 24,
          my + 32,
          640,
          PALETTE.textMain,
          '700 23px "PingFang SC", sans-serif',
        );
        if (this.tab === 'units') {
          this.renderModeToggle(stage, ctx, mx + mw - 70, my + 12, interactive, provider);
        }
      }

      drawButton(stage, ctx, { x: mx + mw - 58, y: my + 12, w: 42, h: 38 }, '✕', () => this.close(), {
        fontSize: 20,
        disabled: !interactive,
        menuFeedback: true,
        menuCue: 'menu_close',
      });

      if (!activeCatalog) {
        drawClippedText(ctx, '正在加载图鉴数据…', mx + mw / 2, my + mh / 2, mw, PALETTE.textMuted, '19px "PingFang SC", sans-serif', 'center', 'middle');
        return;
      }

      const detailSlide = hasDetail && !minimal ? (1 - easeOutCubic(clamp01((Date.now() - this.detailAt) / 180))) * 18 : 0;
      ctx.save();
      try {
        if (detailSlide > 0.2) {
          ctx.translate(detailSlide, 0);
        }
        if (this.selectedStoryId) {
          this.renderStoryReader(stage, activeCatalog, this.selectedStoryId, mx + 24, my + 60, mw - 48, mh - 76);
          return;
        }

        if (this.selectedUnitSerial) {
          if (activeUnitWiki) {
            if (inSkillDetail) {
              const sk = activeUnitWiki.skills[activeSkillIdx];
              const detail = resolveAutoChessSkillDetail(activeCatalog, activeUnitWiki, sk);
              renderSkillDetailView(
                stage,
                { x: mx + 24, y: my + 62, w: mw - 48, h: mh - 80 },
                detail,
                {
                  key: 'wiki-skill-detail',
                  get: () => this.skillDetailScroll,
                  set: v => {
                    this.skillDetailScroll = v;
                  },
                },
                { accent: costColor(activeUnitWiki.cost), interactive },
              );
              return;
            }
            this.selectedSkillKey = null;
            this.renderUnitDetail(stage, activeCatalog, activeUnitWiki, mx + 24, my + 62, mw - 48, mh - 80, interactive);
            return;
          }
          this.selectedUnitSerial = null;
          this.selectedSkillKey = null;
        }

        if (this.selectedSynergyId) {
          const syn = activeCatalog.synergies.find(s => s.id === this.selectedSynergyId);
          if (syn) {
            this.renderSynergyDetail(stage, activeCatalog, syn, mx + 24, my + 62, mw - 48, mh - 80);
            return;
          }
          this.selectedSynergyId = null;
        }

        if (this.selectedAugmentId) {
          const aug = activeCatalog.augments.find(a => a.id === this.selectedAugmentId);
          if (aug) {
            this.renderAugmentDetail(stage, aug, mx + 24, my + 62, mw - 48, mh - 80);
            return;
          }
          this.selectedAugmentId = null;
        }

        this.renderList(stage, activeCatalog, mx, my, mw, mh);
      } finally {
        ctx.restore();
      }
    } finally {
      ctx.restore();
    }
  }

  private renderList(
    stage: Stage,
    cat: AutoChessCatalog,
    mx: number,
    my: number,
    mw: number,
    mh: number,
  ): void {
    const ctx = stage.ctx;
    const stories = this.resolveStories(cat);
    const tabs: Array<[WikiTab, string]> = [
      ['units', `棋子图鉴 (${cat.units.length})`],
      ['synergies', `羁绊效果 (${cat.synergies.length})`],
      ['augments', `星序海克斯 (${cat.augments.length})`],
      ['stories', `故事阅读 (${stories.length})`],
    ];
    const activeIdx = Math.max(0, tabs.findIndex(([id]) => id === this.tab));
    const tabW = 186;
    const tabStep = 196;
    const indicatorX = stage.stepTabIndicator('wiki-tabs', mx + 24 + activeIdx * tabStep);
    fillRoundRect(ctx, indicatorX, my + 60, tabW, 38, 10, 'rgba(107, 83, 196, 0.36)');
    tabs.forEach(([id, label], i) => {
      const active = this.tab === id;
      drawButton(stage, ctx, { x: mx + 24 + i * tabStep, y: my + 60, w: tabW, h: 38 }, label, () => {
        this.tab = id;
        this.listScroll = 0;
      }, {
        fontSize: 17,
        bg: active ? PALETTE.violetDark : PALETTE.bgCard,
        border: active ? '#bba7ff' : PALETTE.border,
        menuFeedback: true,
        menuCue: 'menu_tab',
        active,
      });
    });

    const listRect = { x: mx + 24, y: my + 112, w: mw - 48, h: mh - 132 };
    const rows =
      this.tab === 'units'
        ? cat.units.length
        : this.tab === 'synergies'
          ? cat.synergies.length
          : this.tab === 'augments'
            ? cat.augments.length
            : stories.length;
    const rowH = this.tab === 'units' ? 98 : 92;
    stage.addScrollZone({
      ...listRect,
      key: 'wiki-list-scroll',
      contentHeight: rows * (rowH + 10),
      getOffset: () => this.listScroll,
      onScroll: v => {
        this.listScroll = v;
      },
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(listRect.x, listRect.y, listRect.w, listRect.h);
    ctx.clip();

    for (let i = 0; i < rows; i += 1) {
      const y = listRect.y + i * (rowH + 10) - this.listScroll;
      if (y + rowH < listRect.y || y > listRect.y + listRect.h) continue;

      fillRoundRect(ctx, listRect.x, y, listRect.w, rowH, 10, PALETTE.bgCard);
      strokeRoundRect(ctx, listRect.x, y, listRect.w, rowH, 10, PALETTE.border, 1);

      const visTop = Math.max(listRect.y, y);
      const visBottom = Math.min(listRect.y + listRect.h, y + rowH);

      if (this.tab === 'units') {
        const u = cat.units[i];
        const col = u.accent || costColor(u.cost);
        const rowPortrait = portraitRegistry.get(u.serial);
        if (rowPortrait) {
          const px = listRect.x + 14;
          const py = y + Math.round((rowH - 64) / 2);
          drawPortraitWithEmblem(
            ctx,
            rowPortrait,
            px,
            py,
            48,
            64,
            7,
            { name: u.emblem || 'star', accent: col, border: col, corner: 'bottom-right', badgeRadius: 10 },
            { focusY: 0.16 },
          );
          strokeRoundRect(ctx, px, py, 48, 64, 7, col, 1.2);
        } else {
          drawEmblemBadge(ctx, listRect.x + 38, y + 49, 24, u.emblem || 'star', col);
        }
        drawClippedText(ctx, `${u.name} · ${u.cost}费 [${AUTOCHESS_ROLE_LABELS[u.role] || u.role}]`, listRect.x + 76, y + 27, 450, costColor(u.cost), '700 20px "PingFang SC", sans-serif');
        drawClippedText(ctx, `羁绊：${u.traits.join(' / ')} · 射程 ${u.range}`, listRect.x + 536, y + 27, 390, PALETTE.textSub, '17px "PingFang SC", sans-serif');
        drawClippedText(ctx, '查看详情 →', listRect.x + listRect.w - 18, y + 27, 120, PALETTE.cyan, '700 17px "PingFang SC", sans-serif', 'right', 'middle');
        drawClippedText(ctx, `${u.tag} — ${u.blurb}`, listRect.x + 76, y + 65, listRect.w - 94, PALETTE.textSub, '17px "PingFang SC", sans-serif');
        if (visBottom > visTop) {
          stage.addHitRegion({
            x: listRect.x,
            y: visTop,
            w: listRect.w,
            h: visBottom - visTop,
            onTap: () => {
              this.detailScroll = 0;
              this.selectedUnitSerial = u.serial;
            },
          });
        }
      } else if (this.tab === 'synergies') {
        const s = cat.synergies[i];
        const tierLabel = s.tiers.map(t => `${t.count}:${t.label}`).join(' · ');
        drawClippedText(ctx, `${s.name}（${tierLabel}）`, listRect.x + 18, y + 27, listRect.w - 160, PALETTE.gold, '700 19px "PingFang SC", sans-serif');
        drawClippedText(ctx, '查看详情 →', listRect.x + listRect.w - 18, y + 27, 120, PALETTE.cyan, '700 17px "PingFang SC", sans-serif', 'right', 'middle');
        drawClippedText(ctx, s.desc, listRect.x + 18, y + 61, listRect.w - 36, PALETTE.textSub, '17px "PingFang SC", sans-serif');
        if (visBottom > visTop) {
          stage.addHitRegion({
            x: listRect.x,
            y: visTop,
            w: listRect.w,
            h: visBottom - visTop,
            onTap: () => {
              this.detailScroll = 0;
              this.selectedSynergyId = s.id;
            },
          });
        }
      } else if (this.tab === 'augments') {
        const a = cat.augments[i];
        drawClippedText(ctx, `${a.name}${a.tier ? ` [${a.tier}]` : ''}`, listRect.x + 18, y + 27, listRect.w - 160, PALETTE.cyan, '700 19px "PingFang SC", sans-serif');
        drawClippedText(ctx, '查看详情 →', listRect.x + listRect.w - 18, y + 27, 120, PALETTE.cyan, '700 17px "PingFang SC", sans-serif', 'right', 'middle');
        drawClippedText(ctx, a.desc || '', listRect.x + 18, y + 61, listRect.w - 36, PALETTE.textSub, '17px "PingFang SC", sans-serif');
        if (visBottom > visTop) {
          stage.addHitRegion({
            x: listRect.x,
            y: visTop,
            w: listRect.w,
            h: visBottom - visTop,
            onTap: () => {
              this.detailScroll = 0;
              this.selectedAugmentId = a.id;
            },
          });
        }
      } else {
        const st = stories[i];
        const catColor =
          st.category === 'opening'
            ? PALETTE.gold
            : st.category === 'prequel'
              ? PALETTE.cyan
              : PALETTE.violet;
        drawPill(ctx, listRect.x + 16, y + 14, 110, 28, `${catColor}22`, catColor, st.category_label, catColor, 15);
        drawClippedText(ctx, st.title, listRect.x + 138, y + 28, 560, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');
        const meta = `${st.chapter_count > 1 ? `${st.chapter_count}节 · ` : ''}${st.word_count.toLocaleString()}字`;
        drawClippedText(ctx, `${meta}  阅读 →`, listRect.x + listRect.w - 18, y + 28, 280, PALETTE.cyan, '700 17px "PingFang SC", sans-serif', 'right', 'middle');
        drawClippedText(ctx, st.summary || st.subtitle || '', listRect.x + 16, y + 63, listRect.w - 34, PALETTE.textSub, '17px "PingFang SC", sans-serif');
        if (visBottom > visTop) {
          stage.addHitRegion({
            x: listRect.x,
            y: visTop,
            w: listRect.w,
            h: visBottom - visTop,
            onTap: () => this.openStory(st.id),
          });
        }
      }
    }
    ctx.restore();
  }

  private renderUnitDetail(
    stage: Stage,
    cat: AutoChessCatalog,
    u: AutoChessUnitWiki,
    x: number,
    y: number,
    w: number,
    h: number,
    interactive = true,
  ): void {
    const ctx = stage.ctx;
    const contentW = w - 20;
    const bodyFs = resolveFontSize(17, { min: 14, max: 22 });
    const noteFs = Math.max(13, bodyFs - 2);
    const lh = bodyFs + 8;
    const noteLh = noteFs + 6;
    const textFont = `${bodyFs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const noteFont = `${noteFs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const modeLabel = (cat.ruleset ?? this.ruleset) === 'half_hs' ? '觉醒' : '常规';
    const blurbLines = wrapTextLines(ctx, `${u.tag} — ${u.blurb}`, contentW - 114, textFont);
    const headerH = Math.max(104, 58 + blurbLines.length * lh + 14);

    const skillLayouts = u.skills.map(sk => {
      const lines = wrapTextLines(ctx, sk.summary || '无额外描述', contentW - 32, textFont);
      const noteBlocks = (sk.autochess_notes || []).map(note =>
        wrapTextLines(ctx, `※ ${note}`, contentW - 32, noteFont),
      );
      const notesH =
        noteBlocks.length > 0
          ? 6 + noteBlocks.reduce((sum, ls) => sum + ls.length * noteLh + 3, 0)
          : 0;
      return { sk, lines, noteBlocks, height: 52 + lines.length * lh + notesH + 14 };
    });

    const passiveLineBlocks = u.passives.map(p => wrapTextLines(ctx, `• ${p}`, contentW - 32, textFont));
    const tuningLineBlocks = u.tuning_notes.map(t => wrapTextLines(ctx, `• ${t}`, contentW - 32, textFont));
    const passiveH =
      passiveLineBlocks.length > 0
        ? 46 + passiveLineBlocks.reduce((sum, ls) => sum + ls.length * lh + 7, 0) + 12
        : 0;
    const tuningH =
      tuningLineBlocks.length > 0
        ? 46 + tuningLineBlocks.reduce((sum, ls) => sum + ls.length * lh + 7, 0) + 12
        : 0;

    // Precompute lore block layout height
    const lore = u.lore;
    const loreFieldBlocks = (lore?.profile_fields || []).map(f => ({
      label: f.label,
      lines: wrapTextLines(ctx, `${f.label}：${f.value}`, contentW - 36, textFont),
    }));
    const loreInlineLines =
      lore?.story_mode === 'inline' && lore.story_text
        ? wrapTextLines(ctx, lore.story_text, contentW - 36, textFont)
        : [];
    const loreExcerptLines =
      lore?.story_mode === 'jump' && lore.story_excerpt
        ? wrapTextLines(ctx, lore.story_excerpt, contentW - 36, textFont)
        : [];
    const extraStories = lore?.extra_stories || [];

    let loreH = 0;
    if (lore) {
      loreH = 48;
      for (const fb of loreFieldBlocks) {
        loreH += fb.lines.length * lh + 6;
      }
      if (lore.story_mode === 'inline' && loreInlineLines.length > 0) {
        loreH += 14 + 28 + loreInlineLines.length * lh + 48;
      } else if (lore.story_mode === 'jump' && lore.story_id) {
        loreH += 14 + 28 + loreExcerptLines.length * lh + 50 + extraStories.length * 46;
      } else if (lore.story_mode === 'none') {
        loreH += 34;
      }
      loreH += 14;
    }

    const baseStatsH = 104;
    const starKeys = ['1', '2', '3'].filter(k => u.star_stats[k]);
    const starRowH = 32;
    const starRowPitch = 37;
    const starTableH = 50 + Math.max(1, starKeys.length) * starRowPitch + 14;

    const totalH =
      headerH +
      12 +
      baseStatsH +
      12 +
      starTableH +
      12 +
      (passiveH > 0 ? passiveH + 12 : 0) +
      (tuningH > 0 ? tuningH + 12 : 0) +
      (loreH > 0 ? loreH + 12 : 0) +
      42 +
      skillLayouts.reduce((sum, item) => sum + item.height + 10, 0) +
      24;

    stage.addScrollZone({
      x,
      y,
      w,
      h,
      key: 'wiki-unit-detail',
      contentHeight: totalH,
      getOffset: () => this.detailScroll,
      onScroll: v => {
        this.detailScroll = v;
      },
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    let curY = y - this.detailScroll;
    const accent = u.accent || costColor(u.cost);

    // 1. Header summary card
    fillRoundRect(ctx, x, curY, contentW, headerH, 12, PALETTE.bgCard);
    strokeRoundRect(ctx, x, curY, contentW, headerH, 12, costColor(u.cost), 1.4);
    const detailPortrait = portraitRegistry.get(u.serial);
    if (detailPortrait) {
      const ph = Math.min(82, headerH - 16);
      const pw = Math.round(ph * 0.75);
      const px = x + 16;
      const py = curY + Math.round((headerH - ph) / 2);
      drawPortraitWithEmblem(
        ctx,
        detailPortrait,
        px,
        py,
        pw,
        ph,
        8,
        { name: u.emblem || 'star', accent, border: accent, corner: 'bottom-right', badgeRadius: 12 },
        { focusY: 0.16 },
      );
      strokeRoundRect(ctx, px, py, pw, ph, 8, accent, 1.4);
    } else {
      drawEmblemBadge(ctx, x + 46, curY + 50, 28, u.emblem || 'star', accent);
    }
    drawClippedText(
      ctx,
      `${u.name}（${u.serial}）· ${u.cost}费 [${AUTOCHESS_ROLE_LABELS[u.role] || u.role}]`,
      x + 92,
      curY + 26,
      580,
      costColor(u.cost),
      '700 23px "PingFang SC", sans-serif',
    );
    drawClippedText(
      ctx,
      `羁绊：${u.traits.join(' / ')} · 卡池 ${u.pool_count || cat.pool_counts?.[String(u.cost)] || '-'} 张`,
      x + contentW - 18,
      curY + 26,
      360,
      PALETTE.gold,
      '700 17px "PingFang SC", sans-serif',
      'right',
      'middle',
    );
    drawLines(ctx, blurbLines, x + 92, curY + 52, lh, PALETTE.textSub, textFont);
    curY += headerH + 12;

    // 2. Base combat attributes & basic attack
    fillRoundRect(ctx, x, curY, contentW, baseStatsH, 12, PALETTE.bgCard);
    strokeRoundRect(ctx, x, curY, contentW, baseStatsH, 12, PALETTE.border, 1);
    drawClippedText(
      ctx,
      `基础面板：MOV ${u.mov} · 战术移动 ${u.tactical_move} 格 · 主动作 ${u.main_actions} · 敏捷 ${u.dex} · 闪避 ${u.dodge} · 射程 ${u.range}${u.flying ? ' · 飞行' : ''}${u.can_block ? ` · 格挡(${u.block_val})` : ''}`,
      x + 18,
      curY + 30,
      contentW - 36,
      PALETTE.textMain,
      '700 17px "PingFang SC", sans-serif',
    );
    drawClippedText(
      ctx,
      `普攻【${u.basic_attack.skill_name}】：成功率 ${u.basic_attack.skill_val}% · 伤害 ${u.basic_attack.dice}${u.basic_attack.pierce ? ' · 贯穿' : ''}`,
      x + 18,
      curY + 70,
      contentW - 36,
      PALETTE.cyan,
      '600 17px "PingFang SC", sans-serif',
    );
    curY += baseStatsH + 12;

    // 3. Star scaling table
    fillRoundRect(ctx, x, curY, contentW, starTableH, 12, PALETTE.bgCard);
    strokeRoundRect(ctx, x, curY, contentW, starTableH, 12, PALETTE.border, 1);
    drawClippedText(ctx, `星级成长（1★ / 2★ / 3★ · ${modeLabel}模式）`, x + 18, curY + 24, 440, PALETTE.gold, '700 18px "PingFang SC", sans-serif');
    starKeys.forEach((k, idx) => {
      const st = u.star_stats[k];
      const ry = curY + 48 + idx * starRowPitch;
      fillRoundRect(ctx, x + 14, ry, contentW - 28, starRowH, 6, PALETTE.bgInput);
      const summonPart =
        st.summon_hp_mult !== 1 || st.summon_skill_bonus !== 0
          ? ` · 召唤HP×${st.summon_hp_mult}/技能+${st.summon_skill_bonus}`
          : '';
      drawClippedText(
        ctx,
        `${'★'.repeat(st.star)}   HP ${st.hp}   MP ${st.mp}   技能 +${st.skill_bonus}%   增伤 +${st.flat_dmg}   减伤 +${st.flat_dr}   闪避 ${st.dodge}${summonPart}`,
        x + 24,
        ry + starRowH / 2,
        contentW - 48,
        PALETTE.textMain,
        '600 17px "PingFang SC", sans-serif',
      );
    });
    curY += starTableH + 12;

    // 4. Passives
    if (passiveH > 0) {
      fillRoundRect(ctx, x, curY, contentW, passiveH, 12, PALETTE.bgCard);
      strokeRoundRect(ctx, x, curY, contentW, passiveH, 12, PALETTE.border, 1);
      drawClippedText(ctx, '固有被动', x + 18, curY + 22, 220, PALETTE.emerald, '700 18px "PingFang SC", sans-serif');
      let py = curY + 44;
      for (const ls of passiveLineBlocks) {
        drawLines(ctx, ls, x + 18, py, lh, PALETTE.textSub, textFont);
        py += ls.length * lh + 7;
      }
      curY += passiveH + 12;
    }

    // 5. Tuning notes
    if (tuningH > 0) {
      fillRoundRect(ctx, x, curY, contentW, tuningH, 12, PALETTE.bgCard);
      strokeRoundRect(ctx, x, curY, contentW, tuningH, 12, PALETTE.border, 1);
      drawClippedText(ctx, '自走棋适配说明', x + 18, curY + 22, 280, PALETTE.amber, '700 18px "PingFang SC", sans-serif');
      let ty = curY + 44;
      for (const ls of tuningLineBlocks) {
        drawLines(ctx, ls, x + 18, ty, lh, PALETTE.textSub, textFont);
        ty += ls.length * lh + 7;
      }
      curY += tuningH + 12;
    }

    // 6. Character lore profile & story (inline or jump)
    if (lore && loreH > 0) {
      fillRoundRect(ctx, x, curY, contentW, loreH, 12, PALETTE.bgCard);
      strokeRoundRect(ctx, x, curY, contentW, loreH, 12, PALETTE.violet, 1.2);
      drawClippedText(ctx, '角色档案与背景故事', x + 18, curY + 22, 320, PALETTE.violet, '700 18px "PingFang SC", sans-serif');
      let ly = curY + 46;
      for (const fb of loreFieldBlocks) {
        drawLines(ctx, fb.lines, x + 18, ly, lh, PALETTE.textSub, textFont);
        ly += fb.lines.length * lh + 6;
      }

      if (lore.story_mode === 'inline' && loreInlineLines.length > 0) {
        ly += 8;
        ctx.fillStyle = PALETTE.border;
        ctx.fillRect(x + 18, ly, contentW - 36, 1);
        ly += 10;
        drawClippedText(ctx, '背景故事', x + 18, ly + 10, 220, PALETTE.gold, '700 17px "PingFang SC", sans-serif');
        ly += 26;
        drawLines(ctx, loreInlineLines, x + 18, ly, lh, PALETTE.textMain, textFont);
        ly += loreInlineLines.length * lh + 10;
        if (lore.story_id) {
          drawClippedScrollButton(
            stage,
            ctx,
            y,
            y + h,
            { x: x + 18, y: ly, w: 236, h: 36 },
            '在故事阅读中打开 →',
            () => this.openStory(lore.story_id!),
            { bg: PALETTE.bgCard, border: PALETTE.cyan, color: PALETTE.cyan, fontSize: 16 },
          );
        }
      } else if (lore.story_mode === 'jump' && lore.story_id) {
        ly += 8;
        ctx.fillStyle = PALETTE.border;
        ctx.fillRect(x + 18, ly, contentW - 36, 1);
        ly += 10;
        drawClippedText(ctx, '背景故事（长篇）', x + 18, ly + 10, 280, PALETTE.gold, '700 17px "PingFang SC", sans-serif');
        ly += 26;
        drawLines(ctx, loreExcerptLines, x + 18, ly, lh, PALETTE.textSub, textFont);
        ly += loreExcerptLines.length * lh + 10;
        drawClippedScrollButton(
          stage,
          ctx,
          y,
          y + h,
          { x: x + 18, y: ly, w: 300, h: 38 },
          '前往故事阅读查看完整故事 →',
          () => this.openStory(lore.story_id!),
          { fontSize: 16 },
        );
        ly += 46;
        for (const ex of extraStories) {
          drawClippedScrollButton(
            stage,
            ctx,
            y,
            y + h,
            { x: x + 18, y: ly, w: 390, h: 38 },
            `阅读单列前传：${ex.title} →`,
            () => this.openStory(ex.id),
            { bg: PALETTE.bgCard, border: PALETTE.cyan, color: PALETTE.cyan, fontSize: 16 },
          );
          ly += 46;
        }
      } else if (lore.story_mode === 'none') {
        ly += 4;
        drawClippedText(ctx, '该角色详细背景故事暂未公开', x + 18, ly + 10, 420, PALETTE.textMuted, '16px "PingFang SC", sans-serif');
      }
      curY += loreH + 12;
    }

    // 7. Skills (tap any skill card to inspect full skill details)
    drawClippedText(
      ctx,
      `主动技能与形态技能 (${skillLayouts.length}) · 点按技能查看详解`,
      x + 4,
      curY + 16,
      contentW - 12,
      PALETTE.violet,
      '700 19px "PingFang SC", sans-serif',
    );
    curY += 38;

    for (const item of skillLayouts) {
      const { sk, lines, noteBlocks, height } = item;
      fillRoundRect(ctx, x, curY, contentW, height, 10, PALETTE.bgCard);
      strokeRoundRect(ctx, x, curY, contentW, height, 10, PALETTE.borderBright, 1.2);
      drawClippedText(ctx, sk.name, x + 16, curY + 23, 300, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');
      const meta = [
        sk.phase_label || `阶段${sk.phase}`,
        sk.timing || '',
        `消耗 ${sk.mp_cost} MP`,
        sk.range !== null ? `射程 ${sk.range}` : '',
        sk.cooldown > 0 ? `冷却 ${sk.cooldown} 轮` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      drawClippedText(
        ctx,
        meta,
        x + contentW - 112,
        curY + 23,
        520,
        PALETTE.gold,
        '600 15px "PingFang SC", sans-serif',
        'right',
        'middle',
      );
      drawPill(ctx, x + contentW - 100, curY + 11, 86, 24, hexToRgba(PALETTE.violet, 0.16), PALETTE.violet, '详解 ›', PALETTE.violet, 13);
      drawLines(ctx, lines, x + 16, curY + 46, lh, PALETTE.textSub, textFont);
      if (noteBlocks.length > 0) {
        let ny = curY + 46 + lines.length * lh + 4;
        for (const nLines of noteBlocks) {
          drawLines(ctx, nLines, x + 16, ny, noteLh, PALETTE.gold, noteFont);
          ny += nLines.length * noteLh + 3;
        }
      }

      if (interactive) {
        const visTop = Math.max(y, curY);
        const visBottom = Math.min(y + h, curY + height);
        if (visBottom > visTop) {
          stage.addHitRegion({
            x,
            y: visTop,
            w: contentW,
            h: visBottom - visTop,
            menuFeedback: true,
            menuCue: 'menu_tab',
            onTap: () => {
              this.selectedSkillKey = { name: sk.name, phase: sk.phase };
              this.skillDetailScroll = 0;
            },
          });
        }
      }

      curY += height + 10;
    }

    ctx.restore();
  }

  private resolvedStoryFontSize(): number {
    const preset = getTextSizePreset();
    const delta = preset === 'small' ? -2 : preset === 'large' ? 3 : 0;
    return Math.max(15, this.storyFontSize + delta);
  }

  private getStoryLayout(
    ctx: WxCanvasRenderingContext2D,
    storyId: string,
    chapterId: string,
    paragraphs: AutoChessStoryParagraph[],
    contentW: number,
  ): CachedStoryLayout {
    const fs = this.resolvedStoryFontSize();
    const cacheKey = `${storyId}::${chapterId}::${fs}::${contentW}::${getThemeId()}`;
    const cached = this.storyLayoutCache.get(cacheKey);
    if (cached) return cached;

    const lh = fs + 11;
    const baseFont = `${fs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const boldFont = `700 ${fs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const headFont = `700 ${fs + 2}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const noteFont = `${Math.max(14, fs - 2)}px "PingFang SC", "Microsoft YaHei", sans-serif`;

    const lines: CachedStoryLine[] = [];
    let curY = 8;

    for (const p of paragraphs) {
      if (p.kind === 'divider') {
        lines.push({
          y: curY,
          text: '',
          color: PALETTE.border,
          font: baseFont,
          isDivider: true,
          lineHeight: lh,
        });
        curY += 18;
        continue;
      }

      if (p.kind === 'heading') {
        const wrapped = wrapTextLines(ctx, p.text, contentW - 16, headFont);
        for (const wLine of wrapped) {
          lines.push({
            y: curY,
            text: wLine,
            color: PALETTE.gold,
            font: headFont,
            lineHeight: lh,
          });
          curY += lh;
        }
        curY += 8;
        continue;
      }

      if (p.kind === 'dialogue' && p.speaker) {
        const prefix = `${p.speaker}：`;
        ctx.font = boldFont;
        const prefixW = ctx.measureText(prefix).width;
        const full = `${prefix}${p.text}`;
        const wrapped = wrapTextLines(ctx, full, contentW - 8, baseFont);
        wrapped.forEach((wLine, idx) => {
          if (idx === 0 && wLine.startsWith(prefix)) {
            lines.push({
              y: curY,
              text: wLine.slice(prefix.length),
              speakerPrefix: prefix,
              speakerWidth: prefixW,
              color: PALETTE.textMain,
              font: baseFont,
              lineHeight: lh,
            });
          } else {
            lines.push({
              y: curY,
              text: wLine,
              color: PALETTE.textMain,
              font: baseFont,
              lineHeight: lh,
            });
          }
          curY += lh;
        });
        curY += 8;
        continue;
      }

      if (p.kind === 'note') {
        const txt = `[${p.speaker || '判定'}] ${p.text}`;
        const wrapped = wrapTextLines(ctx, txt, contentW - 24, noteFont);
        for (const wLine of wrapped) {
          lines.push({
            y: curY,
            text: wLine,
            color: PALETTE.textMuted,
            font: noteFont,
            isNoteBg: true,
            lineHeight: lh - 2,
          });
          curY += lh - 2;
        }
        curY += 8;
        continue;
      }

      const color = p.kind === 'quote' ? PALETTE.cyan : PALETTE.textSub;
      const wrapped = wrapTextLines(ctx, p.text, contentW - 8, baseFont);
      for (const wLine of wrapped) {
        lines.push({
          y: curY,
          text: wLine,
          color,
          font: baseFont,
          lineHeight: lh,
        });
        curY += lh;
      }
      curY += 10;
    }

    const layout: CachedStoryLayout = { totalHeight: curY + 24, lines };
    this.storyLayoutCache.set(cacheKey, layout);
    return layout;
  }

  private renderStoryReader(
    stage: Stage,
    cat: AutoChessCatalog,
    storyId: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const ctx = stage.ctx;
    const stories = this.resolveStories(cat);
    const meta = stories.find(s => s.id === storyId);
    const activeChapterId = this.selectedChapterId || meta?.chapters[0]?.id;

    this.requestStoryLoad(storyId, activeChapterId);

    // Top reader control strip (48px)
    const barH = 48;
    fillRoundRect(ctx, x, y, w, barH, 10, PALETTE.bgCard);
    strokeRoundRect(ctx, x, y, w, barH, 10, PALETTE.border, 1);

    const detail = this.storyDetail?.id === storyId ? this.storyDetail : null;
    const chapters = detail?.chapters || meta?.chapters || [];
    const curChId = detail?.active_chapter_id || activeChapterId || '';
    const chIdx = Math.max(0, chapters.findIndex(c => c.id === curChId));
    const activeChapter = detail?.chapters?.[chIdx];

    drawClippedText(
      ctx,
      meta?.title || detail?.title || storyId,
      x + 14,
      y + 24,
      360,
      PALETTE.gold,
      '700 19px "PingFang SC", sans-serif',
    );

    let rightX = x + w - 10;

    if (meta?.serial) {
      rightX -= 118;
      const targetSerial = meta.serial;
      drawButton(stage, ctx, { x: rightX, y: y + 7, w: 114, h: 34 }, `查看 ${targetSerial} →`, () => {
        this.selectedStoryId = null;
        this.selectedChapterId = null;
        this.tab = 'units';
        this.selectedUnitSerial = targetSerial;
        this.detailScroll = 0;
      }, { fontSize: 16, bg: PALETTE.bgCard, border: PALETTE.cyan, color: PALETTE.cyan });
      rightX -= 6;
    }

    // Font size controls
    rightX -= 46;
    drawButton(stage, ctx, { x: rightX, y: y + 7, w: 42, h: 34 }, 'A+', () => {
      this.storyFontSize = this.storyFontSize === 18 ? 21 : 24;
    }, { fontSize: 16, disabled: this.storyFontSize === 24 });
    rightX -= 48;
    drawButton(stage, ctx, { x: rightX, y: y + 7, w: 42, h: 34 }, 'A-', () => {
      this.storyFontSize = this.storyFontSize === 24 ? 21 : 18;
    }, { fontSize: 16, disabled: this.storyFontSize === 18 });

    // Chapter prev / next controls when multi-chapter
    if (chapters.length > 1) {
      rightX -= 90;
      drawButton(stage, ctx, { x: rightX, y: y + 7, w: 84, h: 34 }, '下一节 ›', () => {
        if (chIdx < chapters.length - 1) {
          this.detailScroll = 0;
          this.selectedChapterId = chapters[chIdx + 1].id;
          this.requestStoryLoad(storyId, this.selectedChapterId);
        }
      }, { fontSize: 16, disabled: chIdx >= chapters.length - 1 });

      rightX -= 90;
      drawButton(stage, ctx, { x: rightX, y: y + 7, w: 84, h: 34 }, '‹ 上一节', () => {
        if (chIdx > 0) {
          this.detailScroll = 0;
          this.selectedChapterId = chapters[chIdx - 1].id;
          this.requestStoryLoad(storyId, this.selectedChapterId);
        }
      }, { fontSize: 16, disabled: chIdx <= 0 });

      const chTitleText = `${chIdx + 1}/${chapters.length} ${activeChapter?.title || chapters[chIdx]?.title || ''}`;
      const chMaxW = Math.max(80, rightX - (x + 382));
      if (chMaxW > 90) {
        drawClippedText(ctx, chTitleText, x + 382, y + 24, chMaxW, PALETTE.textSub, '16px "PingFang SC", sans-serif');
      }
    }

    const bodyY = y + barH + 10;
    const bodyH = h - barH - 10;
    const contentW = w - 24;

    fillRoundRect(ctx, x, bodyY, w, bodyH, 12, PALETTE.bgInput);
    strokeRoundRect(ctx, x, bodyY, w, bodyH, 12, PALETTE.border, 1);

    if (this.storyLoading && (!activeChapter || !activeChapter.paragraphs)) {
      drawClippedText(ctx, '正在加载纯文字正文…', x + w / 2, bodyY + bodyH / 2, w - 40, PALETTE.textMuted, '19px "PingFang SC", sans-serif', 'center', 'middle');
      return;
    }

    if (this.storyError && (!activeChapter || !activeChapter.paragraphs)) {
      drawClippedText(ctx, this.storyError, x + w / 2, bodyY + bodyH / 2 - 24, w - 40, PALETTE.rose, '18px "PingFang SC", sans-serif', 'center', 'middle');
      drawButton(stage, ctx, { x: x + w / 2 - 60, y: bodyY + bodyH / 2 + 10, w: 120, h: 38 }, '重新加载', () => {
        this.storyLoadingKey = '';
        this.requestStoryLoad(storyId, activeChapterId);
      }, { fontSize: 17 });
      return;
    }

    const paragraphs = activeChapter?.paragraphs || [];
    if (paragraphs.length === 0) {
      drawClippedText(ctx, '暂无正文内容', x + w / 2, bodyY + bodyH / 2, w - 40, PALETTE.textMuted, '18px "PingFang SC", sans-serif', 'center', 'middle');
      return;
    }

    const layout = this.getStoryLayout(ctx, storyId, curChId, paragraphs, contentW);
    const activeStoryFs = this.resolvedStoryFontSize();

    stage.addScrollZone({
      x,
      y: bodyY,
      w,
      h: bodyH,
      key: `wiki-story-reader-${storyId}-${curChId}`,
      contentHeight: layout.totalHeight + 24,
      getOffset: () => this.detailScroll,
      onScroll: v => {
        this.detailScroll = v;
      },
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 2, bodyY + 2, w - 4, bodyH - 4);
    ctx.clip();

    const baseTop = bodyY + 12 - this.detailScroll;
    const minVis = bodyY - 40;
    const maxVis = bodyY + bodyH + 12;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    for (const item of layout.lines) {
      const drawY = baseTop + item.y;
      if (drawY < minVis || drawY > maxVis) continue;

      if (item.isDivider) {
        ctx.fillStyle = PALETTE.border;
        ctx.fillRect(x + 24, drawY + 6, contentW - 24, 1);
        continue;
      }

      if (item.isNoteBg) {
        fillRoundRect(ctx, x + 14, drawY - 1, contentW - 8, item.lineHeight + 2, 4, 'rgba(156, 134, 236, 0.08)');
      }

      if (item.speakerPrefix && item.speakerWidth) {
        ctx.font = `700 ${activeStoryFs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = PALETTE.cyan;
        ctx.fillText(item.speakerPrefix, x + 16, drawY);
        ctx.font = item.font;
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, x + 16 + item.speakerWidth, drawY);
      } else {
        ctx.font = item.font;
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, x + 16, drawY);
      }
    }

    ctx.restore();
  }

  private renderSynergyDetail(
    stage: Stage,
    cat: AutoChessCatalog,
    syn: AutoChessSynergyDef,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const ctx = stage.ctx;
    const contentW = w - 20;
    const bodyFs = resolveFontSize(18, { min: 14, max: 22 });
    const lh = bodyFs + 8;
    const textFont = `${bodyFs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const descLines = wrapTextLines(ctx, syn.desc, contentW - 36, textFont);
    const matchingUnits = cat.units.filter(u => u.traits.includes(syn.name) || u.traits.includes(syn.id));

    const headerH = 60 + descLines.length * lh + 16;
    const tierRowH = 36;
    const tierRowPitch = 42;
    const tiersH = 50 + syn.tiers.length * tierRowPitch + 12;
    const unitCardH = 70;
    const unitCardPitch = 80;
    const totalH = headerH + 14 + tiersH + 14 + 38 + matchingUnits.length * unitCardPitch + 24;

    stage.addScrollZone({
      x,
      y,
      w,
      h,
      key: 'wiki-synergy-detail',
      contentHeight: totalH,
      getOffset: () => this.detailScroll,
      onScroll: v => {
        this.detailScroll = v;
      },
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    let curY = y - this.detailScroll;
    fillRoundRect(ctx, x, curY, contentW, headerH, 12, PALETTE.bgCard);
    strokeRoundRect(ctx, x, curY, contentW, headerH, 12, PALETTE.goldSoft, 1.4);
    drawClippedText(ctx, `羁绊：${syn.name}`, x + 18, curY + 28, contentW - 36, PALETTE.gold, '700 24px "PingFang SC", sans-serif');
    drawLines(ctx, descLines, x + 18, curY + 54, lh, PALETTE.textSub, textFont);
    curY += headerH + 14;

    fillRoundRect(ctx, x, curY, contentW, tiersH, 12, PALETTE.bgCard);
    strokeRoundRect(ctx, x, curY, contentW, tiersH, 12, PALETTE.border, 1);
    drawClippedText(ctx, '激活档位', x + 18, curY + 24, 220, PALETTE.textMain, '700 19px "PingFang SC", sans-serif');
    syn.tiers.forEach((t, idx) => {
      const ty = curY + 46 + idx * tierRowPitch;
      fillRoundRect(ctx, x + 14, ty, contentW - 28, tierRowH, 8, PALETTE.bgInput);
      drawPill(ctx, x + 22, ty + 4, 84, 28, 'rgba(244,200,106,0.16)', PALETTE.gold, `${t.count} 棋子`, PALETTE.gold, 15);
      drawClippedText(ctx, t.label, x + 120, ty + tierRowH / 2, contentW - 144, PALETTE.textMain, '600 17px "PingFang SC", sans-serif');
    });
    curY += tiersH + 14;

    drawClippedText(ctx, `关联棋子 (${matchingUnits.length}) · 点击查看棋子详情`, x + 4, curY + 16, 480, PALETTE.cyan, '700 19px "PingFang SC", sans-serif');
    curY += 38;

    for (const u of matchingUnits) {
      fillRoundRect(ctx, x, curY, contentW, unitCardH, 10, PALETTE.bgCard);
      strokeRoundRect(ctx, x, curY, contentW, unitCardH, 10, PALETTE.border, 1);
      drawEmblemBadge(ctx, x + 34, curY + unitCardH / 2, 20, u.emblem || 'star', u.accent || costColor(u.cost));
      drawClippedText(ctx, `${u.name} · ${u.cost}费 [${AUTOCHESS_ROLE_LABELS[u.role] || u.role}]`, x + 68, curY + 24, 440, costColor(u.cost), '700 18px "PingFang SC", sans-serif');
      drawClippedText(ctx, u.traits.join(' / '), x + 68, curY + 50, 440, PALETTE.textSub, '16px "PingFang SC", sans-serif');
      drawClippedText(ctx, '查看详情 →', x + contentW - 18, curY + unitCardH / 2, 120, PALETTE.cyan, '700 17px "PingFang SC", sans-serif', 'right', 'middle');

      const visTop = Math.max(y, curY);
      const visBottom = Math.min(y + h, curY + unitCardH);
      if (visBottom > visTop) {
        stage.addHitRegion({
          x,
          y: visTop,
          w: contentW,
          h: visBottom - visTop,
          onTap: () => {
            this.detailScroll = 0;
            this.selectedSynergyId = null;
            this.selectedUnitSerial = u.serial;
          },
        });
      }
      curY += unitCardPitch;
    }

    ctx.restore();
  }

  private renderAugmentDetail(
    stage: Stage,
    aug: AutoChessAugment,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const ctx = stage.ctx;
    const bodyFs = resolveFontSize(19, { min: 15, max: 24 });
    const lh = bodyFs + 9;
    const textFont = `${bodyFs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const lines = wrapTextLines(ctx, aug.desc || '暂无描述', w - 48, textFont);
    const cardH = Math.min(h, Math.max(184, 96 + lines.length * lh + 26));
    fillRoundRect(ctx, x, y, w, cardH, 14, PALETTE.bgCard);
    strokeRoundRect(ctx, x, y, w, cardH, 14, PALETTE.cyan, 1.5);
    drawPill(ctx, x + 22, y + 20, 122, 30, 'rgba(92,225,208,0.14)', PALETTE.cyan, aug.tier || '星序祝福', PALETTE.cyan, 16);
    drawClippedText(ctx, aug.name, x + 158, y + 35, w - 182, PALETTE.textMain, '700 24px "PingFang SC", sans-serif');
    drawLines(ctx, lines, x + 24, y + 78, lh, PALETTE.textSub, textFont);
    void stage;
  }
}
