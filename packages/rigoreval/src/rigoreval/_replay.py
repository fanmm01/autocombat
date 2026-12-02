"""Versioned snapshots of evaluation plans and their accepted blocks."""

import hashlib
import json
import os
import shutil
from collections.abc import Iterable, Mapping
from dataclasses import asdict, dataclass
from os import PathLike
from pathlib import Path
from typing import Any

from ._evaluation import Evaluation
from ._plan import EvaluationPlan, _json_bytes, _label


_SCHEMA = 1
_HEADER_FIELDS = {
    'schema',
    'type',
    'plan_id',
    'run_id',
    'evaluator_version',
    'root_seed',
    'block_count',
    'blocks_sha256',
}
_BLOCK_FIELDS = {'type', 'run_id', 'stratum', 'index', 'values'}


@dataclass(frozen=True, slots=True)
class RunMetadata:
    """Identity and integrity information stored in a run header."""

    plan_id: str
    run_id: str
    evaluator_version: str
    root_seed: int
    block_count: int
    blocks_sha256: str

    def to_dict(self) -> dict[str, object]:
        return {'schema': _SCHEMA, 'type': 'run', **asdict(self)}


@dataclass(frozen=True, slots=True)
class ReplayedRun:
    """A verified snapshot and the evaluation that can accept further blocks."""

    metadata: RunMetadata
    evaluation: Evaluation

    @property
    def plan(self) -> EvaluationPlan:
        """Return the verified evaluation plan."""
        return self.evaluation.plan


def _validate_identity(
    run_id: object, evaluator_version: object, root_seed: object
) -> tuple[str, str, int]:
    normalized_run_id = _label(run_id, 'run_id')
    normalized_version = _label(evaluator_version, 'evaluator_version')
    if type(root_seed) is not int:
        raise ValueError('root_seed must be an integer')
    return normalized_run_id, normalized_version, root_seed


def _block_line(run_id: str, stratum: str, index: int, values: Mapping[str, float]) -> bytes:
    return (
        _json_bytes(
            {
                'type': 'block',
                'run_id': run_id,
                'stratum': stratum,
                'index': index,
                'values': dict(values),
            }
        )
        + b'\n'
    )


def _block_digest(run_id: str, blocks: Iterable[tuple[str, int, Mapping[str, float]]]) -> str:
    digest = hashlib.sha256()
    for stratum, index, values in blocks:
        digest.update(_block_line(run_id, stratum, index, values))
    return digest.hexdigest()


def _write_atomic(target: Path, chunks: Iterable[bytes]) -> None:
    pending = target.with_name(target.name + '.tmp')
    with pending.open('xb') as stream:
        for chunk in chunks:
            stream.write(chunk)
        stream.flush()
        os.fsync(stream.fileno())
    pending.replace(target)


def write_run(
    path: str | PathLike[str],
    evaluation: Evaluation,
    *,
    run_id: str,
    evaluator_version: str,
    root_seed: int,
) -> None:
    """Export every accepted block into a new run directory."""
    run_id, evaluator_version, root_seed = _validate_identity(run_id, evaluator_version, root_seed)
    if not isinstance(evaluation, Evaluation):
        raise ValueError('evaluation must be an Evaluation')
    directory = Path(path)
    plan = evaluation.plan
    blocks = list(evaluation._iter_blocks())
    plan_bytes = _json_bytes(plan.to_dict()) + b'\n'
    block_lines = [_block_line(run_id, stratum, index, values) for stratum, index, values in blocks]
    digest = hashlib.sha256()
    for line in block_lines:
        digest.update(line)
    metadata = RunMetadata(
        plan.plan_id,
        run_id,
        evaluator_version,
        root_seed,
        len(blocks),
        digest.hexdigest(),
    )
    header = _json_bytes(metadata.to_dict()) + b'\n'

    directory.mkdir()
    try:
        _write_atomic(directory / 'plan.json', (plan_bytes,))
        _write_atomic(directory / 'blocks.jsonl', (header, *block_lines))
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise


def _parse_object(data: bytes) -> dict[str, Any]:
    def unique_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f'duplicate JSON field {key!r}')
            result[key] = value
        return result

    def invalid_constant(value: str) -> Any:
        raise ValueError(f'invalid JSON constant {value}')

    try:
        result = json.loads(
            data.decode('utf-8'), object_pairs_hook=unique_keys, parse_constant=invalid_constant
        )
    except RecursionError as error:
        raise ValueError('JSON nesting is too deep') from error
    if not isinstance(result, dict):
        raise ValueError('expected a JSON object')
    return result


def _read_header(data: bytes, plan: EvaluationPlan) -> RunMetadata:
    header = _parse_object(data)
    if type(header.get('schema')) is not int or header['schema'] != _SCHEMA:
        raise ValueError('unsupported run schema')
    if header.keys() != _HEADER_FIELDS or header['type'] != 'run':
        raise ValueError('invalid run header')
    if header['plan_id'] != plan.plan_id:
        raise ValueError('plan fingerprint does not match plan.json')
    run_id, evaluator_version, root_seed = _validate_identity(
        header['run_id'], header['evaluator_version'], header['root_seed']
    )
    count = header['block_count']
    if type(count) is not int or count < 0:
        raise ValueError('invalid unique block count')
    digest = header['blocks_sha256']
    if (
        not isinstance(digest, str)
        or len(digest) != 64
        or any(digit not in '0123456789abcdef' for digit in digest)
    ):
        raise ValueError('invalid block digest')
    return RunMetadata(plan.plan_id, run_id, evaluator_version, root_seed, count, digest)


def replay_run(path: str | PathLike[str]) -> ReplayedRun:
    """Validate a run directory and restore its in-memory evaluation."""
    directory = Path(path)
    plan_path = directory / 'plan.json'
    blocks_path = directory / 'blocks.jsonl'
    try:
        raw_plan = _parse_object(plan_path.read_bytes())
        plan = EvaluationPlan.from_dict(raw_plan)
        if len(raw_plan['checkpoints']) != len(plan.checkpoints):
            raise ValueError('plan.json contains duplicate checkpoints')
    except ValueError as error:
        raise ValueError(f'{plan_path}: {error}') from error
    evaluation = Evaluation(plan)
    count = 0
    with blocks_path.open('rb') as stream:
        try:
            first_line = stream.readline()
            if not first_line:
                raise ValueError('missing run header')
            metadata = _read_header(first_line, plan)
        except ValueError as error:
            raise ValueError(f'{blocks_path}:1: {error}') from error
        for number, data in enumerate(stream, 2):
            try:
                record = _parse_object(data)
                if record.keys() != _BLOCK_FIELDS or record['type'] != 'block':
                    raise ValueError('invalid block record')
                if record['run_id'] != metadata.run_id:
                    raise ValueError('block belongs to another run')
                count += evaluation.add_block(record['stratum'], record['index'], record['values'])
            except ValueError as error:
                raise ValueError(f'{blocks_path}:{number}: {error}') from error

    if count != metadata.block_count:
        raise ValueError(
            f'{blocks_path}:1: expected {metadata.block_count} unique blocks, found {count}'
        )
    if _block_digest(metadata.run_id, evaluation._iter_blocks()) != metadata.blocks_sha256:
        raise ValueError(f'{blocks_path}:1: block digest does not match the replayed data')
    return ReplayedRun(metadata, evaluation)
