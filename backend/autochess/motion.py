"""Project the battle observer onto the bounded public autochess replay."""

MAX_STEPS = 72
_FIELDS = (
    'kind', 'uid', 'target', 'coord', 'target_coord', 'label', 'skill_id', 'form',
    'action_id', 'resource', 'source', 'before', 'after', 'value', 'rank', 'ranged',
    'choice', 'outcome', 'size', 'change', 'radius',
)
_KINDS = {
    'action', 'roll', 'reaction', 'resource', 'shield', 'immune', 'miss', 'effect',
    'defeat', 'revive', 'summon', 'round', 'item', 'prepare', 'release',
    'sunset', 'transform', 'summon_count', 'protect',
}
_ESSENTIAL = {'resource', 'defeat', 'revive', 'summon', 'sunset', 'reaction', 'shield', 'immune'}


def public_steps(rows):
    selected = []
    for row in rows:
        kind = row['kind']
        if kind not in _KINDS or kind == 'effect' and not row.get('skill_id'):
            continue
        if kind == 'resource' and row.get('before') == row.get('after'):
            continue
        step = {key: row[key] for key in _FIELDS if key in row}
        if kind == 'effect' and row.get('effect'):
            effect = row['effect']
            step['effect'] = {key: effect[key] for key in ('type', 'auxType', 'spellName', 'stacks')
                              if key in effect}
        if kind == 'roll':
            step.pop('value', None)
        selected.append(step)
    if len(selected) <= MAX_STEPS:
        return selected
    ranked = sorted(range(len(selected)), key=lambda i: selected[i]['kind'] not in _ESSENTIAL)
    return [selected[i] for i in sorted(ranked[:MAX_STEPS])]


def observed_moves(rows, before, after, is_flying):
    by_unit = {}
    for row in rows:
        if row['kind'] == 'move' and row.get('uid'):
            by_unit.setdefault(row['uid'], []).append(row)
    for uid, unit in after.items():
        start, end = before.get(uid, {}).get('coord'), unit.get('coord')
        if not start or not end or start == end:
            continue
        path, kinds = [start], []
        for row in by_unit.get(uid, ()):
            segment = row.get('path')
            if not segment or segment[0] != path[-1] or segment[-1] != row.get('coord'):
                path = []
                break
            path.extend(segment[1:])
            kinds.append(row.get('label'))
        flying = bool(is_flying(uid))
        event = {'type': 'move', 'uid': uid, 'from_coord': start, 'to_coord': end, 'flying': flying}
        if len(path) > 1 and path[-1] == end:
            event['path'] = path
            event['move_kind'] = ('knockback' if kinds == ['push'] else 'pull' if kinds == ['pull']
                                  else 'fly' if flying else 'walk')
        elif any(row.get('label') == '时光通道' for row in by_unit.get(uid, ())):
            event['move_kind'] = 'blink'
        yield event
