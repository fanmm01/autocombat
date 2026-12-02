import articles from '../data/encyclopedia.json';
import type { AutoChessCatalog, AutoChessUnitWiki, AutoChessWikiSkill } from '../autochess/types';
import type { Character, Effect } from '../shared/types';
import { resolveEncyclopediaValues, type EncyclopediaData } from './encyclopediaValues';

export type ProseBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'table'; rows: { label: string; value: string }[] }
  | { kind: 'list'; style: 'ordered' | 'unordered' | 'levels'; start?: number; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'paragraph'; text: string };

export interface SkillParameterRow {
  label: string;
  value: string;
}

export interface SkillDetailViewData {
  id: string;
  name: string;
  phase: number;
  phaseLabel: string;
  timing: string;
  icon: string;
  ownerLabel: string;
  description: string;
  parameters: SkillParameterRow[];
  facts: string[];
  factBlocks: ProseBlock[];
  modeNotes: string[];
  modeNotesTitle?: string;
}

type RawProfile = Pick<Character, 'emblem' | 'color' | 'role' | 'traits' | 'skills' | 'passives' | 'basic'>;
const profiles: Record<string, RawProfile> = articles;

export const PARAMETER_LABELS = new Set([
  '目标',
  '作用对象',
  '射程',
  '作用半径',
  '范围',
  '持续时间',
  '技能冷却',
  '同时存在上限',
  '召唤数量',
]);

const SECTION_TITLES = new Set(['施放要求', '技能效果', '冰冻来源', '八层循环', '叠加与衰减', '小雪人']);

export function stripEncyclopediaMarkup(text: string): string {
  return String(text || '')
    .replace(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g, (_m, term, alias) => String(alias || term))
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

function parseParameterLine(text: string): { label: string; value: string } | null {
  const match =
    text.match(/^\*\*([^*\n]{1,12})\*\*\s*[：:]?\s*(.+)$/) ??
    text.match(/^([^：:。！？*#>]{1,12})[：:]\s*(.+)$/);
  if (!match || /^第\s*\d+\s*层$/.test(match[1]) || /^[-+]|^\d+[.)、]/.test(match[1])) return null;
  if (match[2].length > 80 || /[。！？].+/.test(match[2])) return null;
  return { label: match[1], value: match[2] };
}

export function parseEncyclopediaBlocks(content: string | string[]): ProseBlock[] {
  const lines = (Array.isArray(content) ? content : [content]).flatMap(text => String(text || '').split(/\r?\n/));
  const blocks: ProseBlock[] = [];
  const listKind = (text: string): 'levels' | 'ordered' | 'unordered' | null =>
    /^第\s*\d+\s*层[：:]/.test(text)
      ? 'levels'
      : /^\d+[.)、]\s+/.test(text)
        ? 'ordered'
        : /^[-*+]\s+/.test(text)
          ? 'unordered'
          : null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading || SECTION_TITLES.has(line)) {
      blocks.push({ kind: 'heading', text: heading?.[2] ?? line });
      continue;
    }
    if (parseParameterLine(line)) {
      const rows: { label: string; value: string }[] = [];
      while (i < lines.length) {
        const text = lines[i].trim();
        if (!text) {
          i += 1;
          continue;
        }
        const entry = parseParameterLine(text);
        if (!entry) break;
        rows.push(entry);
        i += 1;
      }
      i -= 1;
      blocks.push({ kind: 'table', rows });
      continue;
    }
    const kind = listKind(line);
    if (kind) {
      const start = kind === 'ordered' ? Number(line.match(/^\d+/)?.[0]) || 1 : undefined;
      const items: string[] = [];
      while (i < lines.length && listKind(lines[i].trim()) === kind) {
        const raw = lines[i].trim();
        const text =
          kind === 'levels'
            ? raw
            : raw.replace(kind === 'ordered' ? /^\d+[.)、]\s+/ : /^[-*+]\s+/, '');
        items.push(text);
        i += 1;
      }
      i -= 1;
      blocks.push({ kind: 'list', style: kind, start, items });
    } else if (line.startsWith('> ')) {
      blocks.push({ kind: 'quote', text: line.slice(2) });
    } else {
      blocks.push({ kind: 'paragraph', text: line });
    }
  }
  return blocks;
}

function splitParametersAndFacts(
  skill: Pick<Character['skills'][number], 'cost' | 'limits' | 'facts'>,
  resolvedData: EncyclopediaData,
): { parameters: SkillParameterRow[]; facts: string[] } {
  const parameters: SkillParameterRow[] = [
    { label: '消耗', value: resolveEncyclopediaValues(skill.cost || '0 MP', resolvedData) },
  ];
  const facts: string[] = [];
  let inTemplate = false;
  for (const line of skill.facts || []) {
    if (/^#{1,6}\s|^小雪人$/.test(line)) inTemplate = true;
    const match = line.match(/^([^：]+)：(.+)$/);
    if (!inTemplate && match && PARAMETER_LABELS.has(match[1])) {
      parameters.push({
        label: match[1],
        value: resolveEncyclopediaValues(match[2].trim(), resolvedData),
      });
    } else {
      facts.push(resolveEncyclopediaValues(line, resolvedData));
    }
  }
  if (skill.limits) {
    parameters.push({
      label: '范围与条件',
      value: resolveEncyclopediaValues(skill.limits, resolvedData),
    });
  }
  return { parameters, facts };
}

function upsertParam(parameters: SkillParameterRow[], label: string, value: string): void {
  const existing = parameters.find(p => p.label === label);
  if (existing) {
    existing.value = value;
  } else {
    parameters.push({ label, value });
  }
}

export function resolveClassicSkillDetail(
  character: Character,
  skill: Character['skills'][number],
  modeNotes: string[] = [],
  modeNotesTitle = '经典手动精简说明',
): SkillDetailViewData {
  const spell =
    (character.spells || []).find(s => s.name === skill.name && (s.phase ?? 0) === (skill.phase ?? 0)) ??
    (character.spells || []).find(s => s.name === skill.name) ??
    {};
  const summonName = (spell.effects || []).map((effect: Record<string, unknown>) => effect['召唤物模板']).find(Boolean);
  const resolvedData: EncyclopediaData = {
    character,
    spell,
    summonTemplate: summonName ? character.summon_templates?.[String(summonName)] : undefined,
  };
  const description = resolveEncyclopediaValues(skill.description || '', resolvedData);
  const { parameters, facts } = splitParametersAndFacts(skill, resolvedData);
  const phase = skill.phase ?? 0;
  const phaseLabel =
    character.serial === 'Y14'
      ? ({ 0: '通用', 1: '魂斗罗', 2: '最终幻想', 3: '音速索尼克' } as Record<number, string>)[phase] || (phase ? `形态${phase}` : '')
      : phase === 99
        ? '场外'
        : phase > 0
          ? `阶段${phase}`
          : '';
  return {
    id: skill.id,
    name: skill.name,
    phase,
    phaseLabel,
    timing: skill.timing || '主动',
    icon: skill.icon || '/ui/icons/star.svg',
    ownerLabel: `${character.serial} ${character.name}`,
    description,
    parameters,
    facts,
    factBlocks: parseEncyclopediaBlocks(facts),
    modeNotes,
    modeNotesTitle: modeNotes.length ? modeNotesTitle : undefined,
  };
}

export function resolveAutoChessSkillDetail(
  catalog: AutoChessCatalog | null,
  unit: AutoChessUnitWiki,
  skill: AutoChessWikiSkill,
): SkillDetailViewData {
  const profile = profiles[unit.serial];
  const article =
    profile?.skills.find(a => a.name === skill.name && (a.phase ?? 0) === (skill.phase ?? 0)) ??
    profile?.skills.find(a => a.name === skill.name) ??
    null;

  const spellList: Effect[] = unit.skills
    .map(s => s.spell)
    .filter((sp): sp is Effect => Boolean(sp && typeof sp === 'object'));
  const spell: Effect =
    skill.spell ??
    spellList.find(s => s.name === skill.name && (s.phase ?? 0) === (skill.phase ?? 0)) ??
    {};

  const syntheticCharacter: Character = {
    serial: unit.serial,
    name: unit.name,
    attrs: unit.attrs || {},
    str_attrs: unit.str_attrs || {},
    spells: spellList,
    portrait: '',
    avatar: '',
    summon_templates: catalog?.summon_templates || {},
    item_templates: catalog?.item_templates || {},
    passive_rules: unit.passive_rules || {},
    blood_rules: unit.blood_rules || {},
    inventory: [],
    initial_phase: unit.initial_phase ?? 0,
    initial_weapon: unit.initial_weapon ?? '',
    初始血液: unit['初始血液'] ?? 0,
    emblem: unit.emblem || profile?.emblem || 'star',
    color: unit.accent || profile?.color || '#847fc0',
    role: unit.role,
    traits: [],
    passives: [],
    basic: '',
    skills: [],
  };

  const summonName = (spell.effects || []).map((effect: Record<string, unknown>) => effect['召唤物模板']).find(Boolean);
  const resolvedData: EncyclopediaData = {
    character: syntheticCharacter,
    spell,
    summonTemplate: summonName ? syntheticCharacter.summon_templates?.[String(summonName)] : undefined,
  };

  const canResolveArticle = Boolean(article && Object.keys(spell).length > 0);
  let description = skill.summary || '强化或状态联动技能';
  let parameters: SkillParameterRow[] = [
    { label: '消耗', value: skill.mp_cost !== 0 && skill.mp_cost !== '' ? `${skill.mp_cost} MP` : '0 MP' },
  ];
  let facts: string[] = [];

  if (canResolveArticle && article) {
    description = resolveEncyclopediaValues(article.description, resolvedData);
    const split = splitParametersAndFacts(article, resolvedData);
    parameters = split.parameters;
    facts = split.facts;
  } else if (article && !/\{\{/.test(article.description)) {
    description = article.description;
  }

  // Ensure AutoChess effective range, cooldown & mode-specific MP cost are always accurately shown.
  if (
    catalog?.ruleset === 'half_hs' &&
    typeof spell._mp_formula_transformed === 'string' &&
    spell._mp_formula_transformed
  ) {
    upsertParam(parameters, '消耗', `${spell._mp_formula_transformed} MP`);
  }
  if (skill.range !== null && skill.range !== undefined) {
    upsertParam(parameters, '射程', `${skill.range} 格`);
  } else if (!parameters.some(p => p.label === '射程')) {
    parameters.push({ label: '射程', value: '自身 / 无限制' });
  }
  if (skill.cooldown > 0) {
    upsertParam(parameters, '技能冷却', `${skill.cooldown} 轮`);
  }
  if (skill.mp_cost !== 0 && skill.mp_cost !== '' && parameters[0]?.label === '消耗' && parameters[0].value.includes('未配置')) {
    parameters[0].value = `${skill.mp_cost} MP`;
  }

  // Strip any leftover unresolved template tokens if a minimal fallback catalog was passed.
  const cleanFallback = (s: string) => s.replace(/\{\{[^{}]+\}\}/g, '详见局内规则');
  description = cleanFallback(description);
  parameters = parameters.map(p => ({ label: p.label, value: cleanFallback(p.value) }));
  facts = facts.map(cleanFallback);

  const modeNotes = [...(skill.autochess_notes || [])];
  const modeLabel = catalog?.ruleset === 'half_hs' ? '觉醒' : '常规';

  return {
    id: article?.id ?? JSON.stringify([unit.serial, skill.name, skill.phase]),
    name: skill.name,
    phase: skill.phase,
    phaseLabel: skill.phase_label || '',
    timing: skill.timing || article?.timing || '主动作',
    icon: article?.icon || '/ui/icons/star.svg',
    ownerLabel: `${unit.serial} ${unit.name} · ${unit.cost}费 · ${modeLabel}模式`,
    description,
    parameters,
    facts,
    factBlocks: parseEncyclopediaBlocks(facts),
    modeNotes,
    modeNotesTitle: modeNotes.length ? `自走棋专属适配与星级说明（${modeLabel}）` : undefined,
  };
}
