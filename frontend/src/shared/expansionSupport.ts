import { useEffect, useRef, useState } from 'react';

import { Redo2, Undo2 } from 'lucide-react';

import { ApiError, api, compareSerials, requestId, sortBySerial, type Character, type Effect, type Room, type Simulation } from '../shared/types';

import { useRuntimeSettings } from '../settings/settings';

import { linkPaneScrolling } from '../shared/paneScrolling';

import { CharacterLink } from '../knowledge/KnowledgeUI';

import { PlayoffGraph, defaultPlayoff, playoffLabels, drawLabels } from '../tournament/Playoffs';

import { AdminManagementPanel, PermissionGatePanel, PlayerManagementPanel, hasPermission, isSuperAdmin } from '../account/AccountUI';

import type { AutoChessAccount } from '../autochess/types';

export type Feedback = { onError: (message: string) => void };

export const rid = requestId;

export const labels: Record<string, string> = { dodge: '闪避', counter: '反击', block: '格挡', name: '名称', serial: '编号',
  attrs: '数值属性', str_attrs: '字符串属性', spells: '技能', effects: '技能效果', inventory: '初始物品',
  timing: '发动时机', category: '技能类别', phase: '阶段', type: '效果类型', pre_transformed: '特殊初始变身状态',
  skill_id: '技能唯一编号', skill_index: '固定技能编号',
  default_persist: '默认持续', cooldown_rounds: '冷却回合', _once_per_battle: '每场限一次' };

Object.assign(labels, { GLOBAL_RANGE_OVERRIDE:'全局攻击射程覆盖', _mp_formula:'特殊魔力费用公式',
  _mp_formula_transformed:'变身后魔力费用骰式', initial_phase:'初始阶段', cost_blood_ml:'消耗血液（毫升）',
  cost_hp_pct_current:'消耗当前生命比例', cost_hp_dice:'生命费用骰式', cost_mp_pct_max:'消耗最大魔力比例',
  cost_mp_pct_current:'消耗当前魔力比例', cost_counter_type:'消耗计数器类型', cost_counter_amount:'计数器费用',
  weapon_required:'所需武器形态', weapon_state:'武器形态', counter_required:'所需计数器', counter_type:'计数器类型',
  max_value:'计数器上限', variant:'特殊防护种类', on_enter_mp_drain_pct:'入场魔力吸取比例',
  on_enter_attr_debuff:'入场属性削减', on_enter_trigger_rate:'入场触发概率', ally_safe:'伤害豁免友方',
  hp_thresholds:'生命触发阈值', target_phase:'目标阶段', linked_summon:'关联召唤物', exclude:'排除列表',
  chant_interruptible:'吟唱可打断', prep_free:'准备阶段免费使用', item:'物品名称', count:'数量' });

export const backupReasons:Record<string,string> = { manual:'手动备份', 'before save':'保存前自动备份',
  'before settings save':'设置保存前自动备份', 'before restore':'恢复前自动备份', 'before training weights':'权重替换前自动备份', 'before browser upgrade':'升级前版本' };

export type EnumMap = Record<string, Record<string, string>>;

export const defaultSpell = () => ({ name: '新技能', timing: '2', category: 1, phase: 0, 消耗mp: 0, effects: [defaultEffect()] });

export const defaultEffect = () => ({ type: 1, 客体: 4, 伤害骰: '1d6', 成功率: 70, 射程: 1, 可闪避性: 1, 可反击性: 1 });

export const simulationKey = 'combat-simulation';

export const simulationStatus = { queued: '模拟排队中', running: '模拟运行中', completed: '模拟已完成', cancelled: '模拟已取消', failed: '模拟失败' };
export function simulationPending(status?: string) {
  return status === 'queued' || status === 'running';
}
