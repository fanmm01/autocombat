"""Three-panel estimates, finite-checkpoint claims and transparent utility."""

import csv
import json
from pathlib import Path
import statistics
import time

from rating_design import cells, fingerprint
from rating_economy import recommendation
from rating_inference import bootstrap_vectors, stratified_interval


def group_cells(config):
    groups = {}
    for identifier, cell in cells(config).items():
        groups.setdefault((cell['panel'], cell['suite'], cell['star']), {})[identifier] = cell
    return groups


def series_for(acc, phase, cell, counts=None):
    key = (phase, cell['panel'], cell['suite'], cell['star'], cell['arena'], cell['size'])
    vectors = acc.vectors.get(key, {})
    if counts is None:
        return [vectors[i] for i in sorted(vectors)]
    return [vectors[i] for i in range(counts) if i in vectors]


def family_checkpoint(acc, config, design, family):
    members = group_cells(config)[family]
    eligible = []
    for index, checkpoint in enumerate(design['checkpoints']):
        if all(
            len(series_for(acc, 'validate', cell, checkpoint[identifier])) == checkpoint[identifier]
            for identifier, cell in members.items()
        ):
            eligible.append(index)
    return max(eligible) if eligible else None


def precision_reached(config, design, acc, epsilon):
    alpha = design['alpha_ledger']['alpha_per_claim_checkpoint']
    for family, members in group_cells(config).items():
        if family[0] != 'uniform':
            continue
        checkpoint = family_checkpoint(acc, config, design, family)
        if checkpoint is None:
            return False
        count = design['checkpoints'][checkpoint]
        weights = dict.fromkeys(members, 1 / len(members))
        for serial in config['specs'][family[1]]['serials']:
            series = {
                key: [v[serial] for v in series_for(acc, 'validate', cell, count[key])]
                for key, cell in members.items()
            }
            estimate = stratified_interval(series, weights, alpha)
            lo, hi = estimate['interval']
            mean = estimate['mean']
            if mean is None or 50 * max(mean - lo, hi - mean) > epsilon:
                return False
    return True


def build_report(config, design, acc, historical=False, diagnostics_seconds=30):
    rows = []
    alpha = design['alpha_ledger']['alpha_per_claim_checkpoint']
    diagnostic_deadline = time.monotonic() + diagnostics_seconds
    for family, members in group_cells(config).items():
        panel, suite, star = family
        checkpoint = None if historical else family_checkpoint(acc, config, design, family)
        phase = (
            'historical'
            if historical
            else (
                'validate'
                if checkpoint is not None
                or any(series_for(acc, 'validate', c) for c in members.values())
                else 'explore'
            )
        )
        counts = design['checkpoints'][checkpoint] if checkpoint is not None else None
        vectors = {
            key: series_for(acc, phase, cell, counts[key] if counts else None)
            for key, cell in members.items()
        }
        weights = dict.fromkeys(members, 1 / len(members))
        diagnostic = {}
        if time.monotonic() < diagnostic_deadline and all(len(v) >= 2 for v in vectors.values()):
            diagnostic = bootstrap_vectors(
                vectors, weights, int(fingerprint(family)[:16], 16), 200, diagnostic_deadline
            )
        for serial in config['specs'][suite]['serials']:
            series = {key: [v[serial] for v in vector] for key, vector in vectors.items()}
            estimate = stratified_interval(series, weights, alpha)
            score = 50 + 50 * estimate['mean'] if estimate['mean'] is not None else None
            formal = checkpoint is not None and estimate['status'] == 'estimated' and not historical
            # Exploration is not silently substituted into a confirmation CI.
            interval = [50 + 50 * v for v in estimate['interval']] if formal else [0.0, 100.0]
            diagnostic_ci = (
                [50 + 50 * v for v in diagnostic[serial]] if serial in diagnostic else None
            )
            cost = config.get('costs', {}).get(suite, {}).get(serial)
            economy = recommendation(score, interval, cost, star, **config['economy'])
            rows.append(
                dict(
                    panel=panel,
                    suite=suite,
                    star=star,
                    serial=serial,
                    score=score,
                    score_ci=interval,
                    formal=formal,
                    checkpoint=checkpoint,
                    inference='fixed-checkpoint-stratified-hoeffding-v1'
                    if formal
                    else 'exploratory-only',
                    phase=phase,
                    independent_rings={k: len(v) for k, v in series.items()},
                    variance=estimate['variance'],
                    bootstrap_diagnostic_ci=diagnostic_ci,
                    economy=economy,
                    telemetry={
                        m: value[1] / value[0]
                        for m, value in acc.telemetry.get(
                            (phase, panel, suite, star, serial), {}
                        ).items()
                        if value[0]
                    },
                    telemetry_scope='All recorded candidate bouts in the displayed phase; diagnostic, not checkpoint-only',
                    leave_one_stratum_out=[
                        50
                        + 50
                        * statistics.fmean(
                            statistics.fmean(v) for k, v in series.items() if k != omitted
                        )
                        for omitted in series
                        if len(series) > 1 and all(series.values())
                    ],
                )
            )
    # Weight sensitivity ranks are within a panel/ruleset/star, never across stars.
    for family in group_cells(config):
        selected = [r for r in rows if (r['panel'], r['suite'], r['star']) == family]
        for row in selected:
            ranks = []
            for i, item in enumerate(row['economy']['sensitivity']):
                if item['score'] is not None:
                    ranks.append(
                        1
                        + sum(
                            other['economy']['sensitivity'][i]['score'] is not None
                            and other['economy']['sensitivity'][i]['score'] > item['score']
                            for other in selected
                        )
                    )
            row['economy']['rank_sensitivity'] = [min(ranks), max(ranks)] if ranks else None
    auxiliary = []
    for key, blocks in acc.auxiliary.items():
        phase, suite, kind, serial, star, arena, size = key
        vals = [statistics.fmean(v) for v in blocks.values() if kind != 'solo' or len(v) == 2]
        auxiliary.append(
            dict(
                phase=phase,
                suite=suite,
                kind=kind,
                serial=serial,
                star=star,
                arena=arena,
                size=size,
                rings=len(vals),
                mean=statistics.fmean(vals) if vals else None,
                inference='descriptive-only; sparse rotating strata are not extrapolated',
            )
        )
    template_breakdown = []
    for key, rings in acc.vectors.items():
        if key[1] != 'archetype':
            continue
        for replica, vector in rings.items():
            template_breakdown.append(
                dict(
                    cell=list(key),
                    replica=replica,
                    template=acc.templates.get((key, replica)),
                    values=vector,
                )
            )
    return dict(
        schema=3,
        method='paired-replacement-v3',
        score_version='paired-replacement-v2',
        config=config,
        design_hash=fingerprint(design),
        rows=rows,
        auxiliary=auxiliary,
        template_breakdown=template_breakdown,
        totals=dict(
            groups=acc.groups,
            bouts=acc.bouts,
            failed_groups=acc.failures,
            cache_hits=acc.cache_hits,
            worker_seconds=acc.worker_seconds,
            incomplete_rings=len(acc.pending),
        ),
        historical_reanalysis=historical,
        limitations=[
            'Scores compare only within a ruleset and star',
            'Economic utility uses static costs, not acquisition probabilities',
            'Bootstrap and leave-one-stratum-out are diagnostic only',
            'Frozen benchmark data does not freeze engine rule semantics',
            'Missing formal coverage remains unresolved',
        ],
    )


def write_report(folder, report):
    from rating_v2 import atomic_json

    folder = Path(folder)
    atomic_json(folder / 'report.json', report)
    fields = [
        'panel',
        'suite',
        'star',
        'serial',
        'score',
        'score_ci',
        'formal',
        'checkpoint',
        'final_score',
        'final_ci',
        'cost',
        'cost_score',
        'rank_sensitivity',
    ]
    with (folder / 'scores.csv').open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fields, extrasaction='ignore')
        writer.writeheader()
        for row in report['rows']:
            e = row['economy']
            writer.writerow(
                dict(
                    row,
                    final_score=e['score'],
                    final_ci=e['interval'],
                    cost=e['cost'],
                    cost_score=e['cost_score'],
                    rank_sensitivity=e.get('rank_sensitivity'),
                )
            )
    lines = [
        '# 强度评测 v3',
        '',
        '主分为配对替换贡献；综合推荐分默认 70% 战斗 + 30% 成本可负担性。',
        '同模式、同星级内比较。静态成本不等于完整运营。正式区间与诊断区间分开。',
        '',
        '| 视角 | 模式 | 星级 | 角色 | 战斗分 | 综合分 | 正式验证 | 区间 |',
        '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ]
    for row in report['rows']:
        value = lambda v: '证据不足' if v is None else f'{v:.2f}'
        lines.append(
            f'| {row["panel"]} | {row["suite"]} | {row["star"]} | {row["serial"]} | {value(row["score"])} | {value(row["economy"]["score"])} | {row["formal"]} | {row["score_ci"]} |'
        )
    lines += [
        '',
        '## 资源与边界',
        '',
        json.dumps(report['totals'], ensure_ascii=False),
        json.dumps(report.get('resources', {}), ensure_ascii=False),
        '',
        *report['limitations'],
    ]
    (folder / 'report.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
