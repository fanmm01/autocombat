"""Optional bounded model fitting with persistent, source-keyed diagnostics."""

import hashlib
import json
import multiprocessing
from pathlib import Path
import sqlite3
import time
import zlib

from rating_result_store import fingerprint


def _fit(snapshot, hashes, bank, config, rows, output):
    from rating_worker import worker_init
    from rating_v2 import atomic_json, model_diagnostic

    worker_init(snapshot, hashes, bank)
    cpu = time.process_time()
    model = model_diagnostic(config, rows)
    atomic_json(output, dict(model=model, cpu_seconds=time.process_time() - cpu))


def bounded_model(cache_path, folder, config, bank, rows, deadline, cpu_remaining):
    eligible = sorted(
        (
            r
            for r in rows
            if not r.get('error')
            and r['task']['kind'] == 'comparison'
            and r['task']['panel'] == 'uniform'
        ),
        key=lambda r: r['task']['id'],
    )[:1250]
    key = fingerprint(
        [
            config['source_hashes'],
            config['weights_hash'],
            config['analysis_hash'],
            [(r['task']['id'], r['bouts']) for r in eligible],
        ]
    )
    db = sqlite3.connect(cache_path)
    db.execute('CREATE TABLE IF NOT EXISTS diagnostics (key TEXT PRIMARY KEY, body BLOB NOT NULL)')
    hit = db.execute('SELECT body FROM diagnostics WHERE key=?', (key,)).fetchone()
    if hit:
        value = json.loads(zlib.decompress(hit[0]))
        db.close()
        return dict(status='cached', cpu_seconds=0, model=value)
    timeout = min(30, max(0, deadline - time.time()), max(0, cpu_remaining))
    if timeout < 1 or not eligible:
        db.close()
        return dict(status='insufficient_budget_or_data', cpu_seconds=0)
    output = Path(folder) / 'model-task.json'
    if output.exists():
        output.unlink()
    process = multiprocessing.get_context('spawn').Process(
        target=_fit,
        args=(
            str(Path(folder) / 'backend-snapshot'),
            config['source_hashes'],
            bank,
            config,
            eligible,
            str(output),
        ),
    )
    process.start()
    process.join(timeout)
    if process.is_alive():
        process.terminate()
        process.join(1)
        db.close()
        return dict(status='budget_interrupted', cpu_seconds=timeout)
    if process.exitcode != 0 or not output.exists():
        db.close()
        return dict(status='failed', cpu_seconds=timeout)
    value = json.loads(output.read_text(encoding='utf-8'))
    db.execute(
        'INSERT OR IGNORE INTO diagnostics VALUES (?,?)',
        (key, zlib.compress(json.dumps(value['model'], allow_nan=False).encode(), 3)),
    )
    db.commit()
    db.close()
    return dict(status='computed', **value)
