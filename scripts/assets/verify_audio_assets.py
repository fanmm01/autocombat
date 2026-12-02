"""Deterministic audio quality, packaging, manifest, and archive verification suite."""

from __future__ import annotations

import json
import math
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.assets.bgm_engine import decode_mp3_metrics

MINI_AUDIO = ROOT / 'minigame/static/assets/audio'
WEB_AUDIO = ROOT / 'frontend/public/autochess-audio'
WEB_BGM = WEB_AUDIO / 'bgm'
MINI_STATIC = ROOT / 'minigame/static'
ARCHIVE_DIR = Path(r'D:\Datastruct\luoguc\The100daysFinale\如梦人生的百日finale_纯音乐与天堂漫游舞')

CORE_SOUNDS = [
    'click',
    'purchase',
    'reroll',
    'sell',
    'drop',
    'merge',
    'cast',
    'hit',
    'hit_crit',
    'block',
    'ko',
    'summon',
    'augment',
    'win',
    'lose',
]
MENU_SOUNDS = ['menu_hover', 'menu_tab', 'menu_open', 'menu_close']

BGM_SPEC = [
    ('overture', '00_overture.mp3', '00-序曲(inst.).mp3', 'subpkg-bgm-1'),
    ('paradise_dance', '06_paradise_dance.mp3', '06-天堂漫游舞(inst.).mp3', 'subpkg-bgm-1'),
    (
        'birds_fish_scherzo',
        '10_birds_fish_scherzo.mp3',
        '10-花鸟鱼谐谑曲(inst.).mp3',
        'subpkg-bgm-2',
    ),
    ('life_development', '11_life_development.mp3', '11-生命展开部(inst.).mp3', 'subpkg-bgm-2'),
    ('doomed_earth', '16_doomed_earth.mp3', '16-在濒临毁灭的大地上(inst.).mp3', 'subpkg-bgm-3'),
]


def _check_wav(path: Path) -> None:
    if not path.is_file():
        raise AssertionError(f'Missing WAV: {path}')
    with wave.open(str(path), 'rb') as wf:
        assert wf.getnchannels() == 1, f'{path}: expected mono, got {wf.getnchannels()}'
        assert wf.getsampwidth() == 2, f'{path}: expected 16-bit, got {wf.getsampwidth() * 8}'
        assert wf.getframerate() == 22050, f'{path}: expected 22050 Hz, got {wf.getframerate()}'
        raw = wf.readframes(wf.getnframes())
    arr = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768.0
    rms = float(np.sqrt(np.mean(arr**2)))
    peak = float(np.max(np.abs(arr)))
    assert rms > 0.0, f'{path}: silent WAV'
    assert peak < 0.99, f'{path}: clipped WAV peak={peak}'


def verify_sfx() -> None:
    for name in CORE_SOUNDS:
        mini = MINI_AUDIO / f'{name}.wav'
        web = WEB_AUDIO / f'{name}.wav'
        _check_wav(mini)
        _check_wav(web)
        assert mini.read_bytes() == web.read_bytes(), f'Byte mismatch: {name}.wav'

    assert (MINI_AUDIO / 'manifest.json').read_bytes() == (
        WEB_AUDIO / 'manifest.json'
    ).read_bytes(), 'manifest.json mismatch'

    for name in MENU_SOUNDS:
        mini = MINI_AUDIO / 'menu' / f'{name}.wav'
        web = WEB_AUDIO / 'menu' / f'{name}.wav'
        _check_wav(mini)
        _check_wav(web)
        assert mini.read_bytes() == web.read_bytes(), f'Byte mismatch: menu/{name}.wav'

    assert (MINI_AUDIO / 'menu/manifest.json').read_bytes() == (
        WEB_AUDIO / 'menu/manifest.json'
    ).read_bytes(), 'menu/manifest.json mismatch'

    total_audio = sum(p.stat().st_size for p in MINI_AUDIO.rglob('*') if p.is_file())
    assert total_audio <= 250 * 1024, f'minigame audio dir exceeds 250 KB: {total_audio} B'
    print(f'[PASS] SFX: 12 core + 4 menu cues verified, parity OK, total={total_audio} B')


def _assert_bgm_metrics(label: str, m: dict[str, float]) -> None:
    assert 90.0 <= m['duration_s'] <= 180.0, (
        f'{label}: duration {m["duration_s"]}s out of [90, 180]'
    )
    assert m['initial_silence_ms'] <= 80.0, (
        f'{label}: initial silence {m["initial_silence_ms"]} ms > 80 ms'
    )
    assert -20.0 <= m['rms_dbfs'] <= -10.0, (
        f'{label}: active RMS {m["rms_dbfs"]} dBFS out of [-20, -10]'
    )
    assert m['peak_linear'] < 0.999 and m['clips'] == 0, (
        f'{label}: peak={m["peak_linear"]} clips={m["clips"]}'
    )
    assert m['tail_50ms_rms_dbfs'] <= -45.0, (
        f'{label}: tail 50ms RMS {m["tail_50ms_rms_dbfs"]} dBFS > -45 dBFS'
    )


def verify_bgm_and_packages() -> None:
    manifest_path = WEB_BGM / 'manifest.json'
    assert manifest_path.is_file(), f'Missing {manifest_path}'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    by_id = {t['id']: t for t in manifest.get('tracks', [])}

    for tid, web_file, arch_file, subpkg in BGM_SPEC:
        assert tid in by_id, f'Missing track {tid} in manifest.json'
        web_p = WEB_BGM / web_file
        mini_p = MINI_STATIC / subpkg / web_file
        arch_p = ARCHIVE_DIR / arch_file
        for p in (web_p, mini_p, arch_p):
            assert p.is_file(), f'Missing MP3: {p}'

        mw = decode_mp3_metrics(web_p)
        mm = decode_mp3_metrics(mini_p)
        ma = decode_mp3_metrics(arch_p)
        _assert_bgm_metrics(f'Web/{web_file}', mw)
        _assert_bgm_metrics(f'MiniGame/{subpkg}/{web_file}', mm)
        _assert_bgm_metrics(f'Archive/{arch_file}', ma)

        assert abs(mw['duration_s'] - mm['duration_s']) <= 0.5, f'{tid} duration drift web vs mini'
        assert abs(mw['duration_s'] - ma['duration_s']) <= 0.5, f'{tid} duration drift web vs arch'

        entry = by_id[tid]
        assert entry['bytes'] == mw['bytes'], f'{tid}: manifest bytes mismatch'
        assert abs(entry['duration_s'] - mw['duration_s']) <= 0.1, (
            f'{tid}: manifest duration mismatch'
        )
        print(
            f'[PASS] BGM {tid}: dur={mw["duration_s"]}s, init={mw["initial_silence_ms"]}ms, '
            f'RMS={mw["rms_dbfs"]} dBFS, peak={mw["peak_dbfs"]} dBFS, tail={mw["tail_50ms_rms_dbfs"]} dBFS'
        )

    # Check subpackages < 2 MB and stub game.js present
    for sub in ('subpkg-bgm-1', 'subpkg-bgm-2', 'subpkg-bgm-3'):
        sdir = MINI_STATIC / sub
        assert (sdir / 'game.js').is_file(), f'Missing stub game.js in {sdir}'
        sz = sum(p.stat().st_size for p in sdir.rglob('*') if p.is_file())
        assert sz < 2_000_000, f'{sub} exceeds 2 MB: {sz} B'
        print(f'[PASS] Subpackage {sub}: {sz} B (< 2,000,000 B)')

    # Check main minigame/static excluding subpkg-bgm-* < 1 MB
    main_sz = sum(
        p.stat().st_size
        for p in MINI_STATIC.rglob('*')
        if p.is_file() and not any(part.startswith('subpkg-bgm-') for part in p.parts)
    )
    assert main_sz < 1024 * 1024, f'minigame/static main package >= 1 MB: {main_sz} B'
    print(f'[PASS] Main minigame/static (excl. subpkgs): {main_sz} B (< 1 MB)')

    # Check minigame/static/game.json untouched
    res = subprocess.run(
        ['git', 'diff', '--name-only', '--', 'minigame/static/game.json'],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    assert res.stdout.strip() == '', f'minigame/static/game.json was modified: {res.stdout}'
    gj = json.loads((MINI_STATIC / 'game.json').read_text(encoding='utf-8'))
    assert 'subpackages' not in gj, 'game.json must not have subpackages in M1'
    print('[PASS] minigame/static/game.json untouched')


def verify_archive_inst_rule() -> None:
    assert ARCHIVE_DIR.is_dir(), f'Missing archive dir: {ARCHIVE_DIR}'
    all_files = [p for p in ARCHIVE_DIR.rglob('*') if p.is_file()]
    assert len(all_files) >= 5, f'Too few files in archive dir: {len(all_files)}'
    bad = [p.name for p in all_files if '(inst.)' not in p.name]
    assert not bad, f"Archive files missing literal '(inst.)': {bad}"
    # Confirm non-empty valid files
    for p in all_files:
        assert p.stat().st_size > 0, f'Empty file in archive: {p}'
    print(
        f"[PASS] Archive '(inst.)' rule: 100% of {len(all_files)} files in {ARCHIVE_DIR.name} contain '(inst.)'"
    )


def main() -> None:
    verify_sfx()
    verify_bgm_and_packages()
    verify_archive_inst_rule()
    print('ALL AUDIO ASSET CHECKS PASSED!')


if __name__ == '__main__':
    main()
