"""Generate original deterministic, short mono PCM cues; no external samples."""

import json
import math
import random
import shutil
import struct
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SAMPLE_RATE = 22050

# Standard tonal UI/progression cues (duration, stepped frequencies)
TONAL_CUES = {
    'click': (0.06, [880]),
    'purchase': (0.19, [659, 988]),
    'reroll': (0.16, [330, 440, 550]),
    'sell': (0.18, [988, 659]),
    'drop': (0.10, [220, 440]),
    'merge': (0.42, [523, 659, 784, 1046]),
    'summon': (0.30, [392, 587, 784]),
    'augment': (0.32, [587, 740, 880]),
    'win': (0.56, [523, 659, 784, 1046]),
    'lose': (0.42, [440, 349, 262]),
}


def _soft_clip(x: float) -> float:
    return math.tanh(x * 1.25) * 0.88


def _synth_tonal(duration: float, notes: list[float]) -> list[float]:
    n = round(duration * SAMPLE_RATE)
    out: list[float] = []
    for i in range(n):
        t = i / SAMPLE_RATE
        index = min(len(notes) - 1, int(t / duration * len(notes)))
        hz = notes[index]
        envelope = min(1.0, t / 0.008) * (1.0 - t / duration) ** 1.8
        value = (
            (math.sin(math.tau * hz * t) + 0.18 * math.sin(math.tau * hz * 2 * t))
            * envelope
            * 0.32
        )
        out.append(value)
    return out


def _synth_hit() -> list[float]:
    """Punchy sub-bass thump + crisp transient slap (0.10s)."""
    duration = 0.10
    n = round(duration * SAMPLE_RATE)
    rng = random.Random(1001)
    out: list[float] = []
    phase = 0.0
    lp = 0.0
    for i in range(n):
        t = i / SAMPLE_RATE
        # Exponential pitch drop 230 Hz -> 56 Hz for physical weight
        freq = 56.0 + 174.0 * math.exp(-t * 42.0)
        phase += math.tau * freq / SAMPLE_RATE
        body = math.sin(phase) * math.exp(-t * 28.0) * 0.72
        # Crisp initial impact noise transient (first ~22ms)
        raw = rng.uniform(-1.0, 1.0)
        lp = lp * 0.62 + raw * 0.38
        hp = raw - lp
        snap = (lp * 0.55 + hp * 0.45) * math.exp(-t * 115.0) * 0.65
        attack = min(1.0, t / 0.0025)
        tail = min(1.0, (duration - t) / 0.012)
        out.append(_soft_clip((body + snap) * attack * tail * 0.92))
    return out


def _synth_hit_crit() -> list[float]:
    """Heavy double-layered impact + sharp metallic crystalline crack (0.16s)."""
    duration = 0.16
    n = round(duration * SAMPLE_RATE)
    rng = random.Random(2002)
    out: list[float] = []
    phase = 0.0
    lp = 0.0
    for i in range(n):
        t = i / SAMPLE_RATE
        freq = 48.0 + 240.0 * math.exp(-t * 36.0)
        phase += math.tau * freq / SAMPLE_RATE
        sub = (math.sin(phase) + 0.32 * math.sin(phase * 2.0)) * math.exp(-t * 19.0) * 0.68
        # Bright metallic ring overtones for critical strike clarity
        ring = (
            0.55 * math.sin(math.tau * 1340.0 * t)
            + 0.35 * math.sin(math.tau * 2020.0 * t)
            + 0.20 * math.sin(math.tau * 2890.0 * t)
        ) * math.exp(-t * 32.0) * 0.36
        raw = rng.uniform(-1.0, 1.0)
        lp = lp * 0.55 + raw * 0.45
        crack = (raw - lp * 0.4) * math.exp(-t * 82.0) * 0.68
        attack = min(1.0, t / 0.002)
        tail = min(1.0, (duration - t) / 0.016)
        out.append(_soft_clip((sub + ring + crack) * attack * tail * 0.96))
    return out


def _synth_block() -> list[float]:
    """Crisp metallic/energy parry clink with tight decay (0.12s)."""
    duration = 0.12
    n = round(duration * SAMPLE_RATE)
    rng = random.Random(3003)
    out: list[float] = []
    for i in range(n):
        t = i / SAMPLE_RATE
        clang = (
            0.50 * math.sin(math.tau * 920.0 * t)
            + 0.42 * math.sin(math.tau * 1495.0 * t)
            + 0.28 * math.sin(math.tau * 2340.0 * t)
            + 0.18 * math.sin(math.tau * 3420.0 * t)
        ) * math.exp(-t * 34.0) * 0.58
        ping = rng.uniform(-1.0, 1.0) * math.exp(-t * 150.0) * 0.42
        attack = min(1.0, t / 0.0018)
        tail = min(1.0, (duration - t) / 0.014)
        out.append(_soft_clip((clang + ping) * attack * tail * 0.9))
    return out


def _synth_ko() -> list[float]:
    """Deep resonant finisher boom + shattering burst tail (0.28s)."""
    duration = 0.28
    n = round(duration * SAMPLE_RATE)
    rng = random.Random(4004)
    out: list[float] = []
    phase = 0.0
    lp = 0.0
    for i in range(n):
        t = i / SAMPLE_RATE
        freq = 38.0 + 148.0 * math.exp(-t * 17.0)
        phase += math.tau * freq / SAMPLE_RATE
        boom = (math.sin(phase) + 0.28 * math.sin(phase * 1.5)) * math.exp(-t * 10.5) * 0.78
        raw = rng.uniform(-1.0, 1.0)
        lp = lp * 0.72 + raw * 0.28
        shatter = lp * math.exp(-t * 24.0) * 0.52 + (raw - lp) * math.exp(-t * 68.0) * 0.45
        shimmer = math.sin(math.tau * (780.0 - 420.0 * t / duration) * t) * math.exp(-t * 18.0) * 0.16
        attack = min(1.0, t / 0.0025)
        tail = min(1.0, (duration - t) / 0.025)
        out.append(_soft_clip((boom + shatter + shimmer) * attack * tail * 0.96))
    return out


def _synth_cast() -> list[float]:
    """Energetic rising astral chime + whoosh release for ultimates (0.22s)."""
    duration = 0.22
    n = round(duration * SAMPLE_RATE)
    rng = random.Random(5005)
    out: list[float] = []
    phase = 0.0
    lp = 0.0
    for i in range(n):
        t = i / SAMPLE_RATE
        p = t / duration
        freq = 360.0 + 620.0 * (p ** 1.4)
        phase += math.tau * freq / SAMPLE_RATE
        chord = (
            0.55 * math.sin(phase)
            + 0.30 * math.sin(phase * 1.5)
            + 0.22 * math.sin(math.tau * 880.0 * t)
        ) * math.sin(min(1.0, p) * math.pi) ** 0.7 * 0.48
        raw = rng.uniform(-1.0, 1.0)
        lp = lp * 0.78 + raw * 0.22
        whoosh = (raw - lp) * (math.sin(min(1.0, p) * math.pi) ** 1.2) * 0.24
        tail = min(1.0, (duration - t) / 0.02)
        out.append(_soft_clip((chord + whoosh) * tail * 0.88))
    return out


IMPACT_SYNTHS = {
    'hit': _synth_hit,
    'hit_crit': _synth_hit_crit,
    'block': _synth_block,
    'ko': _synth_ko,
    'cast': _synth_cast,
}


def _write_wav(path: Path, floats: list[float]) -> None:
    samples = bytearray()
    for value in floats:
        clamped = max(-0.98, min(0.98, value))
        samples.extend(struct.pack('<h', round(clamped * 32767)))
    with wave.open(str(path), 'wb') as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(SAMPLE_RATE)
        output.writeframes(samples)


def generate():
    directory = ROOT / 'minigame/static/assets/audio'
    directory.mkdir(parents=True, exist_ok=True)
    manifest = {
        'origin': 'Original additive & percussion synthesis; generated by generate_motion_audio.py',
        'sample_rate': SAMPLE_RATE,
        'cues': {},
    }
    all_names = [
        'click', 'purchase', 'reroll', 'sell', 'drop', 'merge',
        'cast', 'hit', 'hit_crit', 'block', 'ko', 'summon',
        'augment', 'win', 'lose',
    ]
    for name in all_names:
        if name in IMPACT_SYNTHS:
            floats = IMPACT_SYNTHS[name]()
            duration = round(len(floats) / SAMPLE_RATE, 2)
        else:
            duration, notes = TONAL_CUES[name]
            floats = _synth_tonal(duration, notes)
        target = directory / f'{name}.wav'
        _write_wav(target, floats)
        manifest['cues'][name] = {'duration': duration, 'bytes': target.stat().st_size}

    total = sum(cue['bytes'] for cue in manifest['cues'].values())
    assert total <= 200 * 1024, total
    manifest['total_bytes'] = total
    (directory / 'manifest.json').write_text(
        json.dumps(manifest, indent=2) + '\n', encoding='utf-8'
    )
    browser = ROOT / 'frontend/public/autochess-audio'
    browser.mkdir(parents=True, exist_ok=True)
    for target in directory.iterdir():
        if target.is_file():
            shutil.copyfile(target, browser / target.name)
    print(f'{len(all_names)} cues, {total} bytes per platform')


if __name__ == '__main__':
    generate()
