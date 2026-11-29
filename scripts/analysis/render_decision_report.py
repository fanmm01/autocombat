"""Render the canonical Markdown decision report as a searchable CJK PDF.

Run with the bundled Codex Python runtime. Uses ReportLab and Windows TrueType
faces; no desktop office application or network service is required.
"""

import argparse
import html
import json
from pathlib import Path
import re

from reportlab.lib import colors
from reportlab.graphics.shapes import Circle, Drawing, Line, String
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    LongTable,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    TableStyle,
)


class NumberedCanvas(canvas.Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.saved_pages = []

    def showPage(self):
        self.saved_pages.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total = len(self.saved_pages)
        for state in self.saved_pages:
            self.__dict__.update(state)
            self.setFont('ReportBody', 8)
            self.setFillColor(colors.black)
            self.drawCentredString(A4[0] / 2, 11 * mm, f'第 {self._pageNumber} 页 共 {total} 页')
            super().showPage()
        super().save()


def register_fonts():
    for name, filename in (('ReportBody', 'msyh.ttc'), ('ReportBold', 'msyhbd.ttc')):
        pdfmetrics.registerFont(
            TTFont(name, str(Path('C:/Windows/Fonts') / filename), subfontIndex=0)
        )


def styles():
    result = getSampleStyleSheet()
    for name in ('Normal', 'Title', 'Heading1', 'Heading2', 'Heading3'):
        result[name].textColor = colors.black
        result[name].fontName = 'ReportBody' if name == 'Normal' else 'ReportBold'
        result[name].wordWrap = 'CJK'
        result[name].splitLongWords = True
    result['Normal'].fontSize = 10.3
    result['Normal'].leading = 17
    result['Normal'].spaceAfter = 8
    result['Title'].fontSize = 22
    result['Title'].leading = 31
    result['Title'].alignment = TA_LEFT
    result['Title'].spaceAfter = 15
    result['Heading1'].fontSize = 15
    result['Heading1'].leading = 22
    result['Heading1'].spaceBefore = 15
    result['Heading1'].spaceAfter = 9
    result['Heading2'].fontSize = 12
    result['Heading2'].leading = 18
    result['Heading2'].spaceBefore = 12
    result['Heading2'].spaceAfter = 7
    result['Heading3'].fontSize = 10.5
    result['Heading3'].leading = 16
    result['Heading3'].spaceBefore = 9
    result['Heading3'].spaceAfter = 6
    for name in ('Heading1', 'Heading2', 'Heading3'):
        result[name].keepWithNext = True
    result.add(
        ParagraphStyle(
            'TableBody',
            fontName='ReportBody',
            fontSize=8.4,
            leading=12.5,
            spaceAfter=0,
            wordWrap='CJK',
            splitLongWords=True,
        )
    )
    result.add(ParagraphStyle('TableCenter', parent=result['TableBody'], alignment=TA_CENTER))
    result.add(
        ParagraphStyle(
            'TableHeader',
            parent=result['TableBody'],
            fontName='ReportBold',
            textColor=colors.white,
            alignment=TA_CENTER,
        )
    )
    result.add(
        ParagraphStyle(
            'Caption', parent=result['Normal'], fontSize=9, leading=14, spaceBefore=6, spaceAfter=8
        )
    )
    return result


def markup(text):
    escaped = html.escape(text)
    return re.sub(
        r'\[([^\]]+)\]\((https?://[^)]+)\)',
        lambda match: '<link href="' + match[2] + '">' + match[1] + '</link>',
        escaped,
    )


def table_widths(headers, width):
    if len(headers) == 7 and headers[0] == '角色':
        weights = [0.14, 0.12, 0.12, 0.10, 0.24, 0.17, 0.11]
    elif headers[0] == '编号':
        weights = [0.13, 0.23, 0.47, 0.17]
    elif len(headers) == 2:
        weights = [0.24, 0.76]
    elif len(headers) == 3:
        weights = [0.24, 0.20, 0.56]
    elif len(headers) == 7:
        weights = [0.10, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15]
    elif len(headers) == 6:
        weights = [0.22, 0.16, 0.13, 0.16, 0.18, 0.15]
    elif len(headers) == 5:
        weights = [0.20, 0.22, 0.22, 0.18, 0.18]
    elif len(headers) == 4:
        weights = [0.25, 0.20, 0.20, 0.35]
    else:
        weights = [1 / len(headers)] * len(headers)
    return [width * w / sum(weights) for w in weights]


def make_table(raw, style, width):
    header, body = raw[0], raw[1:]
    data = [[Paragraph(html.escape(cell), style['TableHeader']) for cell in header]]
    for row in body:
        cells = []
        for i, cell in enumerate(row):
            numeric = bool(re.fullmatch(r'[\d+.,%/\[\] -]+', cell)) or cell in (
                'True',
                'False',
                '证据不足',
                '否',
                '是',
            )
            cell_style = style['TableCenter'] if numeric or i == 0 else style['TableBody']
            cells.append(Paragraph(html.escape(cell), cell_style))
        data.append(cells)
    table = LongTable(
        data,
        colWidths=table_widths(header, width),
        repeatRows=1,
        hAlign='LEFT',
        splitByRow=1,
        rowSplitRange=(2, -2) if len(data) > 4 else None,
        spaceBefore=3,
        spaceAfter=12,
    )
    rules = [
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#26364A')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#D9D9D9')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ]
    for index in range(1, len(data)):
        rules.append(
            (
                'BACKGROUND',
                (0, index),
                (-1, index),
                colors.HexColor('#F2F5F8') if index % 2 == 0 else colors.white,
            )
        )
    table.setStyle(TableStyle(rules))
    return table


def scatter(data, width):
    drawing = Drawing(width, 190)
    suites = [('classic', '经典团队'), ('standard', '标准自走棋'), ('half_hs', '半变身自走棋')]
    palette = {
        1: colors.HexColor('#264B70'),
        2: colors.HexColor('#288B87'),
        3: colors.HexColor('#B16D27'),
    }
    panel = width / 3
    for index, (suite, title) in enumerate(suites):
        x = index * panel + 29
        y = 35
        size = panel - 43
        drawing.add(
            String(
                index * panel + panel / 2,
                174,
                title,
                fontName='ReportBold',
                fontSize=9,
                textAnchor='middle',
            )
        )
        for tick in (0, 25, 50, 75, 100):
            xx = x + size * tick / 100
            yy = y + size * tick / 100
            drawing.add(
                Line(xx, y, xx, y + size, strokeColor=colors.HexColor('#E5E5E5'), strokeWidth=0.4)
            )
            drawing.add(
                Line(x, yy, x + size, yy, strokeColor=colors.HexColor('#E5E5E5'), strokeWidth=0.4)
            )
            drawing.add(
                String(
                    xx, y - 10, str(tick), fontName='ReportBody', fontSize=6.5, textAnchor='middle'
                )
            )
            drawing.add(
                String(
                    x - 5, yy - 2, str(tick), fontName='ReportBody', fontSize=6.5, textAnchor='end'
                )
            )
        drawing.add(
            Line(x, y, x + size, y + size, strokeColor=colors.HexColor('#999999'), strokeWidth=0.7)
        )
        selected = [
            r for r in data['all_paired']['rows'] if r['suite'] == suite and r['before'] is not None
        ]
        for row in selected:
            drawing.add(
                Circle(
                    x + size * row['before'] / 100,
                    y + size * row['after'] / 100,
                    1.8,
                    fillColor=palette[row['star']],
                    strokeColor=None,
                )
            )
        if not selected:
            drawing.add(
                String(
                    x + size / 2,
                    y + size / 2,
                    '等待完整共同块',
                    fontName='ReportBody',
                    fontSize=7,
                    textAnchor='middle',
                )
            )
        drawing.add(
            String(
                index * panel + panel / 2,
                8,
                '横轴 修复前   纵轴 修复后',
                fontName='ReportBody',
                fontSize=7,
                textAnchor='middle',
            )
        )
    return drawing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--markdown', type=Path, required=True)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    register_fonts()
    style = styles()
    data = json.loads(args.data.read_text(encoding='utf-8'))
    width = A4[0] - 36 * mm
    story = []
    lines = args.markdown.read_text(encoding='utf-8').splitlines()
    index = 0
    scatter_added = False
    while index < len(lines):
        line = lines[index].strip()
        if not line:
            index += 1
            continue
        if line.startswith('|'):
            rows = []
            while index < len(lines) and lines[index].strip().startswith('|'):
                row = lines[index].strip()
                if not re.fullmatch(r'[| :\-]+', row):
                    rows.append([cell.strip() for cell in row.strip('|').split('|')])
                index += 1
            if len(rows) > 1:
                story.append(make_table(rows, style, width))
            continue
        match = re.match(r'^(#{1,4})\s+(.+)$', line)
        if match:
            level, title = len(match[1]), match[2]
            if title.startswith('经典团队') and not scatter_added:
                story.append(Paragraph('图 1 全部共同完整块的归一值配对散点', style['Caption']))
                story.append(scatter(data, width))
                story.append(
                    Paragraph(
                        '对角线为前后相同值。自走棋蓝 青 棕分别表示一 二 三星。散点只展示点估计，可靠方向以变化区间判断。',
                        style['Caption'],
                    )
                )
                scatter_added = True
            if level == 3 and title.startswith(('经典团队', '标准自走棋', '半变身自走棋')):
                story.append(PageBreak())
            story.append(
                Paragraph(
                    html.escape(title), style['Title' if level == 1 else f'Heading{level - 1}']
                )
            )
            index += 1
            continue
        paragraph = [line]
        index += 1
        while (
            index < len(lines)
            and lines[index].strip()
            and not lines[index].lstrip().startswith(('#', '|'))
        ):
            paragraph.append(lines[index].strip())
            index += 1
        story.append(Paragraph(markup(' '.join(paragraph)), style['Normal']))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    document = SimpleDocTemplate(
        str(args.output),
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=17 * mm,
        bottomMargin=18 * mm,
        title='代码审查修复与强度评测裁决报告',
        author='Codex',
        subject='解决方案表与采用前后的配对模拟和强度归一值对比',
    )
    document.build(story, canvasmaker=NumberedCanvas)
    print(args.output)


if __name__ == '__main__':
    main()
