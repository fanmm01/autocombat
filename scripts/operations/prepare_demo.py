#!/usr/bin/env python3
"""Isolated Web presentation demo environment seeder, server launcher, and live warmer.

All runtime artifacts live under `.tmpwork/demo-prep/runtime/` (git-ignored),
so existing `.ui-runtime/`, `minigame/dist/`, and `project.config.json` are never touched.
"""

import argparse
import copy
import hashlib
import http.cookiejar
import json
import os
import random
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / 'backend'
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

DEMO_BASE = ROOT / '.tmpwork' / 'demo-prep'
DEFAULT_RUNTIME_DIR = DEMO_BASE / 'runtime'
SESSION_SHEET_PATH = DEMO_BASE / 'DEMO_SESSION.md'

DEMO_USERNAME = 'demo_presenter'
DEMO_DISPLAY_NAME = '星序演示官'
DEFAULT_DEMO_PASSWORD = os.environ.get('AUTOCOMBAT_DEMO_PASSWORD', 'StarDemo2026!')

LEADERBOARD_RIVALS = [
    ('rival_king_1', '星穹统帅·绯月', 2460, 2280, 28, 19, 4, 3),
    ('rival_king_2', '苍蓝咏者·霜语', 2290, 2050, 22, 14, 3, 2),
    ('rival_dia_1', '绯红契约·零露', 1960, 1740, 18, 11, 2, 1),
    ('rival_plat_1', '流光战术师·清岚', 1520, 1310, 14, 9, 1, 1),
    ('rival_gold_1', '月影棋手·知夏', 980, 860, 9, 6, 1, 0),
    ('rival_silv_1', '星辉见习·初晴', 480, 410, 5, 3, 0, 0),
]


def _build_ranked_profile(total_lp, wins, top4, streak, shields, coins):
    from autochess.autochess_ranked import normalize_ranked_profile

    games = max(top4 + 2, int(top4 * 1.45))
    return normalize_ranked_profile(
        {
            'total_lp': int(total_lp),
            'peak_lp': int(total_lp + 65),
            'silver_floor': bool(total_lp >= 300),
            'win_streak': int(streak),
            'shield_cards': int(shields),
            'coins': int(coins),
            'games': games,
            'top4': int(top4),
            'wins': int(wins),
            'placement_sum': int(wins * 1 + max(0, top4 - wins) * 3 + max(0, games - top4) * 6),
            'last_settlement': None,
        }
    )


def _upsert_demo_accounts(store, password):
    os.environ['AUTOCOMBAT_PRIMARY_ADMIN_USERNAME'] = DEMO_USERNAME
    os.environ['AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD'] = password
    from accounts.autochess_auth import (
        ALL_PERMISSIONS,
        AutoChessAuthService,
        KIND_ACCOUNT,
        ROLE_SUPER_ADMIN,
        ROLE_USER,
    )
    from accounts.classic_progression import ClassicProgression, set_balance
    from catalog import characters_data as cd

    auth = AutoChessAuthService(store)
    existing = store.get(KIND_ACCOUNT, DEMO_USERNAME.lower())
    if existing is None:
        acc_pub, _ = auth.register(DEMO_USERNAME, password, display_name=DEMO_DISPLAY_NAME)
        acc_id = acc_pub['id']
    else:
        acc_id = existing['id']

    rec = store.get(KIND_ACCOUNT, acc_id)
    rec['display_name'] = DEMO_DISPLAY_NAME
    rec['role'] = ROLE_SUPER_ADMIN
    rec['permissions'] = list(ALL_PERMISSIONS)
    rec['ranked'] = _build_ranked_profile(
        total_lp=1840, wins=14, top4=24, streak=3, shields=2, coins=1800
    )
    rec['ranked_half_hs'] = _build_ranked_profile(
        total_lp=1420, wins=8, top4=15, streak=2, shields=1, coins=1800
    )
    set_balance(rec, 1800)

    enabled_serials = [c['serial'] for c in cd.ALL_CHARACTERS]
    prog = ClassicProgression(auth, lambda: set(enabled_serials))
    prog.ensure(rec)
    # Ensure Y6, Y7, Y14 are unlocked for live classic demo while keeping some characters locked for unlock demo.
    unlocked = list(rec['classic_roster']['unlocked'])
    for serial in ('Y6', 'Y7', 'Y14', 'Y1', 'Y2'):
        if serial in enabled_serials and serial not in unlocked:
            unlocked.append(serial)
    # Keep Y12 / Y15 / Y16 locked if possible so presenter can showcase coin unlock live.
    for keep_locked in ('Y12', 'Y15', 'Y16'):
        if keep_locked in unlocked and keep_locked not in rec['classic_roster']['starters']:
            unlocked.remove(keep_locked)
    rec['classic_roster']['unlocked'] = unlocked
    rec['stats'] = {'pve_wins': 6, 'pvp_wins': 9, 'games_played': 39}
    store.put(KIND_ACCOUNT, rec)

    # Mark auth_bootstrap complete so start_ui doesn't block waiting for bootstrap credentials.
    store.put(
        'auth_bootstrap',
        {
            'id': 'primary_admin',
            'completed': True,
            'username': DEMO_USERNAME,
            'account_id': acc_id,
            'updated_at': time.time(),
        },
    )

    for uname, dname, lp_std, lp_hhs, top4, wins, shields, streak in LEADERBOARD_RIVALS:
        r_existing = store.get(KIND_ACCOUNT, uname.lower())
        if r_existing is None:
            r_pub, _ = auth.register(uname, 'RivalPass2026!', display_name=dname)
            rid = r_pub['id']
        else:
            rid = r_existing['id']
        r_rec = store.get(KIND_ACCOUNT, rid)
        r_rec['display_name'] = dname
        r_rec['role'] = ROLE_USER
        r_rec['permissions'] = []
        r_rec['ranked'] = _build_ranked_profile(lp_std, wins, top4, streak, shields, 600)
        r_rec['ranked_half_hs'] = _build_ranked_profile(
            lp_hhs, max(1, wins - 2), max(2, top4 - 3), max(0, streak - 1), max(0, shields - 1), 600
        )
        set_balance(r_rec, 600)
        store.put(KIND_ACCOUNT, r_rec)

    return acc_id


def _advance_autochess_match(
    *,
    match_id,
    mode,
    ruleset,
    arena_preset,
    seed,
    target_round,
    player_name,
    account_id,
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
        player_name=player_name,
        ranked_tier=ranked_tier,
    )
    if mode == 'lobby4' and player_count is not None:
        kwargs['player_count'] = player_count
    match = AutoChessMatch(**kwargs)
    pid = match.player_id
    match.commanders[pid]['account_id'] = account_id

    for _ in range(target_round - 1):
        if match.phase == 'finished':
            break
        # Keep player healthy during demo seeding so the hot save never starts eliminated.
        if match.commanders[pid]['hp'] < 45:
            match.commanders[pid]['hp'] = 58
        if match.commanders[pid]['gold'] < 12:
            match.commanders[pid]['gold'] += 10
        run_commander_prep(match, pid)
        if match.commanders[pid].get('pending_augments'):
            first_aug = match.commanders[pid]['pending_augments'][0]['id']
            match.pick_augment(pid, first_aug)
        match.start_combat(auto_pick_pending=True)
        match.resolve_combat()
        if match.phase == 'finished':
            break
        match.next_round()

    # Final polish on the landing prep round.
    if match.phase == 'prep':
        if match.commanders[pid]['hp'] < 48:
            match.commanders[pid]['hp'] = 56
        if not keep_pending_augment:
            if match.commanders[pid].get('pending_augments'):
                match.pick_augment(pid, match.commanders[pid]['pending_augments'][0]['id'])
            # Top up gold so presenter has room to buy/reroll/level-up live.
            match.commanders[pid]['gold'] = max(match.commanders[pid]['gold'], 28)
        else:
            match.commanders[pid]['gold'] = max(match.commanders[pid]['gold'], 20)
    return match


def _save_autochess_record(store, match, owner):
    now = time.time()
    doc = {
        'id': match.id,
        'owner': owner,
        'mode': match.mode,
        'player_count': int(getattr(match, 'player_count', len(match.commanders)) or 4),
        'ruleset': match.ruleset,
        'ranked_tier': getattr(match, 'ranked_tier', None) if match.mode == 'ranked' else None,
        'arena_preset': match.arena_preset,
        'round_num': match.round_num,
        'phase': match.phase,
        'hp': match.commanders[match.player_id]['hp'],
        'created_at': now,
        'updated_at': now,
        'stats_recorded': False,
        'state': match.to_dict(),
    }
    store.put('autochess_match', doc)
    return doc


def _seed_autochess_saves(store, account_id):
    owner = f'acc:{account_id}'
    saved = []

    print('  [1/3] 推进常态 8 人排位热存档至第 8 回合（双柱要塞盘）...')
    m_ranked = _advance_autochess_match(
        match_id='ac_demo_ranked_r8',
        mode='ranked',
        ruleset='standard',
        arena_preset='autochess_citadel',
        seed=20261202,
        target_round=8,
        player_name=DEMO_DISPLAY_NAME,
        account_id=account_id,
        ranked_tier='diamond',
        keep_pending_augment=False,
    )
    saved.append(_save_autochess_record(store, m_ranked, owner))

    print('  [2/3] 推进觉醒 8 人演习热存档至第 5 回合（半变身规则）...')
    m_half = _advance_autochess_match(
        match_id='ac_demo_halfhs_r5',
        mode='lobby4',
        ruleset='half_hs',
        arena_preset='autochess_standard',
        seed=20261205,
        target_round=5,
        player_name=DEMO_DISPLAY_NAME,
        account_id=account_id,
        player_count=8,
        keep_pending_augment=False,
    )
    saved.append(_save_autochess_record(store, m_half, owner))

    print('  [3/3] 推进 12 关星界试炼热存档至第 4 回合（保留星序祝福 3 选 1 弹窗）...')
    m_pve = _advance_autochess_match(
        match_id='ac_demo_pve12_r4',
        mode='pve12',
        ruleset='standard',
        arena_preset='autochess_standard',
        seed=20261204,
        target_round=4,
        player_name=DEMO_DISPLAY_NAME,
        account_id=account_id,
        keep_pending_augment=True,
    )
    saved.append(_save_autochess_record(store, m_pve, owner))

    return saved


def _seed_playoff_tournament(store, runtime_dir, account_id):
    """Create a real 12-team 1v1 tournament owned by demo_presenter, simulate regular season cleanly, and pause at playoffs."""
    from ai.legacy import ai_battle as ab
    from catalog import characters_data as cd
    from config.combat_settings import season_statuses, settings_scope, snapshot as settings_snapshot
    from simulation import tournament_playoffs as playoffs
    from web.ui_tournaments import bracket

    print('  [锦标赛] 生成 12 队 1v1 赛事并快速推进常规赛至季后赛赛图...')
    cfg = settings_snapshot()
    # Compact 12-team 1v1 roster for crisp bracket & fast authentic regular-season replays.
    roster_serials = ['Y1', 'Y2', 'Y3', 'Y4', 'Y6', 'Y7', 'Y8', 'Y9', 'Y10', 'Y11', 'Y14', 'Y16']
    valid = {c['serial'] for c in cd.ALL_CHARACTERS}
    teams = [[s] for s in roster_serials if s in valid]
    if len(teams) < 12:
        for c in cd.ALL_CHARACTERS:
            if [c['serial']] not in teams and len(teams) < 12:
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

    tid = 'demo_playoff_1v1'

    # Simulate regular season quickly using real engine for 100% authentic standings + replays.
    import logging
    import re

    standings_rows = [dict(id=i, team=team, points=0, wins=0, battles=0) for i, team in enumerate(teams)]
    results = []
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
                replay_id = f'demo_rep_{idx:03d}'
                store.put(
                    'tournament_replay',
                    dict(
                        id=replay_id,
                        tournament_id=tid,
                        series=None,
                        game=idx + 1,
                        match=m,
                        lines=replay_lines,
                        logs=[],
                    ),
                )
                record.update(replay_id=replay_id, replay_rounds=len(replay_lines))
                last_replay = dict(id=replay_id, series=None, game=idx + 1)
            results.append(record)

    t_doc = dict(
        id=tid,
        owner=f'acc:{account_id}',
        format='1v1',
        seed=seed,
        char_season=statuses,
        teams=teams,
        schedule=schedule,
        completed=len(schedule),
        series=[],
        phase='playoffs',
        status='paused',
        current=None,
        revision=2,
        requests=[],
        logs=[],
        results=results,
        last_replay=last_replay,
        speed=cfg['ROOM_DEFAULT_SPEED'],
        settings=cfg,
        standings=standings_rows,
        playoff=playoff_cfg,
        # Bind classic ownership to demo_presenter so ANY logged-in browser session can watch/advance!
        classic=dict(
            account_id=account_id,
            player_team=0,
            sandbox=True,
            claimed=False,
            pending_result=None,
            participated_games=0,
            manual_games=0,
            reward_coins=0,
        ),
    )
    t_doc['series'] = bracket(t_doc)
    store.put('tournament', t_doc)
    return t_doc


def _seed_story_demo(store, runtime_dir):
    from catalog import characters_data as cd
    from story.story_workspace import Workspaces

    demo_dir = ROOT / 'story-projects' / 'demo'
    if not demo_dir.is_dir():
        return None
    serials = {c['serial'] for c in cd.ALL_CHARACTERS}
    ws_mgr = Workspaces(runtime_dir, store, serials)
    ws = ws_mgr.open_workspace(str(demo_dir))
    if not store.get('story_project', 'astral-demo'):
        ws_mgr.publish_version(ws)
    fuzhe_dir = ROOT / 'story-projects' / 'fuzhe'
    if fuzhe_dir.is_dir() and (fuzhe_dir / 'story.project.json').is_file():
        ws_mgr.open_workspace(str(fuzhe_dir))
    return ws


def seed_all(runtime_dir: Path, password: str, reset: bool = False):
    from infrastructure.ui_store import Store

    if reset and runtime_dir.exists():
        shutil.rmtree(runtime_dir)
    runtime_dir.mkdir(parents=True, exist_ok=True)
    db_path = runtime_dir / 'browser.sqlite3'
    store = Store(db_path)

    print(f'[预置] 初始化隔离演示库：{db_path}')
    account_id = _upsert_demo_accounts(store, password)
    ac_saves = _seed_autochess_saves(store, account_id)
    tournament = _seed_playoff_tournament(store, runtime_dir, account_id)
    story_ws = _seed_story_demo(store, runtime_dir)

    print('[预置] 隔离数据库预置完成！')
    return {
        'account_id': account_id,
        'autochess_saves': ac_saves,
        'tournament_id': tournament['id'] if tournament else None,
        'story_workspace': story_ws['id'] if story_ws else None,
    }


def _port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(('127.0.0.1', port)) == 0


class _DemoHttpClient:
    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip('/')
        self.origin = base_url.split('/api/')[0]
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self.auth_token = ''

    def request(self, method: str, path: str, payload=None):
        url = self.base_url + path
        data = None
        headers = {'Origin': self.origin, 'Accept': 'application/json'}
        if self.auth_token:
            headers['Authorization'] = f'Bearer {self.auth_token}'
        if payload is not None:
            data = json.dumps(payload).encode('utf-8')
            headers['Content-Type'] = 'application/json'
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with self.opener.open(req, timeout=20) as resp:
                raw = resp.read().decode('utf-8')
                return resp.status, json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode('utf-8', errors='replace')
            raise RuntimeError(f'{method} {path} -> HTTP {exc.code}: {raw[:300]}') from exc


def warmup_live_server(port: int, password: str):
    base_api = f'http://127.0.0.1:{port}/api/ui'
    client = _DemoHttpClient(base_api)

    # 1. Session & Login
    _, sess = client.request('POST', '/session', {'name': DEMO_DISPLAY_NAME})
    _, auth = client.request(
        'POST',
        '/autochess/auth/login',
        {'username': DEMO_USERNAME, 'password': password},
    )
    client.auth_token = auth.get('auth_token', '')

    # 2. Warm up a live Classic 3v3 room owned by demo_presenter (accessible via classic rejoin from any logged-in tab!)
    _, classic_room = client.request(
        'POST',
        '/classic/matches',
        {
            'team_size': 3,
            'team_a': ['Y6', 'Y7', 'Y14'],
            'team_b': ['Y2', 'Y10', 'Y12'],
            'sandbox': True,
            'map_size': '12x12',
            'seed': 20261202,
            'request_id': f'demo-classic-3v3-{int(time.time())}',
        },
    )
    classic_code = classic_room['code']
    classic_mid = (classic_room.get('classic') or {}).get('id') or classic_code

    # Start the classic battle with all Y-side units under manual control!
    y_uids = [
        u['uid']
        for u in (classic_room.get('snapshot') or {}).get('units') or []
        if u.get('team') == 'Y' and not u.get('summon')
    ]
    _, started = client.request(
        'POST',
        f'/rooms/{classic_code}/control',
        {'op': 'start', 'side': 'Y', 'units': y_uids, 'revision': classic_room['revision']},
    )
    # Give background AI runner a brief moment if an X-side unit acts first so it settles on Y's manual turn.
    time.sleep(0.8)
    _, room_state = client.request('GET', f'/rooms/{classic_code}')

    # 3. Warm up a Classic 5-Team Melee solo save (persisted in SQLite too!)
    _, melee_room = client.request(
        'POST',
        '/classic/melee/solo',
        {
            'team_count': 5,
            'team_size': 1,
            'sandbox': True,
            'teams': {'Y': ['Y14'], 'X': ['Y6'], 'Z': ['Y12'], 'W': ['Y16'], 'V': ['Y1']},
            'request_id': f'demo-melee-5t-{int(time.time())}',
        },
    )
    melee_mid = (melee_room.get('classic_melee') or {}).get('id') or melee_room.get('code', '')

    # 4. Warm up an AutoChess multiplayer room for invite-code demo
    _, ac_room_resp = client.request(
        'POST',
        '/autochess/rooms',
        {
            'name': '星序汇报演示开黑房',
            'arena_preset': 'autochess_standard',
            'max_players': 4,
            'fill_bots': True,
            'prep_duration': 45,
        },
    )
    ac_room_code = ac_room_resp['room']['code']

    # 5. Touch story projects endpoint so astral-demo is published and verified.
    _, story_projects = client.request('GET', '/story/projects')
    _, story_ws = client.request('GET', '/story/workspaces')
    _, lb = client.request('GET', '/autochess/ranked/leaderboard?ruleset=standard')
    _, tournaments = client.request('GET', '/tournaments')
    _, ac_matches = client.request('GET', '/autochess/matches')

    return {
        'base_ui': f'http://127.0.0.1:{port}/ui',
        'classic_room_code': classic_code,
        'classic_match_id': classic_mid,
        'melee_match_id': melee_mid,
        'autochess_room_code': ac_room_code,
        'autochess_match_count': len(ac_matches.get('matches') or []),
        'leaderboard_count': len(lb.get('entries') or []),
        'tournament_count': len(tournaments.get('tournaments') or []),
        'story_project_count': len(story_projects.get('projects') or []),
        'story_workspace_count': len(story_ws.get('workspaces') or []),
    }


def write_session_sheet(port: int, password: str, runtime_dir: Path, warm: dict):
    base = warm['base_ui']
    content = f"""# 星序战术平台 · 汇报演示速查单（隔离环境）

> 生成时间：{time.strftime('%Y-%m-%d %H:%M:%S')}  
> 隔离运行目录：`{runtime_dir}`（未改动 `.ui-runtime/`、`minigame/dist/` 与 `project.config.json`）

## 1. 演示账号（网页端登录一次即可全通）

- **用户名**：`{DEMO_USERNAME}`（显示名：`{DEMO_DISPLAY_NAME}`）
- **密码**：`{password}`
- **身份权限**：`super_admin`（主管理员：含角色管理 / 剧情创作管理 / 玩家管理 / 服务器管理全部 4 项权限）
- **预置资产**：1,800 共享金币 ｜ 常态排位 钻石 II（1840 LP / 2 保段卡）｜ 觉醒排位 铂金 III（1420 LP / 1 保段卡）｜ 全服排行榜 {warm['leaderboard_count']} 人

## 2. 建议提前预开的 4 个浏览器标签页（登录后打开）

1. **标签页 1 · 经典实战热房（3v3 含雪人/环花暖/余烬）**：  
   {base}/battle?room={warm['classic_room_code']}
2. **标签页 2 · 季后赛就绪锦标赛（12 队 1v1 赛图 + 血量回放 + 进场观战）**：  
   {base}/tournament
3. **标签页 3 · 剧情模式与 WebGAL 双向创作室**：  
   - 剧情播放：{base}/story  
   - 创作工作区：{base}/story/editor
4. **标签页 4 · 星序自走棋（3 份热存档 + 联机房码）**：  
   - 自走棋主入口：{base}/autochess  
   - 联机房直达邀请链接（房间码 `{warm['autochess_room_code']}`）：{base}/autochess?room={warm['autochess_room_code']}

## 3. 已预置热存档汇总

| 类别 | 数量 / 标识 | 演示亮点 |
| :--- | :--- | :--- |
| 经典 3v3 实战热房 | 房间 `{warm['classic_room_code']}`（存档 `{warm['classic_match_id']}`） | 己方已轮到行动，可直接演示移动预览、点格放招、自动反应与时间线回看 |
| 经典 5 队混战存档 | `{warm['melee_match_id']}` | 5 队极坐标站位，用于后端接口验证与留档 |
| 自走棋热存档 | 共 {warm['autochess_match_count']} 份（`ac_demo_ranked_r8` / `ac_demo_halfhs_r5` / `ac_demo_pve12_r4`） | R8 常态双柱要塞盘、R5 觉醒半变身局、R4 星界试炼（含星序祝福 3 选 1 弹窗） |
| 锦标赛热存档 | 共 {warm['tournament_count']} 份（`demo_playoff_1v1`） | 常规赛已完结，停在季后赛赛图，可直接点击「进场观战」接管 |
| 剧情工程与工作区 | {warm['story_project_count']} 项已发布 / {warm['story_workspace_count']} 个工作区 | `demo`（星序演示剧场）可直接播放与并排编辑 |

## 4. 兜底高燃视频路径

- `.tmpwork/demo-prep/videos/01_autochess_highlight.webm`
- `.tmpwork/demo-prep/videos/02_classic_vfx_cutin.webm`
- `.tmpwork/demo-prep/videos/03_melee_5team_highlight.webm`
"""
    SESSION_SHEET_PATH.parent.mkdir(parents=True, exist_ok=True)
    SESSION_SHEET_PATH.write_text(content, encoding='utf-8')
    return SESSION_SHEET_PATH


def launch_and_warmup(runtime_dir: Path, port: int, password: str, hold: bool = True):
    proc = None
    if not _port_open(port):
        env = os.environ.copy()
        env['AUTOCOMBAT_RUNTIME_DIR'] = str(runtime_dir)
        env['AUTOCOMBAT_UI_INSTANCE'] = '8889'
        env['AUTOCOMBAT_PRIMARY_ADMIN_USERNAME'] = DEMO_USERNAME
        env['AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD'] = password
        env['PYTHONIOENCODING'] = 'utf-8'
        log_out = (runtime_dir / f'demo-server-{port}.out.log').open('w', encoding='utf-8')
        log_err = (runtime_dir / f'demo-server-{port}.err.log').open('w', encoding='utf-8')
        print(f'[启动] 拉起隔离演示后端 http://127.0.0.1:{port}/ui/ ...')
        proc = subprocess.Popen(
            [sys.executable, str(ROOT / 'start_ui.py'), '--skip-build', '--port', str(port), '--tcp-port', str(port + 3)],
            cwd=str(ROOT),
            env=env,
            stdout=log_out,
            stderr=log_err,
        )
        deadline = time.time() + 30.0
        while time.time() < deadline:
            if proc.poll() is not None:
                raise RuntimeError(f'演示后端启动失败（退出码 {proc.returncode}），请查看 {runtime_dir / f"demo-server-{port}.err.log"}')
            if _port_open(port):
                break
            time.sleep(0.4)
        else:
            proc.terminate()
            raise RuntimeError(f'等待 127.0.0.1:{port} 监听超时')
    else:
        print(f'[启动] 检测到端口 {port} 已在监听，直接执行内存热房预热...')

    try:
        warm = warmup_live_server(port, password)
        sheet = write_session_sheet(port, password, runtime_dir, warm)
        print(f'\n[就绪] 演示环境已准备完毕！速查单已写入：{sheet}')
        print(f'       首页：{warm["base_ui"]}/home')
        print(f'       经典热房：{warm["base_ui"]}/battle?room={warm["classic_room_code"]}')
        print(f'       自走棋联机房：{warm["base_ui"]}/autochess?room={warm["autochess_room_code"]}')
        print(f'       演示账号：{DEMO_USERNAME} / {password}')

        if proc is not None and hold:
            print('\n按 Ctrl+C 停止本次演示服务...')
            try:
                proc.wait()
            except KeyboardInterrupt:
                print('\n[停止] 正在关闭演示服务...')
        return warm
    finally:
        if proc is not None and (not hold or proc.poll() is None):
            if not hold:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
            elif proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()


def main():
    parser = argparse.ArgumentParser(description='星序战术平台 · 隔离网页端汇报演示一键预置与启动工具')
    parser.add_argument('--runtime-dir', default=str(DEFAULT_RUNTIME_DIR), help='隔离运行目录（默认 .tmpwork/demo-prep/runtime）')
    parser.add_argument('--port', type=int, default=8889, help='演示服务 HTTP 端口（默认 8889）')
    parser.add_argument('--password', default=DEFAULT_DEMO_PASSWORD, help='隔离演示账号口令（默认读取 AUTOCOMBAT_DEMO_PASSWORD 或本地演示口令）')
    parser.add_argument('--reset', action='store_true', help='清空并重新生成隔离演示数据库')
    parser.add_argument('--skip-seed', action='store_true', help='复用已有隔离演示库，直接启动服务并热身内存热房')
    parser.add_argument('--seed-only', action='store_true', help='仅预置隔离数据库，不启动后端服务')
    parser.add_argument('--smoke-test', action='store_true', help='拉起服务完成预热并校验后自动退出（用于自动化验收）')
    args = parser.parse_args()

    runtime_dir = Path(args.runtime_dir).resolve()
    # Guard against accidentally pointing at the production .ui-runtime directory.
    if runtime_dir == (ROOT / '.ui-runtime').resolve():
        raise SystemExit('拒绝写入默认 .ui-runtime/ 目录，请使用隔离运行目录（如 .tmpwork/demo-prep/runtime）')

    if not args.skip_seed or not (runtime_dir / 'browser.sqlite3').is_file():
        seed_all(runtime_dir, args.password, reset=args.reset)
    if args.seed_only:
        return
    launch_and_warmup(runtime_dir, args.port, args.password, hold=not args.smoke_test)


if __name__ == '__main__':
    main()
