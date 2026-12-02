import {
  parseEncyclopediaBlocks,
  stripEncyclopediaMarkup,
  type ProseBlock,
  type SkillDetailViewData,
} from '@shared/encyclopedia/skillDetail';
import {
  PALETTE,
  THEME,
  Stage,
  drawClippedText,
  drawPill,
  fillRoundRect,
  hexToRgba,
  resolveFontSize,
  strokeRoundRect,
  type Rect,
} from '../rendering/ui';

export interface SkillDetailScrollBinding {
  key: string;
  get: () => number;
  set: (value: number) => void;
}

export interface SkillDetailRenderOptions {
  accent?: string;
  interactive?: boolean;
}

const FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", sans-serif';

export function wrapCanvasLines(
  ctx: WxCanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string,
): string[] {
  ctx.font = font;
  const safeMax = Math.max(40, maxWidth);
  const paragraphs = String(text || '').split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let line = '';
    for (let i = 0; i < para.length; i += 1) {
      const ch = para[i];
      const test = line + ch;
      if (ctx.measureText(test).width > safeMax && line.length > 0) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line.length > 0) lines.push(line);
  }
  return lines;
}

function drawTextLines(
  ctx: WxCanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  color: string,
  font: string,
): void {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]) ctx.fillText(lines[i], x, y + i * lineHeight);
  }
}

type MeasuredBlock =
  | { kind: 'heading'; text: string; height: number }
  | { kind: 'paragraph'; lines: string[]; height: number }
  | { kind: 'quote'; lines: string[]; height: number }
  | { kind: 'list'; style: 'ordered' | 'unordered' | 'levels'; items: { lines: string[]; height: number }[]; height: number }
  | {
      kind: 'table';
      headers?: [string, string];
      headerH: number;
      rows: { keyLines: string[]; valLines: string[]; height: number }[];
      keyW: number;
      valW: number;
      height: number;
    };

function measureProseBlocks(
  ctx: WxCanvasRenderingContext2D,
  blocks: ProseBlock[],
  maxWidth: number,
  bodyFont: string,
  smallFont: string,
  lh: number,
  smallLh: number,
): MeasuredBlock[] {
  const out: MeasuredBlock[] = [];
  for (const block of blocks) {
    if (block.kind === 'heading') {
      out.push({ kind: 'heading', text: stripEncyclopediaMarkup(block.text), height: 30 });
    } else if (block.kind === 'paragraph') {
      const lines = wrapCanvasLines(ctx, stripEncyclopediaMarkup(block.text), maxWidth, bodyFont);
      out.push({ kind: 'paragraph', lines, height: Math.max(1, lines.length) * lh + 8 });
    } else if (block.kind === 'quote') {
      const lines = wrapCanvasLines(ctx, stripEncyclopediaMarkup(block.text), maxWidth - 26, bodyFont);
      out.push({ kind: 'quote', lines, height: Math.max(1, lines.length) * lh + 18 });
    } else if (block.kind === 'list') {
      const indent = block.style === 'levels' ? 20 : 18;
      const items = block.items.map((raw, idx) => {
        const clean = stripEncyclopediaMarkup(raw);
        const prefix = block.style === 'ordered' ? `${idx + 1}. ` : block.style === 'unordered' ? '• ' : '';
        const lines = wrapCanvasLines(ctx, prefix + clean, maxWidth - indent - 8, bodyFont);
        const pad = block.style === 'levels' ? 12 : 6;
        return { lines, height: Math.max(1, lines.length) * lh + pad };
      });
      const total = items.reduce((s, it) => s + it.height, 0) + 6;
      out.push({ kind: 'list', style: block.style, items, height: total });
    } else if (block.kind === 'table') {
      const keyW = Math.min(220, Math.max(130, Math.floor(maxWidth * 0.34)));
      const valW = Math.max(120, maxWidth - keyW);
      const headerH = smallLh + 14;
      const rows = block.rows.map(({ label, value }) => {
        const keyLines = wrapCanvasLines(ctx, stripEncyclopediaMarkup(label), keyW - 18, smallFont);
        const valLines = wrapCanvasLines(ctx, stripEncyclopediaMarkup(value), valW - 18, smallFont);
        const rowLines = Math.max(1, keyLines.length, valLines.length);
        return { keyLines, valLines, height: rowLines * smallLh + 14 };
      });
      const height = headerH + rows.reduce((s, r) => s + r.height, 0) + 10;
      out.push({
        kind: 'table',
        headers: ['项目', '说明'],
        headerH,
        rows,
        keyW,
        valW,
        height,
      });
    }
  }
  return out;
}

function renderMeasuredBlocks(
  ctx: WxCanvasRenderingContext2D,
  blocks: MeasuredBlock[],
  x: number,
  startY: number,
  maxWidth: number,
  bodyFont: string,
  smallFont: string,
  boldSmallFont: string,
  lh: number,
  smallLh: number,
  accent: string,
): number {
  let y = startY;
  for (const block of blocks) {
    if (block.kind === 'heading') {
      drawClippedText(
        ctx,
        block.text,
        x,
        y + 13,
        maxWidth,
        PALETTE.gold,
        `700 17px ${FONT_FAMILY}`,
      );
      ctx.fillStyle = THEME.surfaces.divider;
      ctx.fillRect(x, y + 25, maxWidth, 1);
      y += block.height;
    } else if (block.kind === 'paragraph') {
      drawTextLines(ctx, block.lines, x, y, lh, PALETTE.textMain, bodyFont);
      y += block.height;
    } else if (block.kind === 'quote') {
      const boxH = block.height - 6;
      fillRoundRect(ctx, x, y, maxWidth, boxH, 8, hexToRgba(PALETTE.violet, 0.12));
      ctx.fillStyle = accent;
      ctx.fillRect(x, y + 3, 4, boxH - 6);
      drawTextLines(ctx, block.lines, x + 14, y + 6, lh, PALETTE.textSub, bodyFont);
      y += block.height;
    } else if (block.kind === 'list') {
      if (block.style === 'levels') {
        let ly = y;
        block.items.forEach((it, idx) => {
          const rowBg = idx % 2 === 0 ? THEME.surfaces.subtleFillAlt : THEME.surfaces.subtleFill;
          fillRoundRect(ctx, x, ly, maxWidth, it.height - 2, 6, rowBg);
          ctx.fillStyle = accent;
          ctx.fillRect(x, ly + 2, 3, it.height - 6);
          drawTextLines(ctx, it.lines, x + 12, ly + 5, lh, PALETTE.textMain, bodyFont);
          ly += it.height;
        });
      } else {
        let ly = y;
        for (const it of block.items) {
          drawTextLines(ctx, it.lines, x + 4, ly, lh, PALETTE.textMain, bodyFont);
          ly += it.height;
        }
      }
      y += block.height;
    } else if (block.kind === 'table') {
      const tableH = block.height - 8;
      fillRoundRect(ctx, x, y, maxWidth, tableH, 8, PALETTE.bgInput);
      strokeRoundRect(ctx, x, y, maxWidth, tableH, 8, PALETTE.border, 1);
      let ry = y;
      if (block.headers && block.headerH > 0) {
        fillRoundRect(ctx, x + 1, ry + 1, maxWidth - 2, block.headerH - 1, 7, PALETTE.bgCard);
        drawClippedText(ctx, block.headers[0], x + 10, ry + block.headerH / 2, block.keyW - 16, PALETTE.goldSoft, boldSmallFont);
        drawClippedText(ctx, block.headers[1], x + block.keyW + 10, ry + block.headerH / 2, block.valW - 16, PALETTE.goldSoft, boldSmallFont);
        ry += block.headerH;
        ctx.fillStyle = PALETTE.border;
        ctx.fillRect(x, ry, maxWidth, 1);
      }
      block.rows.forEach((row, rIdx) => {
        if (rIdx % 2 === 1) {
          ctx.fillStyle = THEME.surfaces.subtleFill;
          ctx.fillRect(x + 1, ry, maxWidth - 2, row.height);
        }
        drawTextLines(ctx, row.keyLines, x + 10, ry + 7, smallLh, THEME.surfaces.accentSoftText, boldSmallFont);
        drawTextLines(ctx, row.valLines, x + block.keyW + 10, ry + 7, smallLh, PALETTE.textMain, smallFont);
        ry += row.height;
        if (rIdx < block.rows.length - 1) {
          ctx.fillStyle = THEME.surfaces.divider;
          ctx.fillRect(x, ry, maxWidth, 1);
        }
      });
      // Vertical divider
      ctx.fillStyle = THEME.surfaces.divider;
      ctx.fillRect(x + block.keyW, y + 1, 1, tableH - 2);
      y += block.height;
    }
  }
  return y;
}

export function renderSkillDetailView(
  stage: Stage,
  rect: Rect,
  detail: SkillDetailViewData,
  scroll: SkillDetailScrollBinding,
  opts: SkillDetailRenderOptions = {},
): void {
  const ctx = stage.ctx;
  const accent = opts.accent || PALETTE.violet;
  const interactive = opts.interactive ?? true;
  const contentW = rect.w - 14;

  const bodyFs = resolveFontSize(16, { min: 13, max: 20 });
  const smallFs = resolveFontSize(14, { min: 12, max: 18 });
  const lh = bodyFs + 8;
  const smallLh = smallFs + 7;
  const bodyFont = `${bodyFs}px ${FONT_FAMILY}`;
  const smallFont = `${smallFs}px ${FONT_FAMILY}`;
  const boldSmallFont = `700 ${smallFs}px ${FONT_FAMILY}`;

  // 1. Header height
  const headerH = detail.ownerLabel ? 76 : 56;

  // 2. Description blocks
  const descBlocks = measureProseBlocks(
    ctx,
    parseEncyclopediaBlocks(detail.description),
    contentW - 32,
    bodyFont,
    smallFont,
    lh,
    smallLh,
  );
  const descBodyH = descBlocks.reduce((s, b) => s + b.height, 0);
  const descCardH = Math.max(66, 36 + descBodyH + 12);

  // 3. Parameters 2-column grid (mirrors .encyclopedia-modal .skill-meta)
  const paramCols = contentW >= 540 ? 2 : 1;
  const cellW = Math.floor((contentW - 24) / paramCols);
  const labelW = 86;
  const valueW = Math.max(80, cellW - labelW - 18);
  const measuredParams = detail.parameters.map(p => {
    const valLines = wrapCanvasLines(ctx, p.value, valueW, smallFont);
    return {
      label: p.label,
      valLines,
      cellH: Math.max(36, Math.max(1, valLines.length) * smallLh + 14),
    };
  });
  const paramRows: { items: typeof measuredParams; height: number }[] = [];
  for (let i = 0; i < measuredParams.length; i += paramCols) {
    const items = measuredParams.slice(i, i + paramCols);
    const height = Math.max(...items.map(it => it.cellH));
    paramRows.push({ items, height });
  }
  const paramCardH =
    paramRows.length > 0 ? 38 + paramRows.reduce((s, r) => s + r.height, 0) + 14 : 0;

  // 4. Facts & template tables
  const factBlocks = measureProseBlocks(
    ctx,
    detail.factBlocks,
    contentW - 32,
    bodyFont,
    smallFont,
    lh,
    smallLh,
  );
  const factBodyH = factBlocks.reduce((s, b) => s + b.height, 0);
  const factCardH = factBlocks.length > 0 ? 38 + factBodyH + 14 : 0;

  // 5. Mode-specific notes
  const modeNoteBlocks = detail.modeNotes.map(n =>
    wrapCanvasLines(ctx, `• ${stripEncyclopediaMarkup(n)}`, contentW - 32, smallFont),
  );
  const modeCardH =
    modeNoteBlocks.length > 0
      ? 38 + modeNoteBlocks.reduce((s, ls) => s + Math.max(1, ls.length) * smallLh + 6, 0) + 12
      : 0;

  const totalH =
    headerH +
    12 +
    descCardH +
    12 +
    (paramCardH > 0 ? paramCardH + 12 : 0) +
    (factCardH > 0 ? factCardH + 12 : 0) +
    (modeCardH > 0 ? modeCardH + 12 : 0) +
    16;

  const maxScroll = Math.max(0, totalH - rect.h);
  const offset = Math.max(0, Math.min(maxScroll, scroll.get()));
  scroll.set(offset);

  if (interactive) {
    stage.addScrollZone({
      key: scroll.key,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      contentHeight: totalH,
      getOffset: scroll.get,
      onScroll: scroll.set,
    });
  }

  ctx.save();
  try {
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();

    let curY = rect.y - offset;

    // 1. Header card
    fillRoundRect(ctx, rect.x, curY, contentW, headerH, 12, PALETTE.bgCard);
    strokeRoundRect(ctx, rect.x, curY, contentW, headerH, 12, accent, 1.5);
    ctx.fillStyle = accent;
    ctx.fillRect(rect.x + 1, curY + 10, 4, headerH - 20);

    drawClippedText(
      ctx,
      detail.name,
      rect.x + 18,
      curY + 26,
      contentW - 260,
      PALETTE.textMain,
      `700 22px ${FONT_FAMILY}`,
    );

    // Right pills: phaseLabel + timing
    let pillRight = rect.x + contentW - 14;
    if (detail.timing) {
      const tw = Math.min(120, Math.max(66, detail.timing.length * 14 + 22));
      drawPill(ctx, pillRight - tw, curY + 14, tw, 24, PALETTE.bgPanel, PALETTE.borderBright, detail.timing, THEME.surfaces.accentSoftText, 13);
      pillRight -= tw + 8;
    }
    if (detail.phaseLabel) {
      const pw = Math.min(140, Math.max(66, detail.phaseLabel.length * 14 + 22));
      drawPill(ctx, pillRight - pw, curY + 14, pw, 24, hexToRgba(PALETTE.violet, 0.16), PALETTE.violet, detail.phaseLabel, PALETTE.violet, 13);
    }

    if (detail.ownerLabel) {
      drawClippedText(
        ctx,
        detail.ownerLabel,
        rect.x + 18,
        curY + 56,
        contentW - 36,
        PALETTE.textSub,
        `600 14px ${FONT_FAMILY}`,
      );
    }
    curY += headerH + 12;

    // 2. Description card
    fillRoundRect(ctx, rect.x, curY, contentW, descCardH, 11, PALETTE.bgCard);
    strokeRoundRect(ctx, rect.x, curY, contentW, descCardH, 11, PALETTE.border, 1);
    drawClippedText(
      ctx,
      '技能机制',
      rect.x + 16,
      curY + 20,
      240,
      PALETTE.gold,
      `700 16px ${FONT_FAMILY}`,
    );
    renderMeasuredBlocks(
      ctx,
      descBlocks,
      rect.x + 16,
      curY + 38,
      contentW - 32,
      bodyFont,
      smallFont,
      boldSmallFont,
      lh,
      smallLh,
      accent,
    );
    curY += descCardH + 12;

    // 3. Parameters 2-column grid
    if (paramCardH > 0) {
      fillRoundRect(ctx, rect.x, curY, contentW, paramCardH, 11, PALETTE.bgCard);
      strokeRoundRect(ctx, rect.x, curY, contentW, paramCardH, 11, PALETTE.border, 1);
      drawClippedText(
        ctx,
        '关键参数',
        rect.x + 16,
        curY + 20,
        240,
        PALETTE.cyan,
        `700 16px ${FONT_FAMILY}`,
      );

      const gridX = rect.x + 12;
      const gridY = curY + 38;
      const gridW = contentW - 24;
      const gridH = paramRows.reduce((s, r) => s + r.height, 0);
      fillRoundRect(ctx, gridX, gridY, gridW, gridH, 8, PALETTE.bgInput);
      strokeRoundRect(ctx, gridX, gridY, gridW, gridH, 8, PALETTE.border, 1);

      let py = gridY;
      paramRows.forEach((row, rIdx) => {
        if (rIdx % 2 === 1) {
          ctx.fillStyle = THEME.surfaces.subtleFill;
          ctx.fillRect(gridX + 1, py, gridW - 2, row.height);
        }
        row.items.forEach((cell, cIdx) => {
          const cx = gridX + cIdx * cellW;
          drawClippedText(
            ctx,
            cell.label,
            cx + 10,
            py + 15,
            labelW - 8,
            PALETTE.textSub,
            boldSmallFont,
          );
          drawTextLines(ctx, cell.valLines, cx + labelW + 4, py + 7, smallLh, PALETTE.textMain, smallFont);
          if (paramCols === 2 && cIdx === 0) {
            ctx.fillStyle = THEME.surfaces.divider;
            ctx.fillRect(gridX + cellW, py, 1, row.height);
          }
        });
        py += row.height;
        if (rIdx < paramRows.length - 1) {
          ctx.fillStyle = THEME.surfaces.divider;
          ctx.fillRect(gridX, py, gridW, 1);
        }
      });
      curY += paramCardH + 12;
    }

    // 4. Facts & templates card
    if (factCardH > 0) {
      fillRoundRect(ctx, rect.x, curY, contentW, factCardH, 11, PALETTE.bgCard);
      strokeRoundRect(ctx, rect.x, curY, contentW, factCardH, 11, PALETTE.border, 1);
      drawClippedText(
        ctx,
        '数值与详细规则',
        rect.x + 16,
        curY + 20,
        280,
        PALETTE.violet,
        `700 16px ${FONT_FAMILY}`,
      );
      renderMeasuredBlocks(
        ctx,
        factBlocks,
        rect.x + 16,
        curY + 38,
        contentW - 32,
        bodyFont,
        smallFont,
        boldSmallFont,
        lh,
        smallLh,
        accent,
      );
      curY += factCardH + 12;
    }

    // 5. Mode adaptation notes card
    if (modeCardH > 0) {
      fillRoundRect(ctx, rect.x, curY, contentW, modeCardH, 11, hexToRgba(PALETTE.gold, 0.10));
      strokeRoundRect(ctx, rect.x, curY, contentW, modeCardH, 11, hexToRgba(PALETTE.gold, 0.45), 1.2);
      drawClippedText(
        ctx,
        detail.modeNotesTitle || '模式适配说明',
        rect.x + 16,
        curY + 20,
        360,
        PALETTE.gold,
        `700 16px ${FONT_FAMILY}`,
      );
      let ny = curY + 38;
      for (const ls of modeNoteBlocks) {
        drawTextLines(ctx, ls, rect.x + 16, ny, smallLh, PALETTE.textMain, smallFont);
        ny += Math.max(1, ls.length) * smallLh + 6;
      }
    }
  } finally {
    ctx.restore();
  }

  // Scrollbar
  if (totalH > rect.h) {
    const thumbH = Math.max(28, (rect.h * rect.h) / totalH);
    const trackX = rect.x + rect.w - 6;
    fillRoundRect(ctx, trackX, rect.y, 4, rect.h, 2, THEME.surfaces.scrollTrack);
    fillRoundRect(
      ctx,
      trackX,
      rect.y + ((rect.h - thumbH) * offset) / maxScroll,
      4,
      thumbH,
      2,
      PALETTE.goldSoft,
    );
  }
}
