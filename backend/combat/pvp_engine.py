"""Existing interactive PvP engine and pause exception, independent of Flask."""
from combat import presentation
from config.combat_settings import value as _battle_setting
from combat.battle_engine import FullBattleEngine, SpellInterrupted, _portal_attack, _calc_net_bp, avg_damage, max_damage, rank_text, roll_d100, roll_dice, success_rank

class ReactionNeeded(SpellInterrupted):
    """Raised when the engine needs a player reaction decision (PvP mode)."""
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.data = kwargs

class PvPFullBattleEngine(FullBattleEngine):
    """FullBattleEngine subclass that intercepts the AI reaction decision for PvP.

    Overrides _coc7_attack: identical to parent up to the reaction decision point,
    then raises ReactionNeeded instead of making an AI-weighted random choice.
    resolve_reaction() continues from where _coc7_attack left off.
    """

    def _prepare_basic_attack(self, atk_uid, def_uid, attack_range):
        can_attack, _ = self._move_to_attack_range(atk_uid, def_uid, attack_range)
        if not can_attack:
            return '无法接近目标！', False
        if self._y17_ranged(atk_uid) or (self._is_y14(atk_uid) and getattr(self.get_char(atk_uid), 'phase', 2) == 1):
            return '', False
        can_melee, penalty = self._can_melee(atk_uid, def_uid)
        return ('' if can_melee else '无法近战飞行目标！'), penalty

    @presentation.observe_attack
    @_portal_attack
    def _coc7_attack(self, atk_uid, def_uid, skill_name, skill_val, dmg_dice, pen, leth,
                     bp_suffix="", dmg_adv=False, dmg_dis=False):
        """Override: raise ReactionNeeded at the reaction decision point (line 1210 of parent)."""
        achar = self.get_char(atk_uid)
        dchar = self.get_char(def_uid)
        aname = achar.name
        dname = dchar.name
        lines = []

        profile = self._basic_attack_profile(atk_uid)
        if profile:
            reason, penalty = self._prepare_basic_attack(atk_uid, def_uid, profile[1])
            if reason:
                return (def_uid, atk_uid, [aname + reason])
            if penalty:
                bp_suffix = 'p'
            self._y17_weapon_used(atk_uid)

        self._begin_portal_hit(atk_uid, def_uid)
        lines.extend(self._received_attack_reactions(atk_uid, def_uid))
        eff_skill = self._apply_buff_skill_mod(atk_uid, skill_val, skill_name)
        atk_buffs = self._get_active_buffs(atk_uid)
        eff_bp = _calc_net_bp(atk_buffs, bp_suffix, skill_name)

        atk_result, bp_detail = roll_d100(eff_bp, rng=self._rng)
        atk_rank = success_rank(atk_result, eff_skill, *self._get_buff_crit_adjustment(atk_uid))
        presentation.roll(self, atk_uid, def_uid, atk_result, atk_rank)
        bp_str = f", {bp_detail}" if bp_detail else ""
        lines.append(f"{aname} 的【{skill_name}】检定:")
        lines.append(f"  D100={atk_result}/{eff_skill}{bp_str} {rank_text(atk_rank)}")

        if atk_rank <= 0:
            fn = " [大失败! 反击等级+1]" if atk_rank == -2 else ""
            lines.append(f"  {aname} 攻击失败！{fn}")
            # 攻击失败也允许反应——继续执行以抛出 ReactionNeeded
            if not getattr(self, '_allow_failed_reaction', True):
                presentation.emit(self, 'miss', def_uid)
                return (def_uid, atk_uid, lines)

        dodge_val = dchar.get_attr("闪避", 25)
        bmn, bmv = dchar.get_best_melee()
        dodge_val = self._apply_buff_skill_mod(def_uid, dodge_val, '闪避')
        bmv = self._apply_buff_skill_mod(def_uid, bmv, bmn)
        def_buffs = self._get_active_buffs(def_uid)

        # ── 格挡可用性 ──
        block_name, block_val = self._get_block_skill(def_uid)
        block_val = self._apply_buff_skill_mod(def_uid, block_val, block_name)
        # Hidden group members have no initiative slot — resolve canonical metadata
        # (shield_block_hp / ignore_unreactable_block) via the unit entry fallback.
        def_entry = self._unit_il_entry(def_uid, self._get_initiative())
        can_block = (dchar.get_attr('可格挡', 0) == 1
                     and block_name is not None and block_val > 0)
        block_hp = def_entry.get('shield_block_hp', 0) if def_entry else 0
        # Check for block_redirect (summon takes damage instead of defender)
        _block_redirect = self._get_block_redirect_target(def_uid)
        can_block = can_block and (block_hp > 0 or _block_redirect is not None)

        # 防御方反应骰按各自技能名结算（闪避/反击/格挡可不同）
        state = dict(
            atk_uid=atk_uid, def_uid=def_uid,
            atk_name=aname, def_name=dname,
            atk_rank=atk_rank, atk_result=atk_result,
            dodge_val=dodge_val, counter_val=bmv, counter_skill=bmn,
            dmg_dice=dmg_dice, pen=pen, leth=leth,
            bp_suffix=bp_suffix, dmg_adv=dmg_adv, dmg_dis=dmg_dis,
            def_bp=_calc_net_bp(def_buffs, "", '闪避'),
            def_bp_dodge=_calc_net_bp(def_buffs, "", '闪避'),
            def_bp_counter=_calc_net_bp(def_buffs, "", bmn),
            def_bp_block=_calc_net_bp(def_buffs, "", block_name),
            atk_roll_detail=bp_detail,
            skill_name=skill_name, skill_val=skill_val,
            can_block=can_block,
            block_skill=block_name, block_val=block_val,
            block_hp=block_hp if not _block_redirect else (self._unit_il_entry(_block_redirect, self._get_initiative()) or {}).get('shield_block_hp', 0),
            prefix_lines=lines,
        )
        # ── INTERCEPT: raise instead of AI random choice ──
        raise ReactionNeeded(**state)
        # unreachable — return is just to satisfy type checker
        return (None, None, lines)

    def _seasonal_melee_damage(self, attacker, defender, damage):
        if not any(e.get('seasonSource') for e in self._get_effects()):
            return damage
        percent = sum(int(view['auxVal']) for uid, code in ((attacker, 3), (defender, 1))
                      for view in self._zone_buff_views(uid) if view.get('seasonSource') and view['auxCode'] == code)
        return self._apply_autochess_damage_mods(attacker, defender, int(damage * (1 + percent / 100)))

    @presentation.observe_reaction
    def resolve_reaction(self, state: dict, choice: str):
        previous = getattr(self, '_portal_hit', None)
        self._portal_hit = state.get('portalHit')
        try:
            return self._resolve_reaction(state, choice)
        finally:
            self._portal_hit = previous

    def _resolve_reaction(self, state: dict, choice: str):
        """Complete _coc7_attack after player chooses dodge/counter.

        This duplicates the second half of _coc7_attack (parent lines 1212-1321).
        Reference: battle_engine.py FullBattleEngine._coc7_attack lines 1212-1321.
        """
        atk_uid = state['atk_uid']
        def_uid = state['def_uid']
        lines = list(state['prefix_lines'])
        aname = state['atk_name']
        dname = state['def_name']
        dmg_dice = state['dmg_dice']
        pen = state['pen']
        leth = state['leth']
        bp_suffix = state.get('bp_suffix', '')
        dmg_adv = state.get('dmg_adv', False)
        dmg_dis = state.get('dmg_dis', False)
        atk_result = state['atk_result']
        atk_rank = state['atk_rank']
        def_bp_dodge = state.get('def_bp_dodge', state.get('def_bp', ''))
        def_bp_counter = state.get('def_bp_counter', state.get('def_bp', ''))
        def_bp_block = state.get('def_bp_block', state.get('def_bp', ''))

        if choice == 'dodge':
            # ── Dodge resolution (parent lines 1212-1221) ──
            rr, rd = roll_d100(def_bp_dodge, rng=self._rng)
            react_rank = success_rank(rr, state['dodge_val'])
            rbs = f", {rd}" if rd else ""
            lines.append(f"{dname} 的反应【闪避={state['dodge_val']}】:")
            lines.append(f"  D100={rr}/{state['dodge_val']}{rbs} {rank_text(react_rank)}")
            eff_atk = atk_rank
            if react_rank > 0:
                eff_atk -= react_rank
            if react_rank == -2:
                eff_atk += (2 if eff_atk == -1 else 1)
            eff_atk = max(-2, min(4, eff_atk))
            presentation.emit(self, 'reaction', def_uid, atk_uid, choice='dodge',
                              value=rr, rank=react_rank,
                              outcome='成功' if eff_atk <= 0 and react_rank > 0 else '失败')
            if eff_atk <= 0:
                if react_rank > 0 and atk_rank > 0:
                    self._y14_event(def_uid, 'dodge')
                if react_rank <= 0:
                    presentation.emit(self, 'miss', def_uid)
                lines.append(f"  {dname} 闪避成功！" if react_rank > 0 else "  攻击未命中。")
                return (def_uid, atk_uid, lines)
            winner_rank, winner_uid, loser_uid = eff_atk, atk_uid, def_uid
            loser_name, winner_name, winner_roll, is_counter = dname, aname, atk_result, False
        elif choice == 'counter':
            # ── Counter resolution (parent lines 1223-1291) ──
            dchar = self.get_char(def_uid)
            rr, rd = roll_d100(def_bp_counter, rng=self._rng)
            react_rank = success_rank(rr, state['counter_val'])
            presentation.emit(self, 'reaction', def_uid, atk_uid, choice='counter', value=rr, rank=react_rank)
            rbs = f", {rd}" if rd else ""
            lines.append(f"{dname} 的反应【反击:{state['counter_skill']}={state['counter_val']}】:")
            lines.append(f"  D100={rr}/{state['counter_val']}{rbs} {rank_text(react_rank)}")
            eff_atk, eff_react = atk_rank, react_rank
            if react_rank == -2:
                eff_atk += (2 if eff_atk == -1 else 1)
            if eff_atk == -2:
                eff_react = min(4, eff_react + 1)
            eff_atk, eff_react = max(-2, min(4, eff_atk)), max(-2, min(4, eff_react))

            if eff_react > eff_atk and eff_react > 0:
                # Defender wins
                if self._is_untargetable(atk_uid):
                    lines.append(f"  {dname} 反击成功！但 {aname} 不可选中，无法命中。")
                    return (def_uid, atk_uid, lines)
                winner_rank, winner_uid, loser_uid = eff_react, def_uid, atk_uid
                loser_name, winner_name = aname, dname
                winner_roll = rr
                # 反击骰按防御方的反击技能名解析（原实现直接读 伤害值 且不解析 db，
                # 只声明 伤害值a/b 的角色会退化成 1d4）
                cdmg = self._counter_damage_dice(def_uid, state['counter_skill'])
                cpen = dchar.get_attr("伤害贯穿", 1)
                cleth = dchar.get_attr("致死骰", 1) or 0
                dmg_dice, pen, leth, is_counter = cdmg, cpen, cleth, True
            elif eff_atk > eff_react and eff_atk > 0:
                # Attacker wins
                winner_rank, winner_uid, loser_uid, is_counter = eff_atk, atk_uid, def_uid, False
                loser_name, winner_name, winner_roll = dname, aname, atk_result
            elif eff_react == eff_atk and eff_react > 0:
                # ── Mutual hit (parent lines 1240-1291) ──
                # Attacker hits defender
                amx = max_damage(dmg_dice)
                adv = 0
                adetail = ""
                if eff_atk == 2:
                    r1, r2 = roll_dice(dmg_dice, rng=self._rng), roll_dice(dmg_dice, rng=self._rng)
                    adv = max(r1, r2)
                    adetail = f"优势({dmg_dice}={r1},{r2})→{adv}"
                elif eff_atk == 3:
                    if pen:
                        extra = roll_dice(dmg_dice, rng=self._rng)
                        adv = amx + extra
                        adetail = f"贯穿!满值{amx}+{dmg_dice}={extra}={adv}"
                    else:
                        adv = amx
                        adetail = f"{dmg_dice}满值={amx}"
                elif eff_atk == 4:
                    if atk_result == 1:
                        adv = amx * 2
                        adetail = f"大成功!满值{amx}×2={adv}"
                    elif pen:
                        adv = amx * 2
                        adetail = f"贯穿!满值{amx}×2={adv}"
                    else:
                        extra = roll_dice(dmg_dice, rng=self._rng)
                        adv = amx + extra
                        adetail = f"{dmg_dice}满值{amx}+{extra}={adv}"
                else:
                    if dmg_adv:
                        r1, r2 = roll_dice(dmg_dice, rng=self._rng), roll_dice(dmg_dice, rng=self._rng)
                        adv = max(r1, r2)
                        adetail = f"优势({dmg_dice}={r1},{r2})→{adv}"
                    elif dmg_dis:
                        r1, r2 = roll_dice(dmg_dice, rng=self._rng), roll_dice(dmg_dice, rng=self._rng)
                        adv = min(r1, r2)
                        adetail = f"劣势({dmg_dice}={r1},{r2})→{adv}"
                    else:
                        adv = roll_dice(dmg_dice, rng=self._rng)
                        adetail = f"{dmg_dice}={adv}"
                adv = self._seasonal_melee_damage(atk_uid, def_uid, adv)
                asr = self._absorb_damage_with_shield(def_uid, adv)
                aeff = asr[0]
                if asr[1] > 0:
                    lines.append(f"  护盾吸收(atk): {asr[1]}点")
                achp = self._get_combat_hp(def_uid) or 10
                achp = max(0, achp - aeff)
                self._set_combat_hp(def_uid, achp, source_dmg=aeff, damage_source=atk_uid)
                lines.append(f"  {aname} 造成伤害: {adetail} → {aeff}点")
                lines.append(f"  {dname} HP: {achp}")

                # Defender counter-hits attacker
                if self._is_untargetable(atk_uid):
                    lines.append(f"  {aname} 不可选中，{dname} 的反击无法命中。")
                    lines.append(f"  仅 {aname} 的攻击命中。")
                    return (atk_uid, def_uid, lines)
                # 同上：互命中时防御方反击骰也按反击技能名解析
                cdmg = self._counter_damage_dice(def_uid, state['counter_skill'])
                cpen = dchar.get_attr("伤害贯穿", 1)
                cleth = dchar.get_attr("致死骰", 1) or 0
                dmx = max_damage(cdmg)
                ddmg = 0
                ddetail = ""
                if eff_react == 2:
                    r1, r2 = roll_dice(cdmg, rng=self._rng), roll_dice(cdmg, rng=self._rng)
                    ddmg = max(r1, r2)
                    ddetail = f"优势({cdmg}={r1},{r2})→{ddmg}"
                elif eff_react == 3:
                    if cpen:
                        extra = roll_dice(cdmg, rng=self._rng)
                        ddmg = dmx + extra
                        ddetail = f"贯穿!满值{dmx}+{cdmg}={extra}={ddmg}"
                    else:
                        ddmg = dmx
                        ddetail = f"{cdmg}满值={dmx}"
                elif eff_react == 4:
                    if rr == 1:
                        ddmg = dmx * 2
                        ddetail = f"大成功!满值{dmx}×2={ddmg}"
                    elif cpen:
                        ddmg = dmx * 2
                        ddetail = f"贯穿!满值{dmx}×2={ddmg}"
                    else:
                        extra = roll_dice(cdmg, rng=self._rng)
                        ddmg = dmx + extra
                        ddetail = f"{cdmg}满值{dmx}+{extra}={ddmg}"
                else:
                    ddmg, ddetail = self._normal_damage_roll(def_uid, cdmg)
                ddmg = self._seasonal_melee_damage(def_uid, atk_uid, ddmg)
                dsr = self._absorb_damage_with_shield(atk_uid, ddmg)
                deff = dsr[0]
                if dsr[1] > 0:
                    lines.append(f"  护盾吸收(def): {dsr[1]}点")
                dchp = self._get_combat_hp(atk_uid) or 10
                dchp = max(0, dchp - deff)
                self._set_combat_hp(atk_uid, dchp, source_dmg=deff, damage_source=def_uid, is_counter=True)
                lines.append(f"  {dname} 反击伤害: {ddetail} → {deff}点")
                lines.append(f"  {aname} HP: {dchp}")

                lines.append(f"  双方同时命中! ({rank_text(eff_atk)} vs {rank_text(eff_react)})")
                lines.extend(self._frost_on_hit(atk_uid, def_uid).rstrip().splitlines())
                return (atk_uid, def_uid, lines)
            else:
                lines.append("  无人得手！")
                return (None, None, lines)
        else:  # choice == 'block'
            # ── Shield block resolution (PvP) ──
            block_name = state.get('block_skill', '格挡')
            block_val = state.get('block_val', 0)
            block_hp = state.get('block_hp', 0)
            rr, rd = roll_d100(def_bp_block, rng=self._rng)
            react_rank = success_rank(rr, block_val)
            rbs = f", {rd}" if rd else ""
            lines.append(f"{dname} 的反应【格挡:{block_name}={block_val}】:")
            lines.append(f"  D100={rr}/{block_val}{rbs} {rank_text(react_rank)}")
            eff_atk = atk_rank
            if react_rank > 0: eff_atk -= react_rank
            if react_rank == -2: eff_atk += (2 if eff_atk == -1 else 1)
            eff_atk = max(-2, min(4, eff_atk))
            presentation.emit(self, 'reaction', def_uid, atk_uid, choice='block',
                              value=rr, rank=react_rank, outcome='成功' if eff_atk <= 0 else '失败')
            if eff_atk <= 0:
                self._y17_weapon_used(atk_uid, blocked=True)
                # 格挡成功：盾牌承受伤害
                lines.append(f"  {dname} 格挡成功！盾牌承受攻击。")
                mx = max_damage(dmg_dice); blk_dmg = 0
                if atk_rank == 2: blk_dmg = max(roll_dice(dmg_dice, rng=self._rng), roll_dice(dmg_dice, rng=self._rng))
                elif atk_rank == 3: blk_dmg = mx + roll_dice(dmg_dice, rng=self._rng) if pen else mx
                elif atk_rank == 4: blk_dmg = mx * 2 if (atk_result == 1 or pen) else mx + roll_dice(dmg_dice, rng=self._rng)
                else: blk_dmg = roll_dice(dmg_dice, rng=self._rng)
                blk_dmg = self._seasonal_melee_damage(atk_uid, def_uid, blk_dmg)
                sr = self._absorb_damage_with_shield(def_uid, blk_dmg); blk_eff = sr[0]
                # ── block_redirect: 伤害由召唤物承担 ──
                _block_redirect = self._get_block_redirect_target(def_uid)
                if _block_redirect:
                    rt_entry = self._unit_il_entry(_block_redirect, self._get_initiative())
                    rt_name = rt_entry.get('displayName', '召唤物') if rt_entry else '召唤物'
                    rt_block_hp = rt_entry.get('shield_block_hp', 0) if rt_entry else 0
                    if blk_eff > 0 and rt_block_hp > 0:
                        absorbed = min(blk_eff, rt_block_hp)
                        blk_eff -= absorbed
                        # Persist on the physical member backing, not a temp/visible dict.
                        self._set_summon_entry_fields(_block_redirect,
                                                      shield_block_hp=rt_block_hp - absorbed)
                        lines.append(f"  {rt_name} 盾牌吸收: {absorbed}点")
                    cur_hp = self._get_combat_hp(_block_redirect) or 10
                    cur_hp = max(0, cur_hp - blk_eff); self._set_combat_hp(_block_redirect, cur_hp, source_dmg=blk_eff, damage_source=atk_uid)
                    if atk_rank > 0:
                        lines.extend(self._frost_on_hit(atk_uid, _block_redirect).rstrip().splitlines())
                    lines.append(f"  {rt_name} HP: {cur_hp}")
                    lines.append(f"  {dname} HP: {self._get_combat_hp(def_uid)}")
                    return (def_uid, atk_uid, lines)
                # ── 标准逻辑 ──
                if blk_eff > 0 and block_hp > 0:
                    absorbed = min(blk_eff, block_hp); blk_eff -= absorbed
                    # Persist via the engine setter so hidden defenders keep the value.
                    self._set_summon_entry_fields(def_uid, shield_block_hp=block_hp - absorbed)
                    lines.append(f"  盾牌吸收: {absorbed}点")
                cur_hp = self._get_combat_hp(def_uid) or 10
                cur_hp = max(0, cur_hp - blk_eff); self._set_combat_hp(def_uid, cur_hp, source_dmg=blk_eff, damage_source=atk_uid)
                if atk_rank > 0:
                    lines.extend(self._frost_on_hit(atk_uid, def_uid).rstrip().splitlines())
                lines.append(f"  {dname} HP: {cur_hp}")
                return (def_uid, atk_uid, lines)
            else:
                # 格挡突破
                lines.append(f"  {dname} 格挡失败！攻击突破盾牌。")
                winner_rank, winner_uid, loser_uid = eff_atk, atk_uid, def_uid
                loser_name, winner_name, winner_roll, is_counter = dname, aname, atk_result, False

        if is_counter:
            dmg_adv, dmg_dis = self._get_buff_dmg_dice_adv_dis(winner_uid)
        else:
            buff_adv, buff_dis = self._get_buff_dmg_dice_adv_dis(winner_uid)
            dmg_adv, dmg_dis = dmg_adv or buff_adv, dmg_dis or buff_dis
        # ── Single-winner damage resolution (parent lines 1293-1321) ──
        mx = max_damage(dmg_dice)
        dmg_val = 0
        dmg_detail = ""
        if winner_rank == 2:
            r1, r2 = roll_dice(dmg_dice, rng=self._rng), roll_dice(dmg_dice, rng=self._rng)
            dmg_val = max(r1, r2)
            dmg_detail = f"优势({dmg_dice}={r1},{r2})→{dmg_val}"
        elif winner_rank == 3:
            if pen:
                extra = roll_dice(dmg_dice, rng=self._rng)
                dmg_val = mx + extra
                dmg_detail = f"贯穿!满值{mx}+{dmg_dice}={extra}={dmg_val}"
            else:
                dmg_val = mx
                dmg_detail = f"{dmg_dice}满值={mx}"
        elif winner_rank == 4:
            if winner_roll == 1:
                dmg_val = mx * 2
                dmg_detail = f"大成功!满值{mx}×2={dmg_val}"
            elif pen:
                dmg_val = mx * 2
                dmg_detail = f"贯穿!满值{mx}×2={dmg_val}"
            else:
                extra = roll_dice(dmg_dice, rng=self._rng)
                dmg_val = mx + extra
                dmg_detail = f"{dmg_dice}满值{mx}+{extra}={dmg_val}"
        else:
            if dmg_adv:
                r1, r2 = roll_dice(dmg_dice, rng=self._rng), roll_dice(dmg_dice, rng=self._rng)
                dmg_val = max(r1, r2)
                dmg_detail = f"优势({dmg_dice}={r1},{r2})→{dmg_val}"
            elif dmg_dis:
                r1, r2 = roll_dice(dmg_dice, rng=self._rng), roll_dice(dmg_dice, rng=self._rng)
                dmg_val = min(r1, r2)
                dmg_detail = f"劣势({dmg_dice}={r1},{r2})→{dmg_val}"
            else:
                dmg_val = roll_dice(dmg_dice, rng=self._rng)
                dmg_detail = f"{dmg_dice}={dmg_val}"

        lines.append(f"  {winner_name} 胜利! {rank_text(winner_rank)}")
        dmg_val = self._seasonal_melee_damage(winner_uid, loser_uid, dmg_val)
        sr = self._absorb_damage_with_shield(loser_uid, dmg_val)
        eff_dmg = sr[0]
        if sr[1] > 0:
            lines.append(f"  护盾吸收: {sr[1]}点")
        cur_hp = self._get_combat_hp(loser_uid) or 10
        exp_dmg = avg_damage(dmg_dice)
        if leth and exp_dmg > 6:
            # Lethality: d(2×cur_hp) ≤ expected_damage → instant 120% max HP death
            leth_die = max(2, cur_hp * 2)
            lr = self._rng.randint(1, leth_die)
            if lr <= int(exp_dmg):
                cur_hp = 0
                lines.append(f"  致死骰: 1d{leth_die}={lr} ≤ {int(exp_dmg)} 成功! {loser_name}死亡")
            else:
                cur_hp = max(0, cur_hp - eff_dmg)
                lines.append(f"  致死骰: 1d{leth_die}={lr} > {int(exp_dmg)} 失败")
        else:
            cur_hp = max(0, cur_hp - eff_dmg)
        lines.append(f"  伤害: {dmg_detail} → {eff_dmg}点")
        self._set_combat_hp(loser_uid, cur_hp, source_dmg=eff_dmg, damage_source=winner_uid, is_counter=is_counter)
        if not is_counter:
            lines.extend(self._frost_on_hit(winner_uid, loser_uid).rstrip().splitlines())
        lines.append(f"  {loser_name} HP: {cur_hp}")
        return (winner_uid, loser_uid, lines)

    # ═══════════════════════════════════════════════════════════════
    #  Spell/Skill Damage Reaction Support (PvP overrides)
    # ═══════════════════════════════════════════════════════════════

    def _trigger_spell_reaction(self, caster_id, target_id, eff, spell, dmg_dice,
                                 can_dodge, can_counter, can_block=False, atk_rank=4, atk_roll=1, prefix_lines=None):
        """PvP override: raise ReactionNeeded for human defenders.
        For AI defenders, delegate to base (auto-resolve)."""
        dchar = self.get_char(target_id)
        def_base = target_id.split('__act')[0] if '__act' in str(target_id) else target_id
        def_controllers = getattr(self, '_player_controllers', {}).get(def_base, [])

        if not def_controllers:
            # AI defender -> sync react weights from initiative entry, then delegate to base
            def_entry = self._unit_il_entry(target_id, self._get_initiative())
            if def_entry:
                self._ai_react_dodge_w[target_id] = def_entry.get('react_dodge_w', _battle_setting('AI_DODGE_WEIGHT'))
                self._ai_react_counter_w[target_id] = def_entry.get('react_counter_w', _battle_setting('AI_COUNTER_WEIGHT'))
                self._ai_react_block_w[target_id] = def_entry.get('react_block_w', 0)
            return super()._trigger_spell_reaction(
                caster_id, target_id, eff, spell, dmg_dice,
                can_dodge, can_counter, can_block, atk_rank, atk_roll=atk_roll, prefix_lines=prefix_lines)

        # Human defender -> raise ReactionNeeded
        achar = self.get_char(caster_id)
        dodge_val = dchar.get_attr("闪避", 25)
        bmn, bmv = dchar.get_best_melee()
        dodge_val = self._apply_buff_skill_mod(target_id, dodge_val, '闪避')
        bmv = self._apply_buff_skill_mod(target_id, bmv, bmn)

        # ── 格挡可用性（含 ignore_unreactable_block 检查）──
        block_name, block_val = self._get_block_skill(target_id)
        block_val = self._apply_buff_skill_mod(target_id, block_val, block_name)
        # Hidden group members: fall back to the canonical unit entry for metadata.
        def_entry = self._unit_il_entry(target_id, self._get_initiative())
        ignore_unreact = def_entry.get('ignore_unreactable_block', 0) if def_entry else 0
        can_physically_block = (dchar.get_attr('可格挡', 0) == 1
                                and block_name is not None and block_val > 0)
        block_hp = def_entry.get('shield_block_hp', 0) if def_entry else 0
        # Check for block_redirect (summon takes damage instead of defender)
        _block_redirect = self._get_block_redirect_target(target_id)
        can_physically_block = can_physically_block and (block_hp > 0 or _block_redirect is not None)
        # 玄武/三合一: 即使法术标记为不可反应/不可格挡，仍可格挡
        can_block_eff = can_physically_block and (can_block or ignore_unreact)

        # ── If no reaction options available at all, skip reaction entirely ──
        if not can_dodge and not can_counter and not can_block_eff:
            return (False, False, [])

        def_buffs = self._get_active_buffs(target_id)
        def_bp = self._calc_spell_reaction_bp(target_id, eff, '闪避')

        raise ReactionNeeded(
            reaction_type='spell',
            atk_uid=caster_id, def_uid=target_id,
            atk_name=achar.name, def_name=dchar.name,
            atk_rank=atk_rank, atk_roll=atk_roll, atk_result=1,
            dodge_val=dodge_val,
            counter_val=bmv, counter_skill=bmn,     # full counter capability
            dmg_dice=dmg_dice,
            pen=eff.get('可贯穿性', 0),
            leth=eff.get('致死值', 0),
            can_dodge=can_dodge,                     # data-driven
            can_counter=can_counter,                 # data-driven
            can_block=can_block_eff,                 # includes ignore_unreactable override
            block_skill=block_name, block_val=block_val,  # block info for 玄武 etc.
            spell_name=spell['name'],
            spell_index=spell['index'],
            effect=eff,
            spell=spell,
            lifesteal_ratio=float(eff.get('吸血比例', '0') or '0'),
            dot_dice=eff.get('每回合伤害骰', ''),
            dur=eff.get('持续回合', 0),
            bp_suffix='', dmg_adv=False, dmg_dis=False,
            def_bp=def_bp, atk_roll_detail='法术自动成功',
            skill_name=spell['name'], skill_val=100,
            prefix_lines=list(prefix_lines) if prefix_lines else [],
        )

    @presentation.observe_reaction
    def resolve_spell_reaction(self, state: dict, choice: str):
        previous = getattr(self, '_portal_hit', None)
        self._portal_hit = state.get('portalHit')
        try:
            return self._resolve_spell_reaction(state, choice)
        finally:
            self._portal_hit = previous

    def _resolve_spell_reaction(self, state: dict, choice: str):
        """Complete spell reaction after player input.
        Supports dodge, counter, AND block (for ignore_unreactable_block users like 玄武).
        Returns (dodged: bool, countered: bool, lines: list)."""
        if choice == 'dodge' and not state.get('can_dodge', True):
            return (False, False, ["该法术不可闪避！"])
        if choice == 'counter' and not state.get('can_counter', True):
            return (False, False, ["该法术不可反击！"])
        if choice == 'block' and not state.get('can_block', False):
            return (False, False, ["该法术不可格挡！"])

        dodged = countered = False
        lines = []

        if choice == 'dodge':
            dodged, countered, lines = self._resolve_spell_dodge(
                state['atk_uid'], state['def_uid'],
                state.get('effect', {}), state.get('spell', {}),
                state['dmg_dice'], state['dodge_val'], state['atk_rank'])
        elif choice == 'counter':
            dodged, countered, lines = self._resolve_spell_counter(
                state['atk_uid'], state['def_uid'],
                state.get('effect', {}), state.get('spell', {}),
                state['dmg_dice'], state['counter_skill'], state['counter_val'],
                state['atk_rank'])
        elif choice == 'block':
            # Resolve live shield HP via the unit-entry fallback (hidden members
            # have no initiative slot; their resources live in member backing).
            # The engine's _resolve_spell_block persists the post-block HP with
            # _set_summon_entry_fields, so it survives reaction pause/resume.
            block_hp_val = (self._unit_il_entry(state['def_uid'], self._get_initiative())
                            or {}).get('shield_block_hp', 0)
            dodged, countered, lines = self._resolve_spell_block(
                state['atk_uid'], state['def_uid'],
                state.get('effect', {}), state.get('spell', {}),
                state['dmg_dice'], state['block_skill'], state['block_val'],
                block_hp_val, state['atk_rank'])
        else:
            block_hint = ' / .e 格挡' if state.get('can_block') else ''
            return (False, False, [f'法术反应请使用 .e 闪避 / .e 反击{block_hint}'])

        # ── Apply spell damage if spell connects (not dodged, not cleanly countered) ──
        if not dodged and not countered and state.get('atk_rank', 1) > 0:
            eff = state.get('effect', {})
            spell = state.get('spell', {})
            ls = float(eff.get('吸血比例', '0') or '0')
            dmg_out = self._apply_spell_damage(
                state['atk_uid'], state['def_uid'],
                state['dmg_dice'],
                state.get('pen', eff.get('可贯穿性', 0)),
                state.get('leth', eff.get('致死值', 0)),
                lifesteal_ratio=ls,
                dot_dice=eff.get('每回合伤害骰', ''),
                dur=eff.get('持续回合', 0),
                spell_name=state.get('spell_name', spell.get('name', '')),
                spell_index=state.get('spell_index', spell.get('index', 0)),
                atk_rank=state.get('atk_rank', 1),
                atk_roll=state.get('atk_roll', 0),
                spell=spell,
                moon_drain=eff.get('_moon_drain', 0), damage_effect=eff)
            if dmg_out:
                lines.append(dmg_out.rstrip('\n'))

        # ── Resume the remaining effects of the paused spell (if any) ──
        if 'spell_plan' in state:
            try:
                resume_out = self.resume_spell_plan(state)
                if resume_out:
                    lines.extend(resume_out.rstrip('\n').split('\n'))
            except ReactionNeeded as e2:
                # Another effect targets another human defender → keep what we
                # have so far and pause the remaining plan again.
                e2.data['prefix_lines'] = list(lines) + list(e2.data.get('prefix_lines') or [])
                raise

        return (dodged, countered, lines)

    def _execute_spell(self, caster_id, target_id, spell):
        """Override: catch ReactionNeeded and prepend spell header to prefix_lines."""
        try:
            return super()._execute_spell(caster_id, target_id, spell)
        except ReactionNeeded as e:
            if (self._is_y16(caster_id) or self._is_y17(caster_id)) and e.data.get('spell_plan') is not None:
                # The resumable plan already includes the actual transformed/volley
                # price. Rebuilding it from the original card would display 1 MP.
                raise
            # Build spell header that was already computed in parent before
            # the ReactionNeeded was raised (spell name, MP cost, etc.)
            char = self.get_char(caster_id)
            tname = self.get_char(target_id).name if target_id and target_id != caster_id else '自身'
            header_lines = [f'{char.name} 释放【{spell["name"]}】→ {tname}']

            # Reconstruct MP/SAN cost display (already deducted in parent)
            mp_cost_raw = spell.get('消耗mp', 0)
            mp_formula = spell.get('_mp_formula', '')
            if isinstance(mp_cost_raw, str) and ('d' in str(mp_cost_raw).lower()):
                pass  # Dice-based cost — hard to reconstruct exactly, skip
            elif mp_cost_raw:
                mp_cost = int(mp_cost_raw) if mp_cost_raw else 0
                if mp_cost > 0:
                    header_lines.append(f'  消耗 {mp_cost} MP')
            san_cost_raw = spell.get('消耗san', 0)
            if isinstance(san_cost_raw, str) and 'd' in str(san_cost_raw).lower():
                pass  # Dice-based cost — skip
            elif san_cost_raw:
                san_cost = int(san_cost_raw) if san_cost_raw else 0
                if san_cost > 0:
                    header_lines.append(f'  消耗 {san_cost} SAN')

            # Prepend header to any prefix_lines from _handle_spell_damage_effect.
            # 逐行去重：计划已累积的输出与重建的 header 会重复。
            existing = list(e.data.get('prefix_lines', []))
            deduped = []
            for line in header_lines + existing:
                if line and line not in deduped:
                    deduped.append(line)
            e.data['prefix_lines'] = deduped
            raise

    def _create_summon(self, caster_id, template_name, summon_group=None, shared_roll=None, shared_rank=None):
        """Override: auto-bind new summons to players who .asfull the caster."""
        summon_id = super()._create_summon(caster_id, template_name,
            summon_group=summon_group, shared_roll=shared_roll, shared_rank=shared_rank)
        if summon_id:
            full_ctrls = getattr(self, '_full_controllers', {})
            # Resolve multi-action suffix: _full_controllers uses base_uid (e.g. Y5),
            # but caster_id may be Y5__act1 from the active initiative slot.
            base_caster = caster_id.split('__act')[0] if '__act' in str(caster_id) else caster_id
            if base_caster in full_ctrls:
                if not hasattr(self, '_player_controllers'):
                    self._player_controllers = {}
                if not hasattr(self, '_ai_overrides'):
                    self._ai_overrides = {}
                if not hasattr(self, '_ai_override_state'):
                    self._ai_override_state = {}
                self._player_controllers[summon_id] = list(full_ctrls[base_caster])
        return summon_id
