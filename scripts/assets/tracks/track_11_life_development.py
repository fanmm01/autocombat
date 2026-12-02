"""Track 11: 《生命展开部（Inst.）》 — Minor lyrical + Sonata Development without Recapitulation (~114 s)."""

from __future__ import annotations

from scripts.assets.bgm_engine import (
    PartSpec,
    TrackScoreBuilder,
    chord_pitches,
    closest_bass,
)

PARTS: list[PartSpec] = [
    PartSpec('P1', 'Solo Piano', 'Pno.', 1, 1, 'GF', 2, 0.00, -0.5, 0.34),
    PartSpec('P2', 'Tubular Bells (命运钟声)', 'Bell', 15, 2, 'G', 1, 0.30, -4.5, 0.56),
    PartSpec('P3', 'Oboe', 'Ob.', 69, 3, 'G', 1, 0.22, -7.5, 0.42),
    PartSpec('P4', 'Clarinet', 'Cl.', 72, 4, 'G', 1, -0.22, -6.5, 0.42),
    PartSpec('P5', 'French Horn', 'Hn.', 61, 5, 'G', 1, -0.45, -10.0, 0.46),
    PartSpec('P6', 'Trombone', 'Tbn.', 58, 6, 'F', 1, 0.50, -11.0, 0.44),
    PartSpec('P7', 'Timpani', 'Timp.', 48, 7, 'F', 1, -0.18, -8.5, 0.38),
    PartSpec('P8', 'Warm Pad', 'WPad', 90, 8, 'G', 1, 0.00, -16.0, 0.58),
    PartSpec('P9', 'Violin I', 'Vln1', 49, 9, 'G', 1, -0.60, -5.0, 0.44),
    PartSpec('P10', 'Viola', 'Vla.', 49, 11, 'C', 1, 0.22, -8.0, 0.44),
    PartSpec('P11', 'Violoncello', 'Vc.', 49, 12, 'F', 1, 0.48, -5.5, 0.42),
    PartSpec('P12', 'Contrabass', 'Cb.', 49, 13, 'F', 1, 0.60, -8.5, 0.30),
    PartSpec('P13', 'Strings Tremolo', 'Trem.', 45, 14, 'G', 1, 0.00, -8.0, 0.46),
]

CHORDS: dict[int, str] = {
    # Sec A: 暮色抒情主题 (A minor, m.1-10)
    1: 'Am9',
    2: 'Fmaj7',
    3: 'Dm9',
    4: 'E7sus4',
    5: 'Am9',
    6: 'Fmaj7',
    7: 'Dm7',
    8: 'E7',
    9: 'Fmaj7',
    10: 'Dm7b5',
    # Sec B: 展开与游移 (C minor -> F# minor, m.11-21)
    11: 'Cm9',
    12: 'Abmaj7',
    13: 'Fm7',
    14: 'G7',
    15: 'Cm',
    16: 'F#m7b5',
    17: 'C#7',
    18: 'F#m',
    19: 'Dmaj7',
    20: 'G#m7b5',
    21: 'C#7',
    # Sec C: 急遽不和谐的命运钟声 (Eb minor -> D minor, m.22-32)
    22: 'Ebm',
    23: 'Bbm7b5',
    24: 'Abm7',
    25: 'Bb7',
    26: 'Ebm',
    27: 'Dm7b5',
    28: 'Gm7',
    29: 'A7',
    30: 'Dm',
    31: 'Bbmaj7',
    32: 'E7sus4',
    # Sec D: 再现部遥遥无期 — Unresolved Search (m.33-40)
    33: 'Dm7b5',
    34: 'Bbmaj7',
    35: 'Em7b5',
    36: 'Fmaj7#11',
    37: 'Dm7b5',
    38: 'E7sus4',
    39: 'E7sus4/B',
    40: 'E7sus4/B',
}


def _piano_waves(sb: TrackScoreBuilder, mn: int, sym: str, mode: str) -> None:
    """Broken 8th or agitated 16th waves in Piano LH."""
    b = closest_bass(sym, lo=33, hi=45)
    tones = chord_pitches(sym, lo=b + 5, hi=b + 20)
    if len(tones) < 3:
        tones = [b + 7, b + 12, b + 15]
    if mode == 'lyrical':
        seq = [b, tones[0], tones[1], tones[2], b + 12, tones[1], tones[0], tones[2]]
        for k, p in enumerate(seq):
            sb.add_note('P1', mn, k * 12, 12, p, staff=2)
    elif mode == 'storm':
        seq = [b, tones[0], tones[1], tones[2]] * 4
        for k, p in enumerate(seq):
            sb.add_note('P1', mn, k * 6, 6, p, staff=2)
    else:
        # Sparse searching tones
        sb.add_note('P1', mn, 0, 48, b, staff=2)
        sb.add_note('P1', mn, 48, 48, tones[0], staff=2)


def build_score() -> TrackScoreBuilder:
    total = 40
    meters = {1: (4, 4)}
    tempos = {
        1: (78.0, False),
        11: (86.0, False),
        22: (90.0, False),
        33: (72.0, False),
    }
    harmonies = {mn: [(0, sym)] for mn, sym in CHORDS.items()}
    sb = TrackScoreBuilder(
        title='11 - 生命展开部 (inst.)',
        composer='张诗谣 / 久未至 · 《如梦人生的百日finale》',
        parts=PARTS,
        total_measures=total,
        meters=meters,
        key_changes={1: 0, 11: -3, 18: 3, 22: -6, 30: -1, 35: 0},
        tempo_changes=tempos,
        harmonies=harmonies,
    )

    # Dynamics & expression
    sb.add_dyn('P1', 1, 0, 'p')
    sb.add_dyn('P1', 1, 0, 'p', staff=2)
    sb.add_dyn('P11', 1, 0, 'mp')
    sb.add_dyn('P3', 3, 0, 'mp')
    sb.add_word('P1', 1, 0, 'Adagio lirico — 暮色抒情主题')

    sb.add_dyn('P2', 9, 0, 'mp')
    sb.add_dyn('P7', 9, 0, 'p')

    sb.add_dyn('P1', 11, 0, 'mf')
    sb.add_dyn('P4', 11, 0, 'mf')
    sb.add_dyn('P9', 11, 0, 'mf')
    sb.add_dyn('P10', 11, 0, 'mf')
    sb.add_dyn('P2', 12, 0, 'mf')
    sb.add_word('P1', 11, 0, '展开部 — 游移与碎片化')

    sb.add_wedge('P9', 20, 0, 'crescendo')
    sb.add_dyn('P1', 22, 0, 'f')
    sb.add_dyn('P1', 22, 0, 'f', staff=2)
    sb.add_dyn('P2', 22, 0, 'ff')
    sb.add_dyn('P5', 22, 0, 'f')
    sb.add_dyn('P6', 22, 0, 'f')
    sb.add_dyn('P7', 22, 0, 'f')
    sb.add_dyn('P9', 22, 0, 'ff')
    sb.add_dyn('P13', 22, 0, 'f')
    sb.add_dyn('P12', 22, 0, 'f')
    sb.add_word('P1', 22, 0, '急遽地不和谐起来的命运钟声')

    sb.add_dyn('P1', 33, 0, 'mp')
    sb.add_dyn('P1', 33, 0, 'p', staff=2)
    sb.add_dyn('P8', 33, 0, 'pp')
    sb.add_dyn('P9', 33, 0, 'p')
    sb.add_dyn('P2', 34, 0, 'p')
    sb.add_word('P1', 33, 0, '再现部遥遥无期 — 寻不知所踪的主音')
    sb.add_wedge('P1', 37, 0, 'diminuendo')
    sb.add_dyn('P1', 39, 0, 'pp')
    sb.add_dyn('P2', 39, 0, 'pp')
    sb.add_dyn('P9', 39, 0, 'ppp')

    # Theme lambda (A minor, 4/4 = 96 ticks/bar)
    lambda_theme = {
        1: [(0, 24, 64), (24, 24, 62), (48, 24, 60), (72, 12, 59), (84, 12, 60)],  # E4 D4 C4 B3 C4
        2: [(0, 24, 57), (24, 24, 59), (48, 24, 60), (72, 24, 64)],  # A3 B3 C4 E4
        3: [(0, 24, 65), (24, 24, 64), (48, 24, 62), (72, 24, 60)],  # F4 E4 D4 C4
        4: [(0, 48, 59), (48, 48, 64)],  # B3 -> E4
        5: [(0, 24, 76), (24, 24, 74), (48, 24, 72), (72, 12, 71), (84, 12, 72)],  # octave higher
        6: [(0, 24, 69), (24, 24, 71), (48, 24, 72), (72, 24, 76)],
        7: [(0, 24, 77), (24, 24, 76), (48, 24, 74), (72, 24, 72)],
        8: [(0, 48, 71), (48, 48, 76)],
    }

    # Section A: m.1-10
    for mn in range(1, 11):
        sym = CHORDS[mn]
        _piano_waves(sb, mn, sym, 'lyrical')
        if mn in lambda_theme:
            for on, du, p in lambda_theme[mn]:
                sb.add_note('P1', mn, on, du, p, staff=1)
                if mn <= 4:
                    sb.add_note('P11', mn, on, du, p - 12)
                else:
                    sb.add_note('P3', mn, on, du, p)
        elif mn == 9:
            # First distant fate bell interrupts cadence
            sb.add_note('P1', mn, 0, 48, 77, staff=1)
            sb.add_note('P1', mn, 48, 48, 76, staff=1)
            sb.add_note('P2', mn, 48, 48, 71, artic='accent')  # B4 hollow bell
            sb.add_note('P7', mn, 48, 48, 45)
        else:
            # m.10 Dm7b5 suspension
            sb.add_note('P1', mn, 0, 48, 74, staff=1)
            sb.add_note('P1', mn, 48, 48, 72, staff=1)
            sb.add_note('P2', mn, 48, 48, [64, 71])  # E4-B4 fifth bell

    # Section B: m.11-21 (Modulatory Fragmentation: Cm -> F#m)
    for mn in range(11, 22):
        sym = CHORDS[mn]
        _piano_waves(sb, mn, sym, 'lyrical')
        hi_tones = chord_pitches(sym, lo=64, hi=84)
        mid_tones = chord_pitches(sym, lo=52, hi=70)
        # Imitative 4-note head tossed between Clarinet, Viola, Violin I, Piano
        if len(hi_tones) >= 4:
            if mn % 2 == 1:
                for k, idx in enumerate([3, 2, 1, 0]):
                    sb.add_note('P4', mn, k * 24, 24, hi_tones[idx] - 12)
                    sb.add_note('P1', mn, k * 24, 24, hi_tones[idx], staff=1)
            else:
                for k, idx in enumerate([2, 1, 0, 1]):
                    sb.add_note('P9', mn, k * 24, 24, hi_tones[idx])
                    if mid_tones:
                        sb.add_note('P10', mn, k * 24, 24, mid_tones[k % len(mid_tones)])
        # Syncopated fate bell tolls tightening from 5th to tritone
        if mn % 2 == 0:
            sb.add_note('P2', mn, 24, 48, [65, 71] if mn >= 16 else [64, 71], artic='accent')
            sb.add_note('P7', mn, 24, 24, closest_bass(sym, lo=36, hi=48))
        sb.add_note('P11', mn, 0, 96, closest_bass(sym, lo=42, hi=54))

    # Section C: m.22-32 (急遽不和谐的命运钟声 — Dissonant Bell Climax)
    bell_dissonances = [
        [63, 69],  # Eb4 - A4 tritone
        [64, 70],  # E4 - Bb4 tritone
        [65, 71],  # F4 - B4 tritone
        [64, 65],  # E4 - F4 minor 2nd
        [69, 70],  # A4 - Bb4 minor 2nd
        [71, 72],  # B4 - C5 minor 2nd
    ]
    for mn in range(22, 33):
        sym = CHORDS[mn]
        _piano_waves(sb, mn, sym, 'storm')
        cb = closest_bass(sym, lo=31, hi=43)
        sb.add_note('P12', mn, 0, 96, cb)
        sb.add_note('P11', mn, 0, 48, cb + 12)
        sb.add_note('P11', mn, 48, 48, cb + 19)

        # Strings Tremolo urgent dissonance
        tr_tones = chord_pitches(sym, lo=58, hi=77)[:3]
        sb.add_note('P13', mn, 0, 96, tr_tones)

        # Brass dramatic weight
        hn_tones = chord_pitches(sym, lo=52, hi=64)
        if hn_tones:
            sb.add_note('P5', mn, 0, 48, hn_tones[0])
            sb.add_note('P5', mn, 48, 48, hn_tones[-1])
        sb.add_note('P6', mn, 0, 96, cb + 12, artic='accent')
        sb.add_note('P7', mn, 0, 24, cb, artic='accent')
        sb.add_note('P7', mn, 48, 24, cb, artic='accent')

        # Violin I desperate rising 2-note sighs searching for tonic A
        v_tones = chord_pitches(sym, lo=72, hi=88)
        if len(v_tones) >= 2:
            sb.add_note('P9', mn, 0, 24, v_tones[0], slur='start')
            sb.add_note('P9', mn, 24, 24, v_tones[1], slur='stop')
            sb.add_note('P9', mn, 48, 24, v_tones[-2], slur='start')
            sb.add_note('P9', mn, 72, 24, v_tones[-1], slur='stop')
            sb.add_note('P1', mn, 0, 48, [v_tones[0], v_tones[-1]], staff=1)
            sb.add_note('P1', mn, 48, 48, [v_tones[1], v_tones[-1]], staff=1)

        # Tubular Bells hammering accelerating dissonances
        b_pair = bell_dissonances[(mn - 22) % len(bell_dissonances)]
        sb.add_note('P2', mn, 0, 24, b_pair, artic='accent')
        sb.add_note('P2', mn, 36, 24, b_pair, artic='accent')
        if mn >= 27:
            sb.add_note('P2', mn, 72, 24, [b_pair[0] + 12, b_pair[1] + 12], artic='accent')

    # Section D: m.33-40 (No Recapitulation — Desperate Search & Empty-Beat Unresolved End)
    for mn in range(33, 41):
        sym = CHORDS[mn]
        sb.add_note('P8', mn, 0, 96, chord_pitches(sym, lo=57, hi=72)[:3])
        if mn <= 38:
            _piano_waves(sb, mn, sym, 'search')
            hi_tones = chord_pitches(sym, lo=64, hi=79)
            if len(hi_tones) >= 2:
                # Hesitant fragmented Theme lambda sighs
                sb.add_note('P1', mn, 12, 24, hi_tones[-1], staff=1)
                sb.add_note('P1', mn, 36, 36, hi_tones[0], staff=1)
                sb.add_note('P9', mn, 0, 48, hi_tones[1])
                sb.add_note('P9', mn, 48, 48, hi_tones[0])
            if mn in (34, 37):
                sb.add_note('P2', mn, 48, 48, [65, 71])  # dying tritone toll
        elif mn == 39:
            # Bare unresolved E7sus4 / b9 question: B3 - E4 - F4 (never resolves to A!)
            sb.add_note('P1', mn, 0, 48, [59, 64, 65], staff=1)
            sb.add_note('P1', mn, 0, 48, [40, 47], staff=2)
            sb.add_note('P9', mn, 0, 72, 71)
            sb.add_note('P2', mn, 24, 48, [64, 71])
        else:
            # m.40: Unresolved breath / empty beat ("末尾留一个空拍") — lone F4 -> silence
            sb.add_note('P1', mn, 0, 24, 65, staff=1)
            sb.add_note('P9', mn, 0, 24, 65)

    return sb
