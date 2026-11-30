#!/usr/bin/env python3
"""Auto-Chess multi-star composite power rating and balance calibration tool.

Evaluates every unit in ``autochess_catalog.UNIT_CATALOG`` across 1★/2★/3★ tiers
over three spatial arena presets (``autochess_standard``, ``autochess_compact``,
``autochess_citadel``) using mixed-star and same-star 2v2/3v3/5v5 bouts with active
synergies, tactical formation, and opening shields.

Composite Power Formula (0-100, roster-wide mean anchored at ~50.0):
    Power = 100.0 * (0.65 * sigmoid(BT_theta) + 0.25 * MixWR + 0.10 * PeerWR)
where BT_theta is fitted via L2-regularized team Bradley-Terry logistic regression
on all mixed-star and same-star bouts and zero-centered across all unit-star tiers.

Examples:
    python scripts/analysis/autochess_power_rating.py --workers 4
    python scripts/analysis/autochess_power_rating.py --star1-only --workers 4
    python scripts/analysis/autochess_power_rating.py --focus Y12 --workers 4
"""

import argparse
import concurrent.futures
import datetime
import json
import math
import os
import random
import sys
from collections import Counter

_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
_BACKEND = os.path.join(_ROOT, 'backend')
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)

if __name__ == '__main__':
    os.environ.setdefault('AUTOCOMBAT_NO_FILE_LOG', '1')

from autochess import autochess_catalog as ac
from autochess.autochess_match import AutoChessMatch

PRESETS = ('autochess_standard', 'autochess_compact', 'autochess_citadel')
TEAM_SIZES = (2, 3, 5)
STARS = (1, 2, 3)


def _fixtures(serials, count, seed, star=None, focus=None):
    """Schedule mirrored pairs before partitioning the work across processes."""
    rng = random.Random(seed)
    strata = [(preset, size) for preset in PRESETS for size in TEAM_SIZES]
    rng.shuffle(strata)
    appearances = {stratum: Counter() for stratum in strata}
    tier_appearances = {stratum: Counter() for stratum in strata}
    for index in range(0, count, 2):
        stratum = strata[(index // 2) % len(strata)]
        preset, size = stratum
        played = appearances[stratum]
        played_tiers = tier_appearances[stratum]
        choices = [serial for serial in serials if not focus or serial != focus[0]]
        rng.shuffle(choices)
        picks = sorted(choices, key=played.__getitem__)[:2 * size - bool(focus)]
        if focus:
            picks.append(focus[0])
        rng.shuffle(picks)
        units = []
        for serial in picks:
            unit_star = star
            if focus and serial == focus[0]:
                unit_star = focus[1]
            if unit_star is None:
                unit_star = min(rng.sample(STARS, len(STARS)), key=lambda level: played_tiers[serial, level])
            units.append((serial, unit_star))
            played[serial] += 1
            played_tiers[serial, unit_star] += 1
        left, right = units[:size], units[size:]
        bout_seed = rng.getrandbits(64)
        yield preset, star, left, right, bout_seed
        if index + 1 < count:
            yield preset, star, right, left, bout_seed


def _run_shard(task):
    ruleset, fixtures = task
    match = AutoChessMatch(seed=0, ruleset=ruleset)
    results = []
    for preset, star, left, right, bout_seed in fixtures:
        random.seed(bout_seed)
        left_units = [{'serial': serial, 'star': level} for serial, level in left]
        right_units = [{'serial': serial, 'star': level} for serial, level in right]
        outcome = match._run_headless_bout(
            {'units': left_units}, {'units': right_units}, preset, bout_seed, max_steps=None,
        )
        telemetry = {row['uid']: row for row in outcome['telemetry']}
        winner = outcome['winner']
        scores = []
        for team, units in (('Y', left), ('X', right)):
            for index, (serial, level) in enumerate(units):
                row = telemetry[f'{team}_{index}_{serial}']
                points = 0.5 if winner not in ('Y', 'X') else int(winner == team)
                scores.append((f'{serial}:{level}', points, row['dmg_dealt'], row['heal_done']))
        result = (
            tuple(f'{serial}:{level}' for serial, level in left),
            tuple(f'{serial}:{level}' for serial, level in right),
            1.0 if winner == 'Y' else 0.0 if winner == 'X' else 0.5,
        )
        results.append((preset, star, result, scores, outcome['rounds'], outcome['timeout']))
    return results


def _simulate(fixtures, ruleset, workers):
    # Small fixed shards keep slow battles distributed and results in schedule order.
    tasks = [(ruleset, fixtures[i:i + 12]) for i in range(0, len(fixtures), 12)]
    if workers <= 1 or len(tasks) <= 1:
        return [row for task in tasks for row in _run_shard(task)]
    with concurrent.futures.ProcessPoolExecutor(max_workers=min(workers, len(tasks))) as pool:
        return [row for shard in pool.map(_run_shard, tasks) for row in shard]


def _fit_ratings(bouts, keys, lam, anchors=None):
    """Fit the penalized team likelihood with a bounded gradient step."""
    anchors = anchors or {}
    indices = {key: index for index, key in enumerate(keys)}
    samples = []
    curvature = [float(lam)] * len(keys)
    for left, right, outcome in bouts:
        positive = tuple(indices[key] for key in left if key in indices)
        negative = tuple(indices[key] for key in right if key in indices)
        offset = sum(anchors.get(key, 0.0) for key in left) - sum(anchors.get(key, 0.0) for key in right)
        samples.append((positive, negative, outcome, offset))
        for index in positive + negative:
            curvature[index] += 0.25 * (len(positive) + len(negative))

    step = 1.0 / max(1.0, max(curvature, default=1.0))
    ratings = [0.0] * len(keys)
    for _ in range(1200):
        gradient = [-lam * rating for rating in ratings]
        for positive, negative, outcome, offset in samples:
            difference = offset + sum(ratings[index] for index in positive) - sum(ratings[index] for index in negative)
            error = outcome - 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, difference))))
            for index in positive:
                gradient[index] += error
            for index in negative:
                gradient[index] -= error
        if max(map(abs, gradient), default=0.0) * step < 1e-7:
            break
        ratings = [rating + step * slope for rating, slope in zip(ratings, gradient)]
    if not anchors and ratings:
        mean = sum(ratings) / len(ratings)
        ratings = [rating - mean for rating in ratings]
    return dict(zip(keys, ratings))


def fit_bradley_terry(bouts, keys, lam=3.0):
    return _fit_ratings(bouts, keys, lam)


def fit_focus_bradley_terry(focus_serial, bouts, anchor_ratings, lam_focus=3.0):
    keys = [f'{focus_serial}:{star}' for star in STARS]
    anchors = {key: value for key, value in anchor_ratings.items() if key not in keys}
    return {**anchors, **_fit_ratings(bouts, keys, lam_focus, anchors=anchors)}


def _summarize_bouts(results, keys, lam):
    mix_stats = {key: [0, 0, 0, 0] for key in keys}
    peer_stats = {key: [0, 0, 0, 0] for key in keys}
    for _, star, _, scores, _, _ in results:
        stats = mix_stats if star is None else peer_stats
        for key, wins, damage, healing in scores:
            row = stats[key]
            row[0] += 1
            row[1] += wins
            row[2] += damage
            row[3] += healing
    ratings = fit_bradley_terry([row[2] for row in results], keys, lam=lam)
    return mix_stats, peer_stats, ratings


def _win_rate(wins, games):
    return wins / games if games else 0.5


def compute_composite_power(bt_rating, mix_wr, peer_wr):
    bt_prob = 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, bt_rating))))
    return 100.0 * (0.65 * bt_prob + 0.25 * mix_wr + 0.10 * peer_wr), bt_prob


def evaluate_roster(mix_bouts, peer_bouts, workers, seed, lam, ruleset='standard'):
    """Run full-roster mixed-star and same-star benchmarks and score all unit tiers."""
    serials = sorted(ac.UNIT_CATALOG.keys(), key=lambda x: int(x[1:]))
    keys = [f'{s}:{st}' for s in serials for st in (1, 2, 3)]

    fixtures = list(_fixtures(serials, mix_bouts, seed))
    for star in STARS:
        fixtures.extend(_fixtures(serials, peer_bouts, seed + 30000 + star * 1001, star=star))
    results = _simulate(fixtures, ruleset, workers)
    mix_stats, peer_stats, bt_ratings = _summarize_bouts(results, keys, lam)

    rows = []
    exact_powers = {}
    by_unit = {s: {} for s in serials}
    for s in serials:
        meta = ac.UNIT_CATALOG[s]
        base_cost = ac.get_unit_cost(s, ruleset)
        for star in (1, 2, 3):
            k = f'{s}:{star}'
            mg, mw, mdmg, mheal = mix_stats[k]
            pg, pw, pdmg, pheal = peer_stats[k]
            mix_wr = _win_rate(mw, mg)
            peer_wr = _win_rate(pw, pg)
            power, bt_prob = compute_composite_power(bt_ratings[k], mix_wr, peer_wr)
            exact_powers[k] = power
            avg_dmg = (mdmg + pdmg) / max(1, mg + pg)
            avg_heal = (mheal + pheal) / max(1, mg + pg)
            entry = {
                'serial': s,
                'name': meta['name'],
                'star': star,
                'cost': base_cost,
                'gold': base_cost * (3 ** (star - 1)),
                'role': meta['role'],
                'traits': list(meta['traits']),
                'power': round(power, 2),
                'bt_pct': round(bt_prob * 100.0, 1),
                'mix_wr_pct': round(mix_wr * 100.0, 1),
                'peer_wr_pct': round(peer_wr * 100.0, 1),
                'avg_dmg': round(avg_dmg, 1),
                'avg_heal': round(avg_heal, 1),
                'mix_games': mg,
                'mix_wins': mw,
                'peer_games': pg,
                'peer_wins': pw,
            }
            rows.append(entry)
            by_unit[s][star] = entry

    unit_summaries = []
    for s in serials:
        meta = ac.UNIT_CATALOG[s]
        s1, s2, s3 = by_unit[s][1], by_unit[s][2], by_unit[s][3]
        avg_power = (s1['power'] + s2['power'] + s3['power']) / 3.0
        avg_dmg = (s1['avg_dmg'] + s2['avg_dmg'] + s3['avg_dmg']) / 3.0
        avg_heal = (s1['avg_heal'] + s2['avg_heal'] + s3['avg_heal']) / 3.0
        unit_summaries.append({
            'serial': s,
            'name': meta['name'],
            'cost': ac.get_unit_cost(s, ruleset),
            'role': meta['role'],
            'traits': list(meta['traits']),
            'star1': s1,
            'star2': s2,
            'star3': s3,
            'avg_power': round(avg_power, 2),
            'avg_dmg': round(avg_dmg, 1),
            'avg_heal': round(avg_heal, 1),
        })
    unit_summaries.sort(key=lambda u: (-u['avg_power'], u['serial']))

    total_games = len(results)
    return {
        'serials': serials,
        'ruleset': ruleset,
        'seed': seed,
        'rows': sorted(rows, key=lambda r: (-r['power'], r['serial'], r['star'])),
        'by_unit': by_unit,
        'unit_summaries': unit_summaries,
        'bt_ratings': bt_ratings,
        'total_bouts': total_games,
        'mix_bouts': mix_bouts,
        'peer_bouts_per_star': peer_bouts,
        'avg_rounds': round(sum(row[4] for row in results) / max(1, total_games), 2),
        'timeout_rate_pct': round(100.0 * sum(row[5] for row in results) / max(1, total_games), 2),
        'samples_by_format': [
            {'arena': preset, 'team_size': size,
             'mix_bouts': sum(1 for row in results if row[0] == preset and len(row[2][0]) == size and row[1] is None),
             'peer_bouts': {star: sum(1 for row in results if row[0] == preset and len(row[2][0]) == size and row[1] == star)
                            for star in STARS}}
            for preset in PRESETS for size in TEAM_SIZES
        ],
        'five_cost': _five_cost_recommendations(results, serials, keys, exact_powers, lam)
        if ruleset == 'half_hs' else None,
    }


def _five_cost_recommendations(results, serials, keys, powers, lam):
    candidates = [serial for serial in serials if ac.get_unit_cost(serial, 'half_hs') in (4, 5)]
    weights = (0.45, 0.45, 0.10)

    def rank(tier_powers):
        rows = []
        for serial in candidates:
            by_star = [tier_powers[f'{serial}:{star}'] for star in STARS]
            score = sum(power * weight for power, weight in zip(by_star, weights))
            rows.append((score, by_star, serial))
        rows.sort(key=lambda row: (-row[0], -row[1][1], int(row[2][1:])))
        return [{'serial': serial, 'name': ac.UNIT_CATALOG[serial]['name'],
                 'score': round(score, 4), 'tiers': [round(power, 2) for power in by_star]}
                for score, by_star, serial in rows]

    leave_one_out = {}
    for preset in PRESETS:
        mix, peer, ratings = _summarize_bouts([row for row in results if row[0] != preset], keys, lam)
        subset_powers = {
            key: compute_composite_power(
                ratings[key], _win_rate(mix[key][1], mix[key][0]), _win_rate(peer[key][1], peer[key][0]),
            )[0]
            for key in keys
        }
        leave_one_out[preset] = rank(subset_powers)

    ranking = rank(powers)
    return {
        'weights': dict(zip(STARS, weights)),
        'ranking': ranking,
        'recommended': [row['serial'] for row in ranking[:2]],
        'leave_one_arena_out': leave_one_out,
        'shop_probability_proposal': {
            level: {'4': ac.LEVEL_TABLE_HALF_HS[level]['odds'][4] + ac.LEVEL_TABLE_HALF_HS[level]['odds'][5] - share,
                    '5': share}
            for level, share in ((5, 4), (6, 10), (7, 16))
        },
    }


def evaluate_focus(focus_serial, anchor_ratings, focus_mix_per_star, focus_peer_per_star, workers, seed, lam, ruleset='standard'):
    """Run high-precision focused evaluation for a single unit anchored on roster ratings."""
    serials = sorted(ac.UNIT_CATALOG.keys(), key=lambda x: int(x[1:]))
    fixtures = []
    keys = [f'{focus_serial}:{star}' for star in STARS]
    for star in STARS:
        focus = (focus_serial, star)
        fixtures.extend(_fixtures(serials, focus_mix_per_star, seed + 70000 + star * 701, focus=focus))
        fixtures.extend(_fixtures(serials, focus_peer_per_star, seed + 90000 + star * 701, star=star, focus=focus))
    results = _simulate(fixtures, ruleset, workers)
    mix_bouts = [row[2] for row in results]
    mix_by_star = {star: [0, 0, 0, 0] for star in STARS}
    peer_by_star = {star: [0, 0, 0, 0] for star in STARS}
    for _, peer_star, _, scores, _, _ in results:
        stats = mix_by_star if peer_star is None else peer_by_star
        for key, wins, damage, healing in scores:
            if key in keys:
                row = stats[int(key.rsplit(':', 1)[1])]
                row[0] += 1
                row[1] += wins
                row[2] += damage
                row[3] += healing

    scaled_lam = lam * max(0.5, (focus_mix_per_star + focus_peer_per_star) / 100.0)
    r_scaled = fit_focus_bradley_terry(focus_serial, mix_bouts, anchor_ratings, lam_focus=scaled_lam)
    r_raw = fit_focus_bradley_terry(focus_serial, mix_bouts, anchor_ratings, lam_focus=lam)

    tiers = {}
    for star in (1, 2, 3):
        k = f'{focus_serial}:{star}'
        mg, mw, mdmg, mheal = mix_by_star[star]
        pg, pw, pdmg, pheal = peer_by_star[star]
        mix_wr = _win_rate(mw, mg)
        peer_wr = _win_rate(pw, pg)
        p_scaled, bt_scaled = compute_composite_power(r_scaled[k], mix_wr, peer_wr)
        p_raw, bt_raw = compute_composite_power(r_raw[k], mix_wr, peer_wr)
        tiers[star] = {
            'star': star,
            'power': round(p_scaled, 2),
            'power_lam_raw': round(p_raw, 2),
            'bt_pct': round(bt_scaled * 100.0, 1),
            'bt_raw_pct': round(bt_raw * 100.0, 1),
            'mix_wr_pct': round(mix_wr * 100.0, 1),
            'peer_wr_pct': round(peer_wr * 100.0, 1),
            'mix_wins': mw,
            'mix_games': mg,
            'peer_wins': pw,
            'peer_games': pg,
            'avg_dmg': round((mdmg + pdmg) / max(1, mg + pg), 1),
            'avg_heal': round((mheal + pheal) / max(1, mg + pg), 1),
        }

    return {
        'serial': focus_serial,
        'name': ac.UNIT_CATALOG[focus_serial]['name'],
        'cost': ac.get_unit_cost(focus_serial, ruleset),
        'scaled_lam': round(scaled_lam, 2),
        'raw_lam': lam,
        'mix_per_star': focus_mix_per_star,
        'peer_per_star': focus_peer_per_star,
        'avg_rounds': round(sum(row[4] for row in results) / max(1, len(results)), 2),
        'timeout_rate_pct': round(100.0 * sum(row[5] for row in results) / max(1, len(results)), 2),
        'tiers': tiers,
        'avg_power': round(sum(tiers[st]['power'] for st in (1, 2, 3)) / 3.0, 2),
        'avg_power_lam_raw': round(sum(tiers[st]['power_lam_raw'] for st in (1, 2, 3)) / 3.0, 2),
    }


def render_markdown(report_data, star1_only=False):
    lines = [
        f"# 自走棋棋子分星级综合强度评估报告（{report_data.get('ruleset', 'standard')}）",
        '',
        f'- 生成时间：{datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")}',
        f'- 样本规模：混星 {report_data["mix_bouts"]} 场 + 同星 {report_data["peer_bouts_per_star"]}×3 场（共 {report_data["total_bouts"]} 场）'
        f' | 场均回合：{report_data["avg_rounds"]:.2f} | 超时率：{report_data["timeout_rate_pct"]:.2f}%',
        f'- 随机种子：`{report_data["seed"]}`。正式对局 AI，2v2 / 3v3 / 5v5，换边复测。'
        'BT 同时拟合混星与同星结果，超时沿用正式对局判定。',
        '- 评分公式：`Power = 100 × (0.65 × sigmoid(BT) + 0.25 × MixWR + 0.10 × PeerWR)`',
        '',
    ]

    if not star1_only:
        lines.extend([
            '## 1. 全棋子综合强度总榜（按三星均强排序）',
            '',
            '| 排名 | 棋子 | 费 | 定位 | 1★ 强度 (同星胜率) | 2★ 强度 (同星胜率) | 3★ 强度 (同星胜率) | 三星均强 | 场均伤害 | 场均治疗 |',
            '|---:|---|---:|---|---:|---:|---:|---:|---:|---:|',
        ])
        for rank, u in enumerate(report_data['unit_summaries'], 1):
            s1, s2, s3 = u['star1'], u['star2'], u['star3']
            lines.append(
                f'| {rank} | {u["serial"]} {u["name"]} | {u["cost"]}G | {u["role"]} | '
                f'{s1["power"]:.1f} ({s1["peer_wr_pct"]:.1f}%) | '
                f'{s2["power"]:.1f} ({s2["peer_wr_pct"]:.1f}%) | '
                f'{s3["power"]:.1f} ({s3["peer_wr_pct"]:.1f}%) | '
                f'**{u["avg_power"]:.1f}** | {u["avg_dmg"]:.1f} | {u["avg_heal"]:.1f} |'
            )
        lines.append('')

    section_no = 1 if star1_only else 2
    star1_rows = sorted((u['star1'] for u in report_data['unit_summaries']), key=lambda r: (-r['power'], r['serial']))
    lines.extend([
        f'## {section_no}. 1★ 单星强度排行榜',
        '',
        '| 排名 | 棋子 | 费 | 定位 | 1★ 综合强度 | BT 胜率基线 | 混星胜率 | 同星胜率 | 场均伤害 | 场均治疗 |',
        '|---:|---|---:|---|---:|---:|---:|---:|---:|---:|',
    ])
    for rank, r in enumerate(star1_rows, 1):
        lines.append(
            f'| {rank} | {r["serial"]} {r["name"]} | {r["cost"]}G | {r["role"]} | '
            f'**{r["power"]:.1f}** | {r["bt_pct"]:.1f}% | {r["mix_wr_pct"]:.1f}% | {r["peer_wr_pct"]:.1f}% | '
            f'{r["avg_dmg"]:.1f} | {r["avg_heal"]:.1f} |'
        )
    lines.append('')

    if not star1_only:
        lines.extend([
            '## 3. 按费用分档均值对比',
            '',
            '| 费用 | 棋子数 | 1★ 均强 | 2★ 均强 | 3★ 均强 | 三星总均强 |',
            '|---:|---:|---:|---:|---:|---:|',
        ])
        costs = sorted({r['cost'] for r in report_data['rows']})
        for cost in costs:
            for_cost = [r for r in report_data['rows'] if r['cost'] == cost]
            n_units = len({r['serial'] for r in for_cost})
            star_avgs = [
                sum(r['power'] for r in for_cost if r['star'] == st) / max(1, n_units)
                for st in (1, 2, 3)
            ]
            total_avg = sum(r['power'] for r in for_cost) / max(1, len(for_cost))
            lines.append(
                f'| {cost}费 | {n_units} | {star_avgs[0]:.1f} | {star_avgs[1]:.1f} | {star_avgs[2]:.1f} | **{total_avg:.1f}** |'
            )
        lines.append('')

        lines.extend([
            f'## 4. 全池 {len(report_data["rows"])} 档完整强度榜（分棋子×星级）',
            '',
            '| 排名 | 棋子 | 星级 | 基础费 | 升星花费 | 定位 | 羁绊 | 综合强度 | BT | 混星胜率（样本数） | 同星胜率（样本数） | 场均伤害 | 场均治疗 |',
            '|---:|---|---:|---:|---:|---|---|---:|---:|---:|---:|---:|---:|',
        ])
        for rank, r in enumerate(report_data['rows'], 1):
            lines.append(
                f'| {rank} | {r["serial"]} {r["name"]} | {r["star"]}★ | {r["cost"]}G | {r["gold"]}G | '
                f'{r["role"]} | {"/".join(r["traits"])} | **{r["power"]:.1f}** | {r["bt_pct"]:.1f}% | '
                f'{r["mix_wr_pct"]:.1f}%（{r["mix_games"]}） | {r["peer_wr_pct"]:.1f}%（{r["peer_games"]}） | '
                f'{r["avg_dmg"]:.1f} | {r["avg_heal"]:.1f} |'
            )
        lines.append('')

    if not star1_only:
        lines.extend(['## 对局样本分布', '', '| 地图 | 每队人数 | 混星 | 1★ 同星 | 2★ 同星 | 3★ 同星 |',
                      '|---|---:|---:|---:|---:|---:|'])
        for entry in report_data['samples_by_format']:
            peer = entry['peer_bouts']
            lines.append(f'| {entry["arena"]} | {entry["team_size"]} | {entry["mix_bouts"]} | '
                         f'{peer[1]} | {peer[2]} | {peer[3]} |')
        lines.append('')

    five_cost = report_data.get('five_cost')
    if five_cost and not star1_only:
        ranking = five_cost['ranking']
        recommended = '、'.join(row['name'] for row in ranking[:2])
        lines.extend(['## 半变身五费候选', '', f'推荐 **{recommended}**。权重为 1★ 45%、2★ 45%、3★ 10%。',
                      '', '| 棋子 | 1★ | 2★ | 3★ | 加权分 | ' +
                      ' | '.join(f'去掉 {preset}' for preset in PRESETS) + ' |',
                      '|---|---:|---:|---:|---:|---:|---:|---:|'])
        for row in ranking:
            tiers = ' | '.join(f'{power:.2f}' for power in row['tiers'])
            ranks = [
                next(index for index, candidate in enumerate(five_cost['leave_one_arena_out'][preset], 1)
                     if candidate['serial'] == row['serial'])
                for preset in PRESETS
            ]
            lines.append(f'| {row["serial"]} {row["name"]} | {tiers} | {row["score"]:.4f} | '
                         + ' | '.join(map(str, ranks)) + ' |')
        lines.extend(['', '建议将半变身商店从四费档拨给五费档，其他费档概率维持现值。', '',
                      '| 等级 | 四费 | 五费 |', '|---|---:|---:|'])
        for level, odds in five_cost['shop_probability_proposal'].items():
            lines.append(f'| Lv.{level} | {odds["4"]}% | {odds["5"]}% |')
        lines.append('')

    focus = report_data.get('focus')
    if focus:
        lines.extend([
            f'## 专项高精度校准：{focus["serial"]} {focus["name"]} ({focus["cost"]}G)',
            '',
            f'- 专项样本：每星级混星 {focus["mix_per_star"]} 场 + 同星 {focus["peer_per_star"]} 场（场均回合 {focus["avg_rounds"]:.2f}）',
            f'- 对齐先验 `lam={focus["scaled_lam"]}` 三星均强：**{focus["avg_power"]:.2f}**'
            f'（原始 `lam={focus["raw_lam"]}`：**{focus["avg_power_lam_raw"]:.2f}**）',
            '',
            '| 星级 | 综合强度 (对齐先验) | 综合强度 (原始先验) | BT | 混星胜率 | 同星胜率 | 场均伤害 | 场均治疗 |',
            '|---:|---:|---:|---:|---:|---:|---:|---:|',
        ])
        for star in (1, 2, 3):
            t = focus['tiers'][star]
            lines.append(
                f'| {star}★ | **{t["power"]:.2f}** | {t["power_lam_raw"]:.2f} | {t["bt_pct"]:.1f}% | '
                f'{t["mix_wr_pct"]:.1f}% ({t["mix_wins"]}/{t["mix_games"]}) | '
                f'{t["peer_wr_pct"]:.1f}% ({t["peer_wins"]}/{t["peer_games"]}) | '
                f'{t["avg_dmg"]:.1f} | {t["avg_heal"]:.1f} |'
            )
        lines.append('')

    return '\n'.join(lines)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description='Auto-Chess multi-star composite strength rating & calibration tool.')
    parser.add_argument('--ruleset', choices=ac.RULESETS, default=ac.DEFAULT_RULESET)
    parser.add_argument('--mix-bouts', type=int, default=1050, help='Total mixed-star 2v2/3v3/5v5 bouts (default: 1050)')
    parser.add_argument('--peer-bouts', type=int, default=260, help='Same-star bouts per star 1★/2★/3★ (default: 260)')
    parser.add_argument('--workers', type=int, default=4, help='Worker processes for parallel simulation (default: 4)')
    parser.add_argument('--seed', type=int, default=10001, help='Base RNG seed (default: 10001)')
    parser.add_argument('--lam', type=float, default=3.0, help='Bradley-Terry L2 regularization strength (default: 3.0)')
    parser.add_argument('--star1-only', action='store_true', help='Only output the 1★ ranking table')
    parser.add_argument('--focus', type=str, default=None, help='Optional unit serial (e.g. Y12) for focused calibration')
    parser.add_argument('--focus-mix-per-star', type=int, default=250, help='Mixed-star bouts per star in --focus mode')
    parser.add_argument('--focus-peer-per-star', type=int, default=100, help='Same-star bouts per star in --focus mode')
    parser.add_argument('--out-md', type=str, default=None, help='Optional path to write Markdown report')
    parser.add_argument('--out-json', type=str, default=None, help='Optional path to write JSON results')
    args = parser.parse_args(argv)
    if min(args.mix_bouts, args.peer_bouts, args.focus_mix_per_star, args.focus_peer_per_star) < 0:
        parser.error('bout counts must be nonnegative')
    if not math.isfinite(args.lam) or args.lam <= 0:
        parser.error('--lam must be finite and positive')
    return args


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if '--legacy' not in arguments:
        if '--v2' in arguments:
            arguments.remove('--v2')
            from rating_v2 import main as paired_main
        else:
            from rating_v3 import main as paired_main
        return paired_main(arguments, suites=['standard', 'half_hs'])
    arguments.remove('--legacy')
    return legacy_main(arguments)


def legacy_main(argv=None):
    args = parse_args(argv)
    if args.focus:
        focus_serial = args.focus.strip().upper()
        if focus_serial not in ac.UNIT_CATALOG:
            raise SystemExit(f'Unknown serial for --focus: {args.focus}')
    else:
        focus_serial = None

    report_data = evaluate_roster(
        mix_bouts=args.mix_bouts,
        peer_bouts=args.peer_bouts,
        workers=max(1, args.workers),
        seed=args.seed,
        lam=args.lam,
        ruleset=args.ruleset,
    )
    if focus_serial:
        report_data['focus'] = evaluate_focus(
            focus_serial=focus_serial,
            anchor_ratings=report_data['bt_ratings'],
            focus_mix_per_star=args.focus_mix_per_star,
            focus_peer_per_star=args.focus_peer_per_star,
            workers=max(1, args.workers),
            seed=args.seed,
            lam=args.lam,
            ruleset=args.ruleset,
        )

    md_text = render_markdown(report_data, star1_only=args.star1_only)
    print(md_text)

    if args.out_md:
        os.makedirs(os.path.dirname(os.path.abspath(args.out_md)), exist_ok=True)
        with open(args.out_md, 'w', encoding='utf-8') as f:
            f.write(md_text + '\n')

    if args.out_json:
        os.makedirs(os.path.dirname(os.path.abspath(args.out_json)), exist_ok=True)
        payload = {k: v for k, v in report_data.items() if k != 'by_unit'}
        with open(args.out_json, 'w', encoding='utf-8') as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)


if __name__ == '__main__':
    raise SystemExit(main())
