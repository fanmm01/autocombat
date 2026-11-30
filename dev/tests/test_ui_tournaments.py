"""Exercise tournament creation before any standalone AI modules are loaded."""
import os
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = (Path(__file__).resolve().parents[2] / 'backend')


class TournamentStartupTests(unittest.TestCase):
    def test_cold_backend_creates_all_formats_and_retires_fast_option(self):
        # Importing test_ui first loads ai_trainer and conceals missing exports
        # in the integrated backend's synthetic battle_engine module.
        for backend in ('battle_http_server', 'autocombat_backend'):
            with self.subTest(backend=backend):
                script = "\nimport importlib\nimport logging\nimport logging.handlers\nfrom pathlib import Path\nimport tempfile\nfrom unittest.mock import patch\n\nwith patch.object(logging.handlers, 'RotatingFileHandler', return_value=logging.NullHandler()):\n    if BACKEND == 'autocombat_backend':\n        import types, sys, merge_backend\n        srv = types.ModuleType(BACKEND)\n        srv.__file__ = str(Path(merge_backend.BASE) / 'autocombat_backend.py')\n        sys.modules[BACKEND] = srv\n        exec(compile(merge_backend.render_backend(), srv.__file__, 'exec'), srv.__dict__)\n    else:\n        srv = importlib.import_module(BACKEND)\nfrom infrastructure.ui_store import Store\nfrom config.combat_settings import snapshot\n\next = srv.app.extensions['combat_ui']\nclient = srv.app.test_client()\nassert client.post('/api/ui/session', json={'name': 'regression'}).status_code == 200\nservice = ext['tournaments']\nwith tempfile.TemporaryDirectory() as tmp:\n    service.store = Store(Path(tmp) / 'test.sqlite3')\n    with patch.object(service.management, 'snapshot_task'):\n        for fmt in ('1v1', '2v2', '3v3'):\n            response = client.post('/api/ui/tournaments', json={'format': fmt, 'seed': 77})\n            assert response.status_code == 200, response.get_data(as_text=True)\n            t = response.get_json()\n            assert t['format'] == fmt and t['status'] == 'paused'\n            assert len(t['teams']) >= 4 and t['schedule']\n            assert all(0 <= m['a'] < len(t['teams']) and 0 <= m['b'] < len(t['teams'])\n                       and m['a'] != m['b'] for m in t['schedule'])\n            cfg = snapshot()\n            if fmt != '1v1':\n                count = len(t['teams'])\n                assert len(t['schedule']) == count * cfg['TARGET_TEAM_MATCHES'] // 2\n                appearances = [0] * count\n                for match in t['schedule']:\n                    appearances[match['a']] += 1\n                    appearances[match['b']] += 1\n                assert appearances == [cfg['TARGET_TEAM_MATCHES']] * count\n            repeat = client.post('/api/ui/tournaments', json={'format': fmt, 'seed': 77}).get_json()\n            assert repeat['schedule'] == t['schedule']\n            response = client.post('/api/ui/tournaments/' + t['id'] + '/advance',\n                json={'op': 'fast', 'fast': True, 'revision': t['revision'], 'request_id': 'old-page'})\n            assert response.status_code == 400\n            assert not service.store.get('tournament', t['id']).get('fast')\n            t['owner'] = service.store.get('tournament', t['id'])['owner']\n            t['fast'] = True\n            service.store.put('tournament', t)\n        # Previously saved tournaments must not retain the retired setting.\n        from flask import Blueprint\n        from web.ui_tournaments import Tournaments\n        Tournaments(Blueprint('restart_test', __name__), service.c, service.management, service.store)\n        assert all('fast' not in t for t in service.store.list('tournament'))\n\nparams = ext['tasks'].params({'mode': 'verbose', 'team_a': ['Y1'], 'team_b': ['Y2'], 'fast': True})\nassert params['fast'] is False\n"
                result = subprocess.run(
                    [sys.executable, '-c', 'BACKEND = ' + repr(backend) + '\n' + script],
                    cwd=ROOT, capture_output=True, text=True, encoding='utf-8', timeout=60,
                    env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
                )
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
