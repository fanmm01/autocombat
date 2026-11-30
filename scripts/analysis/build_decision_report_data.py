"""Assemble a reproducible decision report from completed, pinned rating runs."""

import argparse
import ast
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import statistics
import sys

from compare_rating_v2 import compare
from rating_v2 import atomic_json, block_schedule, load_results, summarize

ROOT = Path(__file__).resolve().parents[2]
SUITES = {'classic': '经典团队', 'standard': '标准自走棋', 'half_hs': '半变身自走棋'}

SOLUTIONS = [
    (
        'EVAL-01',
        '首次导入消耗评测随机流',
        '工作进程预加载战斗模块；随后逐场设种子；辅助复核固定哈希种子',
        '已实现待裁决',
        '合成冷/热启动契约；冻结前后版本跨进程数与顺序严格重放',
        'scripts/analysis/rating_v2.py;scripts/analysis/verify_rating_replay.py',
    ),
    (
        'PERF-01',
        '不同对局共用大锁',
        '实体锁与独立条件变量；快速结算分批释放锁',
        '已实现待裁决',
        '独立实体可并行进入；房间和同步回归',
        'backend/ui_autochess.py;backend/ui_entity_cache.py',
    ),
    (
        'PERF-02',
        '并发模拟串写 stdout',
        '私有子进程和目录；队列限流；超时回收进程树',
        '已实现待裁决',
        '真实双请求 200；输出隔离及超时回归',
        'backend/legacy_api.py',
    ),
    (
        'PERF-03',
        '列表解析全库存档',
        '事务内维护摘要和成员索引；SQL 筛选与游标分页',
        '已实现待裁决',
        '相同夹具 5000 份解码降为 1 份',
        'backend/ui_store.py;frontend/src/autochess/api.ts;minigame/src/net/autochessApi.ts',
    ),
    (
        'PERF-04',
        '缓存没有回收',
        'TTL 和 LRU；容量 128；执行及订阅期间固定对象',
        '已实现待裁决',
        '闲置驱逐、订阅保护、战斗保护与容量拒绝',
        'backend/ui_entity_cache.py',
    ),
    (
        'BAL-01',
        '多人原始动作绕过准备',
        '引擎白名单拒绝原始推进；协调器统一处理意愿和超时',
        '已实现待裁决',
        '未准备直接开战由允许变为拒绝且无副作用',
        'backend/autochess_match.py;backend/ui_autochess.py',
    ),
    (
        'BAL-02',
        '三条 3v3 预设人数错误',
        '移除异常默认队；统一人数、有效角色和重复检查',
        '已实现待裁决',
        '异常默认行由 3 降为 0；设置及赛事契约',
        'backend/team_validation.py;backend/combat_defaults.py;backend/combat_settings.py',
    ),
    (
        'BAL-03',
        '存档丢失随机状态',
        '自走棋 v2 JSON RNG；开战前快照；旧档显式迁移',
        '已实现待裁决',
        '20 个种子恢复后商店完全一致',
        'backend/rng_state.py;backend/autochess_match.py;backend/story_state_codec.py',
    ),
    (
        'BAL-04',
        '战斗受全局随机状态影响',
        '骰子、AI、先攻和召唤使用所属引擎 RNG；运营流独立',
        '已实现待裁决',
        '外部 RNG 隔离 20/20；运营流不被重置 40/40',
        'backend/battle_engine.py;backend/ai_battle.py;backend/story_battle.py',
    ),
    (
        'BAL-05',
        '评分偶然性与复合权重',
        '配对替换、镜像、多种子、分层、独立块和区间；费用单列',
        '已实现待裁决',
        '两次五小时运行及同赛程前后对比；统计契约',
        'scripts/analysis/rating_v2.py;scripts/analysis/compare_rating_v2.py',
    ),
    (
        'STYLE-01',
        '战斗请求大函数难维护',
        '第一阶段提取七类命令处理器和显式命令上下文',
        '阶段性实现',
        '动作、资源提交、反应、结算及生成物契约',
        'backend/battle_http_server.py;backend/command_context.py',
    ),
    (
        'STYLE-02',
        '剧情和脚本压缩式排版',
        '整理已采用模块；Ruff 和 Prettier 分离检查与改写',
        '已实现待裁决',
        '质量门禁和正式构建通过',
        'backend/ui_story.py;backend/story_rules.py;frontend/src/story/StoryProvider.tsx;scripts/check_quality.py',
    ),
    (
        'STYLE-03',
        '插件大量退役注释代码',
        '删除 2373 行退役实现，保留兼容迁移和辅助函数',
        '已实现待裁决',
        '16 项插件后端测试和 48 项辅助测试',
        'plugins/autocombat.js',
    ),
    (
        'STYLE-04',
        '测试冻结易变数值和旧产物',
        '使用合成机制夹具；测试源码；单独验证生成后端',
        '已实现待裁决',
        '完整回归与局部明确规则断言',
        'dev/tests/test_review_fixes.py;dev/tests/test_rating_v2.py;dev/tests/test_five_balance.py;scripts/run_tests.py',
    ),
    (
        'STYLE-05',
        '镜像没有完整 WebUI',
        'Node 多阶段正式构建，复制 WebGAL、公共素材和示例',
        '实现待容器验证',
        '正式组合构建通过；本机无 Docker',
        'Dockerfile;.dockerignore;scripts/build_frontends.cjs',
    ),
    (
        'SEC-01',
        '内置主管理员与默认口令',
        '部署端创建独立主管理员；原账号保留数据并降为普通用户',
        '已实现待裁决',
        '初始化、降权、令牌撤销、同步及改密回归',
        'backend/autochess_auth.py;backend/account_policy.py;backend/ui_management.py',
    ),
    (
        'SEC-02',
        '微信身份头来源未校验',
        '按用户要求保留现有信任设置；后续补网关来源校验',
        '明确暂缓',
        '不宣称伪造身份头问题已修复',
        'Dockerfile;backend/autochess_auth.py',
    ),
    (
        'SEC-03',
        '插件接口无共享认证',
        '插件与后端 Bearer 密钥；活动同群重建返回 409',
        '已实现待裁决',
        '未配置 503、错误 401、合法请求与结算测试',
        'backend/legacy_api.py;plugins/autocombat.js;backend/battle_http_server.py',
    ),
    (
        'SEC-04',
        '剧情工作区可访问源码和数据',
        '真实根目录与写入白名单；事务拒绝链接；规则执行须主机批准',
        '已实现待裁决',
        '越界、旧登记、事务和执行测试；已知 Cookie 已清理',
        'backend/story_workspace.py;backend/story_rules.py;scripts/cleanup_runtime_credentials.py',
    ),
    (
        'SEC-05',
        '非 owner 可控制赛事',
        '所有改变赛事状态的入口校验 owner；保留只读观战',
        '已实现待裁决',
        '越权被拒，持久化修订号不变',
        'backend/ui_tournaments.py',
    ),
    (
        'PUB-01',
        '发布暂存重命名失败及同版本竞态',
        '同版本幂等发布；短暂占用有界重试；预览叠加层检查写入类型',
        '已实现待裁决',
        '两服务并发发布 2/2；占用重试成功；程序文本预览被拒绝',
        'backend/story_workspace.py;dev/tests/test_story_workspace.py',
    ),
]


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def run_totals(folder, config, results):
    finished = read_json(folder / 'report.json') if (folder / 'report.json').exists() else None
    per_suite = {}
    for suite in config['suites']:
        chosen = [r for r in results if r['task']['suite'] == suite]
        bouts = [bout for r in chosen for bout in r.get('bouts', [])]
        per_suite[suite] = dict(
            groups=len(chosen),
            successful_groups=sum(not r.get('error') for r in chosen),
            failed_groups=sum(bool(r.get('error')) for r in chosen),
            bouts=len(bouts),
            timeouts=sum(bool(b['timeout']) for b in bouts),
            draws=sum(b['points'] == 0.5 for b in bouts),
            kinds=dict(Counter(r['task']['kind'] for r in chosen)),
        )
    return dict(
        folder=str(folder),
        finished=finished is not None,
        elapsed_seconds=finished.get('elapsed_seconds') if finished else None,
        budget_seconds=finished.get('budget_seconds') if finished else None,
        stop_reason=finished.get('stop_reason') if finished else None,
        groups=len(results),
        bouts=sum(len(r.get('bouts', [])) for r in results),
        failed_groups=sum(bool(r.get('error')) for r in results),
        complete_blocks=finished.get('complete_blocks', []) if finished else [],
        per_suite=per_suite,
    )


def complete_shared_blocks(config, left, right):
    shared = left.keys() & right.keys()
    blocks = sorted({left[k]['task']['block'] for k in shared})
    return [block for block in blocks if {t['id'] for t in block_schedule(config, block)} <= shared]


def fixed_design_halfwidth(counts, alpha):
    """Hoeffding radius for equal strata, each cell mean bounded in [-100,100]."""
    if not 0 < alpha < 1:
        raise ValueError('alpha must lie in (0,1)')
    if not counts or any(type(n) is not int or n < 1 for n in counts):
        return None
    weight = 1 / len(counts)
    squared_ranges = sum(200**2 * weight**2 / n for n in counts)
    return math.sqrt(0.5 * math.log(2 / alpha) * squared_ranges)


def cohort(configs, records, blocks):
    reports = [
        summarize(
            config, [r for r in rows.values() if r['task']['block'] in blocks], diagnostics=False
        )
        for config, rows in zip(configs, records)
    ]
    indexed = [
        {(r['suite'], r['star'], r['serial']): r for r in report['rows']} for report in reports
    ]
    family = sum(
        len(spec['serials']) * len(spec['stars']) * len(spec['strata'])
        for spec in configs[0]['specs'].values()
    )
    from rating_v2 import empirical_bernstein

    rows = []
    for key, before in indexed[0].items():
        after = indexed[1][key]
        strata = []
        for left, right in zip(before['strata'], after['strata']):
            old, new = (
                dict(zip(left['block_ids'], left['values'])),
                dict(zip(right['block_ids'], right['values'])),
            )
            common = sorted(old.keys() & new.keys())
            mean, low, high = empirical_bernstein(
                [(new[b] - old[b]) / 2 for b in common], 0.05 / max(1, family)
            )
            strata.append(
                dict(
                    arena=left['arena'],
                    size=left['size'],
                    blocks=len(common),
                    score_change=100 * mean,
                    low=100 * low,
                    high=100 * high,
                )
            )
        covered = bool(strata) and all(s['blocks'] >= 2 for s in strata)
        interval = [statistics.fmean(s[f] for s in strata) for f in ('low', 'high')]
        rows.append(
            dict(
                suite=key[0],
                star=key[1],
                serial=key[2],
                before=before['score'],
                after=after['score'],
                change=after['score'] - before['score'] if covered else None,
                change_ci=interval,
                blocks=min(s['blocks'] for s in strata),
                before_ci=before['score_ci'],
                after_ci=after['score_ci'],
                direction='increase'
                if covered and interval[0] > 0
                else 'decrease'
                if covered and interval[1] < 0
                else 'unresolved',
                before_timeout_rate=before['timeout_rate'],
                after_timeout_rate=after['timeout_rate'],
                cost=after.get('cost'),
                static_gold=after.get('static_gold'),
                strata=strata,
            )
        )
    # Every complete ring has zero net replacement contribution. This catches
    # missing candidate signs, double-counting and malformed normalization.
    if len(blocks) >= 2:
        for suite, spec in configs[0]['specs'].items():
            for star in spec['stars']:
                selected = [r for r in rows if r['suite'] == suite and r['star'] == star]
                for field in ('before', 'after'):
                    if abs(statistics.fmean(r[field] for r in selected) - 50) > 1e-8:
                        raise ValueError('完整环形对照的归一均值不为 50')
    return dict(blocks=blocks, rows=rows, summaries=reports)


def fmt(value, digits=2, signed=False):
    if value is None:
        return '证据不足'
    return f'{value:+.{digits}f}' if signed else f'{value:.{digits}f}'


def table(headers, rows):
    return [
        '| ' + ' | '.join(map(str, headers)) + ' |',
        '| ' + ' | '.join(['---'] * len(headers)) + ' |',
        *['| ' + ' | '.join(str(v).replace('|', '/') for v in row) + ' |' for row in rows],
        '',
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--plan', type=Path, default=ROOT / 'docs/reviews/2026-11-29/analysis-plan.json'
    )
    parser.add_argument('--output', type=Path, default=ROOT / 'docs/reviews/2026-11-29')
    parser.add_argument('--allow-incomplete', action='store_true')
    args = parser.parse_args()
    plan = read_json(args.plan)
    folders = [Path(plan[k]) for k in ('baseline', 'candidate')]
    configs = [read_json(folder / 'manifest.json') for folder in folders]
    results = [load_results(folder) for folder in folders]
    for field in ('analysis_hash', 'specs', 'seed', 'repeats', 'weights_hash', 'costs'):
        if configs[0][field] != configs[1][field]:
            raise ValueError('对比契约不一致：' + field)
    if (
        configs[0]['source_hashes']['characters_data.py']
        != configs[1]['source_hashes']['characters_data.py']
    ):
        raise ValueError('角色数据发生变化，不能声称仅比较执行逻辑修复')
    ai_parameters = {
        key: value for key, value in configs[0]['settings'].items() if key.startswith('AI_')
    }
    if ai_parameters != {
        key: value for key, value in configs[1]['settings'].items() if key.startswith('AI_')
    }:
        raise ValueError('AI 参数发生变化，违反本轮调整约束')
    totals = [
        run_totals(folder, config, rows) for folder, config, rows in zip(folders, configs, results)
    ]
    if not args.allow_incomplete and not all(r['finished'] for r in totals):
        raise ValueError('五小时运行尚未全部完成，拒绝生成最终报告')
    records = [{r['task']['id']: r for r in rows if not r.get('error')} for rows in results]
    complete = complete_shared_blocks(configs[0], *records)
    declared = [b for b in plan['primary_blocks'] if b in complete]
    primary = cohort(configs, records, declared)
    all_paired = cohort(configs, records, complete)
    primary_index = {(r['suite'], r['star'], r['serial']): r for r in primary['rows']}
    fixed_alpha = 0.05 / (3 * max(1, len(primary['rows'])))
    for row in primary['rows']:
        counts = [stratum['blocks'] for stratum in row['strata']]
        radius = (
            fixed_design_halfwidth(counts, fixed_alpha)
            if declared == plan['primary_blocks']
            else None
        )
        row['fixed_design_change_halfwidth'] = radius
        row['fixed_design_change_ci'] = (
            [max(-100, row['change'] - radius), min(100, row['change'] + radius)]
            if radius is not None and row['change'] is not None
            else None
        )
        for field in ('before', 'after'):
            row['fixed_design_' + field + '_ci'] = (
                [max(0, row[field] - radius / 2), min(100, row[field] + radius / 2)]
                if radius is not None and row[field] is not None
                else None
            )
    for row in all_paired['rows']:
        fixed = primary_index[(row['suite'], row['star'], row['serial'])]
        row['primary_change'] = fixed['change']
        row['primary_fixed_change_ci'] = fixed['fixed_design_change_ci']
        row['primary_fixed_before_ci'] = fixed['fixed_design_before_ci']
        row['primary_fixed_after_ci'] = fixed['fixed_design_after_ci']
    runtime = [
        read_json(ROOT / f'docs/reviews/2026-11-29/runtime-{label}.json')
        for label in ('before', 'after')
    ]
    solutions = [
        dict(zip(('id', 'problem', 'solution', 'status', 'validation', 'files'), row))
        for row in SOLUTIONS
    ]
    changed = sorted(
        name
        for name in configs[0]['source_hashes'].keys() | configs[1]['source_hashes'].keys()
        if configs[0]['source_hashes'].get(name) != configs[1]['source_hashes'].get(name)
    )
    data = dict(
        generated_at=datetime.now(timezone.utc).isoformat(),
        final=all(t['finished'] for t in totals),
        plan=plan,
        totals=totals,
        configs=configs,
        runtime=runtime,
        solutions=solutions,
        primary_complete=declared == plan['primary_blocks'],
        primary=primary,
        all_paired=all_paired,
        changed_backend_files=changed,
        source_checks=dict(
            characters_identical=True,
            weights_identical=True,
            costs_identical=True,
            ai_parameters_identical=True,
        ),
        primary_normalization='50 + 50 * equal-stratum mean replacement delta',
    )
    names = {}
    tree = ast.parse(
        (folders[1] / 'backend-snapshot/characters_data.py').read_text(encoding='utf-8-sig')
    )
    for node in ast.walk(tree):
        if isinstance(node, ast.Dict):
            values = {
                k.value: v.value
                for k, v in zip(node.keys, node.values)
                if isinstance(k, ast.Constant) and isinstance(v, ast.Constant)
            }
            serial, name = values.get('serial'), values.get('name')
            if isinstance(serial, str) and isinstance(name, str) and serial.startswith('Y'):
                names[serial] = name
    data['roster_names'] = names
    for row in all_paired['rows']:
        row['name'] = names.get(row['serial'], '')
    current_hashes = {
        path.name: hashlib.sha256(path.read_bytes()).hexdigest()
        for path in (ROOT / 'backend').rglob('*.py')
        if path.name != 'autocombat_backend.py'
    }
    data['late_backend_changes'] = sorted(
        name
        for name in current_hashes
        if current_hashes[name] != configs[1]['source_hashes'].get(name)
    )
    data['current_backend_hashes'] = current_hashes
    publication = [
        read_json(ROOT / f'docs/reviews/2026-11-29/publication-{label}.json')
        for label in ('before', 'after')
    ]
    if publication[0]['source_sha256'] != configs[1]['source_hashes']['story_workspace.py']:
        raise ValueError('发布修复的前基线不匹配冻结源码')
    if publication[1]['source_sha256'] != current_hashes['story_workspace.py']:
        raise ValueError('发布修复之后的源码未按当前版本复验')
    data['publication'] = publication
    data['performance'] = read_json(
        ROOT / 'docs/reviews/2026-11-28/implementation-evidence/performance.json'
    )
    replay = []
    for folder, label in zip(folders, ('before', 'after')):
        path = ROOT / f'docs/reviews/2026-11-29/replay-{label}-corrected.json'
        item = read_json(path) if path.exists() else None
        if item:
            if (
                item['reference_manifest_sha256']
                != hashlib.sha256((folder / 'manifest.json').read_bytes()).hexdigest()
            ):
                raise ValueError('重放验证的原始 manifest 不匹配')
            if (
                item['replay_driver_sha256']
                != hashlib.sha256((ROOT / 'scripts/analysis/rating_v2.py').read_bytes()).hexdigest()
            ):
                raise ValueError('重放验证之后评测器已改变')
        replay.append(item)
    if not args.allow_incomplete and not all(item and item['passed'] for item in replay):
        raise ValueError('冷启动修正的前后版本重放尚未全部通过')
    data['replay'] = replay
    data['final'] = data['final'] and all(item and item['passed'] for item in replay)
    upgrade_macro = []
    for suite in ('standard', 'half_hs'):
        for low in (1, 2):
            values = [
                [
                    -r['delta']
                    for r in version.values()
                    if r['task']['kind'] == 'upgrade'
                    and r['task']['suite'] == suite
                    and r['task']['star'] == low
                    and r['task']['block'] in complete
                ]
                for version in records
            ]
            upgrade_macro.append(
                dict(
                    suite=suite,
                    from_star=low,
                    groups=len(values[0]),
                    before_pp=100 * statistics.fmean(values[0]) if values[0] else None,
                    after_pp=100 * statistics.fmean(values[1]) if values[1] else None,
                    note='共同完整块中的对照组均值；不是每个角色完整分层的正式升级估计',
                )
            )
    data['upgrade_macro'] = upgrade_macro
    import re

    test_log = ROOT / '.tmpwork/decision-python-full.txt'
    text = test_log.read_text(encoding='utf-8', errors='replace') if test_log.exists() else ''
    match = re.search(r'Ran (\d+) tests in ([\d.]+)s\s+OK\s*$', text)
    data['latest_full_test'] = (
        dict(tests=int(match[1]), seconds=float(match[2]), status='passed') if match else None
    )
    if not args.allow_incomplete and not match:
        raise ValueError('最新完整回归未确认通过，拒绝标记最终报告')
    args.output.mkdir(parents=True, exist_ok=True)
    atomic_json(args.output / 'decision-data.json', data)
    with (args.output / 'normalized-strength-comparison.csv').open(
        'w', encoding='utf-8-sig', newline=''
    ) as stream:
        fields = [
            'suite',
            'star',
            'serial',
            'name',
            'before',
            'after',
            'change',
            'change_ci',
            'blocks',
            'primary_change',
            'primary_fixed_change_ci',
            'primary_fixed_before_ci',
            'primary_fixed_after_ci',
            'before_ci',
            'after_ci',
            'direction',
            'before_timeout_rate',
            'after_timeout_rate',
            'cost',
            'static_gold',
        ]
        writer = csv.DictWriter(stream, fields, extrasaction='ignore')
        writer.writeheader()
        writer.writerows(all_paired['rows'])
    atomic_json(args.output / 'solutions.json', solutions)
    atomic_json(args.output / 'paired-version-comparison.json', compare(*folders))
    write_markdown(data, args.output)
    print(
        json.dumps(
            dict(
                final=data['final'],
                common_complete_blocks=complete,
                primary_complete=data['primary_complete'],
                roles=len(all_paired['rows']),
                totals=[{k: r[k] for k in ('groups', 'bouts', 'failed_groups')} for r in totals],
            ),
            ensure_ascii=False,
        )
    )


def write_markdown(data, output):
    before, after = data['totals']
    primary, paired = data['primary'], data['all_paired']
    rows = paired['rows']
    estimated = [r for r in rows if r['change'] is not None]
    resolved = [r for r in rows if r['change_ci'][0] > 0 or r['change_ci'][1] < 0]
    generated = datetime.now(timezone.utc).astimezone().strftime('%Y-%m-%d %H:%M %z')
    latest = data['latest_full_test']
    latest_text = (
        f'报告阶段最新完整回归 {latest["tests"]} 项全部通过，用时 {latest["seconds"]:.3f} 秒。'
        if latest
        else '报告阶段最新完整回归仍在运行，当前文件不作为最终交付。'
    )
    lines = [
        '# 代码审查修复与强度评测裁决报告',
        '',
        '提交对象：项目负责人。编制：Codex。日期：2026 年 11 月 29 日，新加坡时间。',
        '',
        f'数据生成时间：{generated}。评测状态：'
        + ('两次运行均已完成。' if data['final'] else '进行中，仅供内部排版验证。'),
        '',
        '## 一 裁决摘要',
        '',
        '建议接受本轮正确性、安全边界、查询和测试契约修复，并在数据库备份副本验证后部署。原 fanmm01 账号保留口令和游戏记录，只作为普通用户；独立主管理员由部署端配置。SEC-02 按约暂缓，现有微信身份头信任没有改变。',
        '',
        '本轮没有调整角色属性、技能数值、棋子费用或 AI 权重。强度表主要比较战斗随机流与 AI 执行修复后的表现，不是已实施的角色加强或削弱。默认预设、权限、存档和查询修复另由定向测试验证。建议将数值调参作为后续独立决策。',
        '',
        f'修复前完成 {before["groups"]} 组、{before["bouts"]} 场，失败 {before["failed_groups"]} 组；修复后完成 {after["groups"]} 组、{after["bouts"]} 场，失败 {after["failed_groups"]} 组。完整共同块 {len(paired["blocks"])} 个，表内 {len(rows)} 个角色星级项目中 {len(estimated)} 项可计算正式点估计。',
        '',
        f'共同样本中，有 {len(resolved)} 项变化区间不覆盖零。区间覆盖零表示方向未定，不证明角色相等；点估计、样本排序和局部变动不直接构成调参依据。',
        '',
        'STYLE-01 只完成第一阶段命令分派拆分；Dockerfile 已实现完整构建链，但本机没有 Docker，容器实际构建和启动仍待部署验证。Daybreak 原生扫描和微信真机验证未执行。',
        '',
        '时间约束未达成：原定 09:30 前交付，本报告在目标恢复、工具可用后继续完成。06:32 左右出现本机执行工具无响应；恢复检查时已为 10:33，期间目标亦曾暂停。该事实不改变已落盘的评测结果，也不应表述为准时交付。',
        '',
        '## 二 解决方案表',
        '',
    ]
    lines += table(
        ['编号', '原问题', '本轮方案', '状态'],
        [(s['id'], s['problem'], s['solution'], s['status']) for s in data['solutions']],
    )
    lines += [
        '### 随机性与存档修复',
        '',
        '每个战斗引擎持有独立 Random，骰子、先攻、状态判定、召唤和 AI 选择使用该流。自走棋运营流不再被构造战斗重置。新存档使用版本化 JSON 状态；剧情检查点显式编码随机状态，不使用 pickle。旧档迁移保留可诊断路径，战斗中重启按开战前快照恢复，避免重复采购。',
        '',
        '### 输出与并发修复',
        '',
        '旧模拟曾修改进程全局 stdout，两个请求可互相接收对方输出。新实现将每次模拟放入私有子进程、目录和输出管道，并限制工作进程数。自走棋对局和房间使用独立锁；快速结算按小批次推进，使同局读取有机会取得快照。CPU 密集规则仍受计算资源限制，锁拆分不等于无限并行。',
        '',
        '### 管理与剧情边界',
        '',
        '新库和旧版升级必须显式创建独立主管理员。插件与后端同步配置 Bearer 密钥，受保护接口在未配置时返回 503，缺失或错误时返回 401。工作区仅在默认或显式创作根目录内可用，写入文件类型受限；旧越界登记失效而文件保留。外部规则程序必须由部署端批准完整 argv。赛事写操作检查 owner，登录后的只读观战保留。',
        '',
        '## 三 前后比较的实验设计',
        '',
        '修复前采用 d87b1999e033160d4231805388a60339a8c84add 的已提交后端；修复后采用五小时运行开始时的冻结源码。两边运行相同版本的 v2 分析程序、相同种子、重复数、角色池、地图、人数和费用表。角色数据和 AI 权重的 SHA-256 完全相同。旧后端只用于隔离模拟，不启动旧 HTTP 服务，也不接触正式数据库。',
        '',
        '两次运行各设置 300 分钟预算、8 个工作进程。执行器保留约 5% 时间用于写盘和报告，已开始的组会完成，因此实际时长在五小时上下。预先指定前四个完整块作为固定验证队列；全部共同完整块另作更大样本的描述性对比。比较方案在读取最终结果前写入 analysis-plan.json，没有按角色输赢选择样本。',
        '',
        f'预先指定块：{data["plan"]["primary_blocks"]}；已共同完成：{primary["blocks"]}；预先指定队列完整：{data["primary_complete"]}。全部共同完整块：{paired["blocks"]}。未配对、未完成或失败的任务不补零。',
        '',
        '相同数值种子并不保证修复前后的每次随机抽样相同：RNG 流的修复本身会改变随机数消费顺序。因此配对控制的是阵容、场景和种子上下文，变化区间仍须反映战斗噪声。版本比较衡量相对各自参考角色池的贡献变化，不能推断对冻结对手的绝对战力提升。',
        '',
        '每场强度模拟从新对局开始，不覆盖存档恢复过程。账号、目录、缓存和分页通常不会直接改变单场规则，其效果应读取系统验证表。强度表比较整组执行代码版本，不能把某个角色的变化单独归因于某一项修复。',
        '',
        '五小时评测启动后，完整回归又暴露并修复了非战斗路径的发布重命名问题 PUB-01。该项使用启动时快照与最新源码作独立受控对照，不混入已冻结的战斗样本。当前相对评测快照变化的后端文件：'
        + ', '.join(data['late_backend_changes'])
        + '。',
        '',
        '### 冷启动差异的发现与处理',
        '',
        '原复核在修复后快照上发现：25 项预定任务单进程正序重放有 1 项遥测不一致，四进程逆序没有差异。差异位于正序首场；该任务 delta 均为 0，但回合数、伤害和存活状态不同。首次导入 ai_battle 会构造模块级 Tournament 并消耗全局随机数，而旧评测器在导入前已设种子。',
        '',
        'EVAL-01 将战斗模块预加载到工作进程初始化阶段，逐场设种子发生在其后；辅助复核也固定 PYTHONHASHSEED=0，与主运行一致。此修正只涉及评测初始化，没有改变战斗规则或 AI 参数。原始五小时数据和评测器完整保留，未静默覆盖。',
        '',
        '修正后使用两份冻结源码分别重放：25 项预定任务以 1 进程正序及 4 进程逆序运行，再以 8 进程运行原始调度前 64 项。逐字段比较任务、分数、回合和遥测，只排除耗时。原始调度前 8 项均为自走棋，经典首项在第 13 项；该事实仅解释导入顺序，不能代替结果验证。以下验证是抽样覆盖，未逐场重放全部五小时记录。',
        '',
    ]
    lines += table(
        ['冻结版本', '进程数', '任务数', '场数', '不一致项', '结果'],
        [
            (
                label,
                run['workers'],
                run['tasks'],
                run['bouts'],
                len(run['mismatches']),
                '通过' if run['passed'] else '失败',
            )
            for label, item in zip(('修复前', '修复后'), data['replay'])
            if item
            for run in item['runs']
        ],
    )
    lines += [
        '计划曾追加经典模式全部角色的统一补样：修复前完成 32 块、1920 组、12800 场，修复后因复核失败门禁未启动。该补样没有对称对照，且采用修正前初始化，因此整批不进入主表、正式区间或调参判断。并未按输赢挑选其中项目；原记录保留供审计。本次不继续扩展补样。',
        '',
    ]
    lines += table(
        ['运行', '实际分钟', '成功组', '战斗场数', '失败组', '完整块'],
        [
            (
                '修复前',
                fmt(before['elapsed_seconds'] / 60) if before['elapsed_seconds'] else '运行中',
                before['groups'] - before['failed_groups'],
                before['bouts'],
                before['failed_groups'],
                len(before['complete_blocks']),
            ),
            (
                '修复后',
                fmt(after['elapsed_seconds'] / 60) if after['elapsed_seconds'] else '运行中',
                after['groups'] - after['failed_groups'],
                after['bouts'],
                after['failed_groups'],
                len(after['complete_blocks']),
            ),
        ],
    )
    lines += table(
        ['模式', '前场数', '后场数', '前超时率', '后超时率', '前平局率', '后平局率'],
        [
            (
                SUITES[s],
                before['per_suite'][s]['bouts'],
                after['per_suite'][s]['bouts'],
                fmt(
                    100
                    * before['per_suite'][s]['timeouts']
                    / max(1, before['per_suite'][s]['bouts'])
                )
                + '%',
                fmt(
                    100 * after['per_suite'][s]['timeouts'] / max(1, after['per_suite'][s]['bouts'])
                )
                + '%',
                fmt(100 * before['per_suite'][s]['draws'] / max(1, before['per_suite'][s]['bouts']))
                + '%',
                fmt(100 * after['per_suite'][s]['draws'] / max(1, after['per_suite'][s]['bouts']))
                + '%',
            )
            for s in SUITES
        ],
    )
    lines += [
        '超时与平局率按实际场数统计，场数包含镜像和重复种子，不代表独立样本数。时长截止产生的最后不完整块未用于完整块对比。',
        '',
        '## 四 评分与强度归一值',
        '',
        '每组在同一队友和对手背景中分别换入候选与参考角色，胜、平、负记为 1、0.5、0，并镜像换边。delta 是两个团队结果均值之差。归一值定义为 50 + 50 × E(delta)，范围 0 至 100；50 表示本参考分布内没有平均替换优势。没有采用样本最大最小拉伸，也没有把战力除以金币。',
        '',
        '经典主分由 2v2 和 3v3 等权组成，单挑独立展示。自走棋四张地图与 2、3、5 人阵容等权分层，各星级分别比较。镜像、组内种子和环中两次比较折叠成角色与分层的独立块；每层至少两个完整块才输出正式点估计。',
        '',
        '正式变化区间采用有界均值经验 Bernstein 方法，对角色、星级、分层和观察次数分配错误概率。它允许按精度观察但较保守，可能出现点估计差异明显而区间仍很宽的情况。报告不以窄 bootstrap 区间替换正式区间，也不把无法区分说成没有差异。',
        '',
        '预先指定的四块队列另附固定样本 Hoeffding 诊断界，使用不同分层派生随机流相互独立的假设。每个分层只计四个块均值，镜像和组内种子不增加样本；均值与前后差的三个指标族共同分配 5% 错误概率。半宽为 sqrt(0.5 × log(2/alpha) × sum((200/K)^2/n_s))，其中 K 为分层数，n_s 为各层块数。该式对前后归一差给界，单版本归一值的范围减半，故其半宽减半。',
        '',
        '该诊断在运行前的分析计划中保留，依据 Hoeffding 1963 定理 2 的独立有界和界，参见[原始论文第 16 页](https://www.cs.rpi.edu/academics/courses/spring06/random/hoefding.pdf)。它只用于预先指定队列，不能随意挑截止点，也不与主区间取交后选择显著性。CSV 中保留全部诊断区间；若不接受跨分层独立性假设，应读取更保守的主区间。',
        '',
        '五小时预算不保证达到默认贡献半宽 3 个百分点。本轮主区间较宽时，应把该精度目标列为未达成，不能把分数的两位小数当作相同精度。',
        '',
        '旧经典综合分采用 65% 模型胜率、25% 单挑胜率和 10% 团队胜率，旧自走棋综合分采用 65% 模型概率、25% 混星胜率和 10% 同星胜率。新版把团队条件替换收益作为主分，单挑、模型和经济指标单列。本报告对修复前后代码都使用同一新版公式，避免将不同评分尺度直接相减。',
        '',
        '以下主表使用全部共同完整块，作为更大样本的描述性结果；四块变化列来自预先指定队列，用于检查结论方向是否依赖追加样本。数值均为 0 至 100 指数上的分数，变化区间也是指数差值，不是胜率。',
        '',
    ]
    for suite in SUITES:
        stars = [1] if suite == 'classic' else [1, 2, 3]
        for star in stars:
            chosen = sorted(
                [r for r in rows if r['suite'] == suite and r['star'] == star],
                key=lambda r: int(r['serial'][1:]),
            )
            lines += [f'### {SUITES[suite]}' + ('' if suite == 'classic' else f' {star} 星'), '']
            lines += table(
                ['角色', '修复前', '修复后', '变化', '变化 95% 区间', '四块变化', '独立块'],
                [
                    (
                        r['serial'] + ' ' + data['roster_names'].get(r['serial'], ''),
                        fmt(r['before']),
                        fmt(r['after']),
                        fmt(r['change'], signed=True),
                        '[' + fmt(r['change_ci'][0]) + ', ' + fmt(r['change_ci'][1]) + ']',
                        fmt(r['primary_change'], signed=True),
                        r['blocks'],
                    )
                    for r in chosen
                ],
            )
    lines += [
        '### 如何解释差异',
        '',
        '先检查变化区间和独立块，再查看地图、人数、超时与角色定位。若四块变化与全量变化异号，说明该点估计对样本追加较敏感，应优先复测。即使同号，也不自动说明变化已经可靠。不同模式和星级的分数不宜直接相减作绝对战力判断。',
        '',
    ]
    extremes = sorted(estimated, key=lambda r: abs(r['change']), reverse=True)[:10]
    lines += table(
        ['模式', '角色', '星级', '归一变化', '四块变化', '区间可判方向'],
        [
            (
                SUITES[r['suite']],
                r['serial'],
                r['star'],
                fmt(r['change'], signed=True),
                fmt(r['primary_change'], signed=True),
                '是' if r in resolved else '否',
            )
            for r in extremes
        ],
    )
    lines += [
        '这张表只列点估计绝对变化最大的十项，属于描述性排序，不是显著性发现清单，也不是应当加强或削弱的名单。完整项目均保存在 CSV 和 JSON 中。',
        '',
        '## 五 单挑 升级与经济分项',
        '',
        '单挑不进入经典团队主分；升级使用固定二星背景直接比较 1 到 2 星、2 到 3 星，每个块轮换地图和人数。未覆盖全部分层时不输出正式升级收益。费用表保持不变，静态成型费用为基础费用乘以 3 的星级减一次方，不代表真实抽卡概率或完整运营。',
        '',
    ]
    solo = [{r['serial']: r for r in report['solo']} for report in paired['summaries']]
    lines += table(
        ['经典角色', '前单挑胜率', '后单挑胜率', '前独立块', '后独立块'],
        [
            (
                s,
                fmt(100 * solo[0][s]['win_rate']) + '%'
                if solo[0][s]['win_rate'] is not None
                else '证据不足',
                fmt(100 * solo[1][s]['win_rate']) + '%'
                if solo[1][s]['win_rate'] is not None
                else '证据不足',
                solo[0][s]['independent_blocks'],
                solo[1][s]['independent_blocks'],
            )
            for s in sorted(solo[0], key=lambda s: int(s[1:]))
        ],
    )
    upgrade_counts = [
        Counter(r['status'] for r in report['upgrades']) for report in paired['summaries']
    ]
    lines += table(
        ['模式', '升级', '共同对照组', '前均值 pp', '后均值 pp'],
        [
            (
                SUITES[r['suite']],
                f'{r["from_star"]} 到 {r["from_star"] + 1} 星',
                r['groups'],
                fmt(r['before_pp'], signed=True),
                fmt(r['after_pp'], signed=True),
            )
            for r in data['upgrade_macro']
        ],
    )
    lines += [
        f'升级收益正式覆盖项目：修复前 {upgrade_counts[0].get("estimated", 0)} 项，修复后 {upgrade_counts[1].get("estimated", 0)} 项。证据不足项目不用于确定星级曲线，也不提出费用调整。各角色伤害、治疗、承伤和护盾分项用于定位诊断；旧版缺少的遥测字段不填成零。',
        '',
        '升级均值表是共同完整块中的对照组描述值，角色和分层覆盖见 JSON，不能代替每个角色的完整升级曲线。如果多数分层尚不充分，不应仅由正负均值引入全局升星加成。建议保留当前费用，后续按同费、同星和地图分层补充固定对手实验；对支援角色同时考察团队替换收益与治疗、护盾和存活，不用单挑名次代替团队价值。',
        '',
        '## 六 系统方案采用前后的直接验证',
        '',
    ]
    a, b = data['runtime']
    lines += table(
        ['机制', '修复前', '修复后', '判读'],
        [
            (
                '商店恢复一致性',
                f'{a["randomness"]["restored_shop_equal"]["success"]}/20',
                f'{b["randomness"]["restored_shop_equal"]["success"]}/20',
                '相同存档后继续刷新',
            ),
            (
                '外部 RNG 隔离',
                f'{a["randomness"]["ambient_rng_independent"]["success"]}/20',
                f'{b["randomness"]["ambient_rng_independent"]["success"]}/20',
                '改变进程全局随机状态',
            ),
            (
                '构造战斗不改运营 RNG',
                f'{a["randomness"]["operating_rng_unchanged_by_battle"]["success"]}/40',
                f'{b["randomness"]["operating_rng_unchanged_by_battle"]["success"]}/40',
                '两种外部状态各 20 个种子',
            ),
            (
                '未准备直接开战',
                str(a['multiplayer']['raw_start_allowed']),
                str(b['multiplayer']['raw_start_allowed']),
                '修复后拒绝且状态不变',
            ),
            (
                '人数错误的默认 3v3 队伍',
                len(a['malformed_3v3']),
                len(b['malformed_3v3']),
                '删除异常默认行',
            ),
        ],
    )
    lines += table(
        ['存档数', '前中位 ms', '后中位 ms', '前 p95 ms', '后 p95 ms', '前解码数', '后解码数'],
        [
            (
                old['records'],
                fmt(old['median_ms']),
                fmt(new['median_ms']),
                fmt(old['p95_ms']),
                fmt(new['p95_ms']),
                old['decoded_documents'],
                new['decoded_documents'],
            )
            for old, new in zip(a['storage'], b['storage'])
        ],
    )
    lines += [
        'SQLite 夹具每条完整状态含 2048 字节负载；先预热三次，再测量三十次，两边命中同一条 owner 记录。旧路径全库读取再过滤，新路径只解码 SQL 摘要结果。测试时两个强度评测进程可能同时运行，因此时延反映开发机现场负载；解码数量更直接证明查询范围收敛，不能把现场比值当作生产容量承诺。',
        '',
        '原审查还复现过 stdout 串写和跨赛事控制。新回归验证两次真实子进程模拟各自返回 200、父 stdout 不变；插件凭据只发送给配置的后端地址。另一账号的赛事写操作被拒绝且修订号不变。账号和剧情安全项的旧复现与新回归日志均列入证据包。',
        '',
    ]
    lines += table(
        ['同时对局', '请求数', 'p50 ms', 'p95 ms', 'CPU 秒', 'Python 峰值 MB'],
        [
            (
                row['matches'],
                row['requests'],
                fmt(row['p50_ms']),
                fmt(row['p95_ms']),
                fmt(row['cpu_seconds']),
                fmt(row['python_peak_bytes'] / 1_000_000),
            )
            for row in data['performance']['concurrency']
        ],
    )
    lines += [
        '上表是修复后开发基线：Windows 11、Python 3.14.4、20 逻辑核，真实单回合 PvE 请求并启用 tracemalloc，可能并行进行其他验证。没有匹配的旧版本并发负载数据，故不能宣称这些时延为前后性能提升。8 局尾延迟仍高；峰值仅为 Python 跟踪分配，不是进程 RSS。独占机器的生产容量评估仍需另做。',
        '',
        '## 七 测试与交付边界',
        '',
        latest_text
        + '此前完整回归 626 项及机制 20 项、工作区 32 项、吟唱 42 项和百科 42 项定向检查也已通过，计数有重叠不相加。前端 Node 59 项、剧情 12 项、WebGAL 解析器 35 项、插件 16 项和辅助函数 48 项通过；六组浏览器回归含真实双波战斗及章节继承。',
        '',
        '收尾的评测初始化修正另通过 15 项评分与报告契约测试，其中新增合成冷/热启动一致性回归，使用可控模块复现导入时的随机数消耗，不依赖易变角色数值。636 项完整回归对应此前的后端实现；此后没有新增战斗规则改动。',
        '',
        '前端、小游戏类型检查、正式主前端与 WebGAL 组合构建、Ruff、Prettier、生成后端时效和空白检查通过。构建仍有部分包较大和上游 CJS 弃用告警。上述检查不替代容器启动、微信真机、生产负载或 Daybreak 原生扫描。现有正式服务没有被重启或升级。',
        '',
        '## 八 建议裁决与部署顺序',
        '',
        '### 调整约束的落实',
        '',
        '本轮没有新增某模式专属的角色数值，没有修改 AI 参数或权重，也没有增加伤害、生命或资源的数量级。已有代码中的 AI 随机流和局部名称遮蔽问题属于执行正确性修复，不属于参数调优。角色数据、费用、权重和 AI 配置均有前后相同的校验。',
        '',
        '若最终证据显示某模式在多个地图、人数和独立种子中持续出现系统性失衡，优先评估简单且有界的全局机制，例如调整加时阶段的统一结算规则，而不是堆叠角色专属补丁。机制候选必须另设冻结快照和配对试验，检查对支援、召唤和低费单位的影响；不能仅凭一次点估计排序加入新机制。',
        '',
        '当前报告不把新增全局机制作为必须部署项，也不提出未经对照验证的数值膨胀方案。实际是否需要新机制，应结合本报告的超时、升星收益和分层结果裁决；机制层面的建议与本轮已实现修复分开。',
        '',
    ]
    publication_before, publication_after = data['publication']
    boundary_index = lines.index('## 七 测试与交付边界')
    publication_lines = [
        '### 收尾发现的发布问题',
        '',
        '完整回归在 Windows 上暴露了发布暂存目录重命名错误。独立服务实例各有自己的锁，因此同版本发布也需要跨实例幂等。受控测试在各自私有目录中对齐两次重命名，并另外注入一次临时占用；验证后才计为修复。',
        '',
    ]
    publication_lines += table(
        ['验证', '修复前', '修复后'],
        [
            (
                '同版本并发成功次数',
                f'{publication_before["concurrent_successes"]}/2',
                f'{publication_after["concurrent_successes"]}/2',
            ),
            (
                '短暂占用后发布成功',
                str(publication_before['transient_retry']['ok']),
                str(publication_after['transient_retry']['ok']),
            ),
            (
                '程序文本预览被拒绝',
                str(publication_before['executable_preview_overlay_rejected']),
                str(publication_after['executable_preview_overlay_rejected']),
            ),
        ],
    )
    lines[boundary_index:boundary_index] = publication_lines
    lines += table(
        ['裁决项', '建议', '前提或后续动作'],
        [
            ('正确性与边界修复', '建议接受', '先在备份副本验证；同步升级插件与后端'),
            ('新版归一评分方法', '建议作为新基线', '保留分项和区间；旧分数不直接拼接'),
            (
                '角色数值与费用调整',
                '本轮不建议直接决定',
                '先完成固定对手和定位实验，避免把噪声当调参依据',
            ),
            ('STYLE-01 后续拆分', '继续分阶段处理', '保留资源提交和事件顺序契约'),
            ('SEC-02 与容器验证', '保留待办', '按用户要求暂缓来源校验；部署环境补容器启动测试'),
        ],
    )
    lines += [
        '部署前备份数据库、设置、权重和剧情工程。初始化独立主管理员，配置插件共享密钥和合法剧情创作根目录；仅在需要外部规则程序时由部署端批准完整命令。已有同群对局须显式停止后重建。新存档和数据库迁移后，回滚使用同版本完整备份，避免旧程序覆盖新格式。',
        '',
        '## 九 复核材料与复现',
        '',
        'analysis-plan.json 记录预先指定样本和截止安排；decision-data.json 含完整统计和双方 manifest；normalized-strength-comparison.csv 含所有角色星级的前后归一值、变化、区间和样本数；runtime-before.json 与 runtime-after.json 为同夹具直接验证。solutions.json 包含方案与源码位置，evidence-manifest.json 记录交付文件哈希。',
        '',
        '原始逐组 JSON、源码快照和运行日志位于两个 archive/artifacts/rating-v2 评测目录；这些目录不与生产数据共享。可用同一分析程序从 manifest 和 results 重新生成报告，任务 ID 去重并校验，不能混合不兼容的方法、数据或权重。',
        '',
    ]
    lines += table(
        ['材料', '位置'],
        [
            ('修复前快照', str(data['totals'][0]['folder'])),
            ('修复后快照', str(data['totals'][1]['folder'])),
            ('实现与前轮验证', 'docs/reviews/2026-11-28/06_修复实施与验证.md'),
            ('原审查与旧复现', 'docs/reviews/2026-11-28/evidence'),
            ('已完成测试与构建', 'docs/reviews/2026-11-28/implementation-evidence'),
        ],
    )
    lines += ['### 方案对应的源码与验证', '']
    for solution in data['solutions']:
        lines += [
            f'#### {solution["id"]} {solution["problem"]}',
            '',
            solution['validation'] + '。涉及 ' + solution['files'].replace(';', '，') + '。',
            '',
        ]
    (output / '解决方案与强度评测裁决报告.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
