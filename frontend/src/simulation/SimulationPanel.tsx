import { simulationPending } from '../shared/expansionSupport';
import { useEffect, useRef, useState } from 'react';

import { Redo2, Undo2 } from 'lucide-react';

import { ApiError, api, compareSerials, requestId, sortBySerial, type Character, type Effect, type Room, type Simulation } from '../shared/types';

import { useRuntimeSettings } from '../settings/settings';

import { linkPaneScrolling } from '../shared/paneScrolling';

import { CharacterLink } from '../knowledge/KnowledgeUI';

import { PlayoffGraph, defaultPlayoff, playoffLabels, drawLabels } from '../tournament/Playoffs';

import { AdminManagementPanel, PermissionGatePanel, PlayerManagementPanel, hasPermission, isSuperAdmin } from '../account/AccountUI';

import type { AutoChessAccount } from '../autochess/types';
import { Feedback, rid, labels, backupReasons, EnumMap, defaultSpell, defaultEffect, simulationKey, simulationStatus } from "../shared/expansionSupport";


function RankingResults({ result }: { result: Effect }) {
  if (result.matrix) return <div className="ranking-panels">
    {result.rankings && <section><h3>平均积分排名</h3><div className="table-scroll"><table><thead><tr><th>排名</th><th>队伍</th><th>平均胜率</th></tr></thead><tbody>{result.rankings.map((r:any[], i:number)=><tr key={i}><td>{i+1}</td><td>{r[0]}</td><td>{(r[1]*100).toFixed(1)}%</td></tr>)}</tbody></table></div></section>}
    {Object.entries(result.contribution || {}).map(([key, raw])=><section key={key}><h3>{{algo1:'同赛制胜率差',algo2:'相对基准贡献',algo3:'归一化胜率贡献'}[key] || key}</h3><div className="table-scroll"><table><thead><tr><th>排名</th><th>角色</th><th>贡献</th></tr></thead><tbody>{(raw as any[][]).map((r,i)=><tr key={i}><td>{i+1}</td><td>{r[1]} ({r[0]})</td><td>{r[2]?.toFixed(4) ?? '数据不足'}</td></tr>)}</tbody></table></div></section>)}
  </div>;
  return <div className="ranking-panels">{Object.entries(result.rankings || {}).map(([fmt,raw])=><section key={fmt}><h3>{fmt} · 多轮预赛平均排名</h3><div className="table-scroll"><table><thead><tr><th>排名</th><th>队伍</th><th>平均积分</th><th>平均胜／场</th><th>胜率</th></tr></thead><tbody>{(raw as any[][]).map((r,i)=><tr key={i}><td>{i+1}</td><td>{r[0]}</td><td>{r[1].toFixed(2)}</td><td>{r[2].toFixed(1)} / {r[3].toFixed(1)}</td><td>{r[4].toFixed(1)}%</td></tr>)}</tbody></table></div></section>)}</div>;
}





export function SimulationPanel({ teamA, teamB, catalog }: { teamA: string[]; teamB: string[]; catalog: Character[] }) {
  const defaults = useRuntimeSettings();
  const [mode, setMode] = useState<string>(defaults.SIM_DEFAULT_MODE);
  const [format, setFormat] = useState<string>(defaults.SIM_DEFAULT_FORMAT);
  const [formats, setFormats] = useState<string[]>([defaults.SIM_DEFAULT_FORMAT]);
  const modeCount = (m: string) => m === 'verbose' ? 1 : defaults[m === 'table' ? 'SIM_TABLE_COUNT' : m === 'prelim' ? 'SIM_PRELIM_COUNT' : 'SIM_SINGLE_COUNT'];
  const [n, setN] = useState<number>(modeCount(defaults.SIM_DEFAULT_MODE));
  const [seed, setSeed] = useState('');
  const [season, setSeason] = useState('');
  const [workers, setWorkers] = useState<number>(defaults.PRELIM_WORKERS);
  const [map, setMap] = useState<string>(defaults.DEFAULT_MAP_SIZE);
  const [job, setJob] = useState<Simulation | null>(null);
  const [presets, setPresets] = useState<Effect[]>([]);
  const [selectedTeams, setSelectedTeams] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [requestError, setRequestError] = useState('');
  const [pollError, setPollError] = useState('');
  const pending = simulationPending(job?.status);
  useEffect(() => { api<{ presets: Effect[] }>('/presets').then(x => setPresets(x.presets)).catch(e => setRequestError(`读取预设小队失败：${e.message}`)); }, []);
  useEffect(() => {
    const id = localStorage.getItem(simulationKey);
    if (!id) { setRestoring(false); return; }
    let active = true;
    api<Simulation>(`/simulations/${id}`).then(saved => {
      if (active) setJob(saved);
    }).catch((error: Error) => {
      if (!active) return;
      if (error instanceof ApiError && error.status === 404) {
        localStorage.removeItem(simulationKey);
        setRequestError('上次模拟任务已不存在，请重新运行。');
      } else setRequestError(`读取上次模拟失败：${error.message}`);
    }).finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!job || !pending) return;
    const id = job.id;
    let active = true;
    let timer = window.setTimeout(poll, 1000);
    async function poll() {
      try {
        const next = await api<Simulation>(`/simulations/${id}`);
        if (!active) return;
        setJob(current => current?.id === id && simulationPending(current.status) ? next : current);
        setPollError('');
        if (!simulationPending(next.status)) return;
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) {
          localStorage.removeItem(simulationKey);
          setJob(null);
          setPollError('模拟任务已不存在，请重新运行。');
          return;
        }
        setPollError(`读取模拟进度失败，正在重试：${(error as Error).message}`);
      }
      timer = window.setTimeout(poll, 1000);
    }
    return () => { active = false; window.clearTimeout(timer); };
  }, [job?.id, pending]);

  async function start() {
    setBusy(true);
    setRequestError('');
    setPollError('');
    try {
      const next = await api<Simulation>('/simulations', {
        mode, format, formats, n, map_size: map, workers, team_a: teamA, team_b: teamB,
        ...(seed ? { seed: Number(seed) } : {}), ...(season === '' ? {} : { season: Number(season) }),
        ...(selectedTeams.length ? { teams: selectedTeams.map(t => t.split('+')) } : {}),
      });
      setJob(next);
      localStorage.setItem(simulationKey, next.id);
    } catch (error) {
      setRequestError(`启动模拟失败：${(error as Error).message}`);
    } finally { setBusy(false); }
  }

  async function cancel(id: string) {
    setBusy(true);
    setRequestError('');
    try {
      setJob(await api<Simulation>(`/simulations/${id}/cancel`, {}));
      setPollError('');
    } catch (error) {
      setRequestError(`取消模拟失败：${(error as Error).message}`);
    } finally { setBusy(false); }
  }
  const teamNames = (team: string[]) => team.map(s => catalog.find(c => c.serial === s)?.name || s).join(' + ');
  const choices = format === '1v1' ? catalog.map(c => ({ team: [c.serial], valid: true })) : presets.filter(x => x.format === format);
  const result = job?.result;
  return <section className="panel simulation-expanded"><h2>模拟实验室</h2><div className="expansion-toolbar">
    <label>模式<select value={mode} onChange={e => { const m = e.target.value; setMode(m); setN(modeCount(m)); }}><option value="single">两队批量对战</option><option value="verbose">详细单场 verbose</option><option value="table">胜率矩阵 table</option><option value="prelim">多轮预赛 prelim</option></select></label>
    {mode === 'table' && <label>赛制<select value={format} onChange={e => { setFormat(e.target.value); setSelectedTeams([]); }}>{['1v1', '2v2', '3v3'].map(f => <option key={f}>{f}</option>)}</select></label>}
    {mode === 'prelim' && <div className="preset-choices">{['1v1','2v2','3v3'].map(f=><label key={f}><input type="checkbox" checked={formats.includes(f)} onChange={e=>setFormats(old=>e.target.checked?[...old,f]:old.filter(x=>x!==f))}/>{f}</label>)}</div>}
    <label>{mode === 'prelim' ? '完整预赛轮数' : mode === 'table' ? '每组场数' : '场数'}<input type="number" min="1" max="1000" disabled={mode === 'verbose'} value={n} onChange={e => setN(Number(e.target.value))}/></label>
    <label>地图<select value={map} onChange={e => setMap(e.target.value)}>{Array.from(new Set([map,...[8,10,12,16].map(n=>`${n}x${n}`)])).map(size => <option key={size}>{size}</option>)}</select></label>
    <label>种子（空为随机）<input type="number" min="0" value={seed} onChange={e => setSeed(e.target.value)}/></label>
    <label>赛季状态（空使用设置）<input type="number" min="0" max="100" value={season} onChange={e => setSeason(e.target.value)}/></label>
    {(mode === 'prelim' || mode === 'single') && <label>并发数<input type="number" min="1" max="32" value={workers} onChange={e => setWorkers(Number(e.target.value))}/></label>}
    <button className="button primary" disabled={restoring || busy || pending || (mode==='prelim'&&!formats.length)} onClick={start}>运行模拟</button>
    {job && pending && <button className="button stop-button" disabled={busy} onClick={() => cancel(job.id)}>取消模拟</button>}
  </div>
    {restoring && <p role="status">正在读取上次模拟任务…</p>}
    {requestError && <p className="danger-text" role="alert">{requestError}</p>}
    {pollError && <p className="danger-text" role="alert">{pollError}</p>}
    {mode === 'table' && <details><summary>选择参赛小队（留空使用该赛制全部预设）</summary><div className="preset-choices">{choices.map((p, i) => <label key={i}><input type="checkbox" disabled={!p.valid} checked={selectedTeams.includes(p.team.join('+'))} onChange={e => setSelectedTeams(old => e.target.checked ? [...old, p.team.join('+')] : old.filter(t => t !== p.team.join('+')))}/>{teamNames(p.team)}{!p.valid && '（角色已禁用或已删除）'}</label>)}</div><button className="text-button" onClick={() => setSelectedTeams([...new Set([teamA.join('+'), teamB.join('+')])])}>使用当前编队双方</button></details>}
    {job && <div className="task-results"><p role={job.status === 'failed' ? 'alert' : 'status'}>{simulationStatus[job.status]} · 已完成 {job.completed}{job.params.workers != null && ` · 并发上限 ${job.params.workers}`}{job.message && ' · ' + job.message}</p>
      {job.status === 'running' && job.params.mode === 'prelim' && (job.progress
        ? <p>第 {job.progress.round} / {job.params.n} 轮 · 本轮已完成 {job.progress.completed} / {job.progress.total} 场</p>
        : <p>正在准备预赛对阵…</p>)}
      {result?.matrix ? <><p>非对角单元格表示“行队伍战胜列队伍”的概率；对角线显示该队伍参与的所有对局平均回合数。</p><div className="table-scroll"><table><thead><tr><th>行队伍 ↓ / 列队伍 →</th>{result.teams.map((t: string, i: number) => <th key={i}>{t}</th>)}</tr></thead><tbody>{result.matrix.map((row: (number | null)[], i: number) => <tr key={i}><th>{result.teams[i]}</th>{row.map((v, j) => <td key={j}>{i === j ? result.average_rounds?.[i] == null ? '无数据' : `${result.average_rounds[i].toFixed(1)} 回合` : v == null ? '待模拟' : (v * 100).toFixed(1) + '%'}</td>)}</tr>)}</tbody></table></div><RankingResults result={result}/></>
        : result?.rankings ? <RankingResults result={result}/>
          : result?.rate_a != null ? <div className="result-metrics"><div>星辉胜率<strong>{(result.rate_a * 100).toFixed(1)}%</strong></div><div>晨曦胜率<strong>{(result.rate_b * 100).toFixed(1)}%</strong></div><div>平均回合<strong>{result.average_rounds.toFixed(1)}</strong></div></div>
            : result && <p>胜方 {result.winner} · {result.rounds} 回合</p>}
      {!!job.logs?.length && <details open={job.params.mode === 'verbose'}><summary>完整记录</summary><pre className="verbose-log">{job.logs.join('\n')}</pre></details>}
      {job.status === 'completed' && <div className="export-actions"><a className="button" href={`/api/ui/simulations/${job.id}/export?format=csv`}>导出 CSV</a><a className="button" href={`/api/ui/simulations/${job.id}/export`}>导出 JSON</a></div>}
    </div>}
  </section>;
}