#!/usr/bin/env python3
"""聚合多次 ``autochess_power_rating.py`` 独立运行的结果。

用法：
  python scripts/analysis/aggregate_autochess_balance.py \
      --standard-dir archive/.../standard \
      --half-hs-dir archive/.../half_hs \
      --out-md docs/自走棋双模式平衡表.md \
      --out-json archive/.../aggregate.json

输入目录中的 ``seed_*.json`` 由 ``autochess_power_rating.py --out-json`` 生成。
输出多次运行的均值、样本标准差、95% 置信区间、名次区间与跨模式配对差异。
"""

import argparse
import datetime
import glob
import json
import math
import os
import statistics
import sys

FORMATS = ('standard', 'half_hs')
STARS = (1, 2, 3)
T_CRIT = {
    1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365,
    8: 2.306, 9: 2.262, 10: 2.228, 11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145,
    15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086, 21: 2.080,
    22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060, 26: 2.056, 27: 2.052, 28: 2.048,
    29: 2.045, 30: 2.042,
}


def t_crit(n):
    df = max(1, n - 1)
    return T_CRIT.get(df, 1.960)


def load_runs(directory):
    files = sorted(glob.glob(os.path.join(directory, 'seed_*.json')))
    if not files:
        raise SystemExit(f'no seed_*.json under {directory}')
    runs = []
    for path in files:
        with open(path, encoding='utf-8') as handle:
            run = json.load(handle)
        run['_path'] = path
        runs.append(run)
    return runs


def summarize(values):
    n = len(values)
    mean = sum(values) / n
    if n > 1:
        sd = statistics.stdev(values)
    else:
        sd = 0.0
    half = t_crit(n) * sd / math.sqrt(n) if n > 1 else 0.0
    return {
        'n': n,
        'mean': mean,
        'sd': sd,
        'ci_low': mean - half,
        'ci_high': mean + half,
        'min': min(values),
        'max': max(values),
        'values': list(values),
    }


def aggregate_ruleset(runs):
    by_key = {}
    ranks = {}
    for run in runs:
        for rank, row in enumerate(run['rows'], 1):
            key = (row['serial'], row['star'])
            by_key.setdefault(key, []).append(row)
            ranks.setdefault(key, []).append(rank)

    keys = sorted(by_key, key=lambda item: (int(item[0][1:]), item[1]))
    rows = []
    for key in keys:
        entries = by_key[key]
        serial, star = key
        first = entries[0]
        row = {
            'serial': serial,
            'name': first['name'],
            'star': star,
            'cost': first['cost'],
            'gold': first['gold'],
            'role': first['role'],
            'traits': first['traits'],
        }
        for field in ('power', 'bt_pct', 'mix_wr_pct', 'peer_wr_pct', 'avg_dmg', 'avg_heal'):
            values = [float(entry[field]) for entry in entries]
            row[field] = summarize(values)
        row['rank'] = summarize([float(value) for value in ranks[key]])
        row['rank_min'] = min(ranks[key])
        row['rank_max'] = max(ranks[key])
        rows.append(row)
    rows.sort(key=lambda item: (-item['power']['mean'], int(item['serial'][1:]), item['star']))

    unit_map = {}
    for run in runs:
        for rank, unit in enumerate(run['unit_summaries'], 1):
            unit_map.setdefault(unit['serial'], []).append((rank, unit))
    units = []
    for serial, entries in unit_map.items():
        first = entries[0][1]
        unit = {
            'serial': serial,
            'name': first['name'],
            'cost': first['cost'],
            'role': first['role'],
            'traits': first['traits'],
            'rank': summarize([float(rank) for rank, _ in entries]),
            'rank_min': min(rank for rank, _ in entries),
            'rank_max': max(rank for rank, _ in entries),
        }
        for field in ('avg_power', 'avg_dmg', 'avg_heal'):
            unit[field] = summarize([float(entry[field]) for _, entry in entries])
        for star in STARS:
            unit[f'star{star}'] = next(
                row for row in rows if row['serial'] == serial and row['star'] == star
            )
        units.append(unit)
    units.sort(key=lambda item: (-item['avg_power']['mean'], int(item['serial'][1:])))

    # 费用档均值
    cost_rows = []
    costs = sorted({row['cost'] for row in rows})
    for cost in costs:
        tier = [row for row in rows if row['cost'] == cost]
        n_units = len({row['serial'] for row in tier})
        entry = {'cost': cost, 'units': n_units}
        for star in STARS:
            values = [row['power']['mean'] for row in tier if row['star'] == star]
            entry[f'star{star}'] = summarize(values) if values else None
        per_run_totals = []
        for run in runs:
            run_rows = [row for row in run['rows'] if row['cost'] == cost]
            if run_rows:
                per_run_totals.append(sum(row['power'] for row in run_rows) / len(run_rows))
        entry['total'] = summarize(per_run_totals)
        cost_rows.append(entry)

    # 跨运行统计
    sample = {
        'runs': len(runs),
        'seeds': [run.get('seed') for run in runs],
        'bouts': [run.get('total_bouts') for run in runs],
        'mix_bouts': runs[0].get('mix_bouts'),
        'peer_bouts_per_star': runs[0].get('peer_bouts_per_star'),
        'avg_rounds': summarize([float(run.get('avg_rounds', 0)) for run in runs]),
        'timeout_rate_pct': summarize([float(run.get('timeout_rate_pct', 0)) for run in runs]),
    }
    five_cost = aggregate_five_cost(runs)
    return {
        'ruleset': runs[0].get('ruleset'),
        'rows': rows,
        'units': units,
        'cost_rows': cost_rows,
        'sample': sample,
        'five_cost': five_cost,
    }


def aggregate_five_cost(runs):
    per_serial = {}
    leave_out = {}
    for run in runs:
        five = run.get('five_cost')
        if not five:
            continue
        for row in five['ranking']:
            entry = per_serial.setdefault(row['serial'], {'name': row['name'], 'score': [], 'tiers': {1: [], 2: [], 3: []}})
            entry['score'].append(row['score'])
            for star, value in zip(STARS, row['tiers']):
                entry['tiers'][star].append(value)
        for preset, ranking in five.get('leave_one_arena_out', {}).items():
            for rank, row in enumerate(ranking, 1):
                leave_out.setdefault(row['serial'], {}).setdefault(preset, []).append(rank)
    if not per_serial:
        return None
    ranking = []
    for serial, entry in per_serial.items():
        ranking.append({
            'serial': serial,
            'name': entry['name'],
            'score': summarize(entry['score']),
            'tiers': {star: summarize(values) for star, values in entry['tiers'].items()},
            'leave_out_rank': {
                preset: summarize(values) for preset, values in leave_out.get(serial, {}).items()
            },
        })
    ranking.sort(key=lambda item: (-item['score']['mean'], int(item['serial'][1:])))
    return {'ranking': ranking}


def find_unit(aggregate, serial):
    return next(unit for unit in aggregate['units'] if unit['serial'] == serial)


def _pct(value):
    return f'{value:.1f}%'


def _pm(summary, digits=1):
    half = (summary['ci_high'] - summary['ci_low']) / 2.0
    return f'{summary["mean"]:.{digits}f}±{half:.{digits}f}'


def _rank_range(unit):
    return f'{unit["rank"]["mean"]:.1f}（{unit["rank_min"]}–{unit["rank_max"]}）'


def balance_flags(aggregate):
    """基于均值与运行间波动给出可执行的失衡标记。"""
    flags = []
    units = aggregate['units']
    for unit in units:
        tier = [candidate for candidate in units if candidate['cost'] == unit['cost']]
        if len(tier) < 2:
            continue
        tier_mean = sum(candidate['avg_power']['mean'] for candidate in tier) / len(tier)
        # 同费档内相对偏差
        deviation = unit['avg_power']['mean'] - tier_mean
        spread = statistics.pstdev([candidate['avg_power']['mean'] for candidate in tier]) or 1.0
        z = deviation / spread
        if abs(deviation) >= 5.0 and abs(z) >= 1.5:
            flags.append({
                'serial': unit['serial'],
                'name': unit['name'],
                'cost': unit['cost'],
                'kind': '同费超模' if deviation > 0 else '同费偏弱',
                'value': f'三星均强 {unit["avg_power"]["mean"]:.1f}，同费均值 {tier_mean:.1f}，偏差 {deviation:+.1f}',
            })
        # 星级成长
        gain_12 = unit['star2']['power']['mean'] - unit['star1']['power']['mean']
        gain_23 = unit['star3']['power']['mean'] - unit['star2']['power']['mean']
        if gain_23 < 2.0 or gain_12 < 2.0:
            flags.append({
                'serial': unit['serial'],
                'name': unit['name'],
                'cost': unit['cost'],
                'kind': '星级成长不足',
                'value': f'1→2 {gain_12:+.1f}，2→3 {gain_23:+.1f}',
            })
    # 运行间噪声
    sds = [unit['avg_power']['sd'] for unit in units]
    med_sd = statistics.median(sds) if sds else 0.0
    return {'items': flags, 'median_run_sd': med_sd, 'max_run_sd': max(sds) if sds else 0.0}


def render_ruleset_markdown(aggregate, title, five_cost=False):
    lines = []
    sample = aggregate['sample']
    lines.extend([
        f'## {title}',
        '',
        f'- 独立运行：**{sample["runs"]}** 次；种子：`{sample["seeds"]}`',
        f'- 单次样本：混星 {sample["mix_bouts"]} 场 + 同星 {sample["peer_bouts_per_star"]}×3 场 = '
        f'{int(sample["bouts"][0]) if sample["bouts"] else 0} 场；'
        f'总样本：**{sum(int(value) for value in sample["bouts"] if value)}** 场',
        f'- 场均回合 {sample["avg_rounds"]["mean"]:.2f}；超时率 {sample["timeout_rate_pct"]["mean"]:.2f}%',
        '',
    ])
    # 总表
    lines.extend([
        '| 排名 | 棋子 | 费 | 定位 | 1★ 强度 | 2★ 强度 | 3★ 强度 | 三星均强 (95%CI) | 场均伤害 | 场均治疗 | 名次区间 |',
        '|---:|---|---:|---|---:|---:|---:|---:|---:|---:|---|',
    ])
    for rank, unit in enumerate(aggregate['units'], 1):
        stars = ' | '.join(_pm(unit[f'star{star}']['power']) for star in STARS)
        lines.append(
            f'| {rank} | {unit["serial"]} {unit["name"]} | {unit["cost"]}G | {unit["role"]} | '
            f'{stars} | **{_pm(unit["avg_power"])}** | {unit["avg_dmg"]["mean"]:.1f} | '
            f'{unit["avg_heal"]["mean"]:.1f} | {_rank_range(unit)} |'
        )
    lines.append('')

    # 费用档
    lines.extend([
        '| 费用 | 棋子数 | 1★ 均强 | 2★ 均强 | 3★ 均强 | 三星总均强 |',
        '|---:|---:|---:|---:|---:|---:|',
    ])
    for entry in aggregate['cost_rows']:
        stars = ' | '.join(f'{entry[f"star{star}"]["mean"]:.1f}' for star in STARS)
        lines.append(
            f'| {entry["cost"]}费 | {entry["units"]} | {stars} | '
            f'**{entry["total"]["mean"]:.1f}** |'
        )
    lines.append('')

    # 星级成长
    lines.extend([
        '| 棋子 | 1★→2★ 增幅 | 2★→3★ 增幅 | 总增幅 |',
        '|---|---:|---:|---:|',
    ])
    for unit in aggregate['units']:
        p1, p2, p3 = (unit[f'star{star}']['power']['mean'] for star in STARS)
        lines.append(f'| {unit["serial"]} {unit["name"]} | {p2 - p1:+.1f} | {p3 - p2:+.1f} | {p3 - p1:+.1f} |')
    lines.append('')

    # 完整分档榜
    lines.extend([
        '### 分棋子 × 星级完整强度榜',
        '',
        '| 排名 | 棋子 | 星级 | 费 | 综合强度 (95%CI) | BT 基线 | 混星胜率 | 同星胜率 | 名次区间 |',
        '|---:|---|---:|---:|---:|---:|---:|---:|---|',
    ])
    for rank, row in enumerate(aggregate['rows'], 1):
        lines.append(
            f'| {rank} | {row["serial"]} {row["name"]} | {row["star"]}★ | {row["cost"]}G | '
            f'{_pm(row["power"])} | {row["bt_pct"]["mean"]:.1f}% | '
            f'{row["mix_wr_pct"]["mean"]:.1f}% | {row["peer_wr_pct"]["mean"]:.1f}% | '
            f'{row["rank_min"]}–{row["rank_max"]} |'
        )
    lines.append('')

    if five_cost and aggregate.get('five_cost'):
        five = aggregate['five_cost']
        top = five['ranking']
        recommended = '、'.join(f'{row["name"]}({row["serial"]})' for row in top[:2])
        lines.extend([
            '### 半变身五费候选（跨 10 次平均）',
            '',
            f'推荐 **{recommended}**。权重：1★ 45% / 2★ 45% / 3★ 10%。',
            '',
            '| 棋子 | 1★ | 2★ | 3★ | 加权分 (95%CI) | 去掉标准盘名次 | 去掉近战盘名次 | 去掉要塞盘名次 |',
            '|---|---:|---:|---:|---:|---:|---:|---:|',
        ])
        for row in top:
            tiers = ' | '.join(f'{row["tiers"][star]["mean"]:.2f}' for star in STARS)
            loo = []
            for preset in ('autochess_standard', 'autochess_compact', 'autochess_citadel'):
                entry = row['leave_out_rank'].get(preset)
                loo.append(f'{entry["mean"]:.1f}' if entry else '—')
            lines.append(
                f'| {row["serial"]} {row["name"]} | {tiers} | '
                f'{_pm(row["score"], 2)} | ' + ' | '.join(loo) + ' |'
            )
        lines.append('')
    return '\n'.join(lines)


def render_cross_mode(standard, half_hs):
    lines = [
        '## 双模式逐棋子对比（同种子配对）',
        '',
        '| 棋子 | 标准费用 | 标准三星均强 | 半变身费用 | 半变身三星均强 | 配对差 (半变身−标准) | 标准名次 | 半变身名次 |',
        '|---|---:|---:|---:|---:|---:|---:|---:|',
    ]
    standard_units = {unit['serial']: unit for unit in standard['units']}
    half_units = {unit['serial']: unit for unit in half_hs['units']}
    for serial in sorted(standard_units, key=lambda value: int(value[1:])):
        s = standard_units[serial]
        h = half_units[serial]
        s_values = s['avg_power']['values']
        h_values = h['avg_power']['values']
        # 同种子配对差
        diffs = [half_value - standard_value for standard_value, half_value in zip(s_values, h_values)]
        paired = summarize(diffs)
        lines.append(
            f'| {serial} {s["name"]} | {s["cost"]}G | {s["avg_power"]["mean"]:.1f} | '
            f'{h["cost"]}G | {h["avg_power"]["mean"]:.1f} | '
            f'{paired["mean"]:+.1f}±{(paired["ci_high"] - paired["ci_low"]) / 2:.1f} | '
            f'{s["rank"]["mean"]:.1f} | {h["rank"]["mean"]:.1f} |'
        )
    lines.append('')
    return '\n'.join(lines)


def render_diagnostics(report):
    lines = ['## 三、自动诊断（必须改进项筛选）', '']
    for label, aggregate, flags in (
        ('标准模式', report['standard'], report['flags_standard']),
        ('半变身模式', report['half_hs'], report['flags_half_hs']),
    ):
        lines.extend([f'### {label}', ''])
        lines.append(
            f'- 运行间三星均强标准差：中位数 **{flags["median_run_sd"]:.2f}**，'
            f'最大 **{flags["max_run_sd"]:.2f}**。小于该量级的强度差不应视为真实差异。'
        )
        units = aggregate['units']
        if units:
            unstable = max(units, key=lambda unit: unit['rank_max'] - unit['rank_min'])
            span = unstable['rank_max'] - unstable['rank_min']
            lines.append(
                f'- 名次波动最大：{unstable["serial"]} {unstable["name"]}，'
                f'第 {unstable["rank_min"]}–{unstable["rank_max"]} 名（跨度 {span}）。'
                '单次运行的排名不应直接用于调参。'
            )
        tiers = aggregate['cost_rows']
        violations = []
        for left, right in zip(tiers, tiers[1:]):
            if right['total']['mean'] + 2.0 < left['total']['mean']:
                violations.append(
                    f'{left["cost"]}费（{left["total"]["mean"]:.1f}）> '
                    f'{right["cost"]}费（{right["total"]["mean"]:.1f}）'
                )
        if violations:
            lines.append('- 费用梯度倒挂：' + '；'.join(violations) + '。')
        else:
            lines.append('- 费用梯度单调（允许 2 点以内的噪声）。')
        efficiency = sorted(
            ((entry['total']['mean'] / entry['cost'], entry['cost'], entry['total']['mean'])
             for entry in tiers),
            reverse=True,
        )
        best = efficiency[0]
        lines.append(
            f'- 每金币强度最高：**{best[1]}费**（三星均强 {best[2]:.1f}，'
            f'{best[0]:.1f} 强度/金币）。注：每金币强度随费用上升而下降是正常经济规律，'
            '本项只用于识别费用档位异常，不作为“该费用超模”的依据。'
        )
        # 同费离散度（按 3★ 强度）
        spreads = []
        for entry in tiers:
            values = [unit[f'star3']['power']['mean'] for unit in aggregate['units']
                      if unit['cost'] == entry['cost']]
            if len(values) >= 2:
                spreads.append((max(values) - min(values), entry['cost'], min(values), max(values)))
        if spreads:
            worst = max(spreads)
            lines.append(
                f'- 同费 3★ 强度极差最大：**{worst[1]}费**，'
                f'{worst[2]:.1f} ~ {worst[3]:.1f}（{worst[0]:.1f} 分）。'
            )
        # 费用-强度倒挂
        inversions = []
        units = aggregate['units']
        for low in units:
            for high in units:
                if low['cost'] < high['cost']:
                    diff = low['avg_power']['mean'] - high['avg_power']['mean']
                    if diff >= 3.0:
                        inversions.append((diff, low, high))
        inversions.sort(key=lambda item: -item[0])
        if inversions:
            lines.append(f'- 费用-强度明显倒挂（低费均强高于高费 ≥3 分）：**{len(inversions)} 对**。最严重：')
            for diff, low, high in inversions[:6]:
                lines.append(
                    f'  - {low["cost"]}费 {low["serial"]} {low["name"]} '
                    f'{low["avg_power"]["mean"]:.1f} > {high["cost"]}费 '
                    f'{high["serial"]} {high["name"]} {high["avg_power"]["mean"]:.1f}'
                    f'（+{diff:.1f}）'
                )
        else:
            lines.append('- 未发现低费均强高于高费 ≥3 分的倒挂。')
        # 同星 3★ 相对 1★ 的排名变化（系统性升星收益）
        peer_deltas = []
        for unit in units:
            p1 = unit['star1']['peer_wr_pct']['mean']
            p3 = unit['star3']['peer_wr_pct']['mean']
            peer_deltas.append((p3 - p1, unit['serial'], unit['name'], p1, p3))
        if peer_deltas:
            median_delta = statistics.median(item[0] for item in peer_deltas)
            rising = [item for item in peer_deltas if item[0] >= 5.0]
            dropping = [item for item in peer_deltas if item[0] <= -5.0]
            lines.append(
                f'- 同星对局中 3★ 相对 1★ 的胜率变化：中位数 **{median_delta:+.1f} 个百分点**'
                f'（{len([item for item in peer_deltas if item[0] < 0])}/{len(peer_deltas)} 名棋子在 3★ 时相对更弱）。'
            )
            if dropping:
                lines.append(
                    '  - 升星后相对变弱 ≥5 分：' + '、'.join(
                        f'{item[1]} {item[2]}（{item[0]:+.1f}）' for item in sorted(dropping)[:6]
                    )
                )
            if rising:
                lines.append(
                    '  - 升星后相对变强 ≥5 分：' + '、'.join(
                        f'{item[1]} {item[2]}（{item[0]:+.1f}）' for item in sorted(rising, reverse=True)[:6]
                    )
                )
        groups = {}
        for item in flags['items']:
            groups.setdefault(item['kind'], []).append(item)
        for kind in ('同费超模', '同费偏弱', '星级成长不足'):
            items = groups.get(kind, [])
            if not items:
                continue
            lines.append(f'- **{kind}**：')
            for item in sorted(items, key=lambda row: int(row['serial'][1:])):
                lines.append(
                    f'  - {item["serial"]} {item["name"]}（{item["cost"]}费）：{item["value"]}'
                )
        lines.append('')

    # 跨模式费用迁移
    standard_units = {unit['serial']: unit for unit in report['standard']['units']}
    half_units = {unit['serial']: unit for unit in report['half_hs']['units']}
    changes = []
    for serial, s in standard_units.items():
        h = half_units[serial]
        if s['cost'] != h['cost']:
            changes.append((s['cost'] - h['cost'], serial, s['cost'], h['cost'],
                            s['avg_power']['mean'], h['avg_power']['mean']))
    changes.sort(reverse=True)
    lines.extend([
        '### 半变身费用迁移',
        '',
        '| 棋子 | 标准费 | 半变身费 | 标准三星均强 | 半变身三星均强 | 差值 |',
        '|---|---:|---:|---:|---:|---:|',
    ])
    for _, serial, s_cost, h_cost, s_power, h_power in changes:
        name = standard_units[serial]['name']
        lines.append(
            f'| {serial} {name} | {s_cost}G | {h_cost}G | {s_power:.1f} | {h_power:.1f} | '
            f'{h_power - s_power:+.1f} |'
        )
    lines.append('')

    five = report['half_hs'].get('five_cost')
    if five:
        lines.extend(['### 半变身五费档位', ''])
        top = five['ranking']
        lines.append(
            '加权分前二：' + '、'.join(
                f'{row["serial"]} {row["name"]}（{row["score"]["mean"]:.3f}）' for row in top[:2]
            ) + '。'
        )
        for serial in sorted(serial for serial, unit in half_units.items() if unit['cost'] == 5):
            row = next((row for row in top if row['serial'] == serial), None)
            if row:
                rank = top.index(row) + 1
                lines.append(
                    f'- 既定五费 {serial} {row["name"]}：加权分排名第 **{rank}**，'
                    f'分数 {row["score"]["mean"]:.3f}。'
                )
        lines.append('')
    return '\n'.join(lines)


def render_report(standard, half_hs):
    lines = [
        '# 自走棋双模式平衡表（多次独立运行平均）',
        '',
        f'- 生成时间：{datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")}',
        '- 方法：`scripts/analysis/autochess_power_rating.py` 独立种子重复运行，'
        '逐棋子 × 星级对综合强度取均值、样本标准差与 95% t 置信区间。',
        '- 单次评分：`Power = 100 × (0.65 × sigmoid(BT) + 0.25 × 混星胜率 + 0.10 × 同星胜率)`；'
        'BT 由混星与同星对局联合拟合。',
        '- 每轮均为 2v2 / 3v3 / 5v5 × 三张镜像战场、1★/2★/3★ 混合与同星对局，按正式对局 AI 跑完并换边复测。',
        '- 费用不影响战斗强度：`apply_autochess_modifiers` 与对局引擎都不读取 `get_unit_cost`，'
        '费用只作用于牌库张数、商店概率与买卖经济。因此单卡强度对费用表改动**免疫**；'
        '「费用档均强」是按**测量时**的费用表分组，若费用表已改动需按新表重排。',
        '',
        render_ruleset_markdown(standard, '一、标准模式（standard）'),
        '',
        render_ruleset_markdown(half_hs, '二、半变身模式（half_hs）', five_cost=True),
        '',
        render_cross_mode(standard, half_hs),
        '',
    ]
    # 诊断部分需要 report 结构
    return '\n'.join(lines)


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if '--v3-dir' in arguments:
        from aggregate_rating_v3 import main as aggregate_v3
        return aggregate_v3(arguments)
    if '--v2-dir' in arguments:
        from rating_v2 import aggregate_main
        return aggregate_main(arguments)
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    parser = argparse.ArgumentParser(description='聚合多次自走棋强度评测')
    parser.add_argument('--standard-dir', required=True)
    parser.add_argument('--half-hs-dir', required=True)
    parser.add_argument('--out-md', default=None)
    parser.add_argument('--out-json', default=None)
    args = parser.parse_args(argv)

    standard = aggregate_ruleset(load_runs(args.standard_dir))
    half_hs = aggregate_ruleset(load_runs(args.half_hs_dir))
    report = {
        'generated_at': datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
        'standard': standard,
        'half_hs': half_hs,
        'flags_standard': balance_flags(standard),
        'flags_half_hs': balance_flags(half_hs),
    }
    markdown = render_report(standard, half_hs) + '\n' + render_diagnostics(report)
    print(markdown)
    if args.out_md:
        os.makedirs(os.path.dirname(os.path.abspath(args.out_md)), exist_ok=True)
        with open(args.out_md, 'w', encoding='utf-8') as handle:
            handle.write(markdown + '\n')
    if args.out_json:
        os.makedirs(os.path.dirname(os.path.abspath(args.out_json)), exist_ok=True)
        with open(args.out_json, 'w', encoding='utf-8') as handle:
            json.dump(report, handle, ensure_ascii=False, indent=2)


if __name__ == '__main__':
    main()
