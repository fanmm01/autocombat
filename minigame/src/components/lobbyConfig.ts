import type { AutoChessRuleset } from '../net/autochessApi';

export type LobbyLayoutMode = 'strip_two_tier' | 'strip_flat' | 'grid_classic';
export type LobbyStripDensity = 'wide' | 'standard' | 'compact';
export type LobbySwipeMode = 'snap' | 'free';

export type LobbyCategoryId = 'standard' | 'half_hs' | 'classic';
export type ClassicSetupMode = 'free' | 'tournament' | 'sandbox';

export interface LobbySettings {
  layout: LobbyLayoutMode;
  density: LobbyStripDensity;
  swipeMode: LobbySwipeMode;
}

export const LOBBY_SETTINGS_STORAGE_KEY = 'lobby-layout-v1';

export const DEFAULT_LOBBY_SETTINGS: Readonly<LobbySettings> = {
  layout: 'strip_two_tier',
  density: 'standard',
  swipeMode: 'snap',
};

export const LOBBY_LAYOUT_ORDER: readonly LobbyLayoutMode[] = [
  'strip_two_tier',
  'strip_flat',
  'grid_classic',
];

export const LOBBY_LAYOUT_LABELS: Record<LobbyLayoutMode, string> = {
  strip_two_tier: '竖条·两级（推荐）',
  strip_flat: '竖条·单级平铺',
  grid_classic: '经典宫格',
};

export const LOBBY_DENSITY_ORDER: readonly LobbyStripDensity[] = [
  'wide',
  'standard',
  'compact',
];

export const LOBBY_DENSITY_LABELS: Record<LobbyStripDensity, string> = {
  wide: '宽幅展示',
  standard: '标准',
  compact: '紧凑',
};

export const LOBBY_SWIPE_ORDER: readonly LobbySwipeMode[] = ['snap', 'free'];

export const LOBBY_SWIPE_LABELS: Record<LobbySwipeMode, string> = {
  snap: '居中吸附',
  free: '自由滑动',
};

export function normalizeLobbySettings(raw: unknown): LobbySettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LOBBY_SETTINGS };
  }
  const obj = raw as Partial<Record<keyof LobbySettings, unknown>>;
  const layout =
    typeof obj.layout === 'string' && LOBBY_LAYOUT_ORDER.includes(obj.layout as LobbyLayoutMode)
      ? (obj.layout as LobbyLayoutMode)
      : DEFAULT_LOBBY_SETTINGS.layout;
  const density =
    typeof obj.density === 'string' && LOBBY_DENSITY_ORDER.includes(obj.density as LobbyStripDensity)
      ? (obj.density as LobbyStripDensity)
      : DEFAULT_LOBBY_SETTINGS.density;
  const swipeMode =
    typeof obj.swipeMode === 'string' && LOBBY_SWIPE_ORDER.includes(obj.swipeMode as LobbySwipeMode)
      ? (obj.swipeMode as LobbySwipeMode)
      : DEFAULT_LOBBY_SETTINGS.swipeMode;
  return { layout, density, swipeMode };
}

export interface LobbyCategoryDef {
  id: LobbyCategoryId;
  title: string;
  shortTitle: string;
  en: string;
  badge: string;
  tagline: string;
  desc: string;
  summaryBar: string;
  highlights: readonly string[];
  accent: string;
  emblem: string;
  ruleset?: AutoChessRuleset;
}

export type LobbyModeAction =
  | { kind: 'autochess_match'; ruleset: AutoChessRuleset; matchMode: 'pve12' | 'lobby4' | 'ranked' }
  | { kind: 'autochess_rooms'; ruleset: 'standard' }
  | { kind: 'classic'; classicMode: ClassicSetupMode };

export interface LobbyModeDef {
  id: string;
  category: LobbyCategoryId;
  title: string;
  shortTitle: string;
  en: string;
  badge: string;
  categoryTag: string;
  tagline: string;
  desc: string;
  highlights: readonly string[];
  accent: string;
  emblem: string;
  requiresAuth: boolean;
  action: LobbyModeAction;
}

export const LOBBY_CATEGORIES: readonly LobbyCategoryDef[] = [
  {
    id: 'standard',
    title: '星序棋盘 · 常态局',
    shortTitle: '常态自走棋',
    en: 'STANDARD CHESS',
    badge: '原生面板',
    tagline: '原生面板 · 快节奏对决 · 全玩法齐备',
    desc: '棋子以常态体格与原生血蓝出战，攻防紧凑、站位与先手爆发决定胜负；含 1~6 费完整卡池，开放 12 关试炼、4 人演习、8 人排位与好友联机。',
    summaryBar: '原生面板 · 1~6 费完整卡池 · 爆发紧凑、全玩法开放',
    highlights: ['1~6费卡池', '4种玩法', '全服天梯'],
    accent: '#7aa2ff',
    emblem: 'star',
    ruleset: 'standard',
  },
  {
    id: 'half_hs',
    title: '星序棋盘 · 觉醒局',
    shortTitle: '觉醒自走棋',
    en: 'AWAKENED CHESS',
    badge: '1/2 经典变身',
    tagline: '全员开局变身强化 · 高血高机动拉锯',
    desc: '全员开局自带「1/2 经典变身」强化：血蓝膨胀、行动力 +3、闪避与战技跃升，召唤物减半并采用独立 1~5 费卡池，主打持久技能拉锯。',
    summaryBar: '半变身规则 · 全员血蓝机动强化 · 独立 1~5 费卡池与独立天梯',
    highlights: ['全员变身', '独立5费池', '独立天梯'],
    accent: '#e07cf9',
    emblem: 'bloodmoon',
    ruleset: 'half_hs',
  },
  {
    id: 'classic',
    title: '经典战术对决',
    shortTitle: '经典对决',
    en: 'CLASSIC RPG',
    badge: '手动战棋',
    tagline: '亲手走位择招 · 原汁原味回合战棋',
    desc: '告别自动托管，每回合亲手规划走位、释放招式并抉择闪避/反击/格挡反应；支持自由配队、完整季后赛锦标赛与全角色免费沙盒。',
    summaryBar: '手动回合战棋 · 走位择招与攻防反应 · 自由对战 / 锦标赛 / 沙盒',
    highlights: ['手动操控', '攻防反应', '3种玩法'],
    accent: '#f4c86a',
    emblem: 'scythe',
  },
];

export const LOBBY_MODES: readonly LobbyModeDef[] = [
  // Standard Auto-Chess (4)
  {
    id: 'std_pve12',
    category: 'standard',
    title: '星界试炼 · 12关闯关',
    shortTitle: '星界试炼',
    en: 'PVE 12 WAVES',
    badge: '单人闯关',
    categoryTag: '常态局',
    tagline: '12 波递增星序幻象 · 零压力练阵',
    desc: '单人连续迎战 12 波递增星序幻象，每回合自由调整羁绊、追星与站位，无倒计时压力，通关计入胜场。',
    highlights: ['单人可玩', '12波关卡', '支持存档'],
    accent: '#5ce1d0',
    emblem: 'meteor',
    requiresAuth: false,
    action: { kind: 'autochess_match', ruleset: 'standard', matchMode: 'pve12' },
  },
  {
    id: 'std_lobby4',
    category: 'standard',
    title: '4人常态演习',
    shortTitle: '4人常态演习',
    en: '4-PLAYER STANDARD',
    badge: '快速对战',
    categoryTag: '常态局',
    tagline: '1 人 + 3 流派 AI · 检验运营节奏',
    desc: '与 3 名流派各异的 AI 同台博弈，快速磨练常态卡池的经济曲线、羁绊转型与追三星策略。',
    highlights: ['4人混战', '1~6费卡池', '游客可玩'],
    accent: '#9c86ec',
    emblem: 'star',
    requiresAuth: false,
    action: { kind: 'autochess_match', ruleset: 'standard', matchMode: 'lobby4' },
  },
  {
    id: 'std_ranked',
    category: 'standard',
    title: '8人常态排位',
    shortTitle: '8人常态排位',
    en: 'RANKED 8-PLAYER',
    badge: '段位积分',
    categoryTag: '常态局',
    tagline: '常态天梯冲分 · 青铜到王者',
    desc: '与 7 名差异化策略 AI 同台竞技，前 4 上分并获局外星币，支持连胜保段卡与白银保底，需登录账号参与。',
    highlights: ['8人天梯', '星币奖励', '需登录'],
    accent: '#f4c86a',
    emblem: 'sunflower',
    requiresAuth: true,
    action: { kind: 'autochess_match', ruleset: 'standard', matchMode: 'ranked' },
  },
  {
    id: 'std_rooms',
    category: 'standard',
    title: '好友联机开黑',
    shortTitle: '好友联机房间',
    en: 'MULTIPLAYER ROOM',
    badge: '多人联机',
    categoryTag: '常态局',
    tagline: '6 位房间码开黑 · 微信邀战与观战',
    desc: '创建或输入 6 位房间码与好友同局对弈，支持微信好友卡片直接邀战、AI 补位与实时观战。',
    highlights: ['2~4人房', '微信邀战', '需登录'],
    accent: '#f16c8d',
    emblem: 'portal',
    requiresAuth: true,
    action: { kind: 'autochess_rooms', ruleset: 'standard' },
  },

  // Awakened (half_hs) Auto-Chess (2)
  {
    id: 'hhs_lobby4',
    category: 'half_hs',
    title: '4人觉醒演习',
    shortTitle: '4人觉醒演习',
    en: 'AWAKENED 4-PLAYER',
    badge: '半变身演习',
    categoryTag: '觉醒局',
    tagline: '全员开局变身 · 体验高血高机动博弈',
    desc: '在全员 1/2 经典变身强化规则下与 3 名 AI 演习，快速熟悉独立 1~5 费卡池、半量召唤物与技能拉锯节奏。',
    highlights: ['全员变身', '独立5费池', '游客可玩'],
    accent: '#c084fc',
    emblem: 'phoenixleaf',
    requiresAuth: false,
    action: { kind: 'autochess_match', ruleset: 'half_hs', matchMode: 'lobby4' },
  },
  {
    id: 'hhs_ranked',
    category: 'half_hs',
    title: '8人觉醒排位',
    shortTitle: '8人觉醒排位',
    en: 'AWAKENED 8P',
    badge: '独立天梯',
    categoryTag: '觉醒局',
    tagline: '觉醒榜独立冲分 · 高耐久长线博弈',
    desc: '觉醒局专属 8 人排位天梯与星币结算，全员高血蓝、高机动、强技能博弈，检验中后期阵型深度，需登录参与。',
    highlights: ['独立段位', '1/2变身规则', '需登录'],
    accent: '#e879f9',
    emblem: 'bloodmoon',
    requiresAuth: true,
    action: { kind: 'autochess_match', ruleset: 'half_hs', matchMode: 'ranked' },
  },

  // Classic Tactical RPG (3)
  {
    id: 'classic_free',
    category: 'classic',
    title: '自由对战',
    shortTitle: '经典自由对战',
    en: 'CLASSIC FREE BATTLE',
    badge: '手动对决',
    categoryTag: '经典对决',
    tagline: '1v1 至 4v4 自由配队 · 手动走位择招',
    desc: '自由编组星辉与晨曦两队阵容，亲自掌控移动、招式轮盘与闪避/反击/格挡反应，打赢赢取解锁金币。',
    highlights: ['1v1~4v4', '招式轮盘', '需登录'],
    accent: '#f59e0b',
    emblem: 'flame',
    requiresAuth: true,
    action: { kind: 'classic', classicMode: 'free' },
  },
  {
    id: 'classic_tournament',
    category: 'classic',
    title: '星光锦标赛',
    shortTitle: '经典锦标赛',
    en: 'CLASSIC TOURNAMENT',
    badge: '多轮赛制',
    categoryTag: '经典对决',
    tagline: '常规赛 + 季后赛 · 夺冠赢丰厚金币',
    desc: '组建报名小队征战常规赛与多赛制季后赛（12 进 8 / 16 强双败等），关键场次亲自上阵掌控胜负。',
    highlights: ['多赛制季后赛', '高额奖金', '需登录'],
    accent: '#f4c86a',
    emblem: 'giant',
    requiresAuth: true,
    action: { kind: 'classic', classicMode: 'tournament' },
  },
  {
    id: 'classic_sandbox',
    category: 'classic',
    title: '全角沙盒实验',
    shortTitle: '经典沙盒',
    en: 'CLASSIC SANDBOX',
    badge: '全角免费',
    categoryTag: '经典对决',
    tagline: '全角色无门槛开放 · 自由试招验机制',
    desc: '无需消耗金币解锁即可调用全部经典角色，自由配队测试连招伤害、召唤物交互与地形走位战术。',
    highlights: ['全角色解锁', '机制实验', '需登录'],
    accent: '#48d68d',
    emblem: 'quill',
    requiresAuth: true,
    action: { kind: 'classic', classicMode: 'sandbox' },
  },
];

export function getCategoryById(id: LobbyCategoryId): LobbyCategoryDef {
  return LOBBY_CATEGORIES.find(c => c.id === id) ?? LOBBY_CATEGORIES[0];
}

export function getModesByCategory(id: LobbyCategoryId): LobbyModeDef[] {
  return LOBBY_MODES.filter(m => m.category === id);
}

export function getRulesetDisplayName(ruleset: AutoChessRuleset): string {
  return ruleset === 'half_hs' ? '觉醒' : '常态';
}

export interface StripLayoutMetrics {
  cardW: number;
  gap: number;
  step: number;
  contentW: number;
  leadingPad: number;
  maxScroll: number;
}

const DENSITY_SPEC: Record<LobbyStripDensity, { cardW: number; gap: number }> = {
  wide: { cardW: 384, gap: 20 },
  standard: { cardW: 304, gap: 16 },
  compact: { cardW: 242, gap: 14 },
};

export function getStripMetrics(
  viewportW: number,
  itemCount: number,
  density: LobbyStripDensity,
): StripLayoutMetrics {
  const safeCount = Math.max(0, itemCount);
  const spec = DENSITY_SPEC[density] ?? DENSITY_SPEC.standard;
  // Slightly cap card width if viewport is unexpectedly small.
  const cardW = Math.min(spec.cardW, Math.max(200, Math.floor(viewportW - 24)));
  const gap = spec.gap;
  const step = cardW + gap;
  const rawW = safeCount > 0 ? safeCount * cardW + (safeCount - 1) * gap : 0;
  if (rawW <= viewportW) {
    const leadingPad = Math.max(0, Math.floor((viewportW - rawW) / 2));
    return {
      cardW,
      gap,
      step,
      contentW: viewportW,
      leadingPad,
      maxScroll: 0,
    };
  }
  const edgePad = 14;
  const contentW = rawW + edgePad * 2;
  return {
    cardW,
    gap,
    step,
    contentW,
    leadingPad: edgePad,
    maxScroll: Math.max(0, contentW - viewportW),
  };
}

export function getItemScrollOffset(
  index: number,
  viewportW: number,
  metrics: StripLayoutMetrics,
  align: 'center' | 'start' = 'center',
): number {
  if (metrics.maxScroll <= 0) return 0;
  const itemLeft = metrics.leadingPad + Math.max(0, index) * metrics.step;
  const target = align === 'start'
    ? itemLeft - metrics.leadingPad
    : itemLeft + metrics.cardW / 2 - viewportW / 2;
  return Math.max(0, Math.min(metrics.maxScroll, Math.round(target)));
}

export function computeStripSnapTarget(
  currentScroll: number,
  velocityPxPerSec: number,
  viewportW: number,
  metrics: StripLayoutMetrics,
  itemCount: number,
): { index: number; offset: number } {
  if (itemCount <= 1 || metrics.maxScroll <= 0) {
    return { index: 0, offset: 0 };
  }
  // Project flick distance slightly so quick left/right swipes advance cleanly by 1+ cards.
  const projected = currentScroll - velocityPxPerSec * 0.16;
  const viewportCenter = projected + viewportW / 2;
  let bestIndex = 0;
  let bestDist = Infinity;
  for (let i = 0; i < itemCount; i += 1) {
    const cx = metrics.leadingPad + i * metrics.step + metrics.cardW / 2;
    const d = Math.abs(cx - viewportCenter);
    if (d < bestDist) {
      bestDist = d;
      bestIndex = i;
    }
  }
  // Guarantee a directional flick over threshold shifts at least 1 card if not at boundary.
  const currentCenter = currentScroll + viewportW / 2;
  let anchorIndex = 0;
  let anchorDist = Infinity;
  for (let i = 0; i < itemCount; i += 1) {
    const cx = metrics.leadingPad + i * metrics.step + metrics.cardW / 2;
    const d = Math.abs(cx - currentCenter);
    if (d < anchorDist) {
      anchorDist = d;
      anchorIndex = i;
    }
  }
  if (bestIndex === anchorIndex && Math.abs(velocityPxPerSec) >= 260) {
    // Positive finger velocity (dragging right) moves scroll left (index - 1).
    bestIndex = Math.max(0, Math.min(itemCount - 1, anchorIndex + (velocityPxPerSec < 0 ? 1 : -1)));
  }
  return {
    index: bestIndex,
    offset: getItemScrollOffset(bestIndex, viewportW, metrics, 'center'),
  };
}

export function getFlatCategoryStartIndex(categoryId: LobbyCategoryId): number {
  const idx = LOBBY_MODES.findIndex(m => m.category === categoryId);
  return idx >= 0 ? idx : 0;
}
