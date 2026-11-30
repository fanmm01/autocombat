import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/analysis'))
spec = importlib.util.spec_from_file_location(
    'supplement_test', ROOT / 'scripts/analysis/supplement_rating_v3.py'
)
supplement = importlib.util.module_from_spec(spec)
spec.loader.exec_module(supplement)


class SupplementTests(unittest.TestCase):
    def test_missing_prefix_is_not_replaced_by_later_rings_or_duplicate_edges(self):
        import rating_design

        cell = dict(panel='uniform', suite='standard', star=1, arena='a', size=2)
        key = ('uniform', 'standard', 1, 'a', 2)
        acc = SimpleNamespace(vectors={('validate', *key): {0: {}, 2: {}}}, seen={'1:0'})

        def ring(config, cell, replica, phase, repeats, protocol):
            return [dict(id=f'{replica}:{edge}') for edge in range(2)]

        design = dict(checkpoints=[{'c': 2}], repeats={'c': 1}, rng_protocol='legacy')
        with patch.object(rating_design, 'make_ring', side_effect=ring):
            result = supplement.group_status({}, design, acc, {key: [20, 2]}, {'c': cell}, 0)[0]
        self.assertEqual(result['complete_cells'], 0)
        self.assertEqual(result['missing_tasks'], 1)
        self.assertEqual(result['estimated_cpu_seconds'], 10)

    def test_complete_prefix_dispatches_nothing(self):
        import rating_design

        cell = dict(panel='uniform', suite='half_hs', star=3, arena='a', size=5)
        acc = SimpleNamespace(
            vectors={('validate', 'uniform', 'half_hs', 3, 'a', 5): {0: {}, 1: {}}}, seen=set()
        )
        design = dict(checkpoints=[{'c': 2}], repeats={'c': 1}, rng_protocol='legacy')
        with patch.object(
            rating_design, 'make_ring', side_effect=AssertionError('completed ring regenerated')
        ):
            result = supplement.group_status({}, design, acc, {}, {'c': cell}, 0)[0]
        self.assertEqual(result['missing_tasks'], 0)
        self.assertEqual(result['complete_cells'], 1)


if __name__ == '__main__':
    unittest.main()
