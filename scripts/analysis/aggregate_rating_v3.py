"""Deduplicate compatible runs into an explicitly exploratory aggregate."""

import argparse
import copy
import json
from pathlib import Path

from rating_accumulator import Accumulator, cell_key
from rating_inference import alpha_ledger
from rating_report import build_report, write_report
from rating_result_store import read_journal, fingerprint
from rating_v2 import atomic_json
from rating_v3 import claims, export_vectors


def aggregate(paths, output):
    acc = Accumulator()
    config = None
    protocol = None
    groups = {}
    edges = {}
    inputs = []
    for path in map(Path, paths):
        cfg = json.loads((path / 'manifest.json').read_text(encoding='utf-8'))
        design = json.loads((path / 'design.json').read_text(encoding='utf-8'))
        if config is not None:
            for key in (
                'source_hashes',
                'weights_hash',
                'settings',
                'specs',
                'roles',
                'anchor_hash',
                'economy',
            ):
                if cfg[key] != config[key]:
                    raise ValueError('Incompatible aggregate: ' + key)
            if design['rng_protocol'] != protocol:
                raise ValueError('Random protocols differ')
        else:
            config = cfg
            protocol = design['rng_protocol']
        inputs.append(dict(folder=str(path.resolve()), design_hash=fingerprint(design)))
        for original in read_journal(path / 'results.jsonl'):
            if original['task']['phase'] != 'validate':
                continue
            result = copy.deepcopy(original)
            task = result['task']
            namespace = (cfg['seed'], original['task']['phase'], original['task']['replica'])
            replica = groups.setdefault(namespace, len(groups))
            incident = (
                namespace,
                cell_key(task),
                task.get('edge'),
                task['kind'],
                tuple(s for s, _ in task['candidates']),
            )
            previous = edges.get(incident)
            if previous is not None and previous.get('bouts') != original.get('bouts'):
                raise ValueError(
                    'Overlapping ring observations differ; cannot count seed repeats twice'
                )
            edges[incident] = original
            task.update(phase='historical', replica=replica)
            acc.add(result)
    if config is None:
        raise ValueError('No run inputs')
    design = dict(
        alpha_ledger=alpha_ledger(claims(config), confidence=config['confidence']), checkpoints=[]
    )
    report = build_report(config, design, acc, historical=True)
    report['aggregate_inputs'] = inputs
    report['limitations'].append(
        'Post-hoc pooled validation data: no new simultaneous confirmation claim'
    )
    output = Path(output)
    output.mkdir(parents=True, exist_ok=False)
    write_report(output, report)
    atomic_json(output / 'rings.json', export_vectors(acc))
    return report


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--v3-dir', nargs='+', required=True)
    p.add_argument('--output', type=Path, required=True)
    args = p.parse_args(argv)
    report = aggregate(args.v3_dir, args.output)
    print(json.dumps(report['totals']))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
