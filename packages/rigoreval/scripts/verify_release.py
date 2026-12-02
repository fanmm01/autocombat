"""Platform-neutral release verifier for rigoreval (Windows, Linux, macOS, Gitee Go)."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
IGNORE_PATTERNS = shutil.ignore_patterns('__pycache__', '*.egg-info', 'build', 'dist')


def _run(cmd: list[str], *, cwd: Path | None = None, capture: bool = False) -> str:
    label = ' '.join(cmd)
    print(f'+ {label}', flush=True)
    result = subprocess.run(
        cmd,
        cwd=str(cwd) if cwd is not None else None,
        capture_output=capture,
        text=True,
        encoding='utf-8',
        check=False,
    )
    if result.returncode != 0:
        if capture:
            if result.stdout:
                sys.stdout.write(result.stdout)
            if result.stderr:
                sys.stderr.write(result.stderr)
        raise SystemExit(f'Command failed ({result.returncode}): {label}')
    return result.stdout if capture else ''


def _tool_cmd(tool: str, *args: str, uvx_from: str | None = None) -> list[str]:
    if shutil.which(tool):
        return [tool, *args]
    if shutil.which('uvx'):
        prefix = ['uvx', '--from', uvx_from, tool] if uvx_from else ['uvx', tool]
        return [*prefix, *args]
    return [sys.executable, '-m', tool, *args]


def _venv_executables(venv_dir: Path) -> tuple[Path, Path]:
    if os.name == 'nt':
        bin_dir = venv_dir / 'Scripts'
        return bin_dir / 'python.exe', bin_dir / 'rigoreval.exe'
    bin_dir = venv_dir / 'bin'
    return bin_dir / 'python', bin_dir / 'rigoreval'


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(65536), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _build_distributions(src_copy: Path, dist_dir: Path) -> tuple[Path, Path]:
    if shutil.which('uv'):
        _run(['uv', 'build', '--no-create-gitignore', '--out-dir', str(dist_dir), str(src_copy)])
    else:
        _run([sys.executable, '-m', 'build', '--outdir', str(dist_dir), str(src_copy)])
    sdists = sorted(dist_dir.glob('rigoreval-*.tar.gz'))
    wheels = sorted(dist_dir.glob('rigoreval-*.whl'))
    if len(sdists) != 1 or len(wheels) != 1:
        raise SystemExit(f'Expected 1 sdist and 1 wheel in {dist_dir}, found {sdists} / {wheels}')
    return sdists[0], wheels[0]


def _create_venv(venv_dir: Path, python_spec: str | None) -> tuple[Path, Path]:
    if python_spec is not None:
        if not shutil.which('uv'):
            raise SystemExit('--python requires uv on PATH to provision isolated runtimes')
        _run(['uv', 'venv', '--python', python_spec, '--seed', str(venv_dir)])
    else:
        _run([sys.executable, '-m', 'venv', str(venv_dir)])
    return _venv_executables(venv_dir)


def _verify_venv(
    verify_root: Path,
    unpacked_sdist: Path,
    wheel_path: Path,
    python_spec: str | None,
) -> None:
    tag = (python_spec or f'current-{sys.version_info.major}.{sys.version_info.minor}').replace(
        '/', '_'
    )
    venv_dir = verify_root / f'venv-{tag}'
    py_exe, cli_exe = _create_venv(venv_dir, python_spec)
    _run([str(py_exe), '--version'])
    _run([str(py_exe), '-m', 'pip', 'install', '--no-deps', str(wheel_path)])
    _run(
        [
            str(py_exe),
            '-I',
            '-c',
            (
                'from importlib.metadata import metadata; from pathlib import Path; '
                "import rigoreval, sys; m = metadata('rigoreval'); "
                "assert rigoreval.__version__ == m['Version']; "
                "assert m['License-Expression'] == 'MIT'; "
                "assert not m.get_all('Requires-Dist'); "
                "assert '(examples/paired_comparison.py)' not in m.get_payload(); "
                'assert Path(rigoreval.__file__).is_relative_to(sys.prefix); '
                "print('Metadata & isolation OK:', rigoreval.__version__, len(rigoreval.__all__), 'exports')"
            ),
        ]
    )
    _run([str(py_exe), '-m', 'unittest', 'discover', '-s', str(unpacked_sdist / 'tests'), '-v'])
    run_dir = verify_root / f'demo-{tag}'
    _run(
        [
            str(py_exe),
            str(unpacked_sdist / 'examples' / 'paired_comparison.py'),
            '--save',
            str(run_dir),
        ]
    )
    out_mod = _run([str(py_exe), '-m', 'rigoreval', 'replay', str(run_dir)], capture=True)
    out_cli = _run([str(cli_exe), 'replay', str(run_dir)], capture=True)
    if out_mod != out_cli:
        raise SystemExit('CLI output mismatch between python -m rigoreval and rigoreval script')
    parsed = json.loads(out_cli)
    if parsed['report']['checkpoint'] != 2 or parsed['metadata']['run_id'] != 'paired-demo':
        raise SystemExit(f'Unexpected replay payload: {parsed}')
    print(f'PASS [{tag}]: isolated install, unit tests, example, and CLI verified.', flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--python',
        action='append',
        dest='pythons',
        help='Python version(s) provisioned via uv (e.g. --python 3.10 --python 3.12). Defaults to current interpreter.',
    )
    parser.add_argument('--skip-qa', action='store_true', help='Skip ruff, mypy, and twine checks.')
    parser.add_argument(
        '--out-dir',
        type=Path,
        help='Copy verified wheel and sdist into this directory after all checks pass.',
    )
    args = parser.parse_args(argv)

    if not args.skip_qa:
        _run(_tool_cmd('ruff', 'check', str(PACKAGE_ROOT)))
        _run(_tool_cmd('ruff', 'format', '--check', str(PACKAGE_ROOT)))
        _run(_tool_cmd('mypy', '--strict', str(PACKAGE_ROOT / 'src')))

    with tempfile.TemporaryDirectory(prefix='rigoreval-verify-') as temp_dir:
        verify_root = Path(temp_dir)
        src_copy = verify_root / 'source'
        dist_dir = verify_root / 'dist'
        shutil.copytree(PACKAGE_ROOT, src_copy, ignore=IGNORE_PATTERNS)

        sdist_path, wheel_path = _build_distributions(src_copy, dist_dir)
        if not args.skip_qa:
            _run(
                _tool_cmd('twine', 'check', str(sdist_path), str(wheel_path), uvx_from='twine>=6.1')
            )

        with tarfile.open(sdist_path, 'r:gz') as archive:
            if sys.version_info >= (3, 12):
                archive.extractall(verify_root, filter='data')
            else:
                archive.extractall(verify_root)
        unpacked_sdist = verify_root / sdist_path.name.removesuffix('.tar.gz')

        targets: list[str | None] = list(args.pythons) if args.pythons else [None]
        for python_spec in targets:
            _verify_venv(verify_root, unpacked_sdist, wheel_path, python_spec)

        if args.out_dir is not None:
            args.out_dir.mkdir(parents=True, exist_ok=True)
            for artifact in (wheel_path, sdist_path):
                dest = args.out_dir / artifact.name
                shutil.copy2(artifact, dest)
                if _sha256(artifact) != _sha256(dest):
                    raise SystemExit(f'SHA-256 verification failed copying {artifact.name}')
                print(f'Published artifact: {dest} ({dest.stat().st_size} bytes)', flush=True)

    return 0


if __name__ == '__main__':
    raise SystemExit(main())
