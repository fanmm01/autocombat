export type BattleControlKey = 'move' | 'items' | 'reaction' | 'end' | 'wheel';

export interface BattleButtonOffset {
  dx: number;
  dy: number;
}

export interface BattleControlLayout {
  scale: number;
  offsets: Record<BattleControlKey, BattleButtonOffset>;
}

export const BATTLE_LAYOUT_STORAGE_KEY = 'classic-battle-layout-v1';

export const BATTLE_LAYOUT_SCALES = [0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15] as const;

export const BATTLE_CONTROL_LABELS: Record<BattleControlKey, string> = {
  move: '移动按钮',
  items: '道具按钮',
  reaction: '反应按钮',
  end: '结束回合',
  wheel: '招式轮盘',
};

export const BATTLE_CONTROL_ORDER: readonly BattleControlKey[] = [
  'move',
  'items',
  'reaction',
  'end',
  'wheel',
];

export const DEFAULT_BATTLE_LAYOUT: BattleControlLayout = {
  scale: 1,
  offsets: {
    move: { dx: 0, dy: 0 },
    items: { dx: 0, dy: 0 },
    reaction: { dx: 0, dy: 0 },
    end: { dx: 0, dy: 0 },
    wheel: { dx: 0, dy: 0 },
  },
};

export function cloneBattleLayout(layout: BattleControlLayout): BattleControlLayout {
  return {
    scale: layout.scale,
    offsets: {
      move: { ...layout.offsets.move },
      items: { ...layout.offsets.items },
      reaction: { ...layout.offsets.reaction },
      end: { ...layout.offsets.end },
      wheel: { ...layout.offsets.wheel },
    },
  };
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function normalizeBattleLayout(raw: unknown): BattleControlLayout {
  const base = cloneBattleLayout(DEFAULT_BATTLE_LAYOUT);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<{ scale: unknown; offsets: Partial<Record<BattleControlKey, Partial<BattleButtonOffset>>> }>;
  const rawScale = typeof obj.scale === 'number' ? obj.scale : Number(obj.scale);
  if (Number.isFinite(rawScale)) {
    const snapped = Math.round(rawScale * 20) / 20;
    base.scale = Math.max(0.85, Math.min(1.15, snapped));
  }
  const rawOffsets = obj.offsets;
  if (rawOffsets && typeof rawOffsets === 'object') {
    for (const key of BATTLE_CONTROL_ORDER) {
      const entry = rawOffsets[key];
      if (!entry || typeof entry !== 'object') continue;
      base.offsets[key] = {
        dx: clampFinite(entry.dx, -480, 480, 0),
        dy: clampFinite(entry.dy, -480, 260, 0),
      };
    }
  }
  return base;
}

export function isDefaultBattleLayout(layout: BattleControlLayout): boolean {
  if (Math.abs(layout.scale - 1) > 0.001) return false;
  return BATTLE_CONTROL_ORDER.every(
    key => layout.offsets[key].dx === 0 && layout.offsets[key].dy === 0,
  );
}

export function formatOffsetLabel(offset: BattleButtonOffset): string {
  if (offset.dx === 0 && offset.dy === 0) return '默认';
  const parts: string[] = [];
  if (offset.dx !== 0) parts.push(`${offset.dx > 0 ? '右+' : '左'}${offset.dx}`);
  if (offset.dy !== 0) parts.push(`${offset.dy > 0 ? '下+' : '上'}${offset.dy}`);
  return parts.join(' ');
}

export function resolveTacticalButton(
  key: Exclude<BattleControlKey, 'wheel'>,
  left: number,
  layout: BattleControlLayout,
): { cx: number; cy: number; r: number } {
  const defaults: Record<Exclude<BattleControlKey, 'wheel'>, { cx: number; cy: number; r: number }> = {
    move: { cx: left + 56, cy: 538, r: 38 },
    items: { cx: left + 164, cy: 534, r: 34 },
    reaction: { cx: left + 80, cy: 624, r: 34 },
    end: { cx: left + 182, cy: 624, r: 43 },
  };
  const base = defaults[key];
  const r = Math.round(base.r * layout.scale);
  const off = layout.offsets[key];
  const minX = Math.max(16, left) + r;
  const maxX = 1280 - 16 - r;
  const minY = 72 + r;
  const maxY = 720 - 12 - r;
  return {
    cx: Math.max(minX, Math.min(maxX, Math.round(base.cx + off.dx))),
    cy: Math.max(minY, Math.min(maxY, Math.round(base.cy + off.dy))),
    r,
  };
}

export function resolveWheelAnchor(
  right: number,
  layout: BattleControlLayout,
): { cx: number; cy: number; r0: number; scale: number } {
  const scale = layout.scale;
  const r0 = Math.round(46 * scale);
  const baseCx = right - 60;
  const baseCy = 642;
  const off = layout.offsets.wheel;
  const minX = 240;
  const maxX = right - r0 - 6;
  const minY = 260;
  const maxY = 720 - r0 - 10;
  return {
    cx: Math.max(minX, Math.min(maxX, Math.round(baseCx + off.dx))),
    cy: Math.max(minY, Math.min(maxY, Math.round(baseCy + off.dy))),
    r0,
    scale,
  };
}

export function clampControlOffset(
  key: BattleControlKey,
  left: number,
  right: number,
  layout: BattleControlLayout,
  dx: number,
  dy: number,
): BattleButtonOffset {
  const probe = cloneBattleLayout(layout);
  probe.offsets[key] = { dx: Math.round(dx), dy: Math.round(dy) };
  if (key === 'wheel') {
    const base = resolveWheelAnchor(right, { ...probe, offsets: DEFAULT_BATTLE_LAYOUT.offsets });
    const clamped = resolveWheelAnchor(right, probe);
    return { dx: clamped.cx - base.cx, dy: clamped.cy - base.cy };
  }
  const base = resolveTacticalButton(key, left, { ...probe, offsets: DEFAULT_BATTLE_LAYOUT.offsets });
  const clamped = resolveTacticalButton(key, left, probe);
  return { dx: clamped.cx - base.cx, dy: clamped.cy - base.cy };
}
