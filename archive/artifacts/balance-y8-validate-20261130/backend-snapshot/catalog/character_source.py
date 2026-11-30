"""Single-source character files with an expanded view for legacy AST editors.

Backups use expanded source, so old single-file archives remain portable.
Writes stage all files first and roll back on failure under the editor lock.
"""

import ast
import os
import re
from pathlib import Path
import tempfile


def load_definition(filename, facade):
    path = Path(facade).resolve().parent / 'characters' / filename
    tree = ast.parse(path.read_text(encoding='utf-8'))
    definitions = [
        node.value
        for node in tree.body
        if isinstance(node, ast.Assign)
        and isinstance(node.value, ast.Dict)
        and {'serial', 'name', 'attrs'}
        <= {key.value for key in node.value.keys if isinstance(key, ast.Constant)}
    ]
    if len(definitions) != 1:
        raise ValueError('Character file must define exactly one character: ' + filename)
    value = ast.literal_eval(definitions[0])
    # Share the refreshed definition with the already loaded canonical role module.
    import sys

    module = sys.modules.get('characters.' + path.stem)
    if module is not None and Path(getattr(module, '__file__', '')).resolve() == path.resolve():
        assignment = next(
            node
            for node in tree.body
            if isinstance(node, ast.Assign) and node.value is definitions[0]
        )
        setattr(module, assignment.targets[0].id, value)
        module.DATA = value
    return value


def read_character_source(root):
    root = Path(root)
    source = (root / 'characters_data.py').read_text(encoding='utf-8-sig')
    lines = source.splitlines(keepends=True)
    edits = []
    for node in ast.parse(source).body:
        if (
            isinstance(node, ast.Assign)
            and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Name)
            and node.value.func.id == '_load_character_definition'
        ):
            filename = ast.literal_eval(node.value.args[0])
            if Path(filename).name != filename:
                raise ValueError('Invalid character source path')
            role_source = (root / 'characters' / filename).read_text(encoding='utf-8')
            role_lines = role_source.splitlines(keepends=True)
            definition = next(
                item
                for item in ast.parse(role_source).body
                if isinstance(item, ast.Assign)
                and isinstance(item.value, ast.Dict)
                and any(
                    isinstance(k, ast.Constant) and k.value == 'serial' for k in item.value.keys
                )
            )
            raw = ''.join(role_lines[definition.lineno - 1 : definition.end_lineno])
            edits.append((node.lineno - 1, node.end_lineno, raw))
    for start, end, raw in reversed(edits):
        lines[start:end] = [raw]
    return ''.join(lines).encode('utf-8')


def write_character_source(root, source, force_split=False):
    root = Path(root)
    source = source.decode('utf-8-sig') if isinstance(source, bytes) else source
    compile(source, str(root / 'characters_data.py'), 'exec')
    if not force_split and '_load_character_definition(' not in (
        root / 'characters_data.py'
    ).read_text(encoding='utf-8-sig'):
        temporary = root / 'characters_data.py.tmp'
        temporary.write_text(source, encoding='utf-8')
        os.replace(temporary, root / 'characters_data.py')
        return
    lines = source.splitlines(keepends=True)
    writes = {}
    edits = []
    for node in ast.parse(source).body:
        if not (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Dict)
        ):
            continue
        keys = {
            k.value: v
            for k, v in zip(node.value.keys, node.value.values)
            if isinstance(k, ast.Constant)
        }
        if not {'serial', 'name', 'attrs'} <= keys.keys():
            continue
        serial = ast.literal_eval(keys['serial'])
        if not isinstance(serial, str) or not re.fullmatch(r'[A-Z][A-Z0-9_]{0,31}', serial):
            raise ValueError('Invalid character serial')
        filename = serial.lower() + '.py'
        target = root / 'characters' / filename
        raw = ''.join(lines[node.lineno - 1 : node.end_lineno])
        if not raw.endswith('\n'):
            raw += '\n'
        compile(raw, str(target), 'exec')
        if target in writes:
            raise ValueError('Duplicate character serial')
        if target.exists():
            old = target.read_text(encoding='utf-8')
            rows = old.splitlines(keepends=True)
            definition = next(
                (
                    item
                    for item in ast.parse(old).body
                    if isinstance(item, ast.Assign)
                    and isinstance(item.value, ast.Dict)
                    and any(
                        isinstance(k, ast.Constant) and k.value == 'serial' for k in item.value.keys
                    )
                ),
                None,
            )
            if definition is not None:
                rows[definition.lineno - 1 : definition.end_lineno] = [raw]
                raw = ''.join(rows)
        else:
            raw += (
                '\nROLE_ID = '
                + repr(serial)
                + '\n\ndef register_rules():\n    return ()\n'
                + '\n\ndef register_methods():\n    return ()\n'
            )
        writes[target] = raw.encode('utf-8')
        edits.append(
            (
                node.lineno - 1,
                node.end_lineno,
                node.targets[0].id
                + ' = _load_character_definition('
                + repr(filename)
                + ', __file__)\n',
            )
        )
    for start, end, raw in reversed(edits):
        lines[start:end] = [raw]
    facade = ''.join(lines)
    if (
        'from catalog.character_source import load_definition as _load_character_definition'
        not in facade
    ):
        tree = ast.parse(facade)
        pos = tree.body[0].end_lineno if tree.body and isinstance(tree.body[0], ast.Expr) else 0
        rows = facade.splitlines(keepends=True)
        rows.insert(
            pos,
            '\nfrom catalog.character_source import load_definition as _load_character_definition\n',
        )
        facade = ''.join(rows)
    writes[root / 'characters_data.py'] = facade.encode('utf-8')
    previous = {path: path.read_bytes() if path.exists() else None for path in writes}
    staged = {}
    try:
        for path, raw in writes.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
                handle.write(raw)
                staged[path] = Path(handle.name)
        for path, temporary in staged.items():
            os.replace(temporary, path)
    except BaseException:
        for path, raw in previous.items():
            if raw is None:
                path.unlink(missing_ok=True)
            else:
                path.write_bytes(raw)
        raise
    finally:
        for temporary in staged.values():
            temporary.unlink(missing_ok=True)
