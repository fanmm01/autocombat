from characters.character_rule_context import bind_rule as _bind_ui_function
from web import ui_battle_views as _ui_battle_views
from web import ui_battle_runner as _ui_battle_runner
from web import ui_battle_actions as _ui_battle_actions
from web.ui_battle_context import create_context
from combat.presentation import capture, recording

"""Local/LAN browser adapter. All combat execution stays in the existing engine.

UI rooms use a separate battle-id namespace and cookie-based membership. State
and event history are intentionally process-local, just like the legacy API.
"""
import copy
import csv
import io
import json
import os
import random
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from pathlib import Path

from flask import Blueprint, Response, jsonify, redirect, request, send_from_directory
from werkzeug.exceptions import BadRequest, Conflict, Forbidden, NotFound
from config.combat_settings import value as setting, snapshot as settings_snapshot, settings_scope, instance_name

from infrastructure.project_paths import PROJECT_ROOT as ROOT
from infrastructure.ui_origin import check_origin


def register_ui(app, ns):
    _ui_context = create_context(globals())
    bp = Blueprint('combat_ui', __name__)
    rooms, jobs, identities = {}, {}, {}
    guard = threading.RLock()
    instance = instance_name()
    cookie_name = 'combat_ui_session' + ('' if instance == '8889' else '_' + instance)
    try:
        lan_ips = sorted({r[4][0] for r in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
                          if not r[4][0].startswith(('127.', '169.254.'))})
    except OSError:
        lan_ips = []
    # Exposed to regression tests, not HTTP clients.
    app.extensions['combat_ui'] = {'rooms': rooms, 'jobs': jobs, 'lock': guard}

    def clean(value):
        return json.loads(json.dumps(value, ensure_ascii=False, default=lambda v: list(v) if isinstance(v, set) else str(v)))

    def _session_token():
        header_tok = (request.headers.get('X-Combat-Session') or '').strip()
        return header_tok or request.cookies.get(cookie_name, '')

    def _identity_session_id():
        token = _session_token()
        saved = store.get('identity', token) if token else None
        return saved['player'] if saved else ''

    def session_id():
        sid = _identity_session_id()
        if sid:
            return sid
        ac = app.extensions.get('combat_ui', {}).get('autochess')
        if ac is not None:
            acc = ac._current_account()
            if acc:
                return 'acc:' + acc['id']
        return ''

    @app.before_request
    def isolate_ui_battles():
        # UI combat is private to its cookie-authenticated adapter. Legacy callers
        # must not bypass room permissions by guessing its predictable battle id.
        if request.path.startswith('/api/pvp/ui_'):
            return jsonify(error=True, message='浏览器房间请使用 /api/ui/ 接口'), 403

    def body():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise BadRequest('请求必须为 JSON 对象')
        check_origin()
        return data

    catalog = _bind_ui_function(_ui_battle_views.catalog, _ui_context)

    def room_for(code, host=False):
        room = rooms.get(code.upper())
        if not room:
            raise NotFound('房间不存在或服务已重启，请重新创建房间')
        if room.get('classic'):
            app.extensions['combat_ui']['classic'].rejoin(room)
        if session_id() not in room['members']:
            raise Forbidden('请先加入房间')
        if host and session_id() != room['host']:
            raise Forbidden('此操作需要房主执行')
        return room

    def engine_for(room):
        eng = ns['_battles'].get(room['battle_id'])
        if not eng:
            raise NotFound('对局已失效，请创建新房间')
        return eng

    def clone_engine(eng):
        # Immutable pinned weights are large. Share them in dry-run clones;
        # clone mutable combat state only (especially for every movement cell).
        q = getattr(eng, '_ui_q_table', None)
        return copy.deepcopy(eng, {id(q): q} if q is not None else {})

    @contextmanager
    def room_random(room):
        eng = engine_for(room)
        with capture(eng, room['revision'] + 1) as steps:
            try:
                yield
            except Exception:
                room.pop('_presentation', None)
                raise
            else:
                if steps:
                    room.setdefault('_presentation', []).extend(steps)
            finally:
                room['rng'] = eng._rng.getstate()

    def active(eng):
        il, st = eng._get_initiative(), eng._get_state() or {}
        idx = st.get('activeIndex', 0)
        return il[idx] if 0 <= idx < len(il) else None

    def pending_for(room):
        p = ns['_pending_reactions'].get(room['battle_id'])
        return (p[0] if p else None) if isinstance(p, list) else p

    def controller(room, eng, uid):
        base = eng._resolve_uid(uid)
        if base in room['controls']:
            return room['controls'][base]
        return room['controls'].get(eng._summon_group_key(base), 'ai')

    def sync_controls(room, eng):
        eng._player_controllers = {}
        for uid in eng.characters:
            who = controller(room, eng, uid)
            if who != 'ai':
                eng._player_controllers[uid] = [who]

    def invoke(name, battle_id=None, data=None):
        result, status = ns['_invoke_battle_service'](name, battle_id, data or {})
        result = app.json.loads(app.json.dumps(result))
        if status >= 400:
            raise BadRequest(result.get('message', '战斗操作失败'))
        return result

    basic_attack_available = _bind_ui_function(_ui_battle_views.basic_attack_available, _ui_context)

    cake_unavailable_reason = _bind_ui_function(_ui_battle_views.cake_unavailable_reason, _ui_context)

    cake_options = _bind_ui_function(_ui_battle_views.cake_options, _ui_context)

    spell_info = _bind_ui_function(_ui_battle_views.spell_info, _ui_context)

    spell_target_uids = _bind_ui_function(_ui_battle_views.spell_target_uids, _ui_context)

    cell_skill_options = _bind_ui_function(_ui_battle_views.cell_skill_options, _ui_context)

    snapshot = _bind_ui_function(_ui_battle_views.snapshot, _ui_context)

    def emit(room, kind, output=''):
        room['revision'] += 1
        eng = engine_for(room)
        room['rng'] = eng._rng.getstate()
        sync_controls(room, eng)
        reactions.clean(room, eng)
        if room.get('classic'):
            app.extensions['combat_ui']['classic'].room_event(room, eng)
        if room.get('classic_melee'):
            app.extensions['combat_ui']['classic_melee'].room_event(room, eng)
        if 'tournaments' in app.extensions['combat_ui']:
            app.extensions['combat_ui']['tournaments'].room_event(room, eng)
        extra = eng._drain_battle_events()
        if extra:
            output += '\n' + '\n'.join(extra)
        event = dict(id=room['revision'], kind=kind, output=output.strip(), time=time.time(), snapshot=snapshot(room))
        current = recording(eng)
        steps = room.pop('_presentation', [])
        if current:
            steps.extend(current.rows)
            current.rows.clear()
        pending = pending_for(room)
        if pending and pending.get('restim_mode') == 1:
            for step in steps:
                if step['kind'] == 'roll':
                    step.pop('value', None)
                    step.pop('rank', None)
        event['presentation'] = steps
        room['history'].append(event)
        room['history'] = room['history'][-room['settings']['ROOM_HISTORY_LIMIT']:]
        if room.get('story') and 'stories' in app.extensions['combat_ui']:
            app.extensions['combat_ui']['stories'].battles.room_event(room, eng)
        room['updated'].set()
        return event

    public = _bind_ui_function(_ui_battle_views.public, _ui_context)

    def valid_teams(data):
        valid = {c['serial'] for c in catalog()}
        teams = []
        for key in ('team_a', 'team_b'):
            team = data.get(key, [])
            if not isinstance(team, list) or not 1 <= len(team) <= 6 or any(not isinstance(s, str) or s not in valid for s in team):
                raise BadRequest('每队请选择 1–6 名有效角色')
            if len(set(team)) != len(team):
                raise BadRequest('同队角色不能重复')
            teams.append(team)
        size = data.get('map_size', setting('DEFAULT_MAP_SIZE'))
        if not isinstance(size, str) or not re.fullmatch(r'(?:[8-9]|1[0-6])x(?:[8-9]|1[0-6])', size):
            raise BadRequest('地图边长应为 8–16')
        return teams

    ai_step = _bind_ui_function(_ui_battle_runner.ai_step, _ui_context)

    runner = _bind_ui_function(_ui_battle_runner.runner, _ui_context)

    @bp.errorhandler(BadRequest)
    @bp.errorhandler(Forbidden)
    @bp.errorhandler(NotFound)
    @bp.errorhandler(Conflict)
    def ui_error(e):
        return jsonify(error=True, message=e.description), e.code

    @bp.get('/')
    @bp.get('/index.html')
    def root():
        # Tunnel users commonly open the bare host. Keep invite links working.
        query = '?' + request.query_string.decode('latin-1') if request.query_string else ''
        return redirect('/ui/' + query, code=302)

    @bp.get('/ui/')
    @bp.get('/ui/<path:path>')
    def serve(path='index.html'):
        dist = ROOT / 'frontend' / 'dist'
        if path.startswith(('portraits/', 'icons/')):
            try:
                return send_from_directory(ROOT / 'frontend' / 'public', path)
            except NotFound:
                return send_from_directory(dist, path)
        if not (dist / 'index.html').exists():
            return Response('请先在 frontend 目录运行 npm install 和 npm run build。', status=503, content_type='text/plain; charset=utf-8')
        return send_from_directory(dist, path if (dist / path).is_file() else 'index.html')

    @bp.get('/api/ui/catalog')
    def get_catalog():
        data = ns['characters_data_pvp']
        return jsonify(characters=clean(catalog()),
                       summon_templates=clean(data.SUMMON_TEMPLATES),
                       item_templates=clean(data.ITEM_TEMPLATES))

    @bp.get('/api/ui/presets')
    def get_presets():
        from config.team_tables import TEAM_TABLES_2V2, TEAM_TABLES_3V3
        from application.team_validation import valid_team
        valid = {c['serial'] for c in catalog()}
        return jsonify(presets=[dict(format=f, index=i, team=t, valid=valid_team(t, f, valid))
            for f, teams in [('2v2', TEAM_TABLES_2V2), ('3v3', TEAM_TABLES_3V3)] for i, t in enumerate(teams)])

    @bp.post('/api/ui/session')
    def get_session():
        data = body()
        token = _session_token()
        sid = _identity_session_id()
        if not sid:
            token = secrets.token_urlsafe(32)
            sid = 'player_' + secrets.token_hex(8)
            identities[token] = sid
            store.put('identity', dict(id=token, player=sid))
        name = str(data.get('name', '指挥官')).strip()[:20] or '指挥官'
        response = jsonify(id=sid, name=name, session_token=token)
        response.set_cookie(cookie_name, token, httponly=True, samesite='Strict', max_age=86400 * 7)
        return response

    @bp.post('/api/ui/rooms')
    def create_room():
        data = body()
        sid = session_id()
        return jsonify(public(create_room_state(data, sid), True))

    def create_room_state(data, sid):
        if not sid:
            raise Forbidden('请先建立玩家会话')
        a, b = valid_teams(data)
        with guard, settings_scope():
            code = secrets.token_hex(3).upper()
            while code in rooms:
                code = secrets.token_hex(3).upper()
            battle_id = 'ui_' + code
            invoke('create_battle', data=dict(group_id=battle_id, mode='multi_pvp', team_a=a,
                                              team_b=b, seed=data.get('seed', secrets.randbits(31)), map_size=data.get('map_size', setting('DEFAULT_MAP_SIZE'))))
            eng = ns['_battles'][battle_id]
            eng._settings = settings_snapshot()
            eng._ui_deferred_ai = True
            eng._range_override_snapshot = getattr(ns['characters_data_pvp'], 'GLOBAL_RANGE_OVERRIDE', 0)
            eng._summon_templates_snapshot = copy.deepcopy(ns['characters_data_pvp'].SUMMON_TEMPLATES)
            eng._item_templates_snapshot = copy.deepcopy(ns['characters_data_pvp'].ITEM_TEMPLATES)
            eng._ui_q_table = ns['_load_q_table_pvp']()
            local = data.get('local', True) is True
            ai_slots = data.get('ai_slots', [])
            if not isinstance(ai_slots, list) or any(not isinstance(s, str) for s in ai_slots):
                raise BadRequest('AI 角色设置无效')
            ai = set(ai_slots)
            controls = {}
            for entry in eng._get_initiative():
                uid = eng._resolve_uid(entry['userId'])
                slot = entry['team'] + ':' + eng.get_char(uid).serial
                controls[uid] = 'ai' if slot in ai else sid
            room = dict(code=code, battle_id=battle_id, name=str(data.get('name', '星序演习室'))[:30],
                        host=sid, local=local, controls=controls, revision=0,
                        members={sid: dict(id=sid, name=str(data.get('player_name', '指挥官'))[:20], ready=True, spectator=False)},
                        history=[], requests=OrderedDict(), running=False, speed=setting('ROOM_DEFAULT_SPEED'), settings=settings_snapshot(), updated=threading.Event(), touched=time.time())
            room['rng'] = eng._rng.getstate()
            rooms[code] = room
            emit(room, 'created', '战术室已就绪。调整角色控制权与站位后，开始本次演习。')
            threading.Thread(target=runner, args=(code,), daemon=True).start()
            return room

    @bp.post('/api/ui/rooms/<code>/join')
    def join_room(code):
        data = body()
        sid = session_id()
        if not sid:
            raise Forbidden('请先建立玩家会话')
        with guard:
            room = rooms.get(code.upper())
            if not room:
                raise NotFound('房间不存在或服务已重启')
            if room.get('classic'):
                app.extensions['combat_ui']['classic'].rejoin(room)
                return jsonify(public(room, True))
            if room.get('classic_melee'):
                app.extensions['combat_ui']['classic_melee'].rejoin_battle(room)
                return jsonify(public(room, True))
            if room['local'] and sid != room['host']:
                raise Forbidden('本地演习不接受其他玩家，请创建局域网房间')
            existing = room['members'].get(sid)
            room['members'][sid] = existing or dict(id=sid, name=str(data.get('name', '指挥官'))[:20],
                                                     ready=False, spectator=data.get('spectator', False) is True)
            room['touched'] = time.time()
            emit(room, 'member', f"{room['members'][sid]['name']} 加入了房间")
            return jsonify(public(room, True))

    @bp.get('/api/ui/rooms/<code>')
    def get_room(code):
        with guard:
            room = room_for(code)
            room['touched'] = time.time()
            return jsonify(public(room, True))

    @bp.get('/api/ui/rooms/<code>/events')
    def room_events(code):
        with guard:
            room = room_for(code)
            room['touched'] = time.time()
            last = request.headers.get('Last-Event-ID', request.args.get('after', '0'))
            try:
                after = int(last)
            except ValueError:
                raise BadRequest('无效的事件序号')

        def stream():
            nonlocal after
            # Short, renewable connections avoid retaining idle server threads forever.
            until = time.monotonic() + 25
            while time.monotonic() < until:
                with guard:
                    if code.upper() not in rooms:
                        return
                    history = room['history']
                    if history and after < history[0]['id'] - 1:
                        yield 'event: reset\ndata: {}\n\n'
                        return
                    events = [e for e in history if e['id'] > after]
                    meta = dict(running=room['running'], speed=room['speed'], members=list(room['members'].values()), controls=room['controls'], tournament=tournaments.room_context(room), story=room.get('story'))
                    room['updated'].clear()
                for event in events:
                    after = event['id']
                    yield f"id: {after}\ndata: {json.dumps(dict(event=event, **meta), ensure_ascii=False)}\n\n"
                if not events:
                    yield ': heartbeat\n\n'
                room['updated'].wait(2)
        return Response(stream(), mimetype='text/event-stream', headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})

    @bp.get('/api/ui/rooms/<code>/poll')
    def room_poll(code):
        try:
            after = int(request.args.get('after', '0'))
        except (TypeError, ValueError):
            raise BadRequest('无效的事件序号')
        try:
            timeout = max(0.0, min(10.0, float(request.args.get('timeout', '8.0'))))
        except (TypeError, ValueError):
            timeout = 8.0

        deadline = time.monotonic() + timeout
        while True:
            with guard:
                room = room_for(code)
                room['touched'] = time.time()
                history = room['history']
                meta = dict(
                    revision=room['revision'],
                    running=room['running'],
                    speed=room['speed'],
                    members=list(room['members'].values()),
                    controls=room['controls'],
                    classic=room.get('classic'),
                    tournament=tournaments.room_context(room),
                    story=room.get('story'),
                )
                if room.get('classic_melee'):
                    meta['classic_melee'] = room['classic_melee']
                if history and after < history[0]['id'] - 1:
                    return jsonify(events=[], reset=True, **meta)
                events = [e for e in history if e['id'] > after]
                if events:
                    return jsonify(events=events, reset=False, **meta)
                room['updated'].clear()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return jsonify(events=[], reset=False, **meta)
            room['updated'].wait(min(remaining, 1.5))

    @bp.post('/api/ui/rooms/<code>/control')
    def control_room(code):
        data = body()
        with guard:
            room = room_for(code)
            if room.get('classic'):
                return app.extensions['combat_ui']['classic'].control(room, data)
            if room.get('classic_melee'):
                return app.extensions['combat_ui']['classic_melee'].control_battle(room, data)
            eng = engine_for(room)
            op = data.get('op')
            if op == 'ready':
                room['members'][session_id()]['ready'] = bool(data.get('ready', True))
            elif op == 'leave':
                if session_id() == room['host']:
                    room['running'] = False
                else:
                    room['members'].pop(session_id(), None)
                    for uid, who in list(room['controls'].items()):
                        if who == session_id():
                            room['controls'][uid] = room['host']
            else:
                room_for(code, True)
                if op == 'assign':
                    uid, who = data.get('uid'), data.get('controller')
                    if room.get('story') and room['story'].get('control') == 'NONE' and who != 'ai':
                        raise Forbidden('本剧情战斗要求全部由 AI 控制')
                    valid_units = {eng._resolve_uid(e['userId']) for e in eng._battle_unit_entries()}
                    if uid not in valid_units or (who != 'ai' and (who not in room['members'] or room['members'][who]['spectator'])):
                        raise BadRequest('请选择有效角色和控制者')
                    if pending_for(room):
                        raise Conflict('请先处理当前防御反应')
                    room['controls'][eng._summon_group_key(uid)] = who
                    if room.get('tournament_id') and who != 'ai':
                        room['manual'] = True
                    sync_controls(room, eng)
                elif op == 'start':
                    if not all(m['ready'] for m in room['members'].values() if not m['spectator']):
                        raise Conflict('请等待所有玩家准备')
                    with room_random(room):
                        result = invoke('prepare_ready', room['battle_id'])
                    room['running'] = True
                    emit(room, 'start', result.get('output', '演习开始'))
                    return jsonify(public(room))
                elif op == 'play':
                    room['running'] = True
                elif op == 'pause':
                    room['running'] = False
                elif op == 'speed':
                    if data.get('speed') not in (1, 2, 4):
                        raise BadRequest('播放速度请选择 1、2 或 4')
                    room['speed'] = data['speed']
                elif op == 'step':
                    room['running'] = False
                    if not ai_step(room):
                        raise Conflict('当前需要玩家行动或防御反应，无法推进 AI')
                    return jsonify(public(room))
                else:
                    raise BadRequest('不支持的房间操作')
            emit(room, 'control', '')
            return jsonify(public(room))

    action_payload = _bind_ui_function(_ui_battle_actions.action_payload, _ui_context)

    execute = _bind_ui_function(_ui_battle_actions.execute, _ui_context)

    @bp.post('/api/ui/rooms/<code>/preview')
    def preview_action(code):
        return _bind_ui_function(_ui_battle_actions.preview_action, _ui_context)(code)

    @bp.post('/api/ui/rooms/<code>/options')
    def action_options(code):
        return _bind_ui_function(_ui_battle_actions.action_options, _ui_context)(code)

    @bp.post('/api/ui/rooms/<code>/action')
    def submit_ui_action(code):
        return _bind_ui_function(_ui_battle_actions.submit_ui_action, _ui_context)(code)

    from web.ui_reactions import Reactions
    _ui_context.update(locals())
    reactions = Reactions(bp, locals())
    app.extensions['combat_ui']['reactions'] = reactions
    from web.ui_management import Management
    from infrastructure.ui_store import Store
    from web.ui_tasks import Tasks
    from simulation.ui_simulation_queue import SimulationQueue
    from infrastructure.project_paths import runtime_dir
    from accounts.autochess_auth import AutoChessAuthService
    runtime = runtime_dir()
    runtime.mkdir(exist_ok=True)
    store = Store(runtime / ('browser.sqlite3' if instance == '8889' else f'browser-{instance}.sqlite3'))
    auth_cookie = 'autochess_auth' + ('' if instance == '8889' else '_' + instance)
    auth = AutoChessAuthService(store, cookie_name=auth_cookie)
    management = Management(bp, locals(), auth=auth)
    from web.ui_settings import Settings
    settings = Settings(bp, locals(), management, instance)
    app.extensions['combat_ui']['settings'] = settings
    simulation_queue = SimulationQueue()
    tasks = Tasks(bp, locals(), management, store)
    app.extensions['combat_ui'].update(management=management, store=store, tasks=tasks, simulation_queue=simulation_queue, auth=auth)
    from web.ui_tournaments import Tournaments
    tournaments = Tournaments(bp, locals(), management, store)
    app.extensions['combat_ui']['tournaments'] = tournaments
    from web.ui_story import Stories
    _ui_context.update(locals())
    stories = Stories(bp, locals(), store, management.runtime, management=management)
    app.extensions['combat_ui']['stories'] = stories
    from web.ui_autochess import AutoChessUI
    autochess = AutoChessUI(bp, locals(), store, auth=auth)
    app.extensions['combat_ui']['autochess'] = autochess
    from web.ui_classic import ClassicUI
    classic = ClassicUI(bp, locals(), store, auth)
    app.extensions['combat_ui']['classic'] = classic
    from web.ui_classic_melee import ClassicMeleeUI
    classic_melee = ClassicMeleeUI(bp, locals(), store, auth)
    app.extensions['combat_ui']['classic_melee'] = classic_melee
    from infrastructure.ui_db_sync import DatabaseSync
    db_sync = DatabaseSync(
        bp,
        store,
        auth=auth,
        on_records_changed=lambda changed: autochess.invalidate_matches(
            [rid for kind, rid in changed if kind == 'autochess_match']
        ),
        auto_start=False,
    )
    auth.set_sync_guard(db_sync.ensure_critical_synced)
    app.extensions['combat_ui']['db_sync'] = db_sync
    if db_sync.enabled and db_sync.peer_url:
        db_sync.wait_for_startup_sync()
    from infrastructure.demo_pack_loader import load_bundled_demo_pack
    load_bundled_demo_pack(store, auth, app=app)
    if db_sync.enabled and db_sync.peer_url:
        db_sync.start()
    from web.ui_utilities import register_utilities
    register_utilities(bp, locals())
    _ui_context.update(locals())
    app.register_blueprint(bp)
