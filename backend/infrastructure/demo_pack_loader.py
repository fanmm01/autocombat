"""Non-destructive, idempotent startup loader for bundled presentation demo saves.

Behavior guarantees:
  1. Never modifies or deletes any account or record unrelated to the target username.
  2. If the target account already exists on a hosted backend, preserves its password,
     wx_openid, display_name, role, permissions, tokens, and existing saves; only tops up
     demo baseline coins/rank/starter unlocks when currently below the demo floor.
  3. Inserts bundled demo saves strictly when absent, using unique `demo_<user>_*` IDs,
     and records a one-time completion marker (`demo_pack_state`) so subsequent reloads
     never overwrite played progress or resurrect intentionally deleted saves.
  4. Automatically skips during unit tests (`unittest`/`pytest`) unless explicitly enabled
     with `AUTOCOMBAT_ENABLE_DEMO_PACK=1`.
"""

import copy
import json
import os
import sys
import time
from pathlib import Path

from accounts.autochess_auth import KIND_ACCOUNT
from autochess.autochess_ranked import normalize_ranked_profile
from accounts.classic_progression import ClassicProgression, balance as wallet_balance, set_balance
from catalog import characters_data as cd

DEFAULT_PACK_PATH = Path(__file__).resolve().parents[1] / 'data' / 'fmm02_demo_pack.json'
PACK_STATE_KIND = 'demo_pack_state'


def _should_run(app=None):
    if os.environ.get('AUTOCOMBAT_DISABLE_DEMO_PACK', '').strip().lower() in ('1', 'true', 'yes'):
        return False
    if os.environ.get('AUTOCOMBAT_ENABLE_DEMO_PACK', '').strip().lower() in ('1', 'true', 'yes'):
        return True
    if app is not None and app.config.get('TESTING'):
        return False
    if 'pytest' in sys.modules or 'unittest' in sys.modules:
        return False
    return True


def _find_account(store, username):
    target_lower = username.lower()
    direct = store.get(KIND_ACCOUNT, target_lower)
    if direct:
        return direct
    for rec in store.list(KIND_ACCOUNT):
        if str(rec.get('username') or '').strip().lower() == target_lower:
            return rec
    return None


def _rebind_record(kind, doc, target_account_id, display_name):
    item = copy.deepcopy(doc)
    owner = f'acc:{target_account_id}'
    if kind == 'autochess_match':
        item['owner'] = owner
        state = item.get('state')
        if isinstance(state, dict):
            pid = state.get('player_id')
            commanders = state.get('commanders')
            if isinstance(commanders, dict) and pid in commanders and isinstance(commanders[pid], dict):
                commanders[pid]['account_id'] = target_account_id
                if display_name:
                    commanders[pid]['name'] = display_name
    elif kind == 'classic_match':
        item['account_id'] = target_account_id
    elif kind == 'classic_melee':
        item['account_id'] = target_account_id
        parts = item.get('participants')
        if isinstance(parts, dict):
            new_parts = {}
            for _, pdoc in parts.items():
                p_copy = copy.deepcopy(pdoc)
                p_copy['account_id'] = target_account_id
                if display_name:
                    p_copy['name'] = display_name
                new_parts[target_account_id] = p_copy
            item['participants'] = new_parts
        params = item.get('params')
        if isinstance(params, dict) and isinstance(params.get('teams'), list):
            for team in params['teams']:
                if isinstance(team, dict) and not team.get('is_ai') and display_name:
                    team['owner_name'] = display_name
    elif kind == 'tournament':
        item['owner'] = owner
        if isinstance(item.get('classic'), dict):
            item['classic']['account_id'] = target_account_id
    return item


def _ensure_target_account(store, auth, account_spec):
    username = str(account_spec['username']).strip()
    display_name = str(account_spec.get('display_name') or username)
    min_coins = int(account_spec.get('min_coins', 1800))
    std_floor = account_spec.get('ranked_floor') or {}
    hhs_floor = account_spec.get('ranked_half_hs_floor') or {}
    ensure_unlocked = list(account_spec.get('ensure_unlocked') or ())

    rec = _find_account(store, username)
    created = False
    if rec is None:
        default_pw = os.environ.get('AUTOCOMBAT_DEMO_PACK_PASSWORD') or str(
            account_spec.get('initial_password') or 'Fmm02Demo2026!'
        )
        pub, _ = auth.register(username, default_pw, display_name=display_name)
        rec = store.get(KIND_ACCOUNT, pub['id'])
        created = True

    changed = created
    acc_id = rec['id']

    # Non-destructively top up coins only if currently below demo floor.
    if wallet_balance(rec) < min_coins:
        set_balance(rec, min_coins)
        changed = True

    # Non-destructively ensure ranked floors (never downgrade real progress).
    for field, floor in (('ranked', std_floor), ('ranked_half_hs', hhs_floor)):
        if not floor:
            continue
        cur = normalize_ranked_profile(rec.get(field))
        if int(cur.get('total_lp', 0)) < int(floor.get('total_lp', 0)):
            merged = dict(cur)
            for k, v in floor.items():
                if k in ('total_lp', 'peak_lp', 'win_streak', 'shield_cards', 'games', 'top4', 'wins', 'placement_sum'):
                    merged[k] = max(int(cur.get(k, 0)), int(v))
                elif k == 'silver_floor':
                    merged[k] = bool(cur.get(k) or v)
            merged['coins'] = wallet_balance(rec)
            rec[field] = normalize_ranked_profile(merged)
            changed = True

    # Ensure classic_roster exists and includes required demo showcase characters without removing any existing unlocks.
    enabled_serials = {c['serial'] for c in cd.ALL_CHARACTERS}
    prog = ClassicProgression(auth, lambda: enabled_serials)
    had_roster = 'classic_roster' in rec
    prog.ensure(rec)
    if not had_roster:
        changed = True
    unlocked = list(rec['classic_roster'].get('unlocked') or [])
    for serial in ensure_unlocked:
        if serial in enabled_serials and serial not in unlocked:
            unlocked.append(serial)
            changed = True
    rec['classic_roster']['unlocked'] = unlocked

    if changed:
        store.put(KIND_ACCOUNT, rec)

    return acc_id, str(rec.get('display_name') or username), created


def load_bundled_demo_pack(store, auth, app=None, pack_path=None):
    """Idempotently load bundled demo saves on backend startup/reload."""
    if not _should_run(app):
        return {'skipped': True, 'reason': 'test_or_disabled'}

    path = Path(pack_path) if pack_path else DEFAULT_PACK_PATH
    if not path.is_file():
        return {'skipped': True, 'reason': 'pack_missing'}

    try:
        pack = json.loads(path.read_text(encoding='utf-8'))
    except Exception as exc:  # noqa: BLE001
        print(f'[demo-pack] Failed to read {path}: {exc}', file=sys.stderr)
        return {'skipped': True, 'reason': 'parse_error', 'error': str(exc)}

    pack_id = str(pack.get('pack_id') or '').strip()
    if not pack_id:
        return {'skipped': True, 'reason': 'invalid_pack'}

    force = os.environ.get('AUTOCOMBAT_DEMO_PACK_FORCE', '').strip().lower() in ('1', 'true', 'yes')
    if not force and store.get(PACK_STATE_KIND, pack_id) is not None:
        return {'skipped': True, 'reason': 'already_applied', 'pack_id': pack_id}

    account_spec = pack.get('account') or {}
    if not account_spec.get('username'):
        return {'skipped': True, 'reason': 'missing_account_spec'}

    acc_id, display_name, created = _ensure_target_account(store, auth, account_spec)

    inserted = 0
    existing = 0
    for entry in pack.get('records') or ():
        kind = entry.get('kind')
        doc = entry.get('body')
        if not kind or not isinstance(doc, dict) or not doc.get('id'):
            continue
        rid = str(doc['id'])
        if store.get(kind, rid) is not None:
            existing += 1
            continue
        rebound = _rebind_record(kind, doc, acc_id, display_name)
        store.put(kind, rebound)
        inserted += 1

    store.put(
        PACK_STATE_KIND,
        {
            'id': pack_id,
            'account_id': acc_id,
            'username': account_spec['username'],
            'account_created': created,
            'inserted': inserted,
            'existing': existing,
            'applied_at': time.time(),
        },
    )
    print(
        f"[demo-pack] Loaded '{pack_id}' for user '{account_spec['username']}' "
        f"(account_id={acc_id}, created={created}, inserted={inserted}, kept_existing={existing})"
    )
    return {
        'skipped': False,
        'pack_id': pack_id,
        'account_id': acc_id,
        'created': created,
        'inserted': inserted,
        'existing': existing,
    }
