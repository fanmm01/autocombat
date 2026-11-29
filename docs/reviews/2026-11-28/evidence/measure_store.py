"""Bounded SQLite benchmark. No external network requests."""
import json
from pathlib import Path
import statistics
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / 'backend'))


def main():
    from ui_store import Store
    output = {'benchmark': []}
    with tempfile.TemporaryDirectory(prefix='review-store-') as folder:
        for count in (100, 1000, 5000):
            store = Store(Path(folder) / f'{count}.sqlite3')
            store.put_many([('autochess_match', dict(id=str(i), owner='me' if i == 0 else 'other',
                state={'payload': 'x' * 2048})) for i in range(count)])
            times = []
            for _ in range(5):
                started = time.perf_counter()
                matches = [row for row in store.list('autochess_match') if row['owner'] == 'me']
                times.append((time.perf_counter()-started)*1000)
            output['benchmark'].append(dict(stored_rows=count, matching_rows=len(matches),
                payload_bytes_per_row=2048, median_ms=round(statistics.median(times), 3)))
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
