"""Small registry critical sections and independently pinned entity locks."""

from contextlib import contextmanager
import os
import threading
import time

from werkzeug.exceptions import Conflict


class Entry:
    def __init__(self):
        self.lock = threading.RLock()
        self.condition = threading.Condition(self.lock)
        self.pins = 0
        self.touched = time.monotonic()


class EntityRegistry:
    def __init__(self, ui):
        self.ui = ui
        self.guard = threading.RLock()
        self.entries = {}
        self.limit = max(1, int(os.environ.get('AUTOCOMBAT_CACHE_LIMIT', '128')))
        self.finished_ttl = max(0, float(os.environ.get('AUTOCOMBAT_CACHE_FINISHED_TTL', '900')))
        self.idle_ttl = max(0, float(os.environ.get('AUTOCOMBAT_CACHE_IDLE_TTL', '1800')))

    def _cached(self, kind, identifier):
        return identifier in (self.ui.matches if kind == 'match' else self.ui.rooms)

    @contextmanager
    def pin(self, kind, identifier):
        self.collect()
        key = (kind, identifier)
        with self.guard:
            entry = self.entries.setdefault(key, Entry())
            entry.pins += 1
            entry.touched = time.monotonic()
        try:
            yield entry
        finally:
            with self.guard:
                entry.pins -= 1
                entry.touched = time.monotonic()
                if not entry.pins and not self._cached(*key):
                    self.entries.pop(key, None)

    @contextmanager
    def locked(self, kind, identifier):
        with self.pin(kind, identifier) as entry, entry.lock:
            yield entry

    def condition(self, kind, identifier):
        # Only called inside a pin/locked scope, including stream lifetimes.
        with self.guard:
            return self.entries[(kind, identifier)].condition

    def admit(self):
        self.collect(force=True)
        with self.guard:
            if len(self.ui.matches) + len(self.ui.rooms) >= self.limit:
                raise Conflict('对局缓存容量已满，请稍后重试')

    def collect(self, force=False):
        now = time.monotonic()
        with self.guard:
            count = len(self.ui.matches) + len(self.ui.rooms)
            for key, entry in sorted(list(self.entries.items()), key=lambda item: item[1].touched):
                kind, identifier = key
                if entry.pins or not entry.lock.acquire(blocking=False):
                    continue
                try:
                    match = (
                        self.ui.matches.get(identifier)
                        if kind == 'match'
                        else self.ui.room_matches.get(identifier)
                    )
                    room = self.ui.rooms.get(identifier) if kind == 'room' else None
                    if (match and match.phase == 'combat') or (
                        kind == 'room' and identifier in self.ui._room_steppers
                    ):
                        continue
                    finished = (match and match.phase == 'finished') or (
                        room and room.get('status') == 'finished'
                    )
                    ttl = self.finished_ttl if finished else self.idle_ttl
                    if now - entry.touched < ttl and not (force and count >= self.limit):
                        continue
                    if kind == 'match':
                        self.ui.matches.pop(identifier, None)
                        self.ui.versions.pop(identifier, None)
                    else:
                        self.ui.rooms.pop(identifier, None)
                        self.ui.room_matches.pop(identifier, None)
                        self.ui.room_versions.pop(identifier, None)
                    self.entries.pop(key, None)
                    count -= 1
                finally:
                    entry.lock.release()
