#!/usr/bin/env python3
"""Remote production/staging health-check & phone-demo hot-save warmup utility.

Strictly uses public HTTP APIs and never stores credentials or tokens on disk.
Default mode (`--check-only`) is 100% read-only.
"""

import argparse
import getpass
import http.cookiejar
import json
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_BASE_URL = 'https://xingxu-fz.fun/api/ui'


class RemoteClient:
    def __init__(self, base_url: str, timeout: int = 20, insecure: bool = False):
        self.base_url = base_url.rstrip('/')
        parsed = urllib.parse.urlparse(self.base_url)
        self.origin = f'{parsed.scheme}://{parsed.netloc}'
        self.timeout = timeout
        self.cj = http.cookiejar.CookieJar()
        handlers = [urllib.request.HTTPCookieProcessor(self.cj)]
        if insecure:
            ctx = ssl._create_unverified_context()
            handlers.append(urllib.request.HTTPSHandler(context=ctx))
        self.opener = urllib.request.build_opener(*handlers)
        self.auth_token = ''

    def raw_request(self, method: str, path: str, payload=None):
        url = self.base_url + path
        data = None
        headers = {
            'Origin': self.origin,
            'Accept': 'application/json',
            'User-Agent': 'autocombat-demo-warmup/1.0',
        }
        if self.auth_token:
            headers['Authorization'] = f'Bearer {self.auth_token}'
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=False).encode('utf-8')
            headers['Content-Type'] = 'application/json'
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with self.opener.open(req, timeout=self.timeout) as resp:
                body = resp.read().decode('utf-8', errors='replace')
                try:
                    parsed = json.loads(body) if body else {}
                except json.JSONDecodeError:
                    parsed = {'raw': body[:240]}
                return resp.status, parsed
        except urllib.error.HTTPError as exc:
            body = exc.read().decode('utf-8', errors='replace')
            try:
                parsed = json.loads(body) if body else {}
            except json.JSONDecodeError:
                parsed = {'raw': body[:240]}
            return exc.code, parsed
        except Exception as exc:  # noqa: BLE001
            return 0, {'error': str(exc)}


def run_health_check(client: RemoteClient):
    checks = [
        ('经典角色目录', 'GET', '/catalog', {200}),
        ('自走棋目录(常态)', 'GET', '/autochess/catalog?ruleset=standard', {200}),
        ('自走棋目录(觉醒)', 'GET', '/autochess/catalog?ruleset=half_hs', {200}),
        ('常态全服排行榜', 'GET', '/autochess/ranked/leaderboard?ruleset=standard&limit=5', {200}),
        ('觉醒全服排行榜', 'GET', '/autochess/ranked/leaderboard?ruleset=half_hs&limit=5', {200}),
        ('故事阅读目录', 'GET', '/autochess/stories', {200}),
        ('经典模式档案接口', 'GET', '/classic/profile', {200, 401, 403}),
        ('3/5队多队混战接口', 'GET', '/classic/melee/matches', {200, 401, 403}),
    ]

    print(f'\n=== 线上真机后端只读体检 ({client.base_url}) ===\n')
    print(f'{"检测项":<20} {"HTTP":<6} {"状态":<14} {"说明"}')
    print('-' * 76)

    results = {}
    missing_classic = False
    missing_melee = False
    unreachable = False

    for label, method, path, ok_codes in checks:
        code, data = client.raw_request(method, path)
        results[path] = (code, data)
        if code == 0:
            unreachable = True
            status_str = 'UNREACHABLE'
            detail = str(data.get('error', '网络连接失败'))[:45]
        elif code in ok_codes:
            status_str = 'OK (已上线)'
            if code in (401, 403):
                detail = '端点存在，需登录后访问'
            elif path == '/catalog':
                detail = f"角色数: {len(data.get('characters') or [])}"
            elif 'autochess/catalog' in path:
                detail = f"棋子: {len(data.get('units') or [])}, 棋盘: {len(data.get('arenas') or [])}"
            elif 'leaderboard' in path:
                detail = f"上榜玩家数: {len(data.get('entries') or [])}"
            elif path == '/autochess/stories':
                detail = f"故事数: {len(data.get('stories') or [])}"
            else:
                detail = '响应正常'
        elif code == 404:
            status_str = 'MISSING (404)'
            detail = '线上后端版本偏旧，缺少此接口'
            if '/classic/melee/' in path:
                missing_melee = True
            elif '/classic/' in path:
                missing_classic = True
        else:
            status_str = f'WARN ({code})'
            detail = str(data.get('message') or data.get('raw') or '')[:45]
        print(f'{label:<20} {str(code):<6} {status_str:<14} {detail}')

    print('-' * 76)
    if unreachable:
        print('[提示] 目标地址当前不可达，请确认公网域名、本地代理或微信云托管外网入口状态。')
    elif missing_classic or missing_melee:
        print('[重要提示] 检测到线上后端缺少最新的经典对决 / 3或5队混战接口（返回 404）！')
        print('           真机演示前请先将当前仓库构建最新镜像并发布至微信云托管 / 线上服务器：')
        print('             1. python scripts/merge_backend.py --check')
        print('             2. 重新构建 Docker 镜像并更新云托管服务版本（确保路由含 /api/ui/classic/* 与 /api/ui/classic/melee/*）')
        print('             3. 重新执行本脚本 --check-only 复核所有项变为 OK。')
    else:
        print('[结论] 线上全部核心接口（自走棋双规则 / 排位 / 故事 / 经典 / 3或5队混战）均已上线就绪！')

    return {
        'unreachable': unreachable,
        'classic_ready': not missing_classic and not unreachable,
        'melee_ready': not missing_melee and not unreachable,
        'results': results,
    }


def _advance_remote_autochess(client: RemoteClient, match_id: str, target_round: int, keep_augment: bool = False):
    """Drive a remote AutoChess match safely through public action APIs up to target_round."""
    code, resp = client.raw_request('GET', f'/autochess/matches/{match_id}')
    if code != 200:
        raise RuntimeError(f'读取自走棋对局 {match_id} 失败: HTTP {code} {resp}')
    match = resp.get('match') or resp

    for _ in range(target_round + 2):
        round_num = int(match.get('round_num', 1))
        phase = match.get('phase', 'prep')
        if phase == 'finished':
            break
        if phase == 'prep' and round_num >= target_round:
            break

        player = match.get('player') or {}
        if phase == 'prep':
            pending_augs = player.get('pending_augments') or []
            if pending_augs and not (keep_augment and round_num >= target_round):
                c2, r2 = client.raw_request(
                    'POST',
                    f'/autochess/matches/{match_id}/action',
                    {'action': 'pick_augment', 'augment_id': pending_augs[0]['id']},
                )
                if c2 == 200:
                    match = r2.get('match') or r2
                    player = match.get('player') or {}

            # Buy affordable units to build a solid board automatically.
            shop = player.get('shop') or []
            for idx, slot in enumerate(shop):
                if not slot or slot.get('purchased'):
                    continue
                if int(player.get('gold', 0)) >= int(slot.get('cost', 99)):
                    c2, r2 = client.raw_request(
                        'POST',
                        f'/autochess/matches/{match_id}/action',
                        {'action': 'buy', 'shop_idx': idx},
                    )
                    if c2 == 200:
                        match = r2.get('match') or r2
                        player = match.get('player') or {}

            # Auto-deploy bench units if board has free population slots.
            while len(player.get('board') or []) < int(player.get('max_pop', 2)) and (player.get('bench') or []):
                uid = player['bench'][0]['id']
                c2, r2 = client.raw_request(
                    'POST',
                    f'/autochess/matches/{match_id}/action',
                    {'action': 'deploy', 'unit_id': uid},
                )
                if c2 != 200:
                    break
                match = r2.get('match') or r2
                player = match.get('player') or {}

            c2, r2 = client.raw_request(
                'POST',
                f'/autochess/matches/{match_id}/action',
                {'action': 'start_combat'},
            )
            if c2 != 200:
                raise RuntimeError(f'开战失败: HTTP {c2} {r2}')
            match = r2.get('match') or r2
            phase = match.get('phase')

        if phase == 'combat':
            c2, r2 = client.raw_request(
                'POST',
                f'/autochess/matches/{match_id}/action',
                {'action': 'resolve_combat'},
            )
            if c2 != 200:
                raise RuntimeError(f'结算战斗失败: HTTP {c2} {r2}')
            match = r2.get('match') or r2
            phase = match.get('phase')

        if phase == 'round_result':
            c2, r2 = client.raw_request(
                'POST',
                f'/autochess/matches/{match_id}/action',
                {'action': 'next_round'},
            )
            if c2 != 200:
                raise RuntimeError(f'进入下一回合失败: HTTP {c2} {r2}')
            match = r2.get('match') or r2

    return match


def run_remote_warmup(client: RemoteClient, health: dict, username: str, password: str):
    if health['unreachable']:
        raise RuntimeError('线上地址不可达，无法执行预热。')

    client.raw_request('POST', '/session', {'name': username})
    code, auth = client.raw_request(
        'POST',
        '/autochess/auth/login',
        {'username': username, 'password': password},
    )
    if code != 200 or not auth.get('authenticated'):
        raise RuntimeError(f'登录失败（HTTP {code}）：{auth.get("message", "请检查账号与密码")}')
    client.auth_token = auth.get('auth_token', '')
    acc = auth.get('account') or {}

    print(f'\n[登录成功] {acc.get("display_name")} (@{acc.get("username")}) | 微信绑定: {bool(acc.get("wx_bound"))}')
    if not acc.get('wx_bound'):
        print('[提醒] 该账号尚未绑定手机微信！请在手机真机打开小游戏 → 账号 → 绑定此账号，预热存档即会同步显示。')

    created = []

    print('[1/3] 预热星界试炼 12 关存档至第 4 回合（保留星序祝福 3 选 1 弹窗）...')
    c, r = client.raw_request(
        'POST',
        '/autochess/matches',
        {'mode': 'pve12', 'ruleset': 'standard', 'arena_preset': 'autochess_standard'},
    )
    if c == 200:
        mid = (r.get('match') or r)['id']
        m = _advance_remote_autochess(client, mid, target_round=4, keep_augment=True)
        created.append(('星界试炼 12 关', mid, f"R{m.get('round_num')} / {m.get('phase')} / 待选祝福={len((m.get('player') or {}).get('pending_augments') or [])}"))

    print('[2/3] 预热常态 8 人演习存档至第 5 回合（双柱要塞盘）...')
    c, r = client.raw_request(
        'POST',
        '/autochess/matches',
        {'mode': 'lobby4', 'player_count': 8, 'ruleset': 'standard', 'arena_preset': 'autochess_citadel'},
    )
    if c == 200:
        mid = (r.get('match') or r)['id']
        m = _advance_remote_autochess(client, mid, target_round=5, keep_augment=False)
        created.append(('常态 8 人演习', mid, f"R{m.get('round_num')} / {m.get('phase')} / HP={(m.get('player') or {}).get('hp')}"))

    print('[3/3] 预热觉醒 8 人演习存档至第 5 回合（半变身规则）...')
    c, r = client.raw_request(
        'POST',
        '/autochess/matches',
        {'mode': 'lobby4', 'player_count': 8, 'ruleset': 'half_hs', 'arena_preset': 'autochess_standard'},
    )
    if c == 200:
        mid = (r.get('match') or r)['id']
        m = _advance_remote_autochess(client, mid, target_round=5, keep_augment=False)
        created.append(('觉醒 8 人演习', mid, f"R{m.get('round_num')} / {m.get('phase')} / HP={(m.get('player') or {}).get('hp')}"))

    if health['classic_ready']:
        c_prof, prof = client.raw_request('GET', '/classic/profile')
        if c_prof == 200:
            print(f"[经典档案] 当前共享金币: {prof.get('coins')} | 已解锁角色: {len(prof.get('unlocked') or [])}")
            c, r = client.raw_request(
                'POST',
                '/classic/matches',
                {
                    'team_size': 3,
                    'team_a': ['Y6', 'Y7', 'Y14'],
                    'team_b': ['Y2', 'Y10', 'Y12'],
                    'sandbox': True,
                    'map_size': '12x12',
                    'request_id': f'remote-demo-classic-{int(time.time())}',
                },
            )
            if c == 200:
                mid = (r.get('classic') or {}).get('id') or r.get('code') or (r.get('match') or {}).get('id', '')
                created.append(('经典沙盒 3v3 存档', mid, 'Y6+Y7+Y14 vs Y2+Y10+Y12'))

    if health['melee_ready']:
        c, r = client.raw_request(
            'POST',
            '/classic/melee/solo',
            {
                'team_count': 5,
                'team_size': 1,
                'sandbox': True,
                'teams': {'Y': ['Y14'], 'X': ['Y6'], 'Z': ['Y12'], 'W': ['Y16'], 'V': ['Y1']},
                'request_id': f'remote-demo-melee-{int(time.time())}',
            },
        )
        if c == 200:
            mid = (r.get('classic_melee') or {}).get('id') or r.get('code') or (r.get('match') or {}).get('id', '')
            created.append(('5 队经典混战存档', mid, '5 队极坐标大乱斗'))

    print('\n=== 真机线上热存档预热完成 ===')
    for title, mid, info in created:
        print(f'  - {title}: {mid} ({info})')


def main():
    parser = argparse.ArgumentParser(description='星序战术平台 · 真机小程序线上后端只读体检与热存档预热工具')
    parser.add_argument('--base-url', default=DEFAULT_BASE_URL, help=f'线上后端 API 根地址（默认 {DEFAULT_BASE_URL}）')
    parser.add_argument('--check-only', action='store_true', help='仅执行只读体检（默认行为）')
    parser.add_argument('--warmup', action='store_true', help='体检后交互登录指定线上测试账号并预热热存档')
    parser.add_argument('--username', default='', help='线上测试账号用户名（仅在 --warmup 时使用）')
    parser.add_argument('--insecure', action='store_true', help='仅在临时自签测试环境跳过 TLS 校验')
    args = parser.parse_args()

    client = RemoteClient(args.base_url, insecure=args.insecure)
    health = run_health_check(client)
    if args.warmup:
        username = args.username.strip() or input('\n请输入用于真机演示的线上测试账号用户名: ').strip()
        if not username:
            raise SystemExit('未输入用户名，已取消预热。')
        password = getpass.getpass('请输入账号密码（不会回显也不会写入磁盘）: ')
        if not password:
            raise SystemExit('未输入密码，已取消预热。')
        run_remote_warmup(client, health, username, password)


if __name__ == '__main__':
    main()
