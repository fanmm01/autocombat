#!/usr/bin/env python3
"""Generate `backend/data/<username>_demo_pack.json` using real engines.

The generated JSON bundle is packaged with `backend/` (including Docker / CloudRun builds)
and auto-loaded non-destructively on first backend reload by `demo_pack_loader.py`.
"""

import argparse
import json
import logging
import os
import random
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / 'backend'
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _advance_autochess(
    *,
    match_id,
    mode,
    ruleset,
    arena_preset,
    seed,
    target_round,
    username,
    ranked_tier='diamond',
    player_count=None,
    keep_pending_augment=False,
):
    from autochess.autochess_ai import run_commander_prep
    from autochess.autochess_match import AutoChessMatch

    kwargs = dict(
        match_id=match_id,
        mode=mode,
        ruleset=ruleset,
        arena_preset=arena_preset,
        seed=seed,
        player_name=username,
        ranked_tier=ranked_tier,
    )
    if mode == 'lobby4' and player_count is not None:
        kwargs['player_count'] = player_count
    match = AutoChessMatch(**kwargs)
    pid = match.player_id
    match.commanders[pid]['account_id'] = username.lower()

    for _ in range(target_round - 1):
        if match.phase == 'finished':
            break
        if match.commanders[pid]['hp'] < 46:
            match.commanders[pid]['hp'] = 58
        if match.commanders[pid]['gold'] < 12:
            match.commanders[pid]['gold'] += 10
        run_commander_prep(match, pid)
        if match.commanders[pid].get('pending_augments'):
            match.pick_augment(pid, match.commanders[pid]['pending_augments'][0]['id'])
        match.start_combat(auto_pick_pending=True)
        match.resolve_combat()
        if match.phase == 'finished':
            break
        match.next_round()

    if match.phase == 'prep':
        if match.commanders[pid]['hp'] < 48:
            match.commanders[pid]['hp'] = 56
        if not keep_pending_augment:
            if match.commanders[pid].get('pending_augments'):
                match.pick_augment(pid, match.commanders[pid]['pending_augments'][0]['id'])
            match.commanders[pid]['gold'] = max(match.commanders[pid]['gold'], 28)
        else:
            match.commanders[pid]['gold'] = max(match.commanders[pid]['gold'], 20)

    now = time.time()
    return {
        'id': match.id,
        'owner': f'acc:{username.lower()}',
        'mode': match.mode,
        'player_count': int(getattr(match, 'player_count', len(match.commanders)) or 4),
        'ruleset': match.ruleset,
        'ranked_tier': getattr(match, 'ranked_tier', None) if match.mode == 'ranked' else None,
        'arena_preset': match.arena_preset,
        'round_num': match.round_num,
        'phase': match.phase,
        'hp': match.commanders[pid]['hp'],
        'created_at': now,
        'updated_at': now,
        'stats_recorded': False,
        'state': match.to_dict(),
    }


def _build_classic_free_doc(username):
    acc_id = username.lower()
    return {
        'id': f'demo_{acc_id}_classic_3v3',
        'account_id': acc_id,
        'sandbox': True,
        'started': False,
        'switched': False,
        'participated': False,
        'side': 'Y',
        'reward_side': None,
        'registered_side': 'Y',
        'policies': {},
        'result': None,
        'coins_earned': 0,
        'params': {
            'team_a': ['Y6', 'Y7', 'Y14'],
            'team_b': ['Y2', 'Y10', 'Y12'],
            'seed': 20261202,
            'local': True,
            'map_size': '12x12',
            'name': '演示 · 经典 3v3 自由对战',
        },
    }


def _build_classic_melee_doc(username):
    from combat.melee_rules import melee_team_ids, melee_team_meta

    acc_id = username.lower()
    picks = {'Y': ['Y14'], 'X': ['Y6'], 'Z': ['Y12'], 'W': ['Y16'], 'V': ['Y1']}
    teams_spec = []
    for idx, tid in enumerate(melee_team_ids(5)):
        meta = melee_team_meta(tid, idx)
        teams_spec.append({
            'id': tid,
            'name': meta['name'],
            'serials': picks[tid],
            'owner_name': username if tid == 'Y' else 'AI',
            'is_ai': tid != 'Y',
        })
    return {
        'id': f'demo_{acc_id}_melee_5t',
        'kind': 'solo',
        'local': True,
        'account_id': acc_id,
        'team_count': 5,
        'team_size': 1,
        'sandbox': True,
        'started': False,
        'policies': {},
        'result': None,
        'rewards': {},
        'participants': {
            acc_id: {
                'account_id': acc_id,
                'sid': '',
                'name': username,
                'team': 'Y',
                'participated': False,
                'ai_auto': False,
            }
        },
        'params': {
            'teams': teams_spec,
            'seed': 20261205,
            'map_size': '14x14',
            'name': '演示 · 经典 5 队多队混战',
        },
    }


def _build_playoff_tournament_and_replays(username):
    from ai.legacy import ai_battle as ab
    from catalog import characters_data as cd
    from config.combat_settings import season_statuses, settings_scope, snapshot as settings_snapshot
    from simulation import tournament_playoffs as playoffs
    from web.ui_tournaments import bracket

    acc_id = username.lower()
    cfg = settings_snapshot()
    roster_serials = ['Y1', 'Y2', 'Y3', 'Y4', 'Y6', 'Y7', 'Y8', 'Y9', 'Y10', 'Y11', 'Y14', 'Y16']
    valid = {c['serial'] for c in cd.ALL_CHARACTERS}
    teams = [[s] for s in roster_serials if s in valid]
    for c in cd.ALL_CHARACTERS:
        if len(teams) >= 12:
            break
        if [c['serial']] not in teams:
            teams.append([c['serial']])

    seed = 20261202
    rng = random.Random(seed)
    playoff_cfg = playoffs.validate_config(
        {'format': 'playin12', 'draw': 'weighted', 'display': 'graph', 'reset_final': False, 'round_bo': {}}
    )
    with settings_scope(cfg):
        t_eng = ab.Tournament(enabled_modes=['1v1'], settings=cfg, rng=rng)
        pool = t_eng._build_rr_pool('1v1', teams, [cfg['DEFAULT_MAP_SIZE']], '1v1', 1)
        schedule = [dict(a=p[4], b=p[5], map_size=p[1], seed=rng.randrange(2**31)) for p in pool]
        statuses = season_statuses(sorted(valid), cfg['SEASON_AVG_STATUS'], rng=rng)

    tid = f'demo_{acc_id}_playoff_1v1'
    standings_rows = [dict(id=i, team=team, points=0, wins=0, battles=0) for i, team in enumerate(teams)]
    results = []
    replays = []
    last_replay = None

    os.environ['AUTOCOMBAT_NO_FILE_LOG'] = '1'
    with settings_scope(cfg):
        runner = ab.Tournament(enabled_modes=['1v1'], settings=cfg)
        runner.init_characters()
        runner.char_season_status = statuses
        runner._parallel_prelim = True
        for idx, m in enumerate(schedule):
            random.seed(m['seed'])
            capture = idx >= len(schedule) - 6
            replay_lines = []

            class _RoundLog(logging.Handler):
                def emit(self, record):
                    line = record.getMessage()
                    if re.match(r'^\s*第\d+回合 Y: ', line):
                        replay_lines.append(line)

            handler = _RoundLog() if capture else None
            if handler:
                ab.logger.addHandler(handler)
            try:
                _, _, _, res = runner.battle(
                    teams[m['a']],
                    teams[m['b']],
                    m['map_size'],
                    display_level=ab.DisplayLevel.ROUND if capture else ab.DisplayLevel.WINLOSS,
                    delay=0,
                    max_rounds=min(25, int(cfg.get('MAX_ROUNDS_PRELIM', 30))),
                )
            finally:
                if handler:
                    ab.logger.removeHandler(handler)
            winner_idx = m['a'] if res['winner'] == 'Y' else m['b']
            loser_idx = m['b'] if res['winner'] == 'Y' else m['a']
            wp, lp = ab.Tournament._calc_points(None, res)
            for t_idx, pts, won in ((winner_idx, wp, 1), (loser_idx, lp, 0)):
                row = standings_rows[t_idx]
                row['points'] += pts
                row['wins'] += won
                row['battles'] += 1

            record = dict(match=m, result=res, manual=False)
            if replay_lines:
                replay_id = f'demo_{acc_id}_rep_{idx:03d}'
                replays.append({
                    'id': replay_id,
                    'tournament_id': tid,
                    'series': None,
                    'game': idx + 1,
                    'match': m,
                    'lines': replay_lines,
                    'logs': [],
                })
                record.update(replay_id=replay_id, replay_rounds=len(replay_lines))
                last_replay = dict(id=replay_id, series=None, game=idx + 1)
            results.append(record)

    t_doc = {
        'id': tid,
        'owner': f'acc:{acc_id}',
        'format': '1v1',
        'seed': seed,
        'char_season': statuses,
        'teams': teams,
        'schedule': schedule,
        'completed': len(schedule),
        'series': [],
        'phase': 'playoffs',
        'status': 'paused',
        'current': None,
        'revision': 2,
        'requests': [],
        'logs': [],
        'results': results,
        'last_replay': last_replay,
        'speed': cfg['ROOM_DEFAULT_SPEED'],
        'settings': cfg,
        'standings': standings_rows,
        'playoff': playoff_cfg,
        'classic': {
            'account_id': acc_id,
            'player_team': 0,
            'sandbox': True,
            'claimed': False,
            'pending_result': None,
            'participated_games': 0,
            'manual_games': 0,
            'reward_coins': 0,
        },
    }
    t_doc['series'] = bracket(t_doc)
    return t_doc, replays


def build_pack(username: str, out_path: Path):
    acc_id = username.lower()
    records = []

    print(f'[1/5] 生成 {username} 常态 8 人排位 R8 热存档（双柱要塞盘）...')
    records.append({
        'kind': 'autochess_match',
        'body': _advance_autochess(
            match_id=f'ac_demo_{acc_id}_ranked_r8',
            mode='ranked',
            ruleset='standard',
            arena_preset='autochess_citadel',
            seed=20261202,
            target_round=8,
            username=username,
            ranked_tier='diamond',
            keep_pending_augment=False,
        ),
    })

    print(f'[2/5] 生成 {username} 觉醒 8 人演习 R5 热存档（半变身规则）...')
    records.append({
        'kind': 'autochess_match',
        'body': _advance_autochess(
            match_id=f'ac_demo_{acc_id}_halfhs_r5',
            mode='lobby4',
            ruleset='half_hs',
            arena_preset='autochess_standard',
            seed=20261205,
            target_round=5,
            username=username,
            player_count=8,
            keep_pending_augment=False,
        ),
    })

    print(f'[3/5] 生成 {username} 星界试炼 12 关 R4 热存档（含星序祝福 3 选 1 弹窗）...')
    records.append({
        'kind': 'autochess_match',
        'body': _advance_autochess(
            match_id=f'ac_demo_{acc_id}_pve12_r4',
            mode='pve12',
            ruleset='standard',
            arena_preset='autochess_standard',
            seed=20261204,
            target_round=4,
            username=username,
            keep_pending_augment=True,
        ),
    })

    print(f'[4/5] 生成 {username} 经典自由对战 3v3 与 5 队多队混战热存档...')
    records.append({'kind': 'classic_match', 'body': _build_classic_free_doc(username)})
    records.append({'kind': 'classic_melee', 'body': _build_classic_melee_doc(username)})

    print(f'[5/5] 生成 {username} 12 队季后赛就绪锦标赛与逐回合回放...')
    t_doc, replays = _build_playoff_tournament_and_replays(username)
    records.append({'kind': 'tournament', 'body': t_doc})
    for rep in replays:
        records.append({'kind': 'tournament_replay', 'body': rep})

    pack = {
        'pack_id': f'{acc_id}_demo_pack_v1',
        'generated_at': time.strftime('%Y-%m-%d %H:%M:%S'),
        'account': {
            'username': username,
            'display_name': username,
            'initial_password': f'{username.capitalize()}Demo2026!',
            'min_coins': 1800,
            'ensure_unlocked': ['Y1', 'Y2', 'Y6', 'Y7', 'Y14'],
            'ranked_floor': {
                'total_lp': 1840,
                'peak_lp': 1905,
                'silver_floor': True,
                'win_streak': 3,
                'shield_cards': 2,
                'games': 34,
                'top4': 24,
                'wins': 14,
                'placement_sum': 94,
            },
            'ranked_half_hs_floor': {
                'total_lp': 1420,
                'peak_lp': 1485,
                'silver_floor': True,
                'win_streak': 2,
                'shield_cards': 1,
                'games': 22,
                'top4': 15,
                'wins': 8,
                'placement_sum': 65,
            },
        },
        'records': records,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(pack, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'\n[完成] 演示包已写入: {out_path} ({out_path.stat().st_size:,} bytes, {len(records)} 条记录)')


def main():
    parser = argparse.ArgumentParser(description='生成托管后端重载自载入演示存档包')
    parser.add_argument('--username', default='fmm02', help='目标演示账号用户名（默认 fmm02）')
    parser.add_argument('--output', default=str(BACKEND / 'data' / 'fmm02_demo_pack.json'), help='输出 JSON 路径')
    args = parser.parse_args()
    build_pack(args.username, Path(args.output))


if __name__ == '__main__':
    main()
