"""Run bounded, identical review probes against an explicitly selected backend."""

import argparse
import contextlib
import io
import json
import os
from pathlib import Path
import platform
import random
import statistics
import sys
import tempfile
import time
from unittest.mock import patch


def storage_probe(store_class, runtime):
    output = []
    for count in (100, 1000, 5000):
        store = store_class(runtime / f'archive-{count}.sqlite3')
        store.put_many(
            [
                (
                    'autochess_match',
                    dict(
                        id=str(i),
                        owner='target' if i == 0 else 'other',
                        mode='ranked',
                        ruleset='standard',
                        phase='prep',
                        updated_at=i,
                        state={'payload': 'x' * 2048},
                    ),
                )
                for i in range(count)
            ]
        )
        indexed = hasattr(store, 'summaries')

        def query():
            if indexed:
                return store.summaries('autochess_match', owner='target')[0]
            return [row for row in store.list('autochess_match') if row['owner'] == 'target']

        for _ in range(3):
            assert [r['id'] for r in query()] == ['0']
        timings = []
        for _ in range(30):
            started = time.perf_counter()
            assert [r['id'] for r in query()] == ['0']
            timings.append(1000 * (time.perf_counter() - started))
        native_loads, loads = json.loads, []

        def counting_loads(*args, **kwargs):
            loads.append(1)
            return native_loads(*args, **kwargs)

        with patch.object(json, 'loads', side_effect=counting_loads):
            query()
        output.append(
            dict(
                records=count,
                payload_bytes=2048,
                repetitions=30,
                query='indexed summary' if indexed else 'full archive then owner filter',
                matching_ids=['0'],
                median_ms=statistics.median(timings),
                p95_ms=sorted(timings)[28],
                decoded_documents=len(loads),
            )
        )
    return output


def random_probe(match_class):
    restores, ambient, operating = [], [], []
    left, right = {'units': [{'serial': 'Y1', 'star': 1}]}, {'units': [{'serial': 'Y2', 'star': 1}]}
    for seed in range(20261128, 20261148):
        match = match_class(seed=seed)
        for _ in range(3):
            match._roll_shop_for('P1')
        restored = match_class.from_dict(json.loads(json.dumps(match.to_dict())))
        match._roll_shop_for('P1')
        restored._roll_shop_for('P1')
        restores.append(match.commanders['P1']['shop'] == restored.commanders['P1']['shop'])
        initiatives = []
        for outside in (101, 202):
            random.seed(outside)
            candidate = match_class(seed=seed)
            before = candidate._rng.getstate()
            engine = candidate._build_battle_engine(left, right, 'autochess_standard', seed=seed)
            operating.append(before == candidate._rng.getstate())
            initiatives.append(
                [(row['userId'], row.get('initRoll')) for row in engine._get_initiative()]
            )
        ambient.append(initiatives[0] == initiatives[1])
    return dict(
        seeds=list(range(20261128, 20261148)),
        restored_shop_equal=dict(success=sum(restores), trials=len(restores)),
        ambient_rng_independent=dict(success=sum(ambient), trials=len(ambient)),
        operating_rng_unchanged_by_battle=dict(success=sum(operating), trials=len(operating)),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend-root', type=Path, required=True)
    parser.add_argument('--label', required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    backend = args.backend_root.resolve()
    sys.path.insert(0, str(backend))
    with tempfile.TemporaryDirectory(prefix='review-comparison-') as folder:
        runtime = Path(folder)
        os.environ.update(
            AUTOCOMBAT_RUNTIME_DIR=str(runtime),
            AUTOCOMBAT_NO_FILE_LOG='1',
            AUTOCOMBAT_DB_SYNC_PEER='',
            AUTOCOMBAT_DB_SYNC_TOKEN='',
        )
        from infrastructure.ui_store import Store
        from autochess.autochess_match import AutoChessMatch
        from config.combat_defaults import DEFAULTS

        with contextlib.redirect_stdout(io.StringIO()):
            storage = storage_probe(Store, runtime)
            randomness = random_probe(AutoChessMatch)
            match = AutoChessMatch(
                mode='pvp_room',
                seed=17,
                fill_bots=False,
                human_players=[dict(account_id='a', name='A'), dict(account_id='b', name='B')],
            )
            snapshot = json.loads(json.dumps(match.to_dict()))
            ready = match.all_humans_ready()
            allowed, _ = match.handle_action('P2', 'start_combat')
            phase = dict(
                all_ready_before=ready,
                raw_start_allowed=allowed,
                state_unchanged=match.to_dict() == snapshot,
            )
        result = dict(
            label=args.label,
            backend=str(backend),
            platform=platform.platform(),
            python=sys.version,
            storage=storage,
            randomness=randomness,
            multiplayer=phase,
            malformed_3v3=[
                dict(index=i, size=len(team))
                for i, team in enumerate(DEFAULTS['TEAM_TABLES_3V3'])
                if len(team) != 3
            ],
            note='Isolated fixtures; no running service. Both five-hour rating jobs may run concurrently; latency is a developer baseline, not a capacity claim.',
        )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )
    print(
        json.dumps(
            dict(label=args.label, storage=storage, randomness=randomness, multiplayer=phase),
            ensure_ascii=False,
        )
    )


if __name__ == '__main__':
    main()
