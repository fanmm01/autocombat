from autochess.autochess_catalog import (
    AUTOCHESS_RANGE_OVERRIDES,
    build_half_hs_summon_templates,
    build_unit_wiki,
    catalog_summary,
)
from catalog.characters_data import SUMMON_TEMPLATES


def test_catalog_summary_includes_skill_spells_notes_and_templates_standard():
    cat = catalog_summary("standard")
    assert "summon_templates" in cat
    assert "item_templates" in cat
    assert cat["summon_templates"] == SUMMON_TEMPLATES
    assert len(cat["units"]) == 19
    assert len(cat["wiki_units"]) == 19

    for serial, wiki in cat["wiki_units"].items():
        assert isinstance(wiki.get("attrs"), dict) and wiki["attrs"], f"{serial} missing attrs"
        assert isinstance(wiki.get("skills"), list) and wiki["skills"], f"{serial} missing skills"
        for sk in wiki["skills"]:
            assert isinstance(sk.get("spell"), dict), f"{serial}:{sk.get('name')} missing spell"
            assert isinstance(sk.get("autochess_notes"), list), f"{serial}:{sk.get('name')} missing autochess_notes"
            assert sk["spell"].get("name") == sk["name"]


def test_autochess_range_overrides_applied_to_wiki_spell_and_notes():
    cat = catalog_summary("standard")
    found_overrides = set()
    for serial, wiki in cat["wiki_units"].items():
        for sk in wiki["skills"]:
            name = sk["name"]
            if name in AUTOCHESS_RANGE_OVERRIDES:
                found_overrides.add(name)
                expected = AUTOCHESS_RANGE_OVERRIDES[name]
                assert sk["range"] == expected, f"{serial}:{name} range mismatch"
                effs = sk["spell"].get("effects") or []
                if any("射程" in eff or int(eff.get("type", 0) or 0) == 1 for eff in effs):
                    assert any(eff.get("射程") == expected for eff in effs), (
                        f"{serial}:{name} spell effects 射程 mismatch: {effs}"
                    )
                assert any("射程" in note for note in sk["autochess_notes"]), (
                    f"{serial}:{name} should record range override note"
                )
    assert len(found_overrides) >= 5


def test_catalog_summary_half_hs_uses_half_transformed_summons_and_mp():
    std = catalog_summary("standard")
    hhs = catalog_summary("half_hs")
    assert hhs["summon_templates"] == build_half_hs_summon_templates()
    assert hhs["summon_templates"] != std["summon_templates"]

    y6_hhs = build_unit_wiki("Y6", "half_hs")
    summon_hhs = next(
        sk for sk in y6_hhs["skills"]
        if any(e.get("召唤物模板") for e in (sk["spell"].get("effects") or []))
    )
    assert any("半变身" in note for note in summon_hhs["autochess_notes"])

    staff_hhs = next(sk for sk in y6_hhs["skills"] if sk["name"] == "雪之法杖")
    assert any("★" in note for note in staff_hhs["autochess_notes"])

    # Verify Y12, Y16, Y18, Y19 mode-specific skill notes differ cleanly between standard and half_hs
    y12_std = build_unit_wiki("Y12", "standard")
    y12_hhs = build_unit_wiki("Y12", "half_hs")
    intro_std = next(sk for sk in y12_std["skills"] if sk["name"] == "空间引入")
    intro_hhs = next(sk for sk in y12_hhs["skills"] if sk["name"] == "空间引入")
    assert intro_std["autochess_notes"] != intro_hhs["autochess_notes"]

    y16_std = build_unit_wiki("Y16", "standard")
    y16_hhs = build_unit_wiki("Y16", "half_hs")
    moon_std = next(sk for sk in y16_std["skills"] if sk["name"] == "虚假之月")
    moon_hhs = next(sk for sk in y16_hhs["skills"] if sk["name"] == "虚假之月")
    assert moon_std["mp_cost"] != moon_hhs["mp_cost"]
    assert moon_hhs["mp_cost"] == "2d3"

    for serial, skill_name in (("Y18", "四季之歌·春"), ("Y19", "落叶的尖锐")):
        sk_std = next(sk for sk in build_unit_wiki(serial, "standard")["skills"] if sk["name"] == skill_name)
        sk_hhs = next(sk for sk in build_unit_wiki(serial, "half_hs")["skills"] if sk["name"] == skill_name)
        assert sk_std["autochess_notes"] != sk_hhs["autochess_notes"]
        assert any("常规" in n for n in sk_std["autochess_notes"])
        assert any("半变身" in n for n in sk_hhs["autochess_notes"])
