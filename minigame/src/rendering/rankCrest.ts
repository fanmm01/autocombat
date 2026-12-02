export interface RankTierVisual {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  glow: string;
  rim: string;
  innerBg: string;
}

export const RANK_TIER_VISUALS: Record<string, RankTierVisual> = {
  bronze: {
    id: 'bronze',
    name: '青铜',
    primary: '#d48d59',
    secondary: '#8f522d',
    glow: 'rgba(212, 141, 89, 0.34)',
    rim: '#f0b889',
    innerBg: '#271913',
  },
  silver: {
    id: 'silver',
    name: '白银',
    primary: '#cfd9ea',
    secondary: '#7d8da8',
    glow: 'rgba(207, 217, 234, 0.34)',
    rim: '#edf3ff',
    innerBg: '#1b2232',
  },
  gold: {
    id: 'gold',
    name: '黄金',
    primary: '#f6c95e',
    secondary: '#b87f1e',
    glow: 'rgba(246, 201, 94, 0.40)',
    rim: '#ffe79e',
    innerBg: '#2b2212',
  },
  platinum: {
    id: 'platinum',
    name: '铂金',
    primary: '#5ce4d3',
    secondary: '#228783',
    glow: 'rgba(92, 228, 211, 0.38)',
    rim: '#b6fff4',
    innerBg: '#11292c',
  },
  diamond: {
    id: 'diamond',
    name: '钻石',
    primary: '#7ebaff',
    secondary: '#3768cc',
    glow: 'rgba(126, 186, 255, 0.42)',
    rim: '#d4ebff',
    innerBg: '#13203d',
  },
  king: {
    id: 'king',
    name: '王者',
    primary: '#f07dff',
    secondary: '#f6c85e',
    glow: 'rgba(240, 125, 255, 0.46)',
    rim: '#ffe8a8',
    innerBg: '#2a153a',
  },
  unranked: {
    id: 'unranked',
    name: '未定级',
    primary: '#7c88ad',
    secondary: '#444e6e',
    glow: 'rgba(124, 136, 173, 0.22)',
    rim: '#a5b0d1',
    innerBg: '#171d33',
  },
};

export function resolveRankTierVisual(tierId?: string | null): RankTierVisual {
  if (!tierId) return RANK_TIER_VISUALS.unranked;
  return RANK_TIER_VISUALS[tierId] ?? RANK_TIER_VISUALS.unranked;
}

function traceHexShield(ctx: WxCanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.86, cy - r * 0.46);
  ctx.lineTo(cx + r * 0.78, cy + r * 0.46);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.78, cy + r * 0.46);
  ctx.lineTo(cx - r * 0.86, cy - r * 0.46);
  ctx.closePath();
}

function traceDiamondPath(ctx: WxCanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.88, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.88, cy);
  ctx.closePath();
}

function traceStar(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  points: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const a = (i * Math.PI) / points - Math.PI / 2;
    const rad = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Draw a crisp procedural Canvas 2D rank crest scalable from mini (r=12) to hero (r=64).
 */
export function drawRankCrest(
  ctx: WxCanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  tierId?: string | null,
  opts: {
    divisionLabel?: string;
    kingLevel?: number | null;
    minimal?: boolean;
    now?: number;
  } = {},
): void {
  const visual = resolveRankTierVisual(tierId);
  const minimal = Boolean(opts.minimal);
  const now = opts.now ?? Date.now();
  const detailed = radius >= 24;

  ctx.save();
  try {
    // Ambient halo for larger hero crests
    if (detailed) {
      const breathe = minimal ? 0.85 : 0.75 + 0.25 * Math.sin(now * 0.0028);
      const halo = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.48);
      halo.addColorStop(0, visual.glow);
      halo.addColorStop(1, 'rgba(14, 17, 32, 0)');
      ctx.save();
      ctx.globalAlpha *= breathe;
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Subtle celestial orbital ring
      ctx.strokeStyle = visual.glow;
      ctx.lineWidth = Math.max(1.2, radius * 0.032);
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.18, 0, Math.PI * 2);
      ctx.stroke();

      if (visual.id === 'diamond' || visual.id === 'king' || visual.id === 'gold') {
        const rot = minimal ? 0 : (now * 0.00055) % (Math.PI * 2);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.strokeStyle = visual.rim;
        ctx.globalAlpha *= 0.35;
        ctx.setLineDash([radius * 0.14, radius * 0.16]);
        ctx.beginPath();
        ctx.arc(0, 0, radius * 1.28, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // Metallic rim gradient
    const metalGrad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    metalGrad.addColorStop(0, visual.rim);
    metalGrad.addColorStop(0.5, visual.primary);
    metalGrad.addColorStop(1, visual.secondary);

    // Outer decorative wings / rays for upper tiers
    if (detailed && (visual.id === 'silver' || visual.id === 'diamond' || visual.id === 'king')) {
      ctx.strokeStyle = visual.primary;
      ctx.lineWidth = Math.max(1.6, radius * 0.055);
      ctx.lineCap = 'round';
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + dir * radius * 0.72, cy - radius * 0.28);
        ctx.quadraticCurveTo(
          cx + dir * radius * 1.24,
          cy - radius * 0.48,
          cx + dir * radius * 1.18,
          cy + radius * 0.08,
        );
        ctx.moveTo(cx + dir * radius * 0.72, cy + radius * 0.08);
        ctx.quadraticCurveTo(
          cx + dir * radius * 1.12,
          cy + radius * 0.05,
          cx + dir * radius * 1.0,
          cy + radius * 0.44,
        );
        ctx.stroke();
      }
    }

    // Main silhouette by tier
    if (visual.id === 'platinum' || visual.id === 'diamond') {
      traceDiamondPath(ctx, cx, cy, radius);
    } else if (visual.id === 'king') {
      traceStar(ctx, cx, cy, radius * 1.06, radius * 0.76, 8);
    } else {
      traceHexShield(ctx, cx, cy, radius);
    }
    ctx.fillStyle = visual.innerBg;
    ctx.fill();
    ctx.lineWidth = Math.max(1.8, radius * 0.085);
    ctx.strokeStyle = metalGrad;
    ctx.stroke();

    // Inner bevel plate
    if (visual.id === 'platinum' || visual.id === 'diamond') {
      traceDiamondPath(ctx, cx, cy, radius * 0.74);
    } else if (visual.id === 'king') {
      traceStar(ctx, cx, cy, radius * 0.78, radius * 0.56, 8);
    } else {
      traceHexShield(ctx, cx, cy, radius * 0.76);
    }
    const innerGrad = ctx.createLinearGradient(cx, cy - radius * 0.75, cx, cy + radius * 0.75);
    innerGrad.addColorStop(0, visual.primary);
    innerGrad.addColorStop(1, visual.secondary);
    ctx.save();
    ctx.globalAlpha *= 0.28;
    ctx.fillStyle = innerGrad;
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = Math.max(1, radius * 0.032);
    ctx.strokeStyle = visual.rim;
    ctx.stroke();

    // Crown topper for Gold & King
    if (visual.id === 'gold' || visual.id === 'king') {
      const cw = radius * 0.66;
      const ch = radius * 0.34;
      const baseY = cy - radius * 0.66;
      ctx.beginPath();
      ctx.moveTo(cx - cw * 0.5, baseY);
      ctx.lineTo(cx - cw * 0.58, baseY - ch * 0.82);
      ctx.lineTo(cx - cw * 0.2, baseY - ch * 0.38);
      ctx.lineTo(cx, baseY - ch * 1.15);
      ctx.lineTo(cx + cw * 0.2, baseY - ch * 0.38);
      ctx.lineTo(cx + cw * 0.58, baseY - ch * 0.82);
      ctx.lineTo(cx + cw * 0.5, baseY);
      ctx.closePath();
      ctx.fillStyle = visual.id === 'king' ? '#f6c95e' : visual.rim;
      ctx.fill();
      ctx.lineWidth = Math.max(1, radius * 0.03);
      ctx.strokeStyle = '#fff5cf';
      ctx.stroke();
    }

    // Center motif
    if (visual.id === 'king') {
      traceStar(ctx, cx, cy, radius * 0.36, radius * 0.17, 4);
      ctx.fillStyle = '#fff4cf';
      ctx.fill();
    } else if (visual.id === 'diamond') {
      traceDiamondPath(ctx, cx, cy, radius * 0.36);
      ctx.fillStyle = '#e5f3ff';
      ctx.fill();
    } else if (visual.id === 'platinum') {
      traceStar(ctx, cx, cy, radius * 0.34, radius * 0.14, 4);
      ctx.fillStyle = '#c8fff7';
      ctx.fill();
    } else if (visual.id === 'gold') {
      traceStar(ctx, cx, cy, radius * 0.34, radius * 0.16, 5);
      ctx.fillStyle = '#fff0b8';
      ctx.fill();
    } else if (visual.id === 'silver') {
      ctx.beginPath();
      ctx.moveTo(cx, cy - radius * 0.34);
      ctx.lineTo(cx + radius * 0.28, cy + radius * 0.18);
      ctx.lineTo(cx, cy + radius * 0.06);
      ctx.lineTo(cx - radius * 0.28, cy + radius * 0.18);
      ctx.closePath();
      ctx.fillStyle = '#edf3ff';
      ctx.fill();
    } else if (visual.id === 'bronze') {
      ctx.beginPath();
      ctx.moveTo(cx - radius * 0.22, cy - radius * 0.22);
      ctx.lineTo(cx + radius * 0.22, cy + radius * 0.22);
      ctx.moveTo(cx + radius * 0.22, cy - radius * 0.22);
      ctx.lineTo(cx - radius * 0.22, cy + radius * 0.22);
      ctx.strokeStyle = visual.rim;
      ctx.lineWidth = Math.max(2, radius * 0.1);
      ctx.lineCap = 'round';
      ctx.stroke();
    } else {
      ctx.strokeStyle = visual.rim;
      ctx.lineWidth = Math.max(1.5, radius * 0.07);
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.24, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Division or King-level pill at bottom apex for hero crests
    if (detailed) {
      const badgeText =
        visual.id === 'king' && opts.kingLevel != null
          ? `★${opts.kingLevel}`
          : opts.divisionLabel
            ? opts.divisionLabel
            : '';
      if (badgeText) {
        const bw = Math.max(radius * 0.78, 34);
        const bh = Math.max(20, radius * 0.42);
        const bx = cx - bw / 2;
        const by = cy + radius * 0.68;
        const rPill = bh / 2;
        ctx.fillStyle = visual.innerBg;
        ctx.strokeStyle = visual.rim;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(bx + rPill, by);
        ctx.lineTo(bx + bw - rPill, by);
        ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + rPill);
        ctx.lineTo(bx + bw, by + bh - rPill);
        ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - rPill, by + bh);
        ctx.lineTo(bx + rPill, by + bh);
        ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - rPill);
        ctx.lineTo(bx, by + rPill);
        ctx.quadraticCurveTo(bx, by, bx + rPill, by);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${Math.round(Math.max(12, radius * 0.26))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, cx, by + bh / 2 + 0.5);
      }
    }
  } finally {
    ctx.restore();
  }
}
