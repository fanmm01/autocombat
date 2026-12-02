#!/usr/bin/env node
/**
 * Render `docs/汇报演示逐字稿与提词卡.md` into an executive, stage-readable A4 PDF
 * (`docs/汇报演示逐字稿与提词卡.pdf`) using local Playwright + Microsoft Edge.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '../..');
const requireFrontend = createRequire(path.join(root, 'frontend/package.json'));
const { chromium } = requireFrontend('playwright');

const inputPath = path.resolve(process.argv[2] || path.join(root, 'docs/汇报演示逐字稿与提词卡.md'));
const outputPath = path.resolve(process.argv[3] || path.join(root, 'docs/汇报演示逐字稿与提词卡.pdf'));
const previewDir = path.join(root, '.tmpwork/demo-prep/pdf-preview');

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInline(raw) {
  let s = escapeHtml(raw.replace(/  $/, ''));
  // Inline code
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return s;
}

function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let inSectionCard = false;

  const closeCard = () => {
    if (inSectionCard) {
      out.push('</div>');
      inSectionCard = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    // Explicit page break marker
    if (/^\s*<!--\s*pagebreak\s*-->\s*$/i.test(line)) {
      closeCard();
      out.push('<div class="page-break"></div>');
      i += 1;
      continue;
    }

    // Skip horizontal rules
    if (/^\s*---\s*$/.test(line)) {
      closeCard();
      i += 1;
      continue;
    }

    // Fenced code block
    if (/^```/.test(line)) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(`<pre class="code-block"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // H1
    if (/^# /.test(line)) {
      closeCard();
      const title = line.slice(2).trim();
      out.push(`<header class="doc-header"><div class="doc-eyebrow">STARLIGHT TACTICS · 正式汇报演示材料</div><h1>${renderInline(title)}</h1></header>`);
      i += 1;
      continue;
    }

    // H2
    if (/^## /.test(line)) {
      closeCard();
      const title = line.slice(3).trim();
      const isNewMajorPart = /^(二、|三、|四、)/.test(title);
      out.push(`<h2 class="part-title${isNewMajorPart ? ' page-break' : ''}">${renderInline(title)}</h2>`);
      i += 1;
      continue;
    }

    // H3
    if (/^### /.test(line)) {
      closeCard();
      const title = line.slice(4).trim();
      const isSpeechSection = /^\d+\.\s/.test(title);
      if (isSpeechSection) {
        out.push('<div class="speech-card">');
        inSectionCard = true;
        // Split title and time tag e.g. "1. 开场与双域总览（0:00 – 0:30｜30 秒）"
        const m = title.match(/^(.+?)（([^）]+)）$/);
        if (m) {
          out.push(`<div class="speech-card-head"><h3>${renderInline(m[1])}</h3><span class="time-pill">${escapeHtml(m[2])}</span></div>`);
        } else {
          out.push(`<div class="speech-card-head"><h3>${renderInline(title)}</h3></div>`);
        }
      } else {
        out.push(`<h3 class="sub-title">${renderInline(title)}</h3>`);
      }
      i += 1;
      continue;
    }

    // Table
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const headerCells = line.trim().slice(1, -1).split('|').map(c => c.trim());
      i += 2;
      const bodyRows = [];
      while (i < lines.length && /^\|/.test(lines[i])) {
        bodyRows.push(lines[i].trim().slice(1, -1).split('|').map(c => c.trim()));
        i += 1;
      }
      out.push('<table class="styled-table"><thead><tr>' + headerCells.map(c => `<th>${renderInline(c)}</th>`).join('') + '</tr></thead><tbody>');
      for (const row of bodyRows) {
        out.push('<tr>' + row.map(c => `<td>${renderInline(c)}</td>`).join('') + '</tr>');
      }
      out.push('</tbody></table>');
      continue;
    }

    // Blockquote (doc meta or verbatim speech!)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      const cls = inSectionCard ? 'speech-quote' : 'meta-box';
      const paragraphs = [];
      let buf = [];
      for (const ql of quoteLines) {
        if (!ql.trim()) {
          if (buf.length) {
            paragraphs.push(buf.join('<br/>'));
            buf = [];
          }
        } else {
          buf.push(renderInline(ql));
        }
      }
      if (buf.length) paragraphs.push(buf.join('<br/>'));
      out.push(`<div class="${cls}">${paragraphs.map(p => `<p>${p}</p>`).join('')}</div>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s/.test(line)) {
      const items = [];
      while (i < lines.length) {
        if (/^\d+\.\s/.test(lines[i])) {
          items.push({ text: lines[i].replace(/^\d+\.\s+/, ''), subs: [], code: null, notes: [] });
          i += 1;
        } else if (/^\s{2,}```/.test(lines[i]) && items.length) {
          const codeLines = [];
          i += 1;
          while (i < lines.length && !/^\s*```/.test(lines[i])) {
            codeLines.push(lines[i].replace(/^\s{3}/, ''));
            i += 1;
          }
          i += 1;
          items[items.length - 1].code = codeLines.join('\n');
        } else if (/^\s{2,}-\s+/.test(lines[i]) && items.length) {
          items[items.length - 1].subs.push(lines[i].replace(/^\s+-\s+/, ''));
          i += 1;
        } else if (/^\s{2,}\S/.test(lines[i]) && items.length) {
          items[items.length - 1].notes.push(lines[i].trim());
          i += 1;
        } else {
          break;
        }
      }
      out.push('<ol class="styled-ol">');
      for (const it of items) {
        out.push('<li>' + renderInline(it.text));
        if (it.code) out.push(`<pre class="code-block compact"><code>${escapeHtml(it.code)}</code></pre>`);
        for (const note of it.notes) {
          out.push(`<div class="item-note">${renderInline(note)}</div>`);
        }
        if (it.subs.length) {
          out.push('<ul class="sub-ul">' + it.subs.map(s => `<li>${renderInline(s)}</li>`).join('') + '</ul>');
        }
        out.push('</li>');
      }
      out.push('</ol>');
      continue;
    }

    // Unordered list (special handling for 操作提词 / 逐字演讲稿 inside speech cards)
    if (/^-\s+/.test(line)) {
      const items = [];
      while (i < lines.length) {
        if (/^-\s+/.test(lines[i])) {
          items.push({ text: lines[i].replace(/^-\s+/, ''), subs: [] });
          i += 1;
        } else if (/^\s{2,}-\s+/.test(lines[i]) && items.length) {
          items[items.length - 1].subs.push(lines[i].replace(/^\s+-\s+/, ''));
          i += 1;
        } else {
          break;
        }
      }
      if (inSectionCard && items.every(it => /^\*\*(操作提词|逐字演讲稿)\*\*/.test(it.text))) {
        for (const it of items) {
          if (/^\*\*操作提词\*\*/.test(it.text)) {
            const rest = it.text.replace(/^\*\*操作提词\*\*[:：]?\s*/, '');
            out.push('<div class="cue-box"><div class="cue-label">操作提词 · 画面与交互动作</div>');
            if (rest) out.push(`<p>${renderInline(rest)}</p>`);
            if (it.subs.length) {
              out.push('<ul class="cue-sub">' + it.subs.map(s => `<li>${renderInline(s)}</li>`).join('') + '</ul>');
            }
            out.push('</div>');
          } else {
            out.push('<div class="speech-label">逐字演讲稿 · 现场口播</div>');
          }
        }
      } else {
        out.push('<ul class="styled-ul">');
        for (const it of items) {
          out.push('<li>' + renderInline(it.text));
          if (it.subs.length) {
            out.push('<ul class="sub-ul">' + it.subs.map(s => `<li>${renderInline(s)}</li>`).join('') + '</ul>');
          }
          out.push('</li>');
        }
        out.push('</ul>');
      }
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Paragraph
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#|>|- |\d+\.|\||```|---)/.test(lines[i])) {
      para.push(lines[i]);
      i += 1;
    }
    out.push(`<p class="body-p">${para.map(renderInline).join('<br/>')}</p>`);
  }

  closeCard();
  return out.join('\n');
}

function buildHtmlDocument(bodyHtml) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>《星序战术平台》汇报演示逐字稿与操作提词卡</title>
<style>
  @page {
    size: A4;
    margin: 18mm 15mm 18mm 15mm;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    color: #1c2233;
    font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif;
    font-size: 9.8pt;
    line-height: 1.56;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .doc-header {
    border-bottom: 2.5px solid #4f46e5;
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  .doc-eyebrow {
    font-size: 8.5pt;
    font-weight: 700;
    letter-spacing: 1.4px;
    color: #4f46e5;
    margin-bottom: 4px;
  }
  .doc-header h1 {
    margin: 0;
    font-size: 19pt;
    line-height: 1.28;
    color: #111827;
    font-weight: 700;
  }

  .meta-box {
    background: #f5f3ff;
    border-left: 4px solid #6366f1;
    border-radius: 6px;
    padding: 10px 14px;
    margin: 10px 0 16px 0;
    font-size: 9.6pt;
    color: #2d3448;
  }
  .meta-box p { margin: 2px 0; }

  .part-title {
    margin: 20px 0 10px 0;
    padding: 7px 12px;
    background: linear-gradient(90deg, #1e1b4b 0%, #3730a3 100%);
    color: #ffffff;
    border-radius: 6px;
    font-size: 13pt;
    font-weight: 700;
    letter-spacing: 0.3px;
    break-after: avoid;
  }
  .page-break {
    break-before: page;
    page-break-before: always;
    margin-top: 0;
  }

  .sub-title {
    margin: 14px 0 6px 0;
    font-size: 11pt;
    font-weight: 700;
    color: #312e81;
    border-left: 3px solid #6366f1;
    padding-left: 8px;
    break-after: avoid;
  }

  .styled-table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0 14px 0;
    font-size: 9.2pt;
    line-height: 1.48;
  }
  .styled-table th {
    background: #eef2ff;
    color: #1e1b4b;
    font-weight: 700;
    text-align: left;
    padding: 6px 8px;
    border: 1px solid #c7d2fe;
  }
  .styled-table td {
    padding: 6px 8px;
    border: 1px solid #dde3f0;
    vertical-align: top;
  }
  .styled-table tbody tr:nth-child(even) {
    background: #fafbff;
  }

  .speech-card {
    border: 1px solid #d8def0;
    border-radius: 8px;
    padding: 9px 12px 9px 12px;
    margin: 9px 0;
    background: #ffffff;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .item-note {
    margin: 3px 0 4px 0;
    font-size: 8.9pt;
    color: #4b5563;
  }
  .speech-card-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    border-bottom: 1px solid #e7ebf5;
    padding-bottom: 6px;
    margin-bottom: 8px;
  }
  .speech-card-head h3 {
    margin: 0;
    font-size: 11.4pt;
    font-weight: 700;
    color: #1e1b4b;
  }
  .time-pill {
    flex-shrink: 0;
    background: #fef3c7;
    color: #92400e;
    border: 1px solid #f59e0b;
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 8.6pt;
    font-weight: 700;
  }

  .cue-box {
    background: #f0f9ff;
    border: 1px solid #bae6fd;
    border-left: 3.5px solid #0284c7;
    border-radius: 5px;
    padding: 7px 10px;
    margin-bottom: 8px;
    font-size: 9.4pt;
    color: #0f3a54;
  }
  .cue-label {
    font-size: 8.4pt;
    font-weight: 700;
    color: #0369a1;
    margin-bottom: 3px;
    letter-spacing: 0.4px;
  }
  .cue-box p { margin: 0; }
  .cue-sub { margin: 3px 0 0 0; padding-left: 16px; }
  .cue-sub li { margin: 2px 0; }

  .speech-label {
    font-size: 8.5pt;
    font-weight: 700;
    color: #4f46e5;
    margin: 4px 0 4px 0;
    letter-spacing: 0.4px;
  }
  .speech-quote {
    background: #fcfcff;
    border-left: 3.5px solid #6366f1;
    padding: 7px 11px;
    border-radius: 0 5px 5px 0;
    font-size: 10.4pt;
    line-height: 1.72;
    color: #111827;
  }
  .speech-quote p { margin: 0 0 6px 0; }
  .speech-quote p:last-child { margin-bottom: 0; }

  .styled-ol, .styled-ul {
    margin: 6px 0 10px 0;
    padding-left: 20px;
    font-size: 9.7pt;
  }
  .styled-ol > li, .styled-ul > li {
    margin: 4px 0;
  }
  .sub-ul {
    margin: 3px 0 4px 0;
    padding-left: 16px;
  }
  .sub-ul li { margin: 2px 0; }

  .body-p { margin: 6px 0; font-size: 9.8pt; }

  code {
    font-family: "Cascadia Mono", "Consolas", "Microsoft YaHei", monospace;
    background: #eef2ff;
    color: #3730a3;
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 8.9pt;
  }
  .code-block {
    background: #111827;
    color: #e5e7eb;
    padding: 7px 10px;
    border-radius: 5px;
    font-size: 8.8pt;
    line-height: 1.45;
    margin: 5px 0;
    overflow-x: hidden;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .code-block code {
    background: transparent;
    color: inherit;
    padding: 0;
    font-size: inherit;
  }
  strong { color: #111827; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

(async () => {
  const md = fs.readFileSync(inputPath, 'utf-8');
  const h1Match = md.match(/^#\s+(.+)$/m);
  const rawTitle = h1Match ? h1Match[1].trim() : '汇报演示逐字稿与操作提词卡';
  const headerSubtitle = rawTitle
    .replace(/^《星序战术平台》（autocombat\s+[^）]+）\s*/, '')
    .replace(/^《星序战术平台》\s*/, '')
    .trim() || '汇报演示逐字稿与操作提词卡';
  const html = buildHtmlDocument(markdownToHtml(md));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.mkdirSync(previewDir, { recursive: true });

  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 1448 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({
      path: outputPath,
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate:
        `<div style="width:100%;font-size:8px;color:#64748b;padding:0 15mm;display:flex;justify-content:space-between;font-family:'Microsoft YaHei',sans-serif;"><span>《星序战术平台》（autocombat v0.9.0beta1）</span><span>${escapeHtml(headerSubtitle)}</span></div>`,
      footerTemplate:
        '<div style="width:100%;font-size:8px;color:#64748b;padding:0 15mm;text-align:center;font-family:\'Microsoft YaHei\',sans-serif;">第 <span class="pageNumber"></span> 页 / 共 <span class="totalPages"></span> 页</div>',
      margin: { top: '18mm', bottom: '18mm', left: '15mm', right: '15mm' },
    });

    // Save HTML preview and full-page screenshot for visual QA
    fs.writeFileSync(path.join(previewDir, 'script.html'), html, 'utf-8');
    await page.screenshot({ path: path.join(previewDir, 'preview_top.png'), fullPage: false });
    console.log(`PDF generated: ${outputPath} (${fs.statSync(outputPath).size} bytes)`);
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
