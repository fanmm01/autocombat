"""Tracked-source inventory and structural metrics; does not execute project code."""
import ast
from collections import Counter, defaultdict
import hashlib
import importlib.metadata
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[4]
EXTENSIONS = {'.py', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.css', '.sh', '.ps1', '.bat'}
PREFIXES = ('backend/', 'frontend/', 'minigame/', 'plugins/', 'scripts/', 'dev/', 'webgal-adv/engine/')


def main():
    tracked = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode('utf-8').split('\0')
    candidates = [name for name in tracked if name and (ROOT / name).is_file()
                  and Path(name).suffix in EXTENSIONS and (name.startswith(PREFIXES) or '/' not in name)]
    totals = defaultdict(Counter)
    functions, syntax_errors, source_hashes, exceptions = [], [], {}, []
    for name in candidates:
        path = ROOT / name
        raw = path.read_bytes()
        text = raw.decode('utf-8-sig', errors='replace')
        lines = text.splitlines()
        group = 'webgal-adv/engine' if name.startswith('webgal-adv/engine/') else name.split('/')[0]
        totals[group]['files'] += 1
        totals[group]['lines'] += len(lines)
        totals[group]['lines_over_160_chars'] += sum(len(s) > 160 for s in lines)
        source_hashes[name] = hashlib.sha256(raw).hexdigest()
        if path.suffix == '.py':
            try:
                tree = ast.parse(text, filename=name)
            except SyntaxError as error:
                syntax_errors.append(dict(path=name, line=error.lineno, error=error.msg))
                continue
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    functions.append(dict(path=name, name=node.name, line=node.lineno,
                                          lines=node.end_lineno-node.lineno+1,
                                          complexity=1+sum(isinstance(n, (ast.If, ast.IfExp, ast.For, ast.While,
                                              ast.ExceptHandler, ast.comprehension)) for n in ast.walk(node))))
                elif isinstance(node, ast.ExceptHandler) and (
                    node.type is None or isinstance(node.type, ast.Name) and node.type.id in ('Exception', 'BaseException')
                ):
                    exceptions.append(dict(path=name, line=node.lineno, silent=all(isinstance(n, ast.Pass) for n in node.body)))
    installed = {}
    for name in ('Flask', 'Werkzeug', 'Pillow', 'coverage'):
        try:
            installed[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            installed[name] = None
    output = dict(head=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        git_status=subprocess.check_output(['git', 'status', '--short'], cwd=ROOT, text=True, encoding='utf-8'),
        python=sys.version, installed_python=installed, tracked_code_totals=totals,
        python_syntax_errors=syntax_errors, largest_functions=sorted(functions,key=lambda f:-f['lines'])[:30],
        broad_exception_count=len(exceptions), silent_broad_exceptions=[e for e in exceptions if e['silent']],
        source_sha256=source_hashes)
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
