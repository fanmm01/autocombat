"""Compare code revisions using identical replacement fixtures and paired blocks."""

import argparse
import json
from pathlib import Path
import statistics

from rating_v2 import atomic_json, empirical_bernstein, load_results, summarize, validate_schedule


def compare(baseline, candidate, confidence=0.95):
    if not 0.5 < confidence < 1:
        raise ValueError('confidence 必须位于 (0.5, 1)')
    folders = [Path(baseline), Path(candidate)]
    configs = [
        json.loads((folder / 'manifest.json').read_text(encoding='utf-8')) for folder in folders
    ]
    records = [
        {r['task']['id']: r for r in load_results(folder) if not r.get('error')}
        for folder in folders
    ]
    # Validate contexts independently of code, weights, settings and prices:
    # those are precisely the version changes this command is intended to test.
    for config, rows in zip(configs, records):
        validate_schedule(dict(manifest=config, tasks=[r['task'] for r in rows.values()]), config)
    shared = sorted(records[0].keys() & records[1].keys())
    validate_schedule(
        dict(manifest=configs[0], tasks=[records[0][k]['task'] for k in shared]), configs[1]
    )
    for key in shared:
        if records[0][key]['task'] != records[1][key]['task']:
            raise ValueError('同一任务 ID 的背景或种子不同')
    reports = [
        summarize(config, [rows[k] for k in shared], diagnostics=False)
        for config, rows in zip(configs, records)
    ]
    indexed = [
        {(r['suite'], r['star'], r['serial']): r for r in report['rows']} for report in reports
    ]
    targets = sum(
        len(s['serials']) * len(s['stars']) * len(s['strata']) for s in configs[0]['specs'].values()
    )
    alpha = (1 - confidence) / max(1, targets)
    rows = []
    for key, before in indexed[0].items():
        after = indexed[1][key]
        strata = []
        for left, right in zip(before['strata'], after['strata']):
            old = dict(zip(left['block_ids'], left['values']))
            new = dict(zip(right['block_ids'], right['values']))
            blocks = sorted(old.keys() & new.keys())
            # Paired change is in [-2, 2]; rescale before using [-1, 1] bounds.
            values = [(new[b] - old[b]) / 2 for b in blocks]
            mean, low, high = empirical_bernstein(values, alpha)
            strata.append(
                dict(
                    arena=left['arena'],
                    size=left['size'],
                    blocks=len(blocks),
                    change_pp=200 * mean,
                    low_pp=200 * low,
                    high_pp=200 * high,
                )
            )
        covered = all(s['blocks'] >= 2 for s in strata)
        lower = statistics.fmean(s['low_pp'] for s in strata)
        upper = statistics.fmean(s['high_pp'] for s in strata)
        rows.append(
            dict(
                suite=key[0],
                star=key[1],
                serial=key[2],
                contribution_change_pp=statistics.fmean(s['change_pp'] for s in strata)
                if covered
                else None,
                contribution_change_ci_pp=[lower, upper],
                score_change=statistics.fmean(s['change_pp'] for s in strata) / 2
                if covered
                else None,
                status='estimated' if covered else 'insufficient_evidence',
                direction='increase'
                if covered and lower > 0
                else 'decrease'
                if covered and upper < 0
                else 'unresolved',
                strata=strata,
            )
        )
    changed = [
        field
        for field in sorted(configs[0].keys() | configs[1].keys())
        if configs[0].get(field) != configs[1].get(field)
    ]
    return dict(
        method='paired-version-change-v2',
        baseline_manifest=configs[0],
        candidate_manifest=configs[1],
        changed_manifest_fields=changed,
        shared_groups=len(shared),
        unmatched_groups=[len(r) - len(shared) for r in records],
        confidence=confidence,
        rows=rows,
        note='相对同版本参考角色池的贡献变化；不是对冻结对手的绝对战力变化。'
        '区间覆盖零表示方向未定，不证明相等。',
    )


def markdown(report):
    lines = [
        '# 跨版本配对贡献变化',
        '',
        report['note'],
        '',
        f'共同对照组：{report["shared_groups"]}；未配对组：{report["unmatched_groups"]}。',
        '',
        '| 模式 | 角色 | 星级 | 贡献变化（百分点） | 同时序贯区间 | 方向 |',
        '| --- | --- | --- | --- | --- | --- |',
    ]
    for row in report['rows']:
        value = row['contribution_change_pp']
        low, high = row['contribution_change_ci_pp']
        lines.append(
            f'| {row["suite"]} | {row["serial"]} | {row["star"]} | '
            f'{f"{value:+.1f}" if value is not None else "证据不足"} | '
            f'[{low:.1f}, {high:.1f}] | {row["direction"]} |'
        )
    return '\n'.join(lines) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path, required=True)
    parser.add_argument('--candidate', type=Path, required=True)
    parser.add_argument('--out-json', type=Path, required=True)
    parser.add_argument('--out-md', type=Path, required=True)
    parser.add_argument('--confidence', type=float, default=0.95)
    args = parser.parse_args()
    report = compare(args.baseline, args.candidate, args.confidence)
    atomic_json(args.out_json, report)
    args.out_md.parent.mkdir(parents=True, exist_ok=True)
    args.out_md.write_text(markdown(report), encoding='utf-8')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
