from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from battle_http_server import (
        jsonify,
    )

"""Relocated existing functions; execution uses the original application namespace."""

def _command_preparation(ctx):
    """Execute the preparation command after common eligibility checks."""
    import re
    action = ctx.action
    effective_uid = ctx.effective_uid
    engine = ctx.engine
    il = ctx.il
    my_acts = ctx.my_acts
    needs_reaction = ctx.needs_reaction
    output = ctx.output
    pending_attack = ctx.pending_attack
    pending_attacks_list = ctx.pending_attacks_list
    turn_advanced = ctx.turn_advanced
    try:
        if action.startswith('.a m '):
            coord = action[5:].strip().upper()
            mp = engine._get_map()
            if mp:
                for c, occ in list(mp.get('occupants', {}).items()):
                    if occ == effective_uid:
                        del mp['occupants'][c]
                mp['occupants'][coord] = effective_uid
                engine._set_map(mp)
            output = f"{engine.get_char(effective_uid).name} 移动至 {coord}（准备阶段，不消耗行动数）"
        elif action in ('.s0', '.i end') or (action.startswith('.s') and len(action) > 2):
            return jsonify({'error': True, 'message': '战斗尚未正式开始，请使用 .pr 开始战斗。准备阶段可用 .a m 移动位置。'}), 400
        else:
            output = ''  # no-op for unknown prep actions

    finally:
        ctx.il = il
        ctx.my_acts = my_acts
        ctx.needs_reaction = needs_reaction
        ctx.output = output
        ctx.pending_attack = pending_attack
        ctx.pending_attacks_list = pending_attacks_list
        ctx.turn_advanced = turn_advanced


def _command_end_effect(ctx):
    """Execute the end_effect command after common eligibility checks."""
    import re
    action = ctx.action
    effective_uid = ctx.effective_uid
    engine = ctx.engine
    il = ctx.il
    my_acts = ctx.my_acts
    needs_reaction = ctx.needs_reaction
    output = ctx.output
    pending_attack = ctx.pending_attack
    pending_attacks_list = ctx.pending_attacks_list
    turn_advanced = ctx.turn_advanced
    try:
        output = engine.end_skill_effects(effective_uid, int(action[2:].split()[0]))

    finally:
        ctx.il = il
        ctx.my_acts = my_acts
        ctx.needs_reaction = needs_reaction
        ctx.output = output
        ctx.pending_attack = pending_attack
        ctx.pending_attacks_list = pending_attacks_list
        ctx.turn_advanced = turn_advanced


def _command_end_turn(ctx):
    """Execute the end_turn command after common eligibility checks."""
    import re
    effective_uid = ctx.effective_uid
    engine = ctx.engine
    entry_uid = ctx.entry_uid
    il = ctx.il
    my_acts = ctx.my_acts
    needs_reaction = ctx.needs_reaction
    output = ctx.output
    pending_attack = ctx.pending_attack
    pending_attacks_list = ctx.pending_attacks_list
    turn_advanced = ctx.turn_advanced
    try:
        remaining_main = my_acts.get('主动', 0)
        remaining_extra = my_acts.get('附加', 0)
        char_name = engine.get_char(effective_uid).name
        # Action pool lives under the stable summon-group key, never the
        # (possibly promoted) representative uid.
        group_key = engine._summon_group_key(entry_uid)
        actions_dict = engine._get_actions()
        actions_dict[group_key] = {'主动': 0, '附加': 0}
        engine._set_actions(actions_dict)
        output = engine._end_turn(entry_uid)
        if isinstance(output, str):
            pass
        else:
            output = f"{char_name} 结束回合（剩余主动×{remaining_main} 附加×{remaining_extra}）"
        turn_advanced = True

    finally:
        ctx.il = il
        ctx.my_acts = my_acts
        ctx.needs_reaction = needs_reaction
        ctx.output = output
        ctx.pending_attack = pending_attack
        ctx.pending_attacks_list = pending_attacks_list
        ctx.turn_advanced = turn_advanced


def _command_item(ctx):
    """Execute the item command after common eligibility checks."""
    import re
    action = ctx.action
    effective_uid = ctx.effective_uid
    engine = ctx.engine
    il = ctx.il
    my_acts = ctx.my_acts
    needs_reaction = ctx.needs_reaction
    output = ctx.output
    pending_attack = ctx.pending_attack
    pending_attacks_list = ctx.pending_attacks_list
    turn_advanced = ctx.turn_advanced
    try:
        item_name = action[3:].strip()
        out, success = engine._eat_cake(effective_uid)
        output = out if isinstance(out, str) else str(out)

    finally:
        ctx.il = il
        ctx.my_acts = my_acts
        ctx.needs_reaction = needs_reaction
        ctx.output = output
        ctx.pending_attack = pending_attack
        ctx.pending_attacks_list = pending_attacks_list
        ctx.turn_advanced = turn_advanced

