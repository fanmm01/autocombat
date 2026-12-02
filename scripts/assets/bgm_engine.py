"""Shared MusicXML 4.0, MuseScore 4 .mscz patching, OLA mastering, and MP3 export engine."""

from __future__ import annotations

import gc
import json
import math
import os
import shutil
import struct
import subprocess
import wave
import zipfile
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape

import imageio_ffmpeg
import numpy as np

DIV = 24  # 24 ticks per quarter note: supports 16ths (6) and triplets (8, 16)
SR_OUT = 48000
MSCORE_EXE = Path(r'D:\Program Files\MuseScore 4\bin\MuseScore4.exe')

STEPS = ['C', 'C', 'D', 'E', 'E', 'F', 'F', 'G', 'A', 'A', 'B', 'B']
ALTS = [0, 1, 0, -1, 0, 0, 1, 0, -1, 0, -1, 0]

DYN_VELOCITY = {
    'ppp': 32,
    'pp': 40,
    'p': 50,
    'mp': 60,
    'mf': 72,
    'f': 84,
    'ff': 96,
    'fff': 104,
}

# 1-based GM unpitched drum mapping (GM_MIDI + 1)
DRUM_MAP: dict[int, tuple[str, int, str | None]] = {
    37: ('F', 4, None),  # Acoustic Bass Drum / Kick (36+1)
    38: ('C', 5, 'x'),  # Side Stick / Rim (37+1)
    39: ('C', 5, None),  # Acoustic Snare (38+1)
    42: ('A', 4, None),  # Low Floor Tom (41+1)
    43: ('G', 5, 'x'),  # Closed Hi-Hat (42+1)
    44: ('D', 4, 'x'),  # Pedal Hi-Hat (43+1)
    46: ('C', 5, None),  # Low Tom (45+1)
    47: ('G', 5, 'circle-x'),  # Open Hi-Hat (46+1)
    49: ('E', 5, None),  # Hi-Mid Tom (48+1)
    50: ('A', 5, 'x'),  # Crash Cymbal 1 (49+1)
    52: ('F', 5, 'x'),  # Ride Cymbal 1 (51+1)
    81: ('B', 5, 'x'),  # Mute Triangle (80+1)
    82: ('B', 5, 'triangle'),  # Open Triangle (81+1)
}

DUR_UNITS: list[tuple[int, str, bool, tuple[int, int] | None]] = [
    (96, 'whole', False, None),
    (72, 'half', True, None),
    (48, 'half', False, None),
    (36, 'quarter', True, None),
    (32, 'half', False, (3, 2)),
    (24, 'quarter', False, None),
    (18, 'eighth', True, None),
    (16, 'quarter', False, (3, 2)),
    (12, 'eighth', False, None),
    (9, '16th', True, None),
    (8, 'eighth', False, (3, 2)),
    (6, '16th', False, None),
    (3, '32nd', False, None),
]

# Common chord dictionary: sym -> (bass_pc, root_pc, pcs_tuple, mxml_kind, alters)
PC_MAP = {
    'C': 0,
    'C#': 1,
    'Db': 1,
    'D': 2,
    'D#': 3,
    'Eb': 3,
    'E': 4,
    'F': 5,
    'F#': 6,
    'Gb': 6,
    'G': 7,
    'G#': 8,
    'Ab': 8,
    'A': 9,
    'A#': 10,
    'Bb': 10,
    'B': 11,
}


def _build_chord(
    sym: str,
) -> tuple[int, int, tuple[int, ...], str, tuple[tuple[int, int, str], ...]]:
    """Parse standard chord symbol into (bass_pc, root_pc, pcs, kind, alters)."""
    if '/' in sym:
        core, bass_s = sym.split('/', 1)
        bass_pc = PC_MAP[bass_s]
    else:
        core = sym
        bass_pc = -1

    if len(core) >= 2 and core[1] in ('#', 'b'):
        root_s, qual = core[:2], core[2:]
    else:
        root_s, qual = core[:1], core[1:]
    root_pc = PC_MAP[root_s]
    if bass_pc < 0:
        bass_pc = root_pc

    qual_table: dict[str, tuple[tuple[int, ...], str, tuple[tuple[int, int, str], ...]]] = {
        '': ((0, 4, 7), 'major', ()),
        '5': ((0, 7), 'power', ()),
        'add9': ((0, 4, 7, 2), 'major', ((9, 0, 'add'),)),
        '6': ((0, 4, 7, 9), 'major-sixth', ()),
        'maj7': ((0, 4, 7, 11), 'major-seventh', ()),
        'maj9': ((0, 4, 7, 11, 2), 'major-ninth', ()),
        'maj7#11': ((0, 4, 7, 11, 6), 'major-seventh', ((11, 1, 'add'),)),
        'm': ((0, 3, 7), 'minor', ()),
        'm6': ((0, 3, 7, 9), 'minor-sixth', ()),
        'm7': ((0, 3, 7, 10), 'minor-seventh', ()),
        'm9': ((0, 3, 7, 10, 2), 'minor-ninth', ()),
        'm7b5': ((0, 3, 6, 10), 'half-diminished', ()),
        'dim': ((0, 3, 6), 'diminished', ()),
        'dim7': ((0, 3, 6, 9), 'diminished-seventh', ()),
        '7': ((0, 4, 7, 10), 'dominant', ()),
        '9': ((0, 4, 7, 10, 2), 'dominant-ninth', ()),
        '7sus4': ((0, 5, 7, 10), 'dominant', ((4, 0, 'add'), (3, 0, 'subtract'))),
        '9sus4': ((0, 5, 7, 10, 2), 'dominant-ninth', ((4, 0, 'add'), (3, 0, 'subtract'))),
        'sus4': ((0, 5, 7), 'suspended-fourth', ()),
        'sus2': ((0, 2, 7), 'suspended-second', ()),
    }
    intervals, kind, alters = qual_table[qual]
    pcs = tuple((root_pc + iv) % 12 for iv in intervals)
    return bass_pc, root_pc, pcs, kind, alters


CHORD_CACHE: dict[str, tuple[int, int, tuple[int, ...], str, tuple[tuple[int, int, str], ...]]] = {}


def get_chord(
    sym: str,
) -> tuple[int, int, tuple[int, ...], str, tuple[tuple[int, int, str], ...]]:
    if sym not in CHORD_CACHE:
        CHORD_CACHE[sym] = _build_chord(sym)
    return CHORD_CACHE[sym]


def chord_pitches(sym: str, lo: int, hi: int, allow_ext: bool = True) -> list[int]:
    """Return sorted MIDI pitches belonging to chord symbol within [lo, hi]."""
    _, _, pcs, _, _ = get_chord(sym)
    use_pcs = pcs if allow_ext else pcs[:3]
    return [m for m in range(lo, hi + 1) if (m % 12) in use_pcs]


def closest_bass(sym: str, lo: int = 31, hi: int = 47, prefer: int | None = None) -> int:
    """Return bass MIDI pitch for chord symbol."""
    bass_pc = get_chord(sym)[0]
    cands = [m for m in range(lo, hi + 1) if m % 12 == bass_pc]
    if not cands:
        cands = [m for m in range(28, 55) if m % 12 == bass_pc]
    if prefer is not None:
        return min(cands, key=lambda m: abs(m - prefer))
    return cands[0]


def decompose_dur(dur: int) -> list[tuple[int, str, bool, tuple[int, int] | None]]:
    """Decompose tick duration (DIV=24) into valid MusicXML note chunks."""
    rem = int(dur)
    out: list[tuple[int, str, bool, tuple[int, int] | None]] = []
    # Exact single-tuplet match first
    for u, typ, dot, tup in DUR_UNITS:
        if tup is not None and rem == u:
            return [(u, typ, dot, tup)]
    for u, typ, dot, tup in DUR_UNITS:
        if tup is not None:
            continue
        while rem >= u:
            out.append((u, typ, dot, None))
            rem -= u
    if rem != 0:
        raise ValueError(f'Duration {dur} not decomposable at DIV={DIV} (rem={rem})')
    return out


@dataclass(frozen=True)
class PartSpec:
    pid: str
    name: str
    abbr: str
    prog: int  # 1-based GM program (or 1-based drum kit prog)
    channel: int  # 1..16 (10 for drums)
    clef: str  # "G", "F", "C", "GF", "P"
    staves: int
    pan: float  # -1.0 .. +1.0
    vol_db: float
    rev_send: float
    is_drum: bool = False


class TrackScoreBuilder:
    """Multi-part MusicXML 4.0 builder for a standalone instrumental work."""

    def __init__(
        self,
        title: str,
        composer: str,
        parts: list[PartSpec],
        total_measures: int,
        meters: dict[int, tuple[int, int]],
        key_changes: dict[int, int] | None = None,
        tempo_changes: dict[int, tuple[float, bool]] | None = None,
        harmonies: dict[int, list[tuple[int, str]]] | None = None,
    ) -> None:
        self.title = title
        self.composer = composer
        self.parts = parts
        self.total_measures = total_measures
        self.meters = meters
        self.key_changes = key_changes or {1: 0}
        self.tempo_changes = tempo_changes or {1: (100.0, False)}
        self.harmonies = harmonies or {}
        self.events: dict[str, dict[int, list[tuple]]] = {
            p.pid: {mn: [] for mn in range(1, total_measures + 1)} for p in parts
        }
        self._meter_cache: dict[int, tuple[int, int, int]] = {}
        cur_num, cur_den = 4, 4
        for mn in range(1, total_measures + 1):
            if mn in meters:
                cur_num, cur_den = meters[mn]
            mlen = int(round(cur_num * (4 / cur_den) * DIV))
            self._meter_cache[mn] = (cur_num, cur_den, mlen)

    def get_meter(self, mn: int) -> tuple[int, int, int]:
        return self._meter_cache[mn]

    def add_note(
        self,
        pid: str,
        mn: int,
        onset: int,
        dur: int,
        pitches: int | list[int] | tuple[int, ...],
        staff: int = 1,
        tie: str | None = None,
        artic: str | None = None,
        slur: str | None = None,
        trem: int | None = None,
    ) -> None:
        plist = [pitches] if isinstance(pitches, int) else list(pitches)
        if not plist or dur <= 0:
            return
        self.events[pid][mn].append(
            ('note', staff, int(onset), int(dur), sorted(set(plist)), tie, artic, slur, trem)
        )

    def add_drum(
        self,
        pid: str,
        mn: int,
        onset: int,
        dur: int,
        unpitched: int | list[int],
        artic: str | None = None,
    ) -> None:
        ulist = [unpitched] if isinstance(unpitched, int) else list(unpitched)
        if not ulist or dur <= 0:
            return
        self.events[pid][mn].append(('drum', 1, int(onset), int(dur), ulist, artic))

    def add_dyn(self, pid: str, mn: int, onset: int, dyn: str, staff: int = 1) -> None:
        self.events[pid][mn].append(('dyn', staff, int(onset), dyn))

    def add_wedge(self, pid: str, mn: int, onset: int, wtype: str, staff: int = 1) -> None:
        self.events[pid][mn].append(('wedge', staff, int(onset), wtype))

    def add_word(self, pid: str, mn: int, onset: int, text: str, staff: int = 1) -> None:
        self.events[pid][mn].append(('word', staff, int(onset), text))

    def _emit_harmony_xml(self, sym: str) -> list[str]:
        bass_pc, root_pc, _, kind, alters = get_chord(sym)
        r_step = STEPS[root_pc]
        r_alt = ALTS[root_pc]
        lines = ['      <harmony>', '        <root>', f'          <root-step>{r_step}</root-step>']
        if r_alt != 0:
            lines.append(f'          <root-alter>{r_alt}</root-alter>')
        lines.append('        </root>')
        lines.append(f'        <kind>{kind}</kind>')
        for deg, alt, typ in alters:
            lines.append(
                f'        <degree><degree-value>{deg}</degree-value>'
                f'<degree-alter>{alt}</degree-alter><degree-type>{typ}</degree-type></degree>'
            )
        if bass_pc != root_pc:
            b_step = STEPS[bass_pc]
            b_alt = ALTS[bass_pc]
            lines.extend(['        <bass>', f'          <bass-step>{b_step}</bass-step>'])
            if b_alt != 0:
                lines.append(f'          <bass-alter>{b_alt}</bass-alter>')
            lines.append('        </bass>')
        lines.append('      </harmony>')
        return lines

    def _emit_staff_timeline(
        self, pid: str, drum_pid: str | None, mn: int, staff: int, mlen: int, evs: list[tuple]
    ) -> list[str]:
        lines: list[str] = []
        notes = sorted(
            [e for e in evs if e[0] in ('note', 'drum') and e[1] == staff], key=lambda x: x[2]
        )
        dirs = [e for e in evs if e[0] in ('dyn', 'wedge', 'word') and e[1] == staff]

        dir_at: dict[int, list[tuple]] = {}
        for d in dirs:
            dir_at.setdefault(d[2], []).append(d)

        harm_at: dict[int, list[str]] = {}
        if pid == self.parts[0].pid and staff == 1 and mn in self.harmonies:
            for h_on, h_sym in self.harmonies[mn]:
                harm_at.setdefault(h_on, []).append(h_sym)

        cursor = 0

        def flush_dirs_and_harm(pos: int) -> list[str]:
            out: list[str] = []
            if pos in harm_at:
                for sym in harm_at.pop(pos):
                    out.extend(self._emit_harmony_xml(sym))
            if pos in dir_at:
                for d in dir_at.pop(pos):
                    if d[0] == 'dyn':
                        vel = DYN_VELOCITY[d[3]]
                        out.append(
                            f'      <direction placement="below"><direction-type>'
                            f'<dynamics><{d[3]}/></dynamics></direction-type>'
                            f'<staff>{staff}</staff><sound dynamics="{vel:.1f}"/></direction>'
                        )
                    elif d[0] == 'wedge':
                        out.append(
                            f'      <direction placement="below"><direction-type>'
                            f'<wedge type="{d[3]}"/></direction-type>'
                            f'<staff>{staff}</staff></direction>'
                        )
                    elif d[0] == 'word':
                        out.append(
                            f'      <direction placement="above"><direction-type>'
                            f'<words font-style="italic">{escape(d[3])}</words>'
                            f'</direction-type><staff>{staff}</staff></direction>'
                        )
            return out

        def emit_rest(dur: int) -> None:
            nonlocal cursor
            for u, typ, dot, tup in decompose_dur(dur):
                lines.extend(flush_dirs_and_harm(cursor))
                lines.extend(
                    ['      <note>', '        <rest/>', f'        <duration>{u}</duration>']
                )
                lines.extend([f'        <voice>{staff}</voice>', f'        <type>{typ}</type>'])
                if dot:
                    lines.append('        <dot/>')
                if tup is not None:
                    lines.append(
                        f'        <time-modification><actual-notes>{tup[0]}</actual-notes>'
                        f'<normal-notes>{tup[1]}</normal-notes></time-modification>'
                    )
                lines.extend([f'        <staff>{staff}</staff>', '      </note>'])
                cursor += u

        for ev in notes:
            st = ev[2]
            du = ev[3]
            if st < cursor:
                trim = cursor - st
                st = cursor
                du -= trim
            if du <= 0:
                continue
            if st > cursor:
                emit_rest(st - cursor)
            if st + du > mlen:
                du = mlen - st
            if du <= 0:
                continue

            chunks = decompose_dur(du)
            for ci, (u, typ, dot, tup) in enumerate(chunks):
                lines.extend(flush_dirs_and_harm(cursor))
                if ev[0] == 'note':
                    _, _, _, _, pitches, tie, artic, slur, trem = ev
                    c_tie_start = (ci < len(chunks) - 1) or (tie in ('start', 'continue'))
                    c_tie_stop = (ci > 0) or (tie in ('stop', 'continue'))
                    for pi, p in enumerate(pitches):
                        lines.append('      <note>')
                        if pi > 0:
                            lines.append('        <chord/>')
                        lines.extend(
                            [
                                '        <pitch>',
                                f'          <step>{STEPS[p % 12]}</step>',
                            ]
                        )
                        if ALTS[p % 12] != 0:
                            lines.append(f'          <alter>{ALTS[p % 12]}</alter>')
                        lines.extend(
                            [
                                f'          <octave>{p // 12 - 1}</octave>',
                                '        </pitch>',
                                f'        <duration>{u}</duration>',
                            ]
                        )
                        if c_tie_stop:
                            lines.append('        <tie type="stop"/>')
                        if c_tie_start:
                            lines.append('        <tie type="start"/>')
                        lines.extend(
                            [f'        <voice>{staff}</voice>', f'        <type>{typ}</type>']
                        )
                        if dot:
                            lines.append('        <dot/>')
                        if tup is not None:
                            lines.append(
                                f'        <time-modification><actual-notes>{tup[0]}</actual-notes>'
                                f'<normal-notes>{tup[1]}</normal-notes></time-modification>'
                            )
                        lines.append(f'        <staff>{staff}</staff>')
                        notations: list[str] = []
                        if c_tie_stop:
                            notations.append('<tied type="stop"/>')
                        if c_tie_start:
                            notations.append('<tied type="start"/>')
                        if pi == 0:
                            if artic and ci == 0:
                                notations.append(f'<articulations><{artic}/></articulations>')
                            if slur and ci == 0:
                                notations.append(f'<slur type="{slur}"/>')
                            if trem:
                                notations.append(
                                    f'<ornaments><tremolo type="single">{trem}</tremolo></ornaments>'
                                )
                        if notations:
                            lines.append(f'        <notations>{"".join(notations)}</notations>')
                        lines.append('      </note>')
                else:
                    _, _, _, _, unp_list, artic = ev
                    for pi, up in enumerate(unp_list):
                        dstep, doct, nhead = DRUM_MAP[up]
                        lines.append('      <note>')
                        if pi > 0:
                            lines.append('        <chord/>')
                        lines.extend(
                            [
                                '        <unpitched>',
                                f'          <display-step>{dstep}</display-step>',
                                f'          <display-octave>{doct}</display-octave>',
                                '        </unpitched>',
                                f'        <duration>{u}</duration>',
                                f'        <instrument id="{drum_pid}-I{up}"/>',
                                f'        <voice>{staff}</voice>',
                                f'        <type>{typ}</type>',
                            ]
                        )
                        if dot:
                            lines.append('        <dot/>')
                        if tup is not None:
                            lines.append(
                                f'        <time-modification><actual-notes>{tup[0]}</actual-notes>'
                                f'<normal-notes>{tup[1]}</normal-notes></time-modification>'
                            )
                        if nhead:
                            lines.append(f'        <notehead>{nhead}</notehead>')
                        lines.append(f'        <staff>{staff}</staff>')
                        if pi == 0 and artic and ci == 0:
                            lines.append(
                                f'        <notations><articulations><{artic}/></articulations></notations>'
                            )
                        lines.append('      </note>')
                cursor += u

        if cursor < mlen:
            emit_rest(mlen - cursor)

        for rem_pos in sorted(dir_at.keys()):
            lines.extend(flush_dirs_and_harm(rem_pos))
        for rem_pos in sorted(harm_at.keys()):
            lines.extend(flush_dirs_and_harm(rem_pos))
        return lines

    def validate(self) -> None:
        """Audit score before writing XML: check active parts have dynamics and valid pitches."""
        for p in self.parts:
            dyn_count = 0
            note_count = 0
            for mn in range(1, self.total_measures + 1):
                for ev in self.events[p.pid][mn]:
                    if ev[0] == 'dyn':
                        dyn_count += 1
                    elif ev[0] in ('note', 'drum'):
                        note_count += 1
                        if ev[0] == 'note':
                            for pitch in ev[4]:
                                if not (21 <= pitch <= 108):
                                    raise ValueError(f'{p.pid} m.{mn} pitch out of range: {pitch}')
            if note_count > 0 and dyn_count == 0:
                raise ValueError(f'{p.pid} ({p.name}) has {note_count} notes but 0 <Dynamic> tags!')

    def to_musicxml(self) -> str:
        self.validate()
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
            '"http://www.musicxml.org/dtds/partwise.dtd">',
            '<score-partwise version="4.0">',
            f'  <work><work-title>{escape(self.title)}</work-title></work>',
            '  <identification>',
            f'    <creator type="composer">{escape(self.composer)}</creator>',
            '  </identification>',
            '  <part-list>',
        ]
        for p in self.parts:
            lines.append(f'    <score-part id="{p.pid}">')
            lines.append(f'      <part-name>{escape(p.name)}</part-name>')
            lines.append(f'      <part-abbreviation>{escape(p.abbr)}</part-abbreviation>')
            if p.is_drum:
                for up in sorted(DRUM_MAP.keys()):
                    lines.append(
                        f'      <score-instrument id="{p.pid}-I{up}">'
                        f'<instrument-name>Drum {up}</instrument-name></score-instrument>'
                    )
                for up in sorted(DRUM_MAP.keys()):
                    lines.append(
                        f'      <midi-instrument id="{p.pid}-I{up}">'
                        f'<midi-channel>10</midi-channel><midi-program>{p.prog}</midi-program>'
                        f'<midi-unpitched>{up}</midi-unpitched></midi-instrument>'
                    )
            else:
                lines.append(
                    f'      <score-instrument id="{p.pid}-I1">'
                    f'<instrument-name>{escape(p.name)}</instrument-name></score-instrument>'
                )
                lines.append(
                    f'      <midi-instrument id="{p.pid}-I1">'
                    f'<midi-channel>{p.channel}</midi-channel><midi-program>{p.prog}</midi-program>'
                    f'</midi-instrument>'
                )
            lines.append('    </score-part>')
        lines.append('  </part-list>')

        for p in self.parts:
            lines.append(f'  <part id="{p.pid}">')
            prev_sig: tuple[int, int] | None = None
            for mn in range(1, self.total_measures + 1):
                num, den, mlen = self.get_meter(mn)
                lines.append(f'    <measure number="{mn}">')
                need_key = (mn == 1) or (mn in self.key_changes)
                need_time = (mn == 1) or ((num, den) != prev_sig)
                if mn == 1 or need_key or need_time:
                    lines.append('      <attributes>')
                    if mn == 1:
                        lines.append(f'        <divisions>{DIV}</divisions>')
                    if need_key and not p.is_drum:
                        fifths = self.key_changes.get(mn, self.key_changes.get(1, 0))
                        lines.append(f'        <key><fifths>{fifths}</fifths></key>')
                    elif mn == 1 and p.is_drum:
                        lines.append('        <key><fifths>0</fifths></key>')
                    if need_time:
                        lines.append(
                            f'        <time><beats>{num}</beats><beat-type>{den}</beat-type></time>'
                        )
                    if mn == 1:
                        if p.staves == 2:
                            lines.append('        <staves>2</staves>')
                            lines.append(
                                '        <clef number="1"><sign>G</sign><line>2</line></clef>'
                            )
                            lines.append(
                                '        <clef number="2"><sign>F</sign><line>4</line></clef>'
                            )
                        elif p.clef == 'G':
                            lines.append('        <clef><sign>G</sign><line>2</line></clef>')
                        elif p.clef == 'F':
                            lines.append('        <clef><sign>F</sign><line>4</line></clef>')
                        elif p.clef == 'C':
                            lines.append('        <clef><sign>C</sign><line>3</line></clef>')
                        elif p.clef == 'P':
                            lines.append(
                                '        <clef><sign>percussion</sign><line>2</line></clef>'
                            )
                    lines.append('      </attributes>')
                prev_sig = (num, den)

                if p.pid == self.parts[0].pid and mn in self.tempo_changes:
                    bpm, is_dot = self.tempo_changes[mn]
                    snd_bpm = bpm * 1.5 if is_dot else bpm
                    dot_xml = '<beat-unit-dot/>' if is_dot else ''
                    lines.append(
                        f'      <direction placement="above"><direction-type>'
                        f'<metronome><beat-unit>quarter</beat-unit>{dot_xml}'
                        f'<per-minute>{int(round(bpm))}</per-minute></metronome>'
                        f'</direction-type><sound tempo="{snd_bpm:.1f}"/></direction>'
                    )

                evs = self.events[p.pid][mn]
                drum_pid = p.pid if p.is_drum else None
                lines.extend(self._emit_staff_timeline(p.pid, drum_pid, mn, 1, mlen, evs))
                if p.staves == 2:
                    lines.append(f'      <backup><duration>{mlen}</duration></backup>')
                    lines.extend(self._emit_staff_timeline(p.pid, drum_pid, mn, 2, mlen, evs))
                lines.append('    </measure>')
            lines.append('  </part>')
        lines.append('</score-partwise>')
        return '\n'.join(lines)


def run_musescore(src: Path, dst: Path) -> None:
    """Invoke MuseScore4.exe synchronously via PowerShell Start-Process -Wait."""
    if dst.exists():
        dst.unlink()
    dst.parent.mkdir(parents=True, exist_ok=True)
    ps_cmd = (
        f"Start-Process -FilePath '{MSCORE_EXE}' "
        f"-ArgumentList @('-o', '{dst}', '{src}') -Wait -PassThru -NoNewWindow | Out-Null"
    )
    subprocess.run(['powershell', '-NoProfile', '-Command', ps_cmd], check=True)
    if not dst.exists() or dst.stat().st_size < 1024:
        raise RuntimeError(f'MuseScore4 failed to produce valid output: {dst}')


def patch_mscz(mscz_path: Path, parts: list[PartSpec], master_db: float = -4.5) -> None:
    """Patch .mscx (<Harmony><play>0</play> + CC10 pan), score_style.mss, and audiosettings.json."""
    tmp_path = mscz_path.with_suffix('.mscz.tmp')
    with zipfile.ZipFile(mscz_path, 'r') as zin:
        entries = {name: zin.read(name) for name in zin.namelist()}

    mscx_name = [n for n in entries if n.endswith('.mscx')][0]
    mroot = ET.fromstring(entries[mscx_name])
    for harm in mroot.findall('.//Harmony'):
        play_el = harm.find('play')
        if play_el is None:
            play_el = ET.SubElement(harm, 'play')
        play_el.text = '0'

    mscx_parts = mroot.findall('./Score/Part')
    for idx, pt in enumerate(mscx_parts):
        if idx >= len(parts):
            break
        pan_01 = parts[idx].pan
        cc10 = int(round(max(0, min(127, 64 + pan_01 * 63))))
        for ch in pt.findall('./Instrument/Channel'):
            ctrl_map = {ctrl.get('ctrl'): ctrl for ctrl in ch.findall('controller')}
            if '10' in ctrl_map:
                ctrl_map['10'].set('value', str(cc10))
            else:
                c = ET.SubElement(ch, 'controller')
                c.set('ctrl', '10')
                c.set('value', str(cc10))
    entries[mscx_name] = ET.tostring(mroot, encoding='utf-8', xml_declaration=True)

    if 'score_style.mss' in entries:
        mss_root = ET.fromstring(entries['score_style.mss'])
        style = mss_root.find('Style')
        if style is None:
            style = mss_root
        for tag, val in [
            ('hideEmptyStaves', '1'),
            ('dontHideStavesInFirstSystem', '0'),
            ('hideInstrumentNameIfOneInstrument', '0'),
        ]:
            el = style.find(tag)
            if el is None:
                el = ET.SubElement(style, tag)
            el.text = val
        entries['score_style.mss'] = ET.tostring(mss_root, encoding='utf-8', xml_declaration=True)

    asj = json.loads(entries.get('audiosettings.json', b'{}'))
    asj['activeSoundProfile'] = 'MuseScore Basic'
    asj['master'] = {'balance': 0, 'fxChain': {}, 'volumeDb': master_db}
    asj['aux'] = [
        {
            'out': {
                'balance': 0,
                'fxChain': {
                    '0': {
                        'active': True,
                        'chainOrder': 0,
                        'resourceMeta': {
                            'attributes': {},
                            'hasNativeEditorSupport': True,
                            'id': 'Muse Reverb',
                            'type': 'muse_plugin',
                            'vendor': 'Muse',
                        },
                        'unitConfiguration': {},
                    }
                },
                'volumeDb': -2.0,
            },
            'soloMuteState': {'mute': False, 'solo': False},
        },
        {
            'out': {'balance': 0, 'fxChain': {}, 'volumeDb': 0},
            'soloMuteState': {'mute': False, 'solo': False},
        },
    ]

    tracks = []
    for idx, pt in enumerate(mscx_parts):
        if idx >= len(parts):
            break
        spec = parts[idx]
        part_id = pt.get('id') or str(idx + 1)
        inst_el = pt.find('Instrument')
        inst_id = (inst_el.get('id') if inst_el is not None else None) or 'grand-piano'
        tracks.append(
            {
                'in': {
                    'resourceMeta': {
                        'attributes': {
                            'playbackSetupData': 'last.last.last',
                            'soundFontName': 'MS Basic',
                        },
                        'hasNativeEditorSupport': False,
                        'id': 'MS Basic',
                        'type': 'fluid_soundfont',
                        'vendor': 'Fluid',
                    },
                    'unitConfiguration': {},
                },
                'instrumentId': inst_id,
                'out': {
                    'auxSends': [
                        {'active': True, 'signalAmount': spec.rev_send},
                        {'active': False, 'signalAmount': 0.0},
                    ],
                    'balance': spec.pan,
                    'fxChain': {},
                    'volumeDb': spec.vol_db,
                },
                'partId': str(part_id),
                'soloMuteState': {'mute': False, 'solo': False},
            }
        )
    asj['tracks'] = tracks
    entries['audiosettings.json'] = json.dumps(asj, ensure_ascii=False, indent=2).encode('utf-8')

    with zipfile.ZipFile(tmp_path, 'w', zipfile.ZIP_DEFLATED) as zout:
        for name, data in entries.items():
            zout.writestr(name, data)
    shutil.move(tmp_path, mscz_path)


def read_wav_any(path: Path) -> tuple[int, np.ndarray]:
    with open(path, 'rb') as f:
        f.read(12)
        nch = sr = bps = tag = 0
        db = b''
        while True:
            ch = f.read(8)
            if len(ch) < 8:
                break
            cid, csz = struct.unpack('<4sI', ch)
            if cid == b'fmt ':
                fmt = f.read(csz)
                tag, nch, sr, _, _, bps = struct.unpack('<HHIIHH', fmt[:16])
            elif cid == b'data':
                db = f.read(csz)
                if csz & 1:
                    f.read(1)
            else:
                f.seek(csz + (csz & 1), 1)
    if tag == 3 and bps == 32:
        arr = np.frombuffer(db, dtype='<f4').reshape(-1, nch).astype(np.float32)
    elif tag == 1 and bps == 16:
        arr = np.frombuffer(db, dtype='<i2').reshape(-1, nch).astype(np.float32) / 32768.0
    elif tag == 1 and bps == 24:
        b = np.frombuffer(db, dtype=np.uint8).reshape(-1, 3)
        x = (
            b[:, 0].astype(np.int32)
            | (b[:, 1].astype(np.int32) << 8)
            | (b[:, 2].astype(np.int32) << 16)
        )
        x = np.where(x & 0x800000, x - 0x1000000, x)
        arr = (x.astype(np.float32) / 8388608.0).reshape(-1, nch)
    else:
        raise ValueError(f'Unsupported WAV format tag={tag}, bps={bps} in {path}')
    return sr, arr


def write_wav_24bit(path: Path, sr: int, arr: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = np.clip(np.round(arr * 8388607.0), -8388608, 8388607).astype('<i4')
    raw = pcm.view(np.uint8).reshape(-1, arr.shape[1], 4)[:, :, :3].tobytes()
    nch = arr.shape[1]
    data_sz = len(raw)
    with open(path, 'wb') as f:
        f.write(b'RIFF' + struct.pack('<I', 36 + data_sz) + b'WAVE')
        f.write(b'fmt ' + struct.pack('<IHHIIHH', 16, 1, nch, sr, sr * nch * 3, nch * 3, 24))
        f.write(b'data' + struct.pack('<I', data_sz))
        f.write(raw)


def zero_phase_eq_ola(
    audio: np.ndarray,
    sr: int,
    bands: list[tuple[str, float, float, float]],
    blk: int = 65536,
) -> np.ndarray:
    is_1d = audio.ndim == 1
    if is_1d:
        audio = audio[:, None]
    n, _ = audio.shape
    hop = blk // 2
    win = np.hanning(blk).astype(np.float32)
    freqs = np.fft.rfftfreq(blk, 1.0 / sr).astype(np.float64)
    H = np.ones_like(freqs, dtype=np.float64)
    for kind, fc, gain_db, q in bands:
        if kind == 'hpf':
            f = np.maximum(freqs, 1.0)
            H *= 1.0 / np.sqrt(1.0 + (fc / f) ** 4)
        elif kind == 'lpf':
            H *= 1.0 / np.sqrt(1.0 + (freqs / fc) ** 4)
        elif kind == 'bell':
            bw = fc / max(q, 0.2)
            resp = np.exp(-0.5 * ((freqs - fc) / (0.5 * bw)) ** 2)
            H *= 10.0 ** ((gain_db * resp) / 20.0)
        elif kind == 'hshelf':
            resp = 1.0 / (1.0 + (fc / np.maximum(freqs, 1.0)) ** 3)
            H *= 10.0 ** ((gain_db * resp) / 20.0)
    H_f32 = H.astype(np.float32)[:, None]

    pad = blk
    padded = np.pad(audio.astype(np.float32), ((pad, pad), (0, 0)), mode='constant')
    out = np.zeros_like(padded, dtype=np.float32)
    wsum = np.zeros(len(padded), dtype=np.float32)
    for pos in range(0, len(padded) - blk + 1, hop):
        seg = padded[pos : pos + blk] * win[:, None]
        rec = np.fft.irfft(np.fft.rfft(seg, axis=0) * H_f32, n=blk, axis=0) * win[:, None]
        out[pos : pos + blk] += rec
        wsum[pos : pos + blk] += win**2
    wsum = np.maximum(wsum, 1e-8)
    res = (out / wsum[:, None])[pad : pad + n]
    return res[:, 0] if is_1d else res


def make_hall_ir(sr: int, rt60: float = 0.95, pre_delay_ms: float = 24.0) -> np.ndarray:
    pre_s = int(round(pre_delay_ms * 0.001 * sr))
    tail_s = int(round(rt60 * 1.4 * sr))
    rng = np.random.default_rng(2026)
    noise = rng.standard_normal((tail_s, 2)).astype(np.float32)
    t = np.arange(tail_s, dtype=np.float32) / sr
    decay = np.exp(-6.907755 * t / rt60)[:, None]
    ir_tail = noise * decay
    ir_tail = zero_phase_eq_ola(
        ir_tail, sr, [('hpf', 270.0, 0.0, 1.0), ('lpf', 4100.0, 0.0, 1.0)], blk=32768
    )
    l2 = np.sqrt(np.sum(ir_tail**2, axis=0) + 1e-12)
    ir_tail /= l2[None, :]
    return np.vstack([np.zeros((pre_s, 2), dtype=np.float32), ir_tail])


def convolve_stereo_ola(audio: np.ndarray, ir: np.ndarray, blk: int = 131072) -> np.ndarray:
    n = len(audio)
    ir_len = len(ir)
    fft_n = blk
    hop = blk - ir_len + 1
    if hop < blk // 4:
        fft_n = 1 << int(math.ceil(math.log2(ir_len * 4)))
        hop = fft_n - ir_len + 1
    IR_F = np.fft.rfft(ir, n=fft_n, axis=0)
    out = np.zeros((n + ir_len, 2), dtype=np.float32)
    for pos in range(0, n, hop):
        end = min(n, pos + hop)
        seg = np.zeros((fft_n, 2), dtype=np.float32)
        seg[: end - pos] = audio[pos:end]
        conv = np.fft.irfft(np.fft.rfft(seg, axis=0) * IR_F, n=fft_n, axis=0).astype(np.float32)
        w_end = min(len(out), pos + fft_n)
        out[pos:w_end] += conv[: w_end - pos]
    return out[:n]


def opto_compress(
    sig: np.ndarray,
    sr: int,
    thresh_db: float = -18.0,
    ratio: float = 1.75,
    att_ms: float = 15.0,
    rel_ms: float = 140.0,
) -> np.ndarray:
    hop = int(round(0.002 * sr))
    n_frm = (len(sig) + hop - 1) // hop
    mono = np.mean(sig, axis=1) if sig.ndim == 2 else sig
    pad = np.pad(mono, (0, n_frm * hop - len(mono)))
    rms = np.sqrt(np.mean(pad.reshape(n_frm, hop) ** 2, axis=1) + 1e-12)
    db = 20.0 * np.log10(rms)
    knee = 4.0
    over = db - thresh_db
    gr_db = np.zeros_like(db)
    hi = over > knee * 0.5
    mid = (over > -knee * 0.5) & ~hi
    gr_db[hi] = over[hi] * (1.0 - 1.0 / ratio)
    gr_db[mid] = ((over[mid] + knee * 0.5) ** 2) / (2.0 * knee) * (1.0 - 1.0 / ratio)

    a_att = math.exp(-0.002 / (att_ms * 0.001))
    a_rel = math.exp(-0.002 / (rel_ms * 0.001))
    env = np.zeros_like(gr_db)
    cur = 0.0
    for i in range(n_frm):
        tgt = float(gr_db[i])
        coef = a_att if tgt > cur else a_rel
        cur = coef * cur + (1.0 - coef) * tgt
        env[i] = cur
    gain = 10.0 ** (-env / 20.0)
    t_frm = np.arange(n_frm) * hop + hop * 0.5
    g_full = np.interp(np.arange(len(sig)), t_frm, gain).astype(np.float32)
    return sig * (g_full[:, None] if sig.ndim == 2 else g_full)


def lookahead_limiter(
    audio: np.ndarray, sr: int, ceil_db: float = -1.2, look_ms: float = 5.0, rel_ms: float = 80.0
) -> tuple[np.ndarray, float]:
    ceil_lin = 10.0 ** (ceil_db / 20.0)
    look = int(round(look_ms * 0.001 * sr))
    pk = np.max(np.abs(audio), axis=1)
    hop = max(1, look // 4)
    n_blk = (len(pk) + hop - 1) // hop
    pad = np.pad(pk, (0, n_blk * hop - len(pk)))
    bmax = np.max(pad.reshape(n_blk, hop), axis=1)
    fmax = np.copy(bmax)
    for shift in range(1, 5):
        fmax[:-shift] = np.maximum(fmax[:-shift], bmax[shift:])
    req = np.minimum(1.0, ceil_lin / np.maximum(fmax, 1e-9))
    rel_blk = math.exp(-hop / (rel_ms * 0.001 * sr))
    g_blk = np.ones_like(req)
    cur = 1.0
    for i in range(len(req)):
        if req[i] < cur:
            cur = float(req[i])
        else:
            cur = rel_blk * cur + (1.0 - rel_blk) * float(req[i])
        g_blk[i] = cur
    t_b = np.arange(len(g_blk)) * hop
    g_full = np.interp(np.arange(len(audio)), t_b, g_blk).astype(np.float32)
    out = audio * g_full[:, None]
    max_gr = -20.0 * math.log10(float(np.min(g_full)) + 1e-12)
    out = np.clip(out, -0.990, 0.990)
    return out, max_gr


def master_game_bgm(
    raw_wav: Path,
    master_wav: Path,
    eq_bands: list[tuple[str, float, float, float]] | None = None,
    wet_ratio: float = 0.05,
    target_rms_db: float = -15.5,
) -> None:
    """Pure-NumPy float32 OLA game BGM mastering: <=80ms onset, cohesive hall, -1.2 dBFS limiter."""
    sr, arr = read_wav_any(raw_wav)
    if sr != SR_OUT:
        raise ValueError(f'Expected 48 kHz WAV from MuseScore, got {sr}')
    if arr.shape[1] == 1:
        arr = np.column_stack([arr[:, 0], arr[:, 0]])

    # 1. Trim leading silence to 15 ms pre-onset and trailing silence past -65 dBFS
    env_pk = np.max(np.abs(arr), axis=1)
    onsets = np.flatnonzero(env_pk >= 10.0 ** (-50.0 / 20.0))
    if len(onsets) == 0:
        raise RuntimeError(f'Rendered WAV is silent: {raw_wav}')
    first_idx = int(onsets[0])
    pre_roll = int(round(0.015 * sr))
    if first_idx >= pre_roll:
        arr = arr[first_idx - pre_roll :]
    else:
        arr = np.pad(arr, ((pre_roll - first_idx, 0), (0, 0)), mode='constant')

    env_pk2 = np.max(np.abs(arr), axis=1)
    tails = np.flatnonzero(env_pk2 >= 10.0 ** (-65.0 / 20.0))
    last_idx = int(tails[-1])
    end_idx = min(len(arr), last_idx + int(round(0.320 * sr)))
    arr = arr[:end_idx]

    # 2. Zero-phase OLA EQ + subtle hall glue
    bands = [('hpf', 32.0, 0.0, 1.0)] + (eq_bands or [])
    proc = zero_phase_eq_ola(arr, sr, bands, blk=65536)
    del arr
    gc.collect()

    if wet_ratio > 0.0:
        ir = make_hall_ir(sr, rt60=0.95, pre_delay_ms=24.0)
        wet = convolve_stereo_ola(proc, ir, blk=131072)
        proc = (proc * (1.0 - wet_ratio * 0.35) + wet * wet_ratio).astype(np.float32)
        del wet
        gc.collect()

    # 3. Gentle opto compression & active RMS normalization (-15.5 dBFS)
    proc = opto_compress(proc, sr, thresh_db=-18.0, ratio=1.75, att_ms=15.0, rel_ms=140.0)
    win = int(0.1 * sr)
    nb = len(proc) // win
    if nb > 0:
        blk_e = np.mean(proc[: nb * win].reshape(nb, win, 2) ** 2, axis=(1, 2))
        active = blk_e[blk_e > 1e-6]
        act_rms = math.sqrt(float(np.mean(active)) + 1e-12) if len(active) else 0.1
    else:
        act_rms = float(np.sqrt(np.mean(proc**2)) + 1e-12)
    proc *= np.float32((10.0 ** (target_rms_db / 20.0)) / act_rms)

    # 4. Crisp 8 ms fade-in & 500 ms cosine fade-out before peak limiting
    fi = min(len(proc), int(round(0.008 * sr)))
    proc[:fi] *= (0.5 * (1.0 - np.cos(np.pi * np.arange(fi) / fi))).astype(np.float32)[:, None]
    fo = min(len(proc), int(round(0.500 * sr)))
    proc[-fo:] *= (0.5 * (1.0 + np.cos(np.pi * np.arange(fo) / fo))).astype(np.float32)[:, None]

    master, max_gr = lookahead_limiter(proc, sr, ceil_db=-1.2, look_ms=5.0, rel_ms=80.0)
    # Guarantee clean floor in final 50 ms even after limiter release
    proc_tail = min(len(master), int(round(0.080 * sr)))
    master[-proc_tail:] *= (0.5 * (1.0 + np.cos(np.pi * np.arange(proc_tail) / proc_tail))).astype(
        np.float32
    )[:, None]
    del proc
    gc.collect()

    write_wav_24bit(master_wav, sr, master)
    print(f'  Mastered {master_wav.name}: dur={len(master) / sr:.2f}s, LimGR={max_gr:.2f} dB')


def encode_mp3(master_wav: Path, mp3_out: Path, bitrate_kbps: int) -> None:
    mp3_out.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg,
        '-y',
        '-i',
        str(master_wav),
        '-vn',
        '-c:a',
        'libmp3lame',
        '-b:a',
        f'{bitrate_kbps}k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-map_metadata',
        '-1',
        '-write_xing',
        '1',
        str(mp3_out),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def decode_mp3_metrics(mp3_path: Path) -> dict[str, float]:
    """Decode MP3 to 44.1 kHz stereo float32 via ffmpeg and measure quality metrics."""
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg,
        '-v',
        'error',
        '-i',
        str(mp3_path),
        '-f',
        'f32le',
        '-ac',
        '2',
        '-ar',
        '44100',
        'pipe:1',
    ]
    proc = subprocess.run(cmd, check=True, capture_output=True)
    arr = np.frombuffer(proc.stdout, dtype='<f4').reshape(-1, 2)
    sr = 44100
    dur = len(arr) / sr
    pk = float(np.max(np.abs(arr)))
    pk_db = 20.0 * math.log10(pk + 1e-12)
    env_pk = np.max(np.abs(arr), axis=1)
    onsets = np.flatnonzero(env_pk >= 10.0 ** (-50.0 / 20.0))
    init_sil_ms = (int(onsets[0]) / sr * 1000.0) if len(onsets) else dur * 1000.0

    win = int(0.1 * sr)
    nb = len(arr) // win
    blk_e = np.mean(arr[: nb * win].reshape(nb, win, 2) ** 2, axis=(1, 2))
    active = blk_e[blk_e > 1e-6]
    act_rms_db = 10.0 * math.log10(float(np.mean(active)) + 1e-12) if len(active) else -99.0

    tail_n = min(len(arr), int(0.05 * sr))
    tail_rms_db = 20.0 * math.log10(float(np.sqrt(np.mean(arr[-tail_n:] ** 2)) + 1e-12))
    clips = int(np.sum(np.abs(arr) >= 1.0))

    return {
        'duration_s': round(dur, 3),
        'bytes': int(mp3_path.stat().st_size),
        'rms_dbfs': round(act_rms_db, 2),
        'peak_dbfs': round(pk_db, 2),
        'peak_linear': round(pk, 5),
        'initial_silence_ms': round(init_sil_ms, 2),
        'tail_50ms_rms_dbfs': round(tail_rms_db, 2),
        'clips': clips,
    }


def save_audition_clip_24k(master_wav: Path, dst_wav: Path, t0: float, t1: float) -> None:
    """Slice a 24 kHz 16-bit stereo audition WAV clip from mastered 48 kHz WAV."""
    sr, arr = read_wav_any(master_wav)
    i0 = max(0, int(round(t0 * sr)))
    i1 = min(len(arr), int(round(t1 * sr)))
    seg = arr[i0:i1]
    seg = seg[: len(seg) - (len(seg) & 1)]
    seg24 = 0.5 * (seg[0::2] + seg[1::2])
    pcm = np.clip(np.round(seg24 * 32767.0), -32768, 32767).astype('<i2')
    dst_wav.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(dst_wav), 'wb') as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr // 2)
        wf.writeframes(pcm.tobytes())
