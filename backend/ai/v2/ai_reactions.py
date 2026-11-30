"""Read-only reaction EV using exact d100 rank probabilities, including BP dice."""

from collections import defaultdict
from functools import lru_cache


@lru_cache(maxsize=4096)
def rank_distribution(skill, net_dice=0, crit_pct=0.0, crit_flat=0.0):
    from combat.battle_engine import success_rank

    ranks = defaultdict(float)
    draws = 1 + min(3, abs(net_dice))
    for units in range(10):
        results = sorted(
            100 if tens == 0 and units == 0 else tens * 10 + units for tens in range(10)
        )
        for i, value in enumerate(results):
            if net_dice >= 0:
                probability = ((10 - i) / 10) ** draws - ((9 - i) / 10) ** draws
            else:
                probability = ((i + 1) / 10) ** draws - (i / 10) ** draws
            ranks[success_rank(value, skill, crit_pct, crit_flat)] += probability / 10
    return tuple(sorted(ranks.items()))


def reaction_values(
    engine,
    atk_uid,
    def_uid,
    can_dodge=True,
    can_counter=True,
    can_block=False,
    atk_rank=None,
    dmg_dice='1d8',
    restim_mode=None,
):
    from combat.battle_engine import avg_damage, max_damage, _calc_net_bp, _parse_bp_token

    defender = engine.get_char(def_uid)
    if not defender:
        return {}
    hp = max(1, engine._get_combat_hp(def_uid) or 1)
    incoming = max(0.0, avg_damage(dmg_dice) or 0)
    incoming_max = max(incoming, max_damage(dmg_dice) or incoming)
    melee, skill = engine._get_attack_skill(def_uid, defender)
    skill = engine._apply_buff_skill_mod(def_uid, skill, melee)
    counter_mean = max(0.0, avg_damage(engine._counter_damage_dice(def_uid, melee)) or 0)
    block_name, block_skill = engine._get_block_skill(def_uid)
    block_skill = engine._apply_buff_skill_mod(def_uid, block_skill or 0, block_name)
    dodge = engine._apply_buff_skill_mod(def_uid, defender.get_attr('闪避', 25), '闪避')
    buffs = engine._get_active_buffs(def_uid)
    entry = engine._unit_il_entry(def_uid, engine._get_initiative()) or {}
    block_hp = entry.get('shield_block_hp', 0)
    redirect = engine._get_block_redirect_target(def_uid)
    if redirect:
        redirect_entry = engine._unit_il_entry(redirect, engine._get_initiative()) or {}
        block_hp = max(
            block_hp,
            (engine._get_combat_hp(redirect) or 0) + redirect_entry.get('shield_block_hp', 0),
        )
    default_mode = getattr(engine, '_restim_modes', {}).get(
        engine._resolve_uid(def_uid), getattr(engine, 'restim_mode', 0)
    )
    mode = default_mode if restim_mode is None else restim_mode
    if mode == 1 or atk_rank is None:
        # Hidden-roll mode integrates public skill rather than reading atk_rank.
        attack_skill, bp = 60, 0
        if atk_uid and engine.get_char(atk_uid):
            name, attack_skill = engine._get_attack_skill(atk_uid, engine.get_char(atk_uid))
            attack_skill = engine._apply_buff_skill_mod(atk_uid, attack_skill, name)
            bp = _parse_bp_token(_calc_net_bp(engine._get_active_buffs(atk_uid), skill_name=name))
        attack_ranks = rank_distribution(float(attack_skill), bp)
    else:
        attack_ranks = ((int(atk_rank), 1.0),)
    reactions = []
    if can_dodge:
        reactions.append(('dodge', dodge, '闪避'))
    if can_counter:
        reactions.append(('counter', skill, melee))
    if can_block:
        reactions.append(('block', block_skill, block_name))
    scores = {}
    for choice, value, name in reactions:
        bp = _parse_bp_token(_calc_net_bp(buffs, skill_name=name))
        score = 0.0
        for attack, pa in attack_ranks:
            for reaction, pr in rank_distribution(float(value), bp):
                a, r = attack, reaction
                if r == -2:
                    a += 2 if a == -1 else 1
                if a == -2 and choice == 'counter':
                    r = min(4, r + 1)
                a, r = max(-2, min(4, a)), max(-2, min(4, r))
                dealt = loss = shield_loss = 0.0
                if choice == 'counter':
                    if r > a and r > 0:
                        dealt = counter_mean * (
                            1.0 if r == 1 else 1.35 if r == 2 else 1.8 if r == 3 else 2.0
                        )
                    elif a > r and a > 0:
                        loss = incoming * (
                            1.0 if a == 1 else 1.35 if a == 2 else 1.8 if a == 3 else 2.0
                        )
                    elif a == r and a > 0 and not getattr(engine, 'fast_mode', False):
                        loss = incoming * (
                            1.0 if a == 1 else 1.35 if a == 2 else 1.8 if a == 3 else 2.0
                        )
                        dealt = counter_mean * (
                            1.0 if r == 1 else 1.35 if r == 2 else 1.8 if r == 3 else 2.0
                        )
                else:
                    effective = max(-2, min(4, a - max(0, r)))
                    if effective > 0:
                        loss = incoming * (
                            1.0
                            if effective == 1
                            else 1.35
                            if effective == 2
                            else 1.8
                            if effective == 3
                            else 2.0
                        )
                    elif choice == 'block' and a > 0:
                        shield_loss = min(block_hp, incoming)
                        loss = max(0.0, incoming - block_hp)
                death_risk = (
                    1.0
                    if loss >= hp
                    else max(0.0, (loss + (incoming_max - incoming) * 0.3 - hp) / max(1, hp))
                )
                score += (
                    pa
                    * pr
                    * (0.8 * dealt - min(loss, hp) - death_risk * (20 + hp) - shield_loss * 0.12)
                )
        scores[choice] = score
    return scores
