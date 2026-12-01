"""Read-only observations of committed mutations in a browser battle."""

from contextlib import contextmanager
from contextvars import ContextVar
from functools import wraps


_current = ContextVar('classic_presentation', default=None)
MAX_STEPS = 512


class Recording:
    def __init__(self, engine, revision):
        self.engine = engine
        self.revision = revision
        self.rows = []
        self.action = None
        self.sequence = 0
        self.effects = visible_effects(engine._get_effects())
        self.turn = dict(engine._get_state() or {})
        self.hits = {}
        self.vines = vine_state(engine)


def recording(engine):
    current = _current.get()
    return current if current and current.engine is engine else None


@contextmanager
def capture(engine, revision):
    current = recording(engine)
    if current:
        yield current.rows
        return
    current = Recording(engine, revision)
    token = _current.set(current)
    try:
        yield current.rows
    finally:
        _current.reset(token)


@contextmanager
def resume_action(engine, action_id, skill_id):
    current = recording(engine)
    if not current or not action_id:
        yield
        return
    previous = current.action
    current.action = dict(action_id=action_id, skill_id=skill_id)
    try:
        yield
    finally:
        current.action = previous


@contextmanager
def suspend(engine):
    if not recording(engine):
        yield
        return
    token = _current.set(None)
    try:
        yield
    finally:
        _current.reset(token)


def emit(engine, kind, uid=None, target=None, **fields):
    current = recording(engine)
    if current is None or len(current.rows) >= MAX_STEPS:
        return None
    row = {key: value for key, value in dict(kind=kind, **fields).items() if value is not None}
    for unit, key, coord in ((uid, 'uid', 'coord'), (target, 'target', 'target_coord')):
        if unit:
            row[key] = engine._resolve_uid(unit)
            entry = engine._unit_il_entry(unit, engine._get_initiative()) or {}
            if entry.get('coord'):
                row.setdefault(coord, entry['coord'])
    if current.action:
        for key in ('action_id', 'skill_id', 'form'):
            if key in current.action:
                row.setdefault(key, current.action[key])
    current.rows.append(row)
    return row


def character_resource(character, attr, before, after):
    current = _current.get()
    if not current or before == after:
        return
    engine = current.engine
    if engine.characters.get(character.user_id) is character:
        entry = engine._unit_il_entry(character.user_id, engine._get_initiative()) or {}
        emit(engine, 'resource', character.user_id, resource={'魔力': 'mp', '理智': 'san'}[attr],
             label='月能' if attr == '魔力' and entry.get('name') == '虚假之月' else None,
             before=before, after=after,
             maximum=character.get_attr('魔力上限') if attr == '魔力' else 99)


def begin(engine, uid, target, label, skill_id=None, **fields):
    current = recording(engine)
    if current is None:
        return None
    current.sequence += 1
    char = engine.characters.get(engine._resolve_uid(uid))
    parent = current.action
    form = f'{char.phase}:{getattr(char, "_y14_mode", "swift")}' if char and char.serial == 'Y14' else ''
    return emit(engine, 'action', uid, target, label=label, skill_id=skill_id, form=form,
                action_id=f'{current.revision}:{current.sequence}',
                parent_id=parent['action_id'] if parent else None, **fields)


def observe_spell(method):
    @wraps(method)
    def run(engine, caster_id, target_id, spell):
        from combat import presentation

        current = presentation.recording(engine)
        if not current:
            return method(engine, caster_id, target_id, spell)
        parent = current.action
        start = len(current.rows)
        ranged = any(
            isinstance(effect.get('射程'), (int, float)) and effect['射程'] > 1
            for effect in spell.get('effects', ())
        )
        current.action = presentation.begin(engine, caster_id, target_id, spell['name'],
                                            spell.get('skill_id'), ranged=ranged)
        try:
            result = method(engine, caster_id, target_id, spell)
            if getattr(result, 'committed', True) is False and len(current.rows) == start + 1:
                del current.rows[start:]
            return result
        finally:
            current.action = parent
    return run


def observe_attack(method):
    @wraps(method)
    def run(engine, atk_uid, def_uid, skill_name, *args, **kwargs):
        from combat import presentation

        current = presentation.recording(engine)
        if not current or current.action:
            return method(engine, atk_uid, def_uid, skill_name, *args, **kwargs)
        current.action = presentation.begin(engine, atk_uid, def_uid, skill_name,
                               ranged=engine._get_attack_range(skill_name=skill_name, uid=atk_uid) > 1)
        try:
            return method(engine, atk_uid, def_uid, skill_name, *args, **kwargs)
        except Exception as error:
            presentation.attach_reaction(engine, getattr(error, 'data', None))
            raise
        finally:
            current.action = None
    return run


def roll(engine, actor, target, value, rank):
    current = recording(engine)
    if current:
        key = (current.action or {}).get('action_id')
        current.hits[key] = current.hits.get(key, 0) + 1
        emit(engine, 'roll', actor, target, value=value, rank=rank, hit=current.hits[key])


def impact(engine, actor, target, rank, *, checked=True):
    current = recording(engine)
    if current:
        key = (current.action or {}).get('action_id')
        emit(engine, 'impact', actor, target, rank=rank, crit=checked and rank == 4,
             hit=current.hits.get(key))


def vine_state(engine):
    groups = {}
    for entry in engine._battle_unit_entries():
        if not entry.get('isSummon') or entry.get('name') != '藤蔓':
            continue
        uid = engine._resolve_uid(entry['userId'])
        if (engine._get_combat_hp(uid) or 0) > 0:
            owner = engine._resolve_uid(entry['ownerId'])
            groups.setdefault(owner, {})[uid] = entry.get('coord')
    return groups


def vines_changed(engine):
    current = recording(engine)
    if not current:
        return
    old, new = current.vines, vine_state(engine)
    current.vines = new
    for uid in dict.fromkeys((*old, *new)):
        before, after = old.get(uid, {}), new.get(uid, {})
        if len(before) == len(after):
            continue
        member, coord = next(iter((after or before).items()))
        emit(engine, 'summon_count', uid, member, target_coord=coord, before=len(before),
             after=len(after), skill_id='Y10-S003')
        if bool(before) != bool(after):
            emit(engine, 'protect', uid, skill_id='Y10-S003', change='apply' if after else 'remove')


def attach_reaction(engine, state):
    current = recording(engine)
    if current and current.action and isinstance(state, dict):
        state['_presentation_action'] = dict(current.action)


def observe_reaction(method):
    @wraps(method)
    def run(engine, state, choice):
        from combat import presentation

        current = presentation.recording(engine)
        if not current:
            return method(engine, state, choice)
        previous = current.action
        current.action = state.get('_presentation_action')
        if state.get('restim_mode') == 1:
            value = state.get('atk_result', state.get('atk_roll'))
            rank = state.get('atk_rank')
            if isinstance(value, int) and isinstance(rank, int):
                presentation.roll(engine, state.get('atk_uid'), state.get('def_uid'), value, rank)
        try:
            return method(engine, state, choice)
        except Exception as error:
            data = getattr(error, 'data', None)
            if isinstance(data, dict) and '_presentation_action' not in data:
                presentation.attach_reaction(engine, data)
            raise
        finally:
            current.action = previous
    return run


def visible_effects(effects):
    result = {}
    for effect in effects:
        kind = effect.get('type')
        if kind in ('cooldown', 'item', 'create') or effect.get('remainingRounds') == 0:
            continue
        identity = tuple(str(effect.get(key, '')) for key in (
            'type', 'sourceUserId', 'targetUserId', 'spellIndex', 'spellName', 'auxType', 'effectIndex'))
        ordinal = 0
        while (*identity, ordinal) in result:
            ordinal += 1
        result[(*identity, ordinal)] = {
            key: effect[key] for key in ('type', 'sourceUserId', 'targetUserId',
                'spellName', 'spellIndex', 'remainingRounds', 'auxType', 'value', 'stacks', 'center', 'radius',
                'portalCharges', 'stage', 'seasonDomain', 'linked_summon')
            if key in effect and isinstance(effect[key], (str, int, float, bool))
        }
    return result


def effects_changed(engine, effects):
    current = recording(engine)
    if not current:
        return
    old, new = current.effects, visible_effects(effects)
    current.effects = new
    for key in dict.fromkeys((*old, *new)):
        before, after = old.get(key), new.get(key)
        if before == after:
            continue
        effect = after or before
        actor = engine.characters.get(engine._resolve_uid(effect.get('sourceUserId', '')))
        index = effect.get('spellIndex')
        skill = next((s.get('skill_id') for s in actor.spells if s.get('index') == index), None) if actor and index else None
        emit(engine, 'effect', effect.get('sourceUserId'), effect.get('targetUserId'),
             skill_id=skill or (current.action or {}).get('skill_id'),
             effect_id=list(key), effect=effect, before_effect=before,
             change='apply' if before is None else 'remove' if after is None else 'update')
