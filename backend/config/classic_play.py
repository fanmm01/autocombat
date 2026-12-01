"""Room-local rules, never global settings or a change to batch simulation."""


def item_action_slot(engine):
    return '主动' if getattr(engine, '_classic_play', False) else '附加'


BLOOD_INPUTS = {
    'guard': {'blood': []}, 'blade': {'form': ['sword', 'bow']},
    'store': {'units': []}, 'cape': {'units': []},
    'arcana': {'mode': ['cancel']}, 'sacrifice': {'mode': ['cancel']},
    'slash': {'blood': [], 'moon': []}, 'war': {'extra_mp': []},
    'spear': {'mode': ['create', 'throw']},
}
