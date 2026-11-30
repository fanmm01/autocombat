from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from battle_http_server import (
        ALL_COMBAT_SKILLS,
        CAT_LETTERS,
        CN_NUMS,
        CombatEngine,
        characters_data_pvp,
    )

"""Relocated existing functions; execution uses the original application namespace."""

def _find_chdata_by_serial(serial: str) -> dict | None:
    """Find a character definition in characters_data_pvp by serial (e.g. 'Y1')."""
    for c in characters_data_pvp.ALL_CHARACTERS:
        if c.get('serial') == serial:
            return c
    return None


def _find_chdata_by_mgid(mgid: int) -> dict | None:
    """Find a character definition by 魔法少女序号."""
    for c in characters_data_pvp.ALL_CHARACTERS:
        if c.get('attrs', {}).get('魔法少女序号') == mgid:
            return c
    return None


def _load_spells_from_chdata(engine, uid: str, ch_data: dict):
    """Load spells and summon templates from chData into engine, without touching
    COC base stats.  Mirrors the spell-loading portion of load_character_to_engine
    in characters_data_pvp.py."""
    char = engine.get_char(uid)

    if ch_data.get('serial') == 'Y6':
        for field in ('冰冻命中层数', '冰冻跨循环叠加'):
            char.set_attr(field, ch_data.get('attrs', {}).get(field, 0))

    if ch_data.get('serial') == 'Y17':
        # Keep extended blood fields identical to canonical loading while
        # preserving the player's actual COC attributes supplied by JS.
        temporary = CombatEngine()
        characters_data_pvp.load_character_to_engine(temporary, ch_data, uid)
        loaded = temporary.get_char(uid)
        for key, value in loaded.attrs.items():
            if key.startswith('技能') or key == '_blood_initial_ml':
                char.set_attr(key, value)
        for key, value in loaded.str_attrs.items():
            if key.startswith('技能') or key == '_blood_rules':
                char.set_str(key, value)
        if char.get_attr('储血ml', None) is None:
            char.set_attr('储血ml', loaded.get_attr('储血ml'))
        engine.load_spells(uid)
        return

    # Load summon templates referenced by this character's spells
    summon_names = set()
    for spell in ch_data.get('spells', []):
        for eff in spell.get('effects', []):
            tmpl = eff.get('召唤物模板', '')
            if tmpl and tmpl in characters_data_pvp.SUMMON_TEMPLATES:
                summon_names.add(tmpl)
    for ti, tmpl_name in enumerate(sorted(summon_names), 1):
        tmpl = characters_data_pvp.SUMMON_TEMPLATES[tmpl_name]
        prefix = f"召唤物模板{CN_NUMS[ti]}"
        char.set_str(f"{prefix}名称", tmpl_name)
        for k in ['HP','MP','SAN','STR','CON','SIZ','DEX','APP','INT','POW','EDU',
                  '闪避','MOV','行动次数','可反击','可反应']:
            if k in tmpl:
                char.set_attr(f"{prefix}{k}", tmpl[k])
        for si, sk in enumerate(tmpl.get('skills', []), 1):
            if isinstance(sk, dict):
                char.set_str(f"{prefix}技能{si}", f"{sk.get('name','')}:{sk.get('val',50)} {sk.get('dice','1d4')}")
            else:
                char.set_str(f"{prefix}技能{si}", sk)

    # Load spell definitions
    for si, spell in enumerate(ch_data.get('spells', []), 1):
        prefix = f"技能{CN_NUMS[si]}"
        char.set_str(f"{prefix}名称", spell['name'])
        char.set_str(f"{prefix}时机", spell.get('timing', '2'))
        char.set_attr(f"{prefix}类别", spell.get('category', 1))

        # MP cost (int or dice string)
        mp_val = spell.get('消耗mp', 0)
        if isinstance(mp_val, str):
            char.set_str(f"{prefix}消耗mp", mp_val)
        else:
            char.set_attr(f"{prefix}消耗mp", mp_val)

        # SAN cost
        san_val = spell.get('消耗san', 0)
        if isinstance(san_val, str):
            char.set_str(f"{prefix}消耗san", san_val)
        else:
            char.set_attr(f"{prefix}消耗san", san_val)

        char.set_attr(f"{prefix}默认延续性", spell.get('default_persist', 0))
        char.set_attr(f"{prefix}吟唱回合", spell.get('吟唱回合', 0))
        char.set_attr(f"{prefix}阶段", spell.get('phase', 0))

        mpf = spell.get('_mp_formula', '')
        if mpf:
            char.set_str(f"{prefix}_mp_formula", mpf)

        # Load each effect category
        char.set_attr(f"{prefix}效果数量", len(spell.get('effects', [])))
        for ei, eff in enumerate(spell.get('effects', [])):
            letter = CAT_LETTERS[ei]
            prefix_l = f"{prefix}类别{letter}"

            # Effect type (>8 stored as attribute since spell loading only checks
            # int keys for type; types 9/10/11 are special triggers)
            if 'type' in eff and eff['type'] > 0:
                char.set_attr(f"{prefix_l}type", eff['type'])

            for k, v in eff.items():
                if k == 'type':
                    continue  # skip type for normal categories (inferred from category)
                if isinstance(v, bool):
                    char.set_attr(f"{prefix_l}{k}", 1 if v else 0)
                elif isinstance(v, int):
                    char.set_attr(f"{prefix_l}{k}", v)
                elif isinstance(v, float):
                    char.set_attr(f"{prefix_l}{k}", v)
                elif isinstance(v, (list, dict)):
                    import json
                    char.set_str(f"{prefix_l}{k}", json.dumps(v, ensure_ascii=False))
                elif isinstance(v, str):
                    char.set_str(f"{prefix_l}{k}", v)

    engine.load_spells(uid)


def merge_character(engine, uid: str, js_data: dict) -> object:
    """Merge JS character card data with Python chData spell definitions.

    js_data contains ONLY COC base stats + combat skills + runtime HP/MP.
    Spells, damage dice, and special attributes come from characters_data_pvp.
    """
    char = engine.get_char(uid)
    char.name = js_data.get('name', uid)
    char.serial = js_data.get('serial', '')

    # ── 1) Load JS data FIRST (player's actual card values take priority) ──
    # COC base stats from JS
    coc_base = ['力量','体质','体型','敏捷','外貌','教育','智力','意志','幸运']
    for k in coc_base:
        if k in js_data.get('attrs', {}):
            char.set_attr(k, js_data['attrs'][k])

    # Runtime state from JS
    # NOTE: 行动力 and 回合行动数 are NOT loaded from JS card — they come from
    # PVP balance data (chData) to ensure correct dynamic action count calculation.
    runtime = ['体力','体力上限','魔力','魔力上限','理智','体格','等级',
               '闪避','伤害贯穿','可反击','状态']
    for k in runtime:
        if k in js_data.get('attrs', {}):
            char.set_attr(k, js_data['attrs'][k])

    # Combat skills from JS (player's actual skill values)
    for sk in ALL_COMBAT_SKILLS + (['弓术'] if char.serial == 'Y17' else []):
        if sk in js_data.get('attrs', {}):
            char.set_attr(sk, js_data['attrs'][sk])

    # String attributes from JS (.bta 自定义伤害值优先)
    for k, v in js_data.get('str_attrs', {}).items():
        char.set_str(k, v)

    # ── 2) Fill defaults from chData (only fill what JS didn't provide) ──
    serial = js_data.get('serial', '')
    mgid = js_data.get('attrs', {}).get('魔法少女序号', 0)

    ch_data = _find_chdata_by_serial(serial)
    if not ch_data and mgid:
        ch_data = _find_chdata_by_mgid(mgid)

    if ch_data:
        _load_spells_from_chdata(engine, uid, ch_data)

        # Damage dice from chData — only fill if not already set by JS
        for k, v in ch_data.get('str_attrs', {}).items():
            if not char.get_str(k):
                char.set_str(k, v)

        # Special attributes from chData — only fill if not already set
        for k in ('飞行', '召唤物HP单独显示'):
            if k in ch_data.get('attrs', {}) and char.get_attr(k, None) is None:
                char.set_attr(k, ch_data['attrs'][k])

        # attrs from chData — only fill if not already set by JS
        for k, v in ch_data.get('attrs', {}).items():
            if char.get_attr(k, None) is None:
                char.set_attr(k, v)

        # Inventory items from chData (物品栏)
        inv_meta_keys = ('sourceTeam', 'sourceUserId', '消费追加回复hp', 'tasteBonusOwnerSerial')
        for inv_entry in ch_data.get('inventory', []):
            item_name = inv_entry.get('item', '')
            count = inv_entry.get('count', 1)
            if item_name and count > 0:
                meta = {k: inv_entry[k] for k in inv_meta_keys if k in inv_entry}
                if meta.get('sourceTeam') == 'auto': meta['sourceTeam'] = None
                if meta.get('sourceUserId') == 'auto': meta['sourceUserId'] = uid
                engine.add_item_to_inventory(uid, item_name, count, metadata=meta)

    engine.load_spells(uid)
    return char

