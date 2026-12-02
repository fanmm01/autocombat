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
  /**
   * Empirical trigger probability in (0, 1].
   * - 1.00: rare once-per-battle / chant-release / finisher skills (<= 0.4 casts/match)
   * - 0.65-0.75: uncommon heavy ultimates (~0.7-0.9 casts/match)
   * - 0.40-0.45: once-per-match core skills (~0.9-1.4 casts/match)
   * - 0.15-0.35: frequent domains/heals/summons
   * - 0.05: compact-kit or ultra-frequent skills (including Y10 屏障术, Y15 爆破圈, Y11 蓝, Y5 血天使, Y3 灵牛, etc.)
   */
  triggerChance?: number;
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
 * Unified ultimate / signature skill registry shared across MiniGame (Classic, Melee, AutoChess)
 * and WebUI. Probabilities are empirically calibrated from 50 balanced 3v3 engine simulations
 * and live spectate observations, paired with a global 5-second per-skill hard cooldown.
 */
export const ULTIMATE_SPECS: readonly UltimateSpec[] = [
  // Y1 炎焱（精简技能组：5% 小概率触发）
  { skillId: 'Y1-S002', serial: 'Y1', name: '火焰附魔', tagline: '赤焰缠锋 · 烈火焚阵', accent: '#e46c4a', tier: 'signature', triggerChance: 0.05 },

  // Y2 达尼厄斯（火球术 3.1/场 5%；召唤使魔 1.1/场 45%）
  { skillId: 'Y2-S002', serial: 'Y2', name: '召唤使魔', tagline: '星火契约 · 使魔降临', accent: '#d6824b', tier: 'ultimate', triggerChance: 0.45 },
  { skillId: 'Y2-S001', serial: 'Y2', name: '火球术', tagline: '炽星陨落 · 魔导轰击', accent: '#df6b35', tier: 'signature', triggerChance: 0.05 },

  // Y3 灵牛（精简技能组：5% 小概率触发）
  { skillId: 'Y3-S002', serial: 'Y3', name: '附魔术', tagline: '灵角蓄势 · 重拳破敌', accent: '#5db3a6', tier: 'signature', triggerChance: 0.05 },

  // Y4 星闪（星闪攻击 4.5/场 5%；演唱 1.0/场 45%）
  { skillId: 'Y4-S002', serial: 'Y4', name: '演唱', tagline: '星光舞台 · 全场共鸣', accent: '#e5a44d', tier: 'ultimate', triggerChance: 0.45 },
  { skillId: 'Y4-S001', serial: 'Y4', name: '星闪攻击', tagline: '双星连闪 · 璀璨一击', accent: '#8e7dff', tier: 'signature', triggerChance: 0.05 },

  // Y5 血天使（精简技能组 / 6.7/场：5% 小概率触发）
  { skillId: 'Y5-S002', serial: 'Y5', name: '吸血', tagline: '猩红圣咏 · 翼下汲命', accent: '#de5b82', tier: 'signature', triggerChance: 0.05 },

  // Y6 雪人v2（堆雪人 1.1/场 45%；制造雪带实测仅 0.20/场 100%）
  { skillId: 'Y6-S005', serial: 'Y6', name: '堆雪人', tagline: '霜雪塑形 · 冬日守护', accent: '#6bb8e8', tier: 'ultimate', triggerChance: 0.45 },
  { skillId: 'Y6-S001', serial: 'Y6', name: '制造雪带', tagline: '极寒领域 · 飞雪封疆', accent: '#79d0f2', tier: 'ultimate', triggerChance: 1.0 },

  // Y60 雪人（经典版，制造雪带 0.93/场 45%）
  { skillId: 'Y60-S001', serial: 'Y60', name: '制造雪带', tagline: '凛冬初雪 · 霜原展开', accent: '#84c5d6', tier: 'ultimate', triggerChance: 0.45 },

  // Y7 环花暖（返生之花限次 0.40/场 100%；治愈领域 1.80/场 25%）
  { skillId: 'Y7-S003', serial: 'Y7', name: '返生之花', tagline: '枯木逢春 · 奇迹盛放', accent: '#d87fb8', tier: 'ultimate', triggerChance: 1.0 },
  { skillId: 'Y7-S002', serial: 'Y7', name: '治愈领域', tagline: '繁花庇护 · 暖意弥散', accent: '#b789d9', tier: 'ultimate', triggerChance: 0.25 },

  // Y8 比哈米（最后的款待两招合计 4.80/场，单场最高 9 次：各 15%）
  { skillId: 'Y8-S004', serial: 'Y8', name: '最后的款待-恢复', tagline: '甜蜜茶会 · 终章馈赠', accent: '#72d9a8', tier: 'ultimate', triggerChance: 0.15 },
  { skillId: 'Y8-S007', serial: 'Y8', name: '最后的款待-进攻', tagline: '星糖盛宴 · 全员鼓舞', accent: '#e48ba8', tier: 'ultimate', triggerChance: 0.15 },

  // Y9 木落-荣枯（阶段转换/领域·灭 0.40/场 100%；领域·生 1.47/场 35%）
  { skillId: 'Y9-S004', serial: 'Y9', name: '阶段转换', tagline: '荣枯流转 · 形态解放', accent: '#8cb87a', tier: 'ultimate', triggerChance: 1.0 },
  { skillId: 'Y9-S003', serial: 'Y9', name: '领域·生', tagline: '万物萌发 · 翠域降生', accent: '#58b87d', tier: 'ultimate', triggerChance: 0.35 },
  { skillId: 'Y9-S007', serial: 'Y9', name: '领域·灭', tagline: '霜木枯凋 · 寂灭之境', accent: '#997c74', tier: 'ultimate', triggerChance: 1.0 },

  // Y10 春晌（实测观战可单轮连放十余次屏障术 -> 屏障术降至 5% signature；召唤蜂鸟 15%）
  { skillId: 'Y10-S001', serial: 'Y10', name: '屏障术', tagline: '春光织盾 · 绝对守御', accent: '#e0b75e', tier: 'signature', triggerChance: 0.05 },
  { skillId: 'Y10-S004', serial: 'Y10', name: '召唤蜂鸟', tagline: '灵翼振羽 · 翠影驰援', accent: '#5ec9a8', tier: 'ultimate', triggerChance: 0.15 },

  // Y11 蓝（精简技能组：5% 小概率触发）
  { skillId: 'Y11-S002', serial: 'Y11', name: '黑雾笼罩', tagline: '幽冥黑幕 · 寂静吞噬', accent: '#6d8fd1', tier: 'signature', triggerChance: 0.05 },
  { skillId: 'Y11-S001', serial: 'Y11', name: '挥动镰刀', tagline: '冷月镰影 · 凛冽收割', accent: '#5f84c9', tier: 'signature', triggerChance: 0.05 },

  // Y12 斯瑞提卡（唯一大招，实测 1.40/场：40%）
  { skillId: 'Y12-S004', serial: 'Y12', name: '空间引入', tagline: '裂隙洞开 · 异界召临', accent: '#a83b4e', tier: 'ultimate', triggerChance: 0.4 },

  // Y13 “巨人”（精简被动型技能组：5% 小概率触发）
  { skillId: 'Y13-S004', serial: 'Y13', name: '魔力护体', tagline: '苍穹魔躯 · 屹立如岳', accent: '#c99b68', tier: 'signature', triggerChance: 0.05 },

  // Y14 余烬（极限技 0.20 / 贯穿激光 0.13 / 光速救援 0.33 -> 100%；三连斩 0.93-1.00 -> 40%）
  { skillId: 'Y14-S016', serial: 'Y14', name: '极限技·凶斩', tagline: 'LIMIT BREAK · 终极一斩', accent: '#d87ef0', tier: 'ultimate', triggerChance: 1.0 },
  { skillId: 'Y14-S007', serial: 'Y14', name: 'L型贯穿激光', tagline: '像素超载 · 贯星光束', accent: '#c567d4', tier: 'ultimate', triggerChance: 1.0 },
  { skillId: 'Y14-S014', serial: 'Y14', name: '三连斩·散', tagline: '迅捷剑舞 · 疾风三连', accent: '#6fa4e8', tier: 'ultimate', triggerChance: 0.4 },
  { skillId: 'Y14-S015', serial: 'Y14', name: '三连斩·聚', tagline: '勇气蓄刃 · 破势重斩', accent: '#df8558', tier: 'ultimate', triggerChance: 0.4 },
  { skillId: 'Y14-S020', serial: 'Y14', name: '光速救援', tagline: '超音疾驰 · 瞬影护航', accent: '#569cf5', tier: 'ultimate', triggerChance: 1.0 },

  // Y15 葬火（葬火流光 0.87/场 65%；爆破圈实测高达 8.20/场 -> 5% signature）
  { skillId: 'Y15-S006', serial: 'Y15', name: '葬火流光', tagline: '天火倾泻 · 焚尽穹苍', accent: '#f07143', tier: 'ultimate', triggerChance: 0.65 },
  { skillId: 'Y15-S001', serial: 'Y15', name: '爆破圈', tagline: '炽焰结界 · 烈爆起燃', accent: '#e85d38', tier: 'signature', triggerChance: 0.05 },

  // Y16 罗杰（月光王座 0.27 / 乌托邦 release 0.27 / 理想城 0.20 -> 100%；虚假之月 0.73 -> 75%）
  { skillId: 'Y16-S012', serial: 'Y16', name: '月光王座全额率输出', tagline: '满月倾注 · 终结裁决', accent: '#8caeff', tier: 'ultimate', triggerChance: 1.0 },
  { skillId: 'Y16-S010', serial: 'Y16', name: '万众瞩目的乌托邦', tagline: '星穹圣箭 · 理想降临', accent: '#9d7ff0', tier: 'ultimate', triggerChance: 1.0, triggerOn: ['release'] },
  { skillId: 'Y16-S011', serial: 'Y16', name: '已然遥远的理想城', tagline: '幻筑高墙 · 守护彼岸', accent: '#6892db', tier: 'ultimate', triggerChance: 1.0 },
  { skillId: 'Y16-S002', serial: 'Y16', name: '虚假之月', tagline: '悬月高升 · 辉映战场', accent: '#7c9ce0', tier: 'ultimate', triggerChance: 0.75 },

  // Y17 夜诏明（吟唱爆发 & 污血战争 0.13 -> 100%；血月斩击 1.00 -> 45%）
  { skillId: 'Y17-S002', serial: 'Y17', name: '阿瑞卡纳律动', tagline: '赤月咏唱 · 秘仪终响', accent: '#e04f75', tier: 'ultimate', triggerChance: 1.0, triggerOn: ['release'] },
  { skillId: 'Y17-S004', serial: 'Y17', name: '祭炼式-破', tagline: '血祭破壁 · 宿命贯穿', accent: '#d63e64', tier: 'ultimate', triggerChance: 1.0, triggerOn: ['release'] },
  { skillId: 'Y17-S006', serial: 'Y17', name: '污血战争', tagline: '猩红狂潮 · 血海吞天', accent: '#c93855', tier: 'ultimate', triggerChance: 1.0 },
  { skillId: 'Y17-S011', serial: 'Y17', name: '血月斩击', tagline: '赤弧连斩 · 血月蚀空', accent: '#de5274', tier: 'ultimate', triggerChance: 0.45 },

  // Y18 夕歌谣梦（四季合计 6.53/场，按实测频度阶梯降频：春15% / 夏20% / 秋25% / 冬30%）
  { skillId: 'Y18-S001', serial: 'Y18', name: '四季之歌·春', tagline: '春律轻吟 · 仙境初开', accent: '#e882ac', tier: 'ultimate', triggerChance: 0.15 },
  { skillId: 'Y18-S002', serial: 'Y18', name: '四季之歌·夏', tagline: '盛夏向阳 · 炽花繁盛', accent: '#f0b64a', tier: 'ultimate', triggerChance: 0.2 },
  { skillId: 'Y18-S003', serial: 'Y18', name: '四季之歌·秋', tagline: '金秋谣梦 · 落叶回响', accent: '#e0834c', tier: 'ultimate', triggerChance: 0.25 },
  { skillId: 'Y18-S004', serial: 'Y18', name: '四季之歌·冬', tagline: '霜冬寂歌 · 银雪覆梦', accent: '#6d9ce8', tier: 'ultimate', triggerChance: 0.3 },

  // Y19 木落-焚秋（秋日夕阳下 0.13 限次 + 终爆 100%；而彼落叶 1.07 -> 45%）
  { skillId: 'Y19-S004', serial: 'Y19', name: '在绚丽的秋日夕阳下', tagline: '焚羽落日 · 终幕绝唱', accent: '#f26b42', tier: 'ultimate', triggerChance: 1.0, triggerOn: ['action', 'sunset'] },
  { skillId: 'Y19-S003', serial: 'Y19', name: '而彼落叶，将最后再绽放一次', tagline: '残叶燃辉 · 绚烂盛放', accent: '#e67a45', tier: 'ultimate', triggerChance: 0.45 },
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
  /** Global hard cooldown in ms per skillId (default: 5000ms = at most once per 5s per skill). */
  minSkillCooldownMs?: number;
  /** Minimum wall-clock cooldown in ms for repeated 'signature' casts by the same unit. */
  signatureCooldownMs?: number;
  /** Minimum round gap for repeated 'signature' casts by the same unit when round info is supplied. */
  signatureCooldownRounds?: number;
}

/**
 * Deduplicates ultimate cut-ins by event/action key, enforces a global 5-second hard
 * cooldown per skill, applies empirical trigger probabilities, and further throttles
 * compact-kit 'signature' skills.
 */
export class UltimateThrottle {
  private readonly seenKeys = new Set<string>();
  private readonly lastSkillTime = new Map<string, number>();
  private readonly lastSignatureTime = new Map<string, number>();
  private readonly lastSignatureRound = new Map<string, number>();
  private readonly minSkillCooldownMs: number;
  private readonly signatureCooldownMs: number;
  private readonly signatureCooldownRounds: number;

  constructor(options: ThrottleOptions = {}) {
    this.minSkillCooldownMs = options.minSkillCooldownMs ?? 5000;
    this.signatureCooldownMs = options.signatureCooldownMs ?? 8000;
    this.signatureCooldownRounds = options.signatureCooldownRounds ?? 2;
  }

  reset(): void {
    this.seenKeys.clear();
    this.lastSkillTime.clear();
    this.lastSignatureTime.clear();
    this.lastSignatureRound.clear();
  }

  shouldTrigger(
    match: UltimateMatch,
    unitKey: string,
    dedupeKey: string,
    now: number,
    round?: number,
    rng: () => number = Math.random,
  ): boolean {
    if (this.seenKeys.has(dedupeKey)) return false;
    this.seenKeys.add(dedupeKey);
    if (this.seenKeys.size > 256) {
      const oldest = this.seenKeys.values().next().value;
      if (oldest !== undefined) this.seenKeys.delete(oldest);
    }

    // Hard floor: every skill triggers at most once within minSkillCooldownMs (5s by default)
    const skillKey = match.spec.skillId;
    const prevSkillAt = this.lastSkillTime.get(skillKey);
    if (prevSkillAt !== undefined && now - prevSkillAt < this.minSkillCooldownMs) {
      return false;
    }

    const chance = match.spec.triggerChance ?? 1;
    if (chance < 1 && rng() >= chance) {
      return false;
    }

    if (match.spec.tier === 'signature') {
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
    }

    this.lastSkillTime.set(skillKey, now);
    return true;
  }
}

export function cutinDurationMs(speed: number, reduced: boolean): number {
  if (reduced) return 620;
  if (speed >= 4) return 520;
  if (speed >= 2) return 840;
  return 1260;
}
