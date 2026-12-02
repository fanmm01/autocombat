from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from rigoreval import ClaimSpec, Evaluation, EvaluationPlan, Report, replay_run, write_run
from rigoreval.__main__ import main as cli_main


def new_evaluation():
    return Evaluation(
        EvaluationPlan(
            {'差值': ClaimSpec({'短': 0.5, '长': 0.5}, (-1, 1), 0.1)},
            [{'短': 2, '长': 2}, {'短': 3, '长': 4}],
        )
    )


class ReportExportTests(unittest.TestCase):
    def test_legacy_constructor_and_json_shape(self):
        old_style = Report('abc', None, {}, {}, {})
        with self.assertRaises(TypeError):
            old_style.received_counts['x'] = 1
        with self.assertRaises(TypeError):
            old_style.next_missing['x'] = 0
        exported = json.loads(json.dumps(old_style.to_dict(), allow_nan=False))
        self.assertEqual(
            exported,
            {
                'schema': 1,
                'plan_id': 'abc',
                'checkpoint': None,
                'sample_counts': {},
                'available_prefix': {},
                'received_counts': {},
                'next_checkpoint': None,
                'next_missing': {},
                'estimates': {},
            },
        )

    def test_buffered_partial_and_complete_progress(self):
        evaluation = new_evaluation()
        empty = evaluation.report()
        evaluation.add_block('短', 1, {'差值': 0.5})
        buffered = evaluation.report()
        self.assertEqual(empty.available_prefix, buffered.available_prefix)
        self.assertEqual(empty.received_counts, {'短': 0, '长': 0})
        self.assertEqual(buffered.received_counts, {'短': 1, '长': 0})
        self.assertEqual(buffered.next_checkpoint, 1)
        self.assertEqual(buffered.next_missing, {'短': 0, '长': 0})
        evaluation.add_block('短', 0, {'差值': 0})
        self.assertEqual(evaluation.report().next_missing, {'短': None, '长': 0})
        for index in (0, 1):
            evaluation.add_block('长', index, {'差值': 0.5})
        first = evaluation.report()
        self.assertEqual(first.checkpoint, 1)
        self.assertEqual(first.next_checkpoint, 2)
        self.assertEqual(first.next_missing, {'短': 2, '长': 2})
        evaluation.add_block('短', 2, {'差值': 0})
        for index in (3, 2):
            evaluation.add_block('长', index, {'差值': 0})
        final = evaluation.report()
        self.assertEqual(final.checkpoint, 2)
        self.assertIsNone(final.next_checkpoint)
        self.assertEqual(final.next_missing, {'短': None, '长': None})
        exported = final.to_dict()
        self.assertEqual(json.loads(json.dumps(exported, allow_nan=False)), exported)
        exported['estimates']['差值']['interval'][0] = 99
        exported['received_counts']['短'] = 99
        self.assertLess(final.estimates['差值'].interval[0], 99)
        self.assertEqual(final.received_counts['短'], 3)
        self.assertEqual(buffered.received_counts, {'短': 1, '长': 0})


class ReplayTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.path = self.root / 'run'
        self.log = self.path / 'blocks.jsonl'
        self.evaluation = new_evaluation()

    def save(self, path=None):
        write_run(
            path or self.path,
            self.evaluation,
            run_id='实验',
            evaluator_version='candidate-v2',
            root_seed=-42,
        )

    def existing_run(self):
        for stratum, index, score in (('长', 1, 0.25), ('短', 0, -0.5), ('长', 0, 0.5)):
            self.evaluation.add_block(stratum, index, {'差值': score})
        self.save()
        return [json.loads(line) for line in self.log.read_bytes().splitlines()]

    def write_rows(self, rows):
        data = b''.join(json.dumps(row, ensure_ascii=False).encode('utf-8') + b'\n' for row in rows)
        self.log.write_bytes(data)

    def test_empty_and_no_overwrite(self):
        self.save()
        metadata = replay_run(self.path).metadata
        self.assertEqual(metadata.block_count, 0)
        self.assertEqual(replay_run(self.path).evaluation.report(), self.evaluation.report())
        with self.assertRaises(FileExistsError):
            self.save()
        self.assertEqual(replay_run(self.path).metadata, metadata)

    def test_sorting_reordering_and_identical_replay(self):
        header, *blocks = self.existing_run()
        keys = [(row['stratum'], row['index']) for row in blocks]
        self.assertEqual(keys, sorted(keys))
        self.write_rows([header, *reversed(blocks), blocks[0]])
        run = replay_run(self.path)
        self.assertEqual(run.metadata.to_dict(), header)
        self.assertEqual(run.evaluation.report(), self.evaluation.report())

    def test_resume_retains_buffered_blocks(self):
        self.evaluation.add_block('短', 1, {'差值': 0.25})
        self.save()
        run = replay_run(self.path)
        self.assertIsNone(run.evaluation.report().checkpoint)
        self.assertEqual(run.evaluation.report().received_counts['短'], 1)
        for stratum, index in (('短', 0), ('长', 0), ('长', 1)):
            run.evaluation.add_block(stratum, index, {'差值': 0})
            self.evaluation.add_block(stratum, index, {'差值': 0})
        second = self.root / 'resumed'
        write_run(
            second,
            run.evaluation,
            run_id=run.metadata.run_id,
            evaluator_version=run.metadata.evaluator_version,
            root_seed=run.metadata.root_seed,
        )
        self.assertEqual(replay_run(second).evaluation.report(), self.evaluation.report())
        self.assertEqual(run.evaluation.report().checkpoint, 1)
        self.assertEqual(run.plan, self.evaluation.plan)
        self.assertEqual(run.evaluation.plan, self.evaluation.plan)
        self.assertTrue(run.evaluation.has_block('短', 1))
        self.assertFalse(run.evaluation.has_block('短', 2))

    def test_wrong_plan_fingerprint(self):
        self.existing_run()
        path = self.path / 'plan.json'
        document = json.loads(path.read_bytes())
        document['alpha'] = 0.1
        path.write_text(json.dumps(document), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, r'blocks.jsonl:1:.*fingerprint'):
            replay_run(self.path)

    def test_replay_rejects_duplicate_checkpoints_in_plan_json(self):
        self.existing_run()
        path = self.path / 'plan.json'
        document = json.loads(path.read_bytes())
        document['checkpoints'] = [document['checkpoints'][0], *document['checkpoints']]
        path.write_text(json.dumps(document), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, r'plan.json:.*duplicate checkpoints'):
            replay_run(self.path)

    def test_write_run_cleans_up_on_partial_failure(self):
        self.evaluation.add_block('短', 0, {'差值': 0.25})
        target = self.root / 'retryable'
        calls = 0

        import rigoreval._replay as replay_module

        original_write = replay_module._write_atomic

        def fail_on_second(path, chunks):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise OSError('simulated disk full')
            return original_write(path, chunks)

        with mock.patch.object(replay_module, '_write_atomic', side_effect=fail_on_second):
            with self.assertRaisesRegex(OSError, 'simulated disk full'):
                self.save(target)
        self.assertFalse(target.exists())
        self.save(target)
        self.assertEqual(replay_run(target).evaluation.report(), self.evaluation.report())

    def test_mixed_run_conflicting_replay_invalid_and_changed_records(self):
        header, *blocks = self.existing_run()
        block = blocks[0]
        trials = (
            ([header, dict(block, run_id='other'), *blocks[1:]], r':2:.*another run'),
            ([header, *blocks, dict(block, values={'差值': 1})], r':5:.*conflicting'),
            ([header, dict(block, index=True), *blocks[1:]], r':2:.*index'),
            ([header, dict(block, values={'差值': 1}), *blocks[1:]], r':1:.*digest'),
            ([header, *blocks[:-1]], r':1:.*expected 3 unique blocks, found 2'),
            ([dict(header, schema=True), *blocks], r':1:.*schema'),
        )
        for rows, error in trials:
            with self.subTest(error=error):
                self.write_rows(rows)
                with self.assertRaisesRegex(ValueError, 'blocks.jsonl' + error):
                    replay_run(self.path)

    def test_malformed_lines_and_unpublished_run(self):
        self.existing_run()
        header = self.log.read_bytes().splitlines(keepends=True)[0]
        for line in (b'{"type":', b'\xff', b'{"index":1,"index":2}\n', b'{"values":NaN}'):
            with self.subTest(line=line):
                self.log.write_bytes(header + line)
                with self.assertRaisesRegex(ValueError, r'blocks.jsonl:2:'):
                    replay_run(self.path)
        self.log.rename(self.log.with_suffix('.jsonl.tmp'))
        with self.assertRaises(FileNotFoundError):
            replay_run(self.path)

    def test_command_output_and_error(self):
        header, *_ = self.existing_run()
        command = [sys.executable, '-m', 'rigoreval', 'replay', str(self.path)]
        good = subprocess.run(command, capture_output=True, check=True)
        self.assertEqual(good.stderr, b'')
        self.assertEqual(
            json.loads(good.stdout),
            {
                'metadata': header,
                'report': self.evaluation.report().to_dict(),
            },
        )
        with self.log.open('ab') as stream:
            stream.write(b'corrupt\n')
        bad = subprocess.run(command, capture_output=True)
        self.assertEqual(bad.returncode, 2)
        self.assertEqual(bad.stdout, b'')
        self.assertIn(b'blocks.jsonl:5:', bad.stderr)

    def test_cli_main_supports_text_stdout_without_buffer(self):
        header, *_ = self.existing_run()
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = cli_main(['replay', str(self.path)])
        self.assertEqual(code, 0)
        self.assertEqual(
            json.loads(buf.getvalue()),
            {'metadata': header, 'report': self.evaluation.report().to_dict()},
        )


if __name__ == '__main__':
    unittest.main()
