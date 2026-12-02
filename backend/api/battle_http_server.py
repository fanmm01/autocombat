from infrastructure.project_paths import runtime_file, model_path
import ai.adapters.battle_ai_runner as _moved_ai_runner
from characters.character_rule_context import bind_rule as _bind_moved_function
import application.battle_characters as _moved_application_battle_characters
import application.battle_presentation as _moved_application_battle_presentation
import ai.adapters.battle_ai_adapter as _moved_ai_adapters_battle_ai_adapter
import application.battle_commands as _moved_application_battle_commands
import application.battle_commands_attack as _moved_application_battle_commands_attack
import application.battle_commands_spell as _moved_application_battle_commands_spell
import application.battle_commands_additional as _moved_application_battle_commands_additional


from infrastructure.project_paths import SOURCE_ROOT, PROJECT_ROOT
from application.command_context import CommandContext
#!/usr/bin/env python3
"""
PvP/PvE Battle HTTP Server (battle_http_server.py)
====================================================
Flask HTTP API wrapping battle_engine.py's FullBattleEngine for interactive play.
Receives character data + player actions from SealDice autocombat.js (via .setab 2),
processes them through the full COC7 battle engine, returns formatted results.

Does NOT modify battle_engine.py, characters_data.py, ai_battle.py, or ai_trainer.py.
Uses sys.modules trick to redirect battle_engine's lazy imports to characters_data_pvp.
"""

import sys, os, json, uuid, threading, random, math, time, importlib, re
from functools import wraps
from datetime import datetime
from config.combat_settings import value as _battle_setting, pinned as _settings_pinned
from ai.legacy.ai_tactics import decide_tactical_action, choose_tactical_reaction

# Ensure we can import from the autocombat directory
sys.path.insert(0, str(SOURCE_ROOT))

# ═══════════════════════════════════════════════════════════════
#  配置项
# ═══════════════════════════════════════════════════════════════

# 濒死机制：HP≤0 时进行 CON 豁免判定，成功则进入濒死状态（可被治疗拉回）。
# 设为 False 则 HP≤0 直接死亡。
USE_DYING_SYSTEM = True

# AI 回合间隔秒数（JS 端 AI 回合延迟开关启用时使用）
AI_TURN_DELAY_MIN = 5
AI_TURN_DELAY_MAX = 15

# ═══════════════════════════════════════════════════════════════
#  Debug logging to file (with rotation: 10MB max, 3 backups)
# ═══════════════════════════════════════════════════════════════
import logging.handlers
_DEBUG_LOG_PATH = str(runtime_file('battle_debug.log'))
_DEBUG_LOCK = threading.Lock()

_debug_file_logger = logging.getLogger('battle_debug')
_debug_file_logger.setLevel(logging.DEBUG)
_debug_file_logger.propagate = False  # don't leak to root logger
try:
    _handler = logging.handlers.RotatingFileHandler(
        _DEBUG_LOG_PATH, maxBytes=10*1024*1024, backupCount=3, encoding='utf-8'
    )
    _handler.setFormatter(logging.Formatter('%(message)s'))
    _debug_file_logger.addHandler(_handler)
except Exception:
    pass  # fall back to no file logging if handler setup fails

def _debug_log(msg: str):
    """Append a timestamped message to the debug log file (with rotation)."""
    ts = datetime.now().strftime('%Y-%m-%d %H:%M:%S.%f')[:-3]
    line = f"[{ts}] {msg}"
    with _DEBUG_LOCK:
        try:
            _debug_file_logger.debug(line)
        except Exception:
            pass  # silently ignore log write errors
    # A background Windows service can outlive its launching console/pipe.
    # Console logging is best-effort and must never fail a combat request.
    stream = sys.stdout
    if stream is None:
        return
    try:
        try:
            print(line, file=stream, flush=True)
        except UnicodeEncodeError:
            # Windows GBK console: retain the existing ASCII fallback.
            print(line.encode('ascii', errors='replace').decode('ascii'), file=stream, flush=True)
    except (OSError, ValueError):
        # Broken pipe / invalid handle / closed stream. File logging above
        # remains available independently of the launcher lifetime.
        pass

# ── Module redirection: battle_engine's lazy "from characters_data import ..." ──
# must happen BEFORE importing from battle_engine
# WARNING: 此hack依赖 battle_engine.py 在函数内部使用延迟导入 characters_data。
# 如果 battle_engine.py 改为顶层导入，此hack将失效，届时需考虑让引擎支持数据模块注入。
from catalog import characters_data as characters_data_pvp

from flask import Flask, request, jsonify

# Now import from battle_engine — its lazy imports get characters_data_pvp
from combat.battle_engine import action_committed, ActionExecutionResult, _portal_attack, FullBattleEngine, CombatEngine, roll_dice, parse_coord, format_coord, is_in_melee_range, has_timing, has_object, rank_text, avg_damage, success_rank, roll_d100, max_damage, _calc_net_bp, SpellInterrupted, _parse_bp_token, _format_bp, CN_NUMS, CAT_LETTERS

# ── Skill lists (mirro发现，目前似乎进red from test_harness for completeness) ──
MELEE_SKILLS = ['格斗','斗殴','斧','链锯','连枷','绞索','矛','剑','鞭']
ALL_COMBAT_SKILLS = MELEE_SKILLS + [
    '射击','射击:弓','射击:手枪','射击:重武器','射击:火焰喷射器',
    '射击:机枪','射击:步霰','射击:冲锋枪','投掷','爆破','炮术'
]

# ── Flask app ──
app = Flask(__name__)

# ── Error handlers: return JSON instead of HTML for API errors ──
@app.errorhandler(400)
def bad_request(e):
    return jsonify({'error': True, 'message': '请求格式错误'}), 400

@app.errorhandler(404)
def not_found(e):
    return jsonify({'error': True, 'message': '接口不存在'}), 404

@app.errorhandler(405)
def method_not_allowed(e):
    return jsonify({'error': True, 'message': '不支持的请求方法'}), 405

@app.errorhandler(500)
def internal_error(e):
    import traceback
    app.logger.error(f'500 Internal Server Error:\n{traceback.format_exc()}')
    return jsonify({'error': True, 'message': f'服务器内部错误: {str(e)}'}), 500

# ═══════════════════════════════════════════════════════════════
#  Battle store
# ═══════════════════════════════════════════════════════════════

_battles: dict = {}           # group_id → FullBattleEngine instance
_pending_reactions: dict = {} # group_id → saved reaction state dict
_completed_card_settlements: dict = {}  # token → battle id, for lost commit replies
_lock = threading.RLock()


def _guard_card_settlement(handler):
    """Keep the prepared final values stable until SealDice acknowledges them."""
    @wraps(handler)
    def guarded(battle_id, *args, **kwargs):
        with _lock:
            engine = _battles.get(battle_id)
            if engine and getattr(engine, '_sealdice_settlement', None):
                return jsonify(error=True, code='card_sync_pending',
                               message='战后人物卡同步中，请使用 .btaend 重试完成同步'), 409
            return handler(battle_id, *args, **kwargs)
    return guarded


def _card_settlement_values(engine):
    """One row per human-controlled principal, including dead units; never summons."""
    entries = {engine._resolve_uid(e['userId']): e for e in engine._get_initiative()}
    graves = getattr(engine, '_graveyard', {})
    rows = []
    seen = set()
    for uid, players in getattr(engine, '_player_controllers', {}).items():
        base = engine._resolve_uid(uid)
        if base in seen or not players:
            continue
        seen.add(base)
        entry = entries.get(base) or graves.get(base) or {}
        if entry.get('isSummon') or base in getattr(engine, '_summon_members', {}):
            continue
        char = engine.characters.get(base)
        grave = graves.get(base, {})
        if char is None and not grave:
            raise ValueError(f'未找到受控角色的最终数据: {base}')
        attrs = char.attrs if char is not None else grave['attrs']
        hp = engine._get_combat_hp(base)
        hp = attrs.get('体力') if hp is None else hp
        values = {'hp': hp, 'mp': attrs.get('魔力'), 'san': attrs.get('理智')}
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or
               not math.isfinite(v) or int(v) != v for v in values.values()):
            raise ValueError(f'角色HP/MP/SAN不完整或不是整数: {base}')
        rows.append(dict(uid=base, serial=getattr(char, 'serial', '') if char else grave.get('serial', ''),
                         player_ids=sorted(set(players)), **values))
    return rows

# Team storage for .bteam command
_teams: dict = {}            # team_id (e.g. "T1") → {name, members: [serial,...], creator}
_next_team_id: int = 1
_teams_lock = threading.Lock()

# ═══════════════════════════════════════════════════════════════
#  Character data helpers
# ═══════════════════════════════════════════════════════════════

_find_chdata_by_serial = _bind_moved_function(_moved_application_battle_characters._find_chdata_by_serial, globals())

_find_chdata_by_mgid = _bind_moved_function(_moved_application_battle_characters._find_chdata_by_mgid, globals())

_load_spells_from_chdata = _bind_moved_function(_moved_application_battle_characters._load_spells_from_chdata, globals())


merge_character = _bind_moved_function(_moved_application_battle_characters.merge_character, globals())


_char_summary = _bind_moved_function(_moved_application_battle_presentation._char_summary, globals())


_get_all_human_player_ids = _bind_moved_function(_moved_application_battle_presentation._get_all_human_player_ids, globals())


_is_human_controlled = _bind_moved_function(_moved_application_battle_presentation._is_human_controlled, globals())


_get_player_controlled_characters = _bind_moved_function(_moved_application_battle_presentation._get_player_controlled_characters, globals())


_serialize_battle_state = _bind_moved_function(_moved_application_battle_presentation._serialize_battle_state, globals())


# ═══════════════════════════════════════════════════════════════
#  Reaction handling
# ═══════════════════════════════════════════════════════════════

from combat import presentation
from combat.pvp_engine import ReactionNeeded, PvPFullBattleEngine

# Preserve existing server-level dice overrides used by integrations and tests.
for _method_name, _method in list(vars(PvPFullBattleEngine).items()):
    if hasattr(_method, "__code__"):
        setattr(PvPFullBattleEngine, _method_name, _bind_moved_function(_method, globals()))




# ═══════════════════════════════════════════════════════════════
#  PvE AI helpers
# ═══════════════════════════════════════════════════════════════

_Q_TABLE_PVP_CACHE = None  # module-level cache to avoid re-parsing JSON every action

_load_q_table_pvp = _bind_moved_function(_moved_ai_adapters_battle_ai_adapter._load_q_table_pvp, globals())


_is_override_action_available = _bind_moved_function(_moved_ai_adapters_battle_ai_adapter._is_override_action_available, globals())


_resolve_override_main = _bind_moved_function(_moved_ai_adapters_battle_ai_adapter._resolve_override_main, globals())


_override_action_to_cmd = _bind_moved_function(_moved_ai_adapters_battle_ai_adapter._override_action_to_cmd, globals())


_resolve_ai_reaction_choice = _bind_moved_function(_moved_ai_adapters_battle_ai_adapter._resolve_ai_reaction_choice, globals())


_ai_decide_action = _bind_moved_function(_moved_ai_adapters_battle_ai_adapter._ai_decide_action, globals())


_format_zone_summary = _bind_moved_function(_moved_application_battle_presentation._format_zone_summary, globals())


_extract_summon_damage_info = _bind_moved_function(_moved_application_battle_presentation._extract_summon_damage_info, globals())


_format_summon_attack_block = _bind_moved_function(_moved_application_battle_presentation._format_summon_attack_block, globals())


_build_reaction_prompt = _bind_moved_function(_moved_application_battle_presentation._build_reaction_prompt, globals())


_run_ai_turns = _settings_pinned(_bind_moved_function(_moved_ai_runner._run_ai_turns, globals()))


# ═══════════════════════════════════════════════════════════════
#  Initiative & target numbering helpers
# ============================================================
#  All characters in initiative order are assigned a global 1-based
#  number.  Targeting uses this number (e.g. .s0 3 = attack #3).
# ============================================================

_build_global_list = _bind_moved_function(_moved_application_battle_presentation._build_global_list, globals())


_fmt_char_name = _bind_moved_function(_moved_application_battle_presentation._fmt_char_name, globals())


_initiative_list_text = _bind_moved_function(_moved_application_battle_presentation._initiative_list_text, globals())


_ally_list_text = _bind_moved_function(_moved_application_battle_presentation._ally_list_text, globals())


_enemy_list_text = _bind_moved_function(_moved_application_battle_presentation._enemy_list_text, globals())


_build_turn_announcement = _bind_moved_function(_moved_application_battle_presentation._build_turn_announcement, globals())


_resolve_global_index = _bind_moved_function(_moved_application_battle_presentation._resolve_global_index, globals())


_resolve_enemy_index = _bind_moved_function(_moved_application_battle_presentation._resolve_enemy_index, globals())


_parse_target_index = _bind_moved_function(_moved_application_battle_presentation._parse_target_index, globals())


_resolve_graveyard_target = _bind_moved_function(_moved_application_battle_presentation._resolve_graveyard_target, globals())


_revive_target_arg = _bind_moved_function(_moved_application_battle_presentation._revive_target_arg, globals())


_resolve_target_by_serial = _bind_moved_function(_moved_application_battle_presentation._resolve_target_by_serial, globals())


# ═══════════════════════════════════════════════════════════════
#  API Endpoints
# ═══════════════════════════════════════════════════════════════

# ═══════════════════════════════════════════════════════════════
#  Team CRUD (.bteam)
# ═══════════════════════════════════════════════════════════════

from application.battle_runtime import BattleRuntime


def _invoke_battle_service(name, battle_id=None, data=None):
    return BattleRuntime(globals()).invoke(name, battle_id, data)


def _service_http_response(name, battle_id, data):
    payload, status = _invoke_battle_service(name, battle_id, data)
    return jsonify(payload), status


@app.route('/api/pvp/team/create', methods=['POST'])
def team_create():
    """Create a fixed team for later use in .btast T1 vs T2."""
    try:
        data = request.get_json(force=True)
    except Exception:
        return jsonify({'error': True, 'message': '请求数据格式错误'}), 400
    player_id = data.get('player_id', '')
    name = data.get('name', '').strip()
    members = data.get('members', [])

    if not name:
        return jsonify({'error': True, 'message': '战队名称不能为空'}), 400
    if not members or len(members) < 1:
        return jsonify({'error': True, 'message': '战队至少需要1名成员'}), 400

    # Validate serials against chData
    valid_serials = {c.get('serial', '') for c in characters_data_pvp.ALL_CHARACTERS}
    for s in members:
        if s.upper() not in valid_serials:
            return jsonify({'error': True, 'message': f'无效角色序号: {s}'}), 400

    with _teams_lock:
        global _next_team_id
        team_id = f"T{_next_team_id}"
        _next_team_id += 1
        _teams[team_id] = {
            'name': name,
            'members': [s.upper() for s in members],
            'creator': player_id,
            'created_at': time.time(),
        }

    return jsonify({
        'team_id': team_id,
        'name': name,
        'members': _teams[team_id]['members'],
    })


@app.route('/api/pvp/team/list', methods=['GET'])
def team_list():
    """List all fixed teams."""
    with _teams_lock:
        teams = [{'id': tid, 'name': t['name'], 'members': t['members'], 'creator': t['creator']}
                 for tid, t in _teams.items()]
    return jsonify({'teams': teams})


@app.route('/api/pvp/team/delete', methods=['POST'])
def team_delete():
    """Delete a fixed team (creator only)."""
    try:
        data = request.get_json(force=True)
    except Exception:
        return jsonify({'error': True, 'message': '请求数据格式错误'}), 400
    player_id = data.get('player_id', '')
    team_id = data.get('team_id', '').upper()

    with _teams_lock:
        if team_id not in _teams:
            return jsonify({'error': True, 'message': f'战队 {team_id} 不存在'}), 404
        team = _teams[team_id]
        if team['creator'] != player_id:
            return jsonify({'error': True, 'message': f'只有战队创建者可以删除 {team_id}'}), 403
        del _teams[team_id]

    return jsonify({'status': 'ok', 'message': f'战队 {team_id}（{team["name"]}）已删除'})


# ── Resolve team aliases ──

def _resolve_team_tokens(tokens: list) -> list:
    """Resolve a list of tokens (serials like 'Y1' or team aliases like 'T1')
    into a flat list of serials."""
    result = []
    with _teams_lock:
        for token in tokens:
            t = token.strip().upper()
            if t in _teams:
                result.extend(_teams[t]['members'])
            else:
                result.append(t)
    return result


@app.route('/api/pvp/ping', methods=['GET'])
def ping():
    return jsonify({'status': 'ok', 'service': 'autocombat PvP engine'})

@app.route('/api/characters', methods=['GET'])
def get_all_characters():
    """Return all available character serials and count."""
    try:
        from catalog.characters_data_pvp import ALL_CHARACTERS
        serials = [c.get('serial', f'Y{i+1}') for i, c in enumerate(ALL_CHARACTERS)]
        return jsonify({'serials': serials, 'count': len(serials)})
    except Exception as e:
        return jsonify({'error': True, 'message': str(e)}), 500

@app.route('/api/pvp/create', methods=['POST'])
def create_battle():
    try:
        data = request.get_json(force=True)
    except Exception as e:
        app.logger.error(f"JSON parse error: {e}")
        return jsonify({"error": True, "message": "请求数据格式错误"}), 400
    return _service_http_response("create_battle", None, data)


_command_preparation = _bind_moved_function(_moved_application_battle_commands._command_preparation, globals())


_command_end_effect = _bind_moved_function(_moved_application_battle_commands._command_end_effect, globals())


_command_end_turn = _bind_moved_function(_moved_application_battle_commands._command_end_turn, globals())


_command_basic_attack = _bind_moved_function(_moved_application_battle_commands_attack._command_basic_attack, globals())


_command_skill = _bind_moved_function(_moved_application_battle_commands_spell._command_skill, globals())


_command_additional = _bind_moved_function(_moved_application_battle_commands_additional._command_additional, globals())


_command_item = _bind_moved_function(_moved_application_battle_commands._command_item, globals())


@app.route('/api/pvp/<battle_id>/action', methods=['POST'])
@_guard_card_settlement
def submit_action(battle_id):
    data = request.get_json(force=True)
    return _service_http_response("submit_action", battle_id, data)


@app.route('/api/pvp/<battle_id>/react', methods=['POST'])
@_guard_card_settlement
def submit_reaction(battle_id):
    data = request.get_json(force=True)
    return _service_http_response("submit_reaction", battle_id, data)


@app.route('/api/pvp/<battle_id>/hs', methods=['POST'])
@_guard_card_settlement
def do_henshin(battle_id):
    """Execute henshin (变身) for a character."""
    data = request.get_json(force=True) or {}
    player_id = data.get('player_id', '')

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        if player_id and player_id in engine.characters:
            output = engine.process_command(player_id, '.hs')
            s = _char_summary(engine, player_id)
            return jsonify({
                'output': output if isinstance(output, str) else str(output),
                'character': s,
            })

        return jsonify({'error': True, 'message': '未指定角色'}), 400


@app.route('/api/pvp/<battle_id>/unh', methods=['POST'])
@_guard_card_settlement
def do_unhenshin(battle_id):
    """Execute un-henshin (解除变身) for a character."""
    data = request.get_json(force=True) or {}
    player_id = data.get('player_id', '')

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        if player_id and player_id in engine.characters:
            output = engine.process_command(player_id, '.unh')
            s = _char_summary(engine, player_id)
            return jsonify({
                'output': output if isinstance(output, str) else str(output),
                'character': s,
            })

        return jsonify({'error': True, 'message': '未指定角色'}), 400


@app.route('/api/pvp/<battle_id>/state', methods=['GET'])
def get_state(battle_id):
    """Get full battle state."""
    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404
        return jsonify(_serialize_battle_state(engine))


@app.route('/api/pvp/<battle_id>/alist', methods=['GET'])
def get_alist(battle_id):
    """Return available actions for a player's controlled characters."""
    player_id = request.args.get('player_id', '')
    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        il = engine._get_initiative()

        # Find all characters controlled by this player
        controlled = []
        controllers = getattr(engine, '_player_controllers', {})
        for base_uid, player_list in controllers.items():
            if player_id in (player_list if isinstance(player_list, list) else []):
                entry = next((e for e in il if e.get('baseUserId', e['userId']) == base_uid or e['userId'] == base_uid), None)
                if entry and (engine._get_combat_hp(entry['userId']) or 0) > 0:
                    controlled.append(entry)

        # If no controller entry but player_id matches a character userId directly
        if not controlled:
            direct = next((e for e in il if (e.get('baseUserId', e['userId']) == player_id or e['userId'] == player_id) and (engine._get_combat_hp(e['userId']) or 0) > 0), None)
            if direct:
                controlled.append(direct)

        characters_info = []
        for entry in controlled:
            uid = entry['userId']
            char = engine.get_char(uid)
            my_acts = engine._get_my_actions(uid)
            spells = char.spells or engine.load_spells(uid)
            hp = engine._get_combat_hp(uid) or 0
            hp_max = char.get_attr('体力上限', hp)
            mp = char.get_attr('魔力', 0) or 0
            mp_max = char.get_attr('魔力上限', mp)

            skills = []
            # .s0 basic attack
            bn, bv = char.get_best_melee()
            if bv > 0:
                skills.append({
                    'index': 0, 'name': '基本攻击', 'skill_name': bn, 'skill_val': bv,
                    'timing': '主', 'mp_cost': 0, 'available': my_acts.get('主动', 0) > 0,
                })
            # .sN spells
            for s in spells:
                timing = s.get('时机', '2')
                timing_labels = []
                if has_timing(timing, '1'): timing_labels.append('被')
                if has_timing(timing, '2'): timing_labels.append('主')
                if has_timing(timing, '3'): timing_labels.append('附')
                timing_str = '/'.join(timing_labels) if timing_labels else '?'
                mp_cost = sum(int(e.get('消耗mp', 0) or 0) for e in s.get('effects', []))
                is_main = has_timing(timing, '2')
                is_extra = has_timing(timing, '3')
                available = (is_main and my_acts.get('主动', 0) > 0) or (is_extra and my_acts.get('附加', 0) > 0)
                # Resolve db in damage dice for display
                from combat.battle_engine import _resolve_db, _get_db_str
                dmg_display = ''
                for eff in s.get('effects', []):
                    if eff.get('type') == 1 and eff.get('伤害骰'):
                        resolved = _resolve_db(eff['伤害骰'], _get_db_str(char))
                        if resolved != eff['伤害骰']:
                            dmg_display = resolved
                            break
                        dmg_display = eff['伤害骰']
                        break
                skill_info = {
                    'index': s['index'], 'name': s['name'],
                    'timing': timing_str, 'mp_cost': mp_cost, 'available': available,
                    'dmg_dice': dmg_display,
                }
                if s.get('_once_per_battle'):
                    consumed = getattr(char, '_once_consumed', set()) or set()
                    skill_info['once_per_battle'] = True
                    skill_info['used'] = s['name'] in consumed
                cd_left = engine._get_cooldown(uid, s['index']) if hasattr(engine, '_get_cooldown') else 0
                if cd_left:
                    skill_info['cooldown'] = cd_left
                revive_effs = [e for e in s.get('effects', []) if e.get('type') == 19]
                if revive_effs:
                    cands = []
                    for g in engine._revive_candidates(uid, revive_effs[0]):
                        cands.append({
                            'uid': g.get('uid'),
                            'name': g.get('name', ''),
                            'serial': g.get('serial', ''),
                            'isSummon': bool(g.get('isSummon')),
                            'diedRound': g.get('round'),
                        })
                    skill_info['revive_candidates'] = cands
                skills.append(skill_info)

            # Check items — any ready cake (HP/MP/buff), personal or team-crafted
            has_eat = engine._has_ready_cake(uid) if hasattr(engine, '_has_ready_cake') else False
            has_craft = any(e.get('type') == 'create' and e.get('craftRoundsRemaining', 1) <= 0
                           for e in engine._get_effects() if e.get('sourceUserId') == uid)

            characters_info.append({
                'name': char.name,
                'serial': getattr(char, 'serial', ''),
                'hp': hp, 'hp_max': hp_max,
                'mp': mp, 'mp_max': mp_max,
                'actions': my_acts,
                'skills': skills,
                'has_eat': has_eat,
                'has_craft': has_craft,
                'has_items': bool(hasattr(char, 'inventory') and char.inventory),
            })

        # Global ops
        global_ops = ['sN', '.i end', '.a m <坐标>']
        if any(c['has_craft'] for c in characters_info):
            global_ops.append('.g')
        if any(c['has_items'] for c in characters_info) or any(c['has_eat'] for c in characters_info):
            global_ops.append('.u')
            global_ops.append('.a eat')

        return jsonify({
            'characters': characters_info,
            'global_ops': global_ops,
        })


@app.route('/api/pvp/<battle_id>/clist', methods=['GET'])
def get_clist(battle_id):
    """Return full character roster with initiative indices."""
    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        state = engine._get_state()
        round_num = state.get('round', 1) if state else 1
        active_idx = state.get('activeIndex', 0) if state else 0

        entries = _build_global_list(engine)
        il = engine._get_initiative()
        controllers = getattr(engine, '_player_controllers', {})

        characters = []
        for e in entries:
            uid = e['userId']
            orig_idx = e.get('origIndex', e['index'] - 1)
            base_uid = e.get('baseUserId', uid)
            if not e.get('isHidden'):
                base_uid = il[orig_idx].get('baseUserId', uid) if orig_idx < len(il) else uid
            ctrls = controllers.get(base_uid, [])
            char = engine.get_char(uid)
            owner_name = next((ie.get('name', '') for ie in il if ie.get('isSummon') and ie['userId'] == uid), '')
            if not owner_name and e.get('ownerId'):
                owner_char = engine.get_char(e['ownerId'])
                owner_name = getattr(owner_char, 'name', '') if owner_char else ''
            characters.append({
                'index': e['index'],
                'name': e['name'],
                'team': e['team'],
                'hp': e['hp'],
                'hp_max': e['hpMax'],
                'mp': e['mp'],
                'mp_max': e['mpMax'],
                'serial': getattr(char, 'serial', ''),
                'is_summon': e['isSummon'],
                'controller_ids': ctrls,
                # Hidden members share their group's slot; only the scheduled
                # representative is ever the active actor.
                'is_active': bool(e.get('isActive')) and not e.get('isHidden'),
                'owner_name': owner_name,
            })

        return jsonify({
            'round': round_num,
            'characters': characters,
        })


@app.route('/api/pvp/<battle_id>/initiative', methods=['GET'])
def get_initiative(battle_id):
    """Return full initiative table grouped by team for .tlist command."""
    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        state = engine._get_state()
        round_num = state.get('round', 1) if state else 1
        entries = _build_global_list(engine)
        il = engine._get_initiative()

        # Group by team and format
        teams = {}
        for e in entries:
            t = e.get('team', '?')
            teams.setdefault(t, []).append(e)

        lines = [f"===== 先攻表（第{round_num}回合）====="]
        team_labels = {'Y': 'Y队', 'X': 'X队'}
        for team in sorted(teams.keys()):
            label = team_labels.get(team, f'{team}队')
            lines.append(f"【{label}】")
            for e in teams[team]:
                serial = e.get('serial', '')
                name_part = f"【{serial}】{e['name']}" if serial else e['name']
                tag = ' (召)' if e['isSummon'] else ''
                rank_text_s = {4: '大成功', 3: '极难成功', 2: '困难成功', 1: '成功',
                              -1: '失败', -2: '大失败'}.get(e.get('initRank', 0), '')
                mp_str = f"  MP:{e.get('mp', '?')}/{e.get('mpMax', '?')}"
                shield = e.get('shield_hp', 0)
                shield_str = f'  🛡{shield}' if shield > 0 else ''
                active = ' ◀ 当前行动' if e.get('isActive') else ''
                lines.append(f"  [{e['index']}] {name_part}{tag} D100={e.get('initRoll', '?')}/DEX={e.get('dex', '?')} {rank_text_s} HP:{e['hp']}/{e['hpMax']}{mp_str}{shield_str}{active}")
                # Show summons under their owner
                owner_serial = serial
                if owner_serial:
                    for se in il:
                        if se.get('isSummon') and se.get('ownerId'):
                            owner_char = engine.get_char(se['ownerId'])
                            owner_s = getattr(owner_char, 'serial', '') if owner_char else ''
                            if owner_s == owner_serial and (engine._get_combat_hp(se['userId']) or 0) > 0:
                                lines.append(f"    └ {se.get('displayName', se.get('name', ''))} HP:{engine._get_combat_hp(se['userId']) or 0}")

        return jsonify({'display': '\n'.join(lines)})


@app.route('/api/pvp/<battle_id>/sync', methods=['POST'])
@_guard_card_settlement
def sync_state(battle_id):
    """Push HP/MP/SAN changes from JS to Python."""
    data = request.get_json(force=True) or {}
    player_id = data.get('player_id', '')

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        if player_id and player_id in engine.characters:
            char = engine.get_char(player_id)
            if 'hp' in data:
                engine._set_combat_hp(player_id, data['hp'])
            if 'mp' in data:
                char.set_attr('魔力', data['mp'])
            if 'san' in data:
                char.set_attr('理智', data['san'])
            return jsonify({'status': 'ok'})

        return jsonify({'error': True, 'message': '未指定角色'}), 400


@app.route('/api/pvp/<battle_id>/bind', methods=['POST'])
@_guard_card_settlement
def pvp_bind(battle_id):
    """Bind a player to a character during battle — immediately grants control.
    Supports binding by serial (Y1-Y12) or global initiative index."""
    data = request.get_json(force=True)
    player_id = data.get('player_id', '')
    serial = data.get('serial', '')
    init_index = data.get('init_index')
    full = data.get('full', False)  # .asfull: also control all summons

    if not player_id:
        return jsonify({'error': True, 'message': '缺少player_id'}), 400

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        il = engine._get_initiative()
        target_uid = None

        # Find by serial (Y1-Y12) — initiative list first
        if serial:
            for e in il:
                if e.get('isSummon'): continue
                char = engine.get_char(e.get('baseUserId', e['userId']))
                if char and char.serial and char.serial.upper() == serial.upper():
                    target_uid = e['userId']
                    break
            # Fallback: engine.characters (preparation phase, character not yet in initiative)
            if not target_uid:
                for uid, c in engine.characters.items():
                    if getattr(c, 'serial', '') and c.serial.upper() == serial.upper():
                        target_uid = uid
                        break

        # Find by global initiative index
        if not target_uid and init_index is not None:
            if 0 < init_index <= len(il):
                target_uid = il[init_index - 1]['userId']

        if not target_uid:
            return jsonify({'error': True, 'message': f'未找到序号【{serial or init_index}】'}), 404

        # Initialize controllers dict
        if not hasattr(engine, '_player_controllers'):
            engine._player_controllers = {}
        if not hasattr(engine, '_ai_overrides'):
            engine._ai_overrides = {}
        if not hasattr(engine, '_ai_override_state'):
            engine._ai_override_state = {}
        base_uid = target_uid.split('__act')[0] if '__act' in str(target_uid) else target_uid
        if base_uid not in engine._player_controllers:
            engine._player_controllers[base_uid] = []
        if player_id not in engine._player_controllers[base_uid]:
            engine._player_controllers[base_uid].append(player_id)

        # .asfull: mark for full summon control + auto-bind existing summons
        if full:
            if not hasattr(engine, '_full_controllers'):
                engine._full_controllers = {}
            engine._full_controllers[base_uid] = list(engine._player_controllers[base_uid])
            # Auto-bind existing summons
            for e in il:
                if e.get('isSummon') and e.get('ownerId') == base_uid:
                    sum_uid = e['userId']
                    if sum_uid not in engine._player_controllers:
                        engine._player_controllers[sum_uid] = []
                    if player_id not in engine._player_controllers[sum_uid]:
                        engine._player_controllers[sum_uid].append(player_id)

        char_name = engine.get_char(base_uid).name if engine.get_char(base_uid) else base_uid
        serial = getattr(engine.get_char(base_uid), 'serial', '') if engine.get_char(base_uid) else ''

        # Get all characters controlled by this player
        my_characters = []
        for b_uid, player_list in getattr(engine, '_player_controllers', {}).items():
            if player_id in (player_list if isinstance(player_list, list) else []):
                c = engine.get_char(b_uid) if engine.get_char(b_uid) else None
                my_characters.append({
                    'uid': b_uid,
                    'name': c.name if c else b_uid,
                    'serial': getattr(c, 'serial', '') if c else '',
                })

    # If this character is currently active, run AI turns to check if human input needed
    auto_turns = []
    next_player_ids = []
    state = engine._get_state()
    if state and state.get('phase') == 'active':
        il2 = engine._get_initiative()
        idx = state.get('activeIndex', 0)
        if idx < len(il2):
            active_entry = il2[idx]
            active_uid = active_entry.get('baseUserId', active_entry['userId'])
            if active_uid == base_uid:
                try:
                    auto_turns = _run_ai_turns(engine, player_uid=None)
                    # After AI turns, check who controls the next active character
                    st3 = engine._get_state()
                    il3 = engine._get_initiative()
                    if st3 and il3 and st3.get('phase') == 'active':
                        idx3 = st3.get('activeIndex', 0)
                        if idx3 < len(il3):
                            active3 = il3[idx3]
                            base3 = active3.get('baseUserId', active3['userId'])
                            next_player_ids = getattr(engine, '_player_controllers', {}).get(base3, [])
                except Exception:
                    pass

    return jsonify({
        'char_name': char_name,
        'serial': serial,
        'my_characters': my_characters,
        'auto_turns': auto_turns,
        'next_player_ids': next_player_ids,
        'initiative_text': _initiative_list_text(engine),
        'controlled_characters': _get_player_controlled_characters(engine),
    })


@app.route('/api/pvp/<battle_id>/app', methods=['POST'])
@_guard_card_settlement
def add_character(battle_id):
    """Add a character from chData to the battle. Works in both preparation and active phases."""
    data = request.get_json(force=True)
    serial = data.get('serial', '')
    team = data.get('team', 'Y').upper()
    player_id = data.get('player_id', '')

    if not serial or team not in ('Y', 'X'):
        return jsonify({'error': True, 'message': '用法: .app <魔法少女序号> <Y|X>（如 .app Y5 Y）'}), 400

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404
        state = engine._get_state()
        phase = state.get('phase', 'preparation') if state else 'preparation'
        if not state or phase not in ('preparation', 'active'):
            return jsonify({'error': True, 'message': '当前战斗状态不允许添加角色'}), 400

        cdata = _find_chdata_by_serial(serial.upper())
        if not cdata:
            return jsonify({'error': True, 'message': f'未找到角色: {serial}'}), 400

        from catalog.characters_data_pvp import load_character_to_engine

        uid = f"app_{serial.upper()}_{engine._rng.randint(1000, 9999)}"
        load_character_to_engine(engine, cdata, uid)
        char = engine.get_char(uid)
        char.name = cdata.get('name', serial)
        char.serial = serial.upper()
        if not cdata.get('pre_transformed'):
            engine.process_command(uid, '.hs')

        # ── Auto-placement: team side of the map ──
        mp = engine._get_map()
        w, h = mp.get('width', 10), mp.get('height', 10)
        # Find a default column for this team
        if team == 'Y':
            default_coord = format_coord(0, h // 2)  # left side, center row
        else:
            default_coord = format_coord(w - 1, h // 2)  # right side, center row

        # Find nearest free cell (BFS from default)
        final_coord = default_coord
        if default_coord in mp.get('occupants', {}):
            c = parse_coord(default_coord)
            if c:
                found = False
                for dist in range(1, max(w, h)):
                    for dc in range(-dist, dist + 1):
                        for dr in range(-dist, dist + 1):
                            if abs(dc) + abs(dr) != dist:
                                continue
                            nc = (c[0] + dc, c[1] + dr)
                            nc_str = format_coord(*nc)
                            if 0 <= nc[0] < w and 0 <= nc[1] < h:
                                if nc_str not in mp.get('occupants', {}):
                                    final_coord = nc_str
                                    found = True
                                    break
                        if found: break
                    if found: break
        mp['occupants'][final_coord] = uid
        engine._set_map(mp)

        # ── Initiative & actions ──
        il = engine._get_initiative()
        dex_val = char.get_attr('敏捷', 50)
        init_roll = engine._rng.randint(1, 100)
        init_entry = {
            'userId': uid, 'name': cdata.get('name', serial), 'team': team,
            'dex': dex_val,
            'initRoll': init_roll,
            'initRank': success_rank(init_roll, dex_val),
            'coord': final_coord,
            'serial': serial.upper(),
        }
        il.append(init_entry)
        il.sort(key=lambda e: (-e['initRank'], -e['dex'], e['initRoll']))
        engine._set_initiative(il)

        actions = engine._get_actions()
        if phase == 'preparation':
            actions[uid] = {'主动': 0, '附加': 999}
        else:
            actions[uid] = {'主动': engine._calc_main_actions(uid), '附加': 3}
        engine._set_actions(actions)

        # ── Active phase: init combat HP and auto-cast passives ──
        if phase == 'active':
            hp = char.get_attr('体力', 10)
            engine._init_combat_hp(uid, hp)
            # Auto-cast passive (timing=1) spells
            spells = char.spells or engine.load_spells(uid)
            for s in spells:
                if has_timing(s.get('时机', '2'), '1'):
                    try:
                        target = engine._smart_target(uid, s)
                        engine._execute_spell(uid, target, s)
                    except ReactionNeeded:
                        pass
            # Re-sync dynamic slots after passives (buffs may change AP)
            engine._sync_initiative_slots(uid)

        added = [{'serial': serial.upper(), 'name': cdata.get('name', serial), 'coord': final_coord, 'team': team}]

        return jsonify({
            'added': added,
            'map': engine._get_map(),
            'initiative': il,
            'phase': phase,
        })


@app.route('/api/pvp/<battle_id>/rem', methods=['POST'])
@_guard_card_settlement
def remove_character(battle_id):
    """Remove a character from the battle. Works in both preparation and active phases.
    In active phase, the character is treated as dead — summons are also removed."""
    data = request.get_json(force=True)
    serial = data.get('serial', '').upper()
    if not serial:
        return jsonify({'error': True, 'message': '缺少魔法少女序号'}), 400

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404
        state = engine._get_state()
        phase = state.get('phase', 'preparation') if state else 'preparation'
        if not state or phase not in ('preparation', 'active'):
            return jsonify({'error': True, 'message': '当前战斗状态不允许移除角色'}), 400

        il = engine._get_initiative()
        target_entry = None
        for e in il:
            char = engine.get_char(e['userId'])
            if char and char.serial and char.serial.upper() == serial:
                target_entry = e
                break

        if not target_entry:
            return jsonify({'error': True, 'message': f'未找到角色: {serial}'}), 404

        uid = target_entry['userId']
        base_uid = target_entry.get('baseUserId', uid)
        char_name = engine.get_char(uid).name if engine.get_char(uid) else serial

        # Remove from map (all occupants matching base_uid)
        mp = engine._get_map()
        for c, occ in list(mp.get('occupants', {}).items()):
            if occ == base_uid or occ == uid:
                del mp['occupants'][c]
        engine._set_map(mp)

        if phase == 'active':
            # Treat as death: remove character + all summons + multi-action entries
            engine._remove_summons_of_owner(base_uid)
        else:
            # Preparation phase: simple removal from initiative
            il = [e for e in il
                  if e['userId'] != uid
                  and e.get('baseUserId', e['userId']) != base_uid]
            engine._set_initiative(il)

        # Remove from player controllers
        if hasattr(engine, '_player_controllers'):
            engine._player_controllers.pop(base_uid, None)
            # Also remove any __act variant entries
            for k in list(engine._player_controllers.keys()):
                if '__act' in str(k) and str(k).split('__act')[0] == base_uid:
                    engine._player_controllers.pop(k, None)

        il_after = engine._get_initiative()
        return jsonify({
            'removed': {'serial': serial, 'name': char_name},
            'map': engine._get_map(),
            'initiative': il_after,
        })


@app.route('/api/pvp/<battle_id>/pr', methods=['POST'])
@_guard_card_settlement
def prepare_ready(battle_id):
    return _service_http_response("prepare_ready", battle_id, None)


@app.route('/api/pvp/<battle_id>/unbind', methods=['POST'])
@_guard_card_settlement
def pvp_unbind(battle_id):
    """Remove a player's control of a character (or all characters) during battle."""
    engine = _battles.get(battle_id)
    if not engine:
        return jsonify({'error': True, 'message': '战斗不存在'}), 404

    data = request.get_json(force=True)
    player_id = data.get('player_id', '')
    serial = data.get('serial', '')
    init_index = data.get('init_index')

    if not player_id:
        return jsonify({'error': True, 'message': '缺少player_id'}), 400

    with _lock:
        if not hasattr(engine, '_player_controllers'):
            engine._player_controllers = {}
        if not hasattr(engine, '_ai_overrides'):
            engine._ai_overrides = {}
        if not hasattr(engine, '_ai_override_state'):
            engine._ai_override_state = {}

        unbound_characters = []

        if serial or init_index is not None:
            # Unbind from a specific character
            il = engine._get_initiative()
            target_uid = None

            if serial:
                for e in il:
                    if e.get('isSummon'):
                        continue
                    char = engine.get_char(e.get('baseUserId', e['userId']))
                    if char and char.serial and char.serial.upper() == serial.upper():
                        target_uid = e['userId']
                        break

            if not target_uid and init_index is not None:
                if 0 < init_index <= len(il):
                    target_uid = il[init_index - 1]['userId']

            if not target_uid:
                return jsonify({'error': True, 'message': f'未找到序号【{serial or init_index}】'}), 404

            base_uid = target_uid.split('__act')[0] if '__act' in str(target_uid) else target_uid
            # .unbind: also remove player from all summons if this was .asfull-bound
            full_ctrls = getattr(engine, '_full_controllers', {})
            if base_uid in full_ctrls and player_id in full_ctrls.get(base_uid, []):
                il = engine._get_initiative()
                for e in il:
                    if e.get('isSummon') and e.get('ownerId') == base_uid:
                        sum_uid = e['userId']
                        if sum_uid in engine._player_controllers:
                            s_list = engine._player_controllers[sum_uid]
                            if player_id in s_list:
                                s_list.remove(player_id)
                                if not s_list:
                                    del engine._player_controllers[sum_uid]
                # Remove from _full_controllers for this owner
                f_list = full_ctrls.get(base_uid, [])
                if player_id in f_list:
                    f_list.remove(player_id)
                    if not f_list:
                        del engine._full_controllers[base_uid]

            if base_uid in engine._player_controllers:
                ctrl_list = engine._player_controllers[base_uid]
                if player_id in ctrl_list:
                    ctrl_list.remove(player_id)
                    if not ctrl_list:
                        del engine._player_controllers[base_uid]
                    char_name = engine.get_char(base_uid).name if engine.get_char(base_uid) else base_uid
                    char_serial = getattr(engine.get_char(base_uid), 'serial', '') if engine.get_char(base_uid) else ''
                    unbound_characters.append({'uid': base_uid, 'name': char_name, 'serial': char_serial})
        else:
            # Unbind from ALL characters
            for base_uid in list(engine._player_controllers.keys()):
                ctrl_list = engine._player_controllers[base_uid]
                if player_id in ctrl_list:
                    ctrl_list.remove(player_id)
                    if not ctrl_list:
                        del engine._player_controllers[base_uid]
                    char = engine.get_char(base_uid)
                    unbound_characters.append({
                        'uid': base_uid,
                        'name': char.name if char else base_uid,
                        'serial': getattr(char, 'serial', '') if char else '',
                    })

        # Get remaining controlled characters for this player
        remaining_characters = []
        for b_uid, player_list in getattr(engine, '_player_controllers', {}).items():
            if player_id in (player_list if isinstance(player_list, list) else []):
                c = engine.get_char(b_uid) if engine.get_char(b_uid) else None
                remaining_characters.append({
                    'uid': b_uid,
                    'name': c.name if c else b_uid,
                    'serial': getattr(c, 'serial', '') if c else '',
                })

        return jsonify({
            'unbound': unbound_characters,
            'remaining': remaining_characters,
            'initiative_text': _initiative_list_text(engine),
            'controlled_characters': _get_player_controlled_characters(engine),
        })


@app.route('/api/pvp/<battle_id>/join', methods=['POST'])
@_guard_card_settlement
def pvp_join(battle_id):
    """Alias for /bind — join a battle by serial or initiative index."""
    return pvp_bind(battle_id)


@app.route('/api/pvp/<battle_id>/setaiact', methods=['POST'])
@_guard_card_settlement
def pvp_setaiact(battle_id):
    """Set AI override strategy for a character or summon (from .setaiact command).
    Works during preparation phase and active phase.
    Supports pre-configuration: targets not yet in battle can still receive overrides.
    Request: { player_id, target_serial, clear: bool, overrides: {main, addi, react} }
    Overrides format: main/addi = [[[action_str, weight|null], ...], ...], react = [[[d|c|b, weight|null], ...]]
    """
    data = request.get_json(force=True)
    player_id = data.get('player_id', '')
    target_serial = data.get('target_serial', '')
    clear = data.get('clear', False)
    overrides = data.get('overrides', {})

    if not player_id or not target_serial:
        return jsonify({'error': True, 'message': '缺少 player_id 或 target_serial'}), 400

    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify({'error': True, 'message': '战斗不存在'}), 404

        il = engine._get_initiative()
        target_name = target_serial

        # ── Helper: find a character by serial, checking initiative first then engine.characters ──
        def _find_char_uid(serial_str):
            """Return (uid, name) for a character with the given serial, or (None, None)."""
            # 1. Try initiative list (active or prep phase)
            for e in il:
                if e.get('isSummon'):
                    continue
                base = e.get('baseUserId', e['userId'])
                c = engine.get_char(base)
                if c and getattr(c, 'serial', '') and c.serial.upper() == serial_str.upper():
                    return base, c.name
            # 2. Fall back to engine.characters (prep phase, or not yet in initiative)
            for uid, c in engine.characters.items():
                if getattr(c, 'serial', '') and c.serial.upper() == serial_str.upper():
                    return uid, c.name
            return None, None

        # ── Helper: check if player controls a given character uid ──
        def _player_controls(uid):
            ctrls = getattr(engine, '_player_controllers', {}).get(uid, [])
            if player_id in ctrls:
                return True
            # Also check full_controllers
            full_ctrls = getattr(engine, '_full_controllers', {}).get(uid, [])
            if player_id in full_ctrls:
                return True
            return False

        # ── Resolve target ──
        is_preconfig = False  # True when target doesn't exist yet in battle
        if '-' in target_serial:
            # Summon: Yx-N format
            parts = target_serial.split('-')
            owner_serial = parts[0].upper()
            try:
                summon_n = int(parts[1])
            except ValueError:
                return jsonify({'error': True, 'message': f'召唤物编号格式错误: {target_serial}'}), 400
            if summon_n < 1:
                return jsonify({'error': True, 'message': '召唤物编号从1开始'}), 400

            # Find the owner
            owner_uid, owner_name = _find_char_uid(owner_serial)
            if not owner_uid:
                # Owner not yet in battle — allow pre-configuration
                owner_uid = None
                is_preconfig = True
                target_name = f"{owner_serial}-{summon_n}（预配置召唤物，角色未加入）"
            else:
                # Find the N-th summon of this owner (if it already exists)
                summon_count = 0
                found = False
                found_name = None
                for e in il:
                    if e.get('isSummon') and e.get('ownerId') == owner_uid:
                        summon_count += 1
                        if summon_count == summon_n:
                            found = True
                            found_name = e.get('name', target_serial)
                            break
                if found:
                    target_name = f"{owner_serial}-{summon_n}（召唤物: {found_name}）"
                else:
                    is_preconfig = True
                    target_name = f"{owner_serial}-{summon_n}（预配置召唤物）"

            target_key = target_serial.upper()
        else:
            # Character: Yx format
            char_uid, char_name = _find_char_uid(target_serial.upper())
            if char_uid:
                target_name = f"{target_serial.upper()}（{char_name}）"
            else:
                # Character not yet added — allow pre-configuration
                is_preconfig = True
                target_name = f"{target_serial.upper()}（预配置，角色未加入）"
            target_key = target_serial.upper()

        # ── Check authorization ──
        # Pre-configuration for summons: if owner exists, must control the owner.
        # Pre-configuration for summons without owner: skip auth check.
        # Pre-configuration for characters: defer auth — player controls unknown char.
        authorized = False
        if '-' not in target_key:
            # Character target
            char_uid_auth, _ = _find_char_uid(target_key)
            if char_uid_auth:
                authorized = _player_controls(char_uid_auth)
            else:
                # Pre-config for unknown character: allow (will be validated when char joins)
                authorized = True
        else:
            # Summon target: check if player controls the owner
            parts_s = target_key.split('-')
            owner_serial_s = parts_s[0]
            owner_uid_auth, _ = _find_char_uid(owner_serial_s)
            if owner_uid_auth:
                authorized = _player_controls(owner_uid_auth)
                # Also check if summon already exists and player directly controls it
                if not authorized:
                    summon_n_auth = int(parts_s[1])
                    sc = 0
                    for e in il:
                        if e.get('isSummon') and e.get('ownerId') == owner_uid_auth:
                            sc += 1
                            if sc == summon_n_auth:
                                if _player_controls(e['userId']):
                                    authorized = True
                                break
            else:
                # Owner not in battle yet — allow pre-configuration
                authorized = True

        if not authorized:
            return jsonify({'error': True, 'message': f'你没有控制 {target_serial} 的权限'}), 403

        # ── Store override ──
        if not hasattr(engine, '_ai_overrides'):
            engine._ai_overrides = {}

        if clear:
            engine._ai_overrides.pop(target_key, None)
            # Also clear execution state
            if hasattr(engine, '_ai_override_state'):
                keys_to_del = [k for k in engine._ai_override_state if k.startswith(target_key)]
                for k in keys_to_del:
                    del engine._ai_override_state[k]

        if overrides and any(overrides.get(k) for k in ('main', 'addi', 'react')):
            # Validate and store
            valid_override = {}
            for sec in ('main', 'addi', 'react'):
                if sec in overrides and overrides[sec]:
                    valid_override[sec] = overrides[sec]
            if valid_override:
                engine._ai_overrides[target_key] = valid_override
            # Reset execution state for this target
            if hasattr(engine, '_ai_override_state'):
                keys_to_del2 = [k for k in engine._ai_override_state if k.startswith(target_key)]
                for k in keys_to_del2:
                    del engine._ai_override_state[k]

    return jsonify({
        'target_name': target_name,
        'target_serial': target_serial.upper(),
        'clear': clear,
        'preconfig': is_preconfig,
        'overrides': overrides,
    })


@app.route('/api/pvp/<battle_id>/settlement', methods=['POST'])
def prepare_card_settlement(battle_id):
    """Separate endpoint so an old backend cannot mistake preparation for deletion."""
    with _lock:
        engine = _battles.get(battle_id)
        if not engine:
            return jsonify(error=True, message='战斗不存在，无法取得最终人物数值'), 404
        prepared = getattr(engine, '_sealdice_settlement', None)
        if not prepared:
            try:
                rows = _card_settlement_values(engine)
            except ValueError as exc:
                return jsonify(error=True, message=str(exc)), 409
            prepared = {'token': str(uuid.uuid4()), 'characters': rows}
            engine._sealdice_settlement = prepared
        return jsonify(status='prepared', protocol=1, battle_id=battle_id, **prepared)


@app.route('/api/pvp/<battle_id>/end', methods=['POST'])
def end_battle(battle_id):
    """Prepare immutable card values, then delete only after writeback acknowledgement.

    Legacy callers without a stage retain their cleanup contract, except that they
    cannot discard a settlement already prepared by SealDice.
    """
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify(error=True, message='请求必须为JSON对象'), 400
    stage = data.get('stage')
    with _lock:
        if stage == 'commit' and _completed_card_settlements.get(data.get('token')) == battle_id:
            return jsonify(status='ok', message='战斗已同步并清理')
        engine = _battles.get(battle_id)
        if stage not in (None, 'commit'):
            return jsonify(error=True, message='未知的战后同步阶段'), 400
        if stage and not engine:
            return jsonify(error=True, message='战斗不存在，未清理人物卡同步记录'), 404
        prepared = getattr(engine, '_sealdice_settlement', None)
        if prepared:
            if stage != 'commit' or data.get('token') != prepared['token']:
                return jsonify(error=True, message='人物卡同步尚未确认，战斗已保留'), 409
        elif stage == 'commit':
            return jsonify(error=True, message='请先获取最终人物数值并完成写回'), 409
        if prepared:
            _completed_card_settlements[prepared['token']] = battle_id
            if len(_completed_card_settlements) > 128:
                _completed_card_settlements.pop(next(iter(_completed_card_settlements)))
        _battles.pop(battle_id, None)
        _pending_reactions.pop(battle_id, None)
    return jsonify({'status': 'ok', 'message': '战斗已清理'})


# ── Image Rendering Endpoint (Feature 7: pictmode) ──
# Ported from logai_server_release.py — standalone, no dependency on logai server.

_PIL_AVAILABLE = False
try:
    from PIL import Image, ImageDraw, ImageFont
    _PIL_AVAILABLE = True
except ImportError:
    pass

_FONT_PATH = None
if _PIL_AVAILABLE:
    _LOCAL_FONTS_DIR = os.path.join(str(SOURCE_ROOT), 'fonts')
    for _fp in ['C:/Windows/Fonts/msyh.ttc', 'C:/Windows/Fonts/simhei.ttf',
                 '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
                 '/System/Library/Fonts/PingFang.ttc',
                 os.path.join(_LOCAL_FONTS_DIR, 'GB2312.ttf')]:
        if os.path.exists(_fp):
            _FONT_PATH = _fp
            break

def _wrap_line_to_width(line, font, max_width):
    """Wrap a single line into multiple lines based on pixel width.
    Handles CJK characters (which can break at any character) and
    ASCII/word-based text (which prefers breaking at spaces).
    Returns a list of wrapped lines."""
    if not line:
        return ['']
    if font.getlength(line) <= max_width:
        return [line]

    result = []
    current = ''
    for ch in line:
        candidate = current + ch
        if font.getlength(candidate) > max_width:
            if current:
                result.append(current)
            current = ch
        else:
            current = candidate
    if current:
        result.append(current)
    return result


def _render_text_to_images(text, width=900, padding=50):
    """Convert plain/markdown text to a single PNG image. Returns list with one base64 string.
    【分页符】 is NOT handled here — splitting is done by sendTurnMessages in JS.
    =================== is rendered as a visual separator line.
    Long lines are automatically wrapped instead of truncated.
    """
    if not _PIL_AVAILABLE or not _FONT_PATH:
        return None
    try:
        font_normal = ImageFont.truetype(_FONT_PATH, 26)
        font_title = ImageFont.truetype(_FONT_PATH, 38)
    except Exception:
        return None

    text = text.replace('\r', '')
    raw_lines = text.split('\n')

    # First pass: wrap long lines
    max_text_width = width - 2 * padding
    wrapped_lines = []
    for line in raw_lines:
        stripped = line.strip()
        # Separator lines pass through unwrapped
        if stripped.startswith('===') and stripped.endswith('===') and len(stripped) >= 3:
            wrapped_lines.append(line)  # keep original (may have leading spaces)
            continue
        if not stripped:
            wrapped_lines.append('')
            continue
        wrapped = _wrap_line_to_width(line, font_normal, max_text_width)
        wrapped_lines.extend(wrapped)

    # Calculate height
    line_height = 34
    total_h = 80 + len(wrapped_lines) * line_height + 60
    total_h = max(total_h, 200)

    img = Image.new('RGB', (width, total_h), (30, 30, 30))
    draw = ImageDraw.Draw(img)

    # Header bar
    draw.rectangle([(0, 0), (width, 60)], fill=(52, 73, 94))
    draw.text((padding, 15), '战斗记录', font=font_title, fill=(255, 255, 255))

    y = 80
    for line in wrapped_lines:
        if not line.strip():
            y += line_height
            continue
        # Handle =================== panel separator → visual line
        stripped = line.strip()
        if stripped.startswith('===') and stripped.endswith('===') and len(stripped) >= 3:
            draw.line([(padding, y + 15), (width - padding, y + 15)], fill=(100, 100, 100), width=2)
            y += 30
            continue
        draw.text((padding, y), line, font=font_normal, fill=(220, 220, 220))
        y += line_height

    buf = BytesIO()
    img.save(buf, 'PNG')
    buf.seek(0)
    import base64
    return [base64.b64encode(buf.getvalue()).decode('ascii')]

from io import BytesIO

@app.route('/api/render', methods=['POST'])
def render_battle_text():
    """Render battle message text to PNG image. Returns base64-encoded images."""
    data = request.get_json(silent=True) or {}
    text = data.get('text', '')
    print(f'[render] 收到渲染请求 text_len={len(text)} PIL={_PIL_AVAILABLE} font={_FONT_PATH}', flush=True)
    if not _PIL_AVAILABLE:
        print('[render] 失败: PIL/Pillow 不可用', flush=True)
        return jsonify({'error': True, 'message': 'PIL/Pillow not available'}), 500
    if not text:
        print('[render] 失败: 文本为空', flush=True)
        return jsonify({'error': True, 'message': 'No text provided'}), 400
    images = _render_text_to_images(text)
    if images is None:
        print('[render] 失败: 字体未找到或渲染异常', flush=True)
        return jsonify({'error': True, 'message': 'Font not found'}), 500
    print(f'[render] 成功: 生成 {len(images)} 张图片 base64_len={sum(len(img) for img in images)}', flush=True)
    return jsonify({'images': images})


@app.route('/api/reload_chardata', methods=['POST'])
def reload_char_data():
    """Manually reload character data from characters_data_pvp.py without restarting the server."""
    try:
        importlib.invalidate_caches()
        importlib.reload(characters_data_pvp)
        # Unified data source; no module redirection.
        # 同步 battle_engine 假模块的 SUMMON_TEMPLATES 引用
        _bem_mod = sys.modules.get('combat.battle_engine')
        if _bem_mod:
            _bem_mod._SUMMON_TEMPLATES = characters_data_pvp.SUMMON_TEMPLATES
        char_count = len(characters_data_pvp.ALL_CHARACTERS) if hasattr(characters_data_pvp, 'ALL_CHARACTERS') else 0
        summon_tmpl_count = len(characters_data_pvp.SUMMON_TEMPLATES) if hasattr(characters_data_pvp, 'SUMMON_TEMPLATES') else 0
        msg = f'角色卡数据已重新加载: {char_count} 个角色, {summon_tmpl_count} 个召唤物模板'
        print(f'[reload] {msg}', flush=True)
        _debug_log(msg)
        return jsonify({'ok': True, 'message': msg, 'characters': char_count, 'summon_templates': summon_tmpl_count})
    except Exception as e:
        err = f'角色卡重载失败: {e}'
        print(f'[reload] {err}', flush=True)
        _debug_log(err)
        return jsonify({'ok': False, 'message': err}), 500


# ═══════════════════════════════════════════════════════════════
#  v1.4.0 NEW: Training & Tournament endpoints
# ═══════════════════════════════════════════════════════════════

import uuid, queue

# ── Training job store ──
_train_jobs: dict = {}

def _do_train(job_id: str):
    """Run one PVP training generation in background thread."""
    try:
        _debug_log(f'[train] Job {job_id}: starting PVP training...')
        from ai.legacy.ai_trainer import QTrainer
        from catalog import characters_data_pvp as _pvp_data
        from combat import battle_engine as _be
        # Ensure PVP summon templates are active in battle_engine
        _be._SUMMON_TEMPLATES = _pvp_data.SUMMON_TEMPLATES

        trainer = QTrainer()
        # Resolve the current canonical enabled roster at training start,
        # including browser saves made after ai_trainer was imported.
        trainer.init_characters()
        trainer.train()
        _debug_log(f'[train] Job {job_id}: training complete')

        from ai.legacy.ai_battle import AIController
        with _lock:
            active_battles = len(_battles)
        if active_battles == 0:
            AIController.Q_SOLO = None
            AIController.Q_TEAM = None
            AIController.Q_SUMMON = None
            AIController.load_q_table()
            _debug_log(f'[train] Job {job_id}: Q-table reloaded')
            _train_jobs[job_id] = {'status': 'completed', 'message': '训练完成！Q表已自动重载。'}
        else:
            _train_jobs[job_id] = {'status': 'completed', 'message': '训练完成！检测到活跃战斗，Q表将在下次战斗创建时自动加载。'}
    except Exception as e:
        import traceback
        _debug_log(f'[train] Job {job_id}: FAILED - {e}')
        _train_jobs[job_id] = {'status': 'failed', 'message': f'训练失败: {e}'}


@app.route('/api/train/start', methods=['POST'])
def api_train_start():
    """Start a PVP AI training session in background thread."""
    data = request.get_json(silent=True) or {}
    job_id = str(uuid.uuid4())[:8]
    _train_jobs[job_id] = {'status': 'running', 'message': '训练已启动，预计需数分钟...'}
    thread = threading.Thread(target=_do_train, args=(job_id,), daemon=True)
    thread.start()
    _debug_log(f'[train] Job {job_id}: started')
    return jsonify({'ok': True, 'job_id': job_id, 'message': '训练已启动'})


@app.route('/api/train/<job_id>/status', methods=['GET'])
def api_train_status(job_id):
    """Poll training job status."""
    job = _train_jobs.get(job_id)
    if not job:
        return jsonify({'error': True, 'message': '训练任务未找到'}), 404
    return jsonify({
        'job_id': job_id,
        'status': job.get('status', 'unknown'),
        'message': job.get('message', ''),
    })


# ── Tournament job store ──
_jour_jobs: dict = {}

def _do_jour(job_id: str, enabled_modes: list, worker_limit=None):
    """Run AI tournament in background, capturing output with phase tags."""
    if _jour_jobs[job_id]['status'] == 'stopped':
        return
    try:
        _debug_log(f'[jour] Job {job_id}: starting tournament modes={enabled_modes}')

        from ai.legacy.ai_battle import Tournament, battle_log as orig_battle_log

        current_phase = ['prelim']

        def check_stopped(*_):
            if _jour_jobs.get(job_id, {}).get('status') == 'stopped':
                raise KeyboardInterrupt()

        def wrapped_battle_log(level, msg):
            check_stopped()
            phase = current_phase[0]
            s = str(msg)
            # Standings: "预赛结束 — XvX 积分排名"
            if '预赛结束' in s and '积分排名' in s:
                current_phase[0] = 'standings'
            # Bracket: "XvX 淘汰赛抽签"
            elif '淘汰赛抽签' in s:
                current_phase[0] = 'bracket'
            # SF+ detailed
            elif '半决赛' in s:
                current_phase[0] = 'sf_detail'
            elif '决赛' in s or '铜牌赛' in s:
                current_phase[0] = 'sf_detail'
            # KO result: "G1: ..." or "晋级" with Bo/→
            elif '晋级' in s and ('Bo' in s or '→' in s):
                current_phase[0] = 'ko_result'
            # Final
            elif '冠军:' in s or '最终排名' in s or '角色胜率' in s:
                current_phase[0] = 'final'

            _jour_jobs[job_id].setdefault('entries', []).append({
                'type': 'log', 'phase': phase, 'msg': s
            })
            orig_battle_log(level, msg)

        from ai.legacy import ai_battle
        ai_battle.battle_log = wrapped_battle_log

        try:
            tournament = Tournament(enabled_modes=enabled_modes)
            tournament.init_characters()
            tournament.run_phases(write_results_flag=True, progress=check_stopped, worker_limit=worker_limit)
        finally:
            ai_battle.battle_log = orig_battle_log

        result_path = str(runtime_file('result.txt', 'results'))
        bracket_path = str(runtime_file('bracket_info.txt', 'results'))
        results = {}
        if os.path.exists(result_path):
            with open(result_path, 'r', encoding='utf-8') as f:
                results['result'] = f.read()
        if os.path.exists(bracket_path):
            with open(bracket_path, 'r', encoding='utf-8') as f:
                results['bracket'] = f.read()

        check_stopped()
        _jour_jobs[job_id]['status'] = 'completed'
        _jour_jobs[job_id]['results'] = results
        _jour_jobs[job_id].setdefault('entries', []).append({
            'type': 'done', 'phase': 'final', 'msg': '锦标赛完成'
        })
        _debug_log(f'[jour] Job {job_id}: completed')

    except KeyboardInterrupt:
        _debug_log(f'[jour] Job {job_id}: stopped by user')
        _jour_jobs[job_id]['status'] = 'stopped'
        _jour_jobs[job_id].setdefault('entries', []).append({
            'type': 'done', 'phase': 'stopped', 'msg': '锦标赛已停止'
        })
    except Exception as e:
        import traceback
        _debug_log(f'[jour] Job {job_id}: FAILED - {e}')
        _jour_jobs[job_id]['status'] = 'failed'
        _jour_jobs[job_id].setdefault('entries', []).append({
            'type': 'error', 'phase': 'error', 'msg': str(e)
        })


@app.route('/api/jour/start', methods=['POST'])
def api_jour_start():
    """Start an AI tournament in background thread."""
    data = request.get_json(silent=True) or {}
    mode = data.get('mode', 'all')
    mode_map = {'1': ['1v1'], '2': ['2v2'], '3': ['3v3'], 'all': ['1v1', '2v2', '3v3']}
    enabled_modes = mode_map.get(mode, ['1v1', '2v2', '3v3'])
    job_id = str(uuid.uuid4())[:8]
    _jour_jobs[job_id] = {'status': 'running', 'entries': [], 'results': None}
    queue = app.extensions.get('combat_ui', {}).get('simulation_queue')
    if queue is None:
        threading.Thread(target=_do_jour, args=(job_id, enabled_modes), daemon=True).start()
    else:
        queue.submit(('jour', job_id), _do_jour, job_id, enabled_modes, queue.workers)
    mode_label = {'1': '1v1', '2': '2v2', '3': '3v3', 'all': '1v1+2v2+3v3'}.get(mode, 'all')
    _debug_log(f'[jour] Job {job_id}: started mode={mode_label}')
    return jsonify({'ok': True, 'job_id': job_id, 'message': f'已提交锦标赛 ({mode_label})'})


@app.route('/api/jour/<job_id>/poll', methods=['GET'])
def api_jour_poll(job_id):
    """Poll tournament output entries (consumes them)."""
    job = _jour_jobs.get(job_id)
    if not job:
        return jsonify({'error': True, 'message': '锦标赛任务未找到'}), 404
    entries = list(job.get('entries', []))
    job['entries'] = []
    return jsonify({
        'job_id': job_id,
        'status': job.get('status', 'unknown'),
        'entries': entries,
    })


@app.route('/api/jour/<job_id>/results', methods=['GET'])
def api_jour_results(job_id):
    """Get final tournament results."""
    job = _jour_jobs.get(job_id)
    if not job:
        return jsonify({'error': True, 'message': '锦标赛任务未找到'}), 404
    return jsonify({
        'job_id': job_id,
        'status': job.get('status', 'unknown'),
        'results': job.get('results', {}),
    })


@app.route('/api/jour/<job_id>/stop', methods=['POST'])
def api_jour_stop(job_id):
    """Stop a running tournament."""
    job = _jour_jobs.get(job_id)
    if not job:
        return jsonify({'error': True, 'message': '锦标赛任务未找到'}), 404
    if job.get('status') != 'running':
        return jsonify({'error': True, 'message': '锦标赛任务未在运行中'}), 400
    job['status'] = 'stopped'
    queue = app.extensions.get('combat_ui', {}).get('simulation_queue')
    if queue is not None:
        queue.cancel(('jour', job_id))
    job.setdefault('entries', []).append({
        'type': 'done', 'phase': 'stopped', 'msg': '锦标赛已手动停止'
    })
    _debug_log(f'[jour] Job {job_id}: stopped by user')
    return jsonify({'ok': True, 'message': '锦标赛已停止'})


# ═══════════════════════════════════════════════════════════════
#  v1.4.0: /api/sim — 快速战斗模拟
# ═══════════════════════════════════════════════════════════════

@app.route('/api/sim', methods=['POST'])
def api_sim():
    """Run a pinned CLI in a child process; never mutate process stdout."""
    from pathlib import Path
    from api.legacy_api import run_simulation
    from simulation.ui_simulation_queue import SimulationQueue
    queue = app.extensions.get('combat_ui', {}).get('simulation_queue')
    if queue is None:
        queue = app.extensions.setdefault('legacy_simulation_queue', SimulationQueue())
    try:
        payload, status = run_simulation(request.get_json(silent=True) or {}, queue, SOURCE_ROOT)
    except ValueError as exc:
        return jsonify(error=True, message=str(exc)), 400
    return jsonify(payload), status


from api.legacy_api import register_plugin_auth
register_plugin_auth(app)


# Browser UI is registered against this module's live engine namespace. The
# same registration also works when this file is inlined by merge_backend.py.
try:
    from web.ui_server import register_ui
except ModuleNotFoundError as ui_import_error:
    # Keep legacy deployments usable when only backend sources are copied.
    if ui_import_error.name != 'ui_server':
        raise
else:
    register_ui(app, globals())

# ── Main ──
if __name__ == '__main__':
    import logging
    # Log Flask app errors to console so we can see tracebacks
    app_logger = logging.getLogger('flask.app')
    app_logger.setLevel(logging.ERROR)
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter('%(asctime)s [%(levelname)s] %(message)s'))
    app_logger.addHandler(handler)
    # Suppress noisy Werkzeug access logs (keep error logs)
    logging.getLogger('werkzeug').setLevel(logging.ERROR)
    # ── 启动时立即重加载角色卡数据（确保最新） ──
    try:
        importlib.invalidate_caches()
        importlib.reload(characters_data_pvp)
        # Unified data source; no module redirection.
        _bem_mod_init = sys.modules.get('combat.battle_engine')
        if _bem_mod_init:
            _bem_mod_init._SUMMON_TEMPLATES = characters_data_pvp.SUMMON_TEMPLATES
        char_count_init = len(characters_data_pvp.ALL_CHARACTERS) if hasattr(characters_data_pvp, 'ALL_CHARACTERS') else 0
        sum_tmpl_init = len(characters_data_pvp.SUMMON_TEMPLATES) if hasattr(characters_data_pvp, 'SUMMON_TEMPLATES') else 0
        print(f'[reload] 启动时角色卡数据已加载: {char_count_init} 个角色, {sum_tmpl_init} 个召唤物模板')
    except Exception as e:
        print(f'[reload] 启动时角色卡加载失败: {e}')

    # ── Periodic character data reload (every 5 minutes) ──
    def _reload_char_data_periodically():
        while True:
            time.sleep(300)  # 5 minutes
            try:
                importlib.invalidate_caches()
                importlib.reload(characters_data_pvp)
                # Unified data source; no module redirection.
                _bem_mod = sys.modules.get('combat.battle_engine')
                if _bem_mod:
                    _bem_mod._SUMMON_TEMPLATES = characters_data_pvp.SUMMON_TEMPLATES
                char_count = len(characters_data_pvp.ALL_CHARACTERS) if hasattr(characters_data_pvp, 'ALL_CHARACTERS') else 0
                print(f'[reload] 角色卡数据已重新加载 ({char_count} 个角色)')
            except Exception as e:
                print(f'[reload] 角色卡重载失败: {e}')

    reload_thread = threading.Thread(target=_reload_char_data_periodically, daemon=True)
    reload_thread.start()

    print('Starting autocombat PvP battle server on http://0.0.0.0:8889')
    print(f'[render] PIL可用={_PIL_AVAILABLE} 字体路径={_FONT_PATH} ({"就绪" if _PIL_AVAILABLE and _FONT_PATH else "未就绪，图片渲染将不可用"})')
    # Log loaded character data
    char_count = len(characters_data_pvp.ALL_CHARACTERS) if hasattr(characters_data_pvp, 'ALL_CHARACTERS') else 0
    summon_tmpl_count = len(characters_data_pvp.SUMMON_TEMPLATES) if hasattr(characters_data_pvp, 'SUMMON_TEMPLATES') else 0
    char_names = [c.get('name', c.get('serial', '?')) for c in characters_data_pvp.ALL_CHARACTERS] if hasattr(characters_data_pvp, 'ALL_CHARACTERS') else []
    print(f'[chardata] 已加载 {char_count} 个角色: {", ".join(char_names)}')
    print(f'[chardata] 已加载 {summon_tmpl_count} 个召唤物模板')
    import atexit, signal
    _sync_flushed = False
    def _flush_db_sync_on_shutdown():
        global _sync_flushed
        if _sync_flushed:
            return
        _sync_flushed = True
        db_sync = (app.extensions.get('combat_ui') or {}).get('db_sync')
        if db_sync is not None:
            try:
                db_sync.flush_and_stop(timeout=5.0)
            except Exception as exc:
                print(f'[db_sync] shutdown flush error: {exc}', file=sys.stderr)
    atexit.register(_flush_db_sync_on_shutdown)
    def _handle_shutdown_signal(signum, _frame):
        _flush_db_sync_on_shutdown()
        raise SystemExit(0)
    for _sig_name in ('SIGTERM', 'SIGINT'):
        _sig = getattr(signal, _sig_name, None)
        if _sig is not None:
            try:
                signal.signal(_sig, _handle_shutdown_signal)
            except (OSError, ValueError):
                pass
    try:
        app.run(host='0.0.0.0', port=8889, debug=False, threaded=True)
    finally:
        _flush_db_sync_on_shutdown()
