"""Account invariants shared by local writes and peer synchronization."""

LEGACY_ADMIN_ID = 'fanmm01'


def normalize_record(kind, value):
    if kind == 'autochess_account' and str(value.get('id', '')).lower() == LEGACY_ADMIN_ID:
        value = dict(value, role='user', permissions=[], bootstrap_admin=False)
    return value
