#!/usr/bin/env python3
"""Build script to build autocombat_backend.py from source files."""

import re, os, json

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'backend')

FILES_IN_ORDER = [
    'skill_identity.py',
    'characters_data.py',
    'grid_nav.py',
    'arena_presets.py',
    'combat/melee_rules.py',
    'battle_engine.py',
    'combat/pvp_engine.py',
    'ai_trainer.py',
    'ai_tactics.py',
    'team_tables.py',
    'ai_battle.py',
    'battle_http_server.py',
]

INTERNAL_MODULES = {
    'skill_identity', 'combat.pvp_engine',
    'grid_nav', 'arena_presets', 'combat.melee_rules',
    'battle_engine', 'characters_data', 'characters_data_pvp',
    'ai_trainer', 'ai_trainer_pvp', 'ai_tactics', 'ai_battle', 'team_tables',
}

with open(os.path.join(BASE, 'module_layout.json'), encoding='utf-8') as _layout_file:
    INTERNAL_MODULES.update(
        path[:-3].replace('/', '.') for name, path in json.load(_layout_file).items()
        if name[:-3] in INTERNAL_MODULES
    )


def is_internal_import(line):
    if line[0:1] in (' ', '\t'):
        return False
    s = line.strip()
    for mod in INTERNAL_MODULES:
        if re.match(rf'^from\s+{mod}\s+import', s):
            return True
    return False

def process_file(filepath):
    layout_path = os.path.join(BASE, 'module_layout.json')
    layout = {}
    if os.path.isfile(layout_path):
        with open(layout_path, encoding='utf-8') as layout_file:
            layout = json.load(layout_file)
    filepath = os.path.join(BASE, layout.get(os.path.basename(filepath), os.path.relpath(filepath, BASE)))
    if os.path.basename(filepath) == 'characters_data.py':
        import sys
        sys.path.insert(0, BASE)
        from catalog.character_source import read_character_source
        lines = read_character_source(BASE).decode('utf-8').splitlines(keepends=True)
    else:
        with open(filepath, 'r', encoding='utf-8') as f:
            lines = f.readlines()
    result = []
    in_multiline = False
    for line in lines:
        if in_multiline:
            result.append(f'# [INLINED] {line.rstrip()}\n')
            if ')' in line:
                in_multiline = False
            continue
        if is_internal_import(line):
            result.append(f'# [INLINED] {line.rstrip()}\n')
            s = line.strip()
            if '(' in s and ')' not in s:
                in_multiline = True
            continue
        # Strip if __name__ == '__main__' blocks from individual files
        # to prevent ai_trainer/ai_battle main() from running before the Flask server.
        if line.strip() == "if __name__ == '__main__':":
            result.append(f'# [STRIPPED __main__] {line.rstrip()}\n')
            # Skip all remaining lines in this file (__main__ is always last)
            break
        result.append(line)
    return result

def render_backend():
    output_lines = []
    output_lines.append('#!/usr/bin/env python3\n')
    output_lines.append('"""autocombat_backend.py — 集成后端 v1.4.0\n')
    output_lines.append('All-in-one self-contained backend for autocombat JS plugin.\n')
    output_lines.append('Generated: 2026-07-08  Version: 1.4.0\n"""\n\n')

    output_lines.append('import sys, os, json, uuid, threading, random, math, time, importlib, re, queue\n')
    output_lines.append('from datetime import datetime\n')
    output_lines.append('from collections import defaultdict\n')
    output_lines.append('from concurrent.futures import ProcessPoolExecutor, as_completed\n')
    output_lines.append('import multiprocessing\n')
    output_lines.append('import itertools\n')
    output_lines.append('import logging, logging.handlers\n')
    output_lines.append('from http.server import HTTPServer, BaseHTTPRequestHandler\n')
    output_lines.append('from socketserver import ThreadingMixIn\n')
    output_lines.append('import io as _io\n\n')
    output_lines.append('from flask import Flask, request, jsonify\n\n')

    # ── Symbols needed by characters_data_pvp.py before battle_engine.py is inlined ──
    output_lines.append("CN_NUMS = ['零','一','二','三','四','五','六','七','八','九','十',\n")
    output_lines.append("           '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十',\n")
    output_lines.append("           '二十一','二十二','二十三','二十四','二十五','二十六','二十七','二十八','二十九','三十']\n")
    output_lines.append("CAT_LETTERS = ['a','b','c','d','e','f']\n\n")

    for fname in FILES_IN_ORDER:
        fpath = os.path.join(BASE, fname)
        output_lines.append(f'\n# {"="*60}\n')
        output_lines.append(f'# BEGIN INLINED: {fname}\n')
        output_lines.append(f'# {"="*60}\n')
        output_lines.extend(process_file(fpath))
        output_lines.append(f'\n# END INLINED: {fname}\n')

    output_lines.append('\n# Post-inline fixups\n')
    output_lines.append('import types as _types\n')
    # 将 sys.modules['characters_data'] 直接指向 characters_data_pvp 模块
    # （而非假模块拷贝）。这样 importlib.reload(characters_data_pvp) 后，
    # battle_engine 的 lazy import "from characters_data import ..." 会自动获得重载后的数据。
    output_lines.append('# Unified character data; canonical module is never redirected.\n')
    output_lines.append('_SUMMON_TEMPLATES = characters_data_pvp.SUMMON_TEMPLATES  # backward compat\n')
    output_lines.append('_bem = _types.ModuleType(\'battle_engine\')\n')
    output_lines.append('_bem._SUMMON_TEMPLATES = characters_data_pvp.SUMMON_TEMPLATES\n')
    output_lines.append('_bem.CN_NUMS = CN_NUMS\n')
    output_lines.append('_bem.CAT_LETTERS = CAT_LETTERS\n')
    output_lines.append('_bem.CombatEngine = CombatEngine\n')
    output_lines.append('_bem.Character = Character\n')
    output_lines.append('_bem.FullBattleEngine = FullBattleEngine\n')
    output_lines.append('_bem.FastBattleEngine = FastBattleEngine\n')
    # Utility functions needed by ai_trainer.py, ai_battle.py, battle_http_server.py
    for _sym in ['roll_dice','roll_d100','is_in_melee_range','has_timing','has_object',
                 'parse_coord','format_coord','avg_damage','success_rank','rank_text',
                 'max_damage','AUX_NAME_TO_CODE','_get_attack_range','chebyshev_dist','_resolve_db',
                 '_get_db_str','_calc_net_bp','season_status_roll','_parse_bp_token',
                 '_format_bp','_parse_attr_mods','SpellInterrupted','ActionExecutionResult','action_committed',
                 '_summon_skill_mp_cost', '_portal_attack']:
        output_lines.append(f'if \"{_sym}\" in dir():_bem.{_sym} = {_sym}\n')
    output_lines.append('sys.modules.setdefault(\'battle_engine\', _bem)\n')

    output_lines.append('\n# Main entry\n')
    output_lines.append("if __name__ == '__main__':\n    import argparse, atexit, logging, signal\n    parser = argparse.ArgumentParser(description='autocombat integrated backend v1.4.0')\n    parser.add_argument('--port', type=int, default=8889, help='Server port')\n    parser.add_argument('--tcp-port', type=int, default=8892, help='TCP tunnel forwarding port')\n    parser.add_argument('--host', default='0.0.0.0')\n    parser.add_argument('--debug', action='store_true')\n    args = parser.parse_args()\n    if not 1 <= args.port <= 65535 or not 1 <= args.tcp_port <= 65535:\n        parser.error('ports must be between 1 and 65535')\n    if args.port == args.tcp_port:\n        parser.error('--port and --tcp-port must be different')\n\n    # Flask error logging\n    app_logger = logging.getLogger('flask.app')\n    app_logger.setLevel(logging.ERROR)\n    handler = logging.StreamHandler(sys.stderr)\n    handler.setFormatter(logging.Formatter('%(asctime)s [%(levelname)s] %(message)s'))\n    app_logger.addHandler(handler)\n    logging.getLogger('werkzeug').setLevel(logging.ERROR)\n\n    # Reload character data at startup\n    try:\n        importlib.invalidate_caches()\n        importlib.reload(characters_data_pvp)\n        # Canonical data module is shared by all entrypoints.\n        if hasattr(characters_data_pvp, 'SUMMON_TEMPLATES'):\n            _bem._SUMMON_TEMPLATES = characters_data_pvp.SUMMON_TEMPLATES\n        char_count = len(characters_data_pvp.ALL_CHARACTERS) if hasattr(characters_data_pvp, 'ALL_CHARACTERS') else 0\n        sum_tmpl = len(characters_data_pvp.SUMMON_TEMPLATES) if hasattr(characters_data_pvp, 'SUMMON_TEMPLATES') else 0\n        print(f'[reload] {char_count} characters, {sum_tmpl} summon templates loaded')\n    except Exception as e:\n        print(f'[reload] character data load failed: {e}')\n\n    _sync_flushed = False\n    def _flush_db_sync_on_shutdown():\n        global _sync_flushed\n        if _sync_flushed:\n            return\n        _sync_flushed = True\n        db_sync = (app.extensions.get('combat_ui') or {}).get('db_sync')\n        if db_sync is not None:\n            try:\n                db_sync.flush_and_stop(timeout=5.0)\n            except Exception as exc:\n                print(f'[db_sync] shutdown flush error: {exc}', file=sys.stderr)\n\n    atexit.register(_flush_db_sync_on_shutdown)\n    def _handle_shutdown_signal(signum, _frame):\n        _flush_db_sync_on_shutdown()\n        raise SystemExit(0)\n    for _sig_name in ('SIGTERM', 'SIGINT'):\n        _sig = getattr(signal, _sig_name, None)\n        if _sig is not None:\n            try:\n                signal.signal(_sig, _handle_shutdown_signal)\n            except (OSError, ValueError):\n                pass\n\n    from infrastructure.ui_tcp_tunnel import start_tcp_forwarder\n    tcp_forwarder = start_tcp_forwarder(args.host, args.tcp_port, '127.0.0.1', args.port)\n    print(f'[autocombat_backend v1.4.0] http://{args.host}:{args.port}')\n    print(f'[WebUI TCP tunnel] {args.host}:{args.tcp_port} -> 127.0.0.1:{args.port}')\n    try:\n        app.run(host=args.host, port=args.port, debug=args.debug, threaded=True, use_reloader=False)\n    finally:\n        _flush_db_sync_on_shutdown()\n        tcp_forwarder.shutdown()\n        tcp_forwarder.server_close()\n")

    return ''.join(output_lines)


def main(argv=None):
    import argparse
    from pathlib import Path
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Compare generated source without writing files')
    args = parser.parse_args(argv)
    rendered = render_backend()
    output_path = Path(BASE) / 'autocombat_backend.py'
    if args.check:
        if not output_path.exists() or output_path.read_text(encoding='utf-8') != rendered:
            print('autocombat_backend.py is out of date; run python scripts/merge_backend.py')
            return 1
        print('autocombat_backend.py is up to date')
        return 0
    output_path.write_text(rendered, encoding='utf-8')
    print(f'Written {len(rendered.splitlines())} lines to {output_path}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
