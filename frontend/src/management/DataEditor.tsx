import { simulationPending } from '../shared/expansionSupport';
import { useEffect, useRef, useState } from 'react';

import { Redo2, Undo2 } from 'lucide-react';

import { ApiError, api, compareSerials, requestId, sortBySerial, type Character, type Effect, type Room, type Simulation } from '../shared/types';

import { useRuntimeSettings } from '../settings/settings';

import { linkPaneScrolling } from '../shared/paneScrolling';

import { CharacterLink } from '../knowledge/KnowledgeUI';

import { PlayoffGraph, defaultPlayoff, playoffLabels, drawLabels } from '../tournament/Playoffs';

import { AdminManagementPanel, PermissionGatePanel, PlayerManagementPanel, hasPermission, isSuperAdmin } from '../account/AccountUI';
import { useConfirm } from '../shared/ConfirmDialog';

import type { AutoChessAccount } from '../autochess/types';
import { Feedback, rid, labels, backupReasons, EnumMap, defaultSpell, defaultEffect, simulationKey, simulationStatus } from "../shared/expansionSupport";


// Use type-specific fields immediately when the effect selector changes.
function switchEffectType(value: Effect, type: number, samples: Record<string, any>): Effect {
  const defaults: Record<number, Effect> = {
    1: defaultEffect(),
    2: { type, 客体: 1, 护盾值: '1d8', 持续回合: 2 },
    3: { type, 客体: 1, 回复hp: '1d6', 回复mp: 0 },
    4: { type, 客体: 1, 辅助效果: '伤害骰加值', 辅助效果值: 1, 持续回合: 1 },
    7: { type, 客体: 1, 引发目标法术: 1, 引发延迟回合: 1 },
    8: { type, 客体: 35, 作用半径: 1, 持续回合: 3, 伤害骰: '1d6', 领域中心跟随: 1 },
    10: { type, 客体: 1, 回复总量: 6, 持续回合: 3 },
  };
  const template = structuredClone(defaults[type] || samples.__effectTemplates?.[type] || { type, 客体: 1 });
  for (const key of Object.keys(template)) {
    if (key !== 'type' && Object.hasOwn(value, key)) template[key] = structuredClone(value[key]);
  }
  template.type = type;
  if (Object.hasOwn(value, '_disabled')) template._disabled = value._disabled;
  return template;
}


function AddField({ add, suggestions }: { add: (key: string) => void; suggestions: string[] }) {
  const [key, setKey] = useState('');
  const id = useRef('fields-' + rid());
  return <div className="add-field"><input aria-label="新增属性名称" placeholder="属性名称" list={id.current} value={key} onChange={e => setKey(e.target.value)}/>
    <datalist id={id.current}>{suggestions.map(k => <option key={k} value={k}/>)}</datalist>
    <button type="button" className="button subtle" disabled={!key.trim() || key.trim() === '_disabled'} onClick={() => { add(key.trim()); setKey(''); }}>添加属性</button></div>;
}


export function Fields({ value, change, name = '', enums, samples }: {
  value: any; change: (v: any) => void; name?: string; enums: EnumMap; samples: Record<string, any>;
}) {
  if (Array.isArray(value)) return <div className="field-list">{value.map((v, i) => <details className={'editor-block ' + (['effects', 'spells'].includes(name) && v?._disabled ? 'disabled-effect' : '')} key={v?.skill_id || i} open>
    <summary>{labels[name] || name} {name === 'spells' ? v?.skill_index ?? '待分配' : i + 1}{v?.name ? ` · ${v.name}` : ''}{['effects', 'spells'].includes(name) && v?._disabled && ' · 已禁用'}</summary>
    {name === 'effects' && <div className="effect-enable"><label><input type="checkbox" aria-label={`启用效果 ${i + 1}`} checked={!v?._disabled} onChange={e => change(value.map((x, j) => j === i ? {...x, _disabled: !e.target.checked} : x))}/>启用此效果</label><small>保存后生效；禁用效果以注释保留在 Python 文件中，可继续编辑和重新启用。</small></div>}
    <Fields name={name === 'spells' ? 'spell' : name === 'effects' ? 'effect' : 'entry'} value={v} change={next => change(value.map((x, j) => j === i ? next : x))} enums={enums} samples={samples}/>
    <button className="text-button danger-text" onClick={() => change(value.filter((_, j) => j !== i))}>删除{labels[name] || '此项'}</button>
    {name === 'spells' && <button className="text-button" style={{ marginLeft: 16 }} onClick={() => change(value.map((x, j) => j === i ? { ...x, _disabled: !x._disabled } : x))}>{v?._disabled ? '启用技能' : '禁用技能'}</button>}
  </details>)}<button className="button subtle" onClick={() => change([...value, name === 'spells' ? defaultSpell() : name === 'effects' ? defaultEffect() : name === 'inventory' ? { item: '蛋糕HP', count: 1 } : {}])}>新增{labels[name] || '条目'}</button></div>;
  const choices = samples.__byType?.[name] || samples;
  if (value && typeof value === 'object') return <div className="field-table"><div className="field-table-heading"><span>属性</span><span>值</span></div>{Object.entries(value).filter(([key]) => !['_disabled', 'next_skill_index'].includes(key)).map(([key, v]) => <div className="field-row" key={key}>
    <div><label>{labels[key] || key}</label>{!['skill_id', 'skill_index'].includes(key) && <button aria-label={'删除属性 ' + key} className="field-remove" onClick={() => { const next = { ...value }; delete next[key]; change(next); }}>×</button>}</div>
    {['skill_id', 'skill_index'].includes(key) ? <output aria-label={labels[key]}>{String(v)}</output> : v !== null && typeof v === 'object' ? <details open={['spells', 'effects'].includes(key)}><summary>{Array.isArray(v) ? `${v.length} 项` : `${Object.keys(v).length} 个属性`}</summary><Fields value={v} name={key} change={next => change({ ...value, [key]: next })} enums={enums} samples={samples}/></details>
      : enums[key] ? <select aria-label={labels[key] || key} value={String(v)} onChange={e => change(name === 'effect' && key === 'type' ? switchEffectType(value, Number(e.target.value), samples) : { ...value, [key]: typeof v === 'number' ? (/^-?\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value) : e.target.value })}>
        {!Object.hasOwn(enums[key], String(v)) && <option value={String(v)}>{String(v)}</option>}{Object.entries(enums[key]).map(([k, text]) => <option key={k} value={k}>{text} ({k})</option>)}</select>
        : typeof v === 'boolean' ? <input aria-label={labels[key] || key} type="checkbox" checked={v} onChange={e => change({ ...value, [key]: e.target.checked })}/>
          : <input aria-label={labels[key] || key} type={typeof v === 'number' ? 'number' : 'text'} step="any" value={v == null ? '' : String(v)} onChange={e => change({ ...value, [key]: typeof v === 'number' ? Number(e.target.value) : e.target.value })}/>}
  </div>)}<AddField suggestions={Object.keys(choices).filter(k => !(k in value) && !k.startsWith('__') && !['_disabled', 'skill_id', 'skill_index', 'next_skill_index'].includes(k))} add={key => change({ ...value, [key]: structuredClone(choices[key] ?? (name === 'attrs' ? 0 : '')) })}/></div>;
  return <input value={String(value ?? '')} onChange={e => change(typeof value === 'number' ? Number(e.target.value) : e.target.value)}/>;
}


export function DataEditor({
  onError,
  onSaved,
  account,
  authLoaded,
  onOpenAuth,
}: Feedback & {
  onSaved: () => void;
  account: AutoChessAccount | null;
  authLoaded: boolean;
  onOpenAuth: (mode?: 'login' | 'register', prompt?: string) => void;
}) {
  const confirmDialog = useConfirm();
  const canManageChars = hasPermission(account, 'character_manage');
  const canManagePlayers = hasPermission(account, 'player_manage');
  const superAdmin = isSuperAdmin(account);
  const authScope = `${account?.id ?? ''}:${account?.role ?? ''}:${(account?.permissions ?? []).join(',')}`;
  const [data, setData] = useState<Effect | null>(null);
  const undoStack = useRef<Effect[]>([]);
  const redoStack = useRef<Effect[]>([]);
  const editorLayout = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [showDisabled, setShowDisabled] = useState(false);
  const [tab, setTab] = useState('characters');
  const [backups, setBackups] = useState<Effect[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [dirty, setDirty] = useState(false);
  const [training, setTraining] = useState<Effect | null>(null);
  const [trainingTargets, setTrainingTargets] = useState<string[]>([]);
  const load = async () => {
    const selected = data?.characters[index]?.serial;
    const d = await api<Effect>('/data');
    const found = d.characters.findIndex((ch: Effect) => ch.serial === selected);
    setIndex(found >= 0 ? found : Math.max(0, d.characters.findIndex((ch: Effect) => d.enabled_serials.includes(ch.serial))));
    if (found >= 0 && !d.enabled_serials.includes(selected)) setShowDisabled(true);
    setData(d); setDirty(false);
    undoStack.current = []; redoStack.current = [];
    setBackups((await api<{ backups: Effect[] }>('/backups')).backups);
  };
  async function work(fn: () => Promise<void>) { setBusy(true); try { await fn(); } catch (e) { onError((e as Error).message); } finally { setBusy(false); } }
  useEffect(() => {
    if (!authLoaded) return;
    if (!canManageChars) {
      setData(null);
      setBackups([]);
      setDirty(false);
      setMessage('');
      setTraining(null);
      setTab('characters');
      undoStack.current = [];
      redoStack.current = [];
      return;
    }
    void work(load);
    api<{ jobs: Effect[] }>('/training').then(x => setTraining(x.jobs[0] || null)).catch(() => {});
  }, [authLoaded, canManageChars, authScope]);
  useEffect(() => {
    if ((tab === 'players' && !canManagePlayers) || (tab === 'admins' && !superAdmin)) {
      setTab('characters');
    }
  }, [tab, canManagePlayers, superAdmin]);
  const trainingPending = simulationPending(training?.status);
  useEffect(() => { if (!canManageChars || !training || !trainingPending) return; const timer = setInterval(() => api<Effect>('/simulations/' + training.id).then(setTraining).catch(e => onError(e.message)), 1000); return () => clearInterval(timer); }, [canManageChars, training?.id, trainingPending]);
  useEffect(() => { if (canManageChars && training?.status === 'completed') { api<Effect>('/data').then(latest => setData(old => old ? { ...old, needs_training: latest.needs_training } : latest)); api<{backups:Effect[]}>('/backups').then(x => setBackups(x.backups)); } }, [canManageChars, training?.id, training?.status]);
  useEffect(() => {
    if (editorLayout.current) return linkPaneScrolling(editorLayout.current);
  }, [tab, !!data]);
  const saveLock = useRef(false);
  const saveData = async () => {
    if (!data || busy || saveLock.current || !dirty || !data.characters.some((ch: Effect) => data.enabled_serials.includes(ch.serial))) return;
    saveLock.current=true;
    try { await work(async () => { const result = await api<Effect>('/data/save', data); setMessage('已保存，并自动备份：' + result.backup); await load(); onSaved(); }); }
    finally { saveLock.current=false; }
  };
  useEffect(()=>{
    const handler=(event:KeyboardEvent)=>{
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 's') {
        event.preventDefault(); if (event.repeat) return;
        if (canManageChars && tab !== 'players' && tab !== 'admins') void saveData();
        return;
      }
      if (!canManageChars || !data || tab === 'players' || tab === 'admins') return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.closest('input, textarea, select') || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      const undo = key === 'z' && !event.shiftKey;
      const redo = (key === 'y' && !event.shiftKey) || (key === 'z' && event.shiftKey);
      if (undo && undoStack.current.length) {
        event.preventDefault();
        redoStack.current.push(structuredClone(data));
        setData(undoStack.current.pop()!); setDirty(true);
      } else if (redo && redoStack.current.length) {
        event.preventDefault();
        undoStack.current.push(structuredClone(data));
        setData(redoStack.current.pop()!); setDirty(true);
      }
    };
    window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);
  });
  if (!authLoaded) return <div className="page"><h1>角色管理</h1><p>正在验证登录状态…</p></div>;
  if (!canManageChars) {
    return <PermissionGatePanel title="角色管理" permissionLabel="角色管理" account={account} onOpenAuth={onOpenAuth} />;
  }
  if (!data) return <div className="page"><h1>角色管理</h1><p>正在读取数据…</p></div>;
  const samples: Record<string, any> = {};
  function collect(value: any) { if (Array.isArray(value)) value.forEach(collect); else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => { samples[k] ??= v; collect(v); }); }
  collect(data.characters);
  samples.__effectTemplates = {};
  for (const character of data.characters) for (const spell of character.spells || []) for (const effect of spell.effects || []) {
    const previous = samples.__effectTemplates[effect.type];
    if (!previous || Object.keys(effect).length < Object.keys(previous).length) {
      samples.__effectTemplates[effect.type] = Object.fromEntries(Object.entries(effect).filter(([key]) => key !== '_disabled'));
    }
  }
  samples.__byType = data.fields;
  const edit = (next: Effect) => {
    if (!data) return;
    undoStack.current.push(structuredClone(data));
    if (undoStack.current.length > 100) undoStack.current.shift();
    redoStack.current = [];
    setData(next); setDirty(true);
  };
  const characters = data.characters as Effect[];
  const orderedCharacters = sortBySerial(characters);
  const enabled = new Set<string>(data.enabled_serials);
  const enabledCount = characters.filter(ch => enabled.has(ch.serial)).length;
  const selectedTrainingTargets = orderedCharacters.filter(ch => enabled.has(ch.serial) && trainingTargets.includes(ch.serial)).map(ch => ch.serial);
  const selectedCharacter = characters[index];
  const missingTemplates = [...new Set<string>((selectedCharacter?.spells || []).filter((s: Effect) => !s._disabled).flatMap((s: Effect) => (s.effects || []).filter((e: Effect) => !e._disabled && e['召唤物模板'] && !Object.hasOwn(data.summons, e['召唤物模板'])).map((e: Effect) => e['召唤物模板'])))];
  const addCharacter = () => { const reserved = new Set([...data.reserved, ...characters.map(c => c.serial)]); let n = 1; while (reserved.has('Y' + n)) n++; edit({ ...data, enabled_serials: [...data.enabled_serials, 'Y' + n], characters: [...characters, { name: '新角色', serial: 'Y' + n, attrs: { 体力: 10, 体力上限: 10, 魔力: 10, 魔力上限: 10, 敏捷: 50, 闪避: 25, 斗殴: 50, 行动力: 8, 等级: 1 }, str_attrs: { 伤害值: '1d6' }, inventory: [], spells: [defaultSpell()] }] }); setIndex(characters.length); };
  const roster = (active: boolean) => orderedCharacters.map(ch => {
    const i = characters.indexOf(ch);
    return enabled.has(ch.serial) === active && <button type="button" className={'roster-character ' + (i === index ? 'active' : '')} key={ch.serial} onClick={() => setIndex(i)}>{ch.serial} · {ch.name}{!active && <small>已禁用</small>}</button>;
  });
  const deleteCharacter = () => {
    const remaining = characters.filter((_, i) => i !== index);
    const nextIndex = Math.max(0, remaining.findIndex(ch => enabled.has(ch.serial)));
    edit({ ...data, enabled_serials: data.enabled_serials.filter((s: string) => s !== selectedCharacter.serial), characters: remaining });
    setIndex(nextIndex);
    if (remaining[nextIndex] && !enabled.has(remaining[nextIndex].serial)) setShowDisabled(true);
  };
  return <div className="page management-page"><div className="section-heading"><div><h1>角色管理</h1><p className="muted">基础版统一数据 · 属性—值编辑 · {dirty ? '有未保存修改' : '已同步'}{data.needs_training ? ' · 权重需要重新训练' : ''}</p></div>
    <button className="button primary" disabled={busy || !dirty || enabledCount === 0} onClick={saveData}>保存</button><div className="expansion-toolbar management-history"><button className="button" aria-label="&#25764;&#38144;" title="&#25764;&#38144; (Ctrl/&#8984;+Z)" disabled={!undoStack.current.length} onClick={() => { if (!data) return; redoStack.current.push(structuredClone(data)); setData(undoStack.current.pop()!); setDirty(true); }}><Undo2 size={16}/></button><button className="button" aria-label="&#37325;&#20570;" title="&#37325;&#20570; (Ctrl+Y / &#8984;+Shift+Z)" disabled={!redoStack.current.length} onClick={() => { if (!data) return; undoStack.current.push(structuredClone(data)); setData(redoStack.current.pop()!); setDirty(true); }}><Redo2 size={16}/></button></div></div>
    <div className="tabs"><button className={tab === 'characters' ? 'active' : ''} onClick={() => setTab('characters')}>魔法少女</button><button className={tab === 'summons' ? 'active' : ''} onClick={() => setTab('summons')}>召唤物模板</button><button className={tab === 'items' ? 'active' : ''} onClick={() => setTab('items')}>物品模板</button><button className={tab === 'backups' ? 'active' : ''} onClick={() => setTab('backups')}>备份与训练</button>{canManagePlayers && <button className={tab === 'players' ? 'active' : ''} onClick={() => setTab('players')}>玩家管理</button>}{superAdmin && <button className={tab === 'admins' ? 'active' : ''} onClick={() => setTab('admins')}>管理员管理</button>}</div>
    {data.settings?.GLOBAL_RANGE_OVERRIDE === 1 && <p className="muted">基础数据当前开启全局射程覆盖（攻击射程为 99）；可在“设置 · 全局规则”中关闭。领域半径仍按各效果计算。</p>}
    {message && <p className="save-message" role="status">{message}</p>}
    {enabledCount === 0 && <p className="danger-text" role="alert">至少保留一名启用角色才能保存。</p>}
    {tab === 'characters' ? <div className="editor-layout" ref={editorLayout}><aside className="panel editor-roster"><div className="roster-group"><h3>已启用（{enabledCount}）</h3>{roster(true)}</div><details className="roster-group disabled-roster" open={showDisabled} onToggle={e => setShowDisabled(e.currentTarget.open)}><summary>已禁用（{characters.length - enabledCount}）</summary>{roster(false)}</details><button className="button" onClick={addCharacter}>新建角色</button></aside>
      <section className="panel editor-content">{selectedCharacter && <><div className="character-enable"><label><input aria-label="启用此角色" type="checkbox" checked={enabled.has(selectedCharacter.serial)} onChange={e => {
          edit({ ...data, enabled_serials: e.target.checked ? [...data.enabled_serials, selectedCharacter.serial] : data.enabled_serials.filter((s: string) => s !== selectedCharacter.serial) });
          if (!e.target.checked) setShowDisabled(true);
        }}/><strong>启用此角色</strong><span>{enabled.has(selectedCharacter.serial) ? '已启用' : '已禁用'}</span></label><p>保存后生效。禁用角色保留全部数据，可继续编辑和重新启用；不参与新的编队、模拟及训练。</p>{missingTemplates.length > 0 && <p className="danger-text">启用前需修正未定义的召唤物模板：{missingTemplates.join('、')}</p>}</div><Fields value={selectedCharacter} name="character" enums={data.enums} samples={samples} change={next => edit({ ...data, enabled_serials: data.enabled_serials.map((s: string) => s === selectedCharacter.serial ? next.serial : s), characters: characters.map((ch, i) => i === index ? next : ch) })}/>
        <button className="button danger-text" onClick={deleteCharacter}>删除整个角色（保存后生效）</button></>}</section></div>
      : tab === 'backups' ? <section className="panel editor-content"><h2>备份与重新训练</h2><p>保存、恢复和权重替换前自动备份。未保存修改不会进入训练。</p><div className="expansion-toolbar">
        <button className="button" disabled={busy} onClick={() => work(async () => { await api('/backups', {}); setBackups((await api<{ backups: Effect[] }>('/backups')).backups); })}>立即备份</button>
        <button className="button primary" disabled={busy || dirty || trainingPending || enabledCount < 6} onClick={() => work(async () => setTraining(await api<Effect>('/training', {})))}>重新训练全部启用角色</button></div>
        <fieldset className="training-selection" disabled={busy || dirty || trainingPending}><legend>选择重训角色（已选 {selectedTrainingTargets.length} 名）</legend><div className="training-targets">{orderedCharacters.filter(ch => enabled.has(ch.serial)).map(ch => <label key={ch.serial}><input type="checkbox" checked={selectedTrainingTargets.includes(ch.serial)} onChange={e => setTrainingTargets(old => e.target.checked ? [...old, ch.serial] : old.filter(s => s !== ch.serial))}/>{ch.serial} · {ch.name}</label>)}</div>
        <p className="muted">所选角色在同一任务中共同训练，从零重建单人、团队及关联召唤物策略。共享召唤物策略更新也会影响其他使用者；其他角色权重保持原值。</p>
        <button className="button primary" disabled={!selectedTrainingTargets.length || enabledCount < 6} onClick={() => work(async () => setTraining(await api<Effect>('/training', { target_serials: selectedTrainingTargets })))}>重训所选角色</button></fieldset>
        {dirty && <p className="muted">请先保存修改，再启动训练。</p>}
        {enabledCount < 6 && <p className="muted">默认训练包含 3 对 3 抽样，需要至少启用 6 名角色。</p>}
        {training && <><p role="status">训练：{training.status === 'queued' ? '排队中' : training.status}{training.message && ' · ' + training.message}</p><p>训练目标：{training.params?.target_serials?.slice().sort(compareSerials).map((s: string) => `${s} · ${characters.find(ch => ch.serial === s)?.name || s}`).join('、') || '全部启用角色'}</p>{training.params?.enabled_serials && <p>本次固定参战角色池：{training.params.enabled_serials.slice().sort(compareSerials).map((s: string) => `${s} · ${characters.find(ch => ch.serial === s)?.name || s}`).join('、')}</p>}{training.result?.summons && <p>已重训关联召唤物：{training.result.summons.join('、') || '无'}</p>}{training.status === 'completed' && training.params?.target_serials && <p className="muted">指定角色训练完成；全局待训练标记保留，请在需要时执行全量训练。</p>}{training.result?.preserved_characters?.length > 0 && <p>已保留且未重训的角色表：{training.result.preserved_characters.join('、')}</p>}<pre className="verbose-log">{training.logs?.join('\n')}</pre></>}
        <div className="backup-list">{backups.map(b => <div key={b.id}><span>{new Date(b.time * 1000).toLocaleString()} · {backupReasons[b.reason] || b.reason}</span><a className="button subtle" href={`/api/ui/backups/${b.id}/download`}>下载</a><button className="button" disabled={busy} onClick={() => { void confirmDialog({ title: '恢复此备份？', message: '当前版本会先自动备份，再恢复为所选历史版本。', confirmLabel: '确认恢复', cancelLabel: '取消', tone: 'warning' }).then(ok => { if (ok) work(async () => { await api(`/backups/${b.id}/restore`, {}); await load(); onSaved(); setMessage('备份已恢复'); }); }); }}>恢复</button></div>)}</div></section>
        : tab === 'players' ? <PlayerManagementPanel onError={onError} />
        : tab === 'admins' ? <AdminManagementPanel onError={onError} />
        : <section className="panel editor-content"><Fields value={data[tab]} name={tab} enums={data.enums} samples={samples} change={next => edit({ ...data, [tab]: next })}/></section>}
  </div>;
}