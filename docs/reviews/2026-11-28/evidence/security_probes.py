"""Security probes for the 2026-11-28 review. In-process only; no external network.

Run from the repository root:
    python docs/reviews/2026-11-28/evidence/security_probes.py

All SQLite state and the WebUI runtime directory are redirected to a temporary
folder. The probes never connect to a running service.
"""
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / 'backend'))


def probe_default_admin(runtime):
    """Does a fresh store authenticate with the hardcoded primary password?"""
    from ui_store import Store
    from autochess_auth import AutoChessAuthService, PRIMARY_ADMIN_DEFAULT_PASSWORD

    store = Store(Path(runtime) / 'auth-probe.sqlite3')
    auth = AutoChessAuthService(store)
    try:
        account, token = auth.login('fanmm01', PRIMARY_ADMIN_DEFAULT_PASSWORD)
        return {
            'login_with_default_password': True,
            'role': account['role'],
            'permissions': account['permissions'],
            'token_issued': bool(token),
        }
    except Exception as exc:
        return {'login_with_default_password': False, 'error': str(exc)}


def probe_legacy_battle_api():
    """Unauthenticated state read, claimed player_id, and group overwrite."""
    import battle_http_server as srv

    srv._debug_log = lambda *args, **kwargs: None
    client = srv.app.test_client()
    serials = client.get('/api/characters').get_json().get('serials', [])
    if len(serials) < 2:
        return {'error': 'character catalog unavailable'}
    me, foe = serials[0], serials[1]
    group = 'security-probe'
    created = client.post('/api/pvp/create', json={
        'group_id': group, 'mode': 'pve', 'self_serial': me,
        'opponent_serials': [foe], 'player_uid': 'victim_pid',
    })
    state = client.get(f'/api/pvp/{group}/state')
    fake_ai = client.post(f'/api/pvp/{group}/setaiact', json={
        'player_id': 'victim_pid', 'target_serial': me, 'overrides': {'main': [[['.s0', 1]]]},
    })
    started = client.post(f'/api/pvp/{group}/pr', json={'player_id': 'victim_pid'})
    overwritten = client.post('/api/pvp/create', json={
        'group_id': group, 'mode': 'pve', 'self_serial': me,
        'opponent_serials': [foe], 'player_uid': 'someone_else',
    })
    engine = srv._battles.get(group)
    return {
        'create_status': created.status_code,
        'unauthenticated_state_status': state.status_code,
        'unauthenticated_state_has_payload': bool((state.get_json() or {}).get('initiative')),
        'setaiact_as_claimed_player_status': fake_ai.status_code,
        'start_as_claimed_player_status': started.status_code,
        'overwrite_same_group_status': overwritten.status_code,
        'controllers_after_overwrite': sorted(engine._player_controllers) if engine else [],
    }


def probe_workspace_scope(runtime):
    """Can a story workspace be opened at the project root or runtime folder?"""
    from ui_store import Store
    from story_workspace import Workspaces

    workspaces = Workspaces(Path(runtime), Store(Path(runtime) / 'workspace-probe.sqlite3'), None)
    result = {}
    project = workspaces.open_workspace(ROOT)
    listing = workspaces.scan_files(project)
    source = workspaces.read_file(project, 'backend/autochess_auth.py')
    result['project_root_workspace'] = {
        'listed_files': len(listing),
        'lists_backend_source': any(x['path'] == 'backend/autochess_auth.py' for x in listing),
        'backend_source_chars': len(source['content']),
        'contains_primary_admin_const': 'PRIMARY_ADMIN_DEFAULT_PASSWORD' in source['content'],
    }
    runtime_dir = ROOT / '.ui-runtime'
    if runtime_dir.is_dir():
        runtime_ws = workspaces.open_workspace(runtime_dir)
        names = {x['path'] for x in workspaces.scan_files(runtime_ws)}
        item = {}
        if 'upgrade-cookies.txt' in names:
            item['local_cookie_file_chars'] = len(workspaces.read_file(runtime_ws, 'upgrade-cookies.txt')['content'])
        item['log_files_listed'] = sum(1 for name in names if name.endswith('.out.log'))
        result['runtime_folder_workspace'] = item
    return result


def main():
    with tempfile.TemporaryDirectory(prefix='autocombat-security-') as runtime:
        env = dict(AUTOCOMBAT_RUNTIME_DIR=runtime, AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD='',
                   AUTOCOMBAT_DB_SYNC_TOKEN='', AUTOCOMBAT_DB_SYNC_PEER='',
                   AUTOCOMBAT_TRUST_WX_CLOUD_HEADERS='', AUTOCOMBAT_UI_INSTANCE='8889')
        with patch.dict(os.environ, env):
            result = {
                'SEC-01_default_admin': probe_default_admin(runtime),
                'SEC-03_legacy_battle_api': probe_legacy_battle_api(),
                'SEC-04_workspace_scope': probe_workspace_scope(runtime),
            }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
