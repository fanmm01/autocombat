"""Versioned AI configuration, observations and committed battle actions.

This module deliberately has no engine imports: the same contracts are used by
the server, simulation, search and offline learners (and the merged backend).
"""

from infrastructure.project_paths import model_path

from infrastructure.project_paths import SOURCE_ROOT, PROJECT_ROOT

import copy
import hashlib
import json
import math
import random
import re
from functools import lru_cache
from pathlib import Path
from dataclasses import asdict, dataclass, field

AI_VERSION = 'decision-v2'
TIER_STRENGTH = dict(bronze=10, silver=25, gold=40, platinum=60, diamond=80, king=100)
SHARED_TACTICS = dict(suboptimal_prob=0.0, terrain_scale=1.0, focus_scale=1.0, skill_scale=1.0)


def engine_fingerprint():
    from config.combat_settings import snapshot

    root = SOURCE_ROOT
    from infrastructure.source_manifest import backend_sources

    paths = backend_sources(root) + [
        model_path(root, name)
        for name in ('ai_weights.json', 'ai_weights_autochess.json')
        if model_path(root, name).exists()
    ]
    signature = tuple(
        (str(p), p.stat().st_mtime_ns, p.stat().st_size)
        for p in paths
        if p.name != 'autocombat_backend.py'
    )
    settings = {
        key: value
        for key, value in snapshot().items()
        if (
            key.startswith(('AI_', 'SEASON_', 'MAX_ROUNDS_', 'AUTO_REACTION_'))
            and key
            not in (
                'AI_SERVER_HOST',
                'AI_SERVER_PORT',
                'AI_COMBAT_POLICY',
                'AI_SEARCH_MS',
                'AI_MODEL_PATH',
            )
        )
        or key in ('DEFAULT_RESTIM_MODE', 'ALLOW_FAILED_REACTION', 'BATTLE_MAX_STEPS')
    }
    return hashlib.sha256(
        json.dumps([_engine_fingerprint(signature), settings], sort_keys=True).encode()
    ).hexdigest()


@lru_cache(maxsize=2)
def _engine_fingerprint(signature):
    hashes = {
        Path(name).relative_to(SOURCE_ROOT).as_posix(): hashlib.sha256(
            Path(name).read_bytes()
        ).hexdigest()
        for name, _, _ in signature
    }
    return hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()


def calibration_policy_fingerprint(config=None, mode='ranked', arena_preset='autochess_standard'):
    """Bind a measured curve to decisions, budgets and actual network contents."""
    config = normalize_ai_config(config)
    context = {
        key: config[key]
        for key in (
            'combat_policy',
            'commander_policy',
            'style',
            'search_ms',
            'search_nodes',
            'commander_ms',
        )
    }
    context.update(mode=mode, arena_preset=arena_preset)
    for key in ('search_ms', 'commander_ms'):
        context[key] = float(context[key])
    for kind in ('combat', 'commander'):
        if config[kind + '_policy'] == 'network-v2':
            path = config[kind + '_model_path'] or config['model_path']
            if not path:
                raise ValueError('网络难度标定必须提供模型路径')
            context[kind + '_model_sha256'] = hashlib.sha256(Path(path).read_bytes()).hexdigest()
    return hashlib.sha256(json.dumps(context, sort_keys=True).encode()).hexdigest()


def calibrated_strength(
    path, ruleset, requested, config=None, mode='ranked', arena_preset='autochess_standard'
):
    if not path:
        return requested
    calibration = json.loads(Path(path).read_text(encoding='utf-8'))
    if (
        calibration.get('version') != AI_VERSION
        or calibration.get('engine_fingerprint') != engine_fingerprint()
    ):
        raise ValueError('难度标定版本与当前引擎不匹配')
    curve = calibration.get('rulesets', {}).get(ruleset, {})
    if curve.get('status') != 'validated':
        raise ValueError('难度曲线尚未通过独立评测')
    if calibration.get('policy_fingerprint') != calibration_policy_fingerprint(
        config, mode, arena_preset
    ):
        raise ValueError('难度标定与当前策略、模型、计算预算或对局环境不匹配')
    anchors = curve.get('anchors')
    if (
        not isinstance(anchors, list)
        or len(anchors) < 2
        or any(
            not isinstance(a, dict)
            or isinstance(a.get('strength'), bool)
            or not isinstance(a.get('strength'), (int, float))
            or not math.isfinite(a['strength'])
            or not 0 <= a['strength'] <= 100
            or isinstance(a.get('rating'), bool)
            or not isinstance(a.get('rating'), (int, float))
            or not math.isfinite(a['rating'])
            for a in anchors
        )
    ):
        raise ValueError('难度标定锚点必须包含有效强度与有限评分')
    if any(
        anchors[i]['rating'] >= anchors[i + 1]['rating']
        or anchors[i]['strength'] >= anchors[i + 1]['strength']
        for i in range(len(anchors) - 1)
    ):
        raise ValueError('难度标定锚点必须严格递增')
    target = anchors[0]['rating'] + requested / 100 * (anchors[-1]['rating'] - anchors[0]['rating'])
    return min(anchors, key=lambda a: abs(a['rating'] - target))['strength']


def normalize_ai_config(raw=None):
    raw = {} if raw is None else raw
    if not isinstance(raw, dict):
        raise ValueError('ai_config 必须是对象')
    allowed = {
        'combat_policy',
        'commander_policy',
        'strength',
        'style',
        'search_ms',
        'search_nodes',
        'commander_ms',
        'model_path',
        'combat_model_path',
        'commander_model_path',
        'calibration_path',
    }
    if set(raw) - allowed:
        raise ValueError('未知 AI 配置字段: ' + ', '.join(sorted(set(raw) - allowed)))
    result = dict(
        combat_policy='heuristic-v2',
        commander_policy='planner-v2',
        strength=None,
        style='balanced',
        search_ms=20.0,
        search_nodes=0,
        commander_ms=200.0,
        model_path='',
        combat_model_path='',
        commander_model_path='',
        calibration_path='',
    )
    result.update(raw)
    if result['combat_policy'] not in ('legacy', 'heuristic-v2', 'search-v2', 'network-v2'):
        raise ValueError('未知角色 AI 策略')
    if result['commander_policy'] not in ('legacy', 'planner-v2', 'network-v2'):
        raise ValueError('未知运营 AI 策略')
    if result['style'] not in ('balanced', 'econ', 'reroll', 'fast_lv'):
        raise ValueError('未知运营 AI 风格')
    for key, lo, hi in (
        ('strength', 0, 100),
        ('search_ms', 0, 1000),
        ('search_nodes', 0, 512),
        ('commander_ms', 0, 5000),
    ):
        value = result[key]
        if key == 'strength' and value is None:
            continue
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
            or not lo <= value <= hi
        ):
            raise ValueError(f'{key} 必须在 {lo}–{hi} 之间')
        if key == 'search_nodes' and type(value) is not int:
            raise ValueError('search_nodes 必须为整数')
    for key in ('model_path', 'combat_model_path', 'commander_model_path', 'calibration_path'):
        if not isinstance(result[key], str):
            raise ValueError(f'{key} 必须是路径字符串')
    return result


def policy_seed(observation, salt=''):
    """Stable independent randomness; never read the live environment RNG."""
    payload = json.dumps(
        [AI_VERSION, salt, observation], sort_keys=True, ensure_ascii=False, separators=(',', ':')
    )
    return int.from_bytes(hashlib.sha256(payload.encode()).digest()[:8], 'big')


def sync_decision_context(engine, uid):
    state = engine._get_state() or {}
    rnd = state.get('round', 1)
    if hasattr(engine, '_ai_movement_round') and engine._ai_movement_round != rnd:
        engine._moved_this_turn = set()
    engine._ai_movement_round = rnd
    marker = (rnd, state.get('activeIndex'), engine._resolve_uid(uid))
    if hasattr(engine, '_ai_context_marker') and engine._ai_context_marker != marker:
        engine._ai_failed_commands = set()
    engine._ai_context_marker = marker


@dataclass(frozen=True)
class BattleAction:
    command: str
    target_id: str | None = None
    skill_id: str | None = None
    slot: str = '主动'
    coord: str | None = None
    params: dict = field(default_factory=dict)

    @classmethod
    def from_command(cls, engine, uid, command, target_id=None):
        from config.classic_play import item_action_slot
        match = re.fullmatch(r'\.(a )?s(\d+)(?:\s+(.*))?', command)
        skill_id = None
        if match and int(match[2]):
            spell = next((s for s in engine.load_spells(uid) if s['index'] == int(match[2])), None)
            skill_id = spell.get('skill_id') if spell else None
        params = (
            dict(token.split('=', 1) for token in (match[3] or '').split() if '=' in token)
            if match
            else {}
        )
        return cls(
            command,
            target_id,
            skill_id,
            item_action_slot(engine) if command.startswith(('.a eat', '.a give')) else ('附加' if command.startswith('.a ') else '主动'),
            command[5:] if command.startswith('.a m ') else None,
            params,
        )

    def to_dict(self):
        return asdict(self)


@dataclass
class Decision:
    action: BattleAction
    score: float = 0.0
    reason: str = ''
    candidates: int = 0
    simulations: int = 0
    elapsed_ms: float = 0.0
    policy: str = AI_VERSION

    def to_dict(self):
        return asdict(self)


def battle_observation(engine, uid):
    """Public battle facts only. In particular, RNG states are never included."""
    me = engine._resolve_uid(uid)
    rows = []
    for entry in engine._battle_unit_entries():
        target = entry['userId']
        char = engine.get_char(target)
        hp = engine._get_combat_hp(target) or 0
        attrs = {}
        if char:
            attrs = {
                key: char.get_attr(key, 0) or 0
                for key in ('体力上限', '魔力', '魔力上限', '闪避', '护甲', 'MOV')
            }
        rows.append(
            dict(
                uid=target,
                serial=getattr(char, 'serial', ''),
                team=entry.get('team'),
                coord=entry.get('coord'),
                hp=hp,
                summon=bool(entry.get('isSummon')),
                attrs=attrs,
                effects=copy.deepcopy(engine._get_active_buffs(target)),
            )
        )
    char = engine.get_char(me)
    spells = char.spells or engine.load_spells(me) if char else []
    return dict(
        version=AI_VERSION,
        actor=me,
        team=engine._battle_team_of(me),
        mode='autochess' if engine.autochess_mode else 'classic',
        ruleset=getattr(engine, '_ai_ruleset', 'standard'),
        round=(engine._get_state() or {}).get('round', 1),
        actions=dict(engine._get_my_actions(me)),
        units=rows,
        spells=[
            dict(
                id=s.get('skill_id'),
                index=s['index'],
                name=s['name'],
                cooldown=engine._get_cooldown(me, s['index']),
            )
            for s in spells
        ],
    )


def fork_for_simulation(engine, seed):
    """Copy battle state, replacing *all* future random sources and human hooks."""
    clone = copy.deepcopy(engine)
    # PvP's subclass suspends attacks for human input. Offline forks must use
    # the identical full combat resolver with automatic simulated reactions.
    if hasattr(clone, 'resolve_reaction'):
        from combat.battle_engine import FullBattleEngine

        clone.__class__ = FullBattleEngine
    clone._rng = random.Random(int(seed))
    clone._tactics_rng = random.Random(int(seed) ^ 0xA17E)
    clone._ai_simulating = True
    clone._ai_failed_commands = set()
    clone._pending_battle_events = []
    clone._player_controllers = {}
    clone._human_player_ids = set()
    clone._ai_config = dict(getattr(clone, '_ai_config', {}), combat_policy='heuristic-v2')
    return clone


def execute_battle_action(engine, uid, action, *, charge=False):
    """Single engine adapter. Rejections never charge; successful actions charge once."""
    if charge:
        state = engine._get_state() or {}
        initiative = engine._get_initiative()
        active = (
            initiative[state.get('activeIndex', 0) % len(initiative)]['userId']
            if initiative
            else None
        )
        if (
            state.get('phase') != 'active'
            or not active
            or engine._resolve_uid(active) != engine._resolve_uid(uid)
        ):
            from combat.battle_engine import ActionExecutionResult

            return ActionExecutionResult('当前不是该角色的行动', False, 'not_actor', action.slot)
    if action.command == '.i end':
        engine._end_turn(uid)
        return None
    command = action.command
    if action.coord and command.startswith('.a m '):
        command = '.a m ' + action.coord
    if action.skill_id:
        spell = next(
            (s for s in engine.load_spells(uid) if s.get('skill_id') == action.skill_id), None
        )
        if spell is None:
            from combat.battle_engine import ActionExecutionResult

            return ActionExecutionResult('技能已失效', False, 'stale_skill', action.slot)
        command = re.sub(r'^(\.(?:a )?s)\d+', lambda m: m[1] + str(spell['index']), command)
    command_head = re.match(r'^\.(?:a )?s\d+', command)
    if action.params and command_head:
        command = (
            command_head[0]
            + ' '
            + ' '.join(f'{key}={value}' for key, value in action.params.items())
        )
    if action.target_id:
        engine._set_autochess_pending_target(uid, action.target_id)
    try:
        result = engine._execute_ai_command(uid, command)
    finally:
        # Never let a rejected action leak its target to a subsequent action.
        engine._autochess_pending_target = None
    if charge and getattr(result, 'committed', True):
        engine._consume_action(uid, result.slot)
        if command.startswith('.a m '):
            engine._moved_this_turn = getattr(engine, '_moved_this_turn', set()) | {
                engine._resolve_uid(uid)
            }
    return result


def step(engine, uid, action):
    return execute_battle_action(engine, uid, action, charge=True)


def action_from_key(engine, uid, key):
    """Resolve a legacy Q action once, preserving its selected target."""
    from ai.legacy.ai_trainer import (
        parse_action,
        select_target_by_strategy,
        select_teammate_by_strategy,
    )

    base, strategy = parse_action(key)
    target = None
    if base == 'BASIC_ATTACK':
        target = select_target_by_strategy(engine, uid, strategy, engine._enemy_target_entries(uid))
        cmd = '.s0'
    elif base == 'MOVE_TOWARD':
        coord = engine._next_move_coord(uid)
        cmd = f'.a m {coord or ""}'
    elif base in ('EAT_CAKE', 'GIVE_CAKE'):
        target = uid
        if base == 'GIVE_CAKE':
            allies = [
                e
                for e in engine._battle_unit_entries()
                if e.get('team') == engine._battle_team_of(uid)
                and engine._resolve_uid(e['userId']) != engine._resolve_uid(uid)
                and not e.get('isSummon')
                and ((engine._get_combat_hp(e['userId']) or 0) > 0 or engine._is_dying(e['userId']))
            ]
            target = select_teammate_by_strategy(engine, uid, strategy, allies) if allies else None
        cmd = f'.a {"eat" if base == "EAT_CAKE" else "give"} {target}' if target else '.i end'
    elif base.startswith('SKILL_'):
        from ai.legacy.ai_trainer import action_slot_for

        sn = int(base.split('_')[1])
        spell = next((s for s in engine.load_spells(uid) if s['index'] == sn), None)
        if not spell:
            return BattleAction('.i end')
        prefix = '.a s' if action_slot_for(engine, uid, key) == '附加' else '.s'
        options = engine._y17_ai_options(uid, spell) if engine._is_y17(uid) else {}
        if base.endswith('_THROW'):
            options = dict(options, mode='throw')
        effects = spell.get('effects', [])
        offensive = any(
            e.get('type') == 1 or (e.get('type') == 4 and str(e.get('客体')) in ('5', '124'))
            for e in effects
        )
        if offensive:
            target = select_target_by_strategy(
                engine, uid, strategy, engine._enemy_target_entries(uid)
            )
        if options.get('target'):
            target = options['target']
        args = ' '.join(f'{k}={v}' for k, v in options.items())
        cmd = f'{prefix}{sn} {args}'.strip()
    elif base == 'END_TURN':
        cmd = '.i end'
    else:
        cmd = '.invalid'
    return BattleAction.from_command(engine, uid, cmd, target)
