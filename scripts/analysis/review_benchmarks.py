"""Isolated SQLite and 1/4/8-match API measurements; no running service is used."""

from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import platform
import statistics
import sys
import tempfile
import time
import tracemalloc
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from flask import Blueprint, Flask, request
from autochess.autochess_match import AutoChessMatch
from web.ui_autochess import AutoChessUI
from infrastructure.ui_store import Store


def storage_measurements(root):
    output = []
    for count in (100, 1000, 5000):
        store = Store(root / f'archive-{count}.db')
        records = [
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
        store.put_many(records)
        durations = []
        for _ in range(10):
            start = time.perf_counter()
            rows, _ = store.summaries('autochess_match', owner='target')
            durations.append((time.perf_counter() - start) * 1000)
            assert len(rows) == 1 and 'state' not in rows[0]
        with store.connect() as db:
            plan = db.execute(
                'EXPLAIN QUERY PLAN SELECT body FROM record_summaries '
                'WHERE kind=? AND owner=? ORDER BY updated_at DESC,id DESC LIMIT 50',
                ('autochess_match', 'target'),
            ).fetchall()
        output.append(
            dict(
                records=count,
                hit_count=1,
                median_ms=statistics.median(durations),
                p95_ms=sorted(durations)[-1],
                query_plan=plan,
            )
        )
    return output


def concurrent_measurement(root, count):
    app, blueprint = Flask(f'benchmark-{count}'), Blueprint(f'benchmark-{count}', __name__)
    store = Store(root / f'concurrent-{count}.db')
    context = dict(
        session_id=lambda: 'benchmark-owner', body=lambda: request.get_json(), instance='benchmark'
    )
    ui = AutoChessUI(blueprint, context, store)
    app.register_blueprint(blueprint)
    identifiers = []
    for i in range(count):
        match = AutoChessMatch(mode='pve12', seed=130 + i)
        assert match.start_combat(auto_pick_pending=True)[0]
        ui._save_match(match, 'benchmark-owner')
        identifiers.append(match.id)

    def work(identifier):
        client, durations = app.test_client(), []
        for _ in range(12):
            start = time.perf_counter()
            response = client.post(
                f'/api/ui/autochess/matches/{identifier}/action',
                json={'action': 'step_combat', 'steps': 1},
            )
            assert response.status_code == 200, response.get_json()
            durations.append((time.perf_counter() - start) * 1000)
        return durations

    tracemalloc.start()
    start, cpu = time.perf_counter(), time.process_time()
    with ThreadPoolExecutor(max_workers=count) as pool:
        durations = [duration for group in pool.map(work, identifiers) for duration in group]
    elapsed, cpu = time.perf_counter() - start, time.process_time() - cpu
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    return dict(
        matches=count,
        requests=len(durations),
        p50_ms=statistics.median(durations),
        p95_ms=sorted(durations)[int(0.95 * (len(durations) - 1))],
        elapsed_seconds=elapsed,
        cpu_seconds=cpu,
        python_peak_bytes=peak,
    )


def main():
    with tempfile.TemporaryDirectory(prefix='autocombat-benchmark-') as folder:
        root = Path(folder).resolve()
        if not root.name.startswith('autocombat-benchmark-'):
            raise RuntimeError('Unexpected benchmark directory')
        with patch.dict(
            os.environ,
            AUTOCOMBAT_PRIMARY_ADMIN_USERNAME='benchmark_operator',
            AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD='isolated-benchmark-password',
            AUTOCOMBAT_RUNTIME_DIR=str(root),
            AUTOCOMBAT_NO_FILE_LOG='1',
        ):
            result = dict(
                platform=platform.platform(),
                python=sys.version,
                logical_cpus=os.cpu_count(),
                storage=storage_measurements(root),
                concurrency=[concurrent_measurement(root, count) for count in (1, 4, 8)],
                note='Synthetic archive; real one-turn PvE actions; tracemalloc enabled. '
                'Not a production capacity claim; other verification may run concurrently.',
            )
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '.tmpwork/review-performance.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
