from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    avg_damage: Any = None
    chebyshev_dist: Any = None

"""Existing role-specific AI helpers; all strategy versions retain their callers."""
import json

def _y16_action_q(self, table, state, action):
    # Old weights remain usable until the Y16-only training run replaces them.
    value = table.get((state, action), table.get((state[:22], action), 0.0))
    if not action.startswith('SKILL_'):
        return value
    index = int(action.split('_')[1])
    weapon, alive, energy = state[-3:]
    prior = 0.0
    if index == 2 and not alive:
        prior = 1.5
    elif index == 3:
        prior = 1.0
    elif index == 6:
        prior = 0.5
    elif index in (7, 8, 9):
        prior = 2.0 if index == 9 and energy == 2 else -1.5
    elif index == 12:
        prior = 3.0
    elif index == 11:
        prior = 0.5 if state[0] < 6 else -1.0
    return value + prior


def _y14_action_q(table, state, action):
    key = (state, action)
    if key in table:
        return table[key]
    if action in {f'SKILL_{i}__T0' for i in (1, 2, 3, 11, 12, 19, 21, 22)}:
        base = action.rsplit('__', 1)[0]
        values = [table[(state, f'{base}__T{i}')] for i in range(1, 4)
                  if (state, f'{base}__T{i}') in table]
        if values:
            return sum(values) / len(values)
    return 0.0


def _y17_reaction_weights(self, uid, dodge_weight, counter_weight, dodge, counter, attack_rank=None):
    """Prefer the more reliable defensive skill without disabling either."""
    if not self._is_y17(uid):
        return dodge_weight, counter_weight
    if attack_rank is not None and attack_rank <= 0 and counter_weight > 0:
        # A failed attack cannot hurt us; use the free counter opportunity.
        return dodge_weight * .1, counter_weight * 3
    dodge_factor = min(4.0, max(1.0, dodge / max(1, counter)) ** 2)
    counter_factor = min(4.0, max(1.0, counter / max(1, dodge)) ** 2)
    return dodge_weight * dodge_factor, counter_weight * counter_factor


def _y17_ai_options(self, uid, spell):
    """Shared, read-only investment plan for training and live commands."""
    kind = self._y17_spell_kind(uid, spell)
    rules = self._y17_rules(uid)
    blood = self._get_blood(uid)
    char = self.get_char(uid)
    me = self._unit_il_entry(uid, self._get_initiative()) or {}
    enemies = self._enemy_target_entries(uid)
    distance = min((chebyshev_dist(me.get('coord', ''), e.get('coord', ''))
                    for e in enemies), default=99)
    chant = self._y17_chant(uid)
    if chant and kind in ('arcana', 'sacrifice'):
        if kind == 'arcana' and any(self._battle_team_of(t) == self._battle_team_of(uid)
                for t in self._y17_geometry(uid, chant['stored_spell']['effects'][0])):
            return {'mode': 'cancel'}
        return {}
    if kind == 'blade':
        slash_reach = self._get_attack_range(spell_effect={'射程': 3})
        return {'form': 'bow' if distance > slash_reach else 'sword'}
    if kind == 'guard':
        reserve = 500 + (0 if self._y17_blade(uid) else rules['blade_ml'])
        affordable = max(0, blood - reserve) // rules['armor_ml']
        threat = 3 if distance <= 6 or len(enemies) > 1 else 2
        return {'blood': max(1, min(threat, affordable)) * rules['armor_ml']}
    if kind == 'store':
        target = self._y17_heal_target(uid)
        if target:
            missing = self.get_char(target).get_attr('体力上限') - self._hp_safe(target)
            emergency = self._hp_safe(target) <= self.get_char(target).get_attr('体力上限') * .65
            available = max(0, blood - (0 if emergency else 500)) // rules['ball_ml']
            units = max(1, min(rules['heal_max_units'], available,
                max(1, missing // rules.get('ball_heal', 1))))
            return {'target': target, 'units': units}
    if kind == 'slash':
        target_hp = max((self._hp_safe(e['userId']) for e in enemies), default=0)
        extra = min(2, max(0, (blood - rules['slash_base_ml'] - 500) // rules['slash_extra_ml']))
        extra = min(extra, max(0, int(target_hp // 20)))
        moon = 8 if self._hp_safe(uid) <= char.get_attr('体力上限') * .75 else 5
        return {'blood': rules['slash_base_ml'] + extra * rules['slash_extra_ml'], 'moon': moon}
    return {}


def _y17_ai_priority(self, uid, actions):
    if not self._is_y17(uid):
        return actions
    chant = self._y17_chant(uid)
    if chant:
        continuation = [a for a in actions if a[0].split('__')[0] == f'SKILL_{chant["spellIndex"]}']
        if continuation:
            return continuation
    char = self.get_char(uid)
    hp = self._hp_safe(uid, 0)
    max_hp = max(1, char.get_attr('体力上限', hp))
    mp = char.get_attr('魔力', 0)
    blood = self._get_blood(uid)
    rules = self._y17_rules(uid)
    acts = self._get_my_actions(uid)
    enemies = self._enemy_target_entries(uid)
    me = self._unit_il_entry(uid, self._get_initiative()) or {}
    distance = min((chebyshev_dist(me.get('coord', ''), e.get('coord', ''))
                    for e in enemies), default=99)
    target_hp = max((self._hp_safe(e['userId']) for e in enemies), default=0)
    spells = {s['index']: s for s in (char.spells or self.load_spells(uid))}
    scores = []
    for action in actions:
        base = action[0].split('__')[0]
        score = -1.0
        if base == 'BASIC_ATTACK':
            skill, accuracy = self._get_attack_skill(uid)
            score = avg_damage(self._get_damage_dice(uid, skill)) * accuracy / 100
        elif base == 'MOVE_TOWARD':
            score = 1.0
        elif base.startswith('SKILL_'):
            index = int(base.split('_')[1])
            spell = spells.get(index)
            if not spell:
                continue
            kind = self._y17_spell_kind(uid, spell)
            options = self._y17_ai_options(uid, spell)
            if kind == 'guard' and acts.get('附加', 0) > 0 and blood - options['blood'] >= 500:
                score = 65 if distance <= 10 else 8
            elif kind == 'blade' and acts.get('附加', 0) > 0:
                score = 60 if not self._y17_blade(uid) else (50 if options['form'] == 'sword' and blood >= 600 else 12)
            elif kind == 'store' and options.get('target'):
                target = options['target']
                cap = self.get_char(target).get_attr('体力上限')
                missing = cap - self._hp_safe(target)
                if acts.get('附加', 0) > 0 and missing >= rules.get('ball_heal', 1) and self._hp_safe(target) <= cap * .8:
                    score = 75 if self._hp_safe(target) <= cap * .65 else 35
            elif kind == 'cape' and mp < 8 and blood >= rules['cape_ml'] + 500 and acts.get('附加', 0) > 0:
                score = 70
            elif kind == 'spear' and base.endswith('_THROW'):
                spears = self._y17_spears(uid)
                if spears and (spears[0] <= 1 or target_hp <= 16 or distance > 2):
                    score = avg_damage(rules['spear_throw']) * char.get_attr('弓术', 0) / 100
            elif kind == 'spear' and not self._y17_spears(uid) and acts.get('附加', 0) > 0 and distance <= 2 and blood >= rules['spear_ml'] + 500:
                score = 40
            elif kind == 'slash':
                segments = 1 + (options['blood'] - rules['slash_base_ml']) // rules['slash_extra_ml']
                phase_damage = avg_damage(rules['moon_phases'][options['moon'] - 1][1])
                healing = min(max_hp - hp, phase_damage) if options['moon'] in (1, 2, 7, 8) else 0
                score = (phase_damage + healing * .7) * .8 * segments
            elif kind == 'war' and hp > max(8, max_hp * .3):
                score = 13 * min(3, len(enemies))
            elif kind == 'arcana' and hp >= max_hp * .45:
                # Three actions, paid once; compare against immediate attacks.
                plan = self._y17_plan(uid, None, dict(spell, _blood_options=options), ai=True)
                score = min(plan['spell']['_actual_mp_cost'] * 4, target_hp) * .8 / 3 - plan['hp'] * .25
            elif kind == 'sacrifice' and hp <= max_hp * .3:
                score = max_hp * .9 / 2
        scores.append((score, action))
    if not scores:
        return []
    best = max(s for s, _ in scores)
    return [a for s, a in scores if s == best and s >= 0] or actions

