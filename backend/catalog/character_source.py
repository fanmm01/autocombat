"""Single-source character files with an expanded view for legacy AST editors.

Backups use expanded source, so old single-file archives remain portable.
Writes stage all files first and roll back on failure under the editor lock.
"""

import ast
import os
import re
from pathlib import Path
import tempfile


def character_source_path(root):
    root = Path(root)
    legacy = root / 'characters_data.py'
    if (
        legacy.exists()
        and 'Compatibility entry for catalog.characters_data.'
        not in legacy.read_text(encoding='utf-8-sig')
    ):
        return legacy
    return root / 'catalog' / 'characters_data.py'


def _source_root(facade):
    parent = Path(facade).resolve().parent
    return parent.parent if parent.name == 'catalog' else parent


def _summon_definition(source):
    return next(
        (
            node
            for node in ast.parse(source).body
            if isinstance(node, ast.Assign)
            and isinstance(node.value, ast.Dict)
            and any(isinstance(t, ast.Name) and t.id == 'SUMMON_TEMPLATES' for t in node.targets)
        ),
        None,
    )


def load_summon(filename, name, facade):
    path = _source_root(facade) / 'characters' / filename
    definition = _summon_definition(path.read_text(encoding='utf-8'))
    value = ast.literal_eval(definition.value)[name]
    import sys

    module = sys.modules.get('characters.' + path.stem)
    if module is not None and Path(getattr(module, '__file__', '')).resolve() == path:
        module.SUMMON_TEMPLATES[name] = value
    return value


def _replace_expressions(source, edits):
    offsets = [0]
    for line in source.splitlines(keepends=True):
        offsets.append(offsets[-1] + len(line.encode('utf-8')))
    raw = source.encode('utf-8')
    for node, replacement in sorted(
        edits, key=lambda item: (item[0].lineno, item[0].col_offset), reverse=True
    ):
        start = offsets[node.lineno - 1] + node.col_offset
        end = offsets[node.end_lineno - 1] + node.end_col_offset
        raw = raw[:start] + replacement.encode('utf-8') + raw[end:]
    return raw.decode('utf-8')


def load_definition(filename, facade):
    path = _source_root(facade) / 'characters' / filename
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
    source = character_source_path(root).read_text(encoding='utf-8-sig')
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
    source = ''.join(lines)
    summons = []
    for node in ast.walk(ast.parse(source)):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == '_load_summon_definition'
        ):
            filename, name = map(ast.literal_eval, node.args[:2])
            if Path(filename).name != filename:
                raise ValueError('Invalid summon source path')
            role_source = (root / 'characters' / filename).read_text(encoding='utf-8')
            definition = _summon_definition(role_source)
            value = next(
                v
                for k, v in zip(definition.value.keys, definition.value.values)
                if ast.literal_eval(k) == name
            )
            summons.append((node, ast.get_source_segment(role_source, value)))
    return _replace_expressions(source, summons).encode('utf-8')


def write_character_source(root, source, force_split=False):
    root = Path(root)
    source = source.decode('utf-8-sig') if isinstance(source, bytes) else source
    source_path = character_source_path(root)
    compile(source, str(source_path), 'exec')
    if not force_split and '_load_character_definition(' not in source_path.read_text(
        encoding='utf-8-sig'
    ):
        temporary = source_path.with_suffix('.py.tmp')
        temporary.write_text(source, encoding='utf-8')
        os.replace(temporary, source_path)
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
    # Existing ownership is authoritative; unknown/shared templates stay in the facade.
    owners = {}
    for target in (root / 'characters').glob('*.py'):
        role_source = writes.get(target, target.read_bytes()).decode('utf-8')
        definition = _summon_definition(role_source)
        if definition is not None:
            for key in definition.value.keys:
                name = ast.literal_eval(key)
                if name in owners:
                    raise ValueError('Duplicate summon owner: ' + name)
                owners[name] = target
    role_values = {target: [] for target in owners.values()}
    summon_edits = []
    for node in ast.parse(facade).body:
        if not isinstance(node, ast.Assign) or len(node.targets) != 1:
            continue
        target = node.targets[0]
        if (
            isinstance(target, ast.Name)
            and target.id == 'SUMMON_TEMPLATES'
            and isinstance(node.value, ast.Dict)
        ):
            entries = zip(node.value.keys, node.value.values)
        elif (
            isinstance(target, ast.Subscript)
            and isinstance(target.value, ast.Name)
            and target.value.id == 'SUMMON_TEMPLATES'
        ):
            entries = [(target.slice, node.value)]
        else:
            continue
        for key, value in entries:
            name = ast.literal_eval(key)
            owner = owners.get(name)
            if owner is None:
                continue
            raw = ast.get_source_segment(facade, value)
            role_values[owner].append(repr(name) + ': ' + raw)
            summon_edits.append(
                (
                    value,
                    '_load_summon_definition('
                    + repr(owner.name)
                    + ', '
                    + repr(name)
                    + ', __file__)',
                )
            )
    for target, values in role_values.items():
        role_source = writes.get(target, target.read_bytes()).decode('utf-8')
        definition = _summon_definition(role_source)
        raw = 'SUMMON_TEMPLATES = {' + ',\n'.join(values) + '}\n'
        rows = role_source.splitlines(keepends=True)
        rows[definition.lineno - 1 : definition.end_lineno] = [raw]
        writes[target] = ''.join(rows).encode('utf-8')
    facade = _replace_expressions(facade, summon_edits)
    if (
        summon_edits
        and 'from catalog.character_source import load_summon as _load_summon_definition'
        not in facade
    ):
        facade = facade.replace(
            'from catalog.character_source import load_definition as _load_character_definition',
            'from catalog.character_source import load_summon as _load_summon_definition\nfrom catalog.character_source import load_definition as _load_character_definition',
            1,
        )
    writes[source_path] = facade.encode('utf-8')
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
