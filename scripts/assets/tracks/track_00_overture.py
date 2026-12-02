"""Track 00: 《序曲（Inst.）》 — 3/4 Romantic gradually-ascending dreamlike waltz (~109 s)."""

from __future__ import annotations

from scripts.assets.bgm_engine import (
    PartSpec,
    TrackScoreBuilder,
    chord_pitches,
    closest_bass,
)

PARTS: list[PartSpec] = [
    PartSpec('P1', 'Solo Piano', 'Pno.', 1, 1, 'GF', 2, 0.00, -1.0, 0.32),
    PartSpec('P2', 'Flute', 'Fl.', 74, 2, 'G', 1, -0.28, -5.5, 0.42),
    PartSpec('P3', 'Clarinet', 'Cl.', 72, 3, 'G', 1, -0.18, -6.5, 0.40),
    PartSpec('P4', 'French Horn', 'Hn.', 61, 4, 'G', 1, -0.45, -11.5, 0.46),
    PartSpec('P5', 'Timpani', 'Timp.', 48, 5, 'F', 1, -0.18, -10.0, 0.36),
    PartSpec('P6', 'Concert Harp', 'Hrp.', 47, 6, 'G', 1, 0.38, -4.5, 0.50),
    PartSpec('P7', 'Celesta', 'Cel.', 9, 7, 'G', 1, -0.42, -4.5, 0.54),
    PartSpec('P8', 'Warm Pad', 'WPad', 90, 8, 'G', 1, 0.00, -15.5, 0.58),
    PartSpec('P9', 'Violin I', 'Vln1', 49, 9, 'G', 1, -0.60, -5.0, 0.44),
    PartSpec('P10', 'Violin II', 'Vln2', 49, 11, 'G', 1, -0.32, -8.5, 0.44),
    PartSpec('P11', 'Viola', 'Vla.', 49, 12, 'C', 1, 0.22, -8.5, 0.44),
    PartSpec('P12', 'Violoncello', 'Vc.', 49, 13, 'F', 1, 0.48, -6.0, 0.42),
    PartSpec('P13', 'Contrabass', 'Cb.', 49, 14, 'F', 1, 0.60, -8.5, 0.30),
    PartSpec('P14', 'Brush Heartbeat', 'Dr.', 41, 10, 'P', 1, 0.00, -9.5, 0.28, is_drum=True),
]

CHORDS: dict[int, str] = {
    # Sec A: Gentle Waltz Awakening (pp -> mp)
    1: 'Am9',
    2: 'Fmaj7',
    3: 'Dm9',
    4: 'G7sus4',
    5: 'Cmaj7',
    6: 'Am9',
    7: 'Fmaj7',
    8: 'G6',
    9: 'E7/G#',
    10: 'Am9',
    11: 'Dm7',
    12: 'G7sus4',
    # Sec B: Passionate Romantic Escalation (mf -> f)
    13: 'Cmaj7',
    14: 'Em7',
    15: 'Fmaj7',
    16: 'G6',
    17: 'E7/G#',
    18: 'Am9',
    19: 'D7',
    20: 'Gmaj7',
    21: 'Cmaj7',
    22: 'Am7',
    23: 'Fmaj7',
    24: 'E7/G#',
    25: 'Am9',
    26: 'Dm7',
    27: 'Fmaj7',
    28: 'G7',
    # Sec C: Ethereal Fragmentation (mp -> pp)
    29: 'Am9',
    30: 'Fmaj7',
    31: 'Cmaj7/E',
    32: 'Dm9',
    33: 'G6',
    34: 'Em7',
    35: 'Am9',
    36: 'Fmaj7',
    37: 'Dm7',
    38: 'G7sus4',
    39: 'Cmaj7',
    40: 'Fmaj7',
    41: 'Dm9',
    42: 'G6',
    # Sec D: Tranquil Pulse & Cyclical Open Ending (p -> pp)
    43: 'Am9',
    44: 'Fmaj7',
    45: 'Cmaj7',
    46: 'G6',
    47: 'Am9',
    48: 'Fmaj7',
    49: 'Dm9',
    50: 'G7sus4',
    51: 'Am9',
    52: 'Fmaj7',
    53: 'Dm9',
    54: 'Fmaj7',
    55: 'G7sus4',
    56: 'G7sus4',
}

# Shared 4-bar Motif alpha cells (in 3/4, mlen = 72 ticks)
MOTIF_ALPHA_A = [
    [(0, 48, 67), (48, 24, 72)],  # G4 -> C5
    [(0, 24, 76), (24, 24, 77), (48, 24, 76)],  # E5 F5 E5
    [(0, 24, 74), (24, 48, 67)],  # D5 -> G4
    [(0, 24, 69), (24, 12, 65), (36, 12, 67), (48, 12, 69), (60, 12, 71)],  # A4 F4 G4 A4 B4
]

MOTIF_ALPHA_B = [
    [(0, 48, 72), (48, 24, 74)],  # C5 -> D5
    [(0, 24, 76), (24, 24, 79), (48, 24, 76)],  # E5 G5 E5
    [(0, 36, 74), (36, 12, 72), (48, 24, 71)],  # D5 C5 B4
    [(0, 48, 69), (48, 24, 67)],  # A4 -> G4
]


def _waltz_piano_lh(sb: TrackScoreBuilder, mn: int, sym: str) -> None:
    """Gentle 1-5-8-10 romantic waltz LH broken accompaniment (never block chords)."""
    b = closest_bass(sym, lo=33, hi=47)
    tones = chord_pitches(sym, lo=b + 5, hi=b + 19)
    p2 = tones[0] if tones else b + 7
    p3 = tones[min(2, len(tones) - 1)] if tones else b + 12
    sb.add_note('P1', mn, 0, 24, b, staff=2)
    sb.add_note('P1', mn, 24, 24, p2, staff=2)
    sb.add_note('P1', mn, 48, 24, p3, staff=2)


def _harp_sweep(sb: TrackScoreBuilder, mn: int, sym: str) -> None:
    tones = chord_pitches(sym, lo=55, hi=84)
    if len(tones) >= 3:
        picks = [tones[0], tones[1], tones[2], tones[min(3, len(tones) - 1)], tones[1], tones[0]]
        for idx, p in enumerate(picks):
            sb.add_note('P6', mn, idx * 12, 12, p)


def build_score() -> TrackScoreBuilder:
    total = 56
    meters = {1: (3, 4)}
    tempos = {1: (94.0, False), 43: (88.0, False), 53: (92.0, False)}
    harmonies = {mn: [(0, sym)] for mn, sym in CHORDS.items()}
    sb = TrackScoreBuilder(
        title='00 - 序曲 (inst.)',
        composer='张诗谣 / 久未至 · 《如梦人生的百日finale》',
        parts=PARTS,
        total_measures=total,
        meters=meters,
        key_changes={1: 0},
        tempo_changes=tempos,
        harmonies=harmonies,
    )

    # Dynamics & expression roadmap
    sb.add_dyn('P1', 1, 0, 'pp')
    sb.add_dyn('P1', 1, 0, 'pp', staff=2)
    sb.add_word('P1', 1, 0, 'Dreamlike Waltz, tender & flowing')
    sb.add_dyn('P6', 1, 0, 'pp')
    sb.add_dyn('P7', 5, 0, 'pp')
    sb.add_dyn('P12', 5, 0, 'pp')

    sb.add_wedge('P1', 9, 0, 'crescendo')
    sb.add_dyn('P1', 13, 0, 'mf')
    sb.add_dyn('P1', 13, 0, 'mf', staff=2)
    sb.add_word('P1', 13, 0, '时而热烈 — Passionate Escalation')
    for pid in ('P2', 'P3', 'P4', 'P5', 'P9', 'P10', 'P11', 'P12', 'P13'):
        sb.add_dyn(pid, 13, 0, 'mf')
    sb.add_dyn('P8', 13, 0, 'mp')
    sb.add_dyn('P9', 21, 0, 'f')
    sb.add_dyn('P2', 21, 0, 'f')
    sb.add_dyn('P4', 21, 0, 'f')
    sb.add_dyn('P5', 21, 0, 'f')
    sb.add_dyn('P1', 21, 0, 'f')

    sb.add_wedge('P9', 27, 0, 'diminuendo')
    sb.add_dyn('P1', 29, 0, 'mp')
    sb.add_dyn('P1', 29, 0, 'mp', staff=2)
    sb.add_word('P1', 29, 0, '时而空灵 — Ethereal Fragmentation')
    sb.add_dyn('P7', 29, 0, 'mp')
    sb.add_dyn('P6', 29, 0, 'mp')
    sb.add_dyn('P2', 29, 0, 'p')
    sb.add_dyn('P8', 29, 0, 'pp')

    sb.add_dyn('P1', 43, 0, 'p')
    sb.add_dyn('P1', 43, 0, 'p', staff=2)
    sb.add_word('P1', 43, 0, '时而静谧 — Tranquil Pulse, unresolved')
    sb.add_dyn('P14', 43, 0, 'p')
    sb.add_dyn('P9', 47, 0, 'pp')
    sb.add_dyn('P2', 47, 0, 'pp')
    sb.add_wedge('P1', 53, 0, 'diminuendo')
    sb.add_dyn('P1', 55, 0, 'pp')
    sb.add_dyn('P2', 55, 0, 'ppp')
    sb.add_dyn('P9', 55, 0, 'ppp')

    # Section A: m.1-12 (Gentle Waltz Awakening)
    for mn in range(1, 13):
        sym = CHORDS[mn]
        _waltz_piano_lh(sb, mn, sym)
        if mn <= 4:
            # Solo Piano states Motif alpha softly
            for on, du, p in MOTIF_ALPHA_A[(mn - 1) % 4]:
                sb.add_note('P1', mn, on, du, p, staff=1, slur='start' if on == 0 else None)
            if mn % 2 == 1:
                _harp_sweep(sb, mn, sym)
        elif mn <= 8:
            for on, du, p in MOTIF_ALPHA_B[(mn - 5) % 4]:
                sb.add_note('P1', mn, on, du, p, staff=1)
            _harp_sweep(sb, mn, sym)
            # Celesta chimes beat 2
            ct = chord_pitches(sym, lo=76, hi=91)
            if ct:
                sb.add_note('P7', mn, 24, 24, ct[0])
            # Cello warm root sustain
            sb.add_note('P12', mn, 0, 72, closest_bass(sym, lo=45, hi=55))
        else:
            # Rising anticipation m.9-12
            for on, du, p in MOTIF_ALPHA_A[(mn - 9) % 4]:
                sb.add_note('P1', mn, on, du, [p, p + 12] if mn >= 11 else p, staff=1)
            _harp_sweep(sb, mn, sym)
            sb.add_note('P12', mn, 0, 72, closest_bass(sym, lo=45, hi=57))
            if mn == 12:
                # Timpani soft pickup roll into Sec B
                sb.add_note('P5', mn, 24, 48, 43, trem=2)

    # Section B: m.13-28 (Passionate Romantic Escalation)
    for mn in range(13, 29):
        sym = CHORDS[mn]
        _waltz_piano_lh(sb, mn, sym)
        _harp_sweep(sb, mn, sym)
        # Warm Pad 1-per-bar sustain
        pad_voicing = chord_pitches(sym, lo=57, hi=72)[:3]
        sb.add_note('P8', mn, 0, 72, pad_voicing)

        # Contrabass & Cello rich foundation
        cb_p = closest_bass(sym, lo=31, hi=43)
        vc_p = closest_bass(sym, lo=45, hi=57)
        sb.add_note('P13', mn, 0, 48, cb_p)
        sb.add_note('P13', mn, 48, 24, cb_p + 7)
        sb.add_note('P12', mn, 0, 72, [vc_p, vc_p + 7])

        # Violin II & Viola flowing 8th-note inner arpeggios
        mid_tones = chord_pitches(sym, lo=55, hi=72)
        if len(mid_tones) >= 3:
            for k in range(6):
                sb.add_note('P10', mn, k * 12, 12, mid_tones[(k + 1) % len(mid_tones)])
                sb.add_note('P11', mn, k * 12, 12, mid_tones[k % len(mid_tones)])

        # Motif alpha in Violin I + Flute (octave higher at climax m.21-26)
        phrase = MOTIF_ALPHA_A[(mn - 13) % 4] if (mn - 13) % 8 < 4 else MOTIF_ALPHA_B[(mn - 13) % 4]
        for on, du, p in phrase:
            v_p = p + 12 if 21 <= mn <= 26 else p
            sb.add_note('P9', mn, on, du, v_p)
            sb.add_note('P1', mn, on, du, [p, p + 12], staff=1)
            if mn >= 17:
                sb.add_note('P2', mn, on, du, min(93, v_p + (12 if mn <= 20 else 0)))

        # Clarinet expressive countermelody (thirds/sixths below)
        cl_tones = chord_pitches(sym, lo=60, hi=76)
        if len(cl_tones) >= 2:
            sb.add_note('P3', mn, 0, 48, cl_tones[1])
            sb.add_note('P3', mn, 48, 24, cl_tones[0])

        # French Horn warm woodland fifths strictly inside E3..F4 (MIDI 52..65)
        hn_tones = chord_pitches(sym, lo=52, hi=65)
        if hn_tones and mn % 2 == 1:
            sb.add_note('P4', mn, 0, 72, hn_tones[0])
        elif hn_tones:
            sb.add_note('P4', mn, 0, 48, hn_tones[-1])
            sb.add_note('P4', mn, 48, 24, hn_tones[0])

        # Timpani accents on downbeats of 4-bar phrases + roll into m.21
        if mn in (13, 17, 21, 25):
            sb.add_note('P5', mn, 0, 24, closest_bass(sym, lo=36, hi=48), artic='accent')
        elif mn == 20:
            sb.add_note('P5', mn, 24, 48, 43, trem=2)

    # Section C: m.29-42 (Ethereal Fragmentation — single isolated notes)
    for mn in range(29, 43):
        sym = CHORDS[mn]
        pad_voicing = chord_pitches(sym, lo=60, hi=74)[:3]
        sb.add_note('P8', mn, 0, 72, pad_voicing)

        # Fragment Motif alpha across Celesta, Harp, Flute, Piano single tones
        hi_tones = chord_pitches(sym, lo=72, hi=91)
        mid_tones = chord_pitches(sym, lo=60, hi=76)
        if mn % 3 == 2:
            if hi_tones:
                sb.add_note('P7', mn, 0, 24, hi_tones[0])
                sb.add_note('P7', mn, 48, 24, hi_tones[-1])
            if mid_tones:
                sb.add_note('P6', mn, 24, 48, mid_tones[min(1, len(mid_tones) - 1)])
        elif mn % 3 == 0:
            if mid_tones:
                sb.add_note('P1', mn, 0, 48, mid_tones[0], staff=1)
                sb.add_note('P6', mn, 0, 24, mid_tones[-1])
            if hi_tones:
                sb.add_note('P2', mn, 24, 48, hi_tones[min(1, len(hi_tones) - 1)])
        else:
            # Sparse Piano single-note echo
            if mid_tones:
                sb.add_note('P1', mn, 0, 24, closest_bass(sym, lo=45, hi=57), staff=2)
                sb.add_note('P1', mn, 24, 48, mid_tones[-1], staff=1)
            if hi_tones:
                sb.add_note('P7', mn, 48, 24, hi_tones[0])

    # Section D: m.43-56 (Tranquil Pulse & Cyclical Open Ending — no tonic closure)
    for mn in range(43, 57):
        sym = CHORDS[mn]
        _waltz_piano_lh(sb, mn, sym)
        # Quiet heartbeat Kick on beat 1 (sd_songs_2.py:186 "只留底鼓")
        sb.add_drum('P14', mn, 0, 24, 37)
        if mn <= 50:
            sb.add_drum('P14', mn, 48, 24, 38)  # gentle rim pickup
        if mn <= 52:
            # Restate first 2 bars of Motif alpha gently, then thin out
            cell = MOTIF_ALPHA_A[(mn - 43) % 4]
            for on, du, p in cell:
                sb.add_note('P1', mn, on, du, p, staff=1)
                if 47 <= mn <= 52:
                    sb.add_note('P9', mn, on, du, p)
                    sb.add_note('P2', mn, on, du, p + 12)
        elif mn == 53:
            # Open motif fragment: G4 -> C5 -> E5 -> D5 (halting on G7sus4!)
            sb.add_note('P1', mn, 0, 48, 67, staff=1)
            sb.add_note('P1', mn, 48, 24, 72, staff=1)
            sb.add_note('P2', mn, 0, 48, 79)
            sb.add_note('P2', mn, 48, 24, 84)
        elif mn == 54:
            sb.add_note('P1', mn, 0, 24, 76, staff=1)
            sb.add_note('P1', mn, 24, 48, 74, staff=1)
            sb.add_note('P9', mn, 0, 72, 74)
            sb.add_note('P7', mn, 48, 24, 86)
        elif mn == 55:
            # Unresolved G7sus4 suspension: F4-G4-C5-D5, no tonic C!
            sb.add_note('P1', mn, 0, 72, [65, 67, 72, 74], staff=1)
            sb.add_note('P8', mn, 0, 72, [60, 65, 67])
            sb.add_note('P9', mn, 0, 72, 74, tie='start')
        else:
            # m.56: Breath and unresolved silence tail -> invites Track 1
            sb.add_note('P9', mn, 0, 48, 74, tie='stop')
            sb.add_note('P7', mn, 24, 24, 81)  # lone questioning A5 chime

    return sb
