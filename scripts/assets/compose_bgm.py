"""Build, MuseScore-render, OLA-master, and export the 5 union instrumental tracks."""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.assets.bgm_engine import (
    TrackScoreBuilder,
    decode_mp3_metrics,
    encode_mp3,
    master_game_bgm,
    patch_mscz,
    run_musescore,
    save_audition_clip_24k,
)
from scripts.assets.tracks import (
    track_00_overture,
    track_06_paradise_dance,
    track_10_birds_fish_scherzo,
    track_11_life_development,
    track_16_doomed_earth,
)

ARCHIVE_DIR = Path(r'D:\Datastruct\luoguc\The100daysFinale\如梦人生的百日finale_纯音乐与天堂漫游舞')
WEB_BGM_DIR = ROOT / 'frontend/public/autochess-audio/bgm'
MINIGAME_STATIC = ROOT / 'minigame/static'
SCRATCH_ROOT = Path(
    os.environ.get(
        'AUTOCOMB_BGM_SCRATCH',
        str(Path(tempfile.gettempdir()) / 'autocombat_bgm_build'),
    )
)


@dataclass(frozen=True)
class TrackSpec:
    track_id: str
    title: str
    album_track: str
    style: str
    web_file: str
    archive_stem: str  # MUST contain literal '(inst.)'
    subpkg: str
    minigame_kbps: int
    default_contexts: list[str]
    eq_bands: list[tuple[str, float, float, float]]
    wet_ratio: float
    builder_fn: object


TRACKS: list[TrackSpec] = [
    TrackSpec(
        track_id='overture',
        title='序曲（Inst.）',
        album_track='0. 序曲（Inst.）',
        style='梦幻逐步升维（浪漫主义乐曲）',
        web_file='00_overture.mp3',
        archive_stem='00-序曲(inst.)',
        subpkg='subpkg-bgm-1',
        minigame_kbps=64,
        default_contexts=['lobby', 'home'],
        eq_bands=[('bell', 220.0, 1.0, 0.9), ('hshelf', 7500.0, 1.2, 1.0)],
        wet_ratio=0.06,
        builder_fn=track_00_overture.build_score,
    ),
    TrackSpec(
        track_id='paradise_dance',
        title='天堂漫游舞',
        album_track='6. 天堂漫游舞',
        style='迷幻流行',
        web_file='06_paradise_dance.mp3',
        archive_stem='06-天堂漫游舞(inst.)',
        subpkg='subpkg-bgm-1',
        minigame_kbps=64,
        default_contexts=['prep', 'shop', 'rooms'],
        eq_bands=[('bell', 110.0, 1.2, 1.0), ('hshelf', 8000.0, 1.5, 1.0)],
        wet_ratio=0.05,
        builder_fn=track_06_paradise_dance.build_score,
    ),
    TrackSpec(
        track_id='birds_fish_scherzo',
        title='花鸟鱼谐谑曲（Inst.）',
        album_track='10. 花鸟鱼谐谑曲（Inst.）',
        style='欢快旋律',
        web_file='10_birds_fish_scherzo.mp3',
        archive_stem='10-花鸟鱼谐谑曲(inst.)',
        subpkg='subpkg-bgm-2',
        minigame_kbps=64,
        default_contexts=['victory', 'casual', 'library'],
        eq_bands=[('bell', 280.0, 0.8, 1.0), ('hshelf', 7000.0, 1.2, 1.0)],
        wet_ratio=0.05,
        builder_fn=track_10_birds_fish_scherzo.build_score,
    ),
    TrackSpec(
        track_id='life_development',
        title='生命展开部（Inst.）',
        album_track='11. 生命展开部（Inst.）',
        style='小调抒情',
        web_file='11_life_development.mp3',
        archive_stem='11-生命展开部(inst.)',
        subpkg='subpkg-bgm-2',
        minigame_kbps=64,
        default_contexts=['story', 'setup', 'midgame'],
        eq_bands=[('bell', 200.0, 1.1, 0.9), ('hshelf', 8500.0, 0.8, 1.0)],
        wet_ratio=0.06,
        builder_fn=track_11_life_development.build_score,
    ),
    TrackSpec(
        track_id='doomed_earth',
        title='在濒临毁灭的大地上（Inst.）',
        album_track='16. 在濒临毁灭的大地上（Inst.）',
        style='迷幻/黑色摇滚',
        web_file='16_doomed_earth.mp3',
        archive_stem='16-在濒临毁灭的大地上(inst.)',
        subpkg='subpkg-bgm-3',
        minigame_kbps=96,
        default_contexts=['combat', 'battle', 'boss'],
        eq_bands=[('bell', 95.0, 1.5, 1.0), ('bell', 3200.0, -1.0, 1.2)],
        wet_ratio=0.04,
        builder_fn=track_16_doomed_earth.build_score,
    ),
]


def _ensure_stub_game_js() -> None:
    stub = '// Stub subpackage entry\nmodule.exports = {};\n'
    for name in ('subpkg-bgm-1', 'subpkg-bgm-2', 'subpkg-bgm-3'):
        p = MINIGAME_STATIC / name / 'game.js'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(stub, encoding='utf-8')


def build_track(spec: TrackSpec, make_audition: bool = False) -> dict[str, object]:
    if '(inst.)' not in spec.archive_stem:
        raise ValueError(f"Archive stem must contain '(inst.)': {spec.archive_stem}")

    ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    WEB_BGM_DIR.mkdir(parents=True, exist_ok=True)
    SCRATCH_ROOT.mkdir(parents=True, exist_ok=True)

    xml_path = ARCHIVE_DIR / f'{spec.archive_stem}.musicxml'
    mscz_path = ARCHIVE_DIR / f'{spec.archive_stem}.mscz'
    arch_mp3 = ARCHIVE_DIR / f'{spec.archive_stem}.mp3'

    raw_wav = SCRATCH_ROOT / f'{spec.track_id}_raw.wav'
    master_wav = SCRATCH_ROOT / f'{spec.track_id}_master.wav'

    print(f'=== [{spec.track_id}] Building MusicXML 4.0 ===')
    sb: TrackScoreBuilder = spec.builder_fn()  # type: ignore[operator]
    xml_path.write_text(sb.to_musicxml(), encoding='utf-8')

    print(f'=== [{spec.track_id}] Converting MusicXML -> MSCZ & patching mix ===')
    run_musescore(xml_path, mscz_path)
    patch_mscz(mscz_path, sb.parts, master_db=-4.5)

    print(f'=== [{spec.track_id}] Exporting 32-bit float 48 kHz WAV ===')
    run_musescore(mscz_path, raw_wav)

    print(f'=== [{spec.track_id}] Mastering (float32 OLA) ===')
    master_game_bgm(
        raw_wav,
        master_wav,
        eq_bands=spec.eq_bands,
        wet_ratio=spec.wet_ratio,
        target_rms_db=-15.5,
    )

    web_mp3 = WEB_BGM_DIR / spec.web_file
    mini_mp3 = MINIGAME_STATIC / spec.subpkg / spec.web_file
    print(
        f'=== [{spec.track_id}] Encoding MP3s (Web 128k, MiniGame {spec.minigame_kbps}k, Archive 192k) ==='
    )
    encode_mp3(master_wav, web_mp3, 128)
    encode_mp3(master_wav, mini_mp3, spec.minigame_kbps)
    encode_mp3(master_wav, arch_mp3, 192)

    web_metrics = decode_mp3_metrics(web_mp3)
    mini_metrics = decode_mp3_metrics(mini_mp3)
    arch_metrics = decode_mp3_metrics(arch_mp3)
    print(
        f'  Web 128k: dur={web_metrics["duration_s"]}s, init_sil={web_metrics["initial_silence_ms"]}ms, '
        f'RMS={web_metrics["rms_dbfs"]} dBFS, peak={web_metrics["peak_dbfs"]} dBFS, clips={web_metrics["clips"]}'
    )
    print(
        f'  MiniGame {spec.minigame_kbps}k: {mini_metrics["bytes"]} B, '
        f'init_sil={mini_metrics["initial_silence_ms"]}ms, clips={mini_metrics["clips"]}'
    )
    print(
        f'  Archive 192k: {arch_metrics["bytes"]} B, '
        f'init_sil={arch_metrics["initial_silence_ms"]}ms, clips={arch_metrics["clips"]}'
    )

    if make_audition:
        aud_dir = SCRATCH_ROOT / 'audition' / spec.track_id
        dur = web_metrics['duration_s']
        clips_spec = [
            ('01_intro', 0.0, min(10.0, dur)),
            ('02_mid', max(0.0, dur * 0.35), min(dur, dur * 0.35 + 10.0)),
            ('03_climax', max(0.0, dur * 0.65), min(dur, dur * 0.65 + 10.0)),
            ('04_ending', max(0.0, dur - 10.0), dur),
        ]
        for tag, t0, t1 in clips_spec:
            save_audition_clip_24k(master_wav, aud_dir / f'{tag}.wav', t0, t1)

    return {
        'id': spec.track_id,
        'title': spec.title,
        'albumTrack': spec.album_track,
        'style': spec.style,
        'file': spec.web_file,
        'url': f'/ui/autochess-audio/bgm/{spec.web_file}',
        'defaultContexts': spec.default_contexts,
        'duration_s': web_metrics['duration_s'],
        'bitrate_kbps': 128,
        'sample_rate': 44100,
        'bytes': web_metrics['bytes'],
        'rms_dbfs': web_metrics['rms_dbfs'],
        'peak_dbfs': web_metrics['peak_dbfs'],
        'initial_silence_ms': web_metrics['initial_silence_ms'],
    }


def write_manifest(entries: list[dict[str, object]]) -> None:
    WEB_BGM_DIR.mkdir(parents=True, exist_ok=True)
    manifest = {
        'version': 1,
        'origin': (
            'Original MusicXML 4.0 orchestration rendered via MuseScore 4 (MS Basic.sf3) '
            'and mastered via pure-NumPy float32 OLA'
        ),
        'tracks': entries,
    }
    (WEB_BGM_DIR / 'manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )


def main() -> None:
    parser = argparse.ArgumentParser(description='Compose and export 5 union BGM tracks.')
    parser.add_argument(
        '--tracks',
        nargs='*',
        default=[t.track_id for t in TRACKS],
        help='Subset of track IDs to build (default: all 5).',
    )
    parser.add_argument(
        '--audition',
        action='store_true',
        help='Slice 24 kHz WAV audition clips into scratch dir.',
    )
    args = parser.parse_args()

    _ensure_stub_game_js()
    selected = set(args.tracks)

    # Preserve existing manifest entries if building a subset
    manifest_path = WEB_BGM_DIR / 'manifest.json'
    existing: dict[str, dict[str, object]] = {}
    if manifest_path.exists():
        data = json.loads(manifest_path.read_text(encoding='utf-8'))
        for tr in data.get('tracks', []):
            existing[tr['id']] = tr

    for spec in TRACKS:
        if spec.track_id in selected:
            existing[spec.track_id] = build_track(spec, make_audition=args.audition)

    ordered = [existing[t.track_id] for t in TRACKS if t.track_id in existing]
    write_manifest(ordered)
    print(f'Manifest written: {manifest_path} ({len(ordered)} tracks)')


if __name__ == '__main__':
    main()
