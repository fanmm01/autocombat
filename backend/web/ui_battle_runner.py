from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    __conditional_annotations__: Any = None

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    active: Any = None
    app: Any = None
    controller: Any = None
    emit: Any = None
    engine_for: Any = None
    guard: Any = None
    ns: Any = None
    pending_for: Any = None
    reactions: Any = None
    room_random: Any = None
    rooms: Any = None
    setting: Any = None
    time: Any = None

"""Existing UI functions lifted from registration without changing their bodies."""

def ai_step(room):
    eng = engine_for(room)
    if (eng._get_state() or {}).get('phase') != 'active' or pending_for(room):
        return False
    entry = active(eng)
    if not entry or controller(room, eng, entry['userId']) != 'ai':
        return False
    with ns['_lock'], room_random(room):
        lines = ns['_run_ai_turns'](eng, Q=eng._ui_q_table, max_steps=1, ui_step=True)
        eng._check_and_mark_end(eng._get_state())
        if (room.get('tournament_id') or room.get('story') or room.get('classic') or room.get('classic_melee')) and eng._get_state().get('phase') == 'active' and eng._get_state().get('round', 0) > eng.max_rounds + max(0, (room.get('story') or {}).get('round_start', 1) - 1):
            from ai.legacy.ai_battle import BattleEngine
            eng._battle_result = BattleEngine._timeout_verdict(eng)
            st = eng._get_state()
            st['phase'] = 'ended'
            eng._set_state(st)
            lines.append('达到季后赛回合上限，已按原规则完成超时判定')
        emit(room, 'ai', '\n'.join(lines))
    return True


def runner(code):
    expected_room = rooms.get(code)
    while True:
        with guard, app.app_context():
            room = rooms.get(code)
            if not room or room is not expected_room:
                return
            if time.time() - room['touched'] > room['settings']['ROOM_IDLE_HOURS'] * 3600:
                ns['_battles'].pop(room['battle_id'], None)
                ns['_pending_reactions'].pop(room['battle_id'], None)
                rooms.pop(code, None)
                return
            delay = setting('ROOM_AI_DELAY', live=True) / room['speed']
            if room.get('story') and 'stories' in app.extensions['combat_ui']:
                try:
                    app.extensions['combat_ui']['stories'].battles.advance_pending(room)
                except Exception:
                    app.logger.exception('Story wave advancement failed')
                    room['running'] = False
            if room['running'] or pending_for(room):
                try:
                    if not reactions.step(room) and room['running']:
                        if not ai_step(room) and room.get('classic_melee'):
                            melee_ui = (app.extensions.get('combat_ui') or {}).get('classic_melee')
                            if melee_ui:
                                melee_ui.maybe_timeout_human_turn(room)
                except Exception:
                    app.logger.exception('UI AI step failed')
                    room['running'] = False
                    for key in list(room.get('auto_reactions', {})):
                        reactions.stop(room, key)
                    emit(room, 'error', 'AI 推进失败，已暂停。可以重试单步或由房主接管角色。')
        time.sleep(delay)

