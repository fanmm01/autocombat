"""Build a readable, source-pinned RATING_V3 report without rerunning combat.

Run from any directory: python scripts/analysis/visualize_latest_balance.py
Requires matplotlib and numpy; output is under docs/balance-20261130/.
"""

from __future__ import annotations

import ast
import base64
from collections import Counter
import csv
from datetime import datetime
import hashlib
import html
import json
from pathlib import Path
from zoneinfo import ZoneInfo

import matplotlib

matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.colors import TwoSlopeNorm
import numpy as np


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'docs/balance-20261130'
NIGHT = 'archive/artifacts/rating-v3-targeted-20261129-night'
SOURCE_PATHS = {
    'scores': f'{NIGHT}/legacy-delivery/legacy-scores.csv',
    'legacy_report': f'{NIGHT}/legacy-delivery/legacy-report.md',
    'paired': f'{NIGHT}/paired-delivery/paired-comparison.json',
    'paired_report': f'{NIGHT}/paired-delivery/README.md',
    'v2_report': f'{NIGHT}/heuristic-v2/report.json',
    'v2_progress': f'{NIGHT}/heuristic-v2/progress.json',
    'targeted': 'archive/artifacts/rating-v3-legacy-targeted-Y8-Y12-Y11-20261130/summary.json',
    'y8': 'archive/artifacts/balance-y8-validate-20261130/validation.json',
    'decision': 'docs/平衡性调整方案_v3_20261130.md',
    'current_rule': 'backend/autochess/autochess_catalog.py',
}
MODES = {'classic': '经典团队', 'standard': '标准自走棋', 'half_hs': '半变身自走棋'}
PANELS = {'uniform': '通用', 'archetype': '阵容定位', 'anchor': '固定基准'}
BLUE, ORANGE, INK = '#137f8a', '#c6652b', '#253547'


def load_json(raw):
    return json.loads(raw.decode('utf-8-sig'))


def names_from_source():
    names = {}
    for p in (ROOT / 'backend/characters').glob('y*.py'):
        for node in ast.parse(p.read_text(encoding='utf-8-sig')).body:
            if isinstance(node, ast.Assign) and isinstance(node.value, ast.Dict):
                for k, v in zip(node.value.keys, node.value.values):
                    if isinstance(k, ast.Constant) and k.value == 'name' and isinstance(v, ast.Constant):
                        names[p.stem.upper()] = v.value
    return names


def configure_figures():
    for font in (Path('C:/Windows/Fonts/msyh.ttc'), Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')):
        if font.exists():
            font_manager.fontManager.addfont(str(font))
            plt.rcParams['font.family'] = font_manager.FontProperties(fname=str(font)).get_name()
            break
    plt.rcParams.update({'font.size': 10, 'axes.unicode_minus': False,
                         'text.color': INK, 'axes.labelcolor': INK,
                         'axes.spines.top': False, 'axes.spines.right': False,
                         'figure.facecolor': '#fbfcfe', 'axes.facecolor': '#fbfcfe',
                         'savefig.facecolor': '#fbfcfe'})


def save_fig(fig, name):
    fig.savefig(OUT / f'{name}.png', dpi=180, bbox_inches='tight')
    fig.savefig(OUT / f'{name}.svg', bbox_inches='tight')
    plt.close(fig)


def heatmap(rows, names):
    serials = [f'Y{i}' for i in range(1, 20)]
    columns = [(m, s) for m in ('standard', 'half_hs') for s in (1, 2, 3)]
    lookup = {(r['character'], r['mode'], r['star']): r for r in rows if r['panel'] == 'uniform'}
    fig, axes = plt.subplots(1, 2, figsize=(14, 10), layout='constrained')
    for ax, field, title in zip(axes, ('battle_score', 'recommendation_score'), ('战斗分 · 团队替换贡献', '综合分 · 战斗 70% + 静态费用 30%')):
        values = np.array([[lookup[c, m, s][field] for m, s in columns] for c in serials])
        im = ax.imshow(values, cmap='RdBu', norm=TwoSlopeNorm(vmin=35, vcenter=50, vmax=65), aspect='auto')
        for y, c in enumerate(serials):
            for x, (m, s) in enumerate(columns):
                ax.text(x, y, f'{values[y,x]:.1f}' + ('*' if (c, m, s) == ('Y8', 'half_hs', 1) else ''),
                        ha='center', va='center', color='white' if abs(values[y,x]-50)>9 else INK)
        ax.set_xticks(range(6), ['标准 1★', '标准 2★', '标准 3★', '半变身 1★', '半变身 2★', '半变身 3★'], rotation=30, ha='right')
        ax.set_yticks(range(19), [f'{c} {names.get(c, "")}' for c in serials])
        ax.axvline(2.5, color='white', lw=3)
        ax.set_title(title, pad=14)
    fig.colorbar(im, ax=axes, shrink=.65, label='分数（固定色标；50 为参考水平）')
    fig.suptitle('全池旧规则快照｜legacy · 通用视角', fontsize=18)
    fig.supxlabel('* Y8 半变身 1★ 38.43 是改动前总表分；新规则仅有独立同费验证，不能替换此格。\n色彩只描述点估计；全池区间仍宽，横向名次不构成调参裁决。', fontsize=11)
    save_fig(fig, 'overview')


def y8_figure(y8):
    fig, axes = plt.subplots(1, 2, figsize=(14, 5.8), layout='constrained', gridspec_kw={'width_ratios': [1, 1.25]})
    ax = axes[0]
    for y, arm, label, color in [(1, 'control', '旧规则', ORANGE), (0, 'feast1', '现行规则 feast1', BLUE)]:
        m = y8['metrics']['replace1'][arm]
        p, lo, hi = [50 + m[k] / 2 for k in ('mean', 'low', 'high')]
        ax.errorbar(p, y, xerr=[[p-lo], [hi-p]], fmt='o', color=color, capsize=5, ms=9)
        ax.text(p, y+.2, f'{p:.2f} [{lo:.2f}, {hi:.2f}]', ha='center', color=color)
    ax.axvline(50, color='#86939f', ls='--')
    ax.set(xlim=(35, 52), ylim=(-.5, 1.6), yticks=[0, 1], yticklabels=['现行规则', '旧规则'], xlabel='同费对照战斗分（50 = 同费对照）', title='半变身一星：40.16 → 42.71')
    ax.grid(axis='x', alpha=.15)
    ax.text(.02, .97, '配对提升 +2.55 分\n95% 区间 [+0.93, +4.17]\n11/12 场景改善', transform=ax.transAxes, va='top', fontsize=11)
    ax = axes[1]
    scene = sorted(y8['metrics']['replace1']['paired']['scene_means'].items(), key=lambda p:p[1])
    maps = {'autochess_citadel':'城堡', 'autochess_compact':'紧凑', 'autochess_standard':'标准', 'classic_open':'开阔'}
    labels = [f'{maps[k.split("/")[0]]} / {k.split("/")[1]}人' for k, _ in scene]
    vals = [v/2 for _, v in scene]
    ax.barh(labels, vals, color=[BLUE if v > 0 else '#b4bdc7' for v in vals], height=.65)
    for i, v in enumerate(vals):
        ax.text(v+.15, i, f'{v:+.2f}', va='center')
    ax.set(xlim=(0, max(vals)+2), xlabel='新规则 − 旧规则（战斗分）', title='12 个场景的配对提升（描述值）')
    ax.grid(axis='x', alpha=.15)
    fig.suptitle('Y8 最新补丁｜规则已合入，原验收两项仍未过线', fontsize=17)
    fig.supxlabel('864 配对组 · 8,640 场 · 逐项 95% 分层 Bootstrap 区间；与全池总榜的对照分布及区间方法不同。', fontsize=10)
    save_fig(fig, 'y8-update')


def evidence_figure(rows, targeted):
    fig, axes = plt.subplots(1, 2, figsize=(14, 5.8), layout='constrained')
    ax = axes[0]
    selected = [(m,s) for m,s in [('classic',1),('standard',1),('standard',2),('standard',3),('half_hs',1),('half_hs',2),('half_hs',3)]]
    widths = [np.median([r['battle_high']-r['battle_low'] for r in rows if r['panel']=='uniform' and (r['mode'],r['star'])==(m,s)]) for m,s in selected]
    ax.barh([f'{MODES[m]} {s}★' if m!='classic' else '经典团队（无星级）' for m,s in selected], widths, color='#8097aa')
    for i,v in enumerate(widths):
        ax.text(v+1,i,f'{v:.1f}',va='center')
    ax.invert_yaxis()
    ax.set(xlim=(0,115), xlabel='总表战斗分区间宽度中位数（分）', title='检查点覆盖充分，区间精度仍不足')
    ax = axes[1]
    items = []
    for entry in targeted['battle']['metrics']:
        k = entry['key']
        if k[0]=='Y11' and k[1]=='standard' and k[3]=='uniform':
            items.append((f'Y11 标准 {k[2]}★',entry['result']))
    ax.axvspan(-3,3,color='#e6ecef')
    ax.axvline(0,color='#a5b0ba',ls='--')
    for i,(label,m) in enumerate(items):
        p,lo,hi=[m[k]/2 for k in ('mean','low','high')]
        ax.errorbar(p,i,xerr=[[p-lo],[hi-p]],fmt='o',color=ORANGE,capsize=5)
        ax.text(hi+.18,i,f'{p:+.2f} [{lo:+.2f}, {hi:+.2f}]',va='center',fontsize=9)
    ax.set(yticks=range(len(items)),yticklabels=[x[0] for x in items],xlim=(-9,9),ylim=(-.8,len(items)-.1),xlabel='相对同费对照的战斗分差（分）',title='Y11：负向信号，保留复核')
    ax.invert_yaxis()
    fig.suptitle('证据该怎样读｜按点估计选目标，按配对区间作判断',fontsize=17)
    fig.supxlabel('右图为逐项 95% Bootstrap 区间；灰带为 ±3 战斗分。区间跨过 −3，尚不足以确认超过实用阈值的劣势。',fontsize=10)
    save_fig(fig, 'evidence')


def image_data(name):
    return 'data:image/png;base64,' + base64.b64encode((OUT/f'{name}.png').read_bytes()).decode()


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    # Read every input once, then pin its bytes and hash in the output manifest.
    captured_at=datetime.now(ZoneInfo('Asia/Singapore')).isoformat(timespec='seconds')
    raw = {k:(ROOT/p).read_bytes() for k,p in SOURCE_PATHS.items()}
    snapshots=OUT/'source-snapshots'
    snapshots.mkdir(exist_ok=True)
    snapshot_paths={k:f'source-snapshots/{k}{Path(p).suffix}' for k,p in SOURCE_PATHS.items()}
    for k,content in raw.items():
        (OUT/snapshot_paths[k]).write_bytes(content)
    rows = list(csv.DictReader(raw['scores'].decode('utf-8-sig').splitlines()))
    names = names_from_source()
    for r in rows:
        r['star'] = int(r['star'])
        for f in ('battle_score','battle_low','battle_high','recommendation_score','recommendation_low','recommendation_high','static_gold'):
            r[f] = float(r[f]) if r[f] else None
        r['name'] = names.get(r['character'],r['character'])
        r['formal'] = bool(r['original_checkpoint'])
    y8, targeted, paired = [load_json(raw[k]) for k in ('y8','targeted','paired')]
    v2, progress = [load_json(raw[k]) for k in ('v2_report','v2_progress')]
    assert len(rows)==402 and len({(r['panel'],r['mode'],r['star'],r['character']) for r in rows})==402
    assert Counter(r['formal'] for r in rows)=={True:172,False:230}
    assert sum(r['checkpoint'] is not None for r in paired['rows'])==383
    assert y8['groups']==864 and y8['bouts']==8640 and y8['passed'] is False
    rule=raw['current_rule'].decode('utf-8')
    assert "ruleset != 'half_hs' or feast_item != '蛋糕HP'" in rule
    assert '## 十二、正式合入决定' in raw['decision'].decode('utf-8')
    for r in rows:
        assert r['battle_low']<=r['battle_score']<=r['battle_high']
        if r['mode']!='classic':
            cost=r['static_gold']/3**(r['star']-1)
            assert abs(r['recommendation_score']-(.7*r['battle_score']+.3*(50-10*np.log2(cost/3))))<1e-8
    configure_figures()
    heatmap(rows,names)
    y8_figure(y8)
    evidence_figure(rows,targeted)
    now=datetime.now(ZoneInfo('Asia/Singapore')).isoformat(timespec='seconds')
    manifest={'generated_at_singapore':now,'captured_at_singapore':captured_at,'source_thread':'codex://threads/01a227ce-170b-7131-82a5-131702fe5720',
              'scope':'旧规则全池评分 + 已合入 Y8 补丁独立验证；不生成新全池评分',
              'sources':{k:{'path':p,'snapshot':snapshot_paths[k],'sha256':hashlib.sha256(raw[k]).hexdigest()} for k,p in SOURCE_PATHS.items()}}
    data={'manifest':manifest,'scores':rows,'y8_validation':y8,'targeted':targeted,
          'strategy_comparison':paired,'v2_report_totals':v2['totals'],'v2_progress':progress}
    (OUT/'data.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
    (OUT/'sources.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
    with (OUT/'scores-readable.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f);w.writerow(['视角','模式','星级','角色','姓名','战斗分','战斗下界','战斗上界','综合分','综合下界','综合上界','静态成型金币','证据','规则版本'])
        for r in rows:
            w.writerow([PANELS[r['panel']],MODES[r['mode']],r['star'] if r['mode']!='classic' else '不适用',r['character'],r['name'],*[r[k] for k in ('battle_score','battle_low','battle_high','recommendation_score','recommendation_low','recommendation_high','static_gold')],r['evidence'],'Y8 改动前冻结规则'])
    with (OUT/'strategy-paired-readable.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['视角','模式','星级','角色','姓名','同样本legacy分','同样本v2分','v2减legacy','差值下界','差值上界','共同检查点','判定','证据'])
        for r in paired['rows']:
            w.writerow([PANELS[r['panel']],MODES[r['suite']],r['star'] if r['suite']!='classic' else '不适用',r['serial'],names.get(r['serial'],r['serial']),r.get('legacy_score'),r.get('heuristic_v2_score'),r['change'],*r['change_ci'],r['checkpoint']+1 if r['checkpoint'] is not None else '未满足','待定','追加补测'])
    build_markdown(rows,y8,paired,progress,now)
    build_html(rows,y8,paired,progress,now)
    print(json.dumps({'output':str(OUT),'rows':len(rows),'formal':172,'supplementary':230,'paired_checkpoint':383,'files':sorted(p.name for p in OUT.iterdir())},ensure_ascii=False))


def build_markdown(rows,y8,paired,progress,now):
    def link(key):
        return '../../'+SOURCE_PATHS[key]
    lines=['# 最新平衡性测试：可读报告与可视化','',f'整理时间（新加坡）：{now}。来源会话：[找到平衡性测试侧边聊天](codex://threads/01a227ce-170b-7131-82a5-131702fe5720)。',
           '', '[打开交互报告](index.html) · [中文评分 CSV](scores-readable.csv) · [结构化数据](data.json) · [源文件哈希](sources.json)',
           '', '## 先读结论','',
           '**Y8 半变身一星已合入弱化恢复款待，存在改善，但尚未补平同费差距。** 总表生成后完成的独立验证给出同费对照战斗分 **40.16 → 42.71（+2.55）**，配对提升区间 **[+0.93, +4.17]**。11/12 场景改善，二星、三星在本套验证里的配对变化均为零。',
           '', '**总表仍是改动前快照。** 半变身一星的全池分 38.43 与更新后的同费分 42.71 使用不同对照，不能相减、替换或据此重排全池；其他角色在包含 Y8 的阵容中也可能受影响，当前没有补丁后的全池排名。',
           '', '**Y11 保留复核，Y12 维持半变身 5 费，经典模式暂不据此调数值。** Y11 标准二、三星的负向区间仍跨过实用阈值；Y12 降费提高出现次数，尚未确认胜绩收益。经典总表区间 0–100。',
           '', '## 版本与证据：按时间读','',
           '| 阶段 | 数据与规则 | 可以回答的问题 |', '| --- | --- | --- |',
           '| 11 月 29 日 23:03 legacy 总表 | 146,848 场；402 条评分；21/21 分组第一检查点 | 旧规则全池概况、后续复核目标 |',
           '| 11 月 30 日定向复核 | 3,840 战斗配对组、18,816 场；128 运营配对开局 | Y8 成长、Y11 同费差、Y12 费用 |',
           '| 11 月 30 日 10:56 Y8 独立验证 | 864 配对组、8,640 场；旧 control 对 feast1 | 补丁对 Y8 半变身的影响 |',
           '| 验证后用户明确要求合入 | 工作区默认采用 feast1；图鉴已更新 | 当前正式规则状态 |',
           '', '合入状态来自[调整方案第十二节]('+link('decision')+')与[当前规则源码]('+link('current_rule')+')。验证未通过的历史判定仍成立，随后合入是明确的产品决定。归档 control 指旧规则，此后工作区 control 指已包含新款待的默认规则。',
           '', '## 全池总览：颜色只代表点估计','', '![全池战斗分与综合分热图](overview.png)',
           '', '每格同属 legacy / uniform。50 分表示在对应参考分布中平均替换贡献为零，分数不是胜率。每个模式、星级单独建立基线；纵向选取候选，同角色跨星点估计之差不能当作升星收益。',
           '', '| 模式 | 星级 | 战斗分前三（点估计） | 战斗分末三（点估计） | 综合分第一 |', '| --- | --- | --- | --- | --- |']
    for mode,star in [('classic',1)]+[(m,s) for m in ('standard','half_hs') for s in (1,2,3)]:
        rs=sorted([r for r in rows if (r['panel'],r['mode'],r['star'])==('uniform',mode,star)],key=lambda r:-r['battle_score'])
        fmt=lambda r:f"{r['character']} {r['battle_score']:.2f}"
        best=max(rs,key=lambda r:r['recommendation_score'])
        lines.append(f"| {MODES[mode]} | {star if mode!='classic' else '无星级'} | {'、'.join(map(fmt,rs[:3]))} | {'、'.join(map(fmt,reversed(rs[-3:])))} | {best['character']} {best['recommendation_score']:.2f} |")
    lines+=['','## Y8：总表之后的改动','',
            '现行规则只对半变身一星解锁弱化恢复款待，每场一次，生命和魔力蛋糕各最多 3 份；进攻款待仍从二星解锁。标准与高星规则沿用原设定。',
            '', '![Y8 配对分数与场景提升](y8-update.png)',
            '', '| 独立验证指标 | 旧 control | 已合入 feast1 | 新减旧的配对差 |', '| --- | --- | --- | --- |']
    for key,label in [('replace1','一星同费差'),('upgrade','一升二增益减同费增益'),('replace2','二星同费差'),('replace3','三星同费差')]:
        fmt=lambda m:f"{m['mean']:+.2f} [{m['low']:+.2f}, {m['high']:+.2f}]"
        lines.append('| '+label+' | '+' | '.join(fmt(y8['metrics'][key][a]) for a in ('control','feast1','paired'))+' |')
    lines+=['','上表单位为**对局得分百分点**，区间为逐项 95% 分层 Bootstrap；换成战斗分时差值和区间端点都除以 2。对照战斗分为 `50 + 同费差 / 2`。',
            '', '| 同费对照口径 | 旧规则 | 当前规则 |', '| --- | ---: | ---: |',
            '| 一星战斗分 | 40.16 [37.73, 42.59] | 42.71 [40.28, 45.14] |',
            '| 按 2 费折算综合分 | 44.87 | 46.65 |',
            '', '以上综合分是同费对照分按费用公式换算的诊断值，未进入全池综合榜。旧战斗区间上界由原始未舍入值算得 42.5926，显示为 42.59；会话中的 42.60 是先舍入百分点再转换的结果，本报告统一先计算后舍入。',
            '', '**原验收未通过的两项：** 一星同费差区间 [-19.44, -9.72] 未进入 [-3, +3]；一升二相对同费增益区间上界 +20.60 未低于 +6。高星回归和场景同向要求通过。提升 +2.55 战斗分的区间跨 +3，因此不能声称已证明超过 v3 的实用提升阈值。',
            '', '完整验证信号小于短测：短测改善 +9.38 个百分点，独立验证为 +5.09。两批种子、样本量不同，应采用独立验证作为当前更新证据。',
            '', '## Y11、Y12 与下一轮重点','',
            '![区间宽度与 Y11 同费差](evidence.png)',
            '', '| 对象 | 关键结果 | 目前处理 |', '| --- | --- | --- |',
            '| Y11 标准二星 | 同费差 -6.25 [-11.57, -0.69] 对局得分百分点 | 复核，区间跨 -6 的实用界限 |',
            '| Y11 标准三星 | 同费差 -8.56 [-14.58, -2.55] 对局得分百分点 | 复核；无第二名 1 费刺客可做同定位对照 |',
            '| Y12 半变身降费 5→4 | 席均商店出现 1.07→2.28；二星成型 3.32%→5.66% | 维持 5 费；成型改善区间触及 0 |',
            '| Y12 战绩收益 | 买入且进前二席位均 23.63%；配对差 0.00 [-4.10, +4.30] 个百分点 | 尚未证实收益；两档均未观察到三星 |',
            '| Y17、Y10、Y7、Y19 | 当前主要是点估计偏低或模式分裂 | 观察名单，等待针对性配对证据 |',
            '', 'Y12 的 23.63% 分母是所有席位，不能写成“买入者中 23.63% 进前二”。条件化买家名次与首次成型回合涉及买家构成变化，未用作主要费用裁决。',
            '', '## 策略 v2 评测状态','',
            f"策略配对报告快照为 **{paired['snapshot_at_singapore']}**：heuristic-v2 成稿累计 95,644 场，20/21 分组达到第一检查点；共同检查点 383/402 条（通用视角 115/134）。半变身三星通用视角还缺 2,305 个任务组。已覆盖条目均无法按 ±3 战斗分判定提升、下降或容差内。",
            '', f"更晚的续跑进度文件记录 {progress['groups']:,} 组、{progress['bouts']:,} 场，但 report.json 与 scores.csv 尚未同步成稿。报告保留这一差异，不把进度数当作已完成评分；也不据此判断进程现在是否仍在运行。调度曾发生一次 BrokenProcessPool；已成稿对局报告 failed_groups=0，两者统计层级不同。",
            '', '[下载全部 402 条策略配对结果（中文 CSV）](strategy-paired-readable.csv)。其中 19 条未满足共同检查点，保留探索标签。与 legacy 总表相比，配对 CSV 的两臂分数来自相同配对样本，不能用总表分数替代。',
            '', '## 分数与证据的阅读规则','',
            '- 战斗分 `P = 50 + 50 × E(Δ)`。差 3 分等于差 6 个对局得分百分点。',
            '- 综合分 `F = 0.7P + 0.3K`，`K = clip(50 − 10log₂(C/Cref), 0, 100)`。它考虑静态成型费用，运营成型率需另测。',
            '- 通用、定位、固定基准使用不同参照；固定模式、星级和视角后再排序。经典覆盖团队赛，表中星级 1 仅是占位。',
            '- 402 条评分中 172 条为原预算正式区间、230 条为追加补测。21/21 检查点表示场景覆盖，不表示精度充分。',
            '- 全池区间很宽；原预算正式区间里，按一方下界超出另一方上界 3 分的保守标准，角色对数为 0。此结论不代表所有角色等强。',
            '- 榜单用于选目标；版本变化、升星收益用同背景配对差；总表正式区间与定向逐项 Bootstrap 区间分别标识。',
            '', '## 来源与复现','',
            '[评分原表]('+link('scores')+') · [Y8 验证 JSON]('+link('y8')+') · [定向复核 JSON]('+link('targeted')+') · [策略比较]('+link('paired_report')+') · [读表交接](../RATING_V3_HANDOFF.md)',
            '', '复现：`python scripts/analysis/visualize_latest_balance.py`。输出包括独立 HTML、可读 CSV、PNG/SVG 图、JSON 数据与源文件 SHA-256；`source-snapshots/` 保存本次读取的精确字节，避免续跑进度变化后无法溯源。脚本读取已有结果，不重跑战斗，不改原始评分或游戏规则。角色姓名取当前目录，分数及费用取冻结评分表。','']
    (OUT/'README.md').write_text('\n'.join(lines),encoding='utf-8')


def build_html(rows,y8,paired,progress,now):
    template = '''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>最新平衡性测试 · 2026-11-30</title>
<style>
:root{color-scheme:light;--ink:#253547;--muted:#53677b;--teal:#137f8a;--line:#d9e2e9}*{box-sizing:border-box}body{margin:0;background:#f2f5f8;color:var(--ink);font:16px/1.65 "Microsoft YaHei",system-ui,sans-serif}main{max-width:1260px;margin:auto;padding:36px 28px 70px}h1{font-size:34px;margin:6px 0 10px}h2{font-size:23px;margin:0 0 14px}p{margin:10px 0}.eyebrow{color:var(--teal);letter-spacing:2px;font-size:13px;font-weight:700}.muted,small{color:var(--muted)}.lead{max-width:950px;font-size:18px}.notice{background:#fff6e8;border-left:4px solid #c6652b;padding:16px 20px;margin:22px 0}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:24px 0}.stat{padding:16px 20px;border:1px solid var(--line);border-radius:10px;background:white}.stat strong{display:block;font-size:28px}.stat span{font-size:14px;color:var(--muted)}section{background:white;border:1px solid var(--line);border-radius:12px;margin:22px 0;padding:24px}figure{margin:18px 0}figure img{width:100%;height:auto}figcaption{font-size:14px;color:var(--muted)}a{color:var(--teal)}nav{display:flex;gap:18px;flex-wrap:wrap;margin:22px 0}.controls{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}label{font-size:14px}select,input{display:block;margin-top:4px;font:inherit;padding:8px;border:1px solid #a7b8c5;border-radius:6px;background:white;color:var(--ink)}input{width:170px}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;white-space:nowrap;border-bottom:1px solid var(--line);padding:10px 12px}th{background:#f6f8fa}td.num{text-align:right;font-variant-numeric:tabular-nums}.y8 td{background:#fff5e5}.scorebar{width:260px;display:block}.badge{display:inline-block;font-size:13px;border:1px solid #b4c4ce;padding:2px 7px;border-radius:4px}.timeline{border-left:2px solid #b2ccd1;padding-left:20px}.timeline p{margin:14px 0}.twocol{display:grid;grid-template-columns:1fr 1fr;gap:22px}.twocol>div{min-width:0}summary{cursor:pointer;color:var(--teal);padding:8px 0}footer{font-size:13px;color:var(--muted)}@media(max-width:700px){main{padding:20px 12px}section{padding:16px}h1{font-size:27px}.stats,.twocol{grid-template-columns:1fr}.controls>*{flex:1;min-width:130px}select,input{width:100%}}
</style></head><body><main>
<div class="eyebrow">RATING_V3 / 数据阅读报告</div><h1>最新平衡性测试</h1>
<p class="lead">Y8 半变身一星已增强；同费对照战斗分从 <strong>40.16 升至 42.71</strong>。全池总表仍反映旧规则，当前没有补丁后的全池排名。</p>
<p class="muted">整理：__NOW__（新加坡） · legacy 冻结规则总表 + Y8 独立验证 + 策略补测状态</p>
<nav><a href="#y8">Y8 最新改动</a><a href="#overview">全池总览</a><a href="#scores">逐角色评分</a><a href="#decisions">调参判断</a><a href="#methods">口径与来源</a><a href="README.md">完整文字版</a><a href="scores-readable.csv" download>下载评分 CSV</a></nav>
<div class="stats"><div class="stat"><strong>146,848</strong><span>legacy 总表对局 · 402 条评分 · 旧规则</span></div><div class="stat"><strong>+2.55 分</strong><span>Y8 一星配对提升 · 95% CI [+0.93, +4.17]</span></div><div class="stat"><strong>11 / 12</strong><span>Y8 改善场景 · 原验收仍有两项未通过</span></div></div>
<div class="notice"><strong>先分清两个分数：</strong>旧总表的 Y8 半变身一星 <strong>38.43</strong> 是全池参考分；新规则的 <strong>42.71</strong> 是独立同费对照分。对照分布不同，不能直接相减或把 42.71 填回总榜。</div>
<section id="y8"><h2>Y8：改善已经合入，距离目标仍有缺口</h2>
<div class="timeline"><p><strong>总表：</strong>旧一星禁用两项款待。</p><p><strong>独立验证：</strong>864 配对组、8,640 场，feast1 改善一星表现，但一星同费差与一升二成长未达到原验收门槛。</p><p><strong>随后合入：</strong>用户明确要求采用 feast1，现行半变身一星默认获得弱化恢复款待，每场一次，生命和魔力蛋糕各最多 3 份；进攻款待二星解锁。</p></div>
<figure><img src="__Y8_IMG__" alt="Y8 同费对照分旧规则40.16、新规则42.71，以及12场景提升"><figcaption>逐项 95% Bootstrap 区间。原验收失败的历史结果与随后合入决定同时保留；二星、三星在本验证中的配对差均为 0。</figcaption></figure>
<div class="scroll"><table><thead><tr><th>验证指标</th><th>旧 control</th><th>已合入 feast1</th><th>新减旧配对差</th></tr></thead><tbody>__Y8_ROWS__</tbody></table></div>
<p class="muted">表格单位为对局得分百分点；差值除以 2 即战斗分差。一星同费差目标为区间进入 [-3,+3]，一升二相对同费增益差目标为区间上限 ≤ +6；两项均未达到。当前规则的同费综合诊断分按 2 费折算为 46.65，未计入全池综合榜。</p>
</section>
<section id="overview"><h2>旧规则全池：模式与星级改变表现</h2><p>热图展示通用视角的点估计。战斗分衡量替换贡献；综合分额外计入静态费用。色彩用于看分布，显著性由配对区间判断。</p><figure><img src="__OVERVIEW_IMG__" alt="19角色标准和半变身各三星级的战斗分及综合分热图"><figcaption>50 = 对应参考分布的平均水平。不同模式、星级单独建立基线，跨星分数相减不能估计升星收益。星号标明 Y8 半变身一星的旧分。</figcaption></figure></section>
<section id="scores"><h2>逐角色评分与区间</h2><p>全部 402 条评分保留旧规则标签。条形采用固定 0–100 刻度，细线为区间，圆点为估计值；按当前分数排序。</p>
<div class="controls"><label>视角<select id="panel"><option value="uniform">通用 uniform</option><option value="archetype">阵容定位 archetype</option><option value="anchor">固定基准 anchor</option></select></label><label>模式<select id="mode"><option value="half_hs">半变身自走棋</option><option value="standard">标准自走棋</option><option value="classic">经典团队</option></select></label><label>星级<select id="star"><option value="1">1★</option><option value="2">2★</option><option value="3">3★</option></select></label><label>分数<select id="metric"><option value="battle">战斗分</option><option value="recommendation">综合分</option></select></label><label>角色<input id="search" placeholder="序号或姓名" type="search"></label></div>
<p id="selection" class="muted" aria-live="polite"></p><div class="scroll"><table><thead><tr><th>点估计名次</th><th>角色</th><th>静态成型金币</th><th>分数与区间</th><th>0–100 分</th><th>证据</th></tr></thead><tbody id="score-rows"></tbody></table></div><noscript><p>启用 JavaScript 以筛选评分；全部数值亦见评分 CSV。</p></noscript>
<p class="muted">172 条原预算正式区间、230 条追加补测；检查点覆盖不等于区间足够窄。Y8 改动不会自动刷新这里的分数。</p></section>
<section id="decisions"><h2>调参判断：Y11 复核，Y12 暂留 5 费</h2><figure><img src="__EVIDENCE_IMG__" alt="全池区间宽度与Y11标准各星级同费差区间"></figure>
<div class="twocol"><div><h3>Y11 标准二、三星</h3><p>同费差分别为 -6.25、-8.56 个对局得分百分点；区间虽偏负，仍跨过 -6 的实用界限。没有第二名 1 费刺客可作同定位对照，继续复核。</p></div><div><h3>Y12 半变身降费 5→4</h3><p>128 配对开局：二星成型 3.32%→5.66%，商店出现 1.07→2.28 次；买入且进前二的席位占比均为 23.63%。尚未确认战绩收益，维持 5 费。</p></div></div>
<p>Y17、Y10、Y7、Y19 保留观察。经典区间为 0–100，本轮不据此作数值裁决。</p>
<h3>heuristic-v2：成稿覆盖 20/21 分组</h3><p>策略配对成稿快照为 __PAIR_TIME__（新加坡）。v2 报告累计 95,644 场，共同检查点 383/402 条，已覆盖条目均无法按 ±3 战斗分裁决。半变身三星通用视角缺 2,305 组。更晚的续跑进度记录 __V2_BOUTS__ 场，但尚未进入新的总表，本报告未把进度当成评分完成。</p>
<p><a href="strategy-paired-readable.csv" download>下载全部 402 条策略配对结果（中文 CSV）</a>。下表为通用视角的描述性变化范围；变化最大也不等于统计上可裁决。</p><div class="scroll"><table><thead><tr><th>分组</th><th>点估计最小变化 [差值区间]</th><th>点估计最大变化 [差值区间]</th><th>共同检查点</th></tr></thead><tbody>__PAIR_ROWS__</tbody></table></div><p class="muted">单位：战斗分。每个角色的两臂分数来自相同配对样本。未达检查点的组仅作探索。</p></section>
<section id="methods"><h2>口径与来源</h2><p>战斗分 P = 50 + 50 × 平均替换贡献。综合分 F = 0.7P + 0.3K，费用分 K = clip(50 − 10log₂(C/Cref),0,100)。经典没有费用项。</p><p>总表的正式区间使用预定检查点与有界区间方法，定向复核使用逐项 95% 分层 Bootstrap。实用阈值 ±3 战斗分等于 ±6 对局得分百分点。置信区间跨零与跨实用阈值是两个判断。</p>
<details><summary>查看源文件与完整数据</summary><p><a href="../../__SCORES__">legacy 评分原表</a> · <a href="../../__Y8_SOURCE__">Y8 验证明细</a> · <a href="../../__DECISION__">验证后合入决定（第十二节）</a> · <a href="../../__PAIR__">策略配对报告</a></p><p><a href="data.json">本报告结构化数据</a> · <a href="sources.json">源文件 SHA-256</a> · <a href="../RATING_V3_HANDOFF.md">读表交接指南</a></p></details></section>
<footer>报告独立离线可读，不请求外部服务。原始评分和游戏规则保持原样。PNG/SVG 图可单独导出分享。</footer>
</main><script id="balance-data" type="application/json">__DATA__</script><script>
const rows=JSON.parse(document.getElementById('balance-data').textContent);
const get=id=>document.getElementById(id);
const controls=['panel','mode','star','metric','search'];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function render(){
 const panel=get('panel').value,mode=get('mode').value,metric=get('metric').value;
 get('star').disabled=mode==='classic';
 const star=mode==='classic'?1:Number(get('star').value),q=get('search').value.trim().toLowerCase();
 const field=metric+'_score',low=metric+'_low',high=metric+'_high';
 const selected=rows.filter(r=>r.panel===panel&&r.mode===mode&&r.star===star).sort((a,b)=>b[field]-a[field]);
 const visible=selected.map((r,i)=>({...r,rank:i+1})).filter(r=>(r.character+' '+r.name).toLowerCase().includes(q));
 get('selection').textContent=`旧规则快照 · ${visible.length}/${selected.length} 个角色 · ${mode==='classic'?'经典团队无星级；星级字段仅为占位':'Y8 更新后的同费分请看上方独立验证'} · 50 为参考水平`;
 get('score-rows').innerHTML=visible.length?visible.map(r=>{
  const p=r[field],lo=r[low],hi=r[high],warning=r.character==='Y8'&&mode==='half_hs'&&star===1;
  const color=warning?'#c6652b':'#137f8a';
  return `<tr class="${warning?'y8':''}"><td class="num">${r.rank}</td><td>${esc(r.character)} ${esc(r.name)}${warning?' <span class="badge">改动前</span>':''}</td><td class="num">${r.static_gold===null?'—':r.static_gold.toFixed(0)}</td><td class="num">${p.toFixed(2)} [${lo.toFixed(2)}, ${hi.toFixed(2)}]</td><td><svg class="scorebar" viewBox="0 0 260 28" role="img" aria-label="${p.toFixed(2)}分，区间${lo.toFixed(2)}到${hi.toFixed(2)}"><line x1="5" y1="14" x2="255" y2="14" stroke="#e2e8ed"/><line x1="130" y1="3" x2="130" y2="25" stroke="#a3b1bd" stroke-dasharray="3 3"/><line x1="${5+lo*2.5}" y1="14" x2="${5+hi*2.5}" y2="14" stroke="${color}" stroke-width="3"/><circle cx="${5+p*2.5}" cy="14" r="5" fill="${color}"/></svg></td><td>${r.formal?'原预算正式区间':'追加补测'}</td></tr>`;
 }).join(''):'<tr><td colspan="6">未找到匹配角色。</td></tr>';
}
controls.forEach(id=>get(id).addEventListener(id==='search'?'input':'change',render));
render();
</script></body></html>'''
    def metric_cell(m):
        return f"{m['mean']:+.2f} [{m['low']:+.2f}, {m['high']:+.2f}]"
    trs=[]
    for k,label in [('replace1','一星同费差'),('upgrade','一升二增益减同费增益'),('replace2','二星同费差'),('replace3','三星同费差')]:
        trs.append('<tr><td>'+label+'</td>'+''.join('<td class="num">'+metric_cell(y8['metrics'][k][a])+'</td>' for a in ('control','feast1','paired'))+'</tr>')
    replacements={'__NOW__':html.escape(now),'__Y8_ROWS__':''.join(trs),'__DATA__':json.dumps(rows,ensure_ascii=False).replace('<','\\u003c'),
                  '__SCORES__':SOURCE_PATHS['scores'],'__Y8_SOURCE__':SOURCE_PATHS['y8'],'__DECISION__':SOURCE_PATHS['decision'],
                  '__PAIR__':SOURCE_PATHS['paired_report'],'__Y8_IMG__':image_data('y8-update'),
                  '__OVERVIEW_IMG__':image_data('overview'),'__EVIDENCE_IMG__':image_data('evidence')}
    pair_trs=[]
    for mode,star in [('classic',1)]+[(m,s) for m in ('standard','half_hs') for s in (1,2,3)]:
        rs=[r for r in paired['rows'] if (r['panel'],r['suite'],r['star'])==('uniform',mode,star)]
        fmt=lambda r:f"{r['serial']} {r['change']:+.2f} [{r['change_ci'][0]:+.2f}, {r['change_ci'][1]:+.2f}]"
        group=MODES[mode]+(f' {star}★' if mode!='classic' else '')
        count=sum(r['checkpoint'] is not None for r in rs)
        pair_trs.append(f'<tr><td>{group}</td><td>{fmt(min(rs,key=lambda r:r["change"]))}</td><td>{fmt(max(rs,key=lambda r:r["change"]))}</td><td>{count}/{len(rs)}'+('（探索）' if count<len(rs) else '（待定）')+'</td></tr>')
    replacements.update({'__PAIR_ROWS__':''.join(pair_trs),'__PAIR_TIME__':html.escape(paired['snapshot_at_singapore']), '__V2_BOUTS__':f'{progress["bouts"]:,}'})
    for key,value in replacements.items():
        template=template.replace(key,value)
    assert '__DATA__' not in template
    (OUT/'index.html').write_text(template,encoding='utf-8')


if __name__=='__main__':
    main()
