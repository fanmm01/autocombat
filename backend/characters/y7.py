from typing import TYPE_CHECKING, Any
if TYPE_CHECKING:
    _eff_get: Any = None

HUANHUANUAN = {'attrs': {'伤害贯穿': 0,
           '体力': 10,
           '体力上限': 10,
           '体型': 55,
           '体格': 0,
           '体质': 50,
           '力量': 45,
           '可反击': 1,
           '外貌': 55,
           '幸运': 50,
           '意志': 55,
           '敏捷': 60,
           '教育': 55,
           '斗殴': 45,
           '智力': 55,
           '状态': 60,
           '理智': 55,
           '等级': 6,
           '行动力': 8,
           '闪避': 60,
           '额外行动数': 0,
           '魔力': 15,
           '魔力上限': 15,
           '魔法少女序号': 7},
 'inventory': [{'count': 1, 'item': '蛋糕HP'}, {'count': 1, 'item': '蛋糕MP'}],
 'name': '环花暖',
 'serial': 'Y7',
 'spells': [{'category': 4,
             'default_persist': 1,
             'effects': [{'type': 11,
                          '客体': 1,
                          '战意主体减伤百分比': 30,
                          '战意主体减伤阈值': 1,
                          '战意主体初始层数': 4,
                          '战意主体削弱概率': 65,
                          '战意主体沉默阈值': 0,
                          '战意初始层数': 5,
                          '战意削弱概率': 50,
                          '战意削弱概率奖励层': 50,
                          '战意奖励骰阈值': 3,
                          '战意影响主体': 1,
                          '战意惩罚1阈值': 4,
                          '战意惩罚2阈值': 2,
                          '战意惩罚骰上限': 2,
                          '持续回合': 99}],
             'name': '战意值削弱',
             'timing': '1',
             '消耗mp': 1,
             'skill_id': 'Y7-S001',
             'skill_index': 1},
            {'category': 8,
             'default_persist': 0,
             'effects': [{'type': 8,
                          '作用半径': 10,
                          '回复hp': '2d8',
                          '回复mp': '1d6',
                          '客体': 13,
                          '持续回合': 3,
                          '领域中心跟随': 1,
                          '领域同时上限': 1,
                          '领域急救': 1,
                          '领域立即结算': 1,
                          '领域轮首结算次数': 2}],
             'name': '治愈领域',
             'timing': '2',
             '消耗mp': 5,
             'skill_id': 'Y7-S002',
             'skill_index': 2},
            {'_once_per_battle': True,
             'category': 3,
             'cooldown_rounds': 99,
             'effects': [{'type': 19, '复活主体': 1, '复活召唤物主人政策': 'caster', '复活回复比例': 0.4, '客体': 2, '死亡轮窗口': 3}],
             'name': '返生之花',
             'timing': '2',
             '消耗mp': 12,
             'skill_id': 'Y7-S003',
             'skill_index': 3}],
 'str_attrs': {'伤害值': '1d4+1d3'},
 'next_skill_index': 4}




def _battle_spirit_turn_boundary(self, uid, ending=False):
    uid = self._resolve_uid(uid)
    effects = self._get_effects()
    for eff in effects:
        if eff.get('type') != 'battleSpirit':
            continue
        recovery = eff.setdefault('characterRecovery', {})
        if ending and recovery.get(uid) == 'active':
            eff.setdefault('characterStacks', {})[uid] = 3
            recovery.pop(uid, None)
        elif not ending and recovery.get(uid) == 'pending':
            recovery[uid] = 'active'
    self._set_effects(effects)


def _battle_spirit_character_views(self, uid):
    """Read-only suppression: characters never use summon withdrawal logic."""
    uid = self._resolve_uid(uid)
    views = []
    for eff in self._get_effects():
        if eff.get('type') != 'battleSpirit' or not eff.get('战意影响主体'):
            continue
        src = self._resolve_uid(eff.get('sourceUserId', ''))
        if (self._get_combat_hp(src) or 0) <= 0 or not self._unit_il_entry(src, self._get_initiative()):
            continue
        if any(b.get('auxType') == '隔离' for b in self._get_physical_buffs(src)):
            continue
        stacks = eff.get('characterStacks', {}).get(uid)
        if stacks is None:
            continue
        cfg = self._battle_spirit_config(eff)
        pens = min(cfg['penalty_max'], 2 if stacks <= cfg['penalty2_threshold']
                   else 1 if stacks <= cfg['penalty1_threshold'] else 0)
        modifiers = []
        if pens:
            modifiers.append(('伤害成功率奖励惩罚', f'p{pens}', 16))
        if stacks <= eff.get('战意主体减伤阈值', 1):
            modifiers.append(('造成伤害百分比', str(-abs(eff.get('战意主体减伤百分比', 30))), 3))
        if stacks <= eff.get('战意主体沉默阈值', 0):
            modifiers.append(('沉默', '4', 0))
        for name, value, code in modifiers:
            # Multiple auras cannot multiply the same suppression tier.
            existing = next((v for v in views if v['auxType'] == name), None)
            view = dict(type='debuff', targetUserId=uid, sourceUserId=src,
                        auxType=name, auxVal=value, auxCode=code, remainingRounds=1,
                        spellName=eff.get('spellName', ''), sourcePassive=True)
            if existing is None:
                views.append(view)
            elif name == '造成伤害百分比' and int(value) < int(existing['auxVal']):
                views[views.index(existing)] = view
            elif name == '伤害成功率奖励惩罚' and int(value[1:]) > int(existing['auxVal'][1:]):
                views[views.index(existing)] = view
    return views


def _process_battle_spirit(self):
    """Process enemy summons and opted-in characters once each round.

    State lives on the stable summon group, not on whichever member currently
    holds the initiative slot: representative changes keep their stacks, and
    a group is processed once per round even with several active sources.
    All numbers come from the source's CharacterData type-11 effect.
    """
    effects = self._get_effects()
    sources = []
    il = self._get_initiative()
    for eff in effects:
        if eff.get('type') != 'battleSpirit':
            continue
        src = self._resolve_uid(eff.get('sourceUserId', ''))
        if not src:
            continue
        src_entry = next((e for e in il if self._resolve_uid(e['userId']) == src), None)
        if src_entry is None or (self._get_combat_hp(src) or 0) <= 0:
            continue  # 来源阵亡/离场：光环停止
        if self._has_status(src, '隔离'):
            continue
        sources.append((src, _eff_get(eff, 'sourceTeam') or src_entry.get('team', 'Y'), eff))
    if not sources:
        return []

    msgs = []
    processed = set()
    processed_characters = set()
    for src, src_team, eff in sources:
        cfg = self._battle_spirit_config(eff)
        if eff.get('战意影响主体'):
            states = eff.setdefault('characterStacks', {})
            for entry in il:
                uid = self._resolve_uid(entry['userId'])
                if entry.get('isSummon') or entry.get('team') == src_team or uid in processed_characters:
                    continue
                if (self._get_combat_hp(uid) or 0) <= 0:
                    continue
                processed_characters.add(uid)
                if uid not in states:
                    states[uid] = eff.get('战意主体初始层数', cfg['initial'])
                elif states[uid] > 0:
                    rate = eff.get('战意主体削弱概率', cfg['rate'] if states[uid] > cfg['bonus_threshold'] else cfg['rate_bonus'])
                    if self._rng.randint(1, 100) <= rate:
                        states[uid] -= 1
                        if states[uid] == 0:
                            eff.setdefault('characterRecovery', {})[uid] = 'pending'
                        msgs.append(f"战意值: {self.get_char(uid).name} 削弱至 {states[uid]} 层（主体不退场）")
            self._set_effects(self._get_effects())
        for key in list(self._summon_groups):
            grp = self._summon_groups.get(key)
            if not grp or key in processed:
                continue
            if self._summon_group_team(key) == src_team:
                continue  # 只影响敌方召唤组
            members = [m for m in grp.get('members', [])
                       if (self._get_combat_hp(m) or 0) > 0]
            if not members:
                continue
            processed.add(key)
            label = grp.get('template_name', key)
            stacks = grp.get('battle_spirit')
            if stacks is None:
                grp['battle_spirit'] = cfg['initial']
                msgs.append(f"战意值: {label} 获得 {cfg['initial']} 层战意值")
                continue
            if stacks <= 0:
                continue
            rate = cfg['rate'] if stacks > cfg['bonus_threshold'] else cfg['rate_bonus']
            success = self._rng.randint(1, 100) <= rate
            if success:
                grp['battle_spirit'] = stacks - 1
                stacks = grp['battle_spirit']
                msgs.append(f"战意值: {label} 削弱至 {stacks} 层")
                if stacks <= 0:
                    msgs.append(f"战意值: {label} 战意归零，整组撤离战场！")
                    grp['battle_spirit_penalty_dice'] = 0
                    self._withdraw_summon_group(key, reason='battle_spirit')
                    continue
            old_pens = grp.get('battle_spirit_penalty_dice', 0)
            new_pens = 0
            if stacks <= cfg['penalty2_threshold']:
                new_pens = 2
            elif stacks <= cfg['penalty1_threshold']:
                new_pens = 1
            new_pens = min(new_pens, cfg['penalty_max'])
            if new_pens != old_pens:
                grp['battle_spirit_penalty_dice'] = new_pens
                if new_pens > 0:
                    pen_label = 'p' if new_pens == 1 else f'p{new_pens}'
                    msgs.append(f"战意值: {label} 获得 {new_pens} 惩罚骰 ({pen_label})")
    return msgs


def _battle_spirit_config(self, eff):
    """Per-source battle-spirit parameters, all declared in CharacterData."""
    def num(key, default):
        try:
            return int(float(_eff_get(eff, key)))
        except (TypeError, ValueError):
            return default
    return {
        'initial': num('战意初始层数', 5),
        'rate': num('战意削弱概率', 50),
        'rate_bonus': num('战意削弱概率奖励层', 50),
        'bonus_threshold': num('战意奖励骰阈值', 3),
        'penalty1_threshold': num('战意惩罚1阈值', 4),
        'penalty2_threshold': num('战意惩罚2阈值', 2),
        'penalty_max': num('战意惩罚骰上限', 2),
    }


def _withdraw_summon_group(self, group_key, reason='battle_spirit'):
    """Remove a whole summon group from battle without recording deaths."""
    grp = self._summon_groups.pop(group_key, None)
    if not grp:
        return
    members = set(grp.get('members', [])) | {group_key, grp.get('representative_uid', group_key)}
    for uid in members:
        self._summon_members.pop(uid, None)
    self._replace_initiative_preserving_actor(
        [e for e in self._get_initiative()
         if self._resolve_uid(e.get('userId', '')) not in members])
    md = self._get_map()
    if md:
        md['occupants'] = {c: uid for c, uid in md.get('occupants', {}).items()
                           if self._resolve_uid(uid) not in members}
        self._set_map(md)
    acts = self._get_actions()
    for uid in members:
        acts.pop(uid, None)
    self._set_actions(acts)



def on_effect_11(self, _context):
    if 'bs_entry' in _context.values:
        bs_entry = _context.values['bs_entry']
    if 'caster_id' in _context.values:
        caster_id = _context.values['caster_id']
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'effects' in _context.values:
        effects = _context.values['effects']
    if 'key' in _context.values:
        key = _context.values['key']
    if 'out' in _context.values:
        out = _context.values['out']
    if 'spell' in _context.values:
        spell = _context.values['spell']
    if 'val' in _context.values:
        val = _context.values['val']
    try:
        effects = self._get_effects()
        bs_entry = {'type': 'battleSpirit', 'sourceUserId': caster_id, 'sourceTeam': self._battle_team_of(caster_id), 'persistent': 1, 'remainingRounds': 999, 'spellName': spell['name'], 'spellIndex': spell['index']}
        for key in ('战意初始层数', '战意削弱概率', '战意削弱概率奖励层', '战意奖励骰阈值', '战意惩罚1阈值', '战意惩罚2阈值', '战意惩罚骰上限', '战意影响主体', '战意主体初始层数', '战意主体削弱概率', '战意主体减伤阈值', '战意主体减伤百分比', '战意主体沉默阈值'):
            val = _eff_get(eff, key)
            if val not in (None, ''):
                bs_entry[key] = val
        effects.append(bs_entry)
        self._set_effects(effects)
        out += f'  战意值光环已激活\n'
    finally:
        if 'bs_entry' in locals():
            _context.values['bs_entry'] = bs_entry
        if 'effects' in locals():
            _context.values['effects'] = effects
        if 'key' in locals():
            _context.values['key'] = key
        if 'out' in locals():
            _context.values['out'] = out
        if 'val' in locals():
            _context.values['val'] = val
    return _context


ROLE_ID = 'Y7'

def register_rules():
    """Declare this character's synchronous events; empty tuple is intentional."""
    return (
        (('effect.resolve.11', on_effect_11)),
        (('feature.battle_spirit_turn_boundary', _battle_spirit_turn_boundary)),
        (('feature.battle_spirit_character_views', _battle_spirit_character_views)),
        (('feature.process_battle_spirit', _process_battle_spirit)),
        (('feature.battle_spirit_config', _battle_spirit_config)),
        (('feature.withdraw_summon_group', _withdraw_summon_group)),
        ('effect.lifecycle.on_combatengine_tick_down_effects_impl_effect_3', on_combatengine_tick_down_effects_impl_effect_3),
    )


# Compatibility methods are registered too; they no longer bypass the event catalogue.
def register_methods():
    return tuple(('method.' + name, function) for name, function in globals().items()
                 if name.startswith('_') and not name.startswith('__')
                 and callable(function) and getattr(function, '__module__', None) == __name__)


def on_combatengine_tick_down_effects_impl_effect_3(self, _context):
    if 'eff' in _context.values:
        eff = _context.values['eff']
    if 'new_effects' in _context.values:
        new_effects = _context.values['new_effects']
    try:
        if eff.get('type') == 'battleSpirit':
            new_effects.append(eff)
            _context.control = 'continue'
            return _context
    finally:
        pass
    return _context


# Stable data entry for callers that work with one character module.
DATA = HUANHUANUAN
