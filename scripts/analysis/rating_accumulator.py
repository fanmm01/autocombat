"""O(1) task ingestion and complete-ring contribution vectors."""

from collections import defaultdict
import statistics


def cell_key(task):
    return (task['panel'], task['suite'], task['star'], task['arena'], task['size'])


class Accumulator:
    def __init__(self):
        self.seen = set()
        self.errors = set()
        self.pending = {}
        self.vectors = defaultdict(dict)
        self.templates = {}
        self.auxiliary = defaultdict(dict)
        self.groups = self.bouts = self.failures = self.cache_hits = 0
        self.worker_seconds = 0.0
        self.telemetry = defaultdict(lambda: defaultdict(lambda: [0, 0.0]))

    def add(self, result):
        task = result['task']
        identifier = task['id']
        if identifier in self.seen:
            return False
        if result.get('error'):
            if identifier not in self.errors:
                self.errors.add(identifier)
                self.groups += 1
                self.failures += 1
            return False
        self.seen.add(identifier)
        if identifier in self.errors:
            self.errors.remove(identifier)
            self.failures -= 1
        else:
            self.groups += 1
        self.cache_hits += bool(result.get('cache_hit'))
        self.worker_seconds += 0 if result.get('cache_hit') else result.get('elapsed', 0)
        self.bouts += len(result.get('bouts', []))
        for bout in result.get('bouts', []):
            serial = task['candidates'][bout['candidate']][0]
            key = (task['phase'], task['panel'], task['suite'], task['star'], serial)
            for metric, value in [
                ('points', bout['points']),
                ('timeout_rate', float(bout['timeout'])),
                ('rounds', bout['rounds']),
            ]:
                item = self.telemetry[key][metric]
                item[0] += 1
                item[1] += value
            for entry in bout.get('telemetry', []):
                for metric, value in entry.items():
                    if isinstance(value, (int, float)):
                        item = self.telemetry[key][metric]
                        item[0] += 1
                        item[1] += value
        if task['kind'] in ('solo', 'upgrade'):
            for ci, (serial, _) in enumerate(task['candidates']):
                if task['kind'] == 'upgrade' and ci == 1:
                    continue
                key = (
                    task['phase'],
                    task['suite'],
                    task['kind'],
                    serial,
                    task['star'],
                    task['arena'],
                    task['size'],
                )
                value = (
                    -result['delta']
                    if task['kind'] == 'upgrade'
                    else result['delta'] * (1 if ci == 0 else -1)
                )
                self.auxiliary[key].setdefault(task['replica'], []).append(value)
            return True
        key = (task['phase'], *cell_key(task), task['replica'])
        pending = self.pending.setdefault(key, {})
        pending[task['edge']] = result
        if len(pending) != task['expected_edges']:
            return True
        if set(pending) != set(range(task['expected_edges'])):
            raise ValueError('Incomplete or malformed reference ring')
        values = defaultdict(list)
        for row in pending.values():
            t = row['task']
            values[t['candidates'][0][0]].append(row['delta'])
            if t['kind'] != 'anchor':
                values[t['candidates'][1][0]].append(-row['delta'])
        expected = 1 if task['kind'] == 'anchor' else 2
        if set(values) != set(task['roster']) or any(len(v) != expected for v in values.values()):
            raise ValueError('Unbalanced candidate incidence')
        vector = {serial: statistics.fmean(v) for serial, v in values.items()}
        if task['kind'] != 'anchor' and abs(sum(vector.values())) > 1e-10:
            raise ValueError('Reference-ring signs do not cancel')
        cell = (task['phase'], *cell_key(task))
        self.vectors[cell][task['replica']] = vector
        self.templates[(cell, task['replica'])] = task.get('template')
        del self.pending[key]
        return True

    def pilot_stats(self, task_results, cell_ids):
        output = {}
        for identifier, cell in cell_ids.items():
            key = ('pilot', cell['panel'], cell['suite'], cell['star'], cell['arena'], cell['size'])
            vectors = list(self.vectors.get(key, {}).values())
            rows = [
                r for r in task_results if not r.get('error') and cell_key(r['task']) == key[1:]
            ]
            per_seed = []
            for row in rows:
                t = row['task']
                if t['kind'] != 'comparison':
                    continue
                differences = []
                for seed in t['seeds']:
                    bouts = [b for b in row['bouts'] if b['seed'] == seed]
                    differences.append(
                        statistics.fmean(b['points'] for b in bouts if b['candidate'] == 0)
                        - statistics.fmean(b['points'] for b in bouts if b['candidate'] == 1)
                    )
                if len(differences) > 1:
                    per_seed.append(statistics.variance(differences))
            roles = list(vectors[0]) if vectors else []
            variance = (
                statistics.fmean(statistics.variance(v[r] for v in vectors) for r in roles)
                if len(vectors) > 1
                else 0.25
            )
            seed_variance = statistics.fmean(per_seed) if per_seed else 0.1
            output[identifier] = dict(
                variance=variance,
                seed_variance=seed_variance,
                ring_worker_seconds=sum(r.get('elapsed', 0) for r in rows) / max(1, len(vectors)),
            )
        return output
