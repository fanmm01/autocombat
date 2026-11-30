"""Headless full-rule environments shared by evaluation, demonstrations and PPO."""

import copy
import random

from ai.ai_policy import BattleAction, battle_observation, step
from ai.v2.ai_combat import choose_combat_action, combat_features, legal_actions
from ai.v2.commander_planner import (
    PrepContext,
    commander_observation,
    choose_commander_action,
    execute_prep_action,
    finish_prep,
)


class CombatEnvironment:
    def __init__(
        self,
        domain='autochess',
        ruleset='standard',
        opponent='heuristic-v2',
        size=3,
        preset='autochess_standard',
        stars=1,
        side='Y',
        opponent_model='',
        candidate_policy='heuristic-v2',
    ):
        self.domain, self.ruleset, self.opponent = domain, ruleset, opponent
        self.size, self.preset, self.stars, self.side = size, preset, stars, side
        self.opponent_model = opponent_model
        self.candidate_policy = candidate_policy

    def reset(self, seed):
        from ai.legacy.ai_battle import AIController, BattleEngine
        from autochess.autochess_catalog import CHAR_DATA_BY_SERIAL
        from autochess.autochess_match import AutoChessMatch
        from catalog.characters_data import load_character_to_engine

        rng = random.Random(seed)
        if self.domain == 'classic' and self.opponent == 'legacy':
            AIController.load_q_table()
        serials = rng.sample(sorted(CHAR_DATA_BY_SERIAL), self.size * 2)
        self.serials = serials
        if self.domain == 'autochess':
            match = AutoChessMatch(
                seed=seed, ruleset=self.ruleset, ai_config={'commander_policy': 'legacy'}
            )
            left = dict(
                units=[
                    dict(serial=s, star=self.stars, stance='balanced') for s in serials[: self.size]
                ],
                augments=[],
            )
            right = dict(
                units=[
                    dict(serial=s, star=self.stars, stance='balanced') for s in serials[self.size :]
                ],
                augments=[],
            )
            self.engine = match._build_battle_engine(left, right, self.preset, seed)
        else:
            self.engine = BattleEngine(display_level=0, quiet=True, delay=0, max_rounds=22)
            self.engine._rng = random.Random(seed)
            groups = [[], []]
            for idx, serial in enumerate(serials):
                uid = ('Y_' if idx < self.size else 'X_') + serial
                load_character_to_engine(
                    self.engine, copy.deepcopy(CHAR_DATA_BY_SERIAL[serial]), uid
                )
                self.engine.process_command(uid, '.hs')
                groups[idx >= self.size].append(uid)
            self.engine._rng = random.Random(seed)
            self.engine.setup_battle(*groups, map_size='10x10')
        self.engine._ai_config = {
            'combat_policy': self.opponent,
            'search_ms': 20,
            'model_path': self.opponent_model,
        }
        self.engine._combat_team_policies = {
            self.side: self.candidate_policy,
            'X' if self.side == 'Y' else 'Y': self.opponent,
        }
        self.controllers = {
            uid: AIController(uid, {'serial': char.serial}, self.engine._battle_team_of(uid))
            for uid, char in self.engine.characters.items()
        }
        self.steps, self.failures = 0, 0
        self.done, self.truncated = False, False
        self.latencies = []
        self._advance()
        return self.observe()

    def _active(self):
        state = self.engine._get_state() or {}
        entries = self.engine._get_initiative()
        if state.get('phase') != 'active' or not entries:
            return None
        return entries[state.get('activeIndex', 0) % len(entries)]

    def _advance(self):
        from autochess.autochess_match import AutoChessMatch

        while True:
            entry = self._active()
            state = self.engine._get_state() or {}
            if getattr(self.engine, '_battle_result', None) or entry is None:
                self.done = True
                return
            if state.get('round', 1) > self.engine.max_rounds:
                if self.domain == 'classic':
                    self.engine._battle_result = self.engine._timeout_verdict()
                else:
                    self.engine._battle_result = AutoChessMatch._extract_bout_outcome(
                        None, self.engine
                    )
                self.done = True
                return
            if self.steps >= 1800:
                self.done, self.truncated = True, True
                return
            uid = entry['userId']
            if (self.engine._get_combat_hp(uid) or 0) <= 0 or entry.get('_suppressed'):
                self.engine._end_turn(uid)
                self.steps += 1
                continue
            if entry.get('isSummon'):
                AutoChessMatch._advance_summon_turn(None, self.engine, uid, state.get('round', 1))
                self.steps += 1
                continue
            if self.engine._get_my_actions(uid).get('主动', 0) <= 0:
                self.engine._end_turn(uid)
                self.steps += 1
                continue
            if entry.get('team') == self.side:
                self.uid = uid
                return
            self.engine._ai_failed_commands = set()
            config = dict(self.engine._ai_config, combat_policy=self.opponent)
            if self.opponent == 'legacy' and self.domain == 'classic':
                self.engine._ai_config = config
                command = self.controllers[self.engine._resolve_uid(uid)].decide_action(
                    self.engine, uid
                )
                target = (getattr(self.engine, '_autochess_pending_target', None) or {}).get(
                    'target'
                )
                action = BattleAction.from_command(self.engine, uid, command, target)
            elif self.opponent == 'legacy':
                from ai.legacy.ai_tactics import _decide_tactical_heuristic

                command, _ = _decide_tactical_heuristic(self.engine, uid)
                target = (getattr(self.engine, '_autochess_pending_target', None) or {}).get(
                    'target'
                )
                action = BattleAction.from_command(self.engine, uid, command, target)
            else:
                action = choose_combat_action(self.engine, uid, config).action
            result = step(self.engine, uid, action)
            self.steps += 1
            if result is not None and not getattr(result, 'committed', True):
                self.engine._end_turn(uid)

    def observe(self):
        if self.done:
            return None
        self.engine._ai_config = dict(self.engine._ai_config, combat_policy='heuristic-v2')
        self.rows = legal_actions(self.engine, self.uid)
        return dict(
            domain=self.domain,
            observation=battle_observation(self.engine, self.uid),
            actions=[action.to_dict() for _, action, _ in self.rows],
            features=[
                combat_features(self.engine, self.uid, action, score)
                for score, action, _ in self.rows
            ],
            teacher=0,
        )

    def transition(self, index):
        action = self.rows[index][1]
        result = step(self.engine, self.uid, action)
        self.steps += 1
        if result is not None and not getattr(result, 'committed', True):
            self.failures += 1
            self.engine._ai_failed_commands.add(action.command)
            if len(self.engine._ai_failed_commands) >= 5:
                self.engine._end_turn(self.uid)
        else:
            self.engine._ai_failed_commands.clear()
        self._advance()
        winner = (getattr(self.engine, '_battle_result', None) or {}).get('winner')
        reward = (1.0 if winner == self.side else -1.0 if winner else 0.0) if self.done else 0.0
        return (
            self.observe(),
            reward,
            self.done,
            dict(
                truncated=self.truncated,
                winner=winner,
                failures=self.failures,
                timeout=bool((getattr(self.engine, '_battle_result', None) or {}).get('timeout')),
            ),
        )


class CommanderEnvironment:
    """One learning seat, full shared pool and actual multiplayer settlement."""

    def __init__(
        self,
        ruleset='standard',
        mode='ranked',
        strength=100,
        seat='P1',
        opponent='planner-v2',
        opponent_model='',
    ):
        self.ruleset, self.mode, self.strength, self.seat = ruleset, mode, strength, seat
        self.opponent, self.opponent_model = opponent, opponent_model

    def reset(self, seed):
        from autochess.autochess_match import AutoChessMatch

        self.match = AutoChessMatch(
            mode=self.mode,
            ruleset=self.ruleset,
            seed=seed,
            ai_config={
                'strength': self.strength,
                'commander_policy': self.opponent,
                'commander_ms': 0,
                'model_path': self.opponent_model,
            },
        )
        self.match._ai_full_table = True
        self.match._ai_capture_replay = False
        self.match.player_id = self.seat
        for cid, cmd in self.match.commanders.items():
            cmd['is_human'] = cid == self.seat
        self.prep_context = None
        self.total_steps = 0
        self.done = self.truncated = False
        self.failures = 0
        return self.observe()

    def observe(self):
        if self.done:
            return None
        cmd = self.match.commanders[self.seat]
        if cmd.get('pending_augments'):
            from autochess.autochess_ai import pick_augment_for_commander
            from ai.ai_policy import policy_seed

            observation = commander_observation(self.match, self.seat)
            selected = pick_augment_for_commander(
                cmd, cmd['pending_augments'], random.Random(policy_seed(observation, 'augment'))
            )
            self.match.pick_augment(self.seat, selected)
        self.observation = commander_observation(self.match, self.seat)
        if self.prep_context is None:
            self.prep_context = PrepContext.start(self.observation)
        decision = choose_commander_action(
            self.observation, dict(strength=100), context=self.prep_context
        )
        self.rows = decision['rows']
        return dict(
            domain='commander',
            observation=self.observation,
            actions=[row['action'] for row in self.rows],
            features=[row['features'] for row in self.rows],
            teacher=0,
        )

    def transition(self, index):
        action = tuple(self.rows[index]['action'])
        self.total_steps += 1
        if not execute_prep_action(self.match, self.seat, action, self.prep_context):
            self.failures += 1
        if self.prep_context.termination:
            finish_prep(self.match, self.seat, self.strength)
            ok, message = self.match.resolve_combat()
            if not ok:
                if getattr(self.match, '_ai_combat_truncated', False):
                    self.done = self.truncated = True
                    return (
                        None,
                        0.0,
                        True,
                        dict(
                            placement=None,
                            truncated=True,
                            rounds=self.match.round_num,
                            failures=self.failures,
                        ),
                    )
                raise RuntimeError(message)
            own = self.match.commanders[self.seat]
            self.done = self.match.phase == 'finished' or own.get('eliminated', False)
            if not self.done:
                self.match.next_round()
                self.prep_context = None
            if self.match.round_num > 40:
                self.done = self.truncated = True
        place = self.match.commanders[self.seat].get('placement')
        count = len(self.match.commanders)
        reward = (count - place) / (count - 1) if self.done and place else 0.0
        return (
            self.observe(),
            reward,
            self.done,
            dict(
                placement=place,
                truncated=self.truncated,
                rounds=self.match.round_num,
                failures=self.failures,
            ),
        )
