from typing import TYPE_CHECKING, Any
if TYPE_CHECKING:
    ActionExecutionResult: Any = None
    roll_dice: Any = None

"""Role-owned synchronous event handlers; existing branch ordering is preserved."""

def on_get_attack_range_1_combatengine(self, _context):
    if 'UNIT_CATALOG' in _context.values:
        UNIT_CATALOG = _context.values['UNIT_CATALOG']
    if 'rng' in _context.values:
        rng = _context.values['rng']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    if 'skill_name' in _context.values:
        skill_name = _context.values['skill_name']
    if 'spell_effect' in _context.values:
        spell_effect = _context.values['spell_effect']
    try:
        if serial in ('Y18', 'Y19') and skill_name and (not spell_effect):
            from autochess.autochess_catalog import UNIT_CATALOG
            rng = UNIT_CATALOG[serial]['range']
    finally:
        if 'UNIT_CATALOG' in locals():
            _context.values['UNIT_CATALOG'] = UNIT_CATALOG
        if 'rng' in locals():
            _context.values['rng'] = rng
    return _context


def on_set_combat_hp_5_combatengine(self, _context):
    if 'base' in _context.values:
        base = _context.values['base']
    try:
        if getattr(self.get_char(base), 'serial', '') in ('Y18', 'Y19'):
            self._end_season_bindings(base)
    finally:
        pass
    return _context


def on_apply_target_effect_1_combatengine(self, _context):
    if 'aux_type' in _context.values:
        aux_type = _context.values['aux_type']
    if 'tid' in _context.values:
        tid = _context.values['tid']
    try:
        if aux_type == '沉默' and getattr(self.get_char(tid), 'serial', '') in ('Y18', 'Y19'):
            self._end_season_bindings(self._resolve_uid(tid))
    finally:
        pass
    return _context


def on_execute_spell_1_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'char' in _context.values:
        char = _context.values['char']
    if 'e' in _context.values:
        e = _context.values['e']
    if 'index' in _context.values:
        index = _context.values['index']
    if 'r' in _context.values:
        r = _context.values['r']
    if 'reason' in _context.values:
        reason = _context.values['reason']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'target_id' in _context.values:
        target_id = _context.values['target_id']
    try:
        if serial in ('Y18', 'Y19'):
            caster_id = self._resolve_uid(caster_id)
            if serial == 'Y19' and index == 2 and (target_id in (None, caster_id)):
                target_id = next((e['userId'] for e in self._enemy_target_entries(caster_id) if self._spear_landing(caster_id, e['userId'])), None)
            reason = self._season_preflight(caster_id, spell, target_id)
            if reason:
                return _context.finish(ActionExecutionResult(reason, False, 'spell_rejected'))
            spell = dict(spell, effects=[dict(e) for e in spell['effects']])
            if serial == 'Y18' and index == 1 and ((self._season_zone(caster_id) or {}).get('spellIndex') in (2, 3)):
                r = self._passive_rules(caster_id, 'seasons')
                spell['消耗mp'] = max(1, roll_dice(str(spell['消耗mp']), rng=self._rng) - r['spring_summer_mp_discount'])
                spell['effects'][0]['召唤个数'] = roll_dice('1d3', rng=self._rng) + r['spring_summer_extra_count']
            if serial == 'Y19' and index == 2:
                char = self.get_char(caster_id)
                for e in spell['effects']:
                    e['成功率'] = self._apply_buff_skill_mod(caster_id, char.get_attr('剑'), '剑')
    finally:
        if 'caster_id' in locals():
            _context.values['caster_id'] = caster_id
        if 'char' in locals():
            _context.values['char'] = char
        if 'e' in locals():
            _context.values['e'] = e
        if 'r' in locals():
            _context.values['r'] = r
        if 'reason' in locals():
            _context.values['reason'] = reason
        if 'spell' in locals():
            _context.values['spell'] = spell
        if 'target_id' in locals():
            _context.values['target_id'] = target_id
    return _context


def on_execute_misc_effect_1_combatengine(self, _context):
    if 'serial' in _context.values:
        serial = _context.values['serial']
    if 'zone_entry' in _context.values:
        zone_entry = _context.values['zone_entry']
    try:
        if serial in ('Y18', 'Y19'):
            zone_entry['seasonSource'] = serial
    finally:
        pass
    return _context


def on_execute_misc_effect_4_combatengine(self, _context):
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'eff_idx' in _context.values:
        eff_idx = _context.values['eff_idx']
    if 'serial' in _context.values:
        serial = _context.values['serial']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'zone_entry' in _context.values:
        zone_entry = _context.values['zone_entry']
    try:
        if serial in ('Y18', 'Y19') and eff_idx == 0:
            zone_entry['seasonDomain'] = 'seasons' if serial == 'Y18' else 'burn_autumn'
            if serial == 'Y18' and spell['index'] == 2:
                zone_entry['portalCharges'] = self._passive_rules(caster_id, 'seasons')['summer_portal_charges']
    finally:
        pass
    return _context


def register_rules():
    return (
        ('CombatEngine.get_attack_range.1', on_get_attack_range_1_combatengine),
        ('CombatEngine.set_combat_hp.5', on_set_combat_hp_5_combatengine),
        ('CombatEngine.apply_target_effect.1', on_apply_target_effect_1_combatengine),
        ('CombatEngine.execute_spell.1', on_execute_spell_1_combatengine),
        ('CombatEngine.execute_misc_effect.1', on_execute_misc_effect_1_combatengine),
        ('CombatEngine.execute_misc_effect.4', on_execute_misc_effect_4_combatengine),
    )
