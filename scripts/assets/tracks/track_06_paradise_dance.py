"""Track 06: 《天堂漫游舞》 — 120 BPM Psychedelic Pop adapting 02-tmp MusicXML draft (~116 s)."""

from __future__ import annotations

from scripts.assets.bgm_engine import (
    PartSpec,
    TrackScoreBuilder,
    chord_pitches,
    closest_bass,
)

PARTS: list[PartSpec] = [
    PartSpec('P1', 'Flute (Lead)', 'Fl.', 74, 1, 'G', 1, -0.10, -3.5, 0.42),
    PartSpec('P2', 'Rhodes EP', 'E.P.', 5, 2, 'G', 1, 0.28, -6.5, 0.42),
    PartSpec('P3', 'Clean Delay Guitar', 'ClnG.', 28, 3, 'G', 1, -0.48, -4.5, 0.56),
    PartSpec('P4', 'Celesta', 'Cel.', 9, 4, 'G', 1, 0.42, -4.5, 0.54),
    PartSpec('P5', 'Music Box', 'MBox', 11, 5, 'G', 1, -0.35, -6.0, 0.50),
    PartSpec('P6', 'Fingered Bass', 'Bass', 34, 6, 'F', 1, -0.05, -6.5, 0.12),
    PartSpec('P7', 'Warm Pad', 'WPad', 90, 7, 'G', 1, 0.00, -14.5, 0.58),
    PartSpec('P8', 'Space Voice Pad', 'SPad', 92, 8, 'G', 1, 0.00, -16.0, 0.62),
    PartSpec('P9', 'Strings Fast', 'Str.', 49, 9, 'G', 1, 0.00, -9.0, 0.46),
    PartSpec('P10', 'Drum Kit Standard', 'Dr.', 1, 10, 'P', 1, 0.00, -7.5, 0.18, is_drum=True),
]


def _midi(note_s: str) -> int:
    """Convert e.g. 'C#4', 'Eb5', 'B#3', 'G3' to MIDI pitch."""
    base_pc = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
    step = note_s[0]
    if len(note_s) >= 3 and note_s[1] in ('#', 'b'):
        alt = 1 if note_s[1] == '#' else -1
        oct_val = int(note_s[2:])
    else:
        alt = 0
        oct_val = int(note_s[1:])
    return (oct_val + 1) * 12 + base_pc[step] + alt


def _place_draft_bar(
    sb: TrackScoreBuilder,
    mn: int,
    tokens: list[tuple[str | None, int]],
    lead_pid: str = 'P1',
    echo_pid: str | None = 'P4',
    oct_shift: int = 0,
) -> None:
    """Place exact 02-tmp melody bar (durations in DIV=48 units -> halved to DIV=24)."""
    cursor = 0
    for note_s, dur48 in tokens:
        du = dur48 // 2
        if note_s is not None:
            p = _midi(note_s) + oct_shift
            sb.add_note(lead_pid, mn, cursor, du, p)
            if echo_pid is not None:
                sb.add_note(echo_pid, mn, cursor, du, min(96, p + 12))
        cursor += du


def _rhodes_arp(
    sb: TrackScoreBuilder, mn: int, spans: list[tuple[int, int, str]], active: bool = True
) -> None:
    """Lush Psychedelic Pop Rhodes broken arpeggio pattern."""
    for st, du, sym in spans:
        tones = chord_pitches(sym, lo=55, hi=79)
        if not tones:
            continue
        if not active:
            sb.add_note('P2', mn, st, du, tones[:3])
            continue
        step = 12 if du >= 24 else 6
        idx = 0
        pos = st
        while pos < st + du:
            seg = min(step, st + du - pos)
            if idx % 4 == 0:
                p = tones[: min(3, len(tones))]
            else:
                p = tones[idx % len(tones)]
            sb.add_note('P2', mn, pos, seg, p)
            pos += seg
            idx += 1


def _guitar_shimmer(sb: TrackScoreBuilder, mn: int, spans: list[tuple[int, int, str]]) -> None:
    """Clean Delay Guitar dotted-8th/8th psychedelic shimmer."""
    for st, du, sym in spans:
        tones = chord_pitches(sym, lo=60, hi=84)
        if not tones:
            continue
        pos = st
        idx = 0
        while pos < st + du:
            seg = min(18 if idx % 2 == 0 else 6, st + du - pos)
            if seg in (18, 12, 6):
                sb.add_note('P3', mn, pos, seg, tones[(idx * 2) % len(tones)])
            pos += seg
            idx += 1


def _bass_groove(
    sb: TrackScoreBuilder, mn: int, spans: list[tuple[int, int, str]], driving: bool = True
) -> None:
    for st, du, sym in spans:
        b = closest_bass(sym, lo=31, hi=47)
        if not driving or du < 24:
            sb.add_note('P6', mn, st, du, b)
        elif du == 24:
            sb.add_note('P6', mn, st, 18, b)
            sb.add_note('P6', mn, st + 18, 6, b + 12)
        else:
            # Syncopated pop bass line
            sb.add_note('P6', mn, st, 18, b)
            sb.add_note('P6', mn, st + 18, 6, b + 7)
            if du >= 48:
                sb.add_note('P6', mn, st + 24, 12, b + 12)
                sb.add_note('P6', mn, st + 36, du - 36, b)


def _pop_drums(sb: TrackScoreBuilder, mn: int, mlen: int, mode: str) -> None:
    """Standard Drum Kit: 'intro', 'verse', 'groove', 'halftime', 'crash'."""
    if mode == 'intro':
        for pos in range(0, mlen, 12):
            sb.add_drum('P10', mn, pos, 12, 43)
        return
    if mode == 'verse':
        for pos in range(0, mlen, 12):
            hits = [43]
            if pos in (0, 36) and pos < mlen:
                hits.append(37)
            if pos in (24, 72) and pos < mlen:
                hits.append(38)  # rimshot
            sb.add_drum('P10', mn, pos, 12, hits)
        return
    if mode == 'halftime':
        for pos in range(0, mlen, 12):
            hits = [43 if pos % 24 == 0 else 44]
            if pos == 0:
                hits.append(37)
            if pos == 48 and mlen >= 72:
                hits.append(39)
            sb.add_drum('P10', mn, pos, 12, hits)
        return
    # Full Psychedelic Pop 4/4 (or 7/8) groove
    for pos in range(0, mlen, 12):
        hits = [47 if pos == mlen - 12 else 43]
        if pos == 0 and mode == 'crash':
            hits.append(50)
        if pos in (0, 36, 48) and pos < mlen:
            hits.append(37)
        if pos in (24, 72) and pos < mlen:
            hits.append(39)
        sb.add_drum('P10', mn, pos, 12, hits)


def build_score() -> TrackScoreBuilder:
    # 59 measures total (~115s at 120 BPM)
    total = 59
    meters: dict[int, tuple[int, int]] = {
        1: (4, 4),
        5: (2, 4),
        6: (4, 4),
        9: (7, 8),
        10: (4, 4),
        27: (7, 8),
        28: (2, 4),
        29: (4, 4),
        58: (4, 4),
    }
    keys: dict[int, int] = {
        1: 0,  # C major
        24: 2,  # D major
        30: 4,  # E major
        37: 2,  # D major
        41: 6,  # F# major (身处异乡)
        49: -4,  # Ab major (再转个圈)
    }

    # Exact bar-by-bar chord spans (onset_div24, dur_div24, chord)
    chords: dict[int, list[tuple[int, int, str]]] = {
        # Intro (m.1-4, C maj)
        1: [(0, 48, 'Cmaj7'), (48, 48, 'G/B')],
        2: [(0, 48, 'E7/G#'), (48, 48, 'Am7')],
        3: [(0, 48, 'Fmaj7'), (48, 48, 'C/E')],
        4: [(0, 48, 'Dm7'), (48, 48, 'G9sus4')],
        # Pickup (m.5, 2/4)
        5: [(0, 48, 'Cmaj7')],
        # Chorus 1 (m.6-14, C maj, exact 02-tmp m.2-10)
        6: [(0, 48, 'Cmaj7'), (48, 48, 'G/B')],
        7: [(0, 48, 'E7/G#'), (48, 48, 'Am7')],
        8: [(0, 48, 'Fmaj7'), (48, 48, 'C/E')],
        9: [(0, 48, 'E7/G#'), (48, 36, 'Dm7/G')],  # 7/8 (84 ticks)
        10: [(0, 48, 'Cmaj7'), (48, 48, 'G/B')],
        11: [(0, 48, 'E7/G#'), (48, 48, 'Am7')],
        12: [(0, 48, 'Fmaj7'), (48, 48, 'C/G')],
        13: [(0, 36, 'Dm7'), (36, 12, 'E7/G#'), (48, 48, 'G9sus4')],
        14: [(0, 48, 'Cmaj7'), (48, 48, 'Am7')],
        # Verse (m.15-23, Cloud / Hourglass / Moon / Vortex -> mod D maj)
        15: [(0, 48, 'Em7'), (48, 48, 'Fmaj7')],
        16: [(0, 48, 'G6'), (48, 48, 'Am7')],
        17: [(0, 48, 'Dm7'), (48, 48, 'G9sus4')],
        18: [(0, 48, 'Fmaj7'), (48, 48, 'Em7')],
        19: [(0, 48, 'Am7'), (48, 48, 'Fmaj7')],
        20: [(0, 48, 'Dm7'), (48, 48, 'G7')],
        21: [(0, 48, 'Cmaj7'), (48, 48, 'F#m7b5')],
        22: [(0, 48, 'Abmaj7'), (48, 48, 'Eb/G')],
        23: [(0, 48, 'A7sus4'), (48, 48, 'A7')],
        # Chorus 2 (m.24-28, D maj, exact 02-tmp m.27-31)
        24: [(0, 48, 'Dmaj7'), (48, 48, 'A/C#')],
        25: [(0, 48, 'F#7/A#'), (48, 48, 'Bm7')],
        26: [(0, 48, 'Gmaj7'), (48, 48, 'D/F#')],
        27: [(0, 48, 'F#7/A#'), (48, 36, 'Em7/A')],  # 7/8
        28: [(0, 48, 'Dmaj7')],  # 2/4
        # Bridge transition into Chain-Verse (m.29, B7 -> E maj)
        29: [(0, 48, 'Gmaj7'), (48, 48, 'B7')],
        # Chain-Verse Carnival (m.30-39, E maj -> D maj, exact 02-tmp m.32-45)
        30: [(0, 48, 'Emaj7'), (48, 48, 'B/D#')],
        31: [(0, 48, 'G#7/C'), (48, 48, 'C#m7')],
        32: [(0, 48, 'Amaj7'), (48, 48, 'E/B')],
        33: [(0, 36, 'F#m7'), (36, 12, 'G#7/C'), (48, 48, 'B9sus4')],
        34: [(0, 48, 'Emaj7'), (48, 48, 'B/D#')],
        35: [(0, 48, 'C#m7'), (48, 48, 'Amaj7')],
        36: [(0, 48, 'B9sus4'), (48, 48, 'E')],
        37: [(0, 48, 'F#m7'), (48, 48, 'Bm7')],  # D maj
        38: [(0, 48, 'Gmaj7'), (48, 48, 'D/F#')],
        39: [(0, 24, 'Bm7'), (24, 24, 'F#7/A#'), (48, 48, 'Bm7')],
        40: [(0, 48, 'A7sus4'), (48, 48, 'C#7')],  # lift to F# maj
        # Chorus 3 "身处异乡" Chill (m.41-48, F# maj, exact 02-tmp m.56-63)
        41: [(0, 48, 'F#maj7'), (48, 48, 'C#/F')],
        42: [(0, 48, 'G#m7'), (48, 48, 'D#m7')],
        43: [(0, 48, 'Bmaj7'), (48, 48, 'F#/A#')],
        44: [(0, 48, 'C#7'), (48, 48, 'F#maj7')],
        45: [(0, 48, 'F#maj7'), (48, 48, 'C#/F')],
        46: [(0, 48, 'G#m7'), (48, 48, 'D#m7')],
        47: [(0, 48, 'Bmaj7'), (48, 48, 'C#9sus4')],
        48: [(0, 36, 'G#m7'), (36, 12, 'C7'), (48, 48, 'Eb7')],  # lift to Ab maj!
        # Chorus 4 & Spinning Outro (m.49-59, Ab maj, exact 02-tmp m.64-74)
        49: [(0, 48, 'Abmaj7'), (48, 48, 'Eb/G')],
        50: [(0, 48, 'C7/E'), (48, 48, 'Fm7')],
        51: [(0, 48, 'Abmaj7'), (48, 48, 'Dbmaj7')],
        52: [(0, 48, 'Dbmaj7'), (48, 48, 'Fm7')],
        53: [(0, 48, 'Eb/G'), (48, 48, 'Bbm7')],
        54: [(0, 48, 'Ab/Eb'), (48, 48, 'Dbmaj7')],
        55: [(0, 48, 'Bbm7'), (48, 48, 'Eb9sus4')],
        56: [(0, 48, 'Abmaj7'), (48, 48, 'Eb/G')],
        57: [(0, 48, 'Fm7'), (48, 48, 'Eb9sus4')],
        58: [(0, 48, 'Dbmaj7'), (48, 48, 'Eb9sus4')],
        59: [(0, 96, 'Abadd9')],
    }

    harmonies = {mn: [(st, sym) for st, _, sym in spans] for mn, spans in chords.items()}
    sb = TrackScoreBuilder(
        title='06 - 天堂漫游舞 (inst.)',
        composer='张诗谣 / 久未至 · 《如梦人生的百日finale》',
        parts=PARTS,
        total_measures=total,
        meters=meters,
        key_changes=keys,
        tempo_changes={1: (120.0, False)},
        harmonies=harmonies,
    )

    # Dynamics & expression
    sb.add_dyn('P2', 1, 0, 'mp')
    sb.add_dyn('P3', 1, 0, 'mp')
    sb.add_dyn('P5', 1, 0, 'mp')
    sb.add_dyn('P7', 1, 0, 'pp')
    sb.add_dyn('P10', 1, 0, 'mp')
    sb.add_word('P1', 1, 0, 'Psychedelic Pop, luminous & buoyant')

    sb.add_dyn('P1', 5, 0, 'mf')
    sb.add_dyn('P4', 5, 0, 'mf')
    sb.add_dyn('P6', 6, 0, 'mf')
    sb.add_dyn('P10', 6, 0, 'mf')
    sb.add_dyn('P9', 6, 0, 'mp')

    sb.add_dyn('P1', 15, 0, 'mp')
    sb.add_dyn('P10', 15, 0, 'mp')
    sb.add_wedge('P1', 21, 0, 'crescendo')
    sb.add_dyn('P1', 24, 0, 'f')
    sb.add_dyn('P4', 24, 0, 'f')
    sb.add_dyn('P6', 24, 0, 'f')
    sb.add_dyn('P9', 24, 0, 'mf')
    sb.add_dyn('P10', 24, 0, 'f')

    sb.add_dyn('P1', 30, 0, 'f')
    sb.add_word('P1', 30, 0, 'Neon Carnival')
    sb.add_dyn('P1', 41, 0, 'mf')
    sb.add_dyn('P8', 41, 0, 'mp')
    sb.add_dyn('P10', 41, 0, 'mp')
    sb.add_word('P1', 41, 0, '身处异乡 — Cosmic Chill')

    sb.add_dyn('P1', 49, 0, 'f')
    sb.add_dyn('P9', 49, 0, 'f')
    sb.add_dyn('P10', 49, 0, 'f')
    sb.add_word('P1', 49, 0, '再转个圈 玩赏')
    sb.add_wedge('P1', 56, 0, 'diminuendo')
    sb.add_dyn('P5', 57, 0, 'mp')
    sb.add_dyn('P4', 57, 0, 'pp')
    sb.add_dyn('P7', 57, 0, 'pp')

    # Intro (m.1-4): Music Box + Rhodes + Delay Guitar sparkle
    for mn in range(1, 5):
        spans = chords[mn]
        _rhodes_arp(sb, mn, spans)
        _guitar_shimmer(sb, mn, spans)
        sb.add_note('P7', mn, 0, 96, chord_pitches(spans[0][2], lo=57, hi=72)[:3])
        _pop_drums(sb, mn, 96, 'intro')
        tones = chord_pitches(spans[0][2], lo=72, hi=88)
        for k in range(4):
            sb.add_note('P5', mn, k * 24, 24, tones[k % len(tones)])

    # Exact 02-tmp lead melody mapping
    melody_bars: dict[int, list[tuple[str | None, int]]] = {
        5: [(None, 48), ('C4', 24), ('D4', 24)],
        6: [
            ('E4', 48),
            ('G3', 48),
            ('E4', 12),
            ('F4', 12),
            ('G4', 12),
            ('G4', 24),
            ('F4', 12),
            ('E4', 12),
            ('D4', 12),
        ],
        7: [
            ('E4', 48),
            ('G#3', 48),
            ('E4', 12),
            ('F4', 12),
            ('G4', 12),
            ('G4', 12),
            ('G4', 12),
            ('F4', 12),
            ('E4', 12),
            ('D4', 12),
        ],
        8: [
            ('E4', 48),
            ('E4', 24),
            ('E4', 12),
            ('D4', 12),
            ('C4', 24),
            ('D4', 24),
            ('E4', 24),
            ('G3', 24),
        ],
        9: [('G#3', 24), ('F4', 24), ('E4', 24), ('D4', 24), ('D4', 24), ('D4', 24), ('C4', 24)],
        10: [
            ('E4', 48),
            ('G3', 48),
            ('E4', 12),
            ('F4', 12),
            ('G4', 12),
            ('G4', 12),
            ('G4', 12),
            ('F4', 12),
            ('E4', 12),
            ('D4', 12),
        ],
        11: [
            ('E4', 48),
            ('G#3', 48),
            ('E4', 12),
            ('F4', 12),
            ('G4', 12),
            ('G4', 12),
            ('G4', 12),
            ('A4', 12),
            ('E4', 12),
            ('D4', 12),
        ],
        12: [
            ('E4', 48),
            ('E4', 36),
            ('C4', 12),
            ('C4', 16),
            ('D4', 16),
            ('E4', 16),
            ('E4', 16),
            ('D4', 16),
            ('C4', 16),
        ],
        13: [('A3', 72), ('G#3', 24), ('G3', 36), ('G3', 12), ('F4', 18), ('E4', 18), ('D4', 12)],
        14: [('D4', 24), ('D4', 6), ('C4', 48), ('C4', 18), ('C4', 96)],
        # Verse (m.15-23)
        15: [
            ('G3', 72),
            ('E3', 12),
            ('G3', 12),
            ('C4', 12),
            ('E4', 12),
            ('D4', 12),
            ('C4', 12),
            ('G4', 24),
            ('G4', 24),
        ],
        16: [('B3', 48), ('G4', 24), ('F4', 24), ('E4', 24), ('D4', 24), ('C4', 24), ('D4', 24)],
        17: [('B3', 48), ('D4', 24), ('C4', 72), ('B3', 24), ('C4', 24)],
        18: [('A4', 96), ('A4', 24), ('A4', 12), ('G4', 24), ('F4', 12), ('G4', 24)],
        19: [
            ('G4', 72),
            ('G3', 12),
            ('F4', 12),
            ('E4', 12),
            ('D4', 12),
            ('E4', 24),
            ('F4', 24),
            ('A4', 24),
        ],
        20: [
            ('G4', 48),
            ('E4', 36),
            ('G4', 12),
            ('B3', 12),
            ('C4', 12),
            ('D4', 12),
            ('E4', 12),
            ('F4', 24),
            ('G4', 24),
        ],
        21: [
            ('B4', 24),
            ('C5', 12),
            ('A4', 48),
            ('G4', 12),
            ('C4', 24),
            ('D4', 24),
            ('E4', 24),
            ('D4', 24),
        ],
        22: [('Eb5', 48), ('F5', 48), ('G5', 48), ('Eb5', 48)],
        23: [('A5', 96), ('A5', 72), ('D4', 12), ('E4', 12)],
        # Chorus 2 (m.24-28, D maj)
        24: [
            ('F#4', 48),
            ('A3', 48),
            ('F#4', 12),
            ('G4', 12),
            ('A4', 12),
            ('A4', 24),
            ('G4', 12),
            ('F#4', 12),
            ('E4', 12),
        ],
        25: [
            ('F#4', 48),
            ('A#3', 48),
            ('F#4', 12),
            ('G4', 12),
            ('A4', 12),
            ('A4', 12),
            ('A4', 12),
            ('G4', 12),
            ('F#4', 12),
            ('E4', 12),
        ],
        26: [
            ('F#4', 48),
            ('F#4', 24),
            ('F#4', 12),
            ('E4', 12),
            ('D4', 24),
            ('E4', 24),
            ('F#4', 24),
            ('A3', 24),
        ],
        27: [('A#3', 24), ('G4', 24), ('F#4', 24), ('E4', 24), ('E4', 24), ('E4', 24), ('D4', 24)],
        28: [('F#4', 48), ('A3', 48)],
        29: [('G4', 48), ('A4', 24), ('B4', 24), ('G#4', 48), ('F#4', 48)],
        # Chain-Verse Carnival (m.30-40, E maj -> D maj)
        30: [
            ('G#4', 48),
            ('B#3', 48),
            ('G#4', 12),
            ('A4', 12),
            ('B4', 12),
            ('B4', 12),
            ('B4', 12),
            ('C#5', 12),
            ('G#4', 12),
            ('F#4', 12),
        ],
        31: [
            ('G#4', 48),
            ('G#4', 36),
            ('E4', 12),
            ('E4', 16),
            ('F#4', 16),
            ('G#4', 16),
            ('G#4', 16),
            ('F#4', 16),
            ('E4', 16),
        ],
        32: [
            ('C#4', 72),
            ('B#3', 24),
            ('B3', 36),
            ('B3', 12),
            ('A4', 18),
            ('G#4', 18),
            ('F#4', 12),
        ],
        33: [('F#4', 24), ('F#4', 6), ('E4', 48), ('E4', 18), ('E4', 96)],
        34: [
            ('G#4', 48),
            ('G#4', 48),
            ('G#4', 12),
            ('A4', 12),
            ('B4', 24),
            ('B4', 12),
            ('A4', 12),
            ('G#4', 24),
        ],
        35: [
            ('A4', 48),
            ('A4', 48),
            ('A4', 16),
            ('B4', 16),
            ('C#5', 16),
            ('C#5', 16),
            ('B4', 16),
            ('A4', 16),
        ],
        36: [
            ('B4', 48),
            ('B4', 48),
            ('B4', 24),
            ('B4', 12),
            ('B4', 12),
            ('B4', 16),
            ('A4', 16),
            ('G#4', 16),
        ],
        37: [('A4', 6), ('G#4', 6), ('E4', 72), ('E4', 12), ('A3', 48), ('B3', 24), ('D4', 24)],
        38: [
            ('F#4', 48),
            ('F#4', 16),
            ('E4', 16),
            ('D4', 16),
            ('D4', 16),
            ('C#4', 16),
            ('B3', 16),
            ('A3', 24),
            ('G3', 24),
        ],
        39: [('B3', 48), ('A#3', 48), ('F#4', 96)],
        40: [('F#4', 96), ('F#4', 72), ('G#4', 24)],
        # Chorus 3 "身处异乡" Chill (m.41-48, F# maj)
        41: [
            ('A#4', 48),
            ('C#4', 48),
            ('A#4', 12),
            ('B4', 12),
            ('C#5', 12),
            ('C#5', 24),
            ('B4', 12),
            ('A#4', 12),
            ('G#4', 12),
        ],
        42: [
            ('A#4', 48),
            ('C4', 48),
            ('A#4', 12),
            ('B4', 12),
            ('C#5', 12),
            ('C#5', 12),
            ('C#5', 12),
            ('B4', 12),
            ('A#4', 12),
            ('G#4', 12),
        ],
        43: [
            ('A#4', 48),
            ('A#4', 24),
            ('A#4', 12),
            ('G#4', 12),
            ('F#4', 24),
            ('G#4', 24),
            ('A#4', 24),
            ('C#4', 24),
        ],
        44: [
            ('C4', 24),
            ('B4', 24),
            ('A#4', 24),
            ('G#4', 24),
            ('G#4', 32),
            ('G#4', 32),
            ('F#4', 32),
        ],
        45: [
            ('A#4', 48),
            ('C#4', 48),
            ('A#4', 12),
            ('B4', 12),
            ('C#5', 12),
            ('C#5', 12),
            ('C#5', 12),
            ('B4', 12),
            ('A#4', 12),
            ('G#4', 12),
        ],
        46: [
            ('A#4', 48),
            ('C4', 48),
            ('A#4', 12),
            ('B4', 12),
            ('C#5', 12),
            ('C#5', 12),
            ('C#5', 12),
            ('D#5', 12),
            ('A#4', 12),
            ('G#4', 12),
        ],
        47: [
            ('A#4', 48),
            ('A#4', 36),
            ('A#4', 12),
            ('A#4', 16),
            ('B4', 16),
            ('C#5', 16),
            ('C#5', 16),
            ('B4', 16),
            ('A#4', 16),
        ],
        48: [
            ('F#4', 72),
            ('C4', 24),
            ('C#4', 36),
            ('C#4', 12),
            ('B4', 18),
            ('A#4', 18),
            ('G#4', 12),
        ],
        # Chorus 4 & Spinning Outro (m.49-59, Ab maj)
        49: [
            ('C5', 48),
            ('Eb4', 48),
            ('C5', 12),
            ('Db5', 12),
            ('Eb5', 12),
            ('Eb5', 24),
            ('Db5', 12),
            ('C5', 12),
            ('Bb4', 12),
        ],
        50: [
            ('C5', 48),
            ('E4', 48),
            ('C5', 12),
            ('Db5', 12),
            ('Eb5', 12),
            ('Eb5', 24),
            ('Db5', 12),
            ('C5', 12),
            ('Bb4', 12),
        ],
        51: [
            ('C5', 48),
            ('C5', 48),
            ('C5', 16),
            ('Db5', 16),
            ('Eb5', 16),
            ('Eb5', 16),
            ('Db5', 16),
            ('C5', 16),
        ],
        52: [('F5', 96), ('F5', 96)],
        53: [
            ('G4', 48),
            ('F5', 48),
            ('F5', 12),
            ('Eb5', 12),
            ('Db5', 12),
            ('Db5', 12),
            ('Db5', 12),
            ('C5', 12),
            ('Db5', 12),
            ('Eb5', 12),
        ],
        54: [
            ('Eb5', 48),
            ('Bb4', 48),
            ('Eb5', 12),
            ('Eb5', 12),
            ('Eb5', 12),
            ('Eb5', 12),
            ('Eb5', 12),
            ('D5', 12),
            ('Eb5', 12),
            ('F5', 12),
        ],
        55: [('F5', 48), ('C5', 48), ('C5', 48), ('F5', 16), ('G5', 16), ('Ab5', 16)],
        56: [('Bb5', 72), ('Bb5', 24), ('Bb5', 48), ('Eb5', 16), ('F5', 16), ('G5', 16)],
        57: [('Ab5', 96), ('G5', 96)],
    }

    for mn in range(5, 60):
        _, _, mlen = sb.get_meter(mn)
        spans = chords[mn]
        _rhodes_arp(sb, mn, spans, active=(mn < 58))
        _guitar_shimmer(sb, mn, spans)
        if mn >= 6:
            _bass_groove(sb, mn, spans, driving=(mn < 57))

        # Pad layer (Warm Pad in C/D/E/Ab, Space Voice in F# "身处异乡")
        pad_pid = 'P8' if 41 <= mn <= 48 else 'P7'
        sb.add_note(pad_pid, mn, 0, mlen, chord_pitches(spans[0][2], lo=57, hi=72)[:3])

        # Strings Fast swell on big choruses
        if (6 <= mn <= 14) or (24 <= mn <= 40) or (49 <= mn <= 57):
            str_tones = chord_pitches(spans[0][2], lo=67, hi=84)[:3]
            sb.add_note('P9', mn, 0, mlen, str_tones)

        # Drums
        if 6 <= mn <= 14:
            _pop_drums(sb, mn, mlen, 'crash' if mn == 6 else 'groove')
        elif 15 <= mn <= 23:
            _pop_drums(sb, mn, mlen, 'verse')
        elif 24 <= mn <= 40:
            _pop_drums(sb, mn, mlen, 'crash' if mn in (24, 30) else 'groove')
        elif 41 <= mn <= 48:
            _pop_drums(sb, mn, mlen, 'halftime')
        elif 49 <= mn <= 57:
            _pop_drums(sb, mn, mlen, 'crash' if mn == 49 else 'groove')

        # Melody placement
        if mn in melody_bars:
            oct_shift = 12 if mn in (5, 6, 7, 8, 9, 10, 11, 12, 13, 14) else 0
            # Keep Flute in bright singing register (G4..C6)
            echo = 'P4' if mn not in range(15, 22) else None
            _place_draft_bar(
                sb, mn, melody_bars[mn], lead_pid='P1', echo_pid=echo, oct_shift=oct_shift
            )
            if 41 <= mn <= 48:
                # Music Box trades soft cosmic sparkle
                tones = chord_pitches(spans[0][2], lo=74, hi=90)
                if tones:
                    sb.add_note('P5', mn, 48, 24, tones[-1])
        else:
            # m.58-59: Spinning Music Box + Celesta outro ("再转个圈 玩赏 — 无穷远的天亮")
            if mn == 58:
                # Spinning circular arpeggio Ab-Bb-C-Eb-F-Eb-C-Bb
                spin = [80, 82, 84, 87, 89, 87, 84, 82]
                for idx, p in enumerate(spin):
                    sb.add_note('P5', mn, idx * 12, 12, p)
                    if idx % 2 == 0:
                        sb.add_note('P4', mn, idx * 12, 24, p)
            else:
                # m.59: Final Abadd9 shimmer fade
                sb.add_note('P5', mn, 0, 24, 80)
                sb.add_note('P5', mn, 24, 24, 82)
                sb.add_note('P5', mn, 48, 48, 84)
                sb.add_note('P4', mn, 0, 96, [75, 80, 82, 84])
                sb.add_note('P1', mn, 0, 96, 80)

    return sb
