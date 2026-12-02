import { useEffect, useRef, useState } from 'react';
import { DEFAULT_COMBAT_SPEED, PLAYBACK_SPEEDS, TOURNAMENT_SIMULATION_MODES } from '../shared/playbackSettings';

import { Redo2, Undo2 } from 'lucide-react';

import { ApiError, api, compareSerials, requestId, sortBySerial, type Character, type Effect, type Room, type Simulation } from '../shared/types';

import { useRuntimeSettings } from '../settings/settings';

import { linkPaneScrolling } from '../shared/paneScrolling';

import { CharacterLink } from '../knowledge/KnowledgeUI';

import { PlayoffGraph, defaultPlayoff, playoffLabels, drawLabels } from '../tournament/Playoffs';

import { AdminManagementPanel, PermissionGatePanel, PlayerManagementPanel, hasPermission, isSuperAdmin } from '../account/AccountUI';

import type { AutoChessAccount } from '../autochess/types';
import { Feedback, rid, labels, backupReasons, EnumMap, defaultSpell, defaultEffect, simulationKey, simulationStatus } from "../shared/expansionSupport";


function TournamentReplay({ tournament: t, catalog, onError }: Feedback & { tournament: Effect; catalog: Character[] }) {
  const [selected, setSelected] = useState('');
  const [replay, setReplay] = useState<Effect | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = !selected && !!t.current && !t.current.room && t.operation?.startsWith('turn_');
  const replayId = selected || t.last_replay?.id;
  const hpRef = useRef<HTMLPreElement>(null), logRef = useRef<HTMLPreElement>(null);
  const playoffGames = t.series.flatMap((s: Effect) => s.games.map((g: Effect, i: number) => ({...g, label: `${s.id} 第${i + 1}场` })));
  if (playoffGames.some((g: Effect) => typeof g.order === 'number')) {
    playoffGames.sort((a: Effect, b: Effect) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
  }
  const games = [
    ...t.results.map((g: Effect, i: number) => ({...g, label: `常规赛 第${i + 1}场`})),
    ...playoffGames,
  ].filter((g: Effect) => g.replay_id);
  const team = (idx: number) => t.teams[idx].map((s: string) => catalog.find(c => c.serial === s)?.name || s).join(' + ');
  useEffect(() => {
    let cancelled = false;
    setReplay(null); setFailed(false);
    if (!replayId || live) { setLoading(false); return; }
    setLoading(true);
    api<Effect>(`/tournaments/${t.id}/replays/${replayId}`).then(r => { if (!cancelled) setReplay(r); })
      .catch(e => { if (!cancelled) { setFailed(true); onError(e.message); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [t.id, replayId, live]);
  const lines = live ? t.current.replay || [] : replay?.lines || [];
  const logs = live ? t.logs || [] : replay?.logs || [];
  useEffect(() => {
    if (live) for (const pre of [hpRef.current, logRef.current]) if (pre) pre.scrollTop = pre.scrollHeight;
  }, [live, lines.length, logs.length]);
  const match = live ? t.current.match : replay?.match;
  const label = live ? `${t.current.series || '常规赛'} · 动态播放` : replay ? `${replay.series || '常规赛'} 第${replay.game}场 · 回放` : '';
  return <div className="tournament-replay">
    <section className="panel"><h2>逐回合血量变化</h2>
      <div className="expansion-toolbar"><label>场次<select value={selected} onChange={e => setSelected(e.target.value)}><option value="">{live ? '当前比赛 · 动态播放' : '最近一场'}</option>{games.map((g: Effect) => <option key={g.replay_id} value={g.replay_id}>{g.label} · {team(g.match.a)} vs {team(g.match.b)}</option>)}</select></label>
        <button className="button" disabled={!t.last_replay} onClick={() => setSelected(t.last_replay.id)}>回放</button>
        {selected && <button className="button" onClick={() => setSelected('')}>返回实时</button>}
      </div>
      {match && <p className="muted">{label} · Y：{team(match.a)} vs X：{team(match.b)}</p>}
      {lines.length ? <pre ref={hpRef} className="verbose-log round-hp-log">{lines.join('\n')}</pre> : <p className="muted">{loading ? '正在读取回放…' : failed ? '回放读取失败，请重新选择场次。' : live ? '等待本回合开始…' : '模拟完成后一次性显示每回合开始时的双方血量。'}</p>}
    </section>
    <section className="panel"><h2>逐回合战斗记录</h2>
      {logs.length ? <pre ref={logRef} className="verbose-log">{logs.join('\n')}</pre> : <p className="muted">{loading ? '正在读取回放…' : live ? '等待战斗记录…' : '直接模拟仅提供血量变化；逐回合模拟会动态显示战斗记录。'}</p>}
    </section>
  </div>;
}


export function TournamentPanel({ catalog, onError, onWatch, onSettings }: Feedback & { catalog: Character[]; onWatch: (room: Room) => void; onSettings: () => void }) {
  const defaults = useRuntimeSettings();
  const [format, setFormat] = useState<string>(defaults.SIM_DEFAULT_FORMAT);
  const [tournaments, setTournaments] = useState<Effect[]>([]);
  const [id, setId] = useState('');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [seed, setSeed] = useState('');
  const [playoffFormat, setPlayoffFormat] = useState<string>((defaults.PLAYOFF_CONFIG || defaultPlayoff).format);
  const [display, setDisplay] = useState('');
  const t = tournaments.find(t => t.id === id) || tournaments.find(t => t.format === format);
  const load = () => api<{ tournaments: Effect[] }>('/tournaments').then(x => setTournaments(x.tournaments));
  useEffect(() => { load().catch(e => onError(e.message)); const timer = setInterval(() => load().catch(() => {}), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    setDisplay('');
  }, [t?.id]);
  const team = (idx: number | null | undefined) => idx == null ? '待定' : t?.teams[idx].map((s: string) => catalog.find(c => c.serial === s)?.name || s).join(' + ');
  const defaultSeriesId = () => selected || t?.next_series || t?.series.find((s: Effect) => s.winner == null && s.team_a != null && s.team_b != null)?.id;
  async function advance(op: string) { if (!t) return; setBusy(true); try { await api(`/tournaments/${t.id}/advance`, { op, series: defaultSeriesId(), revision: t.revision, request_id: rid() }); await load(); } catch (e) { onError((e as Error).message); } finally { setBusy(false); } }
  async function setSpeed(speed: number) { if (!t) return; try { const updated = await api<Effect>(`/tournaments/${t.id}/advance`, { op: 'speed', speed, request_id: rid() }); setTournaments(old => old.map(item => item.id === updated.id ? updated : item)); } catch (e) { onError((e as Error).message); } }
  const [direct, turn] = TOURNAMENT_SIMULATION_MODES;
  const buttons = [['round', '模拟本轮'], ['series', '模拟本系列赛'], [direct.game, '模拟本场'], [turn.game, '逐回合模拟本场'], [turn.playoffs, '逐回合模拟季后赛'], [direct.playoffs, '模拟季后赛']];
  return <div className="page tournament-page"><h1>锦标赛</h1><p className="muted">三种赛制独立推进 · 常规赛结束自动暂停 · 服务重启保留已完成赛果</p><div className="expansion-toolbar panel">
    <label>赛制<select value={format} onChange={e => { setFormat(e.target.value); setId(''); setSelected(''); }}>{['1v1', '2v2', '3v3'].map(f => <option key={f}>{f}</option>)}</select></label>
    <label>历史赛事<select value={t?.id || ''} onChange={e => { setId(e.target.value); setSelected(''); }}><option value="">选择赛事</option>{tournaments.filter(t => t.format === format).map(t => <option key={t.id} value={t.id}>{t.id} · {t.phase}</option>)}</select></label>
    <label>种子（空为随机）<input type="number" min="0" value={seed} onChange={e => setSeed(e.target.value)}/></label>
    <button className="button primary" disabled={busy} onClick={async () => { setBusy(true); try { const basePlayoff = defaults.PLAYOFF_CONFIG || defaultPlayoff; const playoff = { ...basePlayoff, format: playoffFormat, draw: basePlayoff.draw === 'weighted' && playoffFormat !== 'playin12' ? 'tiered' : basePlayoff.draw }; const result = await api<Effect>('/tournaments', { format, playoff, ...(seed ? { seed: Number(seed) } : {}) }); setId(result.id); await load(); } catch (e) { onError((e as Error).message); } finally { setBusy(false); } }}>新建锦标赛</button>
  </div>
    <section className="panel playoff-create"><h2>新赛季季后赛赛制</h2><div className="playoff-create-main"><label>季后赛赛制<select aria-label="季后赛赛制" value={playoffFormat} onChange={e => setPlayoffFormat(e.target.value)}>{Object.entries(playoffLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><button type="button" className="button" onClick={onSettings}>前往设置</button></div></section>
    {t && <><p role="status">{t.phase === 'regular' ? '常规赛' : t.phase === 'playoffs' ? '季后赛' : '赛事完成'} · {t.status === 'queued' ? '排队中' : t.status}{t.current?.series && ' · 当前系列赛 ' + t.current.series} · 常规赛 {t.completed}/{t.schedule.length}{t.message && ' · ' + t.message}</p>
      <div className="expansion-toolbar"><label>逐回合速度<select aria-label="逐回合速度" value={t.speed ?? DEFAULT_COMBAT_SPEED} onChange={e => setSpeed(Number(e.target.value))}>{PLAYBACK_SPEEDS.map(speed => <option key={speed} value={speed}>{speed}× 速度</option>)}</select></label><button className="button stop-button" disabled={busy || t.status === 'paused'} onClick={() => advance('pause')}>暂停推进</button>
        {t.status === 'paused' && t.current && <button className="button primary" disabled={busy} onClick={() => advance('resume')}>继续当前模拟</button>}
        {t.phase === 'regular' ? <button className="button primary" disabled={busy || t.status !== 'paused'} onClick={() => advance('regular')}>模拟常规赛</button> : <>{buttons.map(([op, text]) => <button key={op} className="button" disabled={busy || t.status !== 'paused' || t.phase === 'done' || !!t.current} onClick={() => advance(op)}>{text}</button>)}
          <button className="button primary" disabled={busy || t.phase === 'done' || !['paused', 'watching'].includes(t.status)} onClick={async () => { setBusy(true); try { const result = await api<{ room: Room }>(`/tournaments/${t.id}/watch`, { series: defaultSeriesId(), revision: t.revision }); onWatch(result.room); } catch (e) { onError((e as Error).message); } finally { setBusy(false); } }}>进场观战</button></>}
      </div><div className="tournament-layout"><section className="panel"><h2>常规赛排名</h2><div className="table-scroll"><table><thead><tr><th>排名</th><th>小队</th><th>积分</th><th>胜／场</th></tr></thead><tbody>{t.standings.map((r: Effect, i: number) => <tr key={r.id}><td>{i + 1}</td><td>{t.teams[r.id]?.map((serial:string,j:number) => { const character=catalog.find(c=>c.serial===serial); return <span key={serial}>{j>0&&' + '}{character?<CharacterLink character={character}/>:serial}</span>; })}</td><td>{r.points.toFixed(2)}</td><td>{r.wins}/{r.battles}</td></tr>)}</tbody></table></div></section>
        <section className="panel"><h2>季后赛赛图</h2>
          {t.playoff && <p>{playoffLabels[t.playoff.format]} · {drawLabels[t.playoff.draw]}</p>}
          {!t.series.length ? <p className="muted">常规赛结束后生成，首场季后赛前自动暂停。</p> : <>
            <label>当前赛图显示<select aria-label="当前赛图显示" value={display || t.playoff?.display || 'graph'} onChange={e => setDisplay(e.target.value)}><option value="graph">晋级关系图</option><option value="list">按轮次列表</option></select></label>
            {!!t.group_tables?.length && <div className="playoff-groups">{t.group_tables.map((g: Effect) => <div key={g.id}><h3>{g.id} 组{g.complete ? ' · 已结束' : ''}</h3><div className="table-scroll"><table><thead><tr><th>排名</th><th>队伍</th><th>胜／场</th><th>局分</th></tr></thead><tbody>{g.rows.map((r: Effect, i: number) => <tr key={r.id}><td>{i+1}</td><td>{team(r.id)}</td><td>{r.wins}/{r.played}</td><td>{r.game_wins}:{r.game_losses}</td></tr>)}</tbody></table></div></div>)}</div>}
            <PlayoffGraph series={t.series} display={display || t.playoff?.display || 'graph'} team={team} selected={selected} nextSeries={t.next_series || ''} onSelect={s => setSelected(s.id)}/>
          </>}
        </section></div>
      <TournamentReplay key={t.id} tournament={t} catalog={catalog} onError={onError}/>
    </>}
  </div>;
}
