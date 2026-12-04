"""Account-wide coins and permanent classic roster; AutoChess shops stay independent."""
import hashlib
import itertools
import random
import time

ACCOUNT = 'autochess_account'
STARTER_POOL = ('Y1', 'Y2', 'Y3', 'Y9', 'Y10', 'Y11', 'Y14', 'Y17', 'Y18', 'Y19')
STARTER_CORE = frozenset(('Y2', 'Y3', 'Y9', 'Y10', 'Y11'))
# Deliberately fixed prices, not a moving dependency on live balance ratings.
PRICES = {'Y4': 350, 'Y5': 400, 'Y12': 400, 'Y13': 400, 'Y15': 450, 'Y16': 450}


def balance(record):
    return max(0, int((record.get('wallet') or record.get('ranked') or {}).get('coins', 0)))


def set_balance(record, coins):
    record['wallet'] = dict(version=1, coins=max(0, int(coins)))
    for field in ('ranked', 'ranked_half_hs'):
        record.setdefault(field, {})['coins'] = record['wallet']['coins']


class ClassicProgression:
    def __init__(self, auth, serials):
        self.auth, self.store, self.serials = auth, auth.store, serials

    def ensure(self, record):
        set_balance(record, balance(record))
        if 'classic_roster' not in record:
            enabled = self.serials()
            pool = [s for s in STARTER_POOL if s in enabled]
            choices = [c for c in itertools.combinations(pool, 6) if len(set(c) & STARTER_CORE) >= 2]
            if not choices:
                raise ValueError('初始候选池至少需要六名启用角色及两名核心角色')
            seed = int.from_bytes(hashlib.sha256(('classic-starters-v1:' + record['id']).encode()).digest(), 'big')
            drawn = list(random.Random(seed).choice(choices))
            record['classic_roster'] = dict(version=1, starters=drawn, unlocked=drawn[:])
        return record

    def profile(self, account_id):
        with self.auth.lock, self.store.lock:
            record = self.store.get(ACCOUNT, account_id)
            if not record.get('wallet') or 'classic_roster' not in record:
                self.ensure(record)
                self.store.put(ACCOUNT, record)
            enabled = self.serials()
            roster = dict(record['classic_roster'])
            roster['starters'] = [s for s in roster.get('starters', []) if s in enabled]
            roster['unlocked'] = [s for s in roster.get('unlocked', []) if s in enabled]
            return dict(coins=balance(record), **roster,
                        prices={s: PRICES.get(s, 300) for s in sorted(enabled)})

    def unlock(self, account_id, serial):
        if serial not in self.serials():
            raise ValueError('角色不存在或已禁用')
        with self.auth.lock, self.store.lock:
            record = self.ensure(self.store.get(ACCOUNT, account_id))
            if serial not in record['classic_roster']['unlocked']:
                price = PRICES.get(serial, 300)
                if balance(record) < price:
                    raise ValueError('金币不足')
                set_balance(record, balance(record) - price)
                record['classic_roster']['unlocked'].append(serial)
                key = f'unlock:{account_id}:{serial}'
                self.store.put_many([(ACCOUNT, record), ('classic_ledger', dict(
                    id=key, account_id=account_id, amount=-price, serial=serial, time=time.time()))])
            return self.profile(account_id)

    def reward(self, account_id, key, amount, records=()):
        """A durable event key protects retries, reloads and repeated result screens."""
        key = account_id + ':' + key
        with self.auth.lock, self.store.lock:
            if self.store.get('classic_ledger', key):
                return 0
            record = self.ensure(self.store.get(ACCOUNT, account_id))
            set_balance(record, balance(record) + amount)
            self.store.put_many([(ACCOUNT, record), ('classic_ledger', dict(
                id=key, account_id=account_id, amount=amount, time=time.time())), *records])
            return amount
