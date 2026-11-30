"""Bind relocated rules to the engine runtime without duplicating mutable state.

The original methods resolve dice, data and test overrides in the engine module.
Reusing that namespace preserves those lookups while keeping implementations in
role-specific files. No rule context is stored on a battle or in a checkpoint.
"""

from types import CellType, FunctionType


def bind_rule(function, namespace):
    wrapped = getattr(function, '__wrapped__', None)
    rebound_wrapped = bind_rule(wrapped, namespace) if wrapped is not None else None
    closure = function.__closure__
    if closure and wrapped is not None:
        closure = tuple(
            CellType(rebound_wrapped) if cell.cell_contents is wrapped else cell for cell in closure
        )
    bound = FunctionType(
        function.__code__, namespace, function.__name__, function.__defaults__, closure
    )
    bound.__kwdefaults__ = function.__kwdefaults__
    bound.__annotations__ = function.__annotations__
    bound.__doc__ = function.__doc__
    bound.__module__ = namespace.get('__name__', function.__module__)
    bound.__qualname__ = function.__qualname__
    bound.__dict__.update(function.__dict__)
    if wrapped is not None:
        bound.__wrapped__ = rebound_wrapped
    return bound
