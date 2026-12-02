#!/usr/bin/env python3
"""Audio decoding, integrity validation, album archive check, and MiniGame budget auditor."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any

import imageio_ffmpeg
import numpy as np

CANONICAL_BGM_FILES = [
    "00_overture.mp3",
    "06_paradise_dance.mp3",
    "10_birds_fish_scherzo.mp3",
    "11_life_development.mp3",
    "16_doomed_earth.mp3",
    "17_wonderland_capriccio.mp3",
]

CANONICAL_BGM_IDS = [
    "overture",
    "paradise_dance",
    "birds_fish_scherzo",
    "life_development",
    "doomed_earth",
    "wonderland_capriccio",
]

CORE_SFX_WAVS = [
    "augment.wav",
    "cast.wav",
    "click.wav",
    "drop.wav",
    "hit.wav",
    "lose.wav",
    "merge.wav",
    "purchase.wav",
    "reroll.wav",
    "sell.wav",
    "summon.wav",
    "win.wav",
]

DEFAULT_ARCHIVE_DIR = Path(
    r"D:\Datastruct\luoguc\The100daysFinale\如梦人生的百日finale_纯音乐与天堂漫游舞"
)

CANONICAL_ARCHIVE_MP3S = [
    "00-序曲(inst.).mp3",
    "06-天堂漫游舞(inst.).mp3",
    "10-花鸟鱼谐谑曲(inst.).mp3",
    "11-生命展开部(inst.).mp3",
    "16-在濒临毁灭的大地上(inst.).mp3",
]

SUBPKG_LAYOUT = {
    "subpkg-bgm-1": {"name": "bgm1", "files": ["00_overture.mp3", "06_paradise_dance.mp3"]},
    "subpkg-bgm-2": {"name": "bgm2", "files": ["10_birds_fish_scherzo.mp3", "11_life_development.mp3"]},
    "subpkg-bgm-3": {"name": "bgm3", "files": ["16_doomed_earth.mp3"]},
    "subpkg-bgm-4": {"name": "bgm4", "files": ["17_wonderland_capriccio.mp3"]},
}

VALID_SAMPLE_RATES = {8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 96000}


def dir_size_bytes(root: Path, exclude_prefixes: tuple[str, ...] = ()) -> int:
    total = 0
    if not root.exists():
        return 0
    for item in root.rglob("*"):
        if not item.is_file():
            continue
        rel = item.relative_to(root).as_posix()
        if any(rel == pref or rel.startswith(pref + "/") for pref in exclude_prefixes):
            continue
        total += item.stat().st_size
    return total


def inspect_wav_header(path: Path) -> dict[str, Any]:
    with wave.open(str(path), "rb") as wf:
        return {
            "channels": wf.getnchannels(),
            "sample_width": wf.getsampwidth(),
            "sample_rate": wf.getframerate(),
            "nframes": wf.getnframes(),
        }


def decode_with_ffmpeg(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"ok": False, "error": f"File does not exist: {path}"}
    if path.stat().st_size == 0:
        return {"ok": False, "error": f"File is 0 bytes: {path}"}

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    # Step 1: Probe stream metadata via stderr (ffmpeg exits 1 without output, which is expected).
    probe = subprocess.run(
        [ffmpeg, "-hide_banner", "-i", str(path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    stderr_info = probe.stderr or ""
    audio_match = re.search(
        r"Audio:\s*([^,\n]+),\s*(\d+)\s*Hz,\s*(mono|stereo|\d+\s*channels)",
        stderr_info,
    )
    if not audio_match:
        return {
            "ok": False,
            "error": f"No valid audio stream detected in {path.name}: {stderr_info.strip()[-240:]}",
        }
    codec = audio_match.group(1).strip()
    sample_rate = int(audio_match.group(2))
    ch_str = audio_match.group(3).strip()
    if ch_str == "mono":
        channels = 1
    elif ch_str == "stereo":
        channels = 2
    else:
        channels = int(re.match(r"(\d+)", ch_str).group(1))

    # Step 2: Decode to f32le PCM on stdout.
    dec = subprocess.run(
        [ffmpeg, "-hide_banner", "-v", "error", "-i", str(path), "-f", "f32le", "-acodec", "pcm_f32le", "-"],
        capture_output=True,
    )
    err_txt = dec.stderr.decode("utf-8", errors="replace").strip()
    if dec.returncode != 0 or err_txt:
        return {"ok": False, "error": f"ffmpeg decode failed (rc={dec.returncode}): {err_txt}"}
    if len(dec.stdout) < 4:
        return {"ok": False, "error": f"Decoded PCM stream is empty for {path}"}

    samples = np.frombuffer(dec.stdout, dtype=np.float32)
    if samples.size == 0 or channels <= 0 or sample_rate <= 0:
        return {"ok": False, "error": f"Invalid PCM dimensions for {path}"}
    usable = (samples.size // channels) * channels
    samples = samples[:usable]
    frames = usable // channels
    duration_sec = float(frames / sample_rate)

    abs_samples = np.abs(samples)
    rms = float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))
    peak = float(np.max(abs_samples))
    clip_ratio = float(np.mean(abs_samples >= 0.999))
    near_clip_ratio = float(np.mean(abs_samples >= 0.95))
    crest_factor = float(peak / rms) if rms > 1e-9 else 0.0

    # Compute longest dead-air run and overall dead-air duty cycle using 0.05s blocks,
    # including any trailing remainder samples so trailing silence cannot be truncated away.
    block_frames = max(1, int(0.05 * sample_rate))
    block_samples = block_frames * channels
    cur_dead_sec = 0.0
    max_dead_air_sec = 0.0
    total_dead_sec = 0.0
    for start in range(0, usable, block_samples):
        seg = samples[start : start + block_samples]
        if seg.size == 0:
            continue
        seg_dur = float((seg.size // channels) / sample_rate)
        brms = float(np.sqrt(np.mean(np.square(seg, dtype=np.float64))))
        if brms < 0.0005:
            cur_dead_sec += seg_dur
            total_dead_sec += seg_dur
            if cur_dead_sec > max_dead_air_sec:
                max_dead_air_sec = cur_dead_sec
        else:
            cur_dead_sec = 0.0
    dead_air_ratio = float(total_dead_sec / duration_sec) if duration_sec > 0 else 1.0

    # Compute active 10ms frame duration & ratio to reject 1-sample / 10-sample spikes in silence.
    frame_len = max(1, int(0.01 * sample_rate))
    frame_samples = frame_len * channels
    active_10ms_frames = 0
    total_10ms_frames = 0
    active_duration_sec = 0.0
    for start in range(0, usable, frame_samples):
        seg = samples[start : start + frame_samples]
        if seg.size == 0:
            continue
        total_10ms_frames += 1
        frms = float(np.sqrt(np.mean(np.square(seg, dtype=np.float64))))
        if frms > 0.005:
            active_10ms_frames += 1
            active_duration_sec += float((seg.size // channels) / sample_rate)
    active_frame_ratio = float(active_10ms_frames / max(1, total_10ms_frames))

    return {
        "ok": True,
        "path": str(path),
        "bytes": path.stat().st_size,
        "codec": codec,
        "sample_rate": sample_rate,
        "channels": channels,
        "frames": int(frames),
        "duration_sec": round(duration_sec, 4),
        "rms": round(rms, 6),
        "peak": round(peak, 6),
        "crest_factor": round(crest_factor, 4),
        "clip_ratio": round(clip_ratio, 6),
        "near_clip_ratio": round(near_clip_ratio, 6),
        "max_dead_air_sec": round(max_dead_air_sec, 3),
        "dead_air_ratio": round(dead_air_ratio, 4),
        "active_duration_sec": round(active_duration_sec, 4),
        "active_frame_ratio": round(active_frame_ratio, 4),
    }


def validate_audio_file(
    path: Path,
    kind: str = "bgm",
    min_duration: float | None = None,
    max_duration: float | None = None,
    min_rms: float = 0.005,
    min_peak: float = 0.02,
    max_clip_ratio: float = 0.005,
    max_dead_air_sec: float = 5.0,
    max_dead_air_ratio: float = 0.50,
    min_active_duration_sec: float = 0.02,
    min_active_ratio: float = 0.10,
) -> dict[str, Any]:
    errors: list[str] = []
    if path.suffix.lower() == ".wav":
        try:
            wav_meta = inspect_wav_header(path)
            if wav_meta["channels"] not in (1, 2):
                errors.append(f"Invalid WAV channel count {wav_meta['channels']} in {path.name}")
            if wav_meta["sample_rate"] not in VALID_SAMPLE_RATES:
                errors.append(f"Unexpected WAV sample rate {wav_meta['sample_rate']} in {path.name}")
        except Exception as exc:
            errors.append(f"Invalid WAV header in {path.name}: {exc}")

    decoded = decode_with_ffmpeg(path)
    if not decoded.get("ok"):
        errors.append(decoded.get("error", f"Failed to decode {path}"))
        return {"ok": False, "path": str(path), "errors": errors, "metrics": decoded}

    sr = decoded["sample_rate"]
    ch = decoded["channels"]
    dur = decoded["duration_sec"]
    rms = decoded["rms"]
    peak = decoded["peak"]
    crest_factor = decoded.get("crest_factor", 0.0)
    clip = decoded["clip_ratio"]
    near_clip = decoded.get("near_clip_ratio", 0.0)
    dead_air = decoded["max_dead_air_sec"]
    dead_air_ratio = decoded.get("dead_air_ratio", 0.0)
    active_dur = decoded.get("active_duration_sec", 0.0)
    active_ratio = decoded.get("active_frame_ratio", 0.0)

    if sr not in VALID_SAMPLE_RATES:
        errors.append(f"Unexpected sample rate {sr} Hz in {path.name}")
    if ch not in (1, 2):
        errors.append(f"Unexpected channels {ch} in {path.name}")

    if min_duration is None:
        min_duration = 60.0 if kind == "bgm" else 0.02
    if max_duration is None:
        max_duration = 600.0 if kind in ("bgm", "stem") else 3.0

    if dur < min_duration or dur > max_duration:
        errors.append(
            f"Duration {dur:.3f}s out of allowed [{min_duration}, {max_duration}]s for {kind} ({path.name})"
        )
    if rms <= min_rms:
        errors.append(f"RMS energy too low ({rms:.6f} <= {min_rms}) in {path.name} (silent/near-silent)")
    if peak <= min_peak:
        errors.append(f"Peak amplitude too low ({peak:.6f} <= {min_peak}) in {path.name}")
    if active_dur < min_active_duration_sec or active_ratio < min_active_ratio:
        errors.append(
            f"Insufficient active audio energy (active_dur={active_dur:.4f}s < {min_active_duration_sec}s or "
            f"active_ratio={active_ratio:.4f} < {min_active_ratio}) in {path.name} (spike-in-silence / near-silent)"
        )
    if clip >= max_clip_ratio:
        errors.append(
            f"Hard clipping ratio too high ({clip:.6f} >= {max_clip_ratio}) in {path.name}"
        )
    if near_clip >= 0.05 or (rms >= 0.65 and crest_factor < 1.35):
        errors.append(
            f"Severe clipping / brickwall saturation detected (near_clip={near_clip:.4f}, rms={rms:.4f}, crest_factor={crest_factor:.2f}) in {path.name}"
        )
    if dead_air > max_dead_air_sec:
        errors.append(
            f"Prolonged dead-air gap {dead_air:.2f}s > {max_dead_air_sec:.2f}s in {path.name}"
        )
    if kind == "bgm" and dead_air_ratio >= max_dead_air_ratio:
        errors.append(
            f"Excessive dead-air duty cycle ({dead_air_ratio:.3f} >= {max_dead_air_ratio:.2f}) in {path.name}"
        )

    return {"ok": len(errors) == 0, "path": str(path), "errors": errors, "metrics": decoded}


def validate_bgm_manifest(manifest: Any) -> list[str]:
    errors: list[str] = []
    if not isinstance(manifest, dict):
        return ["bgm/manifest.json root must be a JSON object"]

    tracks = manifest.get("tracks")
    if isinstance(tracks, list):
        by_id: dict[str, dict[str, Any]] = {}
        for idx, entry in enumerate(tracks):
            if not isinstance(entry, dict):
                errors.append(f"bgm/manifest.json tracks[{idx}] must be an object")
                continue
            tid = entry.get("id")
            if not isinstance(tid, str) or not tid:
                errors.append(f"bgm/manifest.json tracks[{idx}] missing non-empty string 'id'")
                continue
            if tid in by_id:
                errors.append(f"bgm/manifest.json tracks[{idx}] duplicate id '{tid}'")
                continue
            by_id[tid] = entry

        for tid, expected_file in zip(CANONICAL_BGM_IDS, CANONICAL_BGM_FILES):
            entry = by_id.get(tid)
            if not entry:
                errors.append(f"bgm/manifest.json tracks missing canonical id '{tid}'")
                continue
            actual_file = entry.get("file") or entry.get("filename")
            if not actual_file and isinstance(entry.get("url"), str):
                actual_file = Path(entry["url"].split("?", 1)[0]).name
            if actual_file != expected_file:
                errors.append(
                    f"bgm/manifest.json track '{tid}' expected file '{expected_file}', got {actual_file!r}"
                )
            url = entry.get("url")
            if url is not None and (not isinstance(url, str) or not url.split("?", 1)[0].endswith(f"/{expected_file}")):
                errors.append(
                    f"bgm/manifest.json track '{tid}' has unexpected url {url!r}"
                )
    elif isinstance(tracks, dict):
        for tid, expected_file in zip(CANONICAL_BGM_IDS, CANONICAL_BGM_FILES):
            entry = tracks.get(tid)
            if entry is None:
                errors.append(f"bgm/manifest.json tracks missing canonical id '{tid}'")
                continue
            if isinstance(entry, dict):
                actual_file = entry.get("file") or entry.get("filename")
                if not actual_file and isinstance(entry.get("url"), str):
                    actual_file = Path(entry["url"].split("?", 1)[0]).name
                url = entry.get("url")
                if url is not None and (
                    not isinstance(url, str) or not url.split("?", 1)[0].endswith(f"/{expected_file}")
                ):
                    errors.append(
                        f"bgm/manifest.json track '{tid}' has unexpected url {url!r}"
                    )
            elif isinstance(entry, str):
                actual_file = Path(entry.split("?", 1)[0]).name
            else:
                actual_file = None
            if actual_file != expected_file:
                errors.append(
                    f"bgm/manifest.json track '{tid}' expected file '{expected_file}', got {actual_file!r}"
                )
    else:
        errors.append("bgm/manifest.json missing structured 'tracks' list or object")
    return errors


def check_web_bgm_assets(repo_root: Path) -> dict[str, Any]:
    bgm_dir = repo_root / "frontend" / "public" / "autochess-audio" / "bgm"
    errors: list[str] = []
    if not bgm_dir.is_dir():
        errors.append(f"Missing Web BGM directory: {bgm_dir}")
        return {"id": "T1.A.1", "name": "Web BGM MP3s & manifest.json", "ok": False, "errors": errors}

    for fname in CANONICAL_BGM_FILES:
        fpath = bgm_dir / fname
        if not fpath.is_file() or fpath.stat().st_size == 0:
            errors.append(f"Missing or empty Web BGM file: {fpath}")

    manifest_path = bgm_dir / "manifest.json"
    if not manifest_path.is_file():
        errors.append(f"Missing Web BGM manifest: {manifest_path}")
    else:
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            errors.extend(validate_bgm_manifest(manifest))
        except Exception as exc:
            errors.append(f"Invalid bgm/manifest.json: {exc}")

    return {"id": "T1.A.1", "name": "Web BGM MP3s & manifest.json", "ok": len(errors) == 0, "errors": errors}


def check_minigame_subpackages(repo_root: Path, subpkg_cap_bytes: int = 2 * 1024 * 1024) -> dict[str, Any]:
    static_dir = repo_root / "minigame" / "static"
    game_json_path = static_dir / "game.json"
    errors: list[str] = []
    if not game_json_path.is_file():
        errors.append(f"Missing minigame/static/game.json: {game_json_path}")
        return {"id": "T1.A.2", "name": "MiniGame game.json subpackages", "ok": False, "errors": errors}

    try:
        game_cfg = json.loads(game_json_path.read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"Invalid JSON in minigame/static/game.json: {exc}")
        return {"id": "T1.A.2", "name": "MiniGame game.json subpackages", "ok": False, "errors": errors}

    subpkgs = game_cfg.get("subpackages")
    if not isinstance(subpkgs, list) or len(subpkgs) < 3:
        errors.append("minigame/static/game.json missing 'subpackages' list with >= 3 BGM subpackages")
        subpkgs_by_root: dict[str, dict[str, Any]] = {}
    else:
        subpkgs_by_root = {}
        for entry in subpkgs:
            if isinstance(entry, dict) and entry.get("root"):
                root_key = str(entry["root"]).strip("/")
                subpkgs_by_root[root_key] = entry

    for root_name, spec in SUBPKG_LAYOUT.items():
        entry = subpkgs_by_root.get(root_name)
        if not entry:
            errors.append(f"game.json subpackages missing root '{root_name}'")
        elif entry.get("name") != spec["name"]:
            errors.append(f"game.json subpackage '{root_name}' expected name '{spec['name']}', got {entry.get('name')!r}")

        pkg_dir = static_dir / root_name
        if not pkg_dir.is_dir():
            errors.append(f"Missing subpackage directory: {pkg_dir}")
            continue
        stub_js = pkg_dir / "game.js"
        if not stub_js.is_file():
            errors.append(f"Missing subpackage stub game.js: {stub_js}")
        for mp3 in spec["files"]:
            mp3_path = pkg_dir / mp3
            if not mp3_path.is_file() or mp3_path.stat().st_size == 0:
                errors.append(f"Missing or empty subpackage BGM file: {mp3_path}")
        pkg_size = dir_size_bytes(pkg_dir)
        if pkg_size >= subpkg_cap_bytes:
            errors.append(f"Subpackage {root_name} exceeds {subpkg_cap_bytes} bytes: {pkg_size}")

    return {"id": "T1.A.2", "name": "MiniGame game.json subpackages", "ok": len(errors) == 0, "errors": errors}


def check_album_archive(archive_dir: Path | None = None) -> dict[str, Any]:
    target = archive_dir or DEFAULT_ARCHIVE_DIR
    errors: list[str] = []
    if not target.is_dir():
        errors.append(f"Missing Album Archive directory: {target}")
        return {"id": "T1.A.3", "name": "Album Archive folder & literal (inst.) naming", "ok": False, "errors": errors}

    for expected_name in CANONICAL_ARCHIVE_MP3S:
        fpath = target / expected_name
        if not fpath.is_file() or fpath.stat().st_size == 0:
            errors.append(f"Missing or empty archive MP3: {fpath}")

    all_files = [p for p in target.rglob("*") if p.is_file()]
    if not all_files:
        errors.append(f"Album Archive directory is empty: {target}")
    for p in all_files:
        if "(inst.)" not in p.name:
            errors.append(
                f"Archive file violates hard rule — basename missing exact literal '(inst.)' (case-sensitive): {p.relative_to(target)}"
            )
        if p.stat().st_size == 0:
            errors.append(f"Archive file is 0 bytes (empty intermediate/output): {p.relative_to(target)}")

    return {
        "id": "T1.A.3",
        "name": "Album Archive folder & literal (inst.) naming",
        "ok": len(errors) == 0,
        "errors": errors,
        "file_count": len(all_files),
    }


def check_sfx_parity(repo_root: Path) -> dict[str, Any]:
    web_dir = repo_root / "frontend" / "public" / "autochess-audio"
    mg_dir = repo_root / "minigame" / "static" / "assets" / "audio"
    errors: list[str] = []

    for wav in CORE_SFX_WAVS:
        if not (web_dir / wav).is_file():
            errors.append(f"Missing Web core SFX: {web_dir / wav}")
        if not (mg_dir / wav).is_file():
            errors.append(f"Missing MiniGame core SFX: {mg_dir / wav}")

    web_menu_dir = web_dir / "menu"
    mg_menu_dir = mg_dir / "menu"
    web_menu_wavs = sorted(p.name for p in web_menu_dir.glob("*.wav")) if web_menu_dir.is_dir() else []
    mg_menu_wavs = sorted(p.name for p in mg_menu_dir.glob("*.wav")) if mg_menu_dir.is_dir() else []

    if not web_menu_wavs:
        errors.append(f"Missing Web menu SFX WAVs in {web_menu_dir}")
    if not mg_menu_wavs:
        errors.append(f"Missing MiniGame menu SFX WAVs in {mg_menu_dir}")
    if web_menu_wavs and mg_menu_wavs and set(web_menu_wavs) != set(mg_menu_wavs):
        errors.append(f"Menu SFX mismatch between Web {web_menu_wavs} and MiniGame {mg_menu_wavs}")

    return {
        "id": "T1.A.4",
        "name": "Core SFX (12) & Menu SFX parity across Web & MiniGame",
        "ok": len(errors) == 0,
        "errors": errors,
        "web_menu_wavs": web_menu_wavs,
        "minigame_menu_wavs": mg_menu_wavs,
    }


def check_all_audio_decode(repo_root: Path, archive_dir: Path | None = None) -> dict[str, Any]:
    target_archive = archive_dir or DEFAULT_ARCHIVE_DIR
    errors: list[str] = []
    results: list[dict[str, Any]] = []

    web_dir = repo_root / "frontend" / "public" / "autochess-audio"
    mg_dir = repo_root / "minigame" / "static" / "assets" / "audio"
    mg_static = repo_root / "minigame" / "static"

    audio_jobs: list[tuple[Path, str]] = []
    # Web BGM & SFX
    for f in sorted((web_dir / "bgm").glob("*.mp3")) if (web_dir / "bgm").is_dir() else []:
        audio_jobs.append((f, "bgm"))
    for f in sorted(web_dir.rglob("*.wav")) if web_dir.is_dir() else []:
        audio_jobs.append((f, "sfx"))
    # MiniGame SFX & Subpkg BGM
    for f in sorted(mg_dir.rglob("*.wav")) if mg_dir.is_dir() else []:
        audio_jobs.append((f, "sfx"))
    for sub in sorted(mg_static.glob("subpkg-bgm-*")):
        for f in sorted(sub.rglob("*.mp3")):
            audio_jobs.append((f, "bgm"))
    # Album Archive audio files (canonical MP3s require [60, 240]s; non-canonical stems still must decode & be non-silent)
    if target_archive.is_dir():
        for ext in ("*.mp3", "*.wav", "*.ogg", "*.flac"):
            for f in sorted(target_archive.rglob(ext)):
                is_canonical = f.name in CANONICAL_ARCHIVE_MP3S or (
                    f.parent == target_archive and f.suffix.lower() == ".mp3"
                )
                audio_jobs.append((f, "bgm" if is_canonical else "stem"))

    bgm_count = sum(1 for _, k in audio_jobs if k == "bgm")
    if bgm_count < 15:
        errors.append(
            f"Expected >= 15 BGM files across Web (5) + MiniGame (5) + Archive (5), found {bgm_count}"
        )

    for fpath, kind in audio_jobs:
        res = validate_audio_file(fpath, kind=kind)
        results.append({"file": str(fpath), "kind": kind, "ok": res["ok"], "metrics": res["metrics"], "errors": res["errors"]})
        if not res["ok"]:
            errors.extend(res["errors"])

    return {
        "id": "T1.A.5",
        "name": "FFmpeg PCM decode, duration, RMS/peak, dead-air & clipping audit",
        "ok": len(errors) == 0,
        "errors": errors,
        "checked_files": len(audio_jobs),
        "bgm_files": bgm_count,
    }


def _union_main_size_bytes(mg_static: Path, mg_dist: Path, exclude_prefixes: tuple[str, ...]) -> int:
    """Sum max(static_size, dist_size) per relative path so stale dist/ cannot mask oversized static/ assets."""
    sizes_by_rel: dict[str, int] = {}
    for root in (mg_static, mg_dist):
        if not root.exists():
            continue
        for item in root.rglob("*"):
            if not item.is_file():
                continue
            rel = item.relative_to(root).as_posix()
            if any(rel == pref or rel.startswith(pref + "/") for pref in exclude_prefixes):
                continue
            sz = item.stat().st_size
            if sz > sizes_by_rel.get(rel, 0):
                sizes_by_rel[rel] = sz
    return sum(sizes_by_rel.values())


def check_package_budgets(
    repo_root: Path,
    audio_dir_cap: int = 250 * 1024,
    subpkg_cap: int = 2 * 1024 * 1024,
    main_cap: int = 4 * 1024 * 1024,
    total_cap: int = 30 * 1024 * 1024,
) -> dict[str, Any]:
    errors: list[str] = []
    mg_audio_dir = repo_root / "minigame" / "static" / "assets" / "audio"
    mg_static = repo_root / "minigame" / "static"
    mg_dist = repo_root / "minigame" / "dist"

    sfx_bytes = dir_size_bytes(mg_audio_dir)
    if sfx_bytes > audio_dir_cap:
        errors.append(f"minigame/static/assets/audio/ size {sfx_bytes} > {audio_dir_cap} bytes (250 KB)")

    subpkg_prefixes = tuple(SUBPKG_LAYOUT.keys())
    subpkg_sizes: dict[str, int] = {}
    for name in SUBPKG_LAYOUT:
        sz = max(dir_size_bytes(mg_static / name), dir_size_bytes(mg_dist / name))
        subpkg_sizes[name] = sz
        if sz >= subpkg_cap:
            errors.append(f"{name} size {sz} >= {subpkg_cap} bytes (2 MB)")

    static_main_bytes = dir_size_bytes(mg_static, exclude_prefixes=subpkg_prefixes)
    dist_main_bytes = dir_size_bytes(mg_dist, exclude_prefixes=subpkg_prefixes)
    main_bytes = _union_main_size_bytes(mg_static, mg_dist, exclude_prefixes=subpkg_prefixes)
    total_bytes = main_bytes + sum(subpkg_sizes.values())

    if main_bytes >= main_cap:
        errors.append(
            f"MiniGame main package (union static+dist) size {main_bytes} >= {main_cap} bytes (4 MB)"
        )
    if total_bytes >= total_cap:
        errors.append(
            f"MiniGame total package (main + subpkgs) size {total_bytes} >= {total_cap} bytes (30 MB)"
        )

    return {
        "id": "T1.A.6",
        "name": "MiniGame SFX, subpackage, main package & total size budgets",
        "ok": len(errors) == 0,
        "errors": errors,
        "sizes": {
            "sfx_bytes": sfx_bytes,
            "subpackages": subpkg_sizes,
            "static_main_bytes": static_main_bytes,
            "dist_main_bytes": dist_main_bytes,
            "main_bytes": main_bytes,
            "total_bytes": total_bytes,
            "measured_roots": [str(mg_static), str(mg_dist)],
        },
    }


def run_all_tier1_assets(repo_root: Path, archive_dir: Path | None = None) -> dict[str, Any]:
    tests = [
        check_web_bgm_assets(repo_root),
        check_minigame_subpackages(repo_root),
        check_album_archive(archive_dir),
        check_sfx_parity(repo_root),
        check_all_audio_decode(repo_root, archive_dir),
        check_package_budgets(repo_root),
    ]
    passed = sum(1 for t in tests if t["ok"])
    return {
        "tier": 1,
        "suite": "assets",
        "passed": passed,
        "failed": len(tests) - passed,
        "total": len(tests),
        "ok": passed == len(tests),
        "tests": tests,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Audio probe and Tier 1 asset checker")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_val = sub.add_parser("validate-file")
    p_val.add_argument("path")
    p_val.add_argument("--kind", choices=["bgm", "sfx"], default="sfx")
    p_val.add_argument("--min-duration", type=float, default=None)
    p_val.add_argument("--max-duration", type=float, default=None)

    p_arch = sub.add_parser("check-archive")
    p_arch.add_argument("path")

    p_budget = sub.add_parser("check-budget")
    p_budget.add_argument("repo_root")
    p_budget.add_argument("--subpkg-cap", type=int, default=2 * 1024 * 1024)

    p_manifest = sub.add_parser("check-manifest")
    p_manifest.add_argument("path")

    p_tier1 = sub.add_parser("tier1")
    p_tier1.add_argument("repo_root")
    p_tier1.add_argument("--archive-dir", default=None)

    args = parser.parse_args()
    if args.cmd == "validate-file":
        res = validate_audio_file(
            Path(args.path),
            kind=args.kind,
            min_duration=args.min_duration,
            max_duration=args.max_duration,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["ok"] else 1
    if args.cmd == "check-archive":
        res = check_album_archive(Path(args.path))
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["ok"] else 1
    if args.cmd == "check-budget":
        res = check_package_budgets(Path(args.repo_root), subpkg_cap=args.subpkg_cap)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["ok"] else 1
    if args.cmd == "check-manifest":
        mpath = Path(args.path)
        try:
            data = json.loads(mpath.read_text(encoding="utf-8"))
            errs = validate_bgm_manifest(data)
        except Exception as exc:
            errs = [f"Invalid bgm/manifest.json: {exc}"]
        res = {"ok": len(errs) == 0, "path": str(mpath), "errors": errs}
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["ok"] else 1
    if args.cmd == "tier1":
        arch = Path(args.archive_dir) if args.archive_dir else None
        res = run_all_tier1_assets(Path(args.repo_root), archive_dir=arch)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["ok"] else 1
    return 2


if __name__ == "__main__":
    sys.exit(main())
