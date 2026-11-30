"""Synchronous character rule events, queries and action interception.

Registrations are process-local, immutable during combat, and never serialized.
Handlers run in declaration order at the original settlement position.
"""

from dataclasses import dataclass, field
from typing import Any, Callable
from characters.character_rule_context import bind_rule


@dataclass
class RuleContext:
    engine: Any
    values: dict[str, Any] = field(default_factory=dict)
    control: str = ''
    stopped: bool = False
    result: Any = None

    def finish(self, value=None):
        self.stopped = True
        self.result = value
        return self


@dataclass(frozen=True)
class RuleSubscription:
    event: str
    owner: str
    handler: Callable


class RuleEvents:
    def __init__(self, subscriptions=()):
        self._subscriptions = tuple(subscriptions)
        self._by_event = {}
        self._bound_handlers = {}
        for subscription in self._subscriptions:
            self._by_event.setdefault(subscription.event, []).append(subscription)

    @property
    def subscriptions(self):
        return self._subscriptions

    def emit(self, event, context, namespace=None):
        for subscription in self._by_event.get(event, ()):
            handler = subscription.handler
            if namespace is not None:
                key = (handler, id(namespace))
                cached = self._bound_handlers.get(key)
                if cached is None or cached[0] is not namespace:
                    cached = (namespace, bind_rule(handler, namespace))
                    self._bound_handlers[key] = cached
                handler = cached[1]
            outcome = handler(context.engine, context)
            if outcome is not None:
                context = outcome
            if context.stopped or context.control:
                break
        return context

    def query(self, event, engine, namespace=None, **values):
        return self.emit(event, RuleContext(engine, values), namespace).result


def character_method(function, namespace):
    """Keep old engine method names while routing role-owned calls through events."""
    from functools import wraps

    event = 'method.' + function.__name__

    @wraps(function)
    def invoke(engine, *args, **kwargs):
        from characters.registry import invoke as dispatch

        return dispatch(engine, event, namespace, *args, **kwargs)

    return invoke


def method_handler(function):
    """Adapt existing method signatures to the same RuleContext event contract."""
    from functools import wraps

    @wraps(function)
    def handle(engine, context):
        return context.finish(
            function(engine, *context.values.get('args', ()), **context.values.get('kwargs', {}))
        )

    return handle
