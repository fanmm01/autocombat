"""Isolated 3-team / 5-team classic melee orchestration (solo + multiplayer rooms).

Strictly separated from ClassicUI (2-team free battle & tournaments) by using:
  - Dedicated URL prefix: /api/ui/classic/melee/...
  - Dedicated Store kind: 'classic_melee' (never writes to 'classic_match')
  - Dedicated room tag:   room['classic_melee'] (never sets room['classic'])
"""
from collections import OrderedDict
import copy
import hashlib
import random
import re
import secrets
import threading
import time

from flask import jsonify, request
from werkzeug.exceptions import BadRequest, Conflict, Forbidden, NotFound

from accounts.classic_progression import ACCOUNT, ClassicProgression
from combat.melee_rules import (
    MELEE_ALLOWED_TEAM_COUNTS,
    MELEE_DEFAULT_MAP_SIZE,
    MELEE_MAX_ROUNDS,
    MELEE_MAX_TEAM_SIZE,
    MELEE_OVERTIME_START_ROUND,
    melee_placement_coins,
    melee_team_ids,
    melee_team_meta,
)
from config.combat_settings import settings_scope, snapshot as settings_snapshot

MELEE_RULE_NOTICE = '混战规则：同队为友、其余存活队伍皆敌；全图群攻命中全场异队；主动食用／给予消耗主动作。'
MELEE_STORE_KIND = 'classic_melee'
MELEE_TURN_TIMEOUT_SEC = 45.0
MELEE_LOBBY_IDLE_SEC = 3600.0


class ClassicMeleeUI:
    def __init__(self, bp, context, store, auth):
        self.c, self.store, self.auth = context, store, auth
        self.progression = ClassicProgression(auth, lambda: {x['serial'] for x in context['catalog']()})
        self.lobbies = {}
        self.lobby_lock = threading.RLock()
        for path, name, methods in [
            ('/classic/melee/matches', 'solo_matches', ['GET']),
            ('/classic/melee/solo', 'create_solo', ['POST']),
            ('/classic/melee/matches/<mid>', 'resume_solo', ['GET']),
            ('/classic/melee/rooms', 'lobby_rooms', ['GET', 'POST']),
            ('/classic/melee/rooms/<code>', 'get_lobby', ['GET']),
            ('/classic/melee/rooms/<code>/join', 'join_lobby', ['POST']),
            ('/classic/melee/rooms/<code>/poll', 'poll_lobby', ['GET']),
            ('/classic/melee/rooms/<code>/control', 'control_lobby', ['POST']),
            ('/classic/melee/battle/<code>/choices', 'battle_choices', ['GET', 'POST']),
        ]:
            bp.add_url_rule('/api/ui' + path, 'classic_melee_' + name, getattr(self, name), methods=methods)

    # ── Account & validation helpers ──

    def _account_record(self):
        acc = self.c['app'].extensions['combat_ui']['autochess']._current_account()
        if not acc:
            raise Forbidden('请先在大厅登录账号，以参与经典混战并保存金币')
        return acc

    def _account_id(self):
        return self._account_record()['id']

    def _require_sid(self):
        sid = self.c['session_id']()
        if not sid:
            raise Forbidden('请先建立玩家会话')
        return sid

    def _validate_team_count_and_size(self, team_count, team_size):
        if type(team_count) is not int or team_count not in MELEE_ALLOWED_TEAM_COUNTS:
            raise BadRequest('混战队伍数仅支持 3 队或 5 队')
        max_size = MELEE_MAX_TEAM_SIZE[team_count]
        if type(team_size) is not int or not 1 <= team_size <= max_size:
            raise BadRequest(f'{team_count} 队混战每队人数请选择 1–{max_size}')
        return team_count, team_size

    def _validate_map_size(self, raw, team_count):
        default_size = MELEE_DEFAULT_MAP_SIZE[team_count]
        size = raw or default_size
        if not isinstance(size, str) or not re.fullmatch(r'(?:1[0-6])x(?:1[0-6])', size):
            raise BadRequest('混战地图边长请选择 10–16（如 12x12 或 14x14）')
        return size

    def _validate_serials(self, serials, expected_size, account_id=None, check_unlocked=False):
        valid = self.progression.serials()
        if not isinstance(serials, list) or len(serials) != expected_size:
            raise BadRequest(f'每队请选择 {expected_size} 名有效角色')
        cleaned = []
        for s in serials:
            if not isinstance(s, str) or s.upper() not in valid:
                raise BadRequest(f'无效角色：{s}')
            cleaned.append(s.upper())
        if len(set(cleaned)) != len(cleaned):
            raise BadRequest('同队角色不能重复')
        if check_unlocked and account_id:
            try:
                unlocked = set(self.progression.profile(account_id)['unlocked'])
            except ValueError as exc:
                raise Conflict(str(exc)) from exc
            if not set(cleaned) <= unlocked:
                raise Forbidden('正式混战只能使用已解锁角色；沙盒可试用全部角色')
        return cleaned

    def _random_serials(self, size, pool, rng=None, avoid=None):
        rng = rng or random.Random()
        items = sorted(set(pool))
        if len(items) < size:
            raise BadRequest('可用角色数量不足')
        preferred = [s for s in items if s not in (avoid or set())]
        if len(preferred) >= size:
            return rng.sample(preferred, size)
        picked = list(preferred)
        rem = [s for s in items if s not in picked]
        picked.extend(rng.sample(rem, size - len(picked)))
        return picked

    def _seed(self, data):
        seed = data.get('seed', secrets.randbits(31))
        if type(seed) is not int or not 0 <= seed < 2**31:
            raise BadRequest('种子必须为 0–2147483647 的整数')
        return seed

    # ── Shared battle room builder (isolated from 2-team create_room_state) ──

    def _create_melee_battle_room(self, doc, sid_by_team, members_map, host_sid, local):
        c = self.c
        ns = c['ns']
        teams_spec = doc['params']['teams']
        map_size = doc['params']['map_size']
        seed = doc['params']['seed']
        team_count = doc['team_count']

        with c['guard'], settings_scope():
            code = secrets.token_hex(3).upper()
            while code in c['rooms']:
                code = secrets.token_hex(3).upper()
            battle_id = 'ui_melee_' + code
            c['invoke'](
                'create_battle',
                data=dict(
                    group_id=battle_id,
                    mode='classic_melee',
                    teams=teams_spec,
                    seed=seed,
                    map_size=map_size,
                    overtime_start_round=MELEE_OVERTIME_START_ROUND[team_count],
                    max_rounds=MELEE_MAX_ROUNDS[team_count],
                ),
            )
            eng = ns['_battles'][battle_id]
            eng._settings = settings_snapshot()
            eng._ui_deferred_ai = True
            eng._classic_play = True
            eng._range_override_snapshot = getattr(ns['characters_data_pvp'], 'GLOBAL_RANGE_OVERRIDE', 0)
            eng._summon_templates_snapshot = copy.deepcopy(ns['characters_data_pvp'].SUMMON_TEMPLATES)
            eng._item_templates_snapshot = copy.deepcopy(ns['characters_data_pvp'].ITEM_TEMPLATES)
            eng._ui_q_table = ns['_load_q_table_pvp']()
            eng.max_rounds = MELEE_MAX_ROUNDS[team_count]
            eng.overtime_start_round = MELEE_OVERTIME_START_ROUND[team_count]

            controls = {}
            for entry in eng._get_initiative():
                uid = eng._resolve_uid(entry['userId'])
                tid = entry.get('team', 'Y')
                owner_sid = sid_by_team.get(tid)
                controls[uid] = owner_sid if owner_sid else 'ai'

            # Load saved classic reaction preferences per human player
            policies = dict(doc.get('policies') or {})
            for tid, owner_sid in sid_by_team.items():
                if not owner_sid:
                    continue
                acc_id = None
                for aid, pinfo in (doc.get('participants') or {}).items():
                    if pinfo.get('team') == tid:
                        acc_id = aid
                        break
                saved = (self.store.get(ACCOUNT, acc_id) or {}).get('classic_reactions', {}) if acc_id else {}
                for entry in eng._get_initiative():
                    if entry.get('team') == tid:
                        uid = eng._resolve_uid(entry['userId'])
                        ch = eng.get_char(uid)
                        if ch:
                            policies.setdefault(eng._summon_group_key(uid), saved.get(ch.serial, 'auto'))
            doc['policies'] = policies

            room = dict(
                code=code,
                battle_id=battle_id,
                name=doc['params'].get('name', f'经典 {team_count} 队混战'),
                host=host_sid,
                local=local,
                controls=controls,
                revision=0,
                members=members_map,
                history=[],
                requests=OrderedDict(),
                running=False,
                speed=1,
                settings=settings_snapshot(),
                updated=threading.Event(),
                touched=time.time(),
                classic_melee=doc,
            )
            doc['room'] = code
            doc['notice'] = MELEE_RULE_NOTICE
            c['sync_controls'](room, eng)
            room['rng'] = eng._rng.getstate()
            c['rooms'][code] = room

            if doc.get('result'):
                state = eng._get_state()
                state['phase'] = 'ended'
                eng._set_state(state)
                eng._battle_result = copy.deepcopy(doc['result'])
                doc['started'] = True
                room['running'] = False
            else:
                with c['room_random'](room):
                    c['invoke']('prepare_ready', battle_id)
                doc['started'] = True
                room['running'] = True
                self._refresh_turn_deadline(room, eng)

            if local:
                self.store.put(MELEE_STORE_KIND, doc)
            c['emit'](room, 'classic_melee', MELEE_RULE_NOTICE)
            threading.Thread(target=c['runner'], args=(code,), daemon=True).start()
            return room

    def _refresh_turn_deadline(self, room, eng):
        meta = room.get('classic_melee')
        if not meta or meta.get('local') or (eng._get_state() or {}).get('phase') != 'active':
            if meta:
                meta['turn_deadline'] = None
                meta['turn_uid'] = None
            return
        entry = self.c['active'](eng)
        if not entry:
            meta['turn_deadline'] = None
            meta['turn_uid'] = None
            return
        uid = eng._resolve_uid(entry['userId'])
        ctrl = self.c['controller'](room, eng, uid)
        if ctrl and ctrl != 'ai':
            if meta.get('turn_uid') != uid or not meta.get('turn_deadline'):
                meta['turn_uid'] = uid
                meta['turn_deadline'] = time.time() + MELEE_TURN_TIMEOUT_SEC
        else:
            meta['turn_uid'] = None
            meta['turn_deadline'] = None

    def _sid_account_id(self, room, sid):
        meta = room.get('classic_melee') or {}
        for aid, info in (meta.get('participants') or {}).items():
            if info.get('sid') == sid:
                return aid
        try:
            acc = self.c['app'].extensions['combat_ui']['autochess']._current_account()
            return acc['id'] if acc else None
        except Exception:
            return None

    # ── Solo 3-team / 5-team melee routes ──

    def solo_matches(self):
        account_id = self._account_id()
        rows = [
            d for d in self.store.list(MELEE_STORE_KIND, include_updated_at=True)
            if d.get('account_id') == account_id and d.get('local')
        ]
        rows.sort(key=lambda x: x.get('updated_at', 0), reverse=True)
        return jsonify(matches=rows[:30])

    def create_solo(self):
        acc = self._account_record()
        account_id = acc['id']
        sid = self._require_sid()
        data = self.c['body']()
        team_count, team_size = self._validate_team_count_and_size(
            data.get('team_count', 3), data.get('team_size', 1),
        )
        sandbox = data.get('sandbox') is True
        map_size = self._validate_map_size(data.get('map_size'), team_count)
        rid = data.get('request_id')
        if not isinstance(rid, str) or not 1 <= len(rid) <= 100:
            raise BadRequest('缺少请求 ID')

        team_ids = melee_team_ids(team_count)
        raw_teams = data.get('teams') or {}
        if not isinstance(raw_teams, dict):
            raise BadRequest('队伍配置格式无效')

        seed = self._seed(data)
        fill_rng = random.Random(seed ^ 0x5A3C)
        all_serials = sorted(self.progression.serials())
        player_team = 'Y'
        teams_spec = []
        used_across_ai = set()

        for idx, tid in enumerate(team_ids):
            meta = melee_team_meta(tid, idx)
            provided = raw_teams.get(tid)
            if tid == player_team:
                serials = self._validate_serials(
                    provided, team_size, account_id=account_id, check_unlocked=not sandbox,
                )
            elif provided and isinstance(provided, list) and len(provided) == team_size:
                serials = self._validate_serials(provided, team_size, check_unlocked=False)
            else:
                serials = self._random_serials(team_size, all_serials, rng=fill_rng, avoid=used_across_ai)
                used_across_ai.update(serials)
            teams_spec.append({
                'id': tid,
                'name': meta['name'],
                'serials': serials,
                'owner_name': acc.get('display_name', '指挥官') if tid == player_team else 'AI',
                'is_ai': tid != player_team,
            })

        mid = hashlib.sha256((account_id + ':melee_solo:' + rid).encode()).hexdigest()[:24]
        with self.c['guard']:
            doc = self.store.get(MELEE_STORE_KIND, mid)
            if not doc:
                doc = dict(
                    id=mid,
                    kind='solo',
                    local=True,
                    account_id=account_id,
                    team_count=team_count,
                    team_size=team_size,
                    sandbox=sandbox,
                    started=False,
                    policies={},
                    result=None,
                    rewards={},
                    participants={
                        account_id: dict(
                            account_id=account_id,
                            sid=sid,
                            name=acc.get('display_name', '指挥官'),
                            team=player_team,
                            participated=False,
                            ai_auto=False,
                        )
                    },
                    params=dict(
                        teams=teams_spec,
                        seed=seed,
                        map_size=map_size,
                        name=f'经典 {team_count} 队混战',
                    ),
                )
                self.store.put(MELEE_STORE_KIND, doc)
            return jsonify(self._open_solo(doc))

    def _open_solo(self, doc):
        sid = self._require_sid()
        room = self.c['rooms'].get(doc.get('room', ''))
        if room and room.get('classic_melee'):
            self.rejoin_battle(room)
            return self.c['public'](room, True)
        pinfo = doc['participants'][doc['account_id']]
        pinfo['sid'] = sid
        sid_by_team = {pinfo['team']: (None if pinfo.get('ai_auto') else sid)}
        members = {sid: dict(id=sid, name=pinfo.get('name', '指挥官'), ready=True, spectator=False)}
        room = self._create_melee_battle_room(doc, sid_by_team, members, sid, local=True)
        return self.c['public'](room, True)

    def resume_solo(self, mid):
        account_id = self._account_id()
        doc = self.store.get(MELEE_STORE_KIND, mid)
        if not doc or not doc.get('local') or doc.get('account_id') != account_id:
            raise NotFound('混战存档不存在')
        with self.c['guard']:
            return jsonify(self._open_solo(doc))

    # ── Multiplayer 3–5 player waiting lobby routes ──

    def _prune_lobbies(self):
        now = time.time()
        expired = [
            code for code, lob in self.lobbies.items()
            if now - lob['touched'] > MELEE_LOBBY_IDLE_SEC
        ]
        for code in expired:
            self.lobbies.pop(code, None)

    def _public_lobby(self, lobby, account_id):
        team_ids = melee_team_ids(lobby['team_count'])
        slots = []
        for idx, tid in enumerate(team_ids):
            slot = lobby['slots'][tid]
            meta = melee_team_meta(tid, idx)
            slots.append(dict(
                id=tid,
                name=meta['name'],
                short=meta['short'],
                color=meta['color'],
                account_id=slot['account_id'],
                player_name=slot['player_name'],
                serials=list(slot['serials']),
                ready=bool(slot['ready']),
                is_host=slot['account_id'] == lobby['host_account_id'],
                is_ai=slot['account_id'] is None,
            ))
        spectators = [
            dict(account_id=m['account_id'], name=m['name'])
            for m in lobby['members'].values()
            if m['slot'] == 'spectator'
        ]
        me_member = lobby['members'].get(account_id)
        return dict(
            code=lobby['code'],
            status=lobby['status'],
            version=lobby['version'],
            team_count=lobby['team_count'],
            team_size=lobby['team_size'],
            sandbox=lobby['sandbox'],
            map_size=lobby['map_size'],
            host_account_id=lobby['host_account_id'],
            is_host=account_id == lobby['host_account_id'],
            my_slot=me_member['slot'] if me_member else None,
            my_ready=bool(me_member['ready']) if me_member else False,
            slots=slots,
            spectators=spectators,
            human_count=sum(1 for s in slots if not s['is_ai']),
            battle_room_code=lobby.get('battle_room_code'),
            updated_at=lobby['touched'],
        )

    def _bump_lobby(self, lobby):
        lobby['version'] += 1
        lobby['touched'] = time.time()
        lobby['updated'].set()

    def _init_lobby_slots(self, team_count):
        slots = {}
        for idx, tid in enumerate(melee_team_ids(team_count)):
            meta = melee_team_meta(tid, idx)
            slots[tid] = dict(
                id=tid,
                name=meta['name'],
                account_id=None,
                sid=None,
                player_name=None,
                serials=[],
                ready=False,
            )
        return slots

    def lobby_rooms(self):
        acc = self._account_record()
        account_id = acc['id']
        if request.method == 'GET':
            with self.lobby_lock:
                self._prune_lobbies()
                items = []
                for lob in self.lobbies.values():
                    if lob['status'] != 'waiting':
                        continue
                    host_member = lob['members'].get(lob['host_account_id']) or {}
                    items.append(dict(
                        code=lob['code'],
                        host_name=host_member.get('name', '指挥官'),
                        team_count=lob['team_count'],
                        team_size=lob['team_size'],
                        sandbox=lob['sandbox'],
                        map_size=lob['map_size'],
                        human_count=sum(1 for s in lob['slots'].values() if s['account_id']),
                        max_players=lob['team_count'],
                        created_at=lob['created_at'],
                    ))
                items.sort(key=lambda x: x['created_at'], reverse=True)
                return jsonify(rooms=items[:20])

        sid = self._require_sid()
        data = self.c['body']()
        team_count, team_size = self._validate_team_count_and_size(
            data.get('team_count', 3), data.get('team_size', 1),
        )
        sandbox = data.get('sandbox') is True
        map_size = self._validate_map_size(data.get('map_size'), team_count)
        with self.lobby_lock:
            self._prune_lobbies()
            code = secrets.token_hex(3).upper()
            while code in self.lobbies or code in self.c['rooms']:
                code = secrets.token_hex(3).upper()
            slots = self._init_lobby_slots(team_count)
            first_tid = melee_team_ids(team_count)[0]
            pname = acc.get('display_name', '指挥官')[:20]
            # Auto-pick default unlocked starter so host can start quickly
            unlocked = self.progression.profile(account_id)['unlocked']
            default_serials = unlocked[:team_size] if len(unlocked) >= team_size else []
            slots[first_tid].update(
                account_id=account_id, sid=sid, player_name=pname,
                serials=list(default_serials), ready=True,
            )
            lobby = dict(
                code=code,
                status='waiting',
                version=1,
                team_count=team_count,
                team_size=team_size,
                sandbox=sandbox,
                map_size=map_size,
                host_account_id=account_id,
                slots=slots,
                members={
                    account_id: dict(
                        account_id=account_id, sid=sid, name=pname,
                        slot=first_tid, ready=True,
                    )
                },
                battle_room_code=None,
                created_at=time.time(),
                touched=time.time(),
                updated=threading.Event(),
            )
            self.lobbies[code] = lobby
            return jsonify(room=self._public_lobby(lobby, account_id))

    def _get_lobby_or_404(self, code):
        lob = self.lobbies.get((code or '').strip().upper())
        if not lob or lob['status'] == 'disbanded':
            raise NotFound('混战联机房间不存在或已解散')
        return lob

    def get_lobby(self, code):
        account_id = self._account_id()
        with self.lobby_lock:
            lob = self._get_lobby_or_404(code)
            return jsonify(room=self._public_lobby(lob, account_id))

    def join_lobby(self, code):
        acc = self._account_record()
        account_id = acc['id']
        sid = self._require_sid()
        pname = acc.get('display_name', '指挥官')[:20]
        with self.lobby_lock:
            lob = self._get_lobby_or_404(code)
            existing = lob['members'].get(account_id)
            if existing:
                existing['sid'] = sid
                existing['name'] = pname
                if existing['slot'] in lob['slots']:
                    lob['slots'][existing['slot']]['sid'] = sid
                    lob['slots'][existing['slot']]['player_name'] = pname
                self._bump_lobby(lob)
                # If already playing, also sync session ID inside battle room
                if lob['status'] == 'playing' and lob.get('battle_room_code'):
                    b_room = self.c['rooms'].get(lob['battle_room_code'])
                    if b_room and b_room.get('classic_melee'):
                        self.rejoin_battle(b_room)
                return jsonify(room=self._public_lobby(lob, account_id))

            if lob['status'] != 'waiting':
                raise Conflict('该混战房间已开战，无法新加入')

            # Auto-assign first empty team slot, else spectator
            assigned_slot = 'spectator'
            for tid in melee_team_ids(lob['team_count']):
                if lob['slots'][tid]['account_id'] is None:
                    assigned_slot = tid
                    break
            lob['members'][account_id] = dict(
                account_id=account_id, sid=sid, name=pname,
                slot=assigned_slot, ready=False,
            )
            if assigned_slot != 'spectator':
                unlocked = self.progression.profile(account_id)['unlocked']
                default_serials = unlocked[:lob['team_size']] if len(unlocked) >= lob['team_size'] else []
                lob['slots'][assigned_slot].update(
                    account_id=account_id, sid=sid, player_name=pname,
                    serials=list(default_serials), ready=False,
                )
            self._bump_lobby(lob)
            return jsonify(room=self._public_lobby(lob, account_id))

    def poll_lobby(self, code):
        account_id = self._account_id()
        try:
            since = int(request.args.get('version', '-1'))
        except (TypeError, ValueError):
            since = -1
        try:
            timeout = max(0.0, min(10.0, float(request.args.get('timeout', '8.0'))))
        except (TypeError, ValueError):
            timeout = 8.0

        deadline = time.monotonic() + timeout
        while True:
            with self.lobby_lock:
                lob = self._get_lobby_or_404(code)
                lob['touched'] = time.time()
                if lob['version'] > since:
                    return jsonify(changed=True, version=lob['version'], room=self._public_lobby(lob, account_id))
                ev = lob['updated']
                ev.clear()
            rem = deadline - time.monotonic()
            if rem <= 0:
                with self.lobby_lock:
                    lob = self._get_lobby_or_404(code)
                    return jsonify(changed=False, version=lob['version'], room=self._public_lobby(lob, account_id))
            ev.wait(min(rem, 1.5))

    def control_lobby(self, code):
        acc = self._account_record()
        account_id = acc['id']
        sid = self._require_sid()
        data = self.c['body']()
        op = data.get('op')

        with self.lobby_lock:
            lob = self._get_lobby_or_404(code)
            member = lob['members'].get(account_id)
            if not member:
                raise Forbidden('请先加入该混战房间')
            member['sid'] = sid
            if member['slot'] in lob['slots']:
                lob['slots'][member['slot']]['sid'] = sid

            if op == 'leave':
                old_slot = member['slot']
                if old_slot in lob['slots'] and lob['slots'][old_slot]['account_id'] == account_id:
                    lob['slots'][old_slot].update(account_id=None, sid=None, player_name=None, ready=False)
                lob['members'].pop(account_id, None)
                if not lob['members']:
                    lob['status'] = 'disbanded'
                    self._bump_lobby(lob)
                    self.lobbies.pop(lob['code'], None)
                    return jsonify(disbanded=True)
                if lob['host_account_id'] == account_id:
                    new_host = next(iter(lob['members'].keys()))
                    lob['host_account_id'] = new_host
                    lob['members'][new_host]['ready'] = True
                    nslot = lob['members'][new_host]['slot']
                    if nslot in lob['slots']:
                        lob['slots'][nslot]['ready'] = True
                self._bump_lobby(lob)
                return jsonify(disbanded=False, room=self._public_lobby(lob, account_id))

            if lob['status'] != 'waiting':
                raise Conflict('对局已开始')

            if op == 'config':
                if account_id != lob['host_account_id']:
                    raise Forbidden('仅房主可调整房间设置')
                tc = data.get('team_count', lob['team_count'])
                ts = data.get('team_size', lob['team_size'])
                tc, ts = self._validate_team_count_and_size(tc, ts)
                sandbox = bool(data.get('sandbox', lob['sandbox']))
                ms = self._validate_map_size(
                    data.get('map_size') if 'map_size' in data else (
                        MELEE_DEFAULT_MAP_SIZE[tc] if tc != lob['team_count'] else lob['map_size']
                    ),
                    tc,
                )
                valid_tids = set(melee_team_ids(tc))
                new_slots = self._init_lobby_slots(tc)
                for tid in melee_team_ids(tc):
                    if tid in lob['slots']:
                        old = lob['slots'][tid]
                        new_slots[tid].update(
                            account_id=old['account_id'],
                            sid=old['sid'],
                            player_name=old['player_name'],
                            serials=list(old['serials'])[:ts],
                            ready=old['account_id'] == lob['host_account_id'],
                        )
                for aid, m in lob['members'].items():
                    if m['slot'] not in valid_tids and m['slot'] != 'spectator':
                        m['slot'] = 'spectator'
                    m['ready'] = aid == lob['host_account_id']
                lob['team_count'] = tc
                lob['team_size'] = ts
                lob['sandbox'] = sandbox
                lob['map_size'] = ms
                lob['slots'] = new_slots
                self._bump_lobby(lob)
                return jsonify(room=self._public_lobby(lob, account_id))

            if op == 'claim_slot':
                target = data.get('slot')
                valid_tids = set(melee_team_ids(lob['team_count']))
                if target != 'spectator' and target not in valid_tids:
                    raise BadRequest('无效的阵营槽位')
                if target != 'spectator' and lob['slots'][target]['account_id'] not in (None, account_id):
                    raise Conflict('该阵营已有其他玩家占据')
                old_slot = member['slot']
                if old_slot in lob['slots'] and lob['slots'][old_slot]['account_id'] == account_id:
                    lob['slots'][old_slot].update(account_id=None, sid=None, player_name=None, ready=False)
                member['slot'] = target
                member['ready'] = account_id == lob['host_account_id']
                if target != 'spectator':
                    unlocked = self.progression.profile(account_id)['unlocked']
                    cur_serials = list(lob['slots'][target]['serials'])[:lob['team_size']]
                    if not lob['sandbox'] and not (set(cur_serials) <= set(unlocked)):
                        cur_serials = unlocked[:lob['team_size']] if len(unlocked) >= lob['team_size'] else []
                    lob['slots'][target].update(
                        account_id=account_id, sid=sid, player_name=member['name'],
                        serials=cur_serials, ready=member['ready'],
                    )
                self._bump_lobby(lob)
                return jsonify(room=self._public_lobby(lob, account_id))

            if op == 'set_team':
                target_slot = data.get('slot', member['slot'])
                if target_slot not in lob['slots']:
                    raise BadRequest('请选择有效阵营槽位')
                slot_obj = lob['slots'][target_slot]
                is_owner = slot_obj['account_id'] == account_id
                is_host_ai = account_id == lob['host_account_id'] and slot_obj['account_id'] is None
                if not is_owner and not is_host_ai:
                    raise Forbidden('只能配置自己阵营或 AI 阵营的角色')
                if data.get('random') is True:
                    pool = (
                        sorted(self.progression.serials())
                        if (lob['sandbox'] or is_host_ai)
                        else self.progression.profile(account_id)['unlocked']
                    )
                    serials = self._random_serials(lob['team_size'], pool)
                else:
                    serials = self._validate_serials(
                        data.get('serials'),
                        lob['team_size'],
                        account_id=account_id if is_owner else None,
                        check_unlocked=is_owner and not lob['sandbox'],
                    )
                slot_obj['serials'] = serials
                self._bump_lobby(lob)
                return jsonify(room=self._public_lobby(lob, account_id))

            if op == 'ready':
                if member['slot'] == 'spectator':
                    raise BadRequest('观战席无需准备')
                want = bool(data.get('ready', not member['ready']))
                slot_obj = lob['slots'][member['slot']]
                if want and len(slot_obj['serials']) != lob['team_size']:
                    raise BadRequest(f'请先选满 {lob["team_size"]} 名角色再准备')
                member['ready'] = want
                slot_obj['ready'] = want
                self._bump_lobby(lob)
                return jsonify(room=self._public_lobby(lob, account_id))

            if op == 'start':
                if account_id != lob['host_account_id']:
                    raise Forbidden('仅房主可以开始混战')
                team_ids = melee_team_ids(lob['team_count'])
                seated_humans = [
                    (tid, lob['slots'][tid])
                    for tid in team_ids
                    if lob['slots'][tid]['account_id'] is not None
                ]
                if not seated_humans:
                    raise BadRequest('至少需要 1 名真人玩家入座阵营')
                for tid, slot_obj in seated_humans:
                    if len(slot_obj['serials']) != lob['team_size']:
                        raise Conflict(f'{slot_obj["name"]} 尚未选满角色')
                    if slot_obj['account_id'] != lob['host_account_id'] and not slot_obj['ready']:
                        raise Conflict(f'请等待 {slot_obj["player_name"]} 准备就绪')

                seed = self._seed(data)
                fill_rng = random.Random(seed ^ 0x7E13)
                all_serials = sorted(self.progression.serials())
                used_ai = set()
                teams_spec = []
                sid_by_team = {}
                participants = {}
                members_map = {}

                for idx, tid in enumerate(team_ids):
                    slot_obj = lob['slots'][tid]
                    meta = melee_team_meta(tid, idx)
                    if slot_obj['account_id'] is not None:
                        serials = self._validate_serials(
                            slot_obj['serials'],
                            lob['team_size'],
                            account_id=slot_obj['account_id'],
                            check_unlocked=not lob['sandbox'],
                        )
                        sid_by_team[tid] = slot_obj['sid']
                        participants[slot_obj['account_id']] = dict(
                            account_id=slot_obj['account_id'],
                            sid=slot_obj['sid'],
                            name=slot_obj['player_name'],
                            team=tid,
                            participated=False,
                            ai_auto=False,
                        )
                        members_map[slot_obj['sid']] = dict(
                            id=slot_obj['sid'],
                            name=slot_obj['player_name'],
                            ready=True,
                            spectator=False,
                        )
                    else:
                        if len(slot_obj['serials']) == lob['team_size']:
                            serials = self._validate_serials(slot_obj['serials'], lob['team_size'])
                        else:
                            serials = self._random_serials(lob['team_size'], all_serials, rng=fill_rng, avoid=used_ai)
                            used_ai.update(serials)
                    teams_spec.append({
                        'id': tid,
                        'name': meta['name'],
                        'serials': serials,
                        'owner_name': slot_obj['player_name'] or 'AI',
                        'is_ai': slot_obj['account_id'] is None,
                    })

                for aid, m in lob['members'].items():
                    if m['slot'] == 'spectator':
                        members_map[m['sid']] = dict(
                            id=m['sid'], name=m['name'], ready=True, spectator=True,
                        )

                host_sid = lob['members'][lob['host_account_id']]['sid']
                mid = hashlib.sha256(f"melee_mp:{lob['code']}:{time.time()}".encode()).hexdigest()[:24]
                doc = dict(
                    id=mid,
                    kind='multiplayer',
                    local=False,
                    lobby_code=lob['code'],
                    account_id=lob['host_account_id'],
                    team_count=lob['team_count'],
                    team_size=lob['team_size'],
                    sandbox=lob['sandbox'],
                    started=False,
                    policies={},
                    result=None,
                    rewards={},
                    participants=participants,
                    turn_deadline=None,
                    turn_uid=None,
                    params=dict(
                        teams=teams_spec,
                        seed=seed,
                        map_size=lob['map_size'],
                        name=f'好友 {lob["team_count"]} 队混战',
                    ),
                )
                battle_room = self._create_melee_battle_room(
                    doc, sid_by_team, members_map, host_sid, local=False,
                )
                lob['status'] = 'playing'
                lob['battle_room_code'] = battle_room['code']
                self._bump_lobby(lob)
                return jsonify(
                    room=self._public_lobby(lob, account_id),
                    battle_room=self.c['public'](battle_room, True),
                )

            raise BadRequest('不支持的混战大厅操作')

    # ── In-battle hooks (called from ui_server / ui_battle_runner / ui_battle_actions) ──

    def rejoin_battle(self, room):
        meta = room.get('classic_melee')
        if not meta:
            return
        acc = self._account_record()
        account_id = acc['id']
        sid = self._require_sid()
        if meta.get('local') and account_id != meta.get('account_id'):
            raise Forbidden('本地混战对局仅创建者可访问')
        pinfo = (meta.get('participants') or {}).get(account_id)
        if pinfo:
            old_sid = pinfo.get('sid')
            pinfo['sid'] = sid
            if old_sid and old_sid != sid:
                if room['host'] == old_sid:
                    room['host'] = sid
                old_member = room['members'].pop(old_sid, None)
                room['members'][sid] = old_member or dict(
                    id=sid, name=pinfo.get('name', '指挥官'), ready=True, spectator=False,
                )
                room['members'][sid]['id'] = sid
                room['controls'] = {
                    u: (sid if who == old_sid else who)
                    for u, who in room['controls'].items()
                }
                self.c['sync_controls'](room, self.c['engine_for'](room))
        elif sid not in room['members']:
            room['members'][sid] = dict(
                id=sid, name=acc.get('display_name', '观战者')[:20], ready=True, spectator=True,
            )

    def mark_participated(self, room, sid):
        meta = room.get('classic_melee')
        if not meta:
            return
        aid = self._sid_account_id(room, sid)
        if aid and aid in (meta.get('participants') or {}):
            if not meta['participants'][aid].get('participated'):
                meta['participants'][aid]['participated'] = True
                if meta.get('local'):
                    self.store.put(MELEE_STORE_KIND, meta)
        self._refresh_turn_deadline(room, self.c['engine_for'](room))

    def control_battle(self, room, data):
        meta = room['classic_melee']
        eng = self.c['engine_for'](room)
        sid = self._require_sid()
        op = data.get('op')

        if op == 'leave':
            aid = self._sid_account_id(room, sid)
            if aid and aid in (meta.get('participants') or {}):
                meta['participants'][aid]['ai_auto'] = True
            for u, who in list(room['controls'].items()):
                if who == sid:
                    room['controls'][u] = 'ai'
            self.c['sync_controls'](room, eng)
            self._refresh_turn_deadline(room, eng)
            if meta.get('local'):
                self.store.put(MELEE_STORE_KIND, meta)
            self.c['emit'](room, 'control', '玩家已切换为 AI 托管离场')
            return jsonify(self.c['public'](room))

        if meta.get('result'):
            raise Conflict('本场混战已结束')

        if op in ('pause', 'play', 'speed', 'step'):
            if not meta.get('local'):
                if op == 'speed':
                    if sid != room['host']:
                        raise Forbidden('联机混战仅房主可调整倍速')
                    if data.get('speed') not in (1, 2):
                        raise BadRequest('联机混战速度请选择 1 或 2')
                    room['speed'] = data['speed']
                else:
                    raise BadRequest('联机混战不支持暂停或单步')
            else:
                if op == 'speed':
                    if data.get('speed') not in (1, 2, 4):
                        raise BadRequest('速度请选择 1、2、4')
                    room['speed'] = data['speed']
                elif op == 'step':
                    room['running'] = False
                    self.c['ai_step'](room)
                else:
                    room['running'] = op == 'play'
        elif op == 'reaction':
            uid, choice = data.get('uid'), data.get('choice')
            if uid not in eng.characters or self.c['controller'](room, eng, uid) != sid:
                raise Forbidden('只能调整自己控制角色的反应策略')
            if choice not in ('auto', 'dodge', 'counter', 'block'):
                raise BadRequest('反应策略无效')
            if choice == 'block' and not eng.get_char(uid).get_attr('可格挡', 0):
                raise BadRequest('该角色不能格挡')
            meta['policies'][eng._summon_group_key(uid)] = choice
            aid = self._sid_account_id(room, sid)
            if aid:
                with self.auth.lock:
                    rec = self.store.get(ACCOUNT, aid)
                    if rec:
                        rec.setdefault('classic_reactions', {})[eng.get_char(uid).serial] = choice
                        self.store.put(ACCOUNT, rec)
        elif op == 'toggle_ai':
            aid = self._sid_account_id(room, sid)
            pinfo = (meta.get('participants') or {}).get(aid) if aid else None
            if not pinfo:
                raise Forbidden('观战者无法切换托管')
            want_ai = bool(data.get('ai', not pinfo.get('ai_auto', False)))
            pinfo['ai_auto'] = want_ai
            team = pinfo['team']
            for entry in eng._battle_unit_entries():
                if entry.get('team') == team:
                    uid = eng._resolve_uid(entry['userId'])
                    room['controls'][eng._summon_group_key(uid)] = 'ai' if want_ai else sid
            self.c['sync_controls'](room, eng)
            room.pop('_melee_choices', None)
            self._refresh_turn_deadline(room, eng)
            msg = f"{pinfo['name']} 已{'开启 AI 托管' if want_ai else '恢复手动操控'}"
            if meta.get('local'):
                self.store.put(MELEE_STORE_KIND, meta)
            self.c['emit'](room, 'control', msg)
            return jsonify(self.c['public'](room))
        else:
            raise BadRequest('不支持的混战控制操作')

        if meta.get('local'):
            self.store.put(MELEE_STORE_KIND, meta)
        self.c['emit'](room, 'control', '')
        return jsonify(self.c['public'](room))

    def maybe_timeout_human_turn(self, room):
        """Multiplayer anti-stall: auto-play 1 AI step when a human exceeds 45s."""
        meta = room.get('classic_melee')
        if not meta or meta.get('local') or meta.get('result') or not room.get('running'):
            return False
        eng = self.c['engine_for'](room)
        if (eng._get_state() or {}).get('phase') != 'active' or self.c['pending_for'](room):
            return False
        entry = self.c['active'](eng)
        if not entry:
            return False
        uid = eng._resolve_uid(entry['userId'])
        ctrl = self.c['controller'](room, eng, uid)
        if not ctrl or ctrl == 'ai':
            meta['turn_uid'] = None
            meta['turn_deadline'] = None
            return False
        now = time.time()
        if meta.get('turn_uid') != uid or not meta.get('turn_deadline'):
            meta['turn_uid'] = uid
            meta['turn_deadline'] = now + MELEE_TURN_TIMEOUT_SEC
            return False
        if now < meta['turn_deadline']:
            return False

        # Temporarily run 1 AI step on behalf of the timed-out player
        key = eng._summon_group_key(uid)
        prev_ctrl = room['controls'].get(key)
        room['controls'][key] = 'ai'
        self.c['sync_controls'](room, eng)
        try:
            with self.c['ns']['_lock'], self.c['room_random'](room):
                lines = self.c['ns']['_run_ai_turns'](eng, Q=eng._ui_q_table, max_steps=1, ui_step=True)
                eng._check_and_mark_end(eng._get_state())
                msg = f'【操作超时】{entry.get("name", uid)} 超时未操作，已由 AI 代行本步'
                if lines:
                    msg += '\n' + '\n'.join(lines)
                # Restore human controller before emitting so player can act next turn
                room['controls'][key] = prev_ctrl
                self.c['sync_controls'](room, eng)
                meta['turn_uid'] = None
                meta['turn_deadline'] = None
                self._refresh_turn_deadline(room, eng)
                self.c['emit'](room, 'ai', msg)
            return True
        except Exception:
            room['controls'][key] = prev_ctrl
            self.c['sync_controls'](room, eng)
            raise

    def room_event(self, room, eng):
        meta = room.get('classic_melee')
        if not meta:
            return
        self._refresh_turn_deadline(room, eng)
        if (eng._get_state() or {}).get('phase') != 'ended' or meta.get('result'):
            return
        room['running'] = False
        meta['turn_deadline'] = None
        meta['turn_uid'] = None
        meta['result'] = copy.deepcopy(eng._battle_result)
        placements = {p['team']: p['rank'] for p in (meta['result'] or {}).get('placements', [])}
        team_count = meta.get('team_count', 3)
        allow_reward = meta.get('local') or not meta.get('sandbox')
        rewards = {}
        if allow_reward:
            for aid, pinfo in (meta.get('participants') or {}).items():
                if not pinfo.get('participated'):
                    continue
                rank = placements.get(pinfo.get('team'), team_count)
                coins = melee_placement_coins(team_count, rank)
                rewards[aid] = coins
                self.progression.reward(
                    aid,
                    f"melee:{meta['id']}:{aid}",
                    coins,
                    [(MELEE_STORE_KIND, meta)] if meta.get('local') else (),
                )
        meta['rewards'] = rewards
        if meta.get('local'):
            self.store.put(MELEE_STORE_KIND, meta)

    def battle_choices(self, code):
        """Multi-player safe classic choice builder for melee battles."""
        c = self.c
        sid = self._require_sid()
        data = c['body']() if request.method == 'POST' else {}
        with c['guard'], c['ns']['_lock']:
            room = c['room_for'](code)
            if not room.get('classic_melee'):
                raise Conflict('该房间不是经典混战房间')
            if request.method == 'POST' and data.get('revision') != room['revision']:
                raise Conflict('战况已更新，请重新选择行动')
            eng = c['engine_for'](room)
            entry = c['active'](eng)
            if not entry or c['controller'](room, eng, entry['userId']) != sid:
                return jsonify(revision=room['revision'], choices=[])
            cached = room.get('_melee_choices')
            if not data and cached and cached['revision'] == room['revision'] and cached['sid'] == sid:
                return jsonify(revision=cached['revision'], choices=cached['choices'])

            classic_ui = c['app'].extensions['combat_ui']['classic']
            snap = c['snapshot'](room)
            uid = entry['userId']
            result = []
            spells = {spell['index']: spell for spell in eng.load_spells(uid)}
            from config.classic_play import smart_blood_param_candidates, smart_merged_option_order

            for skill in (snap.get('turn') or {}).get('skills', []):
                if not skill['available']:
                    continue
                command = skill['command']
                if data and data.get('command') != command:
                    continue
                if skill.get('merged_options') and not data:
                    resolved_options = []
                    union_targets = []
                    seen_targets = set()
                    for opt in skill['merged_options']:
                        if not opt.get('available'):
                            continue
                        opt_cmd = opt['command']
                        opt_spell = spells.get(opt['index'])
                        if skill.get('merged_targeted'):
                            candidates = [u['uid'] for u in snap['units']]
                            opt_targets = [
                                target for target in candidates
                                if classic_ui.can_preview(room, eng, dict(command=opt_cmd, target=target))
                            ]
                            if not opt_targets:
                                continue
                            clone = c['clone_engine'](eng)
                            opt_rec = clone._smart_target(uid, opt_spell) if opt_spell else opt_targets[0]
                            opt_rec = eng._resolve_uid(opt_rec) if opt_rec else None
                            opt_rec = opt_rec if opt_rec in opt_targets else opt_targets[0]
                            resolved_options.append(dict(**opt, targets=opt_targets, recommended=opt_rec))
                            for t in opt_targets:
                                if t not in seen_targets:
                                    seen_targets.add(t)
                                    union_targets.append(t)
                        elif classic_ui.can_preview(room, eng, dict(command=opt_cmd)):
                            resolved_options.append(dict(**opt, targets=[], recommended=''))
                    if not resolved_options:
                        continue
                    rec_index = smart_merged_option_order(eng, uid, skill['name'], resolved_options)
                    rec_opt = next((o for o in resolved_options if o['index'] == rec_index), resolved_options[0])
                    result.append(dict(
                        name=skill['name'],
                        command=rec_opt['command'],
                        targets=union_targets if skill.get('merged_targeted') else [],
                        recommended=rec_opt.get('recommended', ''),
                        index=skill['index'],
                        merged_targeted=bool(skill.get('merged_targeted')),
                        merged_options=resolved_options,
                    ))
                    continue

                params = data.get('params') if data else None
                spell = spells.get(skill['index'])
                rec_cmd = command
                rec_params = None
                if not data and skill.get('inputs') and spell and eng._is_y17(uid):
                    for cand_params, cand_cmd in smart_blood_param_candidates(eng, uid, spell, command):
                        cand_targets = [
                            u['uid'] for u in snap['units']
                            if classic_ui.can_preview(room, eng, dict(command=cand_cmd, target=u['uid'], params=cand_params))
                        ]
                        if cand_targets or classic_ui.can_preview(room, eng, dict(command=cand_cmd, params=cand_params)):
                            params = cand_params
                            rec_cmd = cand_cmd
                            rec_params = cand_params
                            break

                candidates = [u['uid'] for u in snap['units']]
                if skill.get('revive_candidates'):
                    candidates = list(skill['revive_candidates'])
                targets = [
                    target for target in candidates
                    if classic_ui.can_preview(
                        room, eng,
                        dict(command=rec_cmd, target=target, **({'params': params} if params is not None else {})),
                    )
                ]
                if not targets and not classic_ui.can_preview(
                    room, eng,
                    dict(command=rec_cmd, **({'params': params} if params is not None else {})),
                ):
                    continue
                recommended = ''
                if targets:
                    clone = c['clone_engine'](eng)
                    rec = clone._smart_target(uid, spell) if spell else targets[0]
                    rec = eng._resolve_uid(rec) if rec else None
                    recommended = rec if rec in targets else targets[0]
                row = dict(
                    name=skill['name'],
                    command=command,
                    targets=targets,
                    recommended=recommended,
                    index=skill['index'],
                )
                if rec_cmd != command:
                    row['recommended_command'] = rec_cmd
                if rec_params is not None:
                    row['recommended_params'] = rec_params
                result.append(row)

            if not data:
                room['_melee_choices'] = dict(revision=room['revision'], sid=sid, choices=result)
            return jsonify(revision=room['revision'], choices=result)
