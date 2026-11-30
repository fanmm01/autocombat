"""One deterministic event catalogue, assembled from each character's declarations."""

from importlib import import_module
from characters.events import RuleEvents, RuleContext, RuleSubscription, method_handler

CHARACTER_MODULES = tuple('characters.y' + str(i) for i in (*range(1, 20), 60))
SUBSCRIPTIONS = tuple(
    RuleSubscription(event, module.ROLE_ID, handler)
    for module in (import_module(name) for name in CHARACTER_MODULES)
    for event, handler in module.register_rules()
)
from characters import character_events_seasons

SUBSCRIPTIONS += tuple(
    RuleSubscription(event, 'Y18/Y19', handler)
    for event, handler in character_events_seasons.register_rules()
)
EVENTS = RuleEvents(s for s in SUBSCRIPTIONS if not s.event.startswith('feature.'))
QUERY_EVENTS = RuleEvents(
    RuleSubscription(s.event, s.owner, method_handler(s.handler))
    for s in SUBSCRIPTIONS
    if s.event.startswith('feature.')
)


def emit(engine, event, values, namespace):
    return EVENTS.emit(event, RuleContext(engine, dict(values)), namespace)


def query(engine, event, namespace, **values):
    event = 'feature.simultaneous_limit' if event == 'summon.simultaneous_limit' else event
    return QUERY_EVENTS.emit(event, RuleContext(engine, {'kwargs': values}), namespace).result


from characters import character_rules_seasons

METHOD_SUBSCRIPTIONS = tuple(
    RuleSubscription(event, getattr(module, 'ROLE_ID', 'Y18/Y19'), handler)
    for module in (*(import_module(name) for name in CHARACTER_MODULES), character_rules_seasons)
    for event, handler in module.register_methods()
)
METHOD_EVENTS = RuleEvents(
    RuleSubscription(s.event, s.owner, method_handler(s.handler)) for s in METHOD_SUBSCRIPTIONS
)


def invoke(engine, event, namespace, *args, **kwargs):
    return METHOD_EVENTS.emit(
        event, RuleContext(engine, {'args': args, 'kwargs': kwargs}), namespace
    ).result
