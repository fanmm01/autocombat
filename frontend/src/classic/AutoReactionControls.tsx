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


export function AutoReactionControls({ room, session, live, onRoom, onError }: Feedback & {
  room: Room; session: string; live: boolean; onRoom: (r: Room) => void;
}) {
  const units = room.snapshot.units.filter(u => u.controller === session && (!u.summon || u.uid === u.representative));
  const [uid, setUid] = useState('');
  const unit = units.find(u => u.uid === uid) || units.find(u => u.uid === room.snapshot.reaction?.defender) || units[0];
  const [choice, setChoice] = useState<string>(useRuntimeSettings().AUTO_REACTION_CHOICE);
  const defaults = useRuntimeSettings();
  const [count, setCount] = useState<number>(defaults.AUTO_REACTION_COUNT);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const intent = useRef(0);
  const policy = unit?.auto_reaction;
  useEffect(() => { setChoice(unit?.auto_reaction?.choice || defaults.AUTO_REACTION_CHOICE); }, [unit?.uid]);
  async function submit(op: string) {
    if (!unit) return;
    const attempt = ++intent.current;
    const setter = op === 'start' ? setStarting : setStopping;
    setter(true);
    try {
      const result = await api<Room>(`/rooms/${room.code}/auto-reaction`, {
        op, uid: unit.uid, choice, count, revision: policy?.revision || 0, request_id: rid(),
      });
      onRoom(result);
    } catch (e) { if (attempt === intent.current) onError((e as Error).message); }
    finally { setter(false); }
  }
  const editable = live && !!unit && room.snapshot.state.phase !== 'ended';
  const stoppable = !!unit && room.snapshot.state.phase !== 'ended';
  return <section className="auto-controls panel" aria-label="自动反应控制">
    <div><h3>自动反应</h3><p role="status">{policy?.enabled ? `已开启 · ${labels[policy.choice]} · 剩余 ${policy.remaining} 次` : '已停止 · 手动选择反应'}</p></div>
    <label>控制单位<select aria-label="自动反应单位" value={unit?.uid || ''} disabled={!stoppable || starting || stopping} onChange={e => setUid(e.target.value)}>
      {!units.length && <option value="">没有可控制单位</option>}{units.map(u => <option key={u.uid} value={u.uid}>{u.team} 队 · {u.name}{u.summon ? '（召唤组）' : ''}</option>)}
    </select></label>
    <label>反应方式<select aria-label="自动反应方式" value={choice} disabled={!editable || starting || stopping} onChange={e => setChoice(e.target.value)}>
      {(unit?.reaction_choices || ['dodge', 'counter']).map(c => <option key={c} value={c}>{labels[c]}</option>)}
    </select></label>
    <label>次数<input aria-label="自动反应次数" type="number" min="1" max="999" value={count} disabled={!editable || starting || stopping} onChange={e => setCount(Number(e.target.value))}/></label>
    <button className="button primary" disabled={!editable || starting || stopping || !!policy?.enabled} onClick={() => submit('start')}>{starting ? '正在开启…' : '开启自动反应'}</button>
    <button className="button stop-button" disabled={!stoppable || stopping || (!policy?.enabled && !starting)} onClick={() => submit('stop')}>{stopping ? '正在停止…' : '停止自动反应'}</button>
    <small>非本人回合也可操作。停止后，当前单次结算完成，后续反应交回手动；预设不适用时停止并提示。{!live && '当前为历史回顾，停止控件仍作用于实时战斗。'}</small>
  </section>;
}