"""Pair only frozen v3 validation checkpoints; never subtract unrelated CIs."""

import argparse
import hashlib
import json
from pathlib import Path
import statistics

from rating_design import cells, fingerprint
from rating_economy import decision, recommendation
from rating_inference import stratified_interval
from rating_v2 import atomic_json
from rating_v3 import validate_design


def read_run(folder):
    folder = Path(folder)
    for name, sha in json.loads((folder / 'evidence.json').read_text(encoding='utf-8'))[
        'sha256'
    ].items():
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != sha:
            raise ValueError('Run evidence changed: ' + name)
    read = lambda n: json.loads((folder / n).read_text(encoding='utf-8'))
    vectors = {
        tuple(entry['cell']): {int(k): v for k, v in entry['rings'].items()}
        for entry in read('rings.json')
    }
    return read('manifest.json'), read('design.json'), vectors


def compare(baseline, candidate):
    configs, designs, vectors = map(list, zip(read_run(baseline), read_run(candidate)))
    if fingerprint(designs[0]) != fingerprint(designs[1]):
        raise ValueError('Versions must use the same frozen design via --design-in and anchor bank')
    design = designs[0]
    config = configs[0]
    for cfg in configs:
        validate_design(cfg, design)
        for key in ('seed', 'specs', 'anchor_hash'):
            if cfg[key] != design.get(key, cfg[key]):
                raise ValueError('Frozen design context differs from manifest: ' + key)
    ledger = design['alpha_ledger']
    alpha = ledger['alpha_per_claim_checkpoint']
    families = {}
    for identifier, cell in cells(config).items():
        families.setdefault((cell['panel'], cell['suite'], cell['star']), {})[identifier] = cell
    rows = []
    for family, members in families.items():
        eligible = []
        for k, counts in enumerate(design['checkpoints']):
            if all(
                all(
                    all(
                        i
                        in version.get(
                            ('validate', c['panel'], c['suite'], c['star'], c['arena'], c['size']),
                            {},
                        )
                        for i in range(counts[key])
                    )
                    for key, c in members.items()
                )
                for version in vectors
            ):
                eligible.append(k)
        checkpoint = max(eligible) if eligible else None
        for serial in config['specs'][family[1]]['serials']:
            paired = {}
            weights = dict.fromkeys(members, 1 / len(members))
            for key, c in members.items():
                cell = ('validate', c['panel'], c['suite'], c['star'], c['arena'], c['size'])
                old, new = (version.get(cell, {}) for version in vectors)
                indices = (
                    range(design['checkpoints'][checkpoint][key])
                    if checkpoint is not None
                    else sorted(old.keys() & new.keys())
                )
                paired[key] = [new[i][serial] - old[i][serial] for i in indices]
            estimate = stratified_interval(paired, weights, alpha, bounds=(-2, 2))
            change = 50 * estimate['mean'] if estimate['mean'] is not None else None
            interval = (
                [50 * v for v in estimate['interval']] if checkpoint is not None else [-100, 100]
            )
            economy = []
            for cfg in configs:
                cost = cfg.get('costs', {}).get(family[1], {}).get(serial)
                economy.append(recommendation(50, [0, 100], cost, family[2], **cfg['economy']))
            weight = config['economy']['weight'] if economy[0]['cost'] is not None else 1.0
            offset = (1 - weight) * (
                (economy[1]['cost_score'] or 0) - (economy[0]['cost_score'] or 0)
            )
            half_changes = []
            for parity in (0, 1):
                halves = {k: v[parity::2] for k, v in paired.items()}
                half_changes.append(
                    50 * sum(weights[k] * statistics.fmean(v) for k, v in halves.items())
                    if all(halves.values())
                    else None
                )
            rows.append(
                dict(
                    panel=family[0],
                    suite=family[1],
                    star=family[2],
                    serial=serial,
                    change=change,
                    change_ci=interval,
                    checkpoint=checkpoint,
                    formal=checkpoint is not None,
                    decision=decision(interval, config['epsilon'])
                    if checkpoint is not None
                    else 'unresolved',
                    final_change=weight * change + offset if change is not None else None,
                    final_change_ci=[weight * v + offset for v in interval],
                    split_half_seed_changes=half_changes,
                    split_half_scope='descriptive split of independent validation ring seeds',
                )
            )
    for row in rows:
        peers = [
            r
            for r in rows
            if (r['suite'], r['star'], r['serial']) == (row['suite'], row['star'], row['serial'])
        ]
        row['panel_agreement'] = {
            r['panel']: (
                None
                if r['change'] is None
                else (1 if r['change'] > 0 else -1 if r['change'] < 0 else 0)
            )
            for r in peers
        }
    return dict(
        method='paired-version-change-v3',
        design_hash=fingerprint(design),
        rows=rows,
        alpha_ledger=ledger,
        source_changes={
            k: configs[0].get(k) != configs[1].get(k)
            for k in ('source_hashes', 'weights_hash', 'costs')
        },
        limitation='Relative pool contribution and frozen-data benchmark; no absolute combat-power claim',
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--baseline', type=Path, required=True)
    p.add_argument('--candidate', type=Path, required=True)
    p.add_argument('--output', type=Path, required=True)
    args = p.parse_args()
    report = compare(args.baseline, args.candidate)
    atomic_json(args.output, report)
    print(
        json.dumps(
            dict(rows=len(report['rows']), formal_rows=sum(r['formal'] for r in report['rows']))
        )
    )


if __name__ == '__main__':
    main()
