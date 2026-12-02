import type { Snapshot } from '@shared/shared/types';
import type { UnitPose } from '@shared/autochess/playback/visuals';
import type { ClassicPose } from './classicVfx';
import { fillRoundRect, resolveFontSize, strokeRoundRect } from './ui';

export interface AutoChessRenderPose {
  pose: UnitPose;
  stackCount: number;
  memberUids: string[];
}

export interface ClassicRenderPose {
  pose: ClassicPose;
  stackCount: number;
  memberUids: string[];
}

export interface SummonTokenVisual {
  emblem: string;
  accent: string;
}

const SUMMON_VISUAL_RULES: readonly { keyword: string; emblem: string; accent: string }[] = [
  { keyword: '三合一', emblem: 'trinity', accent: '#ffd86b' },
  { keyword: '仙境生灵', emblem: 'flower', accent: '#ff94d2' },
  { keyword: '小雪人', emblem: 'snowman', accent: '#7fd8ff' },
  { keyword: '虚假之月', emblem: 'bloodmoon', accent: '#c591ff' },
  { keyword: '影之克隆', emblem: 'cloak', accent: '#9b8aff' },
  { keyword: '血液长枪', emblem: 'lance', accent: '#ff5d84' },
  { keyword: '锋叶魔物', emblem: 'phoenixleaf', accent: '#ff9d54' },
  { keyword: '蜂鸟', emblem: 'hummingbird', accent: '#5fe6cf' },
  { keyword: '藤蔓', emblem: 'branch', accent: '#5be38c' },
  { keyword: '使魔', emblem: 'bat', accent: '#d48aff' },
  { keyword: '朱雀', emblem: 'flame', accent: '#ff6b4a' },
  { keyword: '玄武', emblem: 'tortoise', accent: '#58c8ff' },
  { keyword: '龙虎', emblem: 'horn', accent: '#ffbf57' },
  { keyword: '生灵', emblem: 'sunflower', accent: '#8ce69f' },
];

export function resolveSummonTokenVisual(name: string, fallbackAccent = '#c7a4ff'): SummonTokenVisual {
  const clean = normalizeSummonLabel(name);
  for (const rule of SUMMON_VISUAL_RULES) {
    if (clean.includes(rule.keyword)) {
      return { emblem: rule.emblem, accent: rule.accent };
    }
  }
  return { emblem: 'star', accent: fallbackAccent || '#c7a4ff' };
}

/** Trace a crisp pointy-top hexagon centered at (cx, cy). */
export function traceHexagonPath(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 3;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Draw bespoke minimal vector marks for summon templates that do not have
 * a dedicated icon in EMBLEM_PATHS. Returns true if handled.
 */
export function drawCustomSummonMark(
  ctx: WxCanvasRenderingContext2D,
  emblemName: string,
  cx: number,
  cy: number,
  size: number,
  strokeColor: string,
): boolean {
  const r = size * 0.42;
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = strokeColor;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.5, size * 0.11);

  if (emblemName === 'snowman') {
    // Stacked mini snowman silhouette
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.42, r * 0.34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.38, r * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.32, cy - r * 0.08);
    ctx.lineTo(cx + r * 0.32, cy - r * 0.08);
    ctx.stroke();
    ctx.restore();
    return true;
  }

  if (emblemName === 'lance') {
    // Diagonal blood lance with crossbar & spearhead
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.78, cy + r * 0.78);
    ctx.lineTo(cx + r * 0.72, cy - r * 0.72);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.82, cy - r * 0.82);
    ctx.lineTo(cx + r * 0.24, cy - r * 0.62);
    ctx.lineTo(cx + r * 0.62, cy - r * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.18, cy - r * 0.18);
    ctx.lineTo(cx + r * 0.18, cy + r * 0.18);
    ctx.stroke();
    ctx.restore();
    return true;
  }

  if (emblemName === 'tortoise') {
    // Armored ward shield with central hex-shell core
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.86);
    ctx.lineTo(cx + r * 0.72, cy - r * 0.44);
    ctx.lineTo(cx + r * 0.56, cy + r * 0.42);
    ctx.lineTo(cx, cy + r * 0.88);
    ctx.lineTo(cx - r * 0.56, cy + r * 0.42);
    ctx.lineTo(cx - r * 0.72, cy - r * 0.44);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.42);
    ctx.lineTo(cx, cy + r * 0.44);
    ctx.moveTo(cx - r * 0.38, cy);
    ctx.lineTo(cx + r * 0.38, cy);
    ctx.stroke();
    ctx.restore();
    return true;
  }

  if (emblemName === 'trinity') {
    // Three-in-One interlocked triad triangle + radiant core
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.86);
    ctx.lineTo(cx + r * 0.78, cy + r * 0.54);
    ctx.lineTo(cx - r * 0.78, cy + r * 0.54);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.08, Math.max(1.8, r * 0.24), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return true;
  }

  ctx.restore();
  return false;
}

export function normalizeSummonLabel(name: string): string {
  return String(name || '').replace(/★+/g, '').trim();
}

export function autoChessUnitRadius(cellSize: number, isSummon: boolean, size = 1): number {
  if (!isSummon) {
    return Math.max(13, Math.floor(cellSize * 0.31));
  }
  if (size >= 2) {
    return Math.max(12, Math.floor(cellSize * 0.26));
  }
  return Math.max(9, Math.floor(cellSize * 0.21));
}

export function autoChessBarWidth(cellSize: number, isSummon: boolean, size = 1): number {
  if (!isSummon) {
    return Math.max(28, cellSize * 0.78);
  }
  if (size >= 2) {
    return Math.max(28, Math.round(cellSize * 0.68));
  }
  return Math.max(22, Math.round(cellSize * 0.54));
}

export function classicUnitRadius(cell: number, isSummon: boolean, size = 1): number {
  if (!isSummon) {
    return cell * (size >= 2 ? 0.56 : 0.33);
  }
  if (size >= 2) {
    return Math.max(16, cell * 0.44);
  }
  return Math.max(8.5, cell * 0.22);
}

export function classicBarWidth(cell: number, isSummon: boolean, size = 1): number {
  if (!isSummon) {
    return Math.max(26, cell * (size >= 2 ? 1.38 : 0.82));
  }
  if (size >= 2) {
    return Math.max(34, cell * 1.05);
  }
  return Math.max(20, cell * 0.56);
}

function autoChessSpatialKey(pose: UnitPose): string {
  const u = pose.unit;
  return `${u.team}|${u.coord}|${normalizeSummonLabel(u.name)}|${u.serial}`;
}

/**
 * Collapse stacked AutoChess summons into a single representative pose per group.
 * Supports both backend-provided `representative` / `group_count` and legacy backends
 * where stacked summons share the same `(team, coord, name, serial)`.
 */
export function collapseAutoChessSummonPoses(poses: UnitPose[]): AutoChessRenderPose[] {
  const out: AutoChessRenderPose[] = [];
  const groups: { key: string; spatialKey: string; items: UnitPose[]; insertAt: number }[] = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  const bySpatial = new Map<string, (typeof groups)[number]>();

  for (const pose of poses) {
    if (pose.alpha <= 0) continue;
    const u = pose.unit;
    if (!u.is_summon) {
      out.push({ pose, stackCount: 1, memberUids: [u.uid] });
      continue;
    }
    const spatialKey = autoChessSpatialKey(pose);
    const key = u.representative ? `rep:${u.team}:${u.representative}` : `sp:${spatialKey}`;
    // Merge dying/promoted old representative into the living stack at the same cell/identity
    let bucket = byKey.get(key) ?? bySpatial.get(spatialKey);
    if (!bucket) {
      bucket = { key, spatialKey, items: [], insertAt: out.length };
      groups.push(bucket);
      byKey.set(key, bucket);
      bySpatial.set(spatialKey, bucket);
      // Placeholder to preserve original draw ordering
      out.push({ pose, stackCount: 1, memberUids: [u.uid] });
    } else {
      byKey.set(key, bucket);
      bySpatial.set(spatialKey, bucket);
    }
    bucket.items.push(pose);
  }

  for (const bucket of groups) {
    const living = bucket.items.filter(p => p.hp > 0);
    const memberUids = Array.from(new Set(bucket.items.map(p => p.unit.uid)));
    if (living.length > 0) {
      const primary =
        living.find(p => p.unit.representative && p.unit.uid === p.unit.representative) ??
        living[0];
      const backendCount = primary.unit.group_count ?? 1;
      const stackCount = Math.max(living.length, backendCount);
      out[bucket.insertAt] = { pose: primary, stackCount, memberUids };
    } else {
      const fading =
        bucket.items.find(p => p.unit.representative && p.unit.uid === p.unit.representative) ??
        bucket.items[0];
      out[bucket.insertAt] = { pose: fading, stackCount: 0, memberUids };
    }
  }

  return out;
}

export interface ClassicSummonUnitLike {
  uid?: string;
  summon?: boolean;
  representative?: string;
  group_count?: number;
  life_state?: string;
  hp?: number;
}

export function classicSummonStackCount(
  unit: ClassicSummonUnitLike,
  allUnits: readonly ClassicSummonUnitLike[] = [],
): number {
  if (!unit.summon) return 1;
  const rep = unit.representative || unit.uid;
  const aliveMembers = rep
    ? allUnits.filter(
        u => u.summon && (u.representative || u.uid) === rep && u.life_state !== 'defeated' && (u.hp ?? 0) > 0,
      ).length
    : 0;
  const declared = Number(unit.group_count ?? 1);
  if (unit.life_state === 'defeated' || (unit.hp ?? 0) <= 0) {
    return aliveMembers;
  }
  return Math.max(1, declared, aliveMembers);
}

function classicSpatialKey(pose: ClassicPose): string {
  const u = pose.unit;
  return `${u.team}|${u.coord}|${normalizeSummonLabel(u.name)}|${u.serial}`;
}

/**
 * Collapse Classic-mode summon groups onto one representative board token while
 * retaining all member UIDs for targeting, selection, and VFX anchor lookups.
 */
export function collapseClassicSummonPoses(
  poses: ClassicPose[],
  snapshot?: Pick<Snapshot, 'units'> | null,
): ClassicRenderPose[] {
  const allUnits = snapshot?.units ?? [];
  const out: ClassicRenderPose[] = [];
  const groups: { key: string; spatialKey: string; items: ClassicPose[]; insertAt: number }[] = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  const bySpatial = new Map<string, (typeof groups)[number]>();

  for (const pose of poses) {
    if (pose.alpha <= 0) continue;
    const u = pose.unit;
    if (!u.summon) {
      out.push({ pose, stackCount: 1, memberUids: [u.uid] });
      continue;
    }
    const spatialKey = classicSpatialKey(pose);
    const rep = u.representative || u.uid;
    const key = `rep:${u.team}:${rep}`;
    let bucket = byKey.get(key) ?? bySpatial.get(spatialKey);
    if (!bucket) {
      bucket = { key, spatialKey, items: [], insertAt: out.length };
      groups.push(bucket);
      byKey.set(key, bucket);
      bySpatial.set(spatialKey, bucket);
      out.push({ pose, stackCount: 1, memberUids: [u.uid] });
    } else {
      byKey.set(key, bucket);
      bySpatial.set(spatialKey, bucket);
    }
    bucket.items.push(pose);
  }

  for (const bucket of groups) {
    const living = bucket.items.filter(p => p.unit.life_state !== 'defeated' && p.unit.hp > 0);
    const uidSet = new Set(bucket.items.map(p => p.unit.uid));
    const repIds = new Set(bucket.items.map(p => p.unit.representative || p.unit.uid));
    for (const su of allUnits) {
      if (su.summon && repIds.has(su.representative || su.uid)) {
        uidSet.add(su.uid);
      }
    }
    const memberUids = Array.from(uidSet);

    if (living.length > 0) {
      const primary =
        living.find(p => (p.unit.representative || p.unit.uid) === p.unit.uid) ??
        living[0];
      const stackCount = Math.max(
        living.length,
        classicSummonStackCount(primary.unit, allUnits),
      );
      out[bucket.insertAt] = { pose: primary, stackCount, memberUids };
    } else {
      const fading =
        bucket.items.find(p => (p.unit.representative || p.unit.uid) === p.unit.uid) ??
        bucket.items[0];
      out[bucket.insertAt] = { pose: fading, stackCount: 0, memberUids };
    }
  }

  return out;
}

/**
 * Draw subtle layered hexagonal echo tokens behind a stacked summon token
 * (down-left offset) so groups of 2+ summons read visually as a stack at a glance.
 */
export function drawSummonStackRings(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  stackCount: number,
  teamColor: string,
  minimal = false,
): void {
  if (stackCount <= 1 || minimal) return;
  const layers = stackCount >= 3 ? 2 : 1;
  ctx.save();
  for (let layer = layers; layer >= 1; layer -= 1) {
    const ox = cx - layer * 2.5;
    const oy = cy + layer * 1.9;
    traceHexagonPath(ctx, ox, oy, radius * 1.0);
    ctx.fillStyle = layer === 2 ? 'rgba(14, 19, 38, 0.58)' : 'rgba(20, 26, 52, 0.78)';
    ctx.fill();
    ctx.strokeStyle = teamColor;
    ctx.globalAlpha = layer === 2 ? 0.4 : 0.65;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/**
 * Draw a crisp high-contrast `×N` stack count pill on the upper-right shoulder
 * of a summon token (always rendered in the top label layer above VFX).
 */
export function drawSummonStackBadge(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  stackCount: number,
  borderColor = '#ffd875',
  compact = false,
): void {
  if (stackCount <= 1) return;
  const label = `×${stackCount}`;
  const fs = resolveFontSize(compact ? 10 : 11, { min: 9, max: 13 });
  const pillH = Math.max(13, fs + 3);
  const pillW = Math.max(compact ? 18 : 20, Math.ceil(label.length * fs * 0.62 + 8));
  const left = cx + radius * 0.36;
  const midY = cy - radius * 0.26;
  const top = midY - pillH / 2;

  ctx.save();
  fillRoundRect(ctx, left, top, pillW, pillH, pillH / 2, 'rgba(10, 14, 30, 0.95)');
  strokeRoundRect(ctx, left, top, pillW, pillH, pillH / 2, borderColor, 1.3);
  ctx.font = `800 ${fs}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = '#fff3c4';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, left + pillW / 2, midY + 0.5, pillW - 4);
  ctx.restore();
}
