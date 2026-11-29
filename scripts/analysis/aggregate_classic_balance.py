#!/usr/bin/env python3
"""聚合多次 ``classic_balance_rating.py`` 独立运行的结果（经典模式）。"""

import argparse
import datetime
import glob
import json
import math
import os
import statistics
import sys
from collections import defaultdict

FORMAT_ORDER = ('1v1', '2v2', '3v3')
T_CRIT = {
    1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365,
    8: 2.306, 9: 2.262, 10: 2.228, 11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145,
    15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
}


def t_crit(n):
    return T_CRIT.get(max(1, n - 1), 1.960)


def summarize(values):
    values = [float(value) for value in values]
    n = len(values)
    mean = sum(values) / n
    sd = statistics.stdev(values) if n > 1 else 0.0
    half = t_crit(n) * sd / math.sqrt(n) if n > 1 else 0.0
    return {'n': n, 'mean': mean, 'sd': sd,
            'ci_low': mean - half, 'ci_high': mean + half,
            'min': min(values), 'max': max(values), 'values': values}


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


def aggregate(runs):
    # 角色
    per_serial = defaultdict(list)
    rank_composite = defaultdict(list)
    rank_solo = defaultdict(list)
    for run in runs:
        for rank, row in enumerate(sorted(run['characters'], key=lambda item: -item['composite']), 1):
            rank_composite[row['serial']].append(rank)
        for rank, row in enumerate(sorted(run['characters'], key=lambda item: -item['solo_theta']), 1):
            rank_solo[row['serial']].append(rank)
        for row in run['characters']:
            per_serial[row['serial']].append(row)

    characters = []
    for serial, entries in per_serial.items():
        first = entries[0]
        item = {'serial': serial, 'name': first['name']}
        for field in ('composite', 'solo_theta', 'theta', 'solo_wr', 'team_wr',
                      'bt_win_prob', 'solo_se', 'theta_se'):
            item[field] = summarize([entry[field] for entry in entries])
        item['composite_rank'] = summarize(rank_composite[serial])
        item['composite_rank_min'] = min(rank_composite[serial])
        item['composite_rank_max'] = max(rank_composite[serial])
        item['solo_rank'] = summarize(rank_solo[serial])
        item['solo_rank_min'] = min(rank_solo[serial])
        item['solo_rank_max'] = max(rank_solo[serial])
        item['solo_games'] = int(statistics.mean(entry['solo_games'] for entry in entries))
        item['team_games'] = int(statistics.mean(entry['team_games'] for entry in entries))
        item['solo_wins'] = summarize([entry['solo_wins'] for entry in entries])
        # 多次平均后的 t 统计量：均值 / (运行间标准差 / √次数)
        n_runs = item['solo_theta']['n']
        if item['solo_theta']['sd'] > 0:
            item['z'] = item['solo_theta']['mean'] / (item['solo_theta']['sd'] / math.sqrt(n_runs))
        else:
            item['z'] = float('inf') if item['solo_theta']['mean'] else 0.0
        item['verdict'] = _verdict(item['z'])
        if item['theta']['sd'] > 0:
            item['theta_z'] = item['theta']['mean'] / (item['theta']['sd'] / math.sqrt(n_runs))
        else:
            item['theta_z'] = float('inf') if item['theta']['mean'] else 0.0
        item['theta_verdict'] = _verdict(item['theta_z'])
        characters.append(item)
    characters.sort(key=lambda item: -item['composite']['mean'])

    # 池内相对判定：以“综合强度”在池内的分位数，而不是与均值比较。
    # 与均值比较会把整体偏移误判为几乎全员失衡，无法区分“池子整体强弱”。
    ordered = sorted((item['composite']['mean'] for item in characters))
    n = len(ordered)
    for item in characters:
        value = item['composite']['mean']
        below = sum(1 for other in ordered if other < value)
        equal = sum(1 for other in ordered if other == value)
        item['percentile'] = (below + 0.5 * equal) / n if n else 0.5
        item['spread_vs_median'] = value - statistics.median(ordered) if ordered else 0.0
        item['relative_verdict'] = _relative_verdict(item['percentile'], item['spread_vs_median'])

    # 队伍
    per_team = defaultdict(list)
    team_rank = defaultdict(list)
    for run in runs:
        for fmt in FORMAT_ORDER[1:]:
            rows = sorted((row for row in run['teams'] if row['format'] == fmt), key=lambda item: -item['wr'])
            for rank, row in enumerate(rows, 1):
                team_rank[(fmt, tuple(row['team']))].append(rank)
        for row in run['teams']:
            if row['format'] == '1v1':
                continue
            per_team[(row['format'], tuple(row['team']))].append(row)
    teams = []
    for (fmt, team), entries in per_team.items():
        first = entries[0]
        item = {'format': fmt, 'team': list(team), 'size': len(team)}
        for field in ('games', 'wins', 'wr', 'expected_wr', 'delta_wr', 'synergy_z'):
            item[field] = summarize([entry[field] for entry in entries])
        item['rank'] = summarize(team_rank[(fmt, team)])
        item['rank_min'] = min(team_rank[(fmt, team)])
        item['rank_max'] = max(team_rank[(fmt, team)])
        item['verdict'] = _team_verdict(item)
        teams.append(item)
    teams.sort(key=lambda item: (FORMAT_ORDER.index(item['format']), -item['wr']['mean']))

    # 系统指标
    formats = {}
    for fmt in FORMAT_ORDER:
        games = sum(run['formats'][fmt]['games'] for run in runs)
        y_wins = sum(run['formats'][fmt]['y_wins'] for run in runs)
        rounds = sum(run['formats'][fmt]['rounds'] for run in runs)
        timeouts = sum(run['formats'][fmt]['timeouts'] for run in runs)
        errors = sum(run['formats'][fmt]['errors'] for run in runs)
        formats[fmt] = {
            'games': games,
            'y_rate': y_wins / games if games else 0.5,
            'avg_rounds': rounds / games if games else 0.0,
            'timeout_rate': timeouts / games if games else 0.0,
            'errors': errors,
        }
    extras = {
        'side_prob': summarize([run['extra']['side_advantage_prob'] for run in runs]),
        'size_2_prob': summarize([run['extra']['size_2_prob'] for run in runs
                                  if run['extra'].get('size_2_prob') is not None]),
        'size_4_prob': summarize([run['extra']['size_4_prob'] for run in runs
                                  if run['extra'].get('size_4_prob') is not None]),
    }
    sample = {
        'runs': len(runs),
        'seeds': [run['seed'] for run in runs],
        'bouts': [run['total_bouts'] for run in runs],
        'solo_cycles': runs[0].get('solo_cycles'),
        'team_cycles': runs[0].get('team_cycles'),
        'version': runs[0].get('version'),
    }
    return {'characters': characters, 'teams': teams, 'formats': formats,
            'extras': extras, 'sample': sample}


def _verdict(z):
    if not math.isfinite(z):
        return '样本不足'
    value = abs(z)
    if value >= 3.5:
        return '严重失衡'
    if value >= 2.5:
        return '明显失衡'
    if value >= 1.5:
        return '轻度偏离'
    return '均衡'


def _relative_verdict(percentile, spread):
    """池内相对判定：既要处于极端分位，又要与中位有明显差距。

    spread 以“综合强度（0-100）”为单位。
    """
    if percentile >= 0.85 and spread >= 5.0:
        return '池内顶尖'
    if percentile >= 0.7 and spread >= 2.0:
        return '池内偏强'
    if percentile <= 0.15 and spread <= -5.0:
        return '池内垫底'
    if percentile <= 0.3 and spread <= -2.0:
        return '池内偏弱'
    return '池内中位'


def _relative_verdict_theta(percentile, spread):
    """θ 版本的池内判定；0.40 logit ≈ 10 个百分点胜率差。"""
    if percentile >= 0.85 and spread >= 0.40:
        return '池内顶尖'
    if percentile >= 0.70 and spread >= 0.15:
        return '池内偏强'
    if percentile <= 0.15 and spread <= -0.40:
        return '池内垫底'
    if percentile <= 0.30 and spread <= -0.15:
        return '池内偏弱'
    return '池内中位'


def _solo_median(characters):
    return statistics.median(item['solo_theta']['mean'] for item in characters) if characters else 0.0


def _solo_percentile(characters, serial):
    values = sorted(item['solo_theta']['mean'] for item in characters)
    target = next(item['solo_theta']['mean'] for item in characters if item['serial'] == serial)
    below = sum(1 for value in values if value < target)
    equal = sum(1 for value in values if value == target)
    return (below + 0.5 * equal) / len(values) if values else 0.5


def _team_verdict(item):
    if item['format'] == '3v3' and item['size'] != 3:
        return '人数异常'
    if item['games']['mean'] < 30:
        return '样本不足'
    value = abs(item['synergy_z']['mean'])
    if value >= 3.5:
        return '严重偏差'
    if value >= 2.5:
        return '明显偏差'
    if value >= 1.5:
        return '轻度偏差'
    return '均衡'


def _pm(summary, digits=2):
    half = (summary['ci_high'] - summary['ci_low']) / 2.0
    return f'{summary["mean"]:.{digits}f}±{half:.{digits}f}'


def render(aggregate):
    sample = aggregate['sample']
    lines = [
        '# 经典模式平衡表（多次独立运行平均）',
        '',
        f'- 生成时间：{datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")}',
        f'- 游戏版本：`{sample["version"]}`',
        '- 方法：`scripts/analysis/classic_balance_rating.py` 独立种子重复运行；'
        '每个种子跑 1v1 / 2v2 / 3v3 全对阵，1v1 双向换边、团队赛按轮次交替换边。',
        '- 强度模型：队伍 Bradley–Terry，`logit(P(A胜)) = mean(θ_A) − mean(θ_B) + γ先手 + η人数偏差`；'
        'θ 由三种赛制联合估计并以角色均值中心化。',
        '- 综合强度：`100 × (0.65 × sigmoid(θ) + 0.25 × 1v1胜率 + 0.10 × 团队胜率)`，角色均值锚定 50。',
        f'- 独立运行 **{sample["runs"]}** 次：种子 `{sample["seeds"]}`；'
        f'每次 1v1 全对阵 × {sample["solo_cycles"]} 轮 + 2v2/3v3 全对阵 × {sample["team_cycles"]} 轮。',
        f'- 单次样本 {int(statistics.mean(sample["bouts"]))} 场，总样本 '
        f'**{sum(int(value) for value in sample["bouts"])}** 场。',
        f'- 先手偏差（Y 方）：**{aggregate["extras"]["side_prob"]["mean"] * 100:.1f}%**。',
        '',
    ]

    lines.extend([
        '## 1. 1v1 个体强度榜（多次平均）',
        '',
        '| 排名 | 角色 | 平均 BT θ | 对均值胜率 | θ 95%CI | 运行间 z | 1v1 胜率 | 名次区间 | 池内分位 | 判定 |',
        '|---:|---|---:|---|---:|---:|---:|---|---:|---|',
    ])
    for rank, item in enumerate(sorted(aggregate['characters'], key=lambda row: -row['solo_theta']['mean']), 1):
        solo_prob = 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, item['solo_theta']['mean']))))
        solo_pct = _solo_percentile(aggregate['characters'], item['serial'])
        lines.append(
            f'| {rank} | {item["serial"]} {item["name"]} | {item["solo_theta"]["mean"]:+.3f} | '
            f'{solo_prob * 100:.1f}% | {_pm(item["solo_theta"], 2)} | '
            f'{item["z"]:+.2f} | {item["solo_wr"]["mean"] * 100:.1f}% | '
            f'{item["solo_rank"]["mean"]:.1f}（{item["solo_rank_min"]}–{item["solo_rank_max"]}） | '
            f'{solo_pct * 100:.0f}% | {_relative_verdict_theta(solo_pct, item["solo_theta"]["mean"] - _solo_median(aggregate["characters"]))} |'
        )
    lines.append('')

    lines.extend([
        '## 2. 综合强度总榜（多次平均）',
        '',
        '| 排名 | 角色 | 综合强度 | 95%CI | BT 基线 | 1v1 胜率 | 团队赛胜率 | 名次区间 | 池内分位 | 判定 |',
        '|---:|---|---:|---:|---:|---:|---:|---|---:|---|',
    ])
    for rank, item in enumerate(aggregate['characters'], 1):
        lines.append(
            f'| {rank} | {item["serial"]} {item["name"]} | **{item["composite"]["mean"]:.1f}** | '
            f'±{(item["composite"]["ci_high"] - item["composite"]["ci_low"]) / 2:.1f} | '
            f'{item["bt_win_prob"]["mean"] * 100:.1f}% | {item["solo_wr"]["mean"] * 100:.1f}% | '
            f'{item["team_wr"]["mean"] * 100:.1f}% | '
            f'{item["composite_rank"]["mean"]:.1f}（{item["composite_rank_min"]}–{item["composite_rank_max"]}） | '
            f'{item["percentile"] * 100:.0f}% | {item["relative_verdict"]} |'
        )
    lines.append('')

    for fmt, title in (('2v2', '2v2'), ('3v3', '3v3')):
        rows = [item for item in aggregate['teams'] if item['format'] == fmt]
        lines.extend([
            f'## {3 if fmt == "2v2" else 4}. {title} 预设队伍平衡表（多次平均）',
            '',
            '| 排名 | 队伍 | 人数 | 胜率 | 模型预期 | Δ胜率 | 协同 z | 场次 | 名次区间 | 判定 |',
            '|---:|---|---:|---:|---:|---:|---:|---:|---|---|',
        ])
        for rank, item in enumerate(rows, 1):
            team_str = '+'.join(item['team'])
            if item['verdict'] == '人数异常':
                team_str = f'**{team_str}**（{item["size"]}人）'
            lines.append(
                f'| {rank} | {team_str} | {item["size"]} | '
                f'{item["wr"]["mean"] * 100:.1f}% | {item["expected_wr"]["mean"] * 100:.1f}% | '
                f'{item["delta_wr"]["mean"] * 100:+.1f}% | {item["synergy_z"]["mean"]:+.2f} | '
                f'{item["games"]["mean"]:.0f} | '
                f'{item["rank"]["mean"]:.1f}（{item["rank_min"]}–{item["rank_max"]}） | {item["verdict"]} |'
            )
        lines.append('')

    lines.extend([
        '## 5. 系统指标（合并全部运行）',
        '',
        '| 赛制 | 场次 | 先手胜率 | 场均回合 | 超时率 | 失败 |',
        '|---|---:|---:|---:|---:|---:|',
    ])
    for fmt in FORMAT_ORDER:
        meta = aggregate['formats'][fmt]
        lines.append(
            f'| {fmt} | {meta["games"]} | {meta["y_rate"] * 100:.1f}% | '
            f'{meta["avg_rounds"]:.2f} | {meta["timeout_rate"] * 100:.2f}% | {meta["errors"]} |'
        )
    lines.extend([
        '',
        f'- 3v3 人数偏差（模型）：4 人队相对 3 人队 '
        f'**{aggregate["extras"]["size_4_prob"]["mean"] * 100:.1f}%**；'
        f'2 人队相对 3 人队 **{aggregate["extras"]["size_2_prob"]["mean"] * 100:.1f}%**。',
        '',
    ])

    # 自动诊断
    characters = aggregate['characters']
    solo_wrs = sorted(item['solo_wr']['mean'] for item in characters)
    spread = (solo_wrs[-1] - solo_wrs[0]) * 100 if solo_wrs else 0.0
    theta_sds = [item['solo_theta']['sd'] for item in characters]
    median_sd = statistics.median(theta_sds) if theta_sds else 0.0
    team_deviations = [
        item for item in aggregate['teams']
        if item['verdict'] in ('严重偏差', '明显偏差')
    ]
    size_anomalies = [item for item in aggregate['teams'] if item['verdict'] == '人数异常']
    lines.extend([
        '## 6. 自动诊断（必须改进项筛选）',
        '',
        f'- 1v1 胜率极差：**{spread:.1f} 个百分点**'
        f'（最高 {solo_wrs[-1] * 100:.1f}% / 最低 {solo_wrs[0] * 100:.1f}%）。',
        f'- 单次运行 θ 的运行间标准差中位数：**{median_sd:.3f}**；'
        '本表 z 已按“均值 / (运行间标准差 / √次数)”计算，反映多次平均后的稳定性。',
        '- 判定采用**池内相对分位**（分位 ≥85% 且高于中位 ≥5 分记为「池内顶尖」）：'
        '经典模式没有费用/星级维度，全部角色同池竞争，因此“相对均值偏离”会把整体偏移误判为全员失衡。',
        '',
    ])
    top = [item for item in characters if item['relative_verdict'] in ('池内顶尖', '池内偏强')]
    bottom = [item for item in characters if item['relative_verdict'] in ('池内垫底', '池内偏弱')]
    if top:
        lines.append('- **池内偏强及以上**：')
        for item in sorted(top, key=lambda row: -row['composite']['mean']):
            lines.append(
                f'  - {item["serial"]} {item["name"]}：综合 {item["composite"]["mean"]:.1f}'
                f'（分位 {item["percentile"] * 100:.0f}%），1v1 胜率 {item["solo_wr"]["mean"] * 100:.1f}%'
                f'，θ {item["solo_theta"]["mean"]:+.2f}'
            )
        lines.append('')
    if bottom:
        lines.append('- **池内偏弱及以下**：')
        for item in sorted(bottom, key=lambda row: row['composite']['mean']):
            lines.append(
                f'  - {item["serial"]} {item["name"]}：综合 {item["composite"]["mean"]:.1f}'
                f'（分位 {item["percentile"] * 100:.0f}%），1v1 胜率 {item["solo_wr"]["mean"] * 100:.1f}%'
                f'，θ {item["solo_theta"]["mean"]:+.2f}'
            )
        lines.append('')
    # 极端胜率单独提示：1v1 胜率低于 25% 或高于 70%
    extremes = [item for item in characters
                if item['solo_wr']['mean'] < 0.25 or item['solo_wr']['mean'] > 0.70]
    if extremes:
        lines.append('- **1v1 胜率极端（<25% 或 >70%）**：')
        for item in sorted(extremes, key=lambda row: row['solo_wr']['mean']):
            lines.append(
                f'  - {item["serial"]} {item["name"]}：{item["solo_wr"]["mean"] * 100:.1f}%'
                f'（{item["solo_rank_min"]}–{item["solo_rank_max"]} 名）'
            )
        lines.append('')
    if size_anomalies:
        lines.append('- **3v3 队伍人数异常（结构性不公平）**：')
        for item in size_anomalies:
            lines.append(
                f'  - {"+".join(item["team"])}：{item["size"]} 人队，'
                f'胜率 {item["wr"]["mean"] * 100:.1f}%，模型预期 {item["expected_wr"]["mean"] * 100:.1f}%'
            )
        lines.append('')
    if team_deviations:
        lines.append('- **团队协同显著偏差（|z| ≥ 2.5）**：')
        for item in sorted(team_deviations, key=lambda row: row['synergy_z']['mean'], reverse=True):
            lines.append(
                f'  - [{item["format"]}] {"+".join(item["team"])}：'
                f'实际 {item["wr"]["mean"] * 100:.1f}% vs 模型 {item["expected_wr"]["mean"] * 100:.1f}%，'
                f'协同 z {item["synergy_z"]["mean"]:+.2f}'
            )
        lines.append('')
    else:
        lines.append('- 团队协同无 |z| ≥ 2.5 的显著偏差；预设队伍表内部没有出现超模组合。')
        lines.append('')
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
    parser = argparse.ArgumentParser(description='聚合多次经典模式平衡评测')
    parser.add_argument('--dir', required=True)
    parser.add_argument('--out-md', default=None)
    parser.add_argument('--out-json', default=None)
    args = parser.parse_args(argv)
    runs = load_runs(args.dir)
    report = {'generated_at': datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
              **aggregate(runs)}
    markdown = render(report)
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
