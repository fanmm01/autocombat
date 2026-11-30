import type { CSSProperties } from 'react';
import type { Effect } from '../shared/types';

export const styleColor = (color: string): CSSProperties => ({ '--character': color } as CSSProperties);

export function cakeEffectLabel(template: Effect = {}) {
  const recovery = ['HP', 'MP', 'SAN'].flatMap(stat => {
    const amount = template['回复' + stat.toLowerCase()];
    return amount ? [`回复 ${stat} ${amount}`] : [];
  });
  return [...recovery, template['技能加减值'], template['辅助效果']].filter(Boolean).join(' · ');
}

export function coordPoint(coord: string) { const m = /^([A-Z])(\d+)$/.exec(coord); return m ? [m[1].charCodeAt(0)-65, Number(m[2])-1] : [-1,-1]; }
