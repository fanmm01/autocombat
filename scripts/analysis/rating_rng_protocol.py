"""Opt-in benchmark-only random substreams; production RNGs are untouched."""

from collections import Counter
import hashlib
import random
import sys


class EventRandom(random.Random):
    """Independent streams per action context, call site, actor and draw kind.

    Only semantic call-site names are used (never mutable source line numbers).
    Each stream is a normal Random, retaining the original distribution APIs.
    """

    def __init__(self, seed, aliases=None, channel='combat'):
        super().__init__(seed)
        self.root_seed = seed
        self.aliases = aliases or {}
        self.channel = channel
        self.context = ('setup', 0, 'global', 0)
        self.streams = {}
        self.draws = Counter()
        self.actions = Counter()

    def begin_action(self, round_number, uid):
        actor = self.aliases.get(str(uid), str(uid))
        self.actions[round_number, actor] += 1
        self.context = ('action', round_number, actor, self.actions[round_number, actor])

    def seed(self, value=None, version=2):
        super().seed(value, version)
        if hasattr(self, 'streams'):
            if value is None:
                raise ValueError('Benchmark event streams require an explicit seed')
            self.root_seed = value
            self.streams.clear()
            self.draws.clear()
            self.actions.clear()
            self.context = ('setup', 0, 'global', 0)

    def _stream(self, draw_kind):
        frame = sys._getframe(2)
        site, actor = 'external', self.context[2]
        for _ in range(18):
            if frame is None:
                break
            module = frame.f_globals.get('__name__', '')
            if module not in ('random', __name__):
                site = module.rsplit('.', 1)[-1] + ':' + frame.f_code.co_name
                for name in ('uid', 'user_id', 'attacker_uid', 'attacker', 'target_uid'):
                    value = frame.f_locals.get(name)
                    if isinstance(value, str) and value in self.aliases:
                        actor = self.aliases[value]
                        break
                break
            frame = frame.f_back
        key = (self.channel, self.context, site, actor, draw_kind)
        stream = self.streams.get(key)
        if stream is None:
            seed = int.from_bytes(
                hashlib.blake2b(repr((self.root_seed, key)).encode(), digest_size=16).digest(),
                'big',
            )
            stream = self.streams[key] = random.Random(seed)
        self.draws[key] += 1
        return stream

    def random(self):
        return self._stream('uniform').random()

    def getrandbits(self, k):
        return self._stream('bits').getrandbits(k)

    def getstate(self):
        return (
            'rating-event-v1',
            self.root_seed,
            self.context,
            {key: value.getstate() for key, value in self.streams.items()},
            dict(self.draws),
            dict(self.actions),
        )

    def setstate(self, state):
        if state[0] != 'rating-event-v1':
            raise ValueError('Wrong event RNG protocol')
        _, self.root_seed, self.context, streams, draws, actions = state
        self.streams = {}
        for key, value in streams.items():
            rng = random.Random()
            rng.setstate(value)
            self.streams[key] = rng
        self.draws, self.actions = Counter(draws), Counter(actions)
