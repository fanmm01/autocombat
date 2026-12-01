import type {
  AutoChessCombatFrame,
  AutoChessCombatSnapshot,
  AutoChessPresentationStep,
  AutoChessVfxPopup,
} from '../types';
import { IMPACT } from './CombatPlayback';

export interface CombatCue {
  at: number;
  step: AutoChessPresentationStep;
  popup?: AutoChessVfxPopup;
  lane: number;
}

export const SETTLED = 0.92;
const cache = new WeakMap<AutoChessCombatFrame, CombatCue[]>();

export function shieldChange(step: AutoChessPresentationStep): number {
  if (step.kind !== 'effect' || step.effect?.type !== 'shield') return 0;
  return (step.change === 'remove' ? 0 : step.effect.value ?? 0) - (step.before_effect?.value ?? 0);
}

function feedback(step: AutoChessPresentationStep, critical: boolean): Pick<AutoChessVfxPopup, 'kind' | 'text' | 'crit'> | undefined {
  if (step.kind === 'resource' && step.before !== undefined && step.after !== undefined) {
    const delta = step.after - step.before;
    if (!delta) return;
    const amount = delta > 0 ? `+${delta}` : `${delta}`;
    if (step.resource === 'hp') return { kind: delta < 0 ? 'dmg' : 'heal', text: amount, crit: delta < 0 && critical };
    if (step.resource) return { kind: step.resource, text: `${step.resource === 'moon' ? '月能' : step.resource.toUpperCase()} ${amount}` };
  }
  if (step.kind === 'shield' && step.value) return { kind: 'shield', text: `吸收 ${step.value}` };
  const shield = shieldChange(step);
  if (shield > 0) return { kind: 'shield', text: `护盾 +${shield}` };
  if (step.kind === 'miss') return { kind: 'miss', text: '未命中' };
  if (step.kind === 'immune') return { kind: 'immune', text: '免疫' };
  if (step.kind === 'reaction' && step.outcome === '成功') {
    return { kind: 'reaction', text: step.choice === 'dodge' ? '闪避' : step.choice === 'block' ? '格挡' : '反击' };
  }
  if (step.kind === 'defeat') return { kind: 'status', text: step.change === 'expire' ? '退场' : '阵亡' };
  if (step.kind === 'revive') return { kind: 'heal', text: '复活' };
  if (step.kind === 'summon') return { kind: 'summon', text: step.label ? `召唤 ${step.label}` : '召唤' };
  if (step.kind === 'item' && step.label) {
    const destination = step.change === 'personal' ? '个人库存' : step.change === 'shared_ready' ? '共享库存' : '';
    return { kind: 'item', text: [step.label, step.value ? `×${step.value}` : '', destination].filter(Boolean).join(' ') };
  }
  if (step.kind === 'prepare') return { kind: 'status', text: '吟唱' };
  if (step.kind === 'protect') return { kind: 'status', text: step.change === 'apply' ? '不可指定' : '保护解除' };
  if (step.kind === 'summon_count') return { kind: 'summon', text: `藤蔓 ×${step.after ?? 0}` };
  if (step.kind === 'sunset' && step.change === 'execute') return { kind: 'status', text: '斩杀' };
  if (step.kind === 'effect' && step.effect?.linked_summon && step.change !== 'update') {
    return { kind: 'status', text: step.change === 'remove' ? '月相解除' : '月相链接' };
  }
  if (step.kind === 'effect' && step.effect?.auxType && step.change === 'apply') {
    return { kind: 'status', text: step.effect.auxType };
  }
}

const resultKinds = new Set(['resource', 'shield', 'reaction', 'miss', 'immune', 'impact', 'defeat', 'revive']);

export function combatCues(frame: AutoChessCombatFrame): CombatCue[] {
  const existing = cache.get(frame);
  if (existing) return existing;
  const steps = frame.presentation ?? [];
  const lanes = new Map<string, number>();
  const coords = new Map(frame.snapshot.units.map((unit) => [unit.uid, unit.coord]));
  const critical = new Map<string, boolean>();
  const available = new Map<string, number>();
  let last = 0;
  const cues = steps.map((step, index) => {
    const base = 0.04 + (index / Math.max(steps.length - 1, 1)) * 0.72;
    const group = step.action_id ?? '';
    if (step.kind === 'action' || step.kind === 'release') available.set(group, base + 0.13);
    if (step.kind === 'roll') critical.clear();
    const key = `${group}:${step.target ?? step.uid}`;
    if (step.kind === 'impact') critical.set(key, !!step.crit);
    const at = Math.max(last, base, resultKinds.has(step.kind) ? available.get(group) ?? base : base);
    last = at;
    const targetFirst = ['summon', 'summon_count', 'effect', 'item'].includes(step.kind) || (step.kind === 'sunset' && !!step.target);
    const uid = (targetFirst ? step.target ?? step.uid : step.uid) ?? '';
    const coord = (targetFirst ? step.target_coord : undefined) ?? step.coord ?? coords.get(uid);
    const info = feedback(step, critical.get(key) ?? false);
    if (info?.kind === 'dmg') critical.delete(key);
    const lane = coord ? lanes.get(coord) ?? 0 : 0;
    if (coord && info) lanes.set(coord, lane + 1);
    return { at, step, lane, popup: coord && info ? { ...info, coord, uid } : undefined };
  });
  cache.set(frame, cues);
  return cues;
}

export function legacyPopups(frame: AutoChessCombatFrame, before: AutoChessCombatSnapshot | null): AutoChessVfxPopup[] {
  const popups = new Map<string, AutoChessVfxPopup>();
  for (const unit of before?.units ?? []) {
    const next = frame.snapshot.units.find((entry) => entry.uid === unit.uid);
    const coord = next?.coord ?? unit.coord;
    const hp = (next?.hp ?? 0) - unit.hp;
    const shield = (next?.shield ?? 0) - unit.shield;
    if (hp && coord) popups.set(`${unit.uid}:hp`, { uid: unit.uid, coord, kind: hp < 0 ? 'dmg' : 'heal', text: hp < 0 ? String(hp) : `+${hp}` });
    if (shield && coord) popups.set(`${unit.uid}:shield`, { uid: unit.uid, coord, kind: 'shield', text: `护盾 ${shield < 0 ? shield : `+${shield}`}` });
  }
  return [...popups.values()];
}

type BattleSound = 'cast' | 'summon' | 'hit';
export function combatSounds(frame: AutoChessCombatFrame, from: number, through: number): BattleSound[] {
  const sounds = new Set<BattleSound>();
  if (frame.presentation) {
    for (const cue of combatCues(frame)) {
      if (cue.at <= from || cue.at > through) continue;
      if (cue.step.kind === 'summon') sounds.add('summon');
      else if (cue.step.kind === 'action' || cue.step.kind === 'release') sounds.add('cast');
      else if (cue.popup?.kind === 'dmg' || cue.popup?.kind === 'shield') sounds.add('hit');
    }
  } else if (from < IMPACT && through >= IMPACT) {
    const events = frame.vfx_events ?? [];
    if (events.some(e => e.type === 'action')) sounds.add(events.some(e => e.vfx_kind === 'summon') ? 'summon' : 'cast');
    if (events.some(e => e.popups?.some(p => p.kind === 'dmg'))) sounds.add('hit');
  }
  return [...sounds];
}
