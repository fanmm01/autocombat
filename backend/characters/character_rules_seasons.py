from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from combat.battle_engine import chebyshev_dist, roll_dice, success_rank

"""Existing seasons rule implementations; state remains engine-owned."""

def _end_season_bindings(self, uid):
    zone = self._season_zone(uid)
    if zone:
        self.end_skill_effects(uid, zone['spellIndex'])
    if getattr(self.get_char(uid), 'serial', '') == 'Y18':
        for mid, member in list(self._summon_members.items()):
            if member.get('name') == '仙境生灵' and (self._get_summon_entry(mid) or {}).get('ownerId') == uid:
                self._init_combat_hp(mid, 0)
        self._reconcile_summon_groups()


def _season_zone(self, uid):
    uid = self._resolve_uid(uid)
    return next((e for e in self._get_effects() if e.get('type') == 'zone'
                 and e.get('sourceUserId') == uid and e.get('seasonDomain')), None)


def _season_targets(self, center, radius):
    return [e for e in self._battle_unit_entries() if self._hp_safe(e['userId'], 0) > 0
            and chebyshev_dist(center, e.get('coord', '')) <= radius]


def _season_preflight(self, uid, spell, target=None):
    serial = getattr(self.get_char(uid), 'serial', '')
    if serial not in ('Y18', 'Y19'):
        return ''
    if self._hp_safe(uid, 0) <= 0 or not self._can_cast_active_skill(uid):
        return '当前无法施放主动技能'
    index = spell['index']
    zone = self._season_zone(uid) or {}
    active = zone.get('spellIndex')
    if serial == 'Y18' and index > 1:
        if index == active or (index == 3 and active != 2) or (index == 2 and active in (3,4)):
            return '当前四季领域无法切换到此乐章'
    if serial == 'Y19':
        if index == 2 and not any(self._hp_safe(t, 0) > 0 and self._spear_landing(uid, t) for t in
                ([target] if target else [e['userId'] for e in self._enemy_target_entries(uid)])):
            return '没有可突进的敌人或相邻空格'
        if index == 3 and active == 3:
            return '焚羽已生效'
        if index == 4 and not any(self._in_range_of(uid, e['userId'], 8) and
                self._leaf_marks(e['userId']) >= self._passive_rules(uid, 'burn_autumn')['sunset_min_mark']
                for e in self._enemy_target_entries(uid)):
            return '夕阳需要范围内带有足够印记的敌人'
    return ''


def _season_damage(self, source, uid, amount, floor=0, *, execute=False):
    hp = self._hp_safe(uid, 0)
    damage = max(0, min(hp - floor, amount))
    if damage:
        remaining, absorbed, _ = self._absorb_damage_with_shield(uid, damage)
        if remaining:
            self._set_combat_hp(uid, hp - remaining, source_dmg=remaining,
                                damage_source=source, bypass_conversion=execute)
        self._pending_battle_events.append(
            f'{self.get_char(source).name} → {self.get_char(uid).name}：领域伤害 {remaining}'
            + (f'，护盾吸收 {absorbed}' if absorbed else ''))


def _season_round_start(self):
    from combat import presentation

    rnd = (self._get_state() or {}).get('round', 1)
    for zone in list(self._get_effects()):
        domain = zone.get('seasonDomain')
        if not domain or zone.get('lastSeasonRound', zone.get('creationRound', rnd)) >= rnd:
            continue
        zone['lastSeasonRound'] = rnd
        uid = zone['sourceUserId']
        char = self.get_char(uid)
        index = zone['spellIndex']
        r = self._passive_rules(uid, domain)
        center = self._zone_caster_coord(zone)
        entries = self._season_targets(center, zone['radius']) if center else []
        age = rnd - zone['creationRound']
        winter = domain == 'seasons' and index == 4
        if self._hp_safe(uid, 0) <= 0 or self._has_status(uid, '沉默'):
            self.end_skill_effects(uid, index)
            continue
        if winter and age >= 2:
            self.end_skill_effects(uid, index)
            if not getattr(self, '_player_controllers', {}).get(uid) and not any(e['team'] != zone['sourceTeam'] for e in entries):
                continue
            spent = char.get_attr('魔力', 0)
            presentation.emit(self, 'release', uid, coord=center, radius=zone['radius'],
                              skill_id='Y18-S004', label='冬之终曲', value=spent)
            char.set_attr('魔力', 0)
            base = roll_dice(r['winter_burst_base_dice'], rng=self._rng)
            for entry in entries:
                tid = entry['userId']
                ally = entry['team'] == zone['sourceTeam']
                dodge = self._apply_buff_skill_mod(tid, self.get_char(tid).get_attr('闪避', 0), '闪避')
                roll, _ = self._roll_check_d100(tid, '闪避', extra_tokens=[r['winter_ally_dodge_bonus']] if ally else [])
                rank = success_rank(roll, dodge)
                presentation.roll(self, tid, uid, roll, rank)
                if rank <= 0:
                    damage = int(base * r['winter_ally_fail_ratio']) if ally else base + min(
                        r['winter_burst_mp_cap'], int(spent * r['winter_burst_mp_ratio']))
                    self._season_damage(uid, tid, damage)
            continue
        upkeep = 'bloom' if domain == 'burn_autumn' else {2:'summer', 3:'autumn', 4:'winter'}[index]
        cost = roll_dice(r[upkeep + '_upkeep_mp'], rng=self._rng)
        if char.get_attr('魔力', 0) < cost:
            self.end_skill_effects(uid, index)
            continue
        char.set_attr('魔力', char.get_attr('魔力') - cost)
        for entry in entries:
            tid = self._resolve_uid(entry['userId'])
            ally = entry['team'] == zone['sourceTeam']
            maximum = self.get_char(tid).get_attr('体力上限', self._hp_safe(tid))
            floor = 0
            if upkeep == 'winter' and not ally:
                damage = roll_dice('1d6+1', rng=self._rng)
            elif upkeep == 'autumn':
                damage = roll_dice(r['autumn_summon_dot'] if entry.get('isSummon') else r['autumn_human_dot'], rng=self._rng)
                if not entry.get('isSummon'):
                    floor = max(r['autumn_human_floor_min'], int(maximum * r['autumn_human_floor_ratio']))
            elif upkeep == 'bloom':
                marks = self._leaf_marks(tid)
                if entry.get('isSummon'):
                    damage = roll_dice(r['bloom_summon_dice'], rng=self._rng) + marks
                elif tid == uid:
                    damage = int(maximum * r['bloom_self_pct']) if maximum > r['bloom_enemy_hp_threshold'] else 1
                    floor = max(r['bloom_self_floor_min'], int(maximum * r['bloom_self_floor_ratio']))
                elif not ally:
                    damage = (int(maximum*r['bloom_enemy_pct']) + 2*marks if maximum > r['bloom_enemy_hp_threshold']
                              else roll_dice(r['bloom_enemy_small_dice'], rng=self._rng) + marks)
                else:
                    continue
            else:
                continue
            self._season_damage(uid, tid, damage, floor)
    self._sunset_round_start(rnd)



def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)
