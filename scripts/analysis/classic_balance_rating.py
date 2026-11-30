#!/usr/bin/env python3
"""经典模式（1v1 / 2v2 / 3v3 预赛）平衡性评测。

沿用 ``prelim_avg_stats.py`` 的预赛战斗管线（同一套 ``AIController`` /
``BattleEngine`` / ``sim_parallel.Battles``），但把“原始胜率排名”升级为
队伍 Bradley-Terry 模型：

    单队强度 = 队伍成员 θ 的均值 + 3v3 人数偏差 + 先手偏差

其中 θ 由全部 1v1 / 2v2 / 3v3 对局联合极大似然估计（L2 正则）。1v1 全对阵
双向换边，2v2 / 3v3 使用代码内默认队伍表做全对阵并按轮次交替换边。这样：

* 每个角色的 1v1 θ 不受队伍表搭配影响，是最干净的个体强度；
* 2v2 / 3v3 队伍表只作为“队伍强度 + 协同残差”的证据，不再直接给角色排名；
* 4 人 / 2 人异常队伍通过人数哑变量单独吸收，不会污染角色 θ。

输出：Markdown 表格 + JSON 原始聚合结果。

Usage:
  python scripts/analysis/classic_balance_rating.py --workers 8
  python scripts/analysis/classic_balance_rating.py --solo-cycles 6 --team-cycles 2 \
      --out-md docs/经典模式平衡表.md --out-json archive/.../classic.json
"""

import argparse
import concurrent.futures
import datetime
import json
import math
import os
import random
import sys
import time
from collections import Counter, defaultdict
from itertools import combinations

_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
_BACKEND = os.path.join(_ROOT, 'backend')
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)

from catalog.characters_data import ALL_CHARACTERS  # noqa: E402
from application.team_validation import validate_team
from config.combat_defaults import DEFAULTS  # noqa: E402

# 预赛原版回合上限（combat_defaults.DEFAULTS['MAX_ROUNDS_PRELIM_BY_FORMAT']）
MAX_ROUNDS = {'1v1': 20, '2v2': 30, '3v3': 45}
TEAM_SIZE = {'1v1': 1, '2v2': 2, '3v3': 3}
MAP_SIZE = '10x10'
FORMAT_ORDER = ('1v1', '2v2', '3v3')


# ---------------------------------------------------------------------------
# 名单 / 队伍
# ---------------------------------------------------------------------------

def serial_sort_key(serial):
    return int(str(serial)[1:])


def roster():
    return sorted((c['serial'] for c in ALL_CHARACTERS), key=serial_sort_key)


def roster_names():
    return {c['serial']: c['name'] for c in ALL_CHARACTERS}


def default_teams():
    available = set(roster())
    teams = {'1v1': [[s] for s in roster()]}
    for fmt in ('2v2', '3v3'):
        validated = []
        for team in DEFAULTS[f'TEAM_TABLES_{fmt.upper()}']:
            team = list(team)
            validate_team(team, fmt, available)
            if team and all(s in available for s in team):
                validated.append(team)
        teams[fmt] = validated
    return teams


# ---------------------------------------------------------------------------
# 赛程
# ---------------------------------------------------------------------------

def build_fixtures(teams, solo_cycles, team_cycles, rng):
    """全对阵赛程；所有对局 A 队固定为 Y 方，方向按轮次交替平衡。"""
    fixtures = []

    solo = teams['1v1']
    for cycle in range(solo_cycles):
        pairs = list(combinations(range(len(solo)), 2))
        rng.shuffle(pairs)
        for pair_idx, (i, j) in enumerate(pairs):
            fixtures.append(('1v1', solo[i], solo[j], MAX_ROUNDS['1v1']))
            fixtures.append(('1v1', solo[j], solo[i], MAX_ROUNDS['1v1']))

    for fmt in ('2v2', '3v3'):
        pool = teams[fmt]
        for cycle in range(team_cycles):
            pairs = list(combinations(range(len(pool)), 2))
            rng.shuffle(pairs)
            for pair_idx, (i, j) in enumerate(pairs):
                if (cycle + pair_idx) % 2:
                    i, j = j, i
                fixtures.append((fmt, pool[i], pool[j], MAX_ROUNDS[fmt]))

    rng.shuffle(fixtures)
    return fixtures


def run_fixtures(fixtures, settings, season, workers, seed, progress_every=250):
    """在 spawn 进程池中跑完赛程，返回按赛程顺序排列的对局记录。"""
    from simulation.sim_parallel import Battles

    rng = random.Random(seed)
    seeds = [rng.getrandbits(63) for _ in fixtures]
    bouts = [None] * len(fixtures)
    started = time.time()

    with Battles(workers, settings, season) as pool:
        def submit():
            for (fmt, team_a, team_b, max_rounds), battle_seed in zip(fixtures, seeds):
                yield pool.submit(
                    battle_seed, list(team_a), list(team_b), MAP_SIZE,
                    f'balance {fmt}', 1, 0, 0, max_rounds,
                )

        for index, future in enumerate(pool.buffered(submit())):
            fmt, team_a, team_b, max_rounds = fixtures[index]
            try:
                winner_name, _loser_name, rounds, result = future.result(timeout=600)
            except Exception as exc:  # 单场异常不中断整轮
                bouts[index] = {
                    'format': fmt, 'team_a': list(team_a), 'team_b': list(team_b),
                    'winner': None, 'rounds': 0, 'timeout': False, 'error': repr(exc),
                }
                continue
            a_name = '+'.join(team_a)
            bouts[index] = {
                'format': fmt,
                'team_a': list(team_a),
                'team_b': list(team_b),
                'winner': 0 if winner_name == a_name else 1,
                'rounds': int(rounds or 0),
                'timeout': bool(result.get('timeout')),
                'seed': seeds[index],
            }
            if progress_every and (index + 1) % progress_every == 0:
                elapsed = time.time() - started
                rate = (index + 1) / max(elapsed, 1e-9)
                print(f'  [{index + 1}/{len(fixtures)}] {rate:.1f} 场/秒', flush=True)

    return bouts


# ---------------------------------------------------------------------------
# Bradley-Terry（IRLS / 牛顿法）
# ---------------------------------------------------------------------------

def _sigmoid(value):
    value = max(-30.0, min(30.0, value))
    return 1.0 / (1.0 + math.exp(-value))


def _solve_linear(matrix, vector):
    """高斯-约当消元；返回 None 表示奇异。"""
    n = len(vector)
    a = [list(matrix[i]) + [vector[i]] for i in range(n)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(a[r][col]))
        if abs(a[pivot][col]) < 1e-12:
            return None
        if pivot != col:
            a[col], a[pivot] = a[pivot], a[col]
        inv = 1.0 / a[col][col]
        for k in range(col, n + 1):
            a[col][k] *= inv
        for r in range(n):
            if r == col or not a[r][col]:
                continue
            factor = a[r][col]
            for k in range(col, n + 1):
                a[r][k] -= factor * a[col][k]
    return [a[i][n] for i in range(n)]


def _unit_terms(team, sign, units):
    scale = sign / max(1, len(team))
    return [(units[serial], scale) for serial in team]


def fit_team_bt(bouts, units, lam=3.0, allow_size=False):
    """拟合 θ（及先手 / 人数偏差）。

    模型：logit(P(A 胜)) = mean(θ_A) - mean(θ_B) + γ + η2*1[|A|=2] ...
    A 队固定为 Y（先手）方。返回 (theta, theta_se, extra)。
    """
    n_units = len(units)
    n_params = n_units + 1 + (2 if allow_size else 0)
    side_idx = n_units
    size2_idx = n_units + 1
    size4_idx = n_units + 2

    encoded = []
    for bout in bouts:
        if bout['winner'] is None:
            continue
        x = _unit_terms(bout['team_a'], +1.0, units) + _unit_terms(bout['team_b'], -1.0, units)
        x.append((side_idx, 1.0))
        if allow_size and bout['format'] == '3v3':
            if len(bout['team_a']) == 2:
                x.append((size2_idx, 1.0))
            elif len(bout['team_a']) == 4:
                x.append((size4_idx, 1.0))
            if len(bout['team_b']) == 2:
                x.append((size2_idx, -1.0))
            elif len(bout['team_b']) == 4:
                x.append((size4_idx, -1.0))
        # 结果变量与设计矩阵同向：1 = A（Y 先手方）获胜
        encoded.append((x, 1.0 if bout['winner'] == 0 else 0.0))

    beta = [0.0] * n_params
    hessian = [[0.0] * n_params for _ in range(n_params)]
    for _iteration in range(60):
        gradient = [0.0] * n_params
        hessian = [[0.0] * n_params for _ in range(n_params)]
        for x, outcome in encoded:
            logit = sum(beta[idx] * value for idx, value in x)
            prob = _sigmoid(logit)
            residual = outcome - prob
            weight = prob * (1.0 - prob)
            for i, vi in x:
                gradient[i] += residual * vi
                row = hessian[i]
                for j, vj in x:
                    row[j] += weight * vi * vj
        for i in range(n_units):
            gradient[i] -= lam * beta[i]
            hessian[i][i] += lam
        for i in range(n_units, n_params):
            gradient[i] -= 1e-6 * beta[i]
            hessian[i][i] += 1e-6
        step = _solve_linear(hessian, gradient)
        if step is None:
            break
        beta = [value + delta for value, delta in zip(beta, step)]
        if max(map(abs, step), default=0.0) < 1e-8:
            break

    # 重新在收敛点组装 Hessian，供协方差使用
    hessian = [[0.0] * n_params for _ in range(n_params)]
    for x, _outcome in encoded:
        logit = sum(beta[idx] * value for idx, value in x)
        prob = _sigmoid(logit)
        weight = prob * (1.0 - prob)
        for i, vi in x:
            row = hessian[i]
            for j, vj in x:
                row[j] += weight * vi * vj
    for i in range(n_units):
        hessian[i][i] += lam
    for i in range(n_units, n_params):
        hessian[i][i] += 1e-6

    cov = _invert_matrix(hessian)
    theta = beta[:n_units]
    mean_theta = sum(theta) / len(theta) if theta else 0.0
    theta = [value - mean_theta for value in theta]
    se = [math.sqrt(max(0.0, cov[i][i])) if cov else float('inf')
          for i in range(n_units)]
    extra = {
        'side_advantage_logit': beta[side_idx],
        'side_advantage_prob': _sigmoid(beta[side_idx]),
        'size_2_logit': beta[size2_idx] if allow_size else None,
        'size_4_logit': beta[size4_idx] if allow_size else None,
        'size_2_prob': _sigmoid(beta[size2_idx]) if allow_size else None,
        'size_4_prob': _sigmoid(beta[size4_idx]) if allow_size else None,
    }
    return theta, se, extra


def _invert_matrix(matrix):
    n = len(matrix)
    aug = [list(matrix[i]) + [1.0 if i == j else 0.0 for j in range(n)] for i in range(n)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(aug[r][col]))
        if abs(aug[pivot][col]) < 1e-12:
            return None
        if pivot != col:
            aug[col], aug[pivot] = aug[pivot], aug[col]
        inv = 1.0 / aug[col][col]
        for k in range(col, 2 * n):
            aug[col][k] *= inv
        for r in range(n):
            if r == col or not aug[r][col]:
                continue
            factor = aug[r][col]
            for k in range(col, 2 * n):
                aug[r][k] -= factor * aug[col][k]
    return [row[n:] for row in aug]


# ---------------------------------------------------------------------------
# 统计
# ---------------------------------------------------------------------------

def _verdict(z):
    if z is None or not math.isfinite(z):
        return '样本不足'
    if abs(z) >= 2.58:
        return '严重失衡'
    if abs(z) >= 1.96:
        return '明显失衡'
    if abs(z) >= 1.28:
        return '轻度偏离'
    return '均衡'


def aggregate(bouts, serials, names, theta_all, se_all, theta_solo, se_solo, extra):
    solo = {serial: {'games': 0, 'wins': 0, 'rounds': 0, 'timeouts': 0} for serial in serials}
    team = {serial: {'games': 0, 'wins': 0} for serial in serials}
    team_meta = defaultdict(lambda: {'games': 0, 'wins': 0, 'rounds': 0, 'timeouts': 0,
                                     'expected_wins': 0.0, 'expected_var': 0.0,
                                     'format': None, 'team': None})
    format_meta = {fmt: {'games': 0, 'y_wins': 0, 'timeouts': 0, 'rounds': 0,
                         'errors': 0} for fmt in FORMAT_ORDER}
    units = {serial: idx for idx, serial in enumerate(serials)}

    for bout in bouts:
        fmt = bout['format']
        meta = format_meta[fmt]
        if bout['winner'] is None:
            meta['errors'] += 1
            continue
        meta['games'] += 1
        meta['rounds'] += bout['rounds']
        meta['timeouts'] += int(bout['timeout'])
        meta['y_wins'] += 1 if bout['winner'] == 0 else 0
        if fmt == '1v1':
            for side, team_serials in ((0, bout['team_a']), (1, bout['team_b'])):
                entry = solo[team_serials[0]]
                entry['games'] += 1
                entry['rounds'] += bout['rounds']
                entry['timeouts'] += int(bout['timeout'])
                if bout['winner'] == side:
                    entry['wins'] += 1
        if fmt != '1v1':
            def strength(team_serials):
                value = sum(theta_all[units[s]] for s in team_serials) / len(team_serials)
                if fmt == '3v3':
                    if len(team_serials) == 2:
                        value += extra['size_2_logit'] or 0.0
                    elif len(team_serials) == 4:
                        value += extra['size_4_logit'] or 0.0
                return value

            strength_a = strength(bout['team_a']) + (extra['side_advantage_logit'] or 0.0)
            strength_b = strength(bout['team_b'])
            prob_a = _sigmoid(strength_a - strength_b)
            prob_b = 1.0 - prob_a
            for side, team_serials in ((0, bout['team_a']), (1, bout['team_b'])):
                won = 1 if bout['winner'] == side else 0
                for serial in team_serials:
                    team[serial]['games'] += 1
                    team[serial]['wins'] += won
                key = (fmt, tuple(team_serials))
                entry = team_meta[key]
                entry['format'] = fmt
                entry['team'] = list(team_serials)
                entry['games'] += 1
                entry['wins'] += won
                entry['rounds'] += bout['rounds']
                entry['timeouts'] += int(bout['timeout'])
                prob = prob_a if side == 0 else prob_b
                entry['expected_wins'] += prob
                entry['expected_var'] += prob * (1.0 - prob)

    rows = []
    for serial in serials:
        s = solo[serial]
        t = team[serial]
        theta = theta_all[units[serial]]
        se = se_all[units[serial]]
        z = theta / se if se and math.isfinite(se) and se > 0 else None
        solo_wr = s['wins'] / s['games'] if s['games'] else 0.5
        team_wr = t['wins'] / t['games'] if t['games'] else 0.5
        psolo = _sigmoid(theta)
        composite = 100.0 * (0.65 * psolo + 0.25 * solo_wr + 0.10 * team_wr)
        rows.append({
            'serial': serial,
            'name': names.get(serial, serial),
            'theta': theta,
            'theta_se': se,
            'z': z,
            'bt_win_prob': psolo,
            'solo_games': s['games'],
            'solo_wins': s['wins'],
            'solo_wr': solo_wr,
            'team_games': t['games'],
            'team_wins': t['wins'],
            'team_wr': team_wr,
            'avg_rounds': s['rounds'] / max(1, s['games']),
            'timeout_rate': s['timeouts'] / max(1, s['games']),
            'composite_raw': composite,
            'verdict': _verdict(z),
            'solo_theta': theta_solo[units[serial]],
            'solo_se': se_solo[units[serial]],
            'solo_z': (theta_solo[units[serial]] / se_solo[units[serial]]
                       if se_solo[units[serial]] > 0 else None),
        })
    mean_composite = sum(row['composite_raw'] for row in rows) / max(1, len(rows))
    for row in rows:
        row['composite'] = row['composite_raw'] - mean_composite + 50.0
        row['solo_verdict'] = _verdict(row['solo_z'])
    rows.sort(key=lambda row: (-row['composite'], serial_sort_key(row['serial'])))

    team_rows = []
    for (fmt, _team_key), entry in team_meta.items():
        games = entry['games']
        expected = entry['expected_wins']
        variance = max(1e-9, entry['expected_var'])
        delta = entry['wins'] - expected
        team_rows.append({
            'format': fmt,
            'team': entry['team'],
            'size': len(entry['team']),
            'games': games,
            'wins': entry['wins'],
            'wr': entry['wins'] / games if games else 0.5,
            'expected_wr': expected / games if games else 0.5,
            'delta_wr': delta / games if games else 0.0,
            'synergy_z': delta / math.sqrt(variance),
            'avg_rounds': entry['rounds'] / max(1, games),
            'timeout_rate': entry['timeouts'] / max(1, games),
        })
    team_rows.sort(key=lambda row: (FORMAT_ORDER.index(row['format']), -row['wr']))

    # 每个角色在预设队伍表中的出场次数
    representation = {}
    for fmt in ('2v2', '3v3'):
        counts = Counter(serial for team in default_teams()[fmt] for serial in team)
        representation[fmt] = {serial: counts.get(serial, 0) for serial in serials}

    return {
        'characters': rows,
        'teams': team_rows,
        'formats': format_meta,
        'representation': representation,
        'extra': extra,
    }


# ---------------------------------------------------------------------------
# Markdown
# ---------------------------------------------------------------------------

def _fmt_pct(value):
    return f'{value * 100:.1f}%'


def _fmt_signed_pct(value):
    return f'{value * 100:+.1f}%'


def render_markdown(report):
    lines = [
        '# 经典模式平衡性评测报告（1v1 / 2v2 / 3v3 预赛体系）',
        '',
        f'- 生成时间：{report["generated_at"]}',
        f'- 游戏版本：`{report["version"]}`',
        f'- 规则基线：代码内 `combat_defaults.DEFAULTS`（不读取 `.ui-runtime` 用户配置）',
        f'- 赛季状态：统一 50 期望（等价于默认随机 0–100 的对称分布）',
        f'- 地图：`{MAP_SIZE}` 默认图；回合上限 1v1={MAX_ROUNDS["1v1"]} / 2v2={MAX_ROUNDS["2v2"]} / 3v3={MAX_ROUNDS["3v3"]}',
        f'- 采样：1v1 全对阵双向 × {report["solo_cycles"]} 轮 + 2v2 全对阵 × {report["team_cycles"]} 轮'
        f' + 3v3 全对阵 × {report["team_cycles"]} 轮，共 **{report["total_bouts"]}** 场'
        f'（失败 {report["errors"]} 场，超时率 {report["timeout_rate"] * 100:.2f}%）',
        f'- 随机种子：`{report["seed"]}`。1v1 每对角色双向各打一次；2v2/3v3 每对队伍按轮次交替换边。',
        '- 强度模型：队伍 Bradley–Terry，`logit(P(A胜)) = mean(θ_A) − mean(θ_B) + γ先手 + η·人数偏差`；'
        'θ 由 1v1/2v2/3v3 联合估计（L2 正则 λ=3），并按角色均值中心化。',
        '- 综合强度：`100 × (0.65 × sigmoid(θ) + 0.25 × 1v1胜率 + 0.10 × 团队胜率)`，全角色均值锚定 50。',
        f'- 先手偏差：Y 方优势 **{_fmt_pct(report["extra"]["side_advantage_prob"])}**'
        f'（logit {report["extra"]["side_advantage_logit"]:+.2f}）',
        '',
    ]

    # 1v1 强度榜
    solo_rows = sorted(report['characters'], key=lambda row: (-row['solo_theta'], serial_sort_key(row['serial'])))
    lines.extend([
        '## 1. 1v1 个体强度榜（最干净的平衡判据）',
        '',
        '| 排名 | 角色 | BT θ | 对均值胜率 | 95% CI(θ) | z | 1v1 胜率（胜/场） | 判定 |',
        '|---:|---|---:|---:|---|---:|---:|---|',
    ])
    for rank, row in enumerate(solo_rows, 1):
        ci = f'[{row["solo_theta"] - 1.96 * row["solo_se"]:+.2f}, {row["solo_theta"] + 1.96 * row["solo_se"]:+.2f}]'
        lines.append(
            f'| {rank} | {row["serial"]} {row["name"]} | {row["solo_theta"]:+.2f} | '
            f'{_fmt_pct(_sigmoid(row["solo_theta"]))} | {ci} | {row["solo_z"]:+.2f} | '
            f'{_fmt_pct(row["solo_wr"])}（{row["solo_wins"]}/{row["solo_games"]}） | {row["solo_verdict"]} |'
        )
    lines.append('')

    # 综合强度榜
    lines.extend([
        '## 2. 综合强度总榜（1v1 + 团队赛联合）',
        '',
        '| 排名 | 角色 | 综合强度 | BT 胜率基线 | 1v1 胜率 | 团队赛胜率 | 团队出场 | 判定 |',
        '|---:|---|---:|---:|---:|---:|---:|---|',
    ])
    for rank, row in enumerate(report['characters'], 1):
        lines.append(
            f'| {rank} | {row["serial"]} {row["name"]} | **{row["composite"]:.1f}** | '
            f'{_fmt_pct(row["bt_win_prob"])} | {_fmt_pct(row["solo_wr"])} | {_fmt_pct(row["team_wr"])} | '
            f'{row["team_games"]} | {row["verdict"]} |'
        )
    lines.append('')

    # 队伍出场
    lines.extend([
        '## 3. 预设队伍表中的角色出场次数',
        '',
        '| 角色 | 2v2 队伍数 | 3v3 队伍数 | 合计 |',
        '|---|---:|---:|---:|',
    ])
    for serial in roster():
        c2 = report['representation']['2v2'].get(serial, 0)
        c3 = report['representation']['3v3'].get(serial, 0)
        lines.append(f'| {serial} | {c2} | {c3} | {c2 + c3} |')
    lines.append('')

    # 队伍榜
    for fmt, title in (('2v2', '2v2'), ('3v3', '3v3')):
        rows = [row for row in report['teams'] if row['format'] == fmt]
        lines.extend([
            f'## {4 if fmt == "2v2" else 5}. {title} 预设队伍平衡表',
            '',
            '| 排名 | 队伍 | 人数 | 胜率（胜/场） | 模型预期 | Δ胜率 | 协同 z | 判定 |',
            '|---:|---|---:|---:|---:|---:|---:|---|',
        ])
        for rank, row in enumerate(rows, 1):
            team_str = '+'.join(row['team'])
            if fmt == '3v3' and row['size'] != 3:
                team_str = f'**{team_str}**（{row["size"]}人）'
            verdict = ('人数异常' if fmt == '3v3' and row['size'] != 3 else
                       _verdict(row['synergy_z']))
            lines.append(
                f'| {rank} | {team_str} | {row["size"]} | '
                f'{_fmt_pct(row["wr"])}（{row["wins"]}/{row["games"]}） | '
                f'{_fmt_pct(row["expected_wr"])} | {_fmt_signed_pct(row["delta_wr"])} | '
                f'{row["synergy_z"]:+.2f} | {verdict} |'
            )
        lines.append('')

    # 系统指标
    lines.extend([
        '## 6. 系统指标',
        '',
        '| 赛制 | 场次 | 先手胜率 | 场均回合 | 超时率 | 失败 |',
        '|---|---:|---:|---:|---:|---:|',
    ])
    for fmt in FORMAT_ORDER:
        meta = report['formats'][fmt]
        games = max(1, meta['games'])
        lines.append(
            f'| {fmt} | {meta["games"]} | {_fmt_pct(meta["y_wins"] / games)} | '
            f'{meta["rounds"] / games:.2f} | {_fmt_pct(meta["timeouts"] / games)} | {meta["errors"]} |'
        )
    lines.append('')
    if report['extra']['size_4_logit'] is not None:
        lines.extend([
            f'- 3v3 人数偏差：4 人队相对 3 人队的模型增益 '
            f'**{_fmt_pct(report["extra"]["size_4_prob"])}**（logit {report["extra"]["size_4_logit"]:+.2f}）；'
            f'2 人队相对 3 人队 **{_fmt_pct(report["extra"]["size_2_prob"])}**'
            f'（logit {report["extra"]["size_2_logit"]:+.2f}）。',
            '',
        ])
    return '\n'.join(lines)


# ---------------------------------------------------------------------------
# 入口
# ---------------------------------------------------------------------------

def parse_args(argv=None):
    parser = argparse.ArgumentParser(description='经典模式 1v1/2v2/3v3 平衡性评测')
    parser.add_argument('--workers', type=int, default=8)
    parser.add_argument('--seed', type=int, default=20261126)
    parser.add_argument('--solo-cycles', type=int, default=6,
                        help='1v1 每对角色双向对局轮数（默认 6）')
    parser.add_argument('--team-cycles', type=int, default=2,
                        help='2v2/3v3 每对队伍对局轮数（默认 2）')
    parser.add_argument('--lam', type=float, default=3.0)
    parser.add_argument('--out-md', type=str, default=None)
    parser.add_argument('--out-json', type=str, default=None)
    args = parser.parse_args(argv)
    if args.workers < 1:
        parser.error('--workers must be >= 1')
    if args.solo_cycles < 1 or args.team_cycles < 1:
        parser.error('cycle counts must be >= 1')
    return args


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if '--legacy' not in arguments:
        if '--v2' in arguments:
            arguments.remove('--v2')
            from rating_v2 import main as paired_main
        else:
            from rating_v3 import main as paired_main
        return paired_main(arguments, suites=['classic'])
    arguments.remove('--legacy')
    return legacy_main(arguments)


def legacy_main(argv=None):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    args = parse_args(argv)
    serials = roster()
    names = roster_names()
    units = {serial: index for index, serial in enumerate(serials)}
    teams = default_teams()
    rng = random.Random(args.seed)
    fixtures = build_fixtures(teams, args.solo_cycles, args.team_cycles, rng)

    settings = json.loads(json.dumps(DEFAULTS))
    season = {serial: 50 for serial in serials}

    print(f'经典模式平衡评测：{len(fixtures)} 场，workers={args.workers}，seed={args.seed}')
    bouts = run_fixtures(fixtures, settings, season, args.workers, args.seed)

    theta_solo, se_solo, extra_solo = fit_team_bt(
        [bout for bout in bouts if bout['format'] == '1v1' and bout['winner'] is not None],
        units, lam=args.lam, allow_size=False,
    )
    theta_all, se_all, extra_all = fit_team_bt(
        [bout for bout in bouts if bout['winner'] is not None],
        units, lam=args.lam, allow_size=True,
    )
    extra = {**extra_all, 'solo_side_prob': extra_solo['side_advantage_prob']}

    stats = aggregate(bouts, serials, names, theta_all, se_all, theta_solo, se_solo, extra)

    version = 'unknown'
    try:
        with open(os.path.join(_ROOT, 'VERSION'), encoding='utf-8') as handle:
            version = handle.read().strip()
    except OSError:
        pass

    total = len(bouts)
    errors = sum(1 for bout in bouts if bout['winner'] is None)
    timeout_rate = (sum(1 for bout in bouts if bout['timeout']) / total) if total else 0.0
    report = {
        'generated_at': datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
        'version': version,
        'seed': args.seed,
        'solo_cycles': args.solo_cycles,
        'team_cycles': args.team_cycles,
        'workers': args.workers,
        'total_bouts': total,
        'errors': errors,
        'timeout_rate': timeout_rate,
        **stats,
    }

    markdown = render_markdown(report)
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
    raise SystemExit(main())
