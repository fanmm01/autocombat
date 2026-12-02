import pageCopy from '../data/pageCopy.json';
import { useEffect, useState } from 'react';
import { Check, Music, Plus, Repeat, Repeat1, RotateCcw, Save, Settings2, Shuffle, Trash2, ArrowUp, ArrowDown } from 'lucide-react';
import { api, type Character, type Effect } from '../shared/types';
import { BGM_LOOP_MODES, BGM_LOOP_MODE_LABELS, BGM_TRACKS, getBgmTrack, type BgmLoopMode, type BgmPlaybackMode, type BgmTrackId } from '../shared/bgm';
import { useAppAudio } from '../shared/browserAudio';
import { useConfirm } from '../shared/ConfirmDialog';
import { type Preferences, type SettingsResponse, type SettingsValues, type SettingField } from './settings';
import './settings.css';
import { PlayoffSettings } from '../tournament/Playoffs';
import { AdminManagementPanel, PERMISSION_LABELS, PlayerManagementPanel, roleLabel } from '../account/AccountUI';
import type { AutoChessAccount } from '../autochess/types';

const applyLabels = { live: '立即生效', new_task: '新任务生效', startup: '启动时读取 · 只读' };
const choiceLabels: Record<string, string> = { single: '批量对战', verbose: '详细单场', table: '胜率矩阵', prelim: '多轮预赛', dodge: '闪避', counter: '反击', block: '格挡' };
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function NumberField({ value, onChange, label, integer = false }: { value: number; onChange: (value: number) => void; label: string; integer?: boolean }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return <input aria-label={label} type="number" step={integer ? 1 : 'any'} value={text} required onChange={e => {
    setText(e.target.value); const n = e.target.valueAsNumber; if (Number.isFinite(n)) onChange(n);
  }} onBlur={() => { if (!text || !Number.isFinite(Number(text))) setText(String(value)); }}/>;
}

function SettingInput({ id, field, value, change, characters, seasonFallback }: { id: string; field: SettingField; value: any; change: (value: any) => void; characters: Effect[]; seasonFallback: number }) {
  if (field.readonly) return <output>{typeof value === 'string' ? value : JSON.stringify(value)}{id === 'RANDOM_BONUS_1V1' && <small>已由目标场数补齐算法取代，保留兼容字段。</small>}</output>;
  if (field.choices) return <select aria-label={field.label} value={String(value)} onChange={e => change(typeof field.choices![0] === 'number' ? Number(e.target.value) : e.target.value)}>{field.choices.map(v => <option key={v} value={v}>{id.endsWith('LOG_LEVEL') ? ({10:'DEBUG',20:'INFO',30:'WARNING',40:'ERROR',50:'CRITICAL'}[Number(v)]) : id.includes('DISPLAY') ? ({0:'仅赛果',1:'逐回合',2:'完整调试'}[Number(v)]) : id === 'DEFAULT_RESTIM_MODE' ? Number(v) === 0 ? '立即公布' : '反应后一并公布' : choiceLabels[v] || v}</option>)}</select>;
  if (field.kind === 'boolean') return <label className="checkbox"><input aria-label={field.label} type="checkbox" checked={value} onChange={e => change(e.target.checked)}/>启用</label>;
  if (field.kind === 'number') return <NumberField label={field.label} value={value} onChange={change}/>;
  if (field.kind === 'matrix') return <div className="table-scroll"><table className="settings-matrix"><thead><tr><th>挑战者</th>{[1,2,3,4].map(n => <th key={n}>种子 {n}</th>)}</tr></thead><tbody>{(value as number[][]).map((row, i) => <tr key={i}><th>第 {i + 5} 名</th>{row.map((n,j) => <td key={j}><NumberField label={`第 ${i+5} 名对种子 ${j+1} 权重`} value={n} onChange={next => change(value.map((r: number[], ri: number) => ri === i ? r.map((v, ci) => ci === j ? next : v) : r))}/></td>)}</tr>)}</tbody></table></div>;
  if (field.kind === 'teams') return <div className="settings-teams">{(value as string[][]).map((team, i) => <div className="settings-team" key={i}>
    <strong>队伍 {i + 1}</strong><div className="settings-members">{team.map((serial, j) => <div key={j}><select aria-label={`队伍 ${i+1} 成员 ${j+1}`} value={serial} onChange={e => change(value.map((t: string[], ti: number) => ti === i ? t.map((s, si) => si === j ? e.target.value : s) : t))}>
      {!characters.some(c => c.serial === serial) && <option value={serial}>{serial} · 已删除</option>}{characters.map(c => <option value={c.serial} key={c.serial}>{c.serial} · {c.name}{c.disabled ? '（已禁用）' : ''}</option>)}
    </select><button type="button" className="icon-button" aria-label={`移除队伍 ${i+1} 成员 ${j+1}`} onClick={() => change(value.map((t: string[], ti: number) => ti === i ? t.filter((_, si) => si !== j) : t))}><Trash2 size={14}/></button></div>)}</div>
    <div className="settings-team-actions"><button type="button" className="text-button" disabled={team.length >= 6 || !characters.some(c => !team.includes(c.serial))} onClick={() => change(value.map((t: string[], ti: number) => ti === i ? [...t, characters.find(c => !t.includes(c.serial))!.serial] : t))}><Plus size={14}/>成员</button>
      <button type="button" className="icon-button" disabled={!i} aria-label={`上移队伍 ${i+1}`} onClick={() => { const next = [...value]; [next[i-1], next[i]] = [next[i], next[i-1]]; change(next); }}><ArrowUp size={15}/></button>
      <button type="button" className="icon-button" disabled={i === value.length-1} aria-label={`下移队伍 ${i+1}`} onClick={() => { const next = [...value]; [next[i+1], next[i]] = [next[i], next[i+1]]; change(next); }}><ArrowDown size={15}/></button>
      <button type="button" className="text-button danger-text" onClick={() => change(value.filter((_: unknown, ti: number) => ti !== i))}>删除队伍</button></div>
    {(team.some(s => characters.find(c => c.serial === s)?.disabled || !characters.some(c => c.serial === s)) || !team.length || new Set(team).size !== team.length) && <small className="danger-text">队伍包含禁用、已删除或重复角色，或队伍为空；不能用于新任务。</small>}
  </div>)}<button type="button" className="button" disabled={!characters.length} onClick={() => change([...value, [characters[0].serial]])}><Plus size={15}/>新增队伍</button><p className="muted">支持每队 1–6 人，3v3 分组保留二人及四人特殊阵容。禁用角色所在队伍会自动跳过。</p></div>;
  if (field.kind === 'season') {
    const mode = value === null ? 'random' : typeof value === 'number' ? 'uniform' : 'character';
    return <div className="settings-season"><select aria-label="赛季状态模式" value={mode} onChange={e => change(e.target.value === 'random' ? null : e.target.value === 'uniform' ? seasonFallback : {})}><option value="random">每角色随机</option><option value="uniform">统一数值</option><option value="character">按角色指定</option></select>
      {mode === 'uniform' && <NumberField label="统一赛季状态" value={value} onChange={change}/>}{mode === 'character' && <><p className="muted">留空使用“缺失赛季状态的默认值”。</p><div className="settings-season-grid">{characters.map(c => <label key={c.serial}>{c.serial} · {c.name}<input type="number" min="0" max="100" value={value[c.serial] ?? ''} onChange={e => { const next = {...value}; if (e.target.value === '') delete next[c.serial]; else next[c.serial] = Number(e.target.value); change(next); }}/></label>)}</div></>}
    </div>;
  }
  if (Array.isArray(value)) return <div className="settings-list">{value.map((v: string, i: number) => <label key={i}><input aria-label={`${field.label} ${i+1}`} value={v} onChange={e => change(value.map((x: string, j: number) => i === j ? e.target.value : x))}/><button type="button" className="icon-button" aria-label={`移除${field.label} ${i+1}`} onClick={() => change(value.filter((_: unknown, j: number) => i !== j))}><Trash2 size={14}/></button></label>)}<button type="button" className="text-button" onClick={() => change([...value, field.default[0]])}><Plus size={14}/>新增</button></div>;
  if (value && typeof value === 'object') return <div className="settings-inline">{Object.entries(value).map(([k,v]) => <label key={k}>{k}<NumberField label={`${field.label} ${k}`} value={v as number} onChange={n => change({...value, [k]: n})}/></label>)}</div>;
  return <input aria-label={field.label} value={value} onChange={e => change(e.target.value)}/>;
}

export function SettingsPage({ preferences, onPreferences, onSaved, onDirty, catalog, account, onOpenAuth, onError }: {
  preferences: Preferences; onPreferences: (prefs: Preferences) => Promise<void>; onSaved: (values: SettingsValues) => void; onDirty: (dirty: boolean) => void; catalog: Character[]; account: AutoChessAccount | null; onOpenAuth: (mode?: 'login' | 'register', prompt?: string) => void; onError: (message: string) => void;
}) {
  const audio = useAppAudio();
  const confirmDialog = useConfirm();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [draft, setDraft] = useState<SettingsValues>({});
  const [personal, setPersonal] = useState(preferences);
  const [section, setSection] = useState('个人偏好');
  const [characters, setCharacters] = useState<Effect[]>(catalog);
  const [rules, setRules] = useState<Effect | null>(null);
  const [range, setRange] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [loadError, setLoadError] = useState('');
  const authScope = `${account?.id ?? ''}:${account?.role ?? ''}:${(account?.permissions ?? []).join(',')}`;
  const configDirty = !!data && !equal(draft, data.values);
  const dirty = configDirty || !equal(personal, preferences) || (!!rules && range !== !!rules.settings.GLOBAL_RANGE_OVERRIDE);
  useEffect(() => { onDirty(dirty); const handler = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', handler); return () => { window.removeEventListener('beforeunload', handler); }; }, [dirty]);
  useEffect(() => () => onDirty(false), []);
  async function load() {
    setBusy(true); setLoadError('');
    try {
      const result = await api<SettingsResponse>('/settings'); setData(result); setDraft(result.values); onSaved(result.values);
      setCharacters(result.all_characters || catalog);
      if (result.can_manage_characters) {
        const d = await api<Effect>('/data');
        setRules(d); setRange(!!d.settings.GLOBAL_RANGE_OVERRIDE); setCharacters(d.characters.map((c: Effect) => ({...c, disabled: !d.enabled_serials.includes(c.serial)})));
      } else {
        setRules(null);
      }
    } catch (e) { setLoadError((e as Error).message); } finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, [authScope]);
  useEffect(() => {
    if (!data || location.hash !== '#playoff-settings') return;
    const group = data.fields.PLAYOFF_CONFIG?.group;
    if (group) setSection(group);
  }, [data]);
  const groups = data ? [...new Set(Object.values(data.fields).map(f => f.group))] : [];
  const sections = data
    ? [
        '个人偏好',
        '账号与权限',
        ...groups,
        ...(data.can_manage_characters ? ['全局规则'] : []),
        ...(data.can_manage_players ? ['玩家管理'] : []),
        ...(data.can_manage_admins ? ['管理员管理'] : []),
      ]
    : ['个人偏好', '账号与权限'];
  useEffect(() => {
    if (data && !sections.includes(section)) {
      setSection('账号与权限');
      setMessage('');
    }
  }, [data, section, sections.join('|')]);
  async function work(fn: () => Promise<void>) { setBusy(true); setMessage(''); try { await fn(); } catch (e) { onError((e as Error).message); } finally { setBusy(false); } }
  if (!data) return <div className="page"><h1>设置</h1><p role={loadError ? 'alert' : 'status'}>{loadError || '正在读取设置…'}</p>{loadError && <button className="button" onClick={load}>重新加载</button>}</div>;
  const saveConfig = () => work(async () => { const result = await api<SettingsResponse>('/settings', {version: data.version, values: draft}); setData(result); setDraft(result.values); onSaved(result.values); setMessage('服务器设置已保存；播放等待立即生效，其余规则用于新任务。'); });
  return <div className="page settings-page"><div className="section-heading"><div><span className="eyebrow">{pageCopy.settings.eyebrow}</span><h1><Settings2 size={26}/>设置</h1><p className="muted">{pageCopy.settings.description}{dirty ? '有未保存修改' : '已同步'}</p></div><button className="button" disabled={busy} onClick={() => { if (!dirty) { setPersonal(preferences); load(); return; } void confirmDialog({ title: '放弃未保存修改并重新加载？', message: '当前页面尚未保存的修改将被丢弃，并重新从服务器读取配置。', confirmLabel: '放弃并重载', cancelLabel: '取消', tone: 'warning' }).then(ok => { if (ok) { setPersonal(preferences); load(); } }); }}>重新加载</button></div>
    {loadError && <p className="danger-text" role="alert">{loadError}</p>}{message && <p className="save-message" role="status"><Check size={16}/>{message}</p>}
    <div className="settings-layout"><nav className="settings-nav" aria-label="设置分类">{sections.map(s => <button key={s} className={s === section ? 'active' : ''} onMouseEnter={() => audio.playMenuCue('menu_hover')} onClick={() => { audio.playMenuCue('menu_tab'); setSection(s); setMessage(''); }}>{s}</button>)}</nav>
      <section className="panel settings-content"><h2>{section}</h2>
      {section === '个人偏好' ? <div className="settings-personal-stack"><form onSubmit={e => { e.preventDefault(); work(async () => { await onPreferences(personal); setPersonal({...personal, name: personal.name.trim()}); setMessage('个人偏好已保存到当前浏览器。'); }); }}><label className="field">你的称呼<input required maxLength={20} value={personal.name} onChange={e => setPersonal({...personal, name: e.target.value})}/></label><label className="settings-row"><span><strong>减少动态效果</strong><small>保留必要反馈，减少过渡与位移动画</small></span><input type="checkbox" checked={personal.reduced} onChange={e => setPersonal({...personal, reduced: e.target.checked})}/></label><p className="muted">个人偏好仅保存在当前浏览器；下方背景音乐设置改动即刻生效并自动持久化。</p><button className="button primary" disabled={busy || equal(personal, preferences)}><Save size={15}/>保存个人偏好</button></form>
        <section className="settings-bgm-card" aria-label="背景音乐设置">
          <div className="settings-bgm-head">
            <h3><Music size={17}/>背景音乐（BGM）</h3>
            <span className="tag">{audio.prefs.enabled ? `播放中 · ${getBgmTrack(audio.activeTrackId).title}` : '已静音'}</span>
          </div>
          <label className="settings-row">
            <span><strong>启用背景音乐</strong><small>跨经典模式与自走棋连续播放专辑纯音乐，关闭后立即静音</small></span>
            <input
              aria-label="启用背景音乐"
              type="checkbox"
              checked={audio.prefs.enabled}
              onChange={e => {
                audio.playMenuCue('menu_tab');
                audio.setEnabled(e.target.checked);
              }}
            />
          </label>
          <div className="settings-bgm-grid">
            <label className="field">
              切歌模式
              <select
                aria-label="切歌模式"
                value={audio.prefs.mode}
                onChange={e => {
                  audio.playMenuCue('menu_tab');
                  audio.setMode(e.target.value as BgmPlaybackMode);
                }}
              >
                <option value="auto">跟随场景自动切曲</option>
                <option value="manual">手动指定曲目</option>
              </select>
            </label>
            <label className="field">
              当前曲目
              <select
                aria-label="当前曲目"
                value={audio.prefs.mode === 'manual' ? audio.prefs.trackId : audio.activeTrackId}
                onChange={e => {
                  const nextId = e.target.value as BgmTrackId;
                  audio.playMenuCue('menu_tab');
                  audio.updatePrefs({ mode: 'manual', trackId: nextId, enabled: true });
                }}
              >
                {BGM_TRACKS.map(track => (
                  <option key={track.id} value={track.id}>
                    {track.albumTrack} · {track.style}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="settings-row settings-bgm-loop">
            <span>
              <strong>循环方式</strong>
              <small>无切歌指令时，当前曲目播完后的续播策略（默认顺序播放）</small>
            </span>
            <div className="settings-bgm-loop-group" role="group" aria-label="背景音乐循环方式">
              {BGM_LOOP_MODES.map((lm: BgmLoopMode) => {
                const active = audio.prefs.loopMode === lm;
                return (
                  <button
                    key={lm}
                    type="button"
                    className={`button subtle compact-button settings-bgm-loop-btn ${active ? 'active' : ''}`}
                    aria-pressed={active}
                    onMouseEnter={() => audio.playMenuCue('menu_hover')}
                    onClick={() => {
                      audio.playMenuCue('menu_tab');
                      audio.setLoopMode(lm);
                    }}
                  >
                    {lm === 'single' ? <Repeat1 size={14} /> : lm === 'shuffle' ? <Shuffle size={14} /> : <Repeat size={14} />}
                    <span>{BGM_LOOP_MODE_LABELS[lm]}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <label className="settings-row settings-bgm-volume">
            <span>
              <strong>背景音乐音量</strong>
              <small>实时调节 BGM 响度（当前 {Math.round(audio.prefs.volume * 100)}%）</small>
            </span>
            <input
              aria-label="背景音乐音量"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={audio.prefs.volume}
              onChange={e => audio.setVolume(Number(e.target.value))}
            />
          </label>
        </section>
      </div>
      : section === '账号与权限' ? <div className="settings-account-panel">{!account ? <><p className="muted">当前为<strong>游客身份</strong>，游客不能编辑服务器设置、角色数据、剧情工作区或玩家账号。经典模式与自走棋使用同一套账号体系。</p><div className="expansion-toolbar"><button type="button" className="button primary" onClick={() => onOpenAuth('login')}>登录账号</button><button type="button" className="button" onClick={() => onOpenAuth('register')}>注册新账号</button></div></> : <><div className="auth-summary-card"><div className="auth-summary-head"><span>{account.display_name}（@{account.username}）</span><span className={`role-pill role-${account.role || 'user'}`}>{roleLabel(account)}</span></div><div className="perm-pill-row">{account.permissions?.length ? account.permissions.map(perm => <span key={perm} className="perm-pill">{PERMISSION_LABELS[perm] || perm}</span>) : <span className="muted">当前账号为普通用户，无后台编辑权限。</span>}</div></div><p className="muted">仅有主管理员可增删管理员及分配「玩家管理」「剧情创作管理」「服务器管理」「角色管理」权限。</p><div className="expansion-toolbar"><button type="button" className="button" onClick={() => onOpenAuth('login')}>账号中心 / 退出登录</button></div></>}</div>
      : section === '全局规则' ? <><p>沿用角色数据的版本校验与保存前备份。已有对局保留创建时的规则。</p><label className="settings-row"><span><strong>全局攻击射程覆盖</strong><small>覆盖攻击射程；领域半径仍按技能效果计算。</small></span><input aria-label="全局攻击射程覆盖" type="checkbox" checked={range} onChange={e => setRange(e.target.checked)}/></label><button className="button primary" disabled={busy || !rules || range === !!rules.settings.GLOBAL_RANGE_OVERRIDE} onClick={() => work(async () => { const saved = await api<Effect>('/data/save', {...rules, settings: {...rules!.settings, GLOBAL_RANGE_OVERRIDE: range ? 1 : 0}}); setRules({...rules!, version: saved.version, settings: {...rules!.settings, GLOBAL_RANGE_OVERRIDE: range ? 1 : 0}}); setMessage('全局规则已保存。'); })}>保存全局规则</button></>
      : section === '玩家管理' ? <PlayerManagementPanel onError={onError} />
      : section === '管理员管理' ? <AdminManagementPanel onError={onError} />
      : <form onSubmit={e => { e.preventDefault(); saveConfig(); }}><div className="settings-fields"><fieldset disabled={busy || !data.can_manage}>{Object.entries(data.fields).filter(([k,f]) => f.group === section && k !== 'BO_N_BRONZE').map(([key, field]) => <div className={'setting-field ' + (['teams', 'matrix', 'season', 'playoff'].includes(field.kind) ? 'setting-wide' : '')} key={key}><div className="setting-label"><label>{field.label}</label><small>{applyLabels[field.apply]}</small></div>{field.kind === 'playoff' ? <PlayoffSettings value={draft[key]} change={value => setDraft({...draft, [key]: value})} bo={Object.fromEntries(['BO_N_PLAYIN', 'BO_N_QF', 'BO_N_SF', 'BO_N_FINAL'].map(k => [k, draft[k]]))} onError={onError}/> : <SettingInput id={key} field={field} value={draft[key]} change={value => setDraft({...draft, [key]: value})} characters={characters} seasonFallback={draft.SEASON_FALLBACK_STATUS}/>}<code>{key}</code></div>)}</fieldset></div>
      {data.can_manage ? <div className="settings-actions"><button className="button primary" disabled={busy || !configDirty}><Save size={15}/>保存服务器设置</button><button type="button" className="button" disabled={busy || !configDirty} onClick={() => setDraft(data.values)}>放弃服务器修改</button><button type="button" className="text-button" disabled={busy || !Object.values(data.fields).some(f => f.group === section && !f.readonly)} onClick={() => { void confirmDialog({ title: `恢复“${section}”的默认值？`, message: '将当前分组的可编辑项重置为系统默认值，点击「保存服务器设置」后生效。', confirmLabel: '恢复默认值', cancelLabel: '取消', tone: 'warning' }).then(ok => { if (ok) setDraft(old => ({...old, ...Object.fromEntries(Object.entries(data.fields).filter(([,f]) => f.group === section && !f.readonly).map(([k,f]) => [k, structuredClone(f.default)]))})); }); }}><RotateCcw size={14}/>恢复本组默认值</button></div> : <p className="muted">{account ? '服务器设置只读。当前账号缺少「服务器管理」权限。' : <>服务器设置只读。游客不能编辑，请先 <button type="button" className="text-button" onClick={() => onOpenAuth('login', '请登录拥有「服务器管理」权限的管理员账号')}>登录管理员账号</button>。</>}</p>}
      {section === '对战默认值' && <p className="muted">自定义战斗延迟兼容旧名称 CUSTOM_BATTLE_DELAY，统一使用 DELAY_CUSTOM_TURN。</p>}
      {section === '播放与等待' && <p className="muted">锦标赛逐回合实际等待 = 基础等待 ÷ 当前倍率。设为 0 可连续推进；修改从下一次等待开始生效。</p>}
      {section === '启动与兼容信息' && <div className="settings-runtime"><p>当前 Web 服务：{data.runtime.web_address}</p>{data.runtime.settings_file && <p>配置文件：{data.runtime.settings_file}</p>}{Object.entries(data.runtime.files || {}).map(([k,v]) => <p key={k}>{data.fields[k]?.label}：{v}</p>)}</div>}</form>}
      </section></div></div>;
}
