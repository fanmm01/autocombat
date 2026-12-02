"""Track 16: 《在濒临毁灭的大地上（Inst.）》 — 112 BPM C minor Dark/Psychedelic Rock (~129 s)."""

from __future__ import annotations

from scripts.assets.bgm_engine import (
    PartSpec,
    TrackScoreBuilder,
    chord_pitches,
    closest_bass,
)

PARTS: list[PartSpec] = [
    PartSpec('P1', 'Overdriven Guitar', 'ODG.', 30, 1, 'G', 1, 0.48, -12.5, 0.28),
    PartSpec('P2', 'Clean Delay Guitar', 'ClnG.', 28, 2, 'G', 1, -0.48, -5.0, 0.54),
    PartSpec('P3', 'Picked Bass', 'Bass', 35, 3, 'F', 1, -0.05, -6.5, 0.12),
    PartSpec('P4', 'Solo Piano', 'Pno.', 1, 4, 'GF', 2, 0.00, -1.5, 0.30),
    PartSpec('P5', 'Sweep Pad', 'SPad', 96, 5, 'G', 1, 0.00, -14.5, 0.58),
    PartSpec('P6', 'Warm Pad', 'WPad', 90, 6, 'G', 1, 0.00, -16.0, 0.56),
    PartSpec('P7', 'Timpani', 'Timp.', 48, 7, 'F', 1, -0.18, -8.5, 0.36),
    PartSpec('P8', 'French Horn', 'Hn.', 61, 8, 'G', 1, -0.42, -11.0, 0.44),
    PartSpec('P9', 'Trombone', 'Tbn.', 58, 9, 'F', 1, 0.52, -11.5, 0.44),
    PartSpec('P10', 'Strings Fast', 'Str.', 49, 11, 'G', 1, -0.35, -6.5, 0.44),
    PartSpec('P11', 'Strings Tremolo', 'Trem.', 45, 12, 'G', 1, 0.35, -8.5, 0.46),
    PartSpec('P12', 'Drum Kit Power', 'Dr.', 17, 10, 'P', 1, 0.00, -7.5, 0.20, is_drum=True),
]

CHORDS: dict[int, str] = {
    # Sec A: Storm Rise & E1 Lament (m.1-10)
    1: 'Cm',
    2: 'Cm',
    3: 'G7/B',
    4: 'Cm',
    5: 'Fm',
    6: 'Abmaj7',
    7: 'G7sus4',
    8: 'G7',
    9: 'Cm',
    10: 'G7',
    # Sec B: Dark Rock Entry on E1 + E2 (m.11-26)
    11: 'G7/B',
    12: 'Cm',
    13: 'Fm',
    14: 'G7',
    15: 'Cm',
    16: 'Gm/Bb',
    17: 'Abmaj7',
    18: 'Fm7',
    19: 'Cm',
    20: 'G7',
    21: 'Cm',
    22: 'Abmaj7',
    23: 'Fm7',
    24: 'G',
    25: 'Ab',
    26: 'G7',
    # Sec C: E3 Extended Symphonic-Rock Climax (m.27-46)
    27: 'Cm',
    28: 'G7/B',
    29: 'Abmaj7',
    30: 'Fm7',
    31: 'Cm',
    32: 'Am7',
    33: 'Fm',
    34: 'G7',
    35: 'Cm',
    36: 'Abmaj7',
    37: 'Bb',
    38: 'Gm',
    39: 'Cm',
    40: 'Abmaj7',
    41: 'Bb',
    42: 'C',
    43: 'G/B',
    44: 'Am',
    45: 'Fm',
    46: 'Cm',
    # Sec D: E2 Final Surge & Low Bass Outro (m.47-60)
    47: 'Cm',
    48: 'Abmaj7',
    49: 'Bb',
    50: 'G7',
    51: 'Cm',
    52: 'Ab',
    53: 'G7sus4',
    54: 'G7',
    55: 'Cm',
    56: 'Abmaj7',
    57: 'Fm',
    58: 'G7sus4',
    59: 'Cm',
    60: 'Am',
}


def _rock_drums(sb: TrackScoreBuilder, mn: int, mode: str) -> None:
    """Power Drum Kit patterns: 'storm', 'drive', 'climax', 'outro'."""
    if mode == 'storm':
        sb.add_drum('P12', mn, 0, 24, 42)
        sb.add_drum('P12', mn, 48, 24, 46)
        sb.add_drum('P12', mn, 72, 24, 42)
        return
    if mode == 'outro':
        sb.add_drum('P12', mn, 0, 48, 37)
        return
    for k in range(8):
        pos = k * 12
        hits = [47 if (mode == 'climax' and k % 4 == 0) else 43]
        if k == 0 and mn in (11, 15, 27, 47, 51):
            hits.append(50)
        if k in (0, 3, 4, 6):
            hits.append(37)
        if k in (2, 6):
            hits.append(39)
        sb.add_drum('P12', mn, pos, 12, hits)


def _bass_drive(sb: TrackScoreBuilder, mn: int, sym: str, heavy: bool = True) -> None:
    b = closest_bass(sym, lo=28, hi=42)
    if not heavy:
        sb.add_note('P3', mn, 0, 96, b)
        return
    for k in range(8):
        p = b + (12 if k in (3, 7) else 0)
        sb.add_note('P3', mn, k * 12, 12, p)


def _piano_storm(sb: TrackScoreBuilder, mn: int, sym: str, storm: bool = True) -> None:
    b = closest_bass(sym, lo=31, hi=43)
    tones = chord_pitches(sym, lo=48, hi=67)
    if not storm:
        sb.add_note('P4', mn, 0, 96, [b, b + 12], staff=2)
        return
    sb.add_note('P4', mn, 0, 48, [b, b + 12], staff=2)
    sb.add_note('P4', mn, 48, 48, [b, b + 12], staff=2)
    if len(tones) >= 3:
        seq = [tones[0], tones[1], tones[2], tones[1]] * 4
        for k, p in enumerate(seq):
            sb.add_note('P4', mn, k * 6, 6, p, staff=1)


def _place_melody(
    sb: TrackScoreBuilder, pids: list[str], bars: dict[int, list[tuple[int, int, int]]]
) -> None:
    for mn, notes in bars.items():
        for on, du, p in notes:
            for pid in pids:
                sb.add_note(pid, mn, on, du, p)


def build_score() -> TrackScoreBuilder:
    total = 60
    meters = {1: (4, 4)}
    tempos = {1: (112.0, False), 55: (104.0, False)}
    harmonies = {mn: [(0, sym)] for mn, sym in CHORDS.items()}
    sb = TrackScoreBuilder(
        title='16 - 在濒临毁灭的大地上 (inst.)',
        composer='张诗谣 / 久未至 · 《如梦人生的百日finale》',
        parts=PARTS,
        total_measures=total,
        meters=meters,
        key_changes={1: -3},  # C minor
        tempo_changes=tempos,
        harmonies=harmonies,
    )

    # Dynamics & expression
    sb.add_dyn('P5', 1, 0, 'pp')
    sb.add_dyn('P11', 1, 0, 'pp')
    sb.add_dyn('P7', 1, 0, 'p')
    sb.add_dyn('P12', 1, 0, 'p')
    sb.add_dyn('P2', 3, 0, 'mp')
    sb.add_word('P2', 1, 0, '暴雨与深海回升 — Storm Swell')
    sb.add_wedge('P5', 7, 0, 'crescendo')
    sb.add_wedge('P11', 7, 0, 'crescendo')

    sb.add_dyn('P1', 11, 0, 'mf')
    sb.add_dyn('P2', 11, 0, 'mf')
    sb.add_dyn('P3', 11, 0, 'f')
    sb.add_dyn('P12', 11, 0, 'f')
    sb.add_dyn('P4', 11, 0, 'mf')
    sb.add_dyn('P4', 11, 0, 'mf', staff=2)
    sb.add_word('P1', 11, 0, 'Dark Rock Entry — E1 & E2')

    sb.add_dyn('P1', 15, 0, 'f')
    sb.add_dyn('P10', 15, 0, 'f')
    sb.add_dyn('P8', 19, 0, 'f')
    sb.add_dyn('P9', 19, 0, 'f')

    sb.add_dyn('P1', 27, 0, 'ff')
    sb.add_dyn('P2', 27, 0, 'f')
    sb.add_dyn('P4', 27, 0, 'ff')
    sb.add_dyn('P4', 27, 0, 'ff', staff=2)
    sb.add_dyn('P10', 27, 0, 'ff')
    sb.add_dyn('P11', 27, 0, 'f')
    sb.add_dyn('P7', 27, 0, 'ff')
    sb.add_dyn('P8', 27, 0, 'ff')
    sb.add_dyn('P9', 27, 0, 'ff')
    sb.add_dyn('P12', 27, 0, 'ff')
    sb.add_word('P1', 27, 0, 'E3 Symphonic-Rock Climax')

    sb.add_dyn('P6', 47, 0, 'mf')
    sb.add_dyn('P1', 47, 0, 'ff')
    sb.add_wedge('P3', 55, 0, 'diminuendo')
    sb.add_dyn('P3', 55, 0, 'mp')
    sb.add_dyn('P4', 55, 0, 'p', staff=2)
    sb.add_dyn('P12', 55, 0, 'p')
    sb.add_dyn('P5', 55, 0, 'pp')
    sb.add_word('P3', 55, 0, '（低沉的，低音）— Low Bass Outro')
    sb.add_dyn('P3', 59, 0, 'pp')
    sb.add_dyn('P4', 59, 0, 'pp', staff=2)

    # Exact E1 motif (bak/16-*.txt:4-6): D4 E4 B3 | B3 C4 D4 Eb4 C4 B3 | F4 G4 Ab4 | D4 E4 F4 | B3 G3
    e1_intro = {
        3: [(0, 48, 62), (48, 24, 64), (72, 24, 59)],  # D4 E4 B3
        4: [(0, 24, 59), (24, 12, 60), (36, 12, 62), (48, 24, 63), (72, 12, 60), (84, 12, 59)],
        5: [(0, 24, 65), (24, 24, 67), (48, 48, 68)],  # F4 G4 Ab4
        6: [(0, 24, 62), (24, 24, 64), (48, 48, 65)],  # D4 E4 F4
        7: [(0, 48, 59), (48, 48, 55)],  # B3 G3
        8: [(0, 96, 55)],
    }
    _place_melody(sb, ['P2'], e1_intro)

    e1_rock = {
        11: [(0, 48, 62), (48, 24, 64), (72, 24, 59)],
        12: [(0, 24, 59), (24, 12, 60), (36, 12, 62), (48, 24, 63), (72, 12, 60), (84, 12, 59)],
        13: [(0, 24, 65), (24, 24, 67), (48, 24, 68), (72, 24, 65)],
        14: [(0, 48, 59), (48, 48, 55)],
    }
    _place_melody(sb, ['P1', 'P2'], e1_rock)

    # Exact E2 motif (bak/16-*.txt:8-11)
    e2_main = {
        15: [(0, 24, 67), (24, 24, 72), (48, 12, 72), (60, 12, 71), (72, 24, 74)],
        16: [(0, 24, 74), (24, 24, 72), (48, 48, 75)],
        17: [(0, 24, 75), (24, 24, 74), (48, 24, 77), (72, 24, 77)],
        18: [(0, 48, 75), (48, 48, 79)],
        19: [(0, 24, 77), (24, 24, 75), (48, 24, 74), (72, 24, 75)],
        20: [(0, 48, 72), (48, 48, 67)],
        21: [(0, 24, 77), (24, 24, 75), (48, 24, 74), (72, 12, 72), (84, 12, 71)],
        22: [(0, 48, 79), (48, 48, 55)],
        23: [(0, 24, 67), (24, 24, 67), (48, 24, 67), (72, 24, 67)],
        24: [(0, 24, 68), (24, 12, 68), (36, 12, 68), (48, 24, 68), (72, 12, 68), (84, 12, 68)],
        25: [(0, 48, 68), (48, 48, 67)],
        26: [(0, 48, 79), (48, 48, 55)],
    }
    _place_melody(sb, ['P1', 'P2'], e2_main)

    # Exact E3 extended motif (ep4.txt:21-22 + bak/16-*.txt:14-18)
    e3_climax = {
        27: [(0, 24, 67), (24, 24, 65), (48, 48, 63)],  # G4 F4 Eb4
        28: [(0, 24, 63), (24, 24, 62), (48, 24, 60), (72, 12, 60), (84, 12, 59)],
        29: [(0, 24, 60), (24, 24, 62), (48, 48, 68)],  # C4 D4 Ab4
        30: [(0, 24, 67), (24, 24, 65), (48, 24, 68), (72, 24, 67)],
        31: [(0, 24, 65), (24, 12, 65), (36, 12, 64), (48, 24, 65), (72, 24, 67)],
        # Extended E3: 5 6 7 8 | 1 2 3 4
        32: [(0, 24, 67), (24, 24, 69), (48, 24, 71), (72, 24, 72)],
        33: [(0, 24, 60), (24, 24, 62), (48, 24, 64), (72, 24, 65)],
        # 4 3 4 5 1 1 3- 5 6- 4 44 5 6- 7- 5 5
        34: [(0, 24, 65), (24, 24, 64), (48, 24, 65), (72, 24, 67)],
        35: [(0, 24, 60), (24, 24, 60), (48, 24, 63), (72, 24, 67)],
        36: [(0, 24, 68), (24, 24, 65), (48, 12, 65), (60, 12, 65), (72, 24, 67)],
        37: [(0, 24, 68), (24, 24, 70), (48, 24, 67), (72, 24, 67)],
        # 5 6- 7- 1 1 1 2 2 2 3 (Picardy/Phrygian surge!)
        38: [(0, 24, 67), (24, 24, 68), (48, 24, 70), (72, 24, 72)],
        39: [(0, 24, 72), (24, 24, 72), (48, 24, 74), (72, 24, 74)],
        40: [(0, 48, 74), (48, 48, 76)],  # D5 -> E5 peak
        # 2 1 21 71 76 7 6 5 6 5 4 3- 5 2 5 1 (cascading descent)
        41: [(0, 24, 74), (24, 24, 72), (48, 12, 74), (60, 12, 72), (72, 12, 71), (84, 12, 72)],
        42: [(0, 12, 71), (12, 12, 69), (24, 24, 71), (48, 24, 69), (72, 24, 67)],
        43: [(0, 24, 69), (24, 24, 67), (48, 24, 65), (72, 24, 63)],
        44: [(0, 24, 67), (24, 24, 62), (48, 24, 67), (72, 24, 60)],
        45: [(0, 48, 60), (48, 48, 63)],
        46: [(0, 96, 60)],
    }
    _place_melody(sb, ['P1', 'P2', 'P10'], e3_climax)

    # Final E2 heroic return (m.47-54)
    e2_reprise = {
        47: [(0, 24, 67), (24, 24, 72), (48, 12, 72), (60, 12, 71), (72, 24, 74)],
        48: [(0, 24, 74), (24, 24, 72), (48, 48, 75)],
        49: [(0, 24, 75), (24, 24, 74), (48, 24, 77), (72, 24, 79)],
        50: [(0, 48, 77), (48, 48, 74)],
        51: [(0, 24, 77), (24, 24, 75), (48, 24, 74), (72, 24, 72)],
        52: [(0, 48, 79), (48, 48, 68)],
        53: [(0, 48, 67), (48, 48, 79)],
        54: [(0, 96, 72)],
    }
    _place_melody(sb, ['P1', 'P10'], e2_reprise)

    # Texture & Rhythm realization across all 60 measures
    for mn in range(1, 61):
        sym = CHORDS[mn]
        if mn <= 10:
            # Sec A: Storm pad + Timpani roll + Strings tremolo
            sb.add_note('P5', mn, 0, 96, chord_pitches(sym, lo=48, hi=67)[:3])
            sb.add_note('P11', mn, 0, 96, chord_pitches(sym, lo=55, hi=72)[:3])
            sb.add_note('P7', mn, 0, 96, closest_bass(sym, lo=36, hi=48), trem=2)
            _rock_drums(sb, mn, 'storm')
        elif mn <= 26:
            # Sec B: Dark Rock groove
            _rock_drums(sb, mn, 'drive')
            _bass_drive(sb, mn, sym, heavy=True)
            _piano_storm(sb, mn, sym, storm=(mn >= 19))
            sb.add_note('P6', mn, 0, 96, chord_pitches(sym, lo=48, hi=64)[:3])
            if mn >= 15:
                sb.add_note('P10', mn, 0, 96, chord_pitches(sym, lo=60, hi=75)[:2])
            if mn >= 19:
                hn = chord_pitches(sym, lo=52, hi=64)
                if hn:
                    sb.add_note('P8', mn, 0, 96, hn[0])
                sb.add_note('P9', mn, 0, 96, closest_bass(sym, lo=40, hi=52))
        elif mn <= 46:
            # Sec C: E3 Full Symphonic-Rock Climax
            _rock_drums(sb, mn, 'climax')
            _bass_drive(sb, mn, sym, heavy=True)
            _piano_storm(sb, mn, sym, storm=True)
            sb.add_note('P11', mn, 0, 96, chord_pitches(sym, lo=60, hi=76)[:3])
            sb.add_note('P7', mn, 0, 48, closest_bass(sym, lo=36, hi=48), artic='accent')
            sb.add_note('P7', mn, 48, 48, closest_bass(sym, lo=36, hi=48), artic='accent')
            hn = chord_pitches(sym, lo=52, hi=64)
            if hn:
                sb.add_note('P8', mn, 0, 96, hn[0])
            sb.add_note('P9', mn, 0, 96, closest_bass(sym, lo=40, hi=52), artic='accent')
        elif mn <= 54:
            # Sec D part 1: E2 final surge
            _rock_drums(sb, mn, 'climax')
            _bass_drive(sb, mn, sym, heavy=True)
            _piano_storm(sb, mn, sym, storm=True)
            sb.add_note('P6', mn, 0, 96, chord_pitches(sym, lo=48, hi=64)[:3])
            hn = chord_pitches(sym, lo=52, hi=64)
            if hn:
                sb.add_note('P8', mn, 0, 96, hn[0])
            sb.add_note('P9', mn, 0, 96, closest_bass(sym, lo=40, hi=52))
            sb.add_note('P7', mn, 0, 48, closest_bass(sym, lo=36, hi=48), artic='accent')
        else:
            # Sec D part 2: （低沉的，低音）— Low Bass Outro (m.55-60)
            _rock_drums(sb, mn, 'outro')
            _bass_drive(sb, mn, sym, heavy=False)
            _piano_storm(sb, mn, sym, storm=False)
            sb.add_note('P5', mn, 0, 96, [36, 43, 48])  # dark low C drone

    return sb
