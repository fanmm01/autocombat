from characters.character_rule_context import bind_rule as _bind_ui_reaction
from application.battle_reactions import resolve_ui_reaction
"""Browser reaction policies. Each tick settles one reaction, allowing cancellation."""
from flask import jsonify
from werkzeug.exceptions import BadRequest, Conflict, Forbidden


class Reactions:
    def __init__(self, bp, context):
        self.c = context
        bp.add_url_rule('/api/ui/rooms/<code>/auto-reaction', 'auto_reaction', self.configure, methods=['POST'])

    def key(self, eng, uid):
        return eng._summon_group_key(eng._resolve_uid(uid))

    def state(self, room, eng, uid):
        key = self.key(eng, uid)
        classic_meta = room.get('classic') or room.get('classic_melee')
        if classic_meta:
            return dict(enabled=True, choice=classic_meta['policies'].get(key, 'auto'), remaining=None, revision=0)
        p = room.get('auto_reactions', {}).get(key, {})
        return dict(enabled=p.get('remaining', 0) > 0, choice=p.get('choice', 'dodge'),
                    remaining=p.get('remaining', 0), revision=room.get('auto_versions', {}).get(key, 0))

    def stop(self, room, key):
        room.setdefault('auto_reactions', {}).pop(key, None)
        versions = room.setdefault('auto_versions', {})
        versions[key] = versions.get(key, 0) + 1

    def clean(self, room, eng):
        for key, p in list(room.get('auto_reactions', {}).items()):
            group = eng._get_summon_group(key)
            alive = bool(eng._get_alive_summon_group_members(key)) if group else (eng._get_combat_hp(key) or 0) > 0
            if (eng._get_state().get('phase') == 'ended'
                    or self.c['controller'](room, eng, key) != p['owner'] or not alive):
                self.stop(room, key)

    def configure(self, code):
        c = self.c
        data = c['body']()
        with c['guard'], c['ns']['_lock']:
            room = c['room_for'](code)
            if room.get('classic') or room.get('classic_melee'):
                raise BadRequest('请使用经典模式的反应策略按钮')
            eng = c['engine_for'](room)
            uid = data.get('uid')
            ids = {eng._resolve_uid(e['userId']) for e in eng._battle_unit_entries() + eng._get_initiative()}
            if not isinstance(uid, str) or uid not in ids:
                raise BadRequest('请选择有效角色')
            if c['controller'](room, eng, uid) != c['session_id']():
                raise Forbidden('只能设置自己控制单位的自动反应')
            rid = data.get('request_id')
            if not isinstance(rid, str) or not 1 <= len(rid) <= 100:
                raise BadRequest('缺少请求 ID')
            token = c['session_id']() + ':auto:' + rid
            if token in room['requests']:
                return jsonify(c['public'](room))
            key = self.key(eng, uid)
            if data.get('op') == 'start':
                if eng._get_state().get('phase') not in ('active', 'preparation'):
                    raise Conflict('战斗已结束')
                if (eng._get_combat_hp(uid) or 0) <= 0:
                    raise BadRequest('该单位当前无法反应')
                if data.get('revision') != self.state(room, eng, uid)['revision']:
                    raise Conflict('设置已更新，请重新开启自动反应')
                choice, count = data.get('choice'), data.get('count')
                if choice not in ('dodge', 'counter', 'block') or type(count) is not int or not 1 <= count <= 999:
                    raise BadRequest('请选择反应方式与 1–999 次反应')
                if choice == 'block' and not eng.get_char(uid).get_attr('可格挡', 0):
                    raise BadRequest('该单位不能格挡')
                self.stop(room, key)
                room['auto_reactions'][key] = dict(owner=c['session_id'](), choice=choice, remaining=count)
                output = f'{eng.get_char(uid).name} 已开启自动反应 ×{count}'
            elif data.get('op') == 'stop':
                self.stop(room, key)
                output = f'{eng.get_char(uid).name} 已停止自动反应，后续反应请手动选择'
            else:
                raise BadRequest('请选择开启或停止')
            room['requests'][token] = True
            while len(room['requests']) > 200:
                room['requests'].popitem(last=False)
            c['emit'](room, 'auto_reaction', output)
            return jsonify(c['public'](room))

    resolve = _bind_ui_reaction(resolve_ui_reaction, globals())

    def step(self, room):
        c = self.c
        eng = c['engine_for'](room)
        p = c['pending_for'](room)
        if not p or eng._get_state().get('phase') != 'active':
            return False
        uid = eng._resolve_uid(p.get('def_uid', ''))
        classic_meta = room.get('classic') or room.get('classic_melee')
        if classic_meta:
            from ai.v2.ai_reactions import reaction_values
            key = self.key(eng, uid)
            choice = classic_meta['policies'].get(key, 'auto')
            if choice == 'auto' or not p.get('can_' + choice, choice != 'block'):
                scores = reaction_values(eng, p.get('atk_uid') or p.get('caster_id'), uid,
                                         p.get('can_dodge', True), p.get('can_counter', True),
                                         p.get('can_block', False), p.get('atk_rank'),
                                         p.get('dmg_dice', '1d8'), p.get('restim_mode'))
                choice = max(scores, key=scores.get) if scores else 'dodge'
            with c['ns']['_lock'], c['room_random'](room):
                c['emit'](room, 'reaction', self.resolve(room, choice))
            return True
        if (eng._get_combat_hp(uid) or 0) <= 0:
            with c['ns']['_lock'], c['room_random'](room):
                c['emit'](room, 'reaction', self.resolve(room, 'dodge'))
            return True
        key = self.key(eng, uid)
        policy = room.get('auto_reactions', {}).get(key)
        if not policy or c['controller'](room, eng, uid) != policy['owner']:
            return False
        if not p.get('can_' + policy['choice'], policy['choice'] != 'block'):
            self.stop(room, key)
            c['emit'](room, 'auto_reaction', '预设反应不可用，已停止自动反应，请手动选择')
            return True
        with c['ns']['_lock'], c['room_random'](room):
            output = self.resolve(room, policy['choice'])
            policy['remaining'] -= 1
            if policy['remaining'] <= 0:
                self.stop(room, key)
            c['emit'](room, 'auto_reaction', output + f'\n自动反应剩余 {policy["remaining"]} 次')
        return True
