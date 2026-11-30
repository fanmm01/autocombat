import type { CSSProperties } from 'react';
import type { PresentationStep, Snapshot, Unit } from '../shared/types';
import { coordPoint } from './presentationSupport';
import type { Cue } from './playback';
import { signatureFor, type SkillVfx } from './skillVfx';

const glyphs: Record<SkillVfx[0], string> = {
  slash: 'M-24 12Q-4-25 26-16Q2-12-24 12Z',
  bolt: 'M-21 5L17-13 10-4 22-5-12 14-5 5Z',
  flare: 'M0-23L5-6 19-13 11 1 23 10 7 8 0 23-5 9-19 13-11 0-20-10-4-7Z',
  frost: 'M-18 0H18M0-18V18M-13-13L13 13M13-13L-13 13M-4-13L0-9 4-13M-4 13L0 9 4 13',
  blood: 'M0-20Q16-2 11 8Q6 20-5 14Q-17 8 0-20ZM-12 16Q0 22 13 16',
  flower: 'M0-9C-14-27-23-5-9 0C-25 11-7 24 0 10C10 24 27 10 9 0C23-8 10-26 0-9Z',
  ward: 'M0-21L16-14V0Q12 15 0 21Q-12 15-16 0V-14ZM-7 0L-1 6 8-7',
  summon: 'M0-20L17 10H-17ZM0 20L-17-10H17Z',
  star: 'M0-21L4-5 21 0 4 5 0 21-4 5-21 0-4-5Z',
  leaf: 'M-18 15Q-19-13 19-17Q19 15-18 15ZM-18 15Q-2-1 14-12',
  wing: 'M0 14Q-19 2-22-17Q-7-15 0 2Q7-15 22-17Q18 2 0 14Z',
  moon: 'M13-16A20 20 0 1 0 14 15A17 17 0 0 1 13-16Z',
  rift: 'M-17-16L-4-11-13-1 0 1-6 18 14 4 3 1 15-14Z',
  cake: 'M-16 2L0-12 16 2V14H-16ZM-16 2H16M-16 8Q-8 12 0 8Q8 12 16 8M0-12V-20',
  pixel: 'M-18-4H-8V-1H7V-4H18V4H7V1H-8V4H-18Z',
  city: 'M-21 14V-8H-14V-3H-8V-15H-2V-10H4V-15H10V-3H16V-8H21V14ZM-4 14V6H4V14',
  sun: 'M-10 1A10 10 0 1 1 10 1A10 10 0 1 1-10 1ZM0-23V-15M0 15V23M-23 0H-15M15 0H23M-16-16L-11-11M16-16L11-11M-16 16L-11 11M16 16L11 11',
  vines: 'M0 20Q-9 4 0-16M0 3Q-15 6-19-10Q-8-10 0 3M-1 10Q16 12 20-4Q7-2-1 10',
};

const ranks: Record<number, string> = {'-2': '大失败', '-1': '失败', 1: '成功', 2: '困难', 3: '极难', 4: '大成功'};

export function TokenMotion({unit, cues, cell}: {unit: Unit; cues: Cue[]; cell: number}) {
  const cue = [...cues].reverse().find(({step}) => step.uid === unit.uid &&
    (step.kind === 'move' || step.kind === 'action' && step.ranged !== true &&
      step.target && step.target !== unit.uid || step.kind === 'reaction' && step.choice === 'dodge' &&
      step.outcome === '成功' || step.kind === 'resource' && step.resource === 'hp' &&
      (step.after ?? 0) < (step.before ?? 0)));
  if (!cue || cue.duration <= 0) return null;
  const {step} = cue;
  const [x, y] = coordPoint(unit.coord);
  let offsets: string[];
  if (step.kind === 'move') {
    if (step.coord !== unit.coord) return null;
    offsets = [...new Set([step.origin, ...(step.path ?? []), step.coord])].flatMap(coord => {
      const [fromX, fromY] = coordPoint(coord ?? '');
      return fromX < 0 ? [] : [`${(fromX - x) * cell} ${(fromY - y) * cell}`];
    });
  } else if (step.kind === 'action') {
    const [tx, ty] = coordPoint(step.target_coord ?? '');
    if (tx < 0) return null;
    const distance = Math.hypot(tx - x, ty - y);
    if (distance < 1) return null;
    offsets = ['0 0', `${(tx - x) * 12 / distance} ${(ty - y) * 12 / distance}`, '0 0'];
  } else {
    offsets = step.kind === 'reaction' ? ['0 0', '8 -4', '0 0'] : ['0 0', '3 0', '-2 0', '0 0'];
  }
  if (offsets.length < 2) return null;
  return <animateTransform key={cue.id} attributeName="transform" type="translate"
    values={offsets.join(';')} dur={`${cue.duration}ms`} fill="remove"/>;
}

function feedback(step: PresentationStep) {
  if (step.kind === 'resource' && step.before !== undefined && step.after !== undefined) {
    const delta = step.after - step.before;
    return delta ? `${step.resource?.toUpperCase()} ${delta > 0 ? '+' : ''}${delta}` : '';
  }
  if (step.kind === 'roll' && step.value !== undefined) return `D100 ${step.value} · ${ranks[step.rank ?? 0] ?? ''}`;
  if (step.kind === 'shield') return `护盾吸收 ${step.value ?? 0}`;
  if (step.kind === 'immune') return '免疫';
  if (step.kind === 'miss') return '未命中';
  if (step.kind === 'reaction') return [({dodge: '闪避', block: '格挡', counter: '反击'}[step.choice ?? ''] ?? '') + (step.outcome ?? ''),
    step.value !== undefined ? `D100 ${step.value}` : ''].filter(Boolean).join(' · ');
  if (step.kind === 'item') {
    const item = (step.label ?? '') + (step.value ? ` ×${step.value}` : '');
    const destination = {personal:'个人库存', shared_ready:'共享库存', craft:'制造',
      eat:'食用', give:'赠予', shared:'食用'}[step.change ?? ''];
    return [destination, item].filter(Boolean).join(' · ');
  }
  if (step.kind === 'summon_count') return `召唤组 ×${step.value}`;
  if (step.kind === 'protect') return step.change === 'apply' ? '不可指定' : '保护解除';
  if (step.kind === 'effect' && step.effect?.type === 'dying') return step.change === 'remove' ? '' : '濒死';
  if (step.kind === 'effect' && step.effect) {
    return step.change === 'remove' ? '' : (step.effect.auxType ?? step.effect.spellName ?? '');
  }
  if (step.kind === 'prepare') return '吟唱';
  if (step.kind === 'sunset') return ({prepare:'夕阳燃尽', marked:'追猎', execute:'斩杀', burst:'夕阳终爆'}[step.change ?? ''] ?? '');
  if (step.kind === 'revive') return '复活';
  if (step.kind === 'defeat') return step.change === 'expire' ? '召唤结束' : '阵亡';
  return step.label ?? '';
}

export function ClassicVfxLayer({snapshot, cues, reduced, cell, pad}: {
  snapshot: Snapshot; cues: Cue[]; reduced: boolean; cell: number; pad: number;
}) {
  const point = (coord?: string) => {
    const [x, y] = coordPoint(coord ?? '');
    return x < 0 || y < 0 || x >= snapshot.map.width || y >= snapshot.map.height
      ? null : {x: pad + (x + .5) * cell, y: pad + (y + .5) * cell};
  };
  const at = (uid?: string) => snapshot.units.find(u => u.uid === uid)?.coord;
  const reaction = snapshot.reaction;
  const attacker = point(at(reaction?.attacker_uid)), defender = point(at(reaction?.defender));
  const labels = new Map<string, number>();
  return <g className="classic-vfx" pointerEvents="none" aria-hidden="true">
    {attacker && defender && <g className="classic-vfx-pending">
      <line x1={attacker.x} y1={attacker.y} x2={defender.x} y2={defender.y}/>
      <circle cx={defender.x} cy={defender.y} r="28"/>
    </g>}
    {snapshot.state.phase !== 'ended' && snapshot.sunset?.map(cast => {
      const p = point(cast.center);
      return p && <g key={cast.uid} transform={`translate(${p.x} ${p.y})`} className="classic-vfx-sunset">
        <circle r="33"/><path d={glyphs.sun}/><text y="43">夕阳 · {Math.max(0, 3 - (snapshot.state.round - cast.round))}</text>
      </g>;
    })}
    {snapshot.state.phase !== 'ended' && snapshot.chants?.map(chant => {
      const origin = point(at(chant.uid)), target = point(at(chant.target));
      return origin && <g key={chant.uid} className="classic-vfx-pending">
        <circle cx={origin.x} cy={origin.y} r="27"/>
        {target && <line x1={origin.x} y1={origin.y} x2={target.x} y2={target.y}/>}
        <text x={origin.x} y={origin.y - 33}>吟唱 · {chant.remaining}</text>
      </g>;
    })}
    {cues.map(({id, step, duration}, index) => {
      if (step.kind === 'round') return <text className="classic-vfx-heading" key={id} x={pad + snapshot.map.width * cell / 2} y={19}>第 {step.value} 回合</text>;
      const source = point(step.coord ?? at(step.uid));
      const dest = point(step.target_coord ?? at(step.target));
      const isEffect = step.kind === 'effect';
      const p = dest ?? source;
      if (!p) return null;
      const signature = signatureFor(step.skill_id, step.form);
      const fallback: SkillVfx = step.kind === 'summon' ? ['summon','#714aa1',4,'area']
        : step.kind === 'item' ? ['cake','#927336',3,'fan']
        : step.kind === 'shield' || step.kind === 'immune' || step.choice === 'block' ? ['ward','#416fa2',2,'self']
        : step.kind === 'revive' || step.resource === 'hp' && (step.after ?? 0) > (step.before ?? 0) ? ['flower','#24846b',4,'area']
        : step.ranged ? ['bolt','#6966ad',2,'line'] : ['slash','#74589b',2,'line'];
      const [baseMotif, color, count, motion] = signature ?? fallback;
      const motif = step.kind === 'summon' && step.skill_id === 'Y12-S004'
        ? ({玄武:'ward',朱雀:'wing',龙虎:'flare',三合一:'summon'} as const)[step.label as '玄武' | '朱雀' | '龙虎' | '三合一'] ?? baseMotif
        : baseMotif;
      const useGlyph = ['action','roll','summon','shield','immune','reaction','transform','revive','defeat','sunset','release','protect'].includes(step.kind) ||
        !!signature && (isEffect || step.kind === 'item') || step.kind === 'resource' && step.resource === 'hp';
      const showLine = source && dest && (['action','release','reaction','item','summon'].includes(step.kind) || step.kind === 'sunset');
      const projectile = showLine && !reduced && (step.ranged || motion === 'fan' || step.kind === 'release');
      const scale = step.size === 2 ? 1.85 : 1;
      const label = feedback(step);
      const key = `${p.x}:${p.y}`;
      const radius = step.radius ?? 0;
      const left = Math.max(pad, p.x - (radius + .5) * cell);
      const top = Math.max(pad, p.y - (radius + .5) * cell);
      const right = Math.min(pad + snapshot.map.width * cell, p.x + (radius + .5) * cell);
      const bottom = Math.min(pad + snapshot.map.height * cell, p.y + (radius + .5) * cell);
      const slot = labels.get(key) ?? 0;
      if (label) labels.set(key, slot + 1);
      const inset = Math.min(100, Math.max(38, Array.from(label).length * 6.5));
      const textX = Math.max(pad + inset, Math.min(p.x + (slot % 2 ? 15 : -10), pad + snapshot.map.width * cell - inset));
      const textY = p.y > pad + 48 ? p.y - 29 - (slot % 4) * 13 : p.y + 34 + (slot % 4) * 13;
      const style = {'--vfx-color': color, '--vfx-ms': `${Math.max(240, duration)}ms`} as CSSProperties;
      const route = [step.origin, ...(step.path ?? []), step.coord].map(point).filter(Boolean);
      const decorate = index >= cues.length - 14;
      return <g key={id} style={style} className="classic-vfx-cue" data-step={step.kind} data-skill={step.skill_id ?? undefined}>
        {decorate && step.kind === 'move' && !reduced && route.length > 1 &&
          <polyline points={route.map(q => `${q!.x},${q!.y}`).join(' ')} className="classic-vfx-trail"/>}
        {decorate && showLine && <line className="classic-vfx-line" x1={source.x} y1={source.y} x2={dest.x} y2={dest.y}/>}
        {decorate && projectile && <circle r="4" fill={color}>
          <animateMotion path={`M${source.x} ${source.y}L${dest.x} ${dest.y}`}
            dur={`${Math.max(70, duration)}ms`} fill="freeze"/>
        </circle>}
        {decorate && step.radius !== undefined && (step.kind === 'release' || step.change === 'burst') &&
          <rect x={left} y={top} width={right-left} height={bottom-top} rx="9" className="classic-vfx-range"/>}
        {decorate && useGlyph && <g transform={`translate(${p.x} ${p.y}) scale(${scale})`}>
          <g className="classic-vfx-impact">
            <path d={glyphs[motif]} className="classic-vfx-glyph"/>
            {!reduced && <path className="classic-vfx-orbit" d={Array.from({length: count}, (_, i) => {
              const a = (motion === 'fan' ? i / Math.max(1, count - 1) * Math.PI : i / count * 2 * Math.PI);
              const x = 30 * Math.cos(a), y = 30 * Math.sin(a);
              return `M${x - 2} ${y}h4m-2-2v4`;
            }).join(' ')}/>}
          </g>
        </g>}
        {label && slot < 4 && <text className="classic-vfx-text" x={textX} y={textY}>{label}</text>}
      </g>;
    })}
  </g>;
}
