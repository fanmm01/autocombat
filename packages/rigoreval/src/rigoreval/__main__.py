"""Command-line access to the evaluation replay API."""

import argparse
import sys

from ._plan import _json_bytes
from ._replay import replay_run


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog='python -m rigoreval')
    commands = parser.add_subparsers(dest='command', required=True)
    replay = commands.add_parser('replay', help='verify a run directory and print its report')
    replay.add_argument('run_dir', help='directory containing plan.json and blocks.jsonl')
    args = parser.parse_args(argv)
    try:
        run = replay_run(args.run_dir)
        payload = {'metadata': run.metadata.to_dict(), 'report': run.evaluation.report().to_dict()}
        output = _json_bytes(payload) + b'\n'
        buffer = getattr(sys.stdout, 'buffer', None)
        if buffer is not None:
            buffer.write(output)
            buffer.flush()
        else:
            sys.stdout.write(output.decode('utf-8'))
            sys.stdout.flush()
    except (OSError, ValueError) as error:
        print(f'{parser.prog}: {error}', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
