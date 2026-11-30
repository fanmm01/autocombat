"""Wait for the two owned local runs, then build the reviewable report bundle."""

import argparse
import ctypes
from ctypes import wintypes
from datetime import datetime, timezone
import difflib
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import zipfile

ROOT = Path(__file__).resolve().parents[2]


def alive(pid):
    if os.name != 'nt':
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x1000, False, pid)
    if not handle:
        if ctypes.get_last_error() == 87:
            return False
        raise OSError(ctypes.get_last_error(), 'Cannot inspect the recorded rating process')
    try:
        code = wintypes.DWORD()
        if not kernel.GetExitCodeProcess(handle, ctypes.byref(code)):
            raise OSError(ctypes.get_last_error(), 'Cannot inspect process exit status')
        return code.value == 259
    finally:
        kernel.CloseHandle(handle)


def atomic(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    os.replace(temporary, path)


def workspace_patch(output):
    patch = subprocess.check_output(['git', 'diff', '--binary', 'HEAD'], cwd=ROOT)
    untracked = subprocess.check_output(
        ['git', 'ls-files', '--others', '--exclude-standard'], cwd=ROOT, text=True, encoding='utf-8'
    ).splitlines()
    added = []
    for name in sorted(untracked):
        if name.startswith(('archive/', 'docs/reviews/', 'output/')):
            continue
        path = ROOT / name
        if path.name != '.prettierignore' and path.suffix not in (
            '.py',
            '.js',
            '.cjs',
            '.ts',
            '.tsx',
            '.json',
            '.md',
            '.yml',
            '.yaml',
            '.toml',
        ):
            continue
        content = path.read_text(encoding='utf-8-sig').splitlines(keepends=True)
        prefix = f'diff --git a/{name} b/{name}\nnew file mode 100644\n'
        difference = ''.join(
            difflib.unified_diff(
                [], content, fromfile='/dev/null', tofile='b/' + name, lineterm='\n'
            )
        )
        patch += (prefix + difference).encode('utf-8')
        added.append(name)
    target = output / 'workspace-review.patch'
    target.write_bytes(patch)
    subprocess.run(
        ['git', 'apply', '--check', '--reverse', str(target.resolve())], cwd=ROOT, check=True
    )
    return added


def export_rating_evidence(output):
    plan = json.loads((output / 'analysis-plan.json').read_text(encoding='utf-8'))
    for key, label in [('baseline', 'before'), ('candidate', 'after')]:
        folder = Path(plan[key])
        target = output / 'evidence/rating' / label
        target.mkdir(parents=True, exist_ok=True)
        manifest = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
        for name in (
            'manifest.json',
            'launch.json',
            'report.json',
            'report.md',
            'run.stdout.log',
            'run.stderr.log',
        ):
            shutil.copy2(folder / name, target / name)
        files = sorted((folder / 'results').glob('*.json'))
        with gzip.open(
            target / 'results.jsonl.gz', 'wt', encoding='utf-8', compresslevel=6
        ) as stream:
            stream.write(
                json.dumps(dict(schema=2, version=label, groups=len(files)), ensure_ascii=False)
                + '\n'
            )
            for path in files:
                row = json.loads(path.read_text(encoding='utf-8'))
                if row['task']['id'] != path.stem:
                    raise ValueError('Result file and task ID disagree')
                stream.write(json.dumps(row, ensure_ascii=False, separators=(',', ':')) + '\n')
        with zipfile.ZipFile(target / 'frozen-source.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
            snapshot = folder / 'backend-snapshot'
            for name, digest in manifest['source_hashes'].items():
                source = snapshot / name
                if hashlib.sha256(source.read_bytes()).hexdigest() != digest:
                    raise ValueError('Frozen source changed: ' + name)
                archive.write(source, 'backend/' + name)
            sys.path.insert(0, str(ROOT / 'backend'))
            from infrastructure.project_paths import model_path
            weights = model_path(snapshot)
            if weights.exists():
                if hashlib.sha256(weights.read_bytes()).hexdigest() != manifest['weights_hash']:
                    raise ValueError('Frozen weights changed')
                archive.write(weights, 'backend/ai_weights.json')
            driver = ROOT / '.tmpwork/rating_v2_original_frozen.py'
            if hashlib.sha256(driver.read_bytes()).hexdigest() != manifest['analysis_hash']:
                raise ValueError('The archived analysis driver is not the recorded version')
            archive.write(driver, 'scripts/analysis/rating_v2.py')
            archive.write(
                ROOT / 'scripts/analysis/rating_v2.py',
                'corrected-evaluator/rating_v2.py',
            )
            archive.write(
                ROOT / 'scripts/analysis/autochess_power_rating.py',
                'scripts/analysis/autochess_power_rating.py',
            )
    # Keep the asymmetrical, excluded supplement available for auditing without
    # letting it silently enter the paired inference cohort.
    for label in ('before', 'after'):
        folder = Path(plan['supplement'][label])
        target = output / 'evidence/excluded-classic-supplement' / label
        target.mkdir(parents=True, exist_ok=True)
        for name in ('manifest.json', 'launch.json', 'report.json'):
            if (folder / name).exists():
                shutil.copy2(folder / name, target / name)
        with gzip.open(target / 'results.jsonl.gz', 'wt', encoding='utf-8') as stream:
            for path in sorted((folder / 'results').glob('*.json')):
                stream.write(json.dumps(json.loads(path.read_text(encoding='utf-8'))) + '\n')
        (target / 'excluded.txt').write_text(
            'Excluded: no symmetric completed counterpart; pre-correction initialization.\n',
            encoding='utf-8',
        )


def build(output, artifact_python, poppler):
    def run(argv, name):
        with (output / name).open('w', encoding='utf-8') as log:
            subprocess.run(argv, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, check=True)

    run(
        [sys.executable, 'scripts/analysis/build_decision_report_data.py', '--output', str(output)],
        'data-build.txt',
    )
    run(
        [
            artifact_python,
            'scripts/analysis/render_decision_report.py',
            '--markdown',
            str(output / '解决方案与强度评测裁决报告.md'),
            '--data',
            str(output / 'decision-data.json'),
            '--output',
            str(output / '解决方案与强度评测裁决报告.pdf'),
        ],
        'pdf-build.txt',
    )
    renders = ROOT / '.tmpwork/decision-report-final-render'
    renders.mkdir(parents=True, exist_ok=True)
    run(
        [
            str(Path(poppler) / 'pdftoppm.exe'),
            '-r',
            '150',
            '-png',
            str(output / '解决方案与强度评测裁决报告.pdf'),
            str(renders / 'page'),
        ],
        'render-log.txt',
    )
    with (output / 'pdf-info.txt').open('w', encoding='utf-8') as log:
        subprocess.run(
            [str(Path(poppler) / 'pdfinfo.exe'), str(output / '解决方案与强度评测裁决报告.pdf')],
            stdout=log,
            stderr=subprocess.STDOUT,
            check=True,
        )
    evidence = output / 'evidence'
    evidence.mkdir(exist_ok=True)
    for name, target in [
        ('decision-python-full.txt', 'latest-python-full.txt'),
        ('decision-python-underload-failed.txt', 'python-underload-before-fixture-fix.txt'),
        ('decision-python-publication-failed.txt', 'python-before-publication-fix.txt'),
        ('decision-load-regressions.txt', 'load-fixture-regressions.txt'),
        ('decision-report-tests.txt', 'report-transform-tests.txt'),
        ('decision-quality.txt', 'latest-quality.txt'),
        ('decision-runtime-before.txt', 'runtime-before-log.txt'),
        ('decision-runtime-after.txt', 'runtime-after-log.txt'),
        ('decision-publication-regressions.txt', 'publication-regressions.txt'),
        ('decision-publication-before.txt', 'publication-before-log.txt'),
        ('decision-publication-after.txt', 'publication-after-log.txt'),
        ('decision-replay-before-corrected.txt', 'replay-before-corrected-log.txt'),
        ('decision-replay-after-corrected.txt', 'replay-after-corrected-log.txt'),
        ('decision-rating-cold-regressions.txt', 'rating-cold-regressions.txt'),
        ('decision-browser-editor.txt', 'browser-editor-latest.txt'),
    ]:
        shutil.copy2(ROOT / '.tmpwork' / name, evidence / target)
    prior = ROOT / 'docs/reviews/2026-11-28/implementation-evidence'
    for name in (
        'frontend-tests.txt',
        'webgal-parser.txt',
        'plugin-backend.txt',
        'plugin-helpers.txt',
        'browser.txt',
        'combined-build.txt',
        'quality.txt',
        'real-plugin-processes.json',
        'workspace-regressions.txt',
        'mechanisms.txt',
        'verification.json',
        'performance.json',
        'python-full.txt',
    ):
        shutil.copy2(prior / name, evidence / name)
    shutil.copy2(
        ROOT / 'docs/reviews/2026-11-28/06_修复实施与验证.md',
        evidence / '实施与前轮验证.md',
    )
    old = ROOT / 'docs/reviews/2026-11-28/evidence'
    for name in ('runtime-probes-rerun.json', 'security-probes.json', 'findings.json'):
        shutil.copy2(old / name, evidence / ('original-' + name))
    export_rating_evidence(output)
    added = workspace_patch(output)
    (output / '复核说明.txt').write_text(
        'PDF 为裁决正文，Markdown 为可编辑文本，CSV 为完整归一值对比。\n'
        'workspace-review.patch 为相对 HEAD 的整个工作区补丁，包含本轮开始前已有的结算修复；'
        '不能将补丁全部归因于本轮。补丁经过当前工作区反向应用检查，未实际应用或提交。\n'
        '两个五小时运行的原始结果和冻结源码留在 analysis-plan.json 所指目录。'
        'evidence-manifest.json 可校验交付材料。\n'
        'evidence/rating/{before,after}/results.jsonl.gz 首行为 schema 元信息，'
        '其后每行是原始任务结果。可按 task.id 恢复为 results/<id>.json，'
        '结合对应 manifest 使用比较脚本重算；无需运行正式服务。\n'
        'frozen-source.zip 同时保留运行时原评测器和 corrected-evaluator 下的'
        '冷启动修正版。两者哈希不同，不得用修正版直接续写旧 manifest。'
        '重放证据只说明抽样一致，不是全部记录逐场重放。\n'
        'evidence/excluded-classic-supplement 仅供审计，不进入配对结论。'
        '原定 09:30 交付未达成，实际编制时间和限制见正文。\n',
        encoding='utf-8',
    )
    files = {
        str(path.relative_to(output)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in output.rglob('*')
        if path.is_file()
        and path.name
        not in ('evidence-manifest.json', '裁决报告与复核材料.zip', 'pipeline-status.json')
    }
    atomic(
        output / 'evidence-manifest.json',
        dict(
            generated_at=datetime.now(timezone.utc).isoformat(),
            source_new_files=added,
            sha256=files,
            visual_qa='pending; page images must be inspected before delivery',
        ),
    )
    return renders


def package_reviewed(output):
    qa = json.loads((output / 'visual-qa.json').read_text(encoding='utf-8'))
    pdf = output / '解决方案与强度评测裁决报告.pdf'
    if qa['pdf_sha256'] != hashlib.sha256(pdf.read_bytes()).hexdigest():
        raise ValueError('PDF 已改变，需要重新进行逐页视觉检查')
    if sorted(qa['inspected_pages']) != list(range(1, qa['page_count'] + 1)):
        raise ValueError('视觉检查没有覆盖全部页面')
    manifest = json.loads((output / 'evidence-manifest.json').read_text(encoding='utf-8'))
    manifest['visual_qa'] = 'passed; all final PDF pages inspected'
    manifest['sha256']['visual-qa.json'] = hashlib.sha256(
        (output / 'visual-qa.json').read_bytes()
    ).hexdigest()
    atomic(output / 'evidence-manifest.json', manifest)
    for name, digest in manifest['sha256'].items():
        if hashlib.sha256((output / name).read_bytes()).hexdigest() != digest:
            raise ValueError('交付材料校验失败：' + name)
    target = output / '裁决报告与复核材料.zip'
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(output.rglob('*')):
            if path.is_file() and path != target and path.name != 'pipeline-status.json':
                archive.write(path, path.relative_to(output))
    atomic(
        output / 'pipeline-status.json',
        dict(
            stage='verified',
            updated_at=datetime.now(timezone.utc).isoformat(),
            bundle_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        ),
    )
    print(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'docs/reviews/2026-11-29')
    parser.add_argument('--artifact-python')
    parser.add_argument('--poppler')
    parser.add_argument('--wait', action='store_true')
    parser.add_argument('--package-reviewed', action='store_true')
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if args.package_reviewed:
        package_reviewed(output)
        return 0
    if not args.artifact_python or not args.poppler:
        parser.error('Building requires --artifact-python and --poppler')
    plan = json.loads((output / 'analysis-plan.json').read_text(encoding='utf-8'))
    folders = [Path(plan[name]) for name in ('baseline', 'candidate')]
    try:
        while True:
            runs = []
            for folder in folders:
                launch = json.loads((folder / 'launch.json').read_text(encoding='utf-8-sig'))
                finished = (folder / 'report.json').exists()
                live = alive(int(launch['pid']))
                runs.append(
                    dict(
                        folder=str(folder),
                        pid=launch['pid'],
                        alive=live,
                        report_exists=finished,
                        groups=len(list((folder / 'results').glob('*.json'))),
                    )
                )
                if not live and not finished:
                    raise RuntimeError(f'Owned run stopped without a final report: {folder}')
            status = dict(
                stage='waiting_for_runs',
                updated_at=datetime.now(timezone.utc).isoformat(),
                runs=runs,
            )
            atomic(output / 'pipeline-status.json', status)
            if all(r['report_exists'] for r in runs):
                break
            if not args.wait:
                print(json.dumps(status, ensure_ascii=False))
                return 0
            time.sleep(60)
        atomic(
            output / 'pipeline-status.json',
            dict(stage='building', updated_at=datetime.now(timezone.utc).isoformat()),
        )
        renders = build(output, args.artifact_python, args.poppler)
        atomic(
            output / 'pipeline-status.json',
            dict(
                stage='awaiting_visual_qa',
                updated_at=datetime.now(timezone.utc).isoformat(),
                render_directory=str(renders),
            ),
        )
        print('Report generated; visual QA is required before delivery.')
        return 0
    except Exception as error:
        atomic(
            output / 'pipeline-status.json',
            dict(
                stage='error',
                updated_at=datetime.now(timezone.utc).isoformat(),
                error=f'{type(error).__name__}: {error}',
            ),
        )
        raise


if __name__ == '__main__':
    raise SystemExit(main())
