import type { Character } from '../shared/types';
import { Check, Diamond } from 'lucide-react';
import { characterStats } from '../encyclopedia/characterStats';
import { CharacterPreview, CardInfo, TermText } from '../knowledge/KnowledgeUI';
import { Emblem, ArrowUpRight } from '../shared/ui';
import { styleColor } from './presentationSupport';

export function Sigil({ character, compact = false }: { character?: Character; compact?: boolean }) {
  const color = character?.color || '#8a78c5';
  return <div className={'sigil ' + (compact ? 'compact' : '')} style={styleColor(color)}>
    <svg viewBox="0 0 240 260" aria-hidden="true"><defs><linearGradient id={'fade-' + character?.serial} x1="0" y1="0" x2="1" y2="1"><stop stopColor={color} stopOpacity=".25"/><stop offset="1" stopColor={color} stopOpacity=".02"/></linearGradient></defs><circle cx="120" cy="126" r="85" fill={'url(#fade-' + character?.serial + ')'} stroke={color} strokeOpacity=".22"/><circle cx="120" cy="126" r="67" fill="none" stroke={color} strokeOpacity=".35" strokeDasharray="1 7"/><path d="M120 23L210 178H30Z M120 229L30 74H210Z" fill="none" stroke={color} strokeOpacity=".22"/><path d="M15 126H225M120 13V239" stroke={color} strokeOpacity=".12"/><path d="M120 48 Q167 85 198 126 Q164 168 120 204 Q78 167 42 126 Q77 82 120 48Z" fill="none" stroke={color} strokeOpacity=".25"/>{[[120,23],[210,178],[30,178],[30,74],[210,74],[120,229]].map(([cx,cy],i)=><circle key={i} cx={cx} cy={cy} r="3" fill={color} opacity=".65"/>)}<path d="M31 28L34 35L41 38L34 41L31 48L28 41L21 38L28 35Z M207 209L210 216L217 219L210 222L207 229L204 222L197 219L204 216Z" fill={color} opacity=".55"/></svg>
    <div className="sigil-icon"><Emblem name={character?.emblem} size={compact ? 35 : 56}/></div>
    {character && <img src={character.portrait} alt="" className="portrait" onError={e => { e.currentTarget.style.display = 'none'; }}/>} 
  </div>;
}

export function CharacterCard({ character: c, selected = false, onClick, small = false }: { character: Character; selected?: boolean; onClick?: () => void; small?: boolean }) { return <div className="card-with-info"><CharacterPreview character={c}><button className={'character-card ' + (selected ? 'selected ' : '') + (small ? 'small' : '')} style={styleColor(c.color)} onClick={onClick} aria-label={c.name + (selected ? '，已选择' : '')}><div className="card-top"><span>{c.serial}</span><Diamond size={12}/></div><Sigil character={c}/><div className="card-name"><span className="role-traits">{c.traits.map(t=><span key={t.name} title={t.description}>{t.name}</span>)}</span><h3>{c.name}</h3><div className="card-bottom"><span>MAGICAL GIRL</span>{selected ? <Check size={16}/> : <ArrowUpRight/>}</div></div></button></CharacterPreview>{small&&<CardInfo character={c}/>}</div>; }

export function Resource({ label, value, max, kind = 'hp' }: { label: string; value: number; max: number; kind?: string }) { return <div className={'resource ' + kind}><div><span>{label}</span><strong>{value}<small> / {max}</small></strong></div><i><b style={{ width: Math.max(0, Math.min(100, value / Math.max(1,max) * 100)) + '%' }}/></i></div>; }

export function CharacterStats({ character }: { character: Character }) {
  const stats = characterStats(character.attrs, character.serial, character.str_attrs, character.spells);
  return <section className="profile-stats"><table>
    <caption>角色数值表</caption>
    <thead><tr><th scope="col">属性</th><th scope="col">变身前</th><th scope="col">变身后</th></tr></thead>
    <tbody>{stats.map(stat => <tr key={stat.label}><th scope="row"><TermText text={stat.label}/></th><td>{stat.before ?? '—'}</td><td>{stat.after ?? '—'}</td></tr>)}</tbody>
  </table><p>体力、魔力为满值；攻击次数按每轮主动作数计算。不含技能、被动与状态加成。</p></section>;
}
