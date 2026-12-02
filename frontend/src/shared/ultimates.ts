import type { PresentationStep } from './types';

export type UltimateTier = 'ultimate' | 'signature';
export type UltimateTrigger = 'action' | 'release' | 'sunset';

export interface UltimateSpec {
  skillId: string;
  serial: string;
  name: string;
  tagline: string;
  accent?: string;
  tier: UltimateTier;
  /** Which PresentationStep kinds trigger the portrait cut-in. Defaults to ['action']. */
  triggerOn?: readonly UltimateTrigger[];
}

export interface UltimateMatch {
  spec: UltimateSpec;
  step: PresentationStep;
  label: string;
  trigger: UltimateTrigger;
}

/**
 * Unified ultimate / signature skill registry shared across MiniGame and WebUI.
 * - tier === 'ultimate': always triggers on cast (high-cost, once-per-battle, chant release, domain, or finisher).
 * - tier === 'signature': core iconic skill for compact-kit characters, subject to per-unit cooldown throttling.
 */
export const ULTIMATE_SPECS: readonly UltimateSpec[] = [
  // Y1 炎焱
  { skillId: 'Y1-S002', serial: 'Y1', name: '火焰附魔', tagline: '赤焰缠锋 · 烈火焚阵', accent: '#e46c4a', tier: 'signature' },

  // Y2 达尼厄斯
  { skillId: 'Y2-S002', serial: 'Y2', name: '召唤使魔', tagline: '星火契约 · 使魔降临', accent: '#d6824b', tier: 'ultimate' },
  { skillId: 'Y2-S001', serial: 'Y2', name: '火球术', tagline: '炽星陨落 · 魔导轰击', accent: '#df6b35', tier: 'signature' },

  // Y3 灵牛
  { skillId: 'Y3-S002', serial: 'Y3', name: '附魔术', tagline: '灵角蓄势 · 重拳破敌', accent: '#5db3a6', tier: 'signature' },

  // Y4 星闪
  { skillId: 'Y4-S002', serial: 'Y4', name: '演唱', tagline: '星光舞台 · 全场共鸣', accent: '#e5a44d', tier: 'ultimate' },
  { skillId: 'Y4-S001', serial: 'Y4', name: '星闪攻击', tagline: '双星连闪 · 璀璨一击', accent: '#8e7dff', tier: 'signature' },

  // Y5 血天使
  { skillId: 'Y5-S002', serial: 'Y5', name: '吸血', tagline: '猩红圣咏 · 翼下汲命', accent: '#de5b82', tier: 'signature' },

  // Y6 雪人v2
  { skillId: 'Y6-S005', serial: 'Y6', name: '堆雪人', tagline: '霜雪塑形 · 冬日守护', accent: '#6bb8e8', tier: 'ultimate' },
  { skillId: 'Y6-S001', serial: 'Y6', name: '制造雪带', tagline: '极寒领域 · 飞雪封疆', accent: '#79d0f2', tier: 'ultimate' },

  // Y60 雪人（经典版）
  { skillId: 'Y60-S001', serial: 'Y60', name: '制造雪带', tagline: '凛冬初雪 · 霜原展开', accent: '#84c5d6', tier: 'ultimate' },

  // Y7 环花暖
  { skillId: 'Y7-S003', serial: 'Y7', name: '返生之花', tagline: '枯木逢春 · 奇迹盛放', accent: '#d87fb8', tier: 'ultimate' },
  { skillId: 'Y7-S002', serial: 'Y7', name: '治愈领域', tagline: '繁花庇护 · 暖意弥散', accent: '#b789d9', tier: 'ultimate' },

  // Y8 比哈米
  { skillId: 'Y8-S004', serial: 'Y8', name: '最后的款待-恢复', tagline: '甜蜜茶会 · 终章馈赠', accent: '#72d9a8', tier: 'ultimate' },
  { skillId: 'Y8-S007', serial: 'Y8', name: '最后的款待-进攻', tagline: '星糖盛宴 · 全员鼓舞', accent: '#e48ba8', tier: 'ultimate' },

  // Y9 木落-荣枯
  { skillId: 'Y9-S004', serial: 'Y9', name: '阶段转换', tagline: '荣枯流转 · 形态解放', accent: '#8cb87a', tier: 'ultimate' },
  { skillId: 'Y9-S003', serial: 'Y9', name: '领域·生', tagline: '万物萌发 · 翠域降生', accent: '#58b87d', tier: 'ultimate' },
  { skillId: 'Y9-S007', serial: 'Y9', name: '领域·灭', tagline: '霜木枯凋 · 寂灭之境', accent: '#997c74', tier: 'ultimate' },

  // Y10 春晌
  { skillId: 'Y10-S001', serial: 'Y10', name: '屏障术', tagline: '春光织盾 · 绝对守御', accent: '#e0b75e', tier: 'ultimate' },
  { skillId: 'Y10-S004', serial: 'Y10', name: '召唤蜂鸟', tagline: '灵翼振羽 · 翠影驰援', accent: '#5ec9a8', tier: 'ultimate' },

  // Y11 蓝
  { skillId: 'Y11-S002', serial: 'Y11', name: '黑雾笼罩', tagline: '幽冥黑幕 · 寂静吞噬', accent: '#6d8fd1', tier: 'ultimate' },
  { skillId: 'Y11-S001', serial: 'Y11', name: '挥动镰刀', tagline: '冷月镰影 · 凛冽收割', accent: '#5f84c9', tier: 'signature' },

  // Y12 斯瑞提卡
  { skillId: 'Y12-S004', serial: 'Y12', name: '空间引入', tagline: '裂隙洞开 · 异界召临', accent: '#9d8df2', tier: 'ultimate' },

  // Y13 “巨人”
  { skillId: 'Y13-S004', serial: 'Y13', name: '魔力护体', tagline: '苍穹魔躯 · 屹立如岳', accent: '#c99b68', tier: 'signature' },

  // Y14 余烬
  { skillId: 'Y14-S016', serial: 'Y14', name: '极限技·凶斩', tagline: 'LIMIT BREAK · 终极一斩', accent: '#d87ef0', tier: 'ultimate' },
  { skillId: 'Y14-S007', serial: 'Y14', name: 'L型贯穿激光', tagline: '像素超载 · 贯星光束', accent: '#c567d4', tier: 'ultimate' },
  { skillId: 'Y14-S014', serial: 'Y14', name: '三连斩·散', tagline: '迅捷剑舞 · 疾风三连', accent: '#6fa4e8', tier: 'ultimate' },
  { skillId: 'Y14-S015', serial: 'Y14', name: '三连斩·聚', tagline: '勇气蓄刃 · 破势重斩', accent: '#df8558', tier: 'ultimate' },
  { skillId: 'Y14-S020', serial: 'Y14', name: '光速救援', tagline: '超音疾驰 · 瞬影护航', accent: '#569cf5', tier: 'ultimate' },

  // Y15 葬火
  { skillId: 'Y15-S006', serial: 'Y15', name: '葬火流光', tagline: '天火倾泻 · 焚尽穹苍', accent: '#f07143', tier: 'ultimate' },
  { skillId: 'Y15-S001', serial: 'Y15', name: '爆破圈', tagline: '炽焰结界 · 烈爆起燃', accent: '#e85d38', tier: 'ultimate' },

  // Y16 罗杰
  { skillId: 'Y16-S012', serial: 'Y16', name: '月光王座全额率输出', tagline: '满月倾注 · 终结裁决', accent: '#8caeff', tier: 'ultimate' },
  { skillId: 'Y16-S010', serial: 'Y16', name: '万众瞩目的乌托邦', tagline: '星穹圣箭 · 理想降临', accent: '#9d7ff0', tier: 'ultimate', triggerOn: ['release'] },
  { skillId: 'Y16-S011', serial: 'Y16', name: '已然遥远的理想城', tagline: '幻筑高墙 · 守护彼岸', accent: '#6892db', tier: 'ultimate' },
  { skillId: 'Y16-S002', serial: 'Y16', name: '虚假之月', tagline: '悬月高升 · 辉映战场', accent: '#7c9ce0', tier: 'ultimate' },

  // Y17 夜诏明
  { skillId: 'Y17-S002', serial: 'Y17', name: '阿瑞卡纳律动', tagline: '赤月咏唱 · 秘仪终响', accent: '#e04f75', tier: 'ultimate', triggerOn: ['release'] },
  { skillId: 'Y17-S004', serial: 'Y17', name: '祭炼式-破', tagline: '血祭破壁 · 宿命贯穿', accent: '#d63e64', tier: 'ultimate', triggerOn: ['release'] },
  { skillId: 'Y17-S006', serial: 'Y17', name: '污血战争', tagline: '猩红狂潮 · 血海吞天', accent: '#c93855', tier: 'ultimate' },
  { skillId: 'Y17-S011', serial: 'Y17', name: '血月斩击', tagline: '赤弧连斩 · 血月蚀空', accent: '#de5274', tier: 'ultimate' },

  // Y18 夕歌谣梦
  { skillId: 'Y18-S001', serial: 'Y18', name: '四季之歌·春', tagline: '春律轻吟 · 仙境初开', accent: '#e882ac', tier: 'ultimate' },
  { skillId: 'Y18-S002', serial: 'Y18', name: '四季之歌·夏', tagline: '盛夏向阳 · 炽花繁盛', accent: '#f0b64a', tier: 'ultimate' },
  { skillId: 'Y18-S003', serial: 'Y18', name: '四季之歌·秋', tagline: '金秋谣梦 · 落叶回响', accent: '#e0834c', tier: 'ultimate' },
  { skillId: 'Y18-S004', serial: 'Y18', name: '四季之歌·冬', tagline: '霜冬寂歌 · 银雪覆梦', accent: '#6d9ce8', tier: 'ultimate' },

  // Y19 木落-焚秋
  { skillId: 'Y19-S004', serial: 'Y19', name: '在绚丽的秋日夕阳下', tagline: '焚羽落日 · 终幕绝唱', accent: '#f26b42', tier: 'ultimate', triggerOn: ['action', 'sunset'] },
  { skillId: 'Y19-S003', serial: 'Y19', name: '而彼落叶，将最后再绽放一次', tagline: '残叶燃辉 · 绚烂盛放', accent: '#e67a45', tier: 'ultimate' },
];

export const ULTIMATE_BY_SKILL_ID: Readonly<Record<string, UltimateSpec>> = Object.fromEntries(
  ULTIMATE_SPECS.map((spec) => [spec.skillId, spec]),
);

const DEFAULT_TRIGGERS: readonly UltimateTrigger[] = ['action'];

export function ultimateSpecFor(skillId?: string | null): UltimateSpec | undefined {
  if (!skillId) return undefined;
  return ULTIMATE_BY_SKILL_ID[skillId];
}

/**
 * Determine whether a recorded PresentationStep represents an ultimate cast moment
 * that should trigger the portrait cut-in animation.
 */
export function matchUltimateStep(
  step: Pick<PresentationStep, 'kind' | 'skill_id' | 'label' | 'action_id' | 'change'>,
  siblingSteps?: readonly Pick<PresentationStep, 'kind' | 'skill_id' | 'action_id'>[],
): UltimateMatch | null {
  const spec = ultimateSpecFor(step.skill_id);
  if (!spec) return null;

  const allowed = spec.triggerOn ?? DEFAULT_TRIGGERS;

  if (step.kind === 'action') {
    if (!allowed.includes('action')) return null;
    // Skip cut-in if this action only started a chant (a sibling 'prepare' step exists for the same action).
    if (
      siblingSteps?.some(
        (other) =>
          other.kind === 'prepare' &&
          (step.action_id ? other.action_id === step.action_id : other.skill_id === step.skill_id),
      )
    ) {
      return null;
    }
    return { spec, step: step as PresentationStep, label: step.label || spec.name, trigger: 'action' };
  }

  if (step.kind === 'release') {
    if (!allowed.includes('release')) return null;
    return { spec, step: step as PresentationStep, label: step.label || spec.name, trigger: 'release' };
  }

  if (step.kind === 'sunset') {
    if (!allowed.includes('sunset') || step.change !== 'burst') return null;
    return { spec, step: step as PresentationStep, label: `${spec.name} · 夕阳终爆`, trigger: 'sunset' };
  }

  return null;
}

export interface ThrottleOptions {
  /** Minimum wall-clock cooldown in ms for repeated 'signature' casts by the same unit. */
  signatureCooldownMs?: number;
  /** Minimum round gap for repeated 'signature' casts by the same unit when round info is supplied. */
  signatureCooldownRounds?: number;
}

/**
 * Deduplicates ultimate cut-ins by event/action key and throttles compact-kit 'signature' skills
 * so they feel impactful without spamming every single turn.
 */
export class UltimateThrottle {
  private readonly seenKeys = new Set<string>();
  private readonly lastSignatureTime = new Map<string, number>();
  private readonly lastSignatureRound = new Map<string, number>();
  private readonly signatureCooldownMs: number;
  private readonly signatureCooldownRounds: number;

  constructor(options: ThrottleOptions = {}) {
    this.signatureCooldownMs = options.signatureCooldownMs ?? 8000;
    this.signatureCooldownRounds = options.signatureCooldownRounds ?? 2;
  }

  reset(): void {
    this.seenKeys.clear();
    this.lastSignatureTime.clear();
    this.lastSignatureRound.clear();
  }

  shouldTrigger(
    match: UltimateMatch,
    unitKey: string,
    dedupeKey: string,
    now: number,
    round?: number,
  ): boolean {
    if (this.seenKeys.has(dedupeKey)) return false;
    this.seenKeys.add(dedupeKey);
    if (this.seenKeys.size > 256) {
      const oldest = this.seenKeys.values().next().value;
      if (oldest !== undefined) this.seenKeys.delete(oldest);
    }

    if (match.spec.tier === 'ultimate') {
      return true;
    }

    const scopeKey = `${unitKey}:${match.spec.skillId}`;
    const lastTime = this.lastSignatureTime.get(scopeKey);
    const lastRound = this.lastSignatureRound.get(scopeKey);
    const timeOk = lastTime === undefined || now - lastTime >= this.signatureCooldownMs;
    const roundOk =
      round === undefined || lastRound === undefined || round - lastRound >= this.signatureCooldownRounds;

    if (!timeOk && !roundOk) {
      return false;
    }

    this.lastSignatureTime.set(scopeKey, now);
    if (round !== undefined) {
      this.lastSignatureRound.set(scopeKey, round);
    }
    return true;
  }
}

export function cutinDurationMs(speed: number, reduced: boolean): number {
  if (reduced) return 620;
  if (speed >= 4) return 520;
  if (speed >= 2) return 840;
  return 1260;
}
