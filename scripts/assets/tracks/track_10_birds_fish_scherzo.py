"""Track 10: 《花鸟鱼谐谑曲（Inst.）》 — 138 BPM 3/4 Romantic chamber Scherzo (~108 s)."""

from __future__ import annotations

from scripts.assets.bgm_engine import (
    PartSpec,
    TrackScoreBuilder,
    chord_pitches,
    closest_bass,
)

PARTS: list[PartSpec] = [
    PartSpec('P1', 'Flute (啾啾主奏)', 'Fl.', 74, 1, 'G', 1, -0.18, -2.5, 0.44),
    PartSpec('P2', 'Clarinet', 'Cl.', 72, 2, 'G', 1, 0.24, -5.5, 0.42),
    PartSpec('P3', 'French Horn', 'Hn.', 61, 3, 'G', 1, -0.45, -11.0, 0.44),
    PartSpec('P4', 'Dulcimer (扬琴)', 'Dulc.', 16, 4, 'G', 1, 0.42, -7.5, 0.48),
    PartSpec('P5', 'Celesta', 'Cel.', 9, 5, 'G', 1, -0.42, -5.0, 0.52),
    PartSpec('P6', 'Violin I', 'Vln1', 41, 6, 'G', 1, -0.55, -6.5, 0.44),
    PartSpec('P7', 'Viola', 'Vla.', 42, 7, 'C', 1, 0.18, -7.5, 0.44),
    PartSpec('P8', 'Violoncello (水流)', 'Vc.', 43, 8, 'F', 1, 0.45, -4.5, 0.40),
    PartSpec('P9', 'Strings Pizzicato', 'Pizz.', 46, 9, 'G', 1, 0.00, -7.0, 0.38),
    PartSpec('P10', 'Triangle & Insects', 'Tri.', 1, 10, 'P', 1, 0.30, -8.0, 0.45, is_drum=True),
]

CHORDS: dict[int, str] = {
    # Sec A: 百鸟啭林 (G major, m.1-26)
    1: 'G',
    2: 'G',
    3: 'C/G',
    4: 'D7/G',
    5: 'G',
    6: 'D/F#',
    7: 'Em7',
    8: 'Bm7',
    9: 'Cmaj7',
    10: 'G/B',
    11: 'Am7',
    12: 'D7',
    13: 'G',
    14: 'Em7',
    15: 'Am7',
    16: 'D7',
    17: 'G',
    18: 'B7/F#',
    19: 'Em7',
    20: 'A7',
    21: 'Cmaj7',
    22: 'G/B',
    23: 'Am7',
    24: 'D7',
    25: 'G',
    26: 'G7',
    # Sec B: 鱼戏与错拍谐谑 Trio (C maj -> E min, m.27-52)
    27: 'Cmaj7',
    28: 'G/B',
    29: 'Am7',
    30: 'Em7',
    31: 'Fmaj7',
    32: 'C/E',
    33: 'Dm7',
    34: 'G7',
    35: 'Cmaj7',
    36: 'E7/B',
    37: 'Am7',
    38: 'D7',
    39: 'Gmaj7',
    40: 'B7',
    41: 'Em',
    42: 'D/F#',
    43: 'G',
    44: 'C',
    45: 'Am7',
    46: 'B7',
    47: 'Em',
    48: 'Am7',
    49: 'F#m7b5',
    50: 'B7',
    51: 'Em',
    52: 'D7',
    # Sec A': 万类自由重奏 Tutti (G major, m.53-70)
    53: 'G',
    54: 'D/F#',
    55: 'Em7',
    56: 'Bm7',
    57: 'Cmaj7',
    58: 'G/B',
    59: 'Am7',
    60: 'D7',
    61: 'G',
    62: 'Em7',
    63: 'Cmaj7',
    64: 'A7',
    65: 'G/D',
    66: 'D7',
    67: 'Em7',
    68: 'Cmaj7',
    69: 'Am7',
    70: 'D7',
    # Coda: 春日无人 — Receding Birdcalls (G major, m.71-82)
    71: 'G',
    72: 'Cmaj7',
    73: 'G/B',
    74: 'D7',
    75: 'G',
    76: 'Em7',
    77: 'Cmaj7',
    78: 'G',
    79: 'G',
    80: 'G',
    81: 'G',
    82: 'G',
}


def _cello_stream(sb: TrackScoreBuilder, mn: int, sym: str, gentle: bool = False) -> None:
    """Violoncello flowing 8th-note stream ostinato (水流声)."""
    b = closest_bass(sym, lo=40, hi=52)
    tones = chord_pitches(sym, lo=b, hi=b + 17)
    if len(tones) < 3:
        tones = [b, b + 7, b + 12]
    pattern = [tones[0], tones[1], tones[2], tones[1], tones[2], tones[0]]
    if gentle:
        sb.add_note('P8', mn, 0, 24, pattern[0])
        sb.add_note('P8', mn, 24, 24, pattern[2])
        sb.add_note('P8', mn, 48, 24, pattern[1])
    else:
        for k, p in enumerate(pattern):
            sb.add_note('P8', mn, k * 12, 12, p)


def _insects_shimmer(sb: TrackScoreBuilder, mn: int, sym: str, density: int = 2) -> None:
    """Triangle + Dulcimer + Celesta insect & dewdrop shimmer (虫鸣)."""
    hi = chord_pitches(sym, lo=74, hi=93)
    mid = chord_pitches(sym, lo=62, hi=81)
    if density >= 1:
        sb.add_drum('P10', mn, 24, 12, 82)  # Open triangle beat 2
        if hi:
            sb.add_note('P5', mn, 48, 24, hi[-1])
    if density >= 2:
        sb.add_drum('P10', mn, 60, 12, 81)  # Mute triangle off-beat
        if len(mid) >= 3:
            for k in (0, 2, 4):
                sb.add_note('P4', mn, k * 12, 12, mid[k % len(mid)])
                sb.add_note('P4', mn, k * 12 + 12, 12, mid[(k + 1) % len(mid)])


def build_score() -> TrackScoreBuilder:
    total = 82
    meters = {1: (3, 4)}
    tempos = {1: (138.0, False), 73: (126.0, False), 79: (116.0, False)}
    harmonies = {mn: [(0, sym)] for mn, sym in CHORDS.items()}
    sb = TrackScoreBuilder(
        title='10 - 花鸟鱼谐谑曲 (inst.)',
        composer='张诗谣 / 久未至 · 《如梦人生的百日finale》',
        parts=PARTS,
        total_measures=total,
        meters=meters,
        key_changes={1: 1},  # G major
        tempo_changes=tempos,
        harmonies=harmonies,
    )

    # Dynamics
    sb.add_dyn('P8', 1, 0, 'mp')
    sb.add_dyn('P4', 1, 0, 'mp')
    sb.add_dyn('P5', 1, 0, 'pp')
    sb.add_dyn('P10', 1, 0, 'p')
    sb.add_word('P1', 1, 0, 'Allegro scherzando — 森林溪流与百灵鸟啾啾')
    sb.add_dyn('P1', 5, 0, 'mf')
    sb.add_dyn('P2', 5, 0, 'mp')
    sb.add_dyn('P3', 9, 0, 'mp')
    sb.add_dyn('P7', 5, 0, 'mp')
    sb.add_dyn('P6', 13, 0, 'mf')

    sb.add_dyn('P9', 27, 0, 'mf')
    sb.add_dyn('P1', 27, 0, 'mf')
    sb.add_dyn('P2', 27, 0, 'mf')
    sb.add_word('P1', 27, 0, 'Trio: 鱼戏莲叶 — 错拍谐谑 (Hemiola)')
    sb.add_dyn('P3', 35, 0, 'f')
    sb.add_dyn('P1', 41, 0, 'f')

    sb.add_dyn('P1', 53, 0, 'f')
    sb.add_dyn('P6', 53, 0, 'f')
    sb.add_dyn('P8', 53, 0, 'f')
    sb.add_word('P1', 53, 0, '万类春天竞自由 — Tutti')

    sb.add_wedge('P1', 70, 0, 'diminuendo')
    sb.add_dyn('P1', 71, 0, 'mp')
    sb.add_dyn('P8', 71, 0, 'p')
    sb.add_dyn('P10', 71, 0, 'pp')
    sb.add_word('P1', 71, 0, '远去 — 春日无人')
    sb.add_dyn('P1', 75, 0, 'pp')
    sb.add_dyn('P1', 79, 0, 'ppp')
    sb.add_dyn('P8', 79, 0, 'ppp')

    # Flute birdcall 4-bar theme (G major, 3/4, 72 ticks/bar)
    bird_phrase_a = [
        [(0, 12, 74), (12, 12, 79), (24, 12, 78), (36, 12, 79), (48, 24, 83)],  # D5-G5-F#5-G5-B5
        [(0, 24, 86), (24, 12, 84), (36, 12, 83), (48, 24, 81)],  # D6-C6-B5-A5
        [(0, 12, 79), (12, 12, 83), (24, 12, 81), (36, 12, 79), (48, 24, 76)],  # G5-B5-A5-G5-E5
        [(0, 36, 74), (36, 12, 76), (48, 24, 79)],  # D5-E5-G5
    ]
    bird_phrase_b = [
        [(0, 12, 83), (12, 12, 86), (24, 12, 84), (36, 12, 83), (48, 12, 81), (60, 12, 79)],
        [(0, 24, 81), (24, 12, 78), (36, 12, 79), (48, 24, 83)],
        [(0, 12, 76), (12, 12, 79), (24, 12, 78), (36, 12, 74), (48, 24, 76)],
        [(0, 48, 79), (48, 24, 74)],
    ]

    # Section A: m.1-26 (Forest Awakening)
    for mn in range(1, 27):
        sym = CHORDS[mn]
        _cello_stream(sb, mn, sym)
        _insects_shimmer(sb, mn, sym, density=2)

        if 5 <= mn <= 26:
            idx = (mn - 5) % 8
            cell = bird_phrase_a[idx] if idx < 4 else bird_phrase_b[idx - 4]
            for on, du, p in cell:
                sb.add_note('P1', mn, on, du, p, artic='staccato' if du == 12 else None)
            # Clarinet & Viola imitative bird replies (offset by 1 bar / thirds below)
            cl_cell = bird_phrase_a[(idx + 3) % 4]
            for on, du, p in cl_cell:
                if on >= 24:
                    sb.add_note('P2', mn, on, du, p - 12)
            vla_tones = chord_pitches(sym, lo=52, hi=67)
            if len(vla_tones) >= 2:
                sb.add_note('P7', mn, 24, 24, vla_tones[0], artic='staccato')
                sb.add_note('P7', mn, 48, 24, vla_tones[1], artic='staccato')
            # French Horn warm woodland fifths (E3..F4)
            if mn >= 9 and mn % 2 == 1:
                hn_tones = chord_pitches(sym, lo=52, hi=64)
                if hn_tones:
                    sb.add_note('P3', mn, 0, 48, hn_tones[0])
            # Violin I joins on m.13-24
            if 13 <= mn <= 24:
                v_tones = chord_pitches(sym, lo=67, hi=83)
                if len(v_tones) >= 2:
                    sb.add_note('P6', mn, 0, 24, v_tones[-1])
                    sb.add_note('P6', mn, 48, 24, v_tones[0])

    # Section B: m.27-52 (Fish & Off-Beat Hemiola Scherzo Trio)
    # 2-beat accents across 3/4 bars (错拍谐谑): accents at tick 0, 48 of bar 2n, tick 24 of bar 2n+1
    for mn in range(27, 53):
        sym = CHORDS[mn]
        b = closest_bass(sym, lo=38, hi=50)
        piz_hi = chord_pitches(sym, lo=60, hi=79)
        phase = (mn - 27) % 2
        if phase == 0:
            # Hemiola beats 1 and 3
            sb.add_note('P9', mn, 0, 24, [b, b + 12], artic='accent')
            if piz_hi:
                sb.add_note('P9', mn, 24, 24, piz_hi[0])
            sb.add_note('P9', mn, 48, 24, [b + 7, b + 19], artic='accent')
            sb.add_note('P8', mn, 0, 48, b, artic='accent')
            sb.add_note('P8', mn, 48, 24, b + 7, artic='accent')
        else:
            # Hemiola beat 2
            if piz_hi:
                sb.add_note('P9', mn, 0, 24, piz_hi[-1])
                sb.add_note('P9', mn, 24, 24, [b + 4, piz_hi[0]], artic='accent')
                sb.add_note('P9', mn, 48, 24, piz_hi[min(1, len(piz_hi) - 1)])
            sb.add_note('P8', mn, 0, 24, b + 7)
            sb.add_note('P8', mn, 24, 48, b, artic='accent')

        # Syncopated playful chase between Flute & Clarinet
        fl_tones = chord_pitches(sym, lo=72, hi=88)
        cl_tones = chord_pitches(sym, lo=60, hi=76)
        if len(fl_tones) >= 3:
            if phase == 0:
                sb.add_note('P1', mn, 12, 12, fl_tones[0], artic='staccato')
                sb.add_note('P1', mn, 24, 12, fl_tones[1], artic='staccato')
                sb.add_note('P1', mn, 36, 12, fl_tones[2], artic='staccato')
                sb.add_note('P1', mn, 48, 24, fl_tones[-1], artic='accent')
            else:
                sb.add_note('P1', mn, 0, 24, fl_tones[-1])
                sb.add_note('P1', mn, 24, 12, fl_tones[2], artic='staccato')
                sb.add_note('P1', mn, 36, 12, fl_tones[1], artic='staccato')
                sb.add_note('P1', mn, 48, 24, fl_tones[0])
        if len(cl_tones) >= 2:
            sb.add_note('P2', mn, 0, 24, cl_tones[0], artic='staccato')
            sb.add_note('P2', mn, 36, 24, cl_tones[-1], artic='accent')

        # Horn hunting call in m.35-50
        if 35 <= mn <= 50 and mn % 2 == 1:
            hn_tones = chord_pitches(sym, lo=52, hi=64)
            if len(hn_tones) >= 2:
                sb.add_note('P3', mn, 0, 24, hn_tones[0], artic='accent')
                sb.add_note('P3', mn, 24, 48, hn_tones[1])

        _insects_shimmer(sb, mn, sym, density=1)

    # Section A': m.53-70 (Joyful Chamber Tutti Reprise)
    for mn in range(53, 71):
        sym = CHORDS[mn]
        _cello_stream(sb, mn, sym)
        _insects_shimmer(sb, mn, sym, density=2)
        idx = (mn - 53) % 8
        cell = bird_phrase_a[idx] if idx < 4 else bird_phrase_b[idx - 4]
        for on, du, p in cell:
            sb.add_note('P1', mn, on, du, p)
            sb.add_note('P6', mn, on, du, p)  # Violin I joyful unison/harmony
        cl_cell = bird_phrase_a[(idx + 2) % 4]
        for on, du, p in cl_cell:
            sb.add_note('P2', mn, on, du, p - 12)
        vla_tones = chord_pitches(sym, lo=52, hi=67)
        if len(vla_tones) >= 3:
            for k in range(3):
                sb.add_note('P7', mn, k * 24, 24, vla_tones[k % len(vla_tones)])
        hn_tones = chord_pitches(sym, lo=52, hi=64)
        if hn_tones and mn % 2 == 1:
            sb.add_note('P3', mn, 0, 72, hn_tones[0])

    # Coda: m.71-82 (Receding Birdcalls — 春日无人)
    for mn in range(71, 83):
        sym = CHORDS[mn]
        _cello_stream(sb, mn, sym, gentle=(mn >= 77))
        if mn <= 78:
            _insects_shimmer(sb, mn, sym, density=1)
        if mn in (71, 72):
            for on, du, p in bird_phrase_a[mn - 71]:
                sb.add_note('P1', mn, on, du, p)
        elif mn == 75:
            # First distant birdcall echo
            sb.add_note('P1', mn, 0, 24, 79)
            sb.add_note('P1', mn, 24, 24, 83)
            sb.add_note('P1', mn, 48, 24, 86)
        elif mn == 76:
            sb.add_note('P1', mn, 0, 48, 83)
        elif mn == 79:
            # Final faraway birdcall fragment — never returns
            sb.add_note('P1', mn, 24, 24, 74)
            sb.add_note('P1', mn, 48, 24, 79)
        elif mn == 80:
            sb.add_note('P1', mn, 0, 48, 83)
        elif mn == 81:
            sb.add_drum('P10', mn, 24, 24, 82)
            sb.add_note('P5', mn, 48, 24, 91)
        elif mn == 82:
            # Quiet stream & lone G5 celesta dewdrop
            sb.add_note('P8', mn, 0, 48, 43)
            sb.add_note('P5', mn, 24, 48, 79)

    return sb
