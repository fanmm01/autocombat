"""Classic-play orchestration. The existing engine remains the combat authority."""
import copy
import hashlib
import itertools
import random
import secrets
import threading

from flask import jsonify, request
from werkzeug.exceptions import BadRequest, Conflict, Forbidden, NotFound

from accounts.classic_progression import ClassicProgression, ACCOUNT
from config.combat_settings import snapshot as settings_snapshot
from simulation import tournament_playoffs as playoffs

RULE_NOTICE = '模拟沿用原规则；进入战斗后，主动食用／给予消耗主动作。'


class ClassicUI:
    def __init__(self, bp, context, store, auth):
        self.c, self.store, self.auth = context, store, auth
        self.progression = ClassicProgression(auth, lambda: {x['serial'] for x in context['catalog']()})
        for path, name, methods in [
            ('/classic/profile', 'profile', ['GET']), ('/classic/unlock', 'unlock', ['POST']),
            ('/classic/matches', 'matches', ['GET', 'POST']),
            ('/classic/matches/<mid>', 'resume', ['GET']),
            ('/classic/rooms/<code>/choices', 'choices', ['GET', 'POST']),
            ('/tournaments/<tid>/participation', 'participation', ['POST']),
            ('/classic/tournaments/<tid>/next', 'next_match', ['POST']),
            ('/classic/tournaments/<tid>/cancel_prep', 'cancel_prep', ['POST']),
        ]:
            bp.add_url_rule('/api/ui' + path, 'classic_' + name, getattr(self, name), methods=methods)

    def account(self):
        value = self.c['app'].extensions['combat_ui']['autochess']._current_account()
        if not value:
            raise Forbidden('请先在大厅登录账号，以保存经典角色与金币')
        return value['id']

    def profile(self):
        try:
            return jsonify(self.progression.profile(self.account()))
        except ValueError as exc:
            raise Conflict(str(exc)) from exc

    def unlock(self):
        data = self.c['body']()
        try:
            serial = data.get('serial')
            if not isinstance(serial, str):
                raise ValueError('请选择角色')
            return jsonify(self.progression.unlock(self.account(), serial))
        except ValueError as exc:
            raise BadRequest(str(exc)) from exc

    def owned(self, doc):
        if doc.get('account_id') != self.account():
            raise NotFound('经典对局不存在')
        return doc

    def rejoin(self, room):
        meta = room.get('classic')
        if not meta:
            return
        self.owned(meta)
        sid = self.c['session_id']()
        if sid and sid != room['host']:
            previous = room['host']
            room['members'] = {sid: dict(id=sid, name='经典指挥官', ready=True, spectator=False)}
            room['host'] = sid
            room['controls'] = {u: sid if who == previous else who for u, who in room['controls'].items()}
            self.c['sync_controls'](room, self.c['engine_for'](room))

    def seed(self, data):
        seed = data.get('seed', secrets.randbits(31))
        if type(seed) is not int or not 0 <= seed < 2**31:
            raise BadRequest('种子必须为 0–2147483647 的整数')
        return seed

    def validate_team(self, team, size, account_id, sandbox=False):
        from application.team_validation import validate_team
        valid = self.progression.serials()
        try:
            validate_team(team, f'{size}v{size}', valid)
        except ValueError as exc:
            raise BadRequest(str(exc)) from exc
        if not sandbox:
            try:
                unlocked = self.progression.profile(account_id)['unlocked']
            except ValueError as exc:
                raise Conflict(str(exc)) from exc
            if not set(team) <= set(unlocked):
                raise Forbidden('正常参赛只能使用已解锁角色；沙盒可试用全部角色')

    def matches(self):
        account_id = self.account()
        if request.method == 'GET':
            return jsonify(matches=[d for d in self.store.list('classic_match', include_updated_at=True)
                                    if d['account_id'] == account_id and not d.get('tournament_id')])
        data = self.c['body']()
        size = data.get('team_size', 1)
        if type(size) is not int or size not in (1, 2, 3, 4):
            raise BadRequest('每队人数请选择 1–4')
        sandbox = data.get('sandbox') is True
        a, b = data.get('team_a'), data.get('team_b')
        self.validate_team(a, size, account_id, sandbox)
        self.validate_team(b, size, account_id, True)
        rid = data.get('request_id')
        if not isinstance(rid, str) or not 1 <= len(rid) <= 100:
            raise BadRequest('缺少请求 ID')
        mid = hashlib.sha256((account_id + ':free:' + rid).encode()).hexdigest()[:24]
        with self.c['guard']:
            doc = self.store.get('classic_match', mid)
            if not doc:
                doc = dict(id=mid, account_id=account_id, sandbox=sandbox, started=False,
                           switched=False, participated=False, side='Y', reward_side=None,
                           registered_side='Y', policies={}, result=None, coins_earned=0,
                           params=dict(team_a=a, team_b=b, seed=self.seed(data), local=True,
                                       map_size=data.get('map_size', '12x12'), name='经典自由对战'))
                self.store.put('classic_match', doc)
            return jsonify(self.open_free(doc))

    def open_free(self, doc):
        room = self.c['rooms'].get(doc.get('room', ''))
        if room:
            self.rejoin(room)
            return self.c['public'](room, True)
        params = dict(doc['params'], ai_slots=['Y:' + s for s in doc['params']['team_a']] +
                      ['X:' + s for s in doc['params']['team_b']])
        room = self.c['create_room_state'](params, self.c['session_id']())
        # Incomplete games restart from their pinned initial seed. Eligibility
        # flags survive; an already settled result is never played again.
        doc['started'] = False
        self.attach(room, doc)
        if doc.get('result'):
            eng = self.c['engine_for'](room)
            state = eng._get_state()
            state['phase'] = 'ended'
            eng._set_state(state)
            eng._battle_result = doc['result']
        self.c['emit'](room, 'classic', RULE_NOTICE)
        return self.c['public'](room, True)

    def resume(self, mid):
        doc = self.store.get('classic_match', mid)
        if not doc or doc.get('tournament_id'):
            raise NotFound('自由对局不存在')
        with self.c['guard']:
            return jsonify(self.open_free(self.owned(doc)))

    def attach(self, room, doc):
        doc['room'] = room['code']
        doc['notice'] = RULE_NOTICE
        room['classic'] = doc
        room['running'] = False
        eng = self.c['engine_for'](room)
        eng._classic_play = True
        eng.max_rounds = room['settings']['MAX_ROUNDS_KNOCKOUT']
        self.save_room(room)

    def save_room(self, room):
        self.store.put('classic_match', room['classic'])

    def prepare_tournament(self, data):
        account_id = self.account()
        size = data.get('team_size', 1)
        if type(size) is not int or size not in (1, 2, 3, 4):
            raise BadRequest('每队人数请选择 1–4')
        sandbox = data.get('sandbox') is True
        team = data.get('registered_team')
        self.validate_team(team, size, account_id, sandbox)
        cfg = data.get('playoff') or settings_snapshot()['PLAYOFF_CONFIG']
        try:
            cfg = playoffs.validate_config(cfg)
        except (TypeError, ValueError) as exc:
            raise BadRequest(str(exc)) from exc
        count = max(16, playoffs.FORMATS[cfg['format']][1])
        seed = self.seed(data)
        pool = list(itertools.combinations(sorted(self.progression.serials()), size))
        pool = [p for p in pool if set(p) != set(team)]
        if len(pool) < count - 1:
            raise BadRequest('启用角色不足，无法生成该赛制所需的不重复队伍')
        data.update(format=f'{size}v{size}', seed=seed, teams=[team] + [list(p) for p in random.Random(seed).sample(pool, count - 1)])
        return dict(account_id=account_id, registered_team=0, sandbox=sandbox, claimed=False,
                    pending_result=None, notice=RULE_NOTICE)

    def attach_tournament(self, room, t, series, match):
        mid = self.tournament_match_id(t, series)
        doc = self.store.get('classic_match', mid) or dict(
            id=mid, account_id=t['classic']['account_id'], tournament_id=t['id'],
            sandbox=t['classic']['sandbox'], started=False, switched=False, participated=False,
            policies={}, result=None, reward_side=None, coins_earned=0,
            registered_side='Y' if match['a'] == 0 else 'X' if match['b'] == 0 else None)
        doc['started'] = False
        doc.setdefault('side', doc['registered_side'] or 'spectator')
        doc['sandbox'] = t['classic']['sandbox']
        self.attach(room, doc)

    @staticmethod
    def _match_attempt_key(series):
        return f"{series['id']}:{len(series['games'])}"

    @staticmethod
    def _bump_match_attempt(t, series_id, game_count):
        key = f'{series_id}:{game_count}'
        attempts = t['classic'].setdefault('match_attempts', {})
        attempts[key] = int(attempts.get(key, 0) or 0) + 1

    @staticmethod
    def tournament_match_id(t, series):
        key = ClassicUI._match_attempt_key(series)
        attempt = int((t.get('classic') or {}).get('match_attempts', {}).get(key, 0) or 0)
        raw = f"{t['id']}:{key}" if attempt <= 0 else f"{t['id']}:{key}:{attempt}"
        return hashlib.sha256(raw.encode()).hexdigest()[:24]

    def control(self, room, data):
        self.rejoin(room)
        meta, eng = room['classic'], self.c['engine_for'](room)
        op = data.get('op')
        if meta.get('result'):
            raise Conflict('本场已结束')
        if op in ('pause', 'play', 'speed', 'step'):
            if not meta['started'] or eng._get_state().get('phase') == 'ended':
                raise Conflict('请先确认开战设置')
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
            if uid not in eng.characters or self.c['controller'](room, eng, uid) != room['host']:
                raise Forbidden('只能调整自己的角色')
            if choice not in ('auto', 'dodge', 'counter', 'block'):
                raise BadRequest('反应策略无效')
            if choice == 'block' and not eng.get_char(uid).get_attr('可格挡', 0):
                raise BadRequest('该角色不能格挡')
            meta['policies'][eng._summon_group_key(uid)] = choice
            with self.auth.lock:
                rec = self.store.get(ACCOUNT, meta['account_id'])
                rec.setdefault('classic_reactions', {})[eng.get_char(uid).serial] = choice
                self.store.put(ACCOUNT, rec)
        elif op in ('selection', 'start'):
            if op == 'start' and meta['started']:
                raise Conflict('比赛已经开始')
            before_first_start = not meta.get('started_once', meta['started'])
            side = data.get('side', meta.get('side', 'spectator'))
            if side not in ('Y', 'X', 'spectator'):
                raise BadRequest('请选择己方、对方或观战')
            ids = data.get('units', [])
            allowed = {eng._resolve_uid(e['userId']) for e in eng._battle_unit_entries() if e.get('team') == side}
            if not isinstance(ids, list) or any(not isinstance(u, str) or u not in allowed for u in ids):
                raise BadRequest('请选择所选队伍中的有效角色')
            other = side != 'spectator' and side != meta['registered_side']
            if before_first_start and other and not meta['sandbox']:
                if data.get('confirm_sandbox') is not True:
                    raise Conflict('操作对方将转入沙盒，无法领取锦标赛奖励；本场仍可获得手动金币')
                self.to_sandbox(room)
            if not before_first_start and side != 'spectator':
                baseline = meta.get('reward_side')
                if (baseline and side != baseline) or (not meta['sandbox'] and other):
                    meta['switched'] = True
                    meta['requires_decision'] = not meta['sandbox'] and bool(meta.get('tournament_id'))
            if side != 'spectator' and not meta.get('reward_side') and (op == 'start' or not before_first_start):
                meta['reward_side'] = side
            meta['side'] = side
            for uid in room['controls']:
                room['controls'][uid] = 'ai'
            for uid in ids:
                room['controls'][eng._summon_group_key(uid)] = room['host']
            meta['selected_serials'] = [eng.get_char(uid).serial for uid in ids if uid in eng.characters]
            saved = (self.store.get(ACCOUNT, meta['account_id']) or {}).get('classic_reactions', {})
            for uid in ids:
                meta['policies'].setdefault(eng._summon_group_key(uid), saved.get(eng.get_char(uid).serial, 'auto'))
            self.c['sync_controls'](room, eng)
            room.pop('_classic_choices', None)
            if op == 'start':
                if eng._get_state().get('phase') == 'preparation':
                    with self.c['room_random'](room):
                        self.c['invoke']('prepare_ready', room['battle_id'])
                meta['started'] = True
                meta['started_once'] = True
                room['running'] = True
            elif meta['started'] and eng._get_state().get('phase') == 'active':
                active_entry = self.c['active'](eng)
                if active_entry and self.c['controller'](room, eng, active_entry['userId']) == room['host']:
                    from config.classic_play import on_turn_start as classic_turn_start
                    with self.c['room_random'](room):
                        classic_turn_start(eng, active_entry['userId'])
        else:
            raise BadRequest('经典战斗请使用开战设置、控制队伍或反应策略')
        self.save_room(room)
        self.c['emit'](room, 'control', '本场已切换操作队伍，不再获得单场金币' if meta['switched'] else '')
        return jsonify(self.c['public'](room))

    def to_sandbox(self, room):
        meta = room['classic']
        meta['sandbox'] = True
        meta['requires_decision'] = False
        if meta.get('tournament_id'):
            tour = self.c['tournaments']
            t = self.store.get('tournament', meta['tournament_id'])
            t['classic']['sandbox'] = True
            tour.save(t)

    def room_event(self, room, eng):
        meta = room.get('classic')
        if not meta:
            return
        if room.pop('_classic_first_action', False):
            self.save_room(room)
        if eng._get_state().get('phase') != 'ended' or meta.get('result'):
            return
        room['running'] = False
        meta['result'] = copy.deepcopy(eng._battle_result)
        if meta.get('tournament_id'):
            meta['settlement_replay'] = dict(_round_replay=room.get('round_replay', []),
                                            _battle_logs=[e['output'] for e in room['history'] if e.get('output')])
        if meta['participated'] and not meta['switched'] and meta.get('reward_side'):
            amount = 50 if meta['result']['winner'] == meta['reward_side'] else 25
            meta['coins_earned'] = amount
            self.progression.reward(meta['account_id'], 'battle:' + meta['id'], amount,
                                    [('classic_match', meta)])
        self.save_room(room)

    def tournament_room_event(self, room, eng, t):
        meta = room['classic']
        if not meta.get('result'):
            return False
        current = t.get('current')
        if not current or current.get('room') != room['code']:
            return True
        if (t['classic'].get('pending_result') or {}).get('match_id') == meta['id']:
            return True
        self.finish_tournament_room(t, current, meta)
        return True

    def finish_tournament_room(self, t, current, meta):
        tour = self.c['tournaments']
        result = dict(meta['result'], **meta.get('settlement_replay', {}))
        series_obj = next((s for s in t.get('series', []) if s['id'] == current.get('series')), None)
        if meta.get('requires_decision') and not t['classic']['sandbox']:
            t['classic']['pending_result'] = dict(match=current['match'], series=current['series'],
                                                 result=result, match_id=meta['id'])
            if series_obj:
                base = list(series_obj.get('score', [0, 0]))
                if result.get('winner') == 'Y':
                    base[0] += 1
                elif result.get('winner') == 'X':
                    base[1] += 1
                meta['series_score'] = base
                meta['series_best_of'] = series_obj.get('best_of')
                self.store.put('classic_match', meta)
            t.update(status='paused', message='检测到本场操控了对手：接受转沙盒计入赛果，或丢弃赛果重打')
        else:
            tour.commit(t, current['match'], current['series'], result, meta['participated'])
            if series_obj:
                meta['series_score'] = list(series_obj.get('score', [0, 0]))
                meta['series_best_of'] = series_obj.get('best_of')
                self.store.put('classic_match', meta)
            t['status'] = 'paused'
        tour.save(t)

    def choices(self, code):
        c = self.c
        data = c['body']() if request.method == 'POST' else {}
        with c['guard'], c['ns']['_lock']:
            room = c['room_for'](code)
            if not room.get('classic') or not room['classic']['started']:
                raise Conflict('请先确认开战设置')
            if request.method == 'POST' and data.get('revision') != room['revision']:
                raise Conflict('战况已更新，请重新选择行动')
            eng = c['engine_for'](room)
            entry = c['active'](eng)
            if not entry or c['controller'](room, eng, entry['userId']) != room['host']:
                return jsonify(revision=room['revision'], choices=[])
            cached = room.get('_classic_choices')
            if not data and cached and cached['revision'] == room['revision']:
                return jsonify(cached)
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
                            opt_targets = [target for target in candidates
                                           if self.can_preview(room, eng, dict(command=opt_cmd, target=target))]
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
                        elif self.can_preview(room, eng, dict(command=opt_cmd)):
                            resolved_options.append(dict(**opt, targets=[], recommended=''))
                    if resolved_options:
                        resolved_options = smart_merged_option_order(eng, uid, skill['name'], resolved_options)
                        result.append({
                            **skill,
                            'targets': union_targets,
                            'recommended': resolved_options[0]['recommended'],
                            'recommended_command': resolved_options[0]['command'],
                            'merged_options': resolved_options,
                        })
                    continue
                spell = spells.get(skill['index'])
                candidates = skill.get('revive_candidates') or [u['uid'] for u in snap['units']]
                param_candidates = [data['params']] if 'params' in data else (
                    smart_blood_param_candidates(eng, uid, spell)
                    if skill.get('inputs') else [None]
                )
                matched = False
                for chosen_params in param_candidates:
                    cur_mod = {'params': chosen_params} if chosen_params else {}
                    targets = [target for target in candidates
                               if self.can_preview(room, eng, dict(command=command, target=target, **cur_mod))]
                    if targets:
                        clone = c['clone_engine'](eng)
                        eval_spell = dict(spell, _blood_options=chosen_params) if (spell and chosen_params) else spell
                        recommended = clone._smart_target(uid, eval_spell) if eval_spell else targets[0]
                        recommended = eng._resolve_uid(recommended) if recommended else None
                        if recommended not in targets:
                            if skill.get('revive_candidates'):
                                graves_by_uid = {g['uid']: g for g in snap.get('graveyard', []) if g.get('uid')}
                                recommended = max(
                                    targets,
                                    key=lambda t: (graves_by_uid.get(t, {}).get('hp_max') or 0),
                                )
                            else:
                                recommended = targets[0]
                        rec_cmd = f".s{skill['index']}" if (chosen_params or {}).get('mode') == 'throw' else command
                        entry_choice = {
                            **skill,
                            'targets': targets,
                            'recommended': recommended,
                            'recommended_command': rec_cmd,
                        }
                        if chosen_params:
                            entry_choice['recommended_params'] = chosen_params
                        result.append(entry_choice)
                        matched = True
                        break
                    elif (spell and not skill.get('revive_candidates') and
                          self.can_preview(room, eng, dict(command=command, **cur_mod))):
                        rec_cmd = f".s{skill['index']}" if (chosen_params or {}).get('mode') == 'throw' else command
                        entry_choice = {
                            **skill,
                            'targets': [],
                            'recommended': '',
                            'recommended_command': rec_cmd,
                        }
                        if chosen_params:
                            entry_choice['recommended_params'] = chosen_params
                        result.append(entry_choice)
                        matched = True
                        break
                if matched:
                    continue
            cached = dict(revision=room['revision'], choices=result)
            if not data:
                room['_classic_choices'] = cached
            return jsonify(cached)

    def can_preview(self, room, eng, data):
        c = self.c
        clone = c['clone_engine'](eng)
        bid = 'ui_preview_' + secrets.token_hex(6)
        c['ns']['_battles'][bid] = clone
        try:
            return bool(c['execute'](room, clone, data, bid).get('classic_committed'))
        except (BadRequest, Conflict, Forbidden):
            return False
        finally:
            c['ns']['_battles'].pop(bid, None)
            c['ns']['_pending_reactions'].pop(bid, None)

    def possible(self, t, source):
        if isinstance(source, int):
            return {source}
        actual = playoffs.participant(t, source)
        if actual is not None:
            return {actual}
        kind, identifier = source.split(':', 1)
        if kind in ('W', 'L'):
            s = next(s for s in t['series'] if s['id'] == identifier)
            if playoffs.finished(s):
                return set()
            return self.possible(t, s['a']) | self.possible(t, s['b'])
        return set(range(len(t['teams'])))

    def placement(self, t):
        """A conservative elimination check includes lower brackets and placement games."""
        from web.ui_tournaments import participant
        if t['phase'] == 'regular':
            return None
        for s in t['series']:
            if not playoffs.finished(s) and 0 in (self.possible(t, s['a']) | self.possible(t, s['b'])):
                return None
        finals = [s for s in t['series'] if s['id'] in ('FINAL', 'RESET') and not s.get('skipped')]
        if finals and finals[-1]['winner'] == 0:
            return 1
        if finals and finals[-1]['loser'] == 0:
            return 2
        appearances = [s for s in t['series'] if 0 in (participant(t, s['a']), participant(t, s['b']))]
        if any(s['id'] == 'BRONZE' or s.get('round') == 'SF' for s in appearances):
            return 3
        fmt = (t.get('playoff') or {}).get('format')
        lost = {s.get('round') for s in appearances if s.get('loser') == 0}
        if (fmt == 'double16' and lost & {'L5', 'L6'}) or (fmt == 'hybrid12' and lost & {'L3', 'L4'}):
            return 3
        if ('QF' in lost or (fmt == 'double16' and lost & {'L3', 'L4'}) or
                (fmt == 'hybrid12' and lost & {'L1', 'L2'})):
            return 5
        return 9

    def follow_candidates(self, t, available):
        """Prefer simulating the opposing branch needed for the registered team's next series."""
        series = {s['id']: s for s in t['series']}

        def blockers(source):
            if not isinstance(source, str) or not source.startswith(('W:', 'L:')):
                return set()
            previous = series[source[2:]]
            if playoffs.finished(previous):
                return set()
            return {previous['id']} | blockers(previous['a']) | blockers(previous['b'])

        for s in t['series']:
            if playoffs.finished(s) or 0 not in (playoffs.participant(t, s['a']), playoffs.participant(t, s['b'])):
                continue
            needed = blockers(s['a']) | blockers(s['b'])
            ready_blockers = [candidate for candidate in available if candidate['id'] in needed]
            if ready_blockers:
                return ready_blockers
        return available

    def tournament_view(self, t):
        if t.get('classic'):
            t['classic']['placement'] = self.placement(t)
        return t

    def participation(self, tid):
        data = self.c['body']()
        tour = self.c['tournaments']
        with tour.lock, self.c['guard']:
            t = tour.lookup(tid, write=True)
            if not t.get('classic'):
                raise BadRequest('此赛事不属于经典参赛模式')
            meta = t['classic']
            op = data.get('op')
            pending = meta.get('pending_result')
            if op == 'claim' and meta['claimed']:
                return jsonify(tour.public(t))
            if data.get('revision') != t['revision']:
                raise Conflict('赛事已更新，请刷新后重试')
            if op == 'sandbox':
                if data.get('confirmed') is not True:
                    raise BadRequest('请确认放弃锦标赛奖励')
                if pending:
                    raise Conflict('请先处理待确认赛果')
                meta['sandbox'] = True
                room = self.c['rooms'].get((t.get('current') or {}).get('room', ''))
                if room:
                    room['classic'].update(sandbox=True, requires_decision=False)
                    self.save_room(room)
            elif op in ('accept_result', 'discard_result'):
                if not pending:
                    raise Conflict('没有待确认赛果')
                if op == 'accept_result':
                    meta['sandbox'] = True
                    tour.commit(t, pending['match'], pending['series'], pending['result'], True)
                else:
                    current = self.c['rooms'].get((t.get('current') or {}).get('room', ''))
                    if current:
                        self.c['rooms'].pop(current['code'], None)
                        self.c['ns']['_battles'].pop(current['battle_id'], None)
                        self.c['ns']['_pending_reactions'].pop(current['battle_id'], None)
                    t['classic']['retry_series'] = pending['series']
                    t['current'] = None
                    self.store.delete('classic_match', pending['match_id'])
                    series_obj = next((s for s in t.get('series', []) if s['id'] == pending['series']), None)
                    if series_obj is not None:
                        self._bump_match_attempt(t, series_obj['id'], len(series_obj.get('games', [])))
                meta['pending_result'] = None
                t.update(status='paused', message='已转沙盒' if meta['sandbox'] else '本场赛果已丢弃，请重新进入比赛')
            elif op == 'claim':
                place = self.placement(t)
                if meta['sandbox'] or pending or place is None:
                    raise Conflict('目前不能领取锦标赛奖励')
                amount = {1: 600, 2: 400, 3: 300, 5: 200, 9: 100}[place]
                meta.update(claimed=True, prize=amount)
                self.progression.reward(meta['account_id'], 'tournament:' + tid, amount,
                                        [('tournament', t)])
            else:
                raise BadRequest('未知的赛事参与操作')
            tour.save(t)
            return jsonify(tour.public(t))

    def next_match(self, tid):
        data = self.c['body']()
        tour = self.c['tournaments']
        from web.ui_tournaments import ready, participant
        with tour.lock, self.c['guard'], self.c['ns']['_lock']:
            t = tour.lookup(tid, write=True)
            if not t.get('classic'):
                raise BadRequest('请选择经典赛事')
            if t['classic'].get('pending_result') or t['classic']['claimed']:
                raise Conflict('请先处理赛果或返回赛事总览')
            current = self.c['rooms'].get((t.get('current') or {}).get('room', ''))
            if current:
                self.rejoin(current)
                return jsonify(room=self.c['public'](current, True), tournament=tour.public(t))
            if (t.get('current') or {}).get('room') and t['status'] == 'watching':
                t['status'] = 'paused'
            if t['status'] != 'paused' or tid in tour.threads or t['phase'] != 'playoffs':
                raise Conflict('请先完成常规赛并暂停模拟')
            available = ready(t)
            own = next((s for s in available if 0 in (participant(t, s['a']), participant(t, s['b']))), None)
            requested = data.get('series') or t['classic'].get('retry_series') or (t.get('current') or {}).get('series')
            selected = next((s for s in available if s['id'] == requested), None)
            interrupted = t.get('current') or {}
            if selected and interrupted.get('room') and interrupted.get('series') == selected['id']:
                doc = self.store.get('classic_match', self.tournament_match_id(t, selected))
                if doc and doc.get('result'):
                    self.finish_tournament_room(t, interrupted, doc)
                    return jsonify(tournament=tour.public(t))
            if selected or own:
                t['classic'].pop('retry_series', None)
                return tour.open_watch(t, selected or own)
            if not available:
                return jsonify(tournament=tour.public(t))
            if self.placement(t) is not None and not t['classic']['sandbox']:
                return jsonify(tournament=tour.public(t))
            t.update(operation='playoffs' if t['classic']['sandbox'] and self.placement(t) is not None else 'follow', status='running')
            tour.save(t)
            tour.threads.add(tid)
            threading.Thread(target=tour.run, args=(tid,), daemon=True).start()
            return jsonify(tournament=tour.public(t))

    def cancel_prep(self, tid):
        data = self.c['body']()
        tour = self.c['tournaments']
        with tour.lock, self.c['guard'], self.c['ns']['_lock']:
            t = tour.lookup(tid, write=True)
            if not t.get('classic'):
                raise BadRequest('请选择经典赛事')
            current = t.get('current') or {}
            room_code = current.get('room', '')
            requested_room = data.get('room')
            if requested_room and room_code and requested_room != room_code:
                raise Conflict('当前赛事房间已变更，请刷新后重试')
            room = self.c['rooms'].get(room_code) if room_code else None
            series_obj = next((s for s in t.get('series', []) if s['id'] == current.get('series')), None)
            if room:
                meta = room.get('classic') or {}
                if meta.get('started') or meta.get('started_once') or meta.get('participated') or meta.get('result'):
                    raise Conflict('比赛已经开始，无法取消开战准备')
                self.c['rooms'].pop(room['code'], None)
                self.c['ns']['_battles'].pop(room['battle_id'], None)
                self.c['ns']['_pending_reactions'].pop(room['battle_id'], None)
                if meta.get('id'):
                    self.store.delete('classic_match', meta['id'])
                    if series_obj is not None:
                        self._bump_match_attempt(t, series_obj['id'], len(series_obj.get('games', [])))
            elif room_code and series_obj:
                mid = self.tournament_match_id(t, series_obj)
                doc = self.store.get('classic_match', mid)
                if doc and (doc.get('started') or doc.get('started_once') or doc.get('participated') or doc.get('result')):
                    raise Conflict('比赛已经开始，无法取消开战准备')
                if doc:
                    self.store.delete('classic_match', mid)
                    self._bump_match_attempt(t, series_obj['id'], len(series_obj.get('games', [])))
            t['current'] = None
            if t.get('status') == 'watching':
                t['status'] = 'paused'
            t['classic'].pop('retry_series', None)
            t['message'] = '已从开战准备返回赛图，本场尚未开始'
            tour.save(t)
            return jsonify(tournament=tour.public(t))
