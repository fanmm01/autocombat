// ==UserScript==
// @name         半自动战斗扩展
// @author       fanmm
// @version      1.4.0
// @description  CoC魔法少女战斗规则扩展。仅支持.setab 2（Python后端），旧本地模式已停用。
//               前置：loganalyser/logutil v5.0+ 与 coc7扩展。
//               v1.4.0: 全setab2指令代骰、AI训练(.train)、锦标赛(.jour)、整合后端。
//               v1.2.0: .setaiact AI策略手动注入、同步setab=2全部功能。
//               v1.1.0: 行动力/移动力/射程系统、zone属性削减、雪人+蓝增强、AUX 23-28。
// @timestamp    1751983200
// @diceRequireVer 1.4.0
// @license      MIT
// ==/UserScript==

// ============================================================
//  扩展注册
// ============================================================
let ext = seal.ext.find('autocombat');
if (!ext) {
  ext = seal.ext.new('autocombat', 'fanmm', '1.4.0');
  seal.ext.register(ext);
}

// ── 扩展配置项 ──
seal.ext.registerStringConfig(ext, "PvP战斗后端地址", "http://127.0.0.1:8889", "Python 战斗引擎后端地址（battle_http_server.py），用于 .setab 2 模式。");
seal.ext.registerStringConfig(ext, "PvP战斗后端密钥", "", "与服务端 AUTOCOMBAT_PLUGIN_API_TOKEN 一致；请在插件配置中设置，不要在群消息中发送。");

/** Add service credentials only to the configured backend, never third-party media. */
function backendFetch(url, options = {}) {
  const base = String(seal.ext.getStringConfig(ext, "PvP战斗后端地址") || "").replace(/\/+$/, "");
  if (String(url).startsWith(base + "/api/")) {
    const token = seal.ext.getStringConfig(ext, "PvP战斗后端密钥") || "";
    options = { ...options, headers: { ...(options.headers || {}), Authorization: "Bearer " + token } };
  }
  return fetch(url, options);
}

seal.ext.registerIntConfig(ext, "AI暂停时长下限", 1, "AI 回合之间的随机暂停时长下限（秒）。设为 0 或负数则关闭 AI 回合延迟。");
seal.ext.registerIntConfig(ext, "AI暂停时长上限", 5, "AI 回合之间的随机暂停时长上限（秒）。必须大于下限，否则使用固定下限时长。");
seal.ext.registerIntConfig(ext, "失败攻击允许反应", 1, "控制失败/大失败的攻击是否允许防御方反应（闪避/反击/格挡）。1=开启 0=关闭。开启时，防御方大失败闪避可能使攻方意外命中，成功反击也可在攻方攻击失败时造成伤害。");
seal.ext.registerIntConfig(ext, "自动反应不适用时重试", 1, "当自动反应类型不适用于当前攻击时（如对不可闪避的攻击设定了自动闪避）的处理方式。0=保留剩余次数并回退到手动反应；1=自动尝试其他可用反应类型。");
seal.ext.registerIntConfig(ext, "pictmode", 1, "战斗消息图片模式: 0=纯文本, 1=渲染为图片。需要 battle_http_server.py 运行中。");
seal.ext.registerIntConfig(ext, "自动战斗模式", 2, "仅支持 2=Python后端(.setab 2)。保留配置名兼容旧安装，旧值0/1自动按2处理。");
seal.ext.registerIntConfig(ext, "检定公布时机", 0, "0=攻击时立即公布(.setrestim 0), 1=反应后一并公布(.setrestim 1)。可通过 .setrestim <N> 指令切换。");
seal.ext.registerBoolConfig(ext, "AI回合延迟", true, "AI 回合之间随机延迟 1-5 秒，模拟真人操作节奏。关闭后 AI 行动合并转发。");

// 模式通过 .setab / .setrestim 指令切换，使用 $g 变量存储

// ============================================================
//  规则模板注册（使 .set autocombat / .set mg 可用）
// ============================================================
(function registerTemplate() {
  const template = {
    name: 'autocombat',
    fullName: '魔法少女半自动战斗规则',
    authors: ['fanmm'],
    version: '1.4.0',
    updatedTime: '20260708',
    templateVer: '1.0',
    setConfig: {
      diceSides: 100,
      enableTip: '已启用魔法少女半自动战斗规则 (autocombat v1.4.0)',
      keys: ['autocombat', '魔法少女', 'mg', 'battleauto'],
      relatedExt: ['coc7'],
    },
    nameTemplate: {
      autocombat: {
        template: '{$t玩家_RAW} HP{体力}/{体力上限} MP{魔力}/{魔力上限} SAN{理智}',
        helpText: '魔法少女战斗名片',
      },
    },
    attrConfig: {
      top: ['体力', '魔力', '理智', '等级', '魔法少女序号'],
      sortBy: 'name',
      ignores: [],
      showAs: {
        体力: '{体力}/{体力上限}',
        魔力: '{魔力}/{魔力上限}',
      },
      setter: null,
    },
    defaults: {
      等级: 1,
      魔法少女序号: 0,
      额外行动数: 0,
    },
    defaultsComputed: {},
    alias: {
      体力: ['hp', 'HP'],
      体力上限: ['hpmax', 'HPMAX'],
      魔力: ['mp', 'MP'],
      魔力上限: ['mpmax', 'MPMAX'],
      理智: ['san', 'SAN'],
      伤害值: ['dmg', 'DMG'],
      伤害贯穿: ['pen', 'PEN'],
      致死骰: ['leth', 'LETH'],
      可反击: ['counterable'],
      等级: ['level', 'LV'],
      魔法少女序号: ['mgid'],
      额外行动数: ['acts'],
      回合行动数: ['acts'],
    },
    textMap: {},
    textMapHelpInfo: null,
  };
  try {
    seal.gameSystem.newTemplate(JSON.stringify(template));
    console.log('[autocombat] 规则模板已注册（.set autocombat / .set mg / .set 魔法少女 / .set battleauto）');
  } catch (e) {
    console.log('[autocombat] 规则模板注册失败（可能已存在）:', e);
  }
})();

// ============================================================
//  Helper functions
// ============================================================

/** Roll a dice expression (e.g. "1d4+1d6") and return integer result */
function rollDice(ctx, expr) {
  if (!expr || expr === '0') return 0;
  const result = seal.format(ctx, `{${expr}}`);
  const num = parseInt(result);
  return isNaN(num) ? 0 : num;
}

/** Roll a single d10 via seal.format, returning 1-10 (10 → 0 for COC digits). */
function rollD10(ctx) {
  const s = seal.format(ctx, '{1d10}');
  const n = parseInt(s);
  if (isNaN(n)) return 0;
  return n === 10 ? 0 : n; // 10→0 for COC d100 digit arithmetic
}

/** Roll D100 with optional bonus/penalty dice, using manual d10 rolls
 *  to avoid seal.format returning unparseable descriptive strings.
 *
 *  COC7 rule: a bonus die rolls an extra tens die, take the lower → better.
 *             a penalty die rolls an extra tens die, take the higher → worse.
 *  00 (0×10+0) is read as 100.
 *
 *  bpStr: '' | 'b' | 'p' | 'b2' | 'p2' | 'b3' etc.
 *  Returns { result, detail } where detail shows the extra tens values,
 *    e.g. "奖励4" or "惩罚8,3".
 */
function rollD100(ctx, bpStr) {
  if (!bpStr) {
    // Simple roll: one d100 as two d10 digits
    const tens = rollD10(ctx);
    const units = rollD10(ctx);
    const r = (tens === 0 && units === 0) ? 100 : tens * 10 + units;
    return { result: r, detail: '' };
  }
  const m = bpStr.match(/^([bp])(\d*)$/i);
  if (!m) {
    const tens = rollD10(ctx);
    const units = rollD10(ctx);
    const r = (tens === 0 && units === 0) ? 100 : tens * 10 + units;
    return { result: r, detail: '' };
  }
  const type = m[1].toLowerCase(); // 'b' or 'p'
  const count = m[2] ? parseInt(m[2]) : 1;

  // Roll the base tens & units
  let bestTens = rollD10(ctx);
  const units = rollD10(ctx);

  // Roll N extra tens dice
  const extraTens = [];
  for (let i = 0; i < count; i++) {
    extraTens.push(rollD10(ctx));
  }

  // Apply bonus (take lowest tens) or penalty (take highest tens)
  // When units===0, tens of 0 means result=100 (worst), so treat as 10 for comparison
  for (const t of extraTens) {
    const effectiveT = (units === 0 && t === 0) ? 10 : t;
    const effectiveBest = (units === 0 && bestTens === 0) ? 10 : bestTens;
    if (type === 'b') {
      if (effectiveT < effectiveBest) bestTens = t;
    } else {
      if (effectiveT > effectiveBest) bestTens = t;
    }
  }

  const r = (bestTens === 0 && units === 0) ? 100 : bestTens * 10 + units;
  const label = type === 'b' ? '奖励' : '惩罚';
  // Show all extra tens values: e.g. "奖励4" or "奖励2,7"
  const extraStr = extraTens.join(',');
  return { result: r, detail: `${label}${extraStr}` };
}

/** Parse one bonus/penalty token into a signed count.
 *  Accepts 'b','b2','2b','p','p3','3p','' and numbers (positive = bonus). */
function parseBpToken(token) {
  if (token === undefined || token === null || typeof token === 'boolean') return 0;
  if (typeof token === 'number') return token;
  const s = String(token).trim().toLowerCase();
  if (!s) return 0;
  let m = s.match(/^([bp])(\d*)$/);
  if (m) {
    const n = m[2] ? parseInt(m[2]) : 1;
    return m[1] === 'b' ? n : -n;
  }
  m = s.match(/^(\d*)([bp])$/);
  if (m) {
    const n = m[1] ? parseInt(m[1]) : 1;
    return m[2] === 'b' ? n : -n;
  }
  return 0;
}

/** Format a signed net count, capped at ±3. */
function formatBp(net) {
  net = Math.max(-3, Math.min(3, net | 0));
  if (net > 0) return net > 1 ? 'b' + net : 'b';
  if (net < 0) { const n = -net; return n > 1 ? 'p' + n : 'p'; }
  return '';
}

/** Calculate net bonus/penalty dice from all sources, netting + and − before ±3.
 *
 *  - explicit bpSuffix (from command like .btab/.btap)
 *  - AUX 16 (伤害成功率奖励惩罚): generic dice count
 *  - AUX 17/18 (技能奖励骰/技能惩罚骰): a dice count ('b2'/'p') applies to any
 *    skill; a non-dice value is matched against skillName (±1)
 *  Returns 'b3','b2','b','','p','p2','p3'.
 */
function calcNetBp(buffs, bpSuffix, skillName, extraTokens, ignoreGlobal) {
  let net = parseBpToken(bpSuffix);
  for (const tok of (extraTokens || [])) net += parseBpToken(tok);

  if (!ignoreGlobal) {
    for (const b of (buffs || [])) {
      let auxCode = b.auxCode;
      const auxType = b.auxType || '';
      const auxVal = String(b.auxVal === undefined || b.auxVal === null ? '' : b.auxVal).trim();
      if (!auxCode) auxCode = AUX_EFFECT_NAMES_TO_CODE[auxType] || 0;

      if (auxCode === 16) {
        net += parseBpToken(auxVal);
      } else if (auxCode === 17 || auxCode === 18) {
        const signed = parseBpToken(auxVal);
        if (signed) {
          net += signed;  // generic dice count → every skill
        } else if (skillName && auxVal.toLowerCase() === String(skillName).toLowerCase()) {
          net += auxCode === 17 ? 1 : -1;
        }
      }
    }
  }
  return formatBp(net);
}

/** COC7 success rank (rule 2: domestic common).
 *  大失败=-2  失败=-1  成功=1  困难成功=2  极难成功=3  大成功=4
 */
function successRank(d100, skillVal, critModPct = 0.0, critModFlat = 0) {
  if (skillVal <= 0) return d100 <= 5 ? 4 : (d100 >= 96 ? -2 : -1);
  if (d100 === 1) return 4;
  if (d100 >= 96) return -2;  // 96-100 = 大失败 (aligned with Python engine)
  if (d100 > skillVal) {
    return -1;
  }
  let rank = 1;
  const critThreshold = skillVal * Math.max(0.01, Math.min(0.50, 0.20 + critModPct)) + critModFlat;
  if (d100 <= critThreshold) rank = 3;
  else if (d100 <= skillVal / 2) rank = 2;
  if (d100 <= 5) rank = 4;
  return rank;
}

/** Get human-readable success rank text */
function rankText(ctx, rank) {
  switch (rank) {
    case -2: return '大失败';
    case -1: return '失败';
    case  1: return '成功';
    case  2: return '困难成功';
    case  3: return '极难成功';
    case  4: return '大成功';
    default: return '';
  }
}

/** Get attribute value from character card */
function getAttr(ctx, name, fallback) {
  fallback = (fallback !== undefined) ? fallback : 0;
  const vr = seal.vars.intGet(ctx, name);
  if (vr[1] && vr[0] > 0) return vr[0];
  const result = seal.format(ctx, `{${name}}`);
  const n = parseInt(result);
  return isNaN(n) ? fallback : n;
}

/** Get string attribute */
function getStrAttr(ctx, name) {
  const vr = seal.vars.strGet(ctx, name);
  return vr[1] ? vr[0] : '';
}

/** Parse skill name that may have compound format:
 *   "50"        → raw number
 *   "斗殴"       → skill name
 *   "斗殴50"     → skill with value
 *   "斗殴+10"    → skill with positive modifier
 *   "斗殴-5"     → skill with negative modifier
 *   "斗殴a"      → suffixed skill (falls back to "斗殴" if not found)
 */
function parseSkillValue(ctx, rawName) {
  // Pure number
  const asNum = parseInt(rawName);
  if (!isNaN(asNum) && String(asNum) === rawName) {
    return { name: String(asNum), value: asNum, isRaw: true };
  }
  // "skill+N" or "skill-N"
  const pmMatch = rawName.match(/^(\D+?)([+-]\d+)$/);
  if (pmMatch) {
    const base = pmMatch[1];
    const mod = parseInt(pmMatch[2]);
    const baseVal = getAttr(ctx, base);
    if (baseVal > 0) return { name: base, value: Math.max(0, baseVal + mod) };
    return { name: base, value: Math.max(0, 50 + mod) };
  }
  // "skill50" compound (no sign) — number replaces the skill value
  const compound = rawName.match(/^(\D+?)(\d+)$/);
  if (compound) {
    const base = compound[1];
    const num = parseInt(compound[2]);
    const baseVal = getAttr(ctx, base);
    if (baseVal > 0) return { name: base, value: num };
    if (num >= 5 && num <= 99) {
      const skillOnly = rawName.replace(/\d+$/, '');
      const sv = getAttr(ctx, skillOnly);
      if (sv > 0) return { name: skillOnly, value: sv };
      return { name: skillOnly || String(num), value: num };
    }
    return { name: base || String(num), value: Math.max(baseVal, num) };
  }
  // Plain skill name (possibly suffixed with a/b)
  let sv = getAttr(ctx, rawName);
  if (sv > 0) return { name: rawName, value: sv };
  // Fallback: if suffixed, try without suffix
  if (/[ab]$/.test(rawName) && rawName.length > 1) {
    const baseName = rawName.slice(0, -1);
    sv = getAttr(ctx, baseName);
    if (sv > 0) return { name: baseName, value: sv };
  }
  return { name: rawName, value: sv };
}

/** Normalize damage dice string: "d6"→"1d6" */
function normalizeDice(expr) {
  if (!expr) return '1d4';
  if (/^\d+$/.test(expr)) return expr;
  return expr.replace(/(^|[^0-9])d/gi, '$11d');
}

/** Get weapon suffix from a skill name (trailing 'a' or 'b') */
function getWeaponSuffix(name) {
  if (/[ab]$/.test(name) && name.length > 1) return name.slice(-1);
  return '';
}

// ============================================================
//  Combat skill classification — derived from the COC skill table
//  (logstat&enAll.c 战斗类技能)
// ============================================================

/** All combat-class skills (战斗类技能) from the COC skill table */
const ALL_COMBAT_SKILLS = [
  '格斗', '斗殴', '斧', '链锯', '连枷', '绞索', '矛', '剑', '鞭',
  '射击', '射击:弓', '射击:手枪', '射击:重武器', '射击:火焰喷射器',
  '射击:机枪', '射击:步霰', '射击:冲锋枪',
  '投掷', '爆破', '炮术',
];

/** Melee combat skills (近战战斗类技能) — used for default counter-attack selection */
const MELEE_COMBAT_SKILLS = [
  '格斗', '斗殴', '斧', '链锯', '连枷', '绞索', '矛', '剑', '鞭',
];

/** Ranged combat skills (远程/射击/投掷/爆破/炮术) — cannot be reacted to */
const RANGED_COMBAT_SKILLS = [
  '射击', '射击:弓', '射击:手枪', '射击:重武器', '射击:火焰喷射器',
  '射击:机枪', '射击:步霰', '射击:冲锋枪',
  '投掷', '爆破', '炮术',
];

/** Common aliases for ranged skills (without "射击:" prefix) */
const RANGED_ALIASES = [
  '手枪', '弓', '弓箭', '弓术', '重武器', '火焰喷射器',
  '机枪', '步枪', '霰弹枪', '散弹枪', '步霰', '冲锋枪',
  '炮术', '火炮', '火器', '枪械',
];

/** Check if a skill name refers to a ranged weapon (cannot be dodged/countered) */
function isRangedSkill(name) {
  if (RANGED_COMBAT_SKILLS.includes(name)) return true;
  if (RANGED_ALIASES.includes(name)) return true;
  if (/^射击/.test(name)) return true;  // "射击:xxx" or bare "射击"
  return false;
}

/** Find the highest-valued melee combat skill on a character card.
 *  Returns { name, value } — fallback to 斗殴/25 if nothing found.
 */
function getBestMeleeSkill(ctx) {
  let bestSkill = '斗殴';
  let bestVal = 0;
  for (const ms of MELEE_COMBAT_SKILLS) {
    const sv = getAttr(ctx, ms);
    if (sv > bestVal) { bestVal = sv; bestSkill = ms; }
  }
  return { name: bestSkill, value: Math.max(bestVal, 25) };
}

/** Parse a dice expression into signed terms like ["1d6", "+2", "-1d4"].
 *  Simple match-based approach — no exec() loop, no g-flag issues.
 */
function parseDiceTerms(diceExpr) {
  if (!diceExpr) return [];
  // Match: optional sign, optional whitespace, then either NdS or a plain number
  const terms = diceExpr.match(/[+-]?\s*\d*d\d+|[+-]?\s*\d+/gi);
  return terms || [];
}

/** Calculate expected (average) damage. */
function avgDamage(diceExpr) {
  if (!diceExpr) return 0;
  let total = 0;
  const terms = parseDiceTerms(diceExpr);
  for (const term of terms) {
    const sign = term.trim()[0] === '-' ? -1 : 1;
    const clean = term.replace(/[+-]\s*/, '');
    const m = clean.match(/^(\d*)d(\d+)$/i);
    if (m) {
      const cnt = m[1] ? parseInt(m[1], 10) : 1;
      const sides = parseInt(m[2], 10);
      total += sign * cnt * (sides + 1) / 2;
    } else {
      total += sign * (parseInt(clean, 10) || 0);
    }
  }
  return total;
}

/** Calculate maximum possible damage. */
function maxDamage(diceExpr) {
  if (!diceExpr) return 0;
  let total = 0;
  const terms = parseDiceTerms(diceExpr);
  for (const term of terms) {
    const sign = term.trim()[0] === '-' ? -1 : 1;
    const clean = term.replace(/[+-]\s*/, '');
    const m = clean.match(/^(\d*)d(\d+)$/i);
    if (m) {
      const cnt = m[1] ? parseInt(m[1], 10) : 1;
      total += sign * cnt * parseInt(m[2], 10);
    } else {
      total += sign * (parseInt(clean, 10) || 0);
    }
  }
  return Math.max(0, total);
}

/** Roll damage normally */
function rollDmgNormal(ctx, diceExpr) {
  const val = rollDice(ctx, diceExpr);
  return { value: val, detail: `${diceExpr}=${val}` };
}

/** Roll damage with advantage (twice, take higher) */
function rollDmgAdv(ctx, diceExpr) {
  const r1 = rollDice(ctx, diceExpr);
  const r2 = rollDice(ctx, diceExpr);
  return { value: Math.max(r1, r2), detail: `优势(${diceExpr}=${r1}, ${r2}) → ${Math.max(r1, r2)}` };
}

/** Roll damage with disadvantage (twice, take lower) */
function rollDmgDisadv(ctx, diceExpr) {
  const r1 = rollDice(ctx, diceExpr);
  const r2 = rollDice(ctx, diceExpr);
  return { value: Math.min(r1, r2), detail: `劣势(${diceExpr}=${r1}, ${r2}) → ${Math.min(r1, r2)}` };
}

/** Get DB string from build value */
function dbFromBuild(build) {
  const table = { '-2': '-2', '-1': '-1', '0': '0', '1': '1d4', '2': '1d6', '3': '2d6', '4': '3d6', '5': '4d6' };
  return table[String(build)] || '0';
}

/** Resolve 'db' token in a dice expression against a db dice string.
 *  dbVal should be a dice expression like '1d4', '-1', '0', '2d6', etc.
 *  Handles positive/negative/zero db, uppercase DB, subtraction, and dangling operators.
 */
function resolveDb(diceExpr, dbVal) {
  if (!diceExpr || dbVal === null || dbVal === undefined) return diceExpr;
  const lower = diceExpr.toLowerCase();
  if (!lower.includes('db')) return diceExpr;

  if (dbVal === '0') {
    // Remove the db term entirely: "+db", "-db", or bare "db"
    let expr = diceExpr.replace(/[+-]?\s*\bdb\b/gi, '').replace(/^\+\s*/, '').trim();
    return expr || '0';
  } else if (dbVal.startsWith('-')) {
    // Negative flat value: "+db" -> "-1", "-db" -> "+1" (double negative)
    let expr = diceExpr.replace(/\+\s*\bdb\b/gi, dbVal);
    expr = expr.replace(/-\s*\bdb\b/gi, '+' + Math.abs(parseInt(dbVal)));
    // Handle bare "db" at start of expression
    expr = expr.replace(/^db\b/gi, dbVal);
    return expr;
  } else {
    // Positive dice like "1d4", "2d6"
    let expr = diceExpr.replace(/-\s*\bdb\b/gi, '-' + dbVal);
    expr = expr.replace(/\+\s*\bdb\b/gi, '+' + dbVal);
    // Handle bare "db" at start of expression
    expr = expr.replace(/^db\b/gi, dbVal);
    // Strip leading '+' for clean standalone
    expr = expr.replace(/^\+/, '');
    return expr;
  }
}

/** Check if a concatenated timing string contains a specific code.
 *  Timing format (spec): "1"=被动, "2"=主动作, "3"=附加动作, "4"=反应.
 *  Multiple timings are concatenated: e.g. "23" = 主动作+附加动作.
 */
function hasTiming(timingStr, code) {
  if (!timingStr) return false;
  return String(timingStr).indexOf(String(code)) !== -1;
}

/** Check if a concatenated 客体 string contains a specific target code.
 *  Format: same as timing — e.g. "14" = 自身(1)+敌方单体(4).
 */
function hasObject(objStr, code) {
  if (!objStr) return false;
  return String(objStr).indexOf(String(code)) !== -1;
}

/** Zone 客体 eligibility test, mirroring Python `_zone_includes`.
 *  Single-target codes act as a faction filter; '3' excludes self,
 *  '35'/'135' include everyone, 'R'/'RP' are not valid zone filters. */
function zoneIncludes(filterObj, uid, casterId, gid) {
  const codes = parseObjCodes(filterObj);
  if (codes.indexOf('R') >= 0 || codes.indexOf('RP') >= 0) return false;
  const isSelf = uid === casterId;
  const casterTeam = getCharFaction(gid, casterId) || 'Y';
  const uidTeam = getCharFaction(gid, uid) || 'Y';
  const isAlly = !isSelf && uidTeam === casterTeam;
  if (codes.indexOf('135') >= 0 || codes.indexOf('35') >= 0) return true;
  const anyOf = (list) => list.some(c => codes.indexOf(c) >= 0);
  if (isSelf) return anyOf(['1','12','13','14','15','124','125']);
  if (isAlly) return anyOf(['2','3','12','13','24','25','124','125']);
  return anyOf(['4','5','14','15','24','25','45','124','125']);
}

/** Determine if a context represents an NPC (has no character card attributes). */
function isNPCContext(ctx) {
  const keyAttrs = ['力量', '体质', '敏捷', '智力', '意志', '外貌', '教育', '体型', '幸运'];
  const aliasAttrs = ['hp', 'san', 'mp', 'str', 'con', 'dex', 'int', 'pow', 'app', 'siz', 'edu', 'luc'];
  let found = 0;
  for (const a of keyAttrs) {
    const vr = seal.vars.intGet(ctx, a);
    if (vr[1] && vr[0] > 0) found++;
  }
  for (const a of aliasAttrs) {
    const vr = seal.vars.intGet(ctx, a);
    if (vr[1] && vr[0] > 0) found++;
  }
  return found < 2;
}

// ============================================================
//  Combat HP temp store — defers HP changes until .unh
// ============================================================
function combatHPKey(groupId) { return `combat_hp_${groupId}`; }
function getCombatHP(groupId) {
  const raw = ext.storageGet(combatHPKey(groupId));
  if (!raw) return {};
  try { return JSON.parse(raw); } catch (e) { return {}; }
}
function setCombatHP(groupId, data) {
  ext.storageSet(combatHPKey(groupId), JSON.stringify(data));
}

/** Initialize combat HP for both parties if not already tracked.
 *  .st changes are synced via the onCommandReceived hook. */
function initCombatHP(groupId, atkUserId, atkCtx, defUserId, defCtx) {
  const hp = getCombatHP(groupId);
  if (hp[atkUserId] === undefined) {
    const v = seal.vars.intGet(atkCtx, '体力');
    hp[atkUserId] = v[1] ? v[0] : 10;
  }
  if (hp[defUserId] === undefined) {
    const v = seal.vars.intGet(defCtx, '体力');
    hp[defUserId] = v[1] ? v[0] : 10;
  }
  setCombatHP(groupId, hp);
}

/** Write combat HP back to character card on .unh */
function flushCombatHP(groupId, userId, ctx) {
  const hp = getCombatHP(groupId);
  if (hp[userId] !== undefined) {
    seal.vars.intSet(ctx, '体力', hp[userId]);
    delete hp[userId];
    setCombatHP(groupId, hp);
  }
}

// (getActiveBuffs is defined once below, combined with live zone views)

// ======== AUX helper functions ========

/** auxCode 1-4: net damage multiplier from 受到伤害± and 造成伤害±. */
function getBuffDmgMult(groupId, attackerId, defenderId) {
  let netPct = 0;
  const atkBuffs = getActiveBuffs(groupId, attackerId);
  for (const b of atkBuffs) {
    if (b.auxCode === 3) netPct += parseInt(b.auxVal || '0') || 0;  // 造成伤害百分比
  }
  const defBuffs = getActiveBuffs(groupId, defenderId);
  for (const b of defBuffs) {
    if (b.auxCode === 1) netPct += parseInt(b.auxVal || '0') || 0;  // 受到伤害百分比
  }
  return Math.max(0.01, 1.0 + netPct / 100.0);
}

/** auxCode 5-8: heal amount multiplier (hp回复± / mp回复±). */
function getBuffHealPct(groupId, userId, healType) {
  let netPct = 0;
  const buffs = getActiveBuffs(groupId, userId);
  for (const b of buffs) {
    if (healType === 'hp' && b.auxCode === 7) netPct += parseInt(b.auxVal || '0') || 0;  // hp回复百分比
    else if (healType === 'mp' && b.auxCode === 5) netPct += parseInt(b.auxVal || '0') || 0;  // mp回复百分比
  }
  return Math.max(0.01, 1.0 + netPct / 100.0);
}

/** auxCode 9: MP cost multiplier (sign on auxVal). */
function getBuffMpCostPct(groupId, userId) {
  let netPct = 0;
  const buffs = getActiveBuffs(groupId, userId);
  for (const b of buffs) {
    if (b.auxCode === 9) netPct += parseInt(b.auxVal || '0') || 0;  // 魔能消耗百分比
  }
  return Math.max(0.01, 1.0 + netPct / 100.0);
}

/** auxCode 11-12: lethality die advantage / disadvantage. */
function getBuffLethAdvDis(groupId, userId) {
  const buffs = getActiveBuffs(groupId, userId);
  const hasAdv = buffs.some(b => b.auxCode === 11);
  const hasDis = buffs.some(b => b.auxCode === 12);
  return { hasAdv, hasDis };
}

/** auxCode 13-14: damage dice advantage / disadvantage from buffs. */
function getBuffDmgDiceAdvDis(groupId, userId) {
  const buffs = getActiveBuffs(groupId, userId);
  const hasAdv = buffs.some(b => b.auxCode === 13);
  const hasDis = buffs.some(b => b.auxCode === 14);
  return { hasAdv, hasDis };
}

/** auxCode 21-22: returns {pctRatio, flat} for crit threshold adjustment. */
function getBuffCritAdjustment(groupId, userId) {
  let pct = 0, flat = 0;
  const buffs = getActiveBuffs(groupId, userId);
  for (const b of buffs) {
    if (b.auxCode === 21) pct += parseInt(b.auxVal || '0') || 0;
    else if (b.auxCode === 22) flat += parseInt(b.auxVal || '0') || 0;
  }
  return { pctRatio: pct / 100.0, flat };
}

/** auxCode 20: skill value multiplier (multiple buffs multiply). */
function getBuffSkillMult(groupId, userId) {
  let mult = 1.0;
  const buffs = getActiveBuffs(groupId, userId);
  for (const b of buffs) {
    if (b.auxCode === 20) mult *= parseFloat(b.auxVal || '1.0') || 1.0;
  }
  return mult;
}

/** auxCode 19: damage dice result multiplier (multiple buffs multiply). */
function getBuffDmgDiceMult(groupId, userId) {
  let mult = 1.0;
  const buffs = getActiveBuffs(groupId, userId);
  for (const b of buffs) {
    if (b.auxCode === 19) mult *= parseFloat(b.auxVal || '1.0') || 1.0;
  }
  return mult;
}

/** Get total active shield value for a user. Returns {total, effects[]}. */
function getActiveShields(groupId, userId) {
  const raw = ext.storageGet(`combat_effects_${groupId}`);
  if (!raw) return { total: 0, effects: [] };
  let effects;
  try { effects = JSON.parse(raw); } catch(e) { return { total: 0, effects: [] }; }
  const shields = effects.filter(eff =>
    eff.type === 'shield' &&
    eff.targetUserId === userId &&
    eff.remainingRounds !== 0
  );
  const total = shields.reduce((sum, s) => sum + (s.value || 0), 0);
  return { total, effects: shields };
}

/** Absorb damage with shields, reducing shield values first.
 *  Returns {remainingDamage, absorbedByShield, shieldMsgs[]}. */
function absorbDamageWithShield(groupId, userId, dmgValue) {
  if (dmgValue <= 0) return { remainingDamage: 0, absorbedByShield: 0, shieldMsgs: [] };
  const raw = ext.storageGet(`combat_effects_${groupId}`);
  if (!raw) return { remainingDamage: dmgValue, absorbedByShield: 0, shieldMsgs: [] };
  let effects;
  try { effects = JSON.parse(raw); } catch(e) { return { remainingDamage: dmgValue, absorbedByShield: 0, shieldMsgs: [] }; }
  let remaining = dmgValue;
  let absorbed = 0;
  let msgs = [];
  for (const eff of effects) {
    if (eff.type !== 'shield' || eff.targetUserId !== userId || eff.remainingRounds === 0) continue;
    if (remaining <= 0) break;
    const shieldVal = eff.value || 0;
    if (shieldVal <= 0) continue;
    const absorb = Math.min(remaining, shieldVal);
    remaining -= absorb;
    absorbed += absorb;
    eff.value -= absorb;
    if (eff.value <= 0) {
      eff.remainingRounds = 0;  // mark expired
      msgs.push(`护盾【${eff.spellName || ''}】被击破！`);
    } else {
      msgs.push(`护盾【${eff.spellName || ''}】吸收 ${absorb} 点伤害（剩余 ${eff.value}）`);
    }
  }
  ext.storageSet(`combat_effects_${groupId}`, JSON.stringify(effects));
  return { remainingDamage: remaining, absorbedByShield: absorbed, shieldMsgs: msgs };
}

/** Parse 'MOV+5' / '闪避-30' / '斗殴+10;敏捷-5' into [{name, delta}, ...]. */
function parseAttrMods(spec) {
  if (spec === undefined || spec === null) return [];
  const mods = [];
  for (const part of String(spec).split(/[;；,，/]/)) {
    const m = part.match(/^\s*([^\d+\-]+?)\s*([+-])\s*(\d+)\s*$/);
    if (m) mods.push({ name: m[1].trim(), delta: parseInt(m[3]) * (m[2] === '-' ? -1 : 1) });
  }
  return mods;
}

const MOV_ATTR_GROUP = ['MOV', '行动力', '移动力'];
function attrGroup(name) {
  return MOV_ATTR_GROUP.indexOf(name) >= 0 ? 'MOV' : name;
}

/** Sum named attribute modifiers from active buffs (MOV group unified).
 *  '技能加减值' only ever changes the attribute it names. */
function applyBuffAttrMod(groupId, userId, attrName) {
  const target = attrGroup(attrName);
  let total = 0;
  for (const b of getActiveBuffs(groupId, userId)) {
    for (const m of parseAttrMods(b.skillMod || '')) {
      if (attrGroup(m.name) === target) total += m.delta;
    }
  }
  return total;
}

/** Apply skill modifier from active buffs. Returns adjusted skill value.
 *  Named 技能加减值 only applies when skillName matches; AUX 15/20 stay broad. */
function applyBuffSkillMod(groupId, userId, baseSkillVal, skillName) {
  const buffs = getActiveBuffs(groupId, userId);
  let adjusted = baseSkillVal;
  for (const b of buffs) {
    // AUX 15: 伤害成功率加减 → numeric modifier to skill value
    if (b.auxCode === 15 && b.auxVal !== undefined && b.auxVal !== '') {
      const mod = parseInt(b.auxVal);
      if (!isNaN(mod)) adjusted += mod;
    }
  }
  if (skillName) adjusted += applyBuffAttrMod(groupId, userId, skillName);
  // 领域属性削减（临时、按属性名、敌我/范围过滤）
  if (skillName) adjusted += zoneAttrPenalty(groupId, userId, skillName);
  // AUX 20: skill value multiplier (applied after flat modifiers)
  const mult = getBuffSkillMult(groupId, userId);
  adjusted = Math.floor(adjusted * mult);
  return Math.max(1, adjusted);
}

/** Live zone attribute penalty for a named attribute group.
 *  Non-stackable zones keep the strongest penalty; stackable zones sum. */
function zoneAttrPenalty(gid, userId, attrName) {
  const target = attrGroup(attrName);
  let strongest = 0, stacked = 0;
  const effRaw = ext.storageGet(`combat_effects_${gid}`);
  if (!effRaw) return 0;
  let effects;
  try { effects = JSON.parse(effRaw); } catch(e) { return 0; }
  const initList = getInitiative(gid);
  const selfEntry = initList.find(e => e.userId === userId);
  const selfCoord = selfEntry ? selfEntry.coord : '';
  const selfPos = selfCoord ? parseCoord(selfCoord) : null;
  for (const eff of effects) {
    if (eff.type !== 'zone' || !eff.attributeDebuff) continue;
    const mods = parseAttrMods(eff.attributeDebuff).filter(m => attrGroup(m.name) === target && m.delta < 0);
    if (!mods.length) continue;
    const cp = parseCoord(zoneCenter(gid, eff));
    if (!cp || !selfPos) continue;
    if (Math.max(Math.abs(selfPos.col - cp.col), Math.abs(selfPos.row - cp.row)) > (eff.radius || 0)) continue;
    if (hasStatus(gid, userId, '隔离')) continue;
    if (!zoneIncludes(eff.filter === undefined ? 35 : eff.filter, userId, eff.sourceUserId, gid)) continue;
    for (const m of mods) {
      if (eff.stackable) stacked += Math.abs(m.delta);
      else strongest = Math.max(strongest, Math.abs(m.delta));
    }
  }
  return -(strongest + stacked);
}

/** Check HP thresholds and fire triggers. Called during tick-down.
 *  Returns array of trigger messages. */
function checkHpThresholds(groupId, initList) {
  const msgs = [];
  const effRaw = ext.storageGet(`combat_effects_${groupId}`);
  if (!effRaw) return msgs;
  let effects;
  try { effects = JSON.parse(effRaw); } catch(e) { return msgs; }

  for (const entry of initList) {
    const userId = entry.userId;
    const hpStore = getCombatHP(groupId);
    const curHP = hpStore[userId];
    if (curHP === undefined) continue;
    // Find max HP (stored in init entry or effects)
    const maxHP = entry.maxHp || entry.hp || curHP;
    if (maxHP <= 0) continue;
    const ratio = curHP / maxHP;

    // Check hpTrigger effects for this user
    for (const eff of effects) {
      if (eff.type !== 'hpTrigger' || eff.targetUserId !== userId) continue;
      if (eff.triggered) continue;
      const threshold = (eff.triggerRatio || 0.5);
      if (ratio <= threshold) {
        eff.triggered = true;
        msgs.push(`⚠️ 【${entry.name || userId}】生命值降至 ${Math.floor(ratio*100)}%（阈值${Math.floor(threshold*100)}%），触发【${eff.spellName || ''}】！`);
        if (eff.triggerSpellIndex) {
          msgs.push(`  → 自动释放技能${eff.triggerSpellIndex}`);
        }
      }
    }
  }
  if (msgs.length > 0) {
    ext.storageSet(`combat_effects_${groupId}`, JSON.stringify(effects));
  }
  return msgs;
}

// ============================================================
//  Damage value calculator — rolls dice, applies to combat HP store,
//  returns the numeric damage dealt (without building output text).
// ============================================================
function calcDamageValue(diceCtx, loserUserId, winnerUserId, groupId,
                         winnerRank, winnerRoll, dmgDice, pen, leth,
                         dmgAdv, dmgDis) {
  const dice = dmgDice || '1d4';
  const mx = maxDamage(dice);
  let dmgValue = 0;

  switch (winnerRank) {
    case 2: { const r = rollDmgAdv(diceCtx, dmgDice); dmgValue = r.value; break; }
    case 3: {
      if (pen) { const extra = rollDmgNormal(diceCtx, dmgDice); dmgValue = mx + extra.value; }
      else { dmgValue = mx; }
      break;
    }
    case 4: {
      if (winnerRoll === 1) { dmgValue = mx * 2; }
      else if (pen) { dmgValue = mx * 2; }
      else { const extra = rollDmgNormal(diceCtx, dmgDice); dmgValue = mx + extra.value; }
      break;
    }
    default: {
      if (dmgAdv) { const r = rollDmgAdv(diceCtx, dmgDice); dmgValue = r.value; }
      else if (dmgDis) { const r = rollDmgDisadv(diceCtx, dmgDice); dmgValue = r.value; }
      else { const r = rollDmgNormal(diceCtx, dmgDice); dmgValue = r.value; }
      break;
    }
  }

  // AUX 1-4,19: apply damage multipliers before shield
  dmgValue = Math.floor(dmgValue * getBuffDmgMult(groupId, winnerUserId, loserUserId) * getBuffDmgDiceMult(groupId, winnerUserId));

  // Apply to combat HP store — shields absorb first
  const hpStore = getCombatHP(groupId);
  let curHP = hpStore[loserUserId];
  if (curHP === undefined) curHP = 10;

  // Shield absorption
  const shieldResult = absorbDamageWithShield(groupId, loserUserId, dmgValue);
  let effectiveDmg = shieldResult.remainingDamage;

  const expDmg = avgDamage(dice);
  if (leth && expDmg > 6) {
    const lethDie = Math.max(2, curHP * 2);
    // AUX 11/12: lethality die adv/dis
    const lethAdvDis = getBuffLethAdvDis(groupId, winnerUserId);
    let lethRoll;
    if (lethAdvDis.hasAdv) {
      const r1 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      const r2 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      lethRoll = Math.max(r1, r2);
    } else if (lethAdvDis.hasDis) {
      const r1 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      const r2 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      lethRoll = Math.min(r1, r2);
    } else {
      lethRoll = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
    }
    const lethThreshold = Math.floor(expDmg);
    if (lethRoll <= lethThreshold) {
      curHP = 0;
    } else {
      curHP = Math.max(0, curHP - effectiveDmg);
    }
  } else {
    curHP = Math.max(0, curHP - effectiveDmg);
  }

  hpStore[loserUserId] = curHP;
  setCombatHP(groupId, hpStore);
  return dmgValue;
}

/** Same as calcDamageValue but also writes the new HP back to the loser's card.
 *  loserCtx must be the loser's own context (for seal.vars.intSet). */
function calcDamageAndSyncCard(loserCtx, diceCtx, loserUserId, winnerUserId, groupId,
                                winnerRank, winnerRoll, dmgDice, pen, leth, dmgAdv, dmgDis) {
  const dmg = calcDamageValue(diceCtx, loserUserId, winnerUserId, groupId,
    winnerRank, winnerRoll, dmgDice, pen, leth, dmgAdv, dmgDis);
  // Sync store→card so .st reads correct current HP
  const hpStore = getCombatHP(groupId);
  const curHP = hpStore[loserUserId];
  if (curHP !== undefined && loserCtx && loserCtx.player) {
    seal.vars.intSet(loserCtx, '体力', curHP);
  }
  return dmg;
}

// ============================================================
//  Unified damage resolution — uses combat HP store (with output text)
// ============================================================
function resolveDamage(diceCtx, loserUserId, winnerUserId, groupId,
                       winnerRank, winnerRoll, dmgDice, pen, leth, dmgAdv, dmgDis,
                       loserName, winnerName) {
  let out = '';
  let dmgValue = 0, dmgDetail = '';
  const dice = dmgDice || '1d4';
  const mx = maxDamage(dice);

  switch (winnerRank) {
    case 2: { const r = rollDmgAdv(diceCtx, dmgDice); dmgValue = r.value; dmgDetail = r.detail; break; }
    case 3: {
      if (pen) { const extra = rollDmgNormal(diceCtx, dmgDice); dmgValue = mx + extra.value; dmgDetail = `贯穿！满值${mx}+${dmgDice}=${extra.value} = ${dmgValue}`; }
      else { dmgValue = mx; dmgDetail = `${dmgDice}满值=${mx}`; }
      break;
    }
    case 4: {
      if (winnerRoll === 1) { dmgValue = mx * 2; dmgDetail = `大成功！${dmgDice}满值${mx}×2=${dmgValue}`; }
      else if (pen) { dmgValue = mx * 2; dmgDetail = `贯穿！${dmgDice}满值${mx}×2=${dmgValue}`; }
      else { const extra = rollDmgNormal(diceCtx, dmgDice); dmgValue = mx + extra.value; dmgDetail = `${dmgDice}满值${mx}+${extra.value} = ${dmgValue}`; }
      break;
    }
    default: {
      if (dmgAdv) { const r = rollDmgAdv(diceCtx, dmgDice); dmgValue = r.value; dmgDetail = r.detail; }
      else if (dmgDis) { const r = rollDmgDisadv(diceCtx, dmgDice); dmgValue = r.value; dmgDetail = r.detail; }
      else { const r = rollDmgNormal(diceCtx, dmgDice); dmgValue = r.value; dmgDetail = r.detail; }
      break;
    }
  }

  // AUX 1-4,19: apply damage multipliers
  dmgValue = Math.floor(dmgValue * getBuffDmgMult(groupId, winnerUserId, loserUserId) * getBuffDmgDiceMult(groupId, winnerUserId));

  out += `${loserName} 受到伤害为：\n`;
  out += `${dmgDetail} = ${dmgValue}\n`;

  // Read HP from combat store
  const hpStore = getCombatHP(groupId);
  let curHP = hpStore[loserUserId];
  if (curHP === undefined) curHP = 10;

  // Lethality check (no NPC restriction)
  const expDmg = avgDamage(dice);
  if (leth && expDmg > 6) {
    const lethDie = Math.max(2, curHP * 2);
    // AUX 11/12: lethality die adv/dis
    const lethAdvDis = getBuffLethAdvDis(groupId, winnerUserId);
    let lethRoll;
    if (lethAdvDis.hasAdv) {
      const r1 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      const r2 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      lethRoll = Math.max(r1, r2);
    } else if (lethAdvDis.hasDis) {
      const r1 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      const r2 = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
      lethRoll = Math.min(r1, r2);
    } else {
      lethRoll = parseInt(seal.format(diceCtx, `{1d${lethDie}}`), 10) || 0;
    }
    const lethThreshold = Math.floor(expDmg);
    out += `\n致死骰情况为：1d${lethDie} = ${lethRoll} `;
    if (lethRoll <= lethThreshold) {
      out += `<= ${lethThreshold}，成功，战斗结束\n`;
      curHP = 0;
    } else {
      out += `> ${lethThreshold}，失败，战斗继续\n`;
      curHP = Math.max(0, curHP - dmgValue);
    }
  } else {
    // Apply shield absorption before subtracting from HP
    const shieldResult = absorbDamageWithShield(groupId, loserUserId, dmgValue);
    if (shieldResult.shieldMsgs.length > 0) {
      out += shieldResult.shieldMsgs.map(m => `  ${m}`).join('\n') + '\n';
    }
    curHP = Math.max(0, curHP - shieldResult.remainingDamage);
  }

  // Write HP back to combat store
  hpStore[loserUserId] = curHP;
  setCombatHP(groupId, hpStore);

  // Display both parties' HP
  const winnerHP = hpStore[winnerUserId];
  out += `${loserName}的剩余生命值为：${curHP}\n`;
  if (winnerHP !== undefined) {
    out += `${winnerName}的当前生命值为：${winnerHP}\n`;
  }

  return out;
}

// ============================================================
//  .setab 2  — Python后端模式（兼容旧0/1输入）
// ============================================================
const cmdSetab = seal.ext.newCmdItemInfo();
cmdSetab.name = 'setab';
cmdSetab.help =
  '.setab 2 // Python后端模式（默认，需启动 battle_http_server.py）\n' +
  '本地模式0/1已停用；旧配置和旧指令会自动按模式2处理。';
cmdSetab.solve = (ctx, msg, cmdArgs) => {
  const val = cmdArgs.getArgN(1);
  switch (val) {
    case '0':
    case '1':
      // 兼容旧输入，但绝不重新启用已退役的本地引擎。
      seal.vars.intSet(ctx, '$gAutoBattleMode', 2);
      seal.replyToSender(ctx, msg,
        '本地战斗模式0/1已停用，已切换至Python后端模式（.setab 2）。\n' +
        '请启动 battle_http_server.py，使用 .btast 或 .btastartfullai 开始战斗。');
      break;
    case '2':
      seal.vars.intSet(ctx, '$gAutoBattleMode', 2);
      seal.replyToSender(ctx, msg,
        '已切换至【半自动战斗·Python后端模式】(.setab 2)\n' +
        '需确保 battle_http_server.py 已启动（端口8889）。\n' +
        '使用 .btastartfull2 开始PvP战斗，或 .btastartfullai <编号> 开始PvE战斗。');
      break;
    case '':
    case 'help': {
      const ret = seal.ext.newCmdExecuteResult(true);
      ret.showHelp = true;
      return ret;
    }
    default:
      seal.replyToSender(ctx, msg, '用法：.setab 2（Python后端，默认）。本地模式0/1已停用。');
  }
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .setrestim <0|1>  — 检定结果公布时机
// ============================================================
const cmdSetrestim = seal.ext.newCmdItemInfo();
cmdSetrestim.name = 'setrestim';
cmdSetrestim.help =
  '.setrestim 0 // 攻击时立即公布检定结果（默认）\n' +
  '.setrestim 1 // 反应动作后才一并公布双方检定结果';
cmdSetrestim.solve = (ctx, msg, cmdArgs) => {
  const val = cmdArgs.getArgN(1);
  switch (val) {
    case '0':
      seal.vars.intSet(ctx, '$gRestimMode', 0);
      ext.storageSet(`bta_restim_${ctx.player.userId}`, '0');
      seal.replyToSender(ctx, msg, '已切换：攻击时立即公布检定结果。');
      break;
    case '1':
      seal.vars.intSet(ctx, '$gRestimMode', 1);
      ext.storageSet(`bta_restim_${ctx.player.userId}`, '1');
      seal.replyToSender(ctx, msg, '已切换：反应动作后才一并公布双方检定结果。');
      break;
    default:
      seal.replyToSender(ctx, msg, '用法：.setrestim 0（立即公布） 或 .setrestim 1（延迟公布）');
  }
  return seal.ext.newCmdExecuteResult(true);
};

// 退役本地实现见 Git 历史；当前仅支持后端模式。
const cmdBtaEnd = seal.ext.newCmdItemInfo();
cmdBtaEnd.name = 'bta end';
cmdBtaEnd.help =
  '.btaend / .bta end // 同步最终HP/MP/SAN到绑定人物卡，再清理后端战斗\n' +
  '同步失败时保留战斗，修复后再次使用 .btaend 重试。';
cmdBtaEnd.solve = async (ctx, msg, cmdArgs) => {
  getAutoMode(ctx);
  const gid = getGid(ctx);
  if (!ext.storageGet(`pvp_battle_${gid}`)) return replyBackendBattleRequired(ctx, msg);
  await finalizeBackendBattle(gid, ctx, msg);
  return seal.ext.newCmdExecuteResult(true);
// 退役本地实现见 Git 历史；当前仅支持后端模式。
};

// 退役本地实现见 Git 历史；当前仅支持后端模式。
function makeBtaCmd(baseName) {
  const cmd = seal.ext.newCmdItemInfo();
  cmd.name = baseName;
  cmd.help =
    `.bta <技能> [伤害骰] [贯穿0/1] [致死0/1] [n#] @目标1 [/a/b/c] [@目标2 ...]\n` +
    `.bta asa 斗殴 ...  // 全局后缀模式（所有技能查找使用后缀a）\n` +
    `n# 表示攻击次数（如 3# = 连击3次），可放在任意位置\n` +
    `支持多目标：@某某1 /a @某某2 /b（每个目标独立获得反应提示）\n` +
    `近战技能 → 等待目标 .e 反应（一次反应应对全部攻击）；远程技能 → 直接结算\n` +
    `请先使用 .btast 或 .btastartfullai 开始Python后端战斗\n` +
    `.btab ...  // 奖励骰\n` +
    `.btap ...  // 惩罚骰\n` +
    `.btab2 ... // 2个奖励骰（以此类推）`;
  cmd.allowDelegate = true;  // mctx=@对象, ctx=自身
  cmd.solve = async (ctx, msg, cmdArgs) => {
    // --- Check for kp GM sub-commands first (no @target needed) ---
    const _cleanArgs_str = (cmdArgs.cleanArgs || '');
    console.log('UI:1002', `[DEBUG bta] makeBtaCmd('${baseName}') 入口 cleanArgs="${_cleanArgs_str}"`);
    if (handleKpCommand(ctx, msg, cmdArgs)) {
      console.log('UI:1002', `[DEBUG bta] KpCommand处理 sub=${_cleanArgs_str.split(/\\s+/)[0]}`);
      return seal.ext.newCmdExecuteResult(true);
    }

    // --- .setab 2 HTTP path: route attack through Python backend ---
    const _gid = getGid(ctx);
    const _autoMode = getAutoMode(ctx);
    const _battleId = ext.storageGet(`pvp_battle_${_gid}`);
    console.log('UI:1002', `[DEBUG bta] autoMode=${_autoMode} battleId=${_battleId}`);
    if (_autoMode >= 2 && _battleId) {
      const _proxyMctx = seal.getCtxProxyFirst(ctx, cmdArgs);
      const _actingPlayerId = (_proxyMctx && _proxyMctx.player && _proxyMctx.player.userId !== ctx.player.userId)
          ? _proxyMctx.player.userId : ctx.player.userId;
      let _targetId = '';
      // ── Full .bta arg parsing for .setab 2 (mirrors local path) ──
      const _cmdNameS2 = cmdArgs.command.toLowerCase();
      let _bpSuffixS2 = '';
      if (_cmdNameS2.startsWith('btab')) _bpSuffixS2 = 'b' + (_cmdNameS2.substring(4) || '');
      else if (_cmdNameS2.startsWith('btap')) _bpSuffixS2 = 'p' + (_cmdNameS2.substring(4) || '');

      let _argsS2 = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);

      // Extract count (n#) from any position
      let _countS2 = 1;
      _argsS2 = _argsS2.filter(a => {
        const m = a.match(/^(\d+)#$/);
        if (m) { _countS2 = Math.max(1, Math.min(99, parseInt(m[1]))); return false; }
        return true;
      });

      let _skillNameS2 = '', _skillValueS2 = null, _dmgDiceS2 = '', _penS2 = null, _lethS2 = null;
      let _aiS2 = 0;

      if (_argsS2.length >= 1) {
        const first = _argsS2[0];
        if (/^\d*d\d+/i.test(first)) {
          // First arg is damage dice pattern (e.g. "4d10") → use default best melee skill
          _dmgDiceS2 = normalizeDice(first);
          _aiS2 = 1;
        } else if (/^\d+$/.test(first)) {
          // Pure number → custom skill value (e.g. "70")
          _skillValueS2 = parseInt(first);
          _aiS2 = 1;
          // Next arg may be damage dice (e.g. "70 4d10")
          if (_aiS2 < _argsS2.length && /d/i.test(_argsS2[_aiS2])) {
            _dmgDiceS2 = normalizeDice(_argsS2[_aiS2]);
            _aiS2++;
          }
        } else {
          // Named skill (e.g. "斗殴", "斗殴a")
          const _sp = parseSkillValue(ctx, first);
          _skillNameS2 = _sp.name;
          if (_sp.isRaw) _skillValueS2 = _sp.value;
          else _skillValueS2 = null;  // null → Python uses character default
          _aiS2 = 1;
        }
      }

      // Parse optional: damage_dice, penetration (0/1), lethality (0/1)
      if (_aiS2 < _argsS2.length && !_dmgDiceS2) {
        let cand = _argsS2[_aiS2];
        if (/d/i.test(cand)) { _dmgDiceS2 = normalizeDice(cand); _aiS2++; }
        else if (/^\d+$/.test(cand)) { _dmgDiceS2 = cand; _aiS2++; }
      }
      if (_aiS2 < _argsS2.length && /^[01]$/.test(_argsS2[_aiS2])) { _penS2 = parseInt(_argsS2[_aiS2]); _aiS2++; }
      if (_aiS2 < _argsS2.length && /^[01]$/.test(_argsS2[_aiS2])) { _lethS2 = parseInt(_argsS2[_aiS2]); _aiS2++; }

      // Remaining args → target spec (e.g. "1" for target #1, "RP" for random)
      const _targetArgS2 = _argsS2.slice(_aiS2).join(' ');

      const _restimMode = ext.storageGet(`bta_restim_${_actingPlayerId}`) || '0';
      const _failedReaction = seal.ext.getIntConfig(ext, '失败攻击允许反应');
      pvpFetch(`/api/pvp/${_battleId}/action`, {
        player_id: _actingPlayerId,
        action: '.s0',
        target: _targetId,
        args: _targetArgS2,
        count: _countS2,
        skill_name: _skillNameS2,
        skill_value: _skillValueS2,
        damage_dice: _dmgDiceS2 || '',
        penetration: _penS2,
        lethality: _lethS2,
        bp_suffix: _bpSuffixS2,
        restim_mode: _restimMode,
        allow_failed_reaction: _failedReaction,
      }).then(async _result => {
        if (_result.error) {
          seal.replyToSender(ctx, msg, `[.setab 2] ${_result.message}`);
          return;
        }
        if (renderBattleResponse) await renderBattleResponse(_gid, _result, ctx, msg);
      });
      return seal.ext.newCmdExecuteResult(true);
    }

    return replyBackendBattleRequired(ctx, msg);
// 退役本地实现见 Git 历史；当前仅支持后端模式。
  };
  return cmd;
}

// ============================================================
//  .e / .eb / .ep  — 反应指令（闪避 / 格挡 / 反击）
//  Syntax: .e 闪避   OR   .e 格挡   OR   .e 反击 [skill] [dmg] [贯穿/非贯穿/gc/ngc] [致死]
//  Suffix: .e 闪避a / .e 格挡a / .e 反击a 斗殴a ...  (use character a's skills)
// ============================================================
function makeECmd(baseName) {
  const cmd = seal.ext.newCmdItemInfo();
  cmd.name = baseName;
  cmd.help =
    '.e 闪避 / .e d  // 闪避（成功等级稀释攻击方）\n' +
    '.e 闪避a / .e d a  // 使用后缀a的技能值进行闪避\n' +
    '.e 格挡 / .e block / .e b  // 用盾牌格挡攻击（需要可格挡能力）\n' +
    '.e 反击 [技能=最高近战技能] [伤害骰] [贯穿gc/ngc] [致死]  /  .e c [...]  // 反击\n' +
    '.e c 技能a ...  // 反击使用后缀a的技能和伤害值\n' +
    '.eb / .ep // 奖惩骰变体';
  cmd.allowDelegate = true;
  cmd.solve = async (ctx, msg, cmdArgs) => {
    // ctx = 自身(反应者)
    const defCtx = ctx;
    let gid = getGid(ctx);

    // --- .setab 2 HTTP path: route reaction through Python backend ---
    const _autoMode = getAutoMode(ctx);
    const _battleId = ext.storageGet(`pvp_battle_${gid}`);
    if (_autoMode >= 2 && _battleId) {
      const _eMctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
      const _eActingId = _eMctx.player ? _eMctx.player.userId : ctx.player.userId;
      const pendingRaw = ext.storageGet(`pvp_pending_${gid}`);
      // ── Parse args early (needed for both pending and non-pending paths) ──
      let args3 = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
      let reactCount3 = 1;
      args3 = args3.filter(a => {
        const m = a.match(/^(\d+)#$/);
        if (m) { reactCount3 = Math.max(1, Math.min(99, parseInt(m[1]))); return false; }
        return true;
      });
      if (args3.length < 1) {
        seal.replyToSender(ctx, msg, '[.setab 2] 请指定反应类型：\n.e 闪避 / .e d\n.e 反击 / .e c');
        return seal.ext.newCmdExecuteResult(true);
      }
      const reactType3 = args3[0].toLowerCase();
      if (reactType3 === 'stop' || reactType3 === '停止') {
        let stopSerial = args3[1] ? args3[1].toUpperCase() : '';
        if (!stopSerial) {
          const binding = ext.storageGet(`bta_bind_${gid}_${_eActingId}`);
          if (binding) { try { stopSerial = JSON.parse(binding).serial || ''; } catch (_) {} }
        }
        const result = await pvpFetch(`/api/pvp/${_battleId}/react`, { player_id: _eActingId, stop_auto: true, serial: stopSerial });
        if (!result.error) {
          if (stopSerial) ext.storageSet(`bta_react_count_${gid}_${stopSerial}`, '');
          else for (let i = 1; i <= 30; i++) {
            const raw = ext.storageGet(`bta_serial_${gid}_Y${i}`);
            if (raw) { try { if (JSON.parse(raw).includes(_eActingId)) ext.storageSet(`bta_react_count_${gid}_Y${i}`, ''); } catch (_) {} }
          }
        }
        seal.replyToSender(ctx, msg, result.message || '已停止自动反应');
        return seal.ext.newCmdExecuteResult(true);
      }
      const isDodge3 = reactType3 === '闪避' || reactType3 === 'd' || reactType3 === '闪' || reactType3 === 'dodge';
      const isBlock3 = reactType3 === '格挡' || reactType3 === 'block' || reactType3 === 'b' || reactType3 === '盾';
      const isCounter3 = reactType3 === '反击' || reactType3 === 'c' || reactType3 === 'counter' || reactType3 === '反';
      if (!isDodge3 && !isCounter3 && !isBlock3) {
        seal.replyToSender(ctx, msg, `[.setab 2] 未识别的反应类型 "${args3[0]}"，默认使用反击。`);
      }
      const choice3 = isDodge3 ? 'dodge' : isBlock3 ? 'block' : 'counter';

      if (!pendingRaw) {
        // ── 无待处理反应：仅设置自动反应偏好（非自身回合/战斗外也允许） ──
        if (reactCount3 <= 1) {
          seal.replyToSender(ctx, msg, '[.setab 2] 当前没有待处理的反应！\n（提示：使用 .e c 99# 或 .e d 99# 可预设自动反应方式）');
          return seal.ext.newCmdExecuteResult(true);
        }
        // Determine player's controlled serial
        let mySerial = null;
        const bindRaw2 = ext.storageGet(`bta_bind_${gid}_${_eActingId}`);
        if (bindRaw2) {
          try { const b2 = JSON.parse(bindRaw2); mySerial = b2.serial; } catch(_e) {}
        }
        if (!mySerial) {
          // Try reverse lookup: find any serial this player controls
          for (let _si = 1; _si <= 20; _si++) {
            const revRaw2 = ext.storageGet(`bta_serial_${gid}_Y${_si}`);
            if (revRaw2) {
              try { if (JSON.parse(revRaw2).includes(_eActingId)) { mySerial = `Y${_si}`; break; } } catch(_e) {}
            }
          }
        }
        if (!mySerial) {
          seal.replyToSender(ctx, msg, '[.setab 2] 未找到你绑定的角色。请先使用 .as <序号> 绑定角色再设置自动反应。');
          return seal.ext.newCmdExecuteResult(true);
        }
        // Store auto-react preference locally (reset count if type changed)
        const rctKeyLocal = `bta_react_count_${gid}_${mySerial}`;
        const rctTypeLocal = choice3;
        const oldRctLocal = ext.storageGet(rctKeyLocal);
        let oldTypeLocal = '';
        if (oldRctLocal) {
          try { const old = JSON.parse(oldRctLocal); oldTypeLocal = old.type || ''; } catch(_e) {}
        }
        // If type changed, reset counter for new type; otherwise keep remaining
        ext.storageSet(rctKeyLocal, JSON.stringify({ type: rctTypeLocal, remaining: reactCount3 }));
        // Send to Python backend
        const autoReactPayload = {
          player_id: _eActingId,
          choice: choice3,
          react_count: reactCount3,
          react_type: choice3,
          set_auto_only: true,
          serial: mySerial,
          auto_react_retry: seal.ext.getIntConfig(ext, '自动反应不适用时重试'),
        };
        try {
          const _arResult = await pvpFetch(`/api/pvp/${_battleId}/react`, autoReactPayload);
          if (_arResult.error) {
            seal.replyToSender(ctx, msg, `[.setab 2] ${_arResult.message}`);
          } else {
            const labLabel = isDodge3 ? '闪避' : isBlock3 ? '格挡' : '反击';
            seal.replyToSender(ctx, msg, `[.setab 2] 已为【${mySerial}】设定自动反应：${labLabel} ×${reactCount3}（非自身回合/战斗外预设）`);
          }
        } catch (e2) {
          seal.replyToSender(ctx, msg, `[.setab 2] 自动反应设置失败: ${e2.message || e2}`);
        }
        return seal.ext.newCmdExecuteResult(true);
      }
      let pending;
      try { pending = JSON.parse(pendingRaw); } catch (e) {
        seal.replyToSender(ctx, msg, '[.setab 2] 待处理反应数据损坏，无法做出反应。');
        ext.storageSet(`pvp_pending_${gid}`, '');
        return seal.ext.newCmdExecuteResult(true);
      }
      if (pending.defender_id && pending.defender_id !== _eActingId) {
        // In multi-PvP mode, the player may control the defender via .as binding.
        // Check if the player is bound to the defender's serial number.
        let canReact = false;
        if (pending.defender_serial) {
          // Check personal binding
          const bindRaw = ext.storageGet(`bta_bind_${gid}_${ctx.player.userId}`);
          if (bindRaw) {
            try {
              const bind = JSON.parse(bindRaw);
              if (bind.serial === pending.defender_serial) {
                canReact = true;
              }
            } catch(_e) {}
          }
          // Also check reverse mapping (shared control via multiple .as)
          if (!canReact) {
            const revRaw = ext.storageGet(`bta_serial_${gid}_${pending.defender_serial}`);
            if (revRaw) {
              try {
                const rev = JSON.parse(revRaw);
                if (rev.includes(ctx.player.userId)) {
                  canReact = true;
                }
              } catch(_e) {}
            }
          }
        } else {
          // No serial: summon or other entity — defer to server-side _player_controllers check
          canReact = true;
        }
        if (!canReact) {
          seal.replyToSender(ctx, msg, `[.setab 2] 该反应的目标是 ${pending.defender_name}，不是你！`);
          return seal.ext.newCmdExecuteResult(true);
        }
      }
      // Pending-specific: block availability check
      if (isBlock3 && pending.can_block === false) {
        seal.replyToSender(ctx, msg, '[.setab 2] 该角色不具备格挡能力（需要可格挡属性），无法使用格挡反应。');
        return seal.ext.newCmdExecuteResult(true);
      }
      // Store reaction count preference per serial for auto-reactions
      if (reactCount3 > 1) {
        const ser3 = pending.defender_serial || '';
        if (ser3) {
          const rctKey3 = `bta_react_count_${gid}_${ser3}`;
          const rctType3 = isDodge3 ? 'dodge' : isBlock3 ? 'block' : 'counter';
          // Check if switching reaction type — reset count if different
          const oldRctRaw3 = ext.storageGet(rctKey3);
          let oldType3 = '';
          if (oldRctRaw3) {
            try { const old3 = JSON.parse(oldRctRaw3); oldType3 = old3.type || ''; } catch(_e) {}
          }
          if (oldType3 && oldType3 !== rctType3) {
            // Type changed: reset counter for new type
            ext.storageSet(rctKey3, JSON.stringify({ type: rctType3, remaining: reactCount3 }));
          } else {
            ext.storageSet(rctKey3, JSON.stringify({ type: rctType3, remaining: reactCount3 - 1 }));
          }
        }
      }
      // Build auto-reaction payload for Python backend persistence
      const _reactPayload = {
        player_id: _eActingId,
        choice: choice3,
        bp_suffix: baseName.slice(1),
        auto_react_retry: seal.ext.getIntConfig(ext, '自动反应不适用时重试'),
      };
      if (reactCount3 > 1) {
        _reactPayload.react_count = reactCount3 - 1;
        _reactPayload.react_type = choice3;
      }
      pvpFetch(`/api/pvp/${_battleId}/react`, _reactPayload).then(async _result3 => {
        if (_result3.error) {
          seal.replyToSender(ctx, msg, `[.setab 2] ${_result3.message}`);
          return;
        }
        ext.storageSet(`pvp_pending_${gid}`, '');
        if (reactCount3 > 1) {
          const lab3 = isDodge3 ? '闪避' : isBlock3 ? '格挡' : '反击';
          _result3.output = (_result3.output || '') + `\n（自动反应已设定：${lab3} ×${reactCount3 - 1}）`;
        }
        await renderBattleResponse(gid, _result3, ctx, msg);
      });
      return seal.ext.newCmdExecuteResult(true);
    }

    // ── setab=2 模式但无活跃战斗：仍允许设置自动反应偏好（仅本地存储） ──
    if (_autoMode >= 2 && !_battleId) {
      let argsNB = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
      let reactCountNB = 1;
      argsNB = argsNB.filter(a => {
        const m = a.match(/^(\d+)#$/);
        if (m) { reactCountNB = Math.max(1, Math.min(99, parseInt(m[1]))); return false; }
        return true;
      });
      if (argsNB.length < 1 || reactCountNB <= 1) {
        seal.replyToSender(ctx, msg, '[.setab 2] 当前无活跃战斗，无需反应。\n（提示：使用 .e c 99# 或 .e d 99# 可预设自动反应方式）');
        return seal.ext.newCmdExecuteResult(true);
      }
      const reactTypeNB = argsNB[0].toLowerCase();
      const isDodgeNB = reactTypeNB === '闪避' || reactTypeNB === 'd' || reactTypeNB === '闪' || reactTypeNB === 'dodge';
      const isBlockNB = reactTypeNB === '格挡' || reactTypeNB === 'block' || reactTypeNB === 'b' || reactTypeNB === '盾';
      const isCounterNB = reactTypeNB === '反击' || reactTypeNB === 'c' || reactTypeNB === 'counter' || reactTypeNB === '反';
      const choiceNB = isDodgeNB ? 'dodge' : isBlockNB ? 'block' : 'counter';
      // Determine player's controlled serial
      let mySerialNB = null;
      const bindRawNB = ext.storageGet(`bta_bind_${gid}_${ctx.player.userId}`);
      if (bindRawNB) {
        try { const bNB = JSON.parse(bindRawNB); mySerialNB = bNB.serial; } catch(_e) {}
      }
      if (!mySerialNB) {
        seal.replyToSender(ctx, msg, '[.setab 2] 未找到你绑定的角色。请先使用 .as <序号> 绑定角色再设置自动反应。');
        return seal.ext.newCmdExecuteResult(true);
      }
      // Store locally — will be applied when a battle is created
      const rctKeyNB = `bta_react_count_${gid}_${mySerialNB}`;
      ext.storageSet(rctKeyNB, JSON.stringify({ type: choiceNB, remaining: reactCountNB }));
      const labNB = isDodgeNB ? '闪避' : isBlockNB ? '格挡' : '反击';
      seal.replyToSender(ctx, msg, `[.setab 2] 已为【${mySerialNB}】预设自动反应：${labNB} ×${reactCountNB}（战斗外预存，进入战斗后生效）`);
      return seal.ext.newCmdExecuteResult(true);
    }

    return replyBackendBattleRequired(ctx, msg);
// 退役本地实现见 Git 历史；当前仅支持后端模式。
  };
  return cmd;
}

// ============================================================
//  .hs  — 魔法少女变身
//  变身后所有战斗类技能（近战+射击+投掷+爆破+炮术）只要
//  人物卡属性表中存在，均 +20。
// ============================================================
const cmdHs = seal.ext.newCmdItemInfo();
cmdHs.name = 'hs';
cmdHs.help =
  '.hs // 魔法少女变身（自动 .btastart）\n' +
  'HP ×(5+level)  MP ×(2+0.5×level)  APP+60(上限80)\n' +
  '全部战斗类技能（只要属性表有值）+20  体格+1  行动力+3\n' +
  '变身同时自动开启战斗同步（等同于 .btastart）';
cmdHs.allowDelegate = true;
cmdHs.solve = (ctx, msg, cmdArgs) => {
  const mctx = seal.getCtxProxyFirst(ctx, cmdArgs);

  const alreadyV = seal.vars.intGet(mctx, '$gHsTransformed');
  if (alreadyV[1] && alreadyV[0]) {
    seal.replyToSender(ctx, msg, '已经处于变身状态！请先 .unh 解除变身。');
    return seal.ext.newCmdExecuteResult(true);
  }

  const lvV = seal.vars.intGet(mctx, '等级');
  const level = (lvV[1] && lvV[0]) ? lvV[0] : 1;

  const origHP  = getAttr(mctx, '体力上限') || getAttr(mctx, 'hp') || 10;
  const origMP  = getAttr(mctx, '魔力上限') || getAttr(mctx, '魔力') || getAttr(mctx, 'mp') || 10;
  const origAPP = getAttr(mctx, '外貌') || getAttr(mctx, 'app') || 50;
  const origDodge    = getAttr(mctx, '闪避', 25);
  const origBuild = getAttr(mctx, '体格', 0);
  const origMOV   = getAttr(mctx, '行动力') || getAttr(mctx, 'mov', 8);
  const origSAN   = getAttr(mctx, '理智') || getAttr(mctx, 'san', 50);
  const origCON   = getAttr(mctx, '体质') || getAttr(mctx, 'con', 50);
  const origSIZ   = getAttr(mctx, '体型') || getAttr(mctx, 'siz', 50);
  const origCM    = getAttr(mctx, 'cm') || getAttr(mctx, '克苏鲁神话', 0);

  const curHP = getAttr(mctx, '体力', origHP);
  const curMP = getAttr(mctx, '魔力', origMP);

  // Collect original values for ALL combat skills that exist on the character card
  const origCombatSkills = {};
  const boostedSkills = [];   // for display
  for (const s of ALL_COMBAT_SKILLS) {
    const v = seal.vars.intGet(mctx, s);
    if (v[1]) {
      origCombatSkills[s] = v[0];
      const newVal = v[0] + 20;
      if (newVal !== v[0]) boostedSkills.push({ name: s, orig: v[0], now: newVal });
    }
  }

  // Also save orig dodge separately (not in ALL_COMBAT_SKILLS)
  // 闪避 is handled separately

  const key = `hs_orig_${mctx.player.userId}`;
  ext.storageSet(key, JSON.stringify({
    hpMax: origHP, mpMax: origMP, app: origAPP,
    dodge: origDodge,
    build: origBuild, mov: origMOV, san: origSAN, con: origCON,
    siz: origSIZ, cm: origCM,
    curHP: curHP, curMP: curMP, level: level,
    combatSkills: origCombatSkills
  }));

  const newHPmax = Math.floor(origHP * (5 + level));
  const newMPmax = Math.floor(origMP * (2 + 0.5 * level));
  const newAPP = Math.min(origAPP + 60, 80);
  const newDodge = Math.min(origDodge + 20, 80);
  const newBuild = origBuild + 1;
  const newMOV   = origMOV + 3;
  const newDB = dbFromBuild(newBuild);

  seal.vars.intSet(mctx, '体力上限', newHPmax);
  seal.vars.intSet(mctx, '体力', newHPmax);
  seal.vars.intSet(mctx, '魔力上限', newMPmax);
  seal.vars.intSet(mctx, '魔力', newMPmax);
  seal.vars.intSet(mctx, '外貌', newAPP);
  seal.vars.intSet(mctx, '闪避', newDodge);
  seal.vars.intSet(mctx, '体格', newBuild);
  seal.vars.intSet(mctx, '行动力', newMOV);
  seal.vars.intSet(mctx, '$gHsTransformed', 1);
  ext.storageSet(`hs_transformed_${mctx.player.userId}`, '1');
  seal.vars.intSet(mctx, '$gHsSpellCount', 0);
  seal.vars.intSet(mctx, '$gHsCombatFlag', 0);

  // Apply +20 (max 80) to ALL combat skills that exist in attr table
  for (const b of boostedSkills) {
    seal.vars.intSet(mctx, b.name, b.now);
  }

  // Auto .btastart: mark combat active, init combat HP
  seal.vars.intSet(mctx, '$gCombatActive', 1);
  const hsGid = mctx.group ? mctx.group.groupId : 'private';
  initCombatHP(hsGid, mctx.player.userId, mctx, mctx.player.userId, mctx);

  const pn = seal.format(mctx, '{$t玩家}');
  let out = `${pn} 进行了魔法少女变身！\n\n`;
  out += `HP : ${origHP} → ${newHPmax}  (×${(5+level)})\n`;
  out += `MP : ${origMP} → ${newMPmax}  (×${(2+0.5*level).toFixed(1)})\n`;
  out += `APP: ${origAPP} → ${newAPP}  (+60, max80)\n`;
  out += `闪避: ${origDodge} → ${newDodge}  (+20, max80)\n`;
  out += `体格: ${origBuild} → ${newBuild}  (+1, DB→${newDB})\n`;
  out += `行动力: ${origMOV} → ${newMOV}  (+3)\n`;
  out += `\n（战斗同步已自动开启，.st 修改属性将实时生效）\n`;
  if (boostedSkills.length > 0) {
    out += `\n【战斗技能】（+20）:\n`;
    // Split into lines: ~6 skills per line for readability
    const names = boostedSkills.map(b => `${b.name}: ${b.orig}→${b.now}`);
    for (let i = 0; i < names.length; i += 4) {
      out += names.slice(i, i + 4).join('  ') + '\n';
    }
  }
  seal.replyToSender(ctx, msg, out);
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .unh  — 解除人物卡变身（独立人物卡工具）
// ============================================================
const cmdUnh = seal.ext.newCmdItemInfo();
cmdUnh.name = 'unh';
cmdUnh.help =
  '.unh // 解除魔法少女变身\n' +
  '恢复原始属性。根据SAN等级触发不同SC与CON检定。';
cmdUnh.allowDelegate = true;
cmdUnh.solve = (ctx, msg, cmdArgs) => {
  const mctx = seal.getCtxProxyFirst(ctx, cmdArgs);

  const alreadyV = seal.vars.intGet(mctx, '$gHsTransformed');
  if (!alreadyV[1] || !alreadyV[0]) {
    seal.replyToSender(ctx, msg, '当前未处于变身状态！');
    return seal.ext.newCmdExecuteResult(true);
  }

  const key = `hs_orig_${mctx.player.userId}`;
  const raw = ext.storageGet(key);
  if (!raw) {
    seal.replyToSender(ctx, msg, '未找到变身前的数据记录，将仅清除变身标记。');
    seal.vars.intSet(mctx, '$gHsTransformed', 0);
  ext.storageSet(`hs_transformed_${mctx.player.userId}`, '0');
    return seal.ext.newCmdExecuteResult(true);
  }

  let orig;
  try { orig = JSON.parse(raw); } catch (e) {
    seal.replyToSender(ctx, msg, '变身数据损坏。');
    seal.vars.intSet(mctx, '$gHsTransformed', 0);
  ext.storageSet(`hs_transformed_${mctx.player.userId}`, '0');
    return seal.ext.newCmdExecuteResult(true);
  }

  const curMPV = seal.vars.intGet(mctx, '魔力');
  const curMP = curMPV[1] ? curMPV[0] : orig.mpMax;

  // Prefer combat HP (战斗内HP) over card HP for post-transform calculation
  const gid = mctx.group ? mctx.group.groupId : 'private';
  const combatHP = getCombatHP(gid);
  const combatCurHP = combatHP[mctx.player.userId];
  const cardHPV = seal.vars.intGet(mctx, '体力');
  let curHP;
  if (combatCurHP !== undefined) {
    curHP = combatCurHP;
  } else {
    curHP = cardHPV[1] ? cardHPV[0] : orig.hpMax;
  }

  const restoredHP = Math.min(Math.ceil(curHP / (orig.level + 5)) + 2, orig.hpMax);
  const restoredMP = Math.min(curMP, orig.mpMax);

  // SC & CON check with full SAN tiers
  const spellCountV = seal.vars.intGet(mctx, '$gHsSpellCount');
  const combatFlagV = seal.vars.intGet(mctx, '$gHsCombatFlag');
  const spellCount = spellCountV[1] ? spellCountV[0] : 0;
  const combatFlag = combatFlagV[1] ? combatFlagV[0] : 0;
  let scOut = '';

  if ((spellCount > 2) || (combatFlag > 0)) {
    const curSAN = getAttr(mctx, '理智') || orig.san || 50;
    const curCON = getAttr(mctx, '体质') || orig.con || 50;
    const curCM  = getAttr(mctx, 'cm') || getAttr(mctx, '克苏鲁神话') || orig.cm || 0;

    let scSuccessExpr, scFailExpr, conFailExpr, conSuccessExpr;
    let halveLosses = false;

    if (curSAN < (curCM || 0) && curCM > 0) halveLosses = true;

    if (curSAN < 20) {
      scSuccessExpr = '1d3'; scFailExpr = '1d8';
      conFailExpr = '1d6'; conSuccessExpr = '1d3';
    } else if (curSAN < 30) {
      scSuccessExpr = '1'; scFailExpr = '1d6';
      conFailExpr = '1d3+1'; conSuccessExpr = '0';
    } else {
      scSuccessExpr = '0'; scFailExpr = '1d5';
      conFailExpr = '1d3'; conSuccessExpr = '0';
    }

    const sanCheck = rollDice(mctx, '1d100');
    if (sanCheck > curSAN) {
      let sanLoss = rollDice(mctx, scFailExpr);
      if (halveLosses) sanLoss = Math.floor(sanLoss / 2);
      seal.vars.intSet(mctx, '理智', Math.max(0, curSAN - sanLoss));
      scOut += `\nSC检定：D100=${sanCheck}/${curSAN} 失败，扣除理智 ${sanLoss} 点（${curSAN}→${Math.max(0, curSAN - sanLoss)}）。`;
    } else {
      let sanLoss = rollDice(mctx, scSuccessExpr);
      if (halveLosses) sanLoss = Math.floor(sanLoss / 2);
      if (sanLoss > 0) {
        seal.vars.intSet(mctx, '理智', Math.max(0, curSAN - sanLoss));
        scOut += `\nSC检定：D100=${sanCheck}/${curSAN} 成功，仍扣除理智 ${sanLoss} 点（${curSAN}→${Math.max(0, curSAN - sanLoss)}）。`;
      } else {
        scOut += `\nSC检定：D100=${sanCheck}/${curSAN} 成功，无需扣除理智。`;
      }
    }

    const conCheck = rollDice(mctx, '1d100');
    if (conCheck > curCON) {
      let conLoss = rollDice(mctx, conFailExpr);
      if (halveLosses) conLoss = Math.floor(conLoss / 2);
      const newCON = Math.max(0, curCON - conLoss);
      seal.vars.intSet(mctx, '体质', newCON);
      scOut += `\n体质检定：D100=${conCheck}/${curCON} 失败，永久减少体质${conLoss}点（${curCON}→${newCON}）。`;

      const curSIZ = getAttr(mctx, '体型') || orig.siz || 50;
      const newHPMax = Math.floor((newCON + curSIZ) / 10);
      seal.vars.intSet(mctx, '体力上限', newHPMax);
      const curHpAfter = seal.vars.intGet(mctx, '体力');
      if (curHpAfter[1] && curHpAfter[0] > newHPMax) {
        seal.vars.intSet(mctx, '体力', newHPMax);
        scOut += `\n最大生命值重算：(CON${newCON}+SIZ${curSIZ})/10=${newHPMax}。`;
      }
    } else {
      let conLoss = rollDice(mctx, conSuccessExpr);
      if (halveLosses) conLoss = Math.floor(conLoss / 2);
      if (conLoss > 0) {
        const newCON = Math.max(0, curCON - conLoss);
        seal.vars.intSet(mctx, '体质', newCON);
        scOut += `\n体质检定：D100=${conCheck}/${curCON} 成功，仍扣除体质${conLoss}点（${curCON}→${newCON}）。`;
        const curSIZ = getAttr(mctx, '体型') || orig.siz || 50;
        const newHPMax = Math.floor((newCON + curSIZ) / 10);
        seal.vars.intSet(mctx, '体力上限', newHPMax);
        const curHpAfter = seal.vars.intGet(mctx, '体力');
        if (curHpAfter[1] && curHpAfter[0] > newHPMax) {
          seal.vars.intSet(mctx, '体力', newHPMax);
          scOut += `\n最大生命值重算：(CON${newCON}+SIZ${curSIZ})/10=${newHPMax}。`;
        }
      } else {
        scOut += `\n体质检定：D100=${conCheck}/${curCON} 成功。`;
      }
    }
  }

  // Flush combat HP back to character card + auto .bta end
  flushCombatHP(gid, mctx.player.userId, mctx);
  // Auto .bta end: clear all pending attacks & combat flag
  const targetsKey = `pending_targets_${gid}`;
  const targetsRaw = ext.storageGet(targetsKey);
  if (targetsRaw) {
    try {
      const tids = JSON.parse(targetsRaw);
      for (const tid of tids) {
        ext.storageSet(`pending_atk_${gid}_${tid}`, '');
      }
    } catch (e) {}
    ext.storageSet(targetsKey, '');
  }
  ext.storageSet(`pending_atk_${gid}`, '');  // old-format key
  seal.vars.intSet(mctx, '$gCombatActive', 0);

  // --- Level-up tracking (升级与熟练度) ---
//   // .setab 0 mode: skip auto growth calculation per spec (section 壹: "此模式下成长不自动结算")
//   const autoModeV = seal.vars.intGet(mctx, '$gAutoBattleMode');
//   const autoMode = autoModeV[1] ? autoModeV[0] : 1;
//   if (autoMode === 0) {
//     scOut += '\n（.setab 0 模式：成长不自动结算）';
//   } else if ((spellCount > 2) || (combatFlag > 0)) {
  if ((spellCount > 2) || (combatFlag > 0)) {
    let transCountV = seal.vars.intGet(mctx, '$gHsValidTransformCount');
    let transCount = (transCountV[1] ? transCountV[0] : 0) + 1;
    seal.vars.intSet(mctx, '$gHsValidTransformCount', transCount);

    // Level-up nodes: 1, 3, 6, 10, 15, 21, 28... (triangular T_n? Actually spec: 1,3,6,10,15,...)
    const levelUpNodes = new Set([1, 3, 6, 10, 15, 21, 28, 36, 45, 55]);
    if (levelUpNodes.has(transCount)) {
      const curLevelV = seal.vars.intGet(mctx, '等级');
      const newLevel = (curLevelV[1] ? curLevelV[0] : 1) + 1;
      seal.vars.intSet(mctx, '等级', newLevel);
      scOut += `\n\n✨ 升级！当前等级: ${newLevel}（第 ${transCount} 次有效变身）`;

      // Deep magic at levels 4,8,12...
      if (newLevel >= 4 && newLevel % 4 === 0) {
        scOut += `\n🔮 可解锁一个【深层魔法】（需kp确认）`;
      }
      // Shallow magic at levels 2,6,10...
      if (newLevel >= 2 && newLevel % 4 === 2) {
        scOut += `\n✨ 可解锁一个【浅层魔法】（需kp确认）`;
      }
      // Any level-up: pick one spell to gain +30 proficiency
      scOut += `\n📈 可选择一个已掌握魔法 +30 熟练度（请使用 .st 手动修改）`;
    }

    // Per-combat spell proficiency: each spell used gets +1d20
    const spellCountV2 = seal.vars.intGet(mctx, '$gHsSpellCount');
    if (spellCountV2[1] && spellCountV2[0] > 0) {
      const profGain = parseInt(seal.format(mctx, '{1d20}'), 10) || 10;
      scOut += `\n📊 本场战斗法术使用 ${spellCountV2[0]} 次，基础熟练度 +${profGain}（请手动分配到具体法术）`;
    }
  }

  // Restore original attributes
  seal.vars.intSet(mctx, '体力上限', orig.hpMax);
  seal.vars.intSet(mctx, '体力', restoredHP);
  seal.vars.intSet(mctx, '魔力上限', orig.mpMax);
  seal.vars.intSet(mctx, '魔力', restoredMP);
  seal.vars.intSet(mctx, '外貌', orig.app);
  seal.vars.intSet(mctx, '闪避', orig.dodge);
  seal.vars.intSet(mctx, '体格', orig.build);
  seal.vars.intSet(mctx, '行动力', orig.mov);
  seal.vars.intSet(mctx, '$gHsTransformed', 0);
  ext.storageSet(`hs_transformed_${mctx.player.userId}`, '0');
  seal.vars.intSet(mctx, '$gHsSpellCount', 0);
  seal.vars.intSet(mctx, '$gHsCombatFlag', 0);

  // Restore ALL combat skills to their original values
  if (orig.combatSkills) {
    for (const s of ALL_COMBAT_SKILLS) {
      if (orig.combatSkills[s] !== undefined) {
        seal.vars.intSet(mctx, s, orig.combatSkills[s]);
      }
    }
  } else {
    // Backward compatibility: old storage format
    if (orig.brawl !== undefined) seal.vars.intSet(mctx, '斗殴', orig.brawl);
    if (orig.firearms !== undefined) seal.vars.intSet(mctx, '射击', orig.firearms);
  }

  ext.storageSet(key, '');

  const pn = seal.format(mctx, '{$t玩家}');
  let unhsOut = `${pn} 解除了魔法少女变身！\n\n` +
    `HP: ${curHP} → ${restoredHP}\n` +
    `MP: ${curMP} → ${restoredMP}\n` +
    `属性已恢复至变身前状态。` + scOut;
  seal.replyToSender(ctx, msg, unhsOut);
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .stsave  — 保存角色属性到 ncbridge BTA 分组
//  将当前角色卡的全部法术/属性数据序列化为 JSON 存储于 ext.storageSet，
//  供 logutil 后端通过 API 同步到 napcat bridge 的 battleauto 类别。
// ============================================================
const cmdStsave = seal.ext.newCmdItemInfo();
cmdStsave.name = 'stsave';
cmdStsave.help =
  '.stsave // 保存当前角色属性到 BTA 分组（供跨群使用）\n' +
  '保存内容：属性、技能、法术、魔法少女序号、升级数据\n' +
  '数据存储在 ext.storageSet 中，可通过 /api/bridge_save 同步到 ncbridge';
cmdStsave.allowDelegate = true;
cmdStsave.solve = (ctx, msg, cmdArgs) => {
  const mctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
  const uid = mctx.player.userId;
  const pn = seal.format(mctx, '{$t玩家}');

  // Collect all character data
  const data = { userId: uid, name: pn, savedAt: new Date().toISOString() };

  // Base attributes
  const baseAttrs = ['力量','体型','体质','敏捷','外貌','教育','智力','意志','幸运',
                     '体力','体力上限','魔力','魔力上限','理智','行动力','体格','等级',
                     '魔法少女序号','额外行动数','cm','克苏鲁神话'];
  data.attrs = {};
  for (const a of baseAttrs) {
    const v = seal.vars.intGet(mctx, a);
    if (v[1]) data.attrs[a] = v[0];
  }

  // String attributes
  const strAttrs = ['伤害值','伤害值a','伤害值b'];
  data.strAttrs = {};
  for (const a of strAttrs) {
    const v = seal.vars.strGet(mctx, a);
    if (v[1]) data.strAttrs[a] = v[0];
  }

  // Combat skills
  data.skills = {};
  for (const s of ALL_COMBAT_SKILLS) {
    const v = seal.vars.intGet(mctx, s);
    if (v[1]) data.skills[s] = v[0];
  }
  // Also 闪避
  const dv = seal.vars.intGet(mctx, '闪避');
  if (dv[1]) data.skills['闪避'] = dv[0];

  // Spells (scan for 技能一 through 技能N keys)
  data.spells = {};
  for (let i = 1; i <= 20; i++) {
    const prefix = `技能${['零','一','二','三','四','五','六','七','八','九','十',
      '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十'][i]}`;
    const spellData = {};
    let foundAny = false;
    // Try a few common keys
    const spellKeys = ['名称','级别','类别','时机','消耗mp','消耗san','熟练度','里程碑','简介'];
    for (const sk of spellKeys) {
      const sv = seal.vars.strGet(mctx, `${prefix}${sk}`);
      if (sv[1]) { spellData[sk] = sv[0]; foundAny = true; }
    }
    // Also scan int keys (categories a-f)
    const catLetters = ['a','b','c','d','e','f'];
    const catIntSuffixes = ['客体','作用半径','可调节性','成功率','成功率奖惩骰',
      '可反应性','可贯穿性','致死值','致死值优劣','附加效果时长','持续回合',
      '引发目标法术','引发延迟回合','制造个数','制造花费回合数','领域中心跟随','触发HP比例'];
    for (const letter of catLetters) {
      for (const suffix of catIntSuffixes) {
        const ik = '类别' + letter + suffix;
        const iv = seal.vars.intGet(mctx, prefix + ik);
        if (iv[1]) { spellData[ik] = iv[0]; foundAny = true; }
      }
    }
    // Scan category string keys (damage dice, shield values, heal amounts, etc.)
    const catStrSuffixes = ['伤害骰','附加效果','护盾值','回复hp','回复san','回复mp',
      '技能加减值','其他辅助效果a','辅助效果值a','召唤个数','召唤物模板','制造物模板',
      '每回合伤害骰','吸血比例','属性削减'];
    for (const letter of catLetters) {
      for (const suffix of catStrSuffixes) {
        const sk = '类别' + letter + suffix;
        const sv = seal.vars.strGet(mctx, prefix + sk);
        if (sv[1]) { spellData[sk] = sv[0]; foundAny = true; }
      }
    }
    // Also read 默认延续性 as int
    const persistV = seal.vars.intGet(mctx, `${prefix}默认延续性`);
    if (persistV[1]) { spellData['默认延续性'] = persistV[0]; foundAny = true; }

    if (foundAny) data.spells[i] = spellData;
  }

  // Scan craft templates (制造物模板)
  data.craftTemplates = {};
  for (let i = 1; i <= 10; i++) {
    const tmplPrefix = `制造物模板${CN_NUMS[i] || i}`;
    const nameV = seal.vars.strGet(mctx, `${tmplPrefix}名称`);
    const bareV = i === 1 ? seal.vars.strGet(mctx, '制造物模板') : [false, ''];
    if (!nameV[1] && !bareV[1]) continue;
    const tmpl = { name: nameV[1] ? nameV[0] : (bareV[1] ? bareV[0] : '') };
    const baseKeys = ['HP','MP','SAN','STR','CON','SIZ','DEX','APP','INT','POW','EDU'];
    for (const k of baseKeys) {
      const v = seal.vars.intGet(mctx, `${tmplPrefix}${k}`);
      if (v[1]) tmpl[k] = v[0];
    }
    tmpl.skills = [];
    for (let si = 1; si <= 3; si++) {
      const skV = seal.vars.strGet(mctx, `${tmplPrefix}技能${si}`);
      if (skV[1]) tmpl.skills.push(skV[0]);
    }
    data.craftTemplates[i] = tmpl;
  }

  // Scan summon templates (召唤物模板)
  data.summonTemplates = {};
  for (let i = 1; i <= 10; i++) {
    const tmplPrefix2 = `召唤物模板${CN_NUMS[i] || i}`;
    const nameV2 = seal.vars.strGet(mctx, `${tmplPrefix2}名称`);
    if (!nameV2[1] && i > 1) continue;
    const tmpl2 = { name: nameV2[1] ? nameV2[0] : (i === 1 ? (seal.vars.strGet(mctx, '召唤物模板')[1] ? seal.vars.strGet(mctx, '召唤物模板')[0] : '') : '') };
    if (!tmpl2.name) continue;
    const sumKeys = ['HP','MP','SAN','STR','CON','SIZ','DEX','APP','INT','POW','EDU','闪避','MOV','行动次数','可反击','可反应'];
    for (const k of sumKeys) {
      const v = seal.vars.intGet(mctx, `${tmplPrefix2}${k}`);
      if (v[1]) tmpl2[k] = v[0];
    }
    tmpl2.skills = [];
    for (let si = 1; si <= 3; si++) {
      const skV = seal.vars.strGet(mctx, `${tmplPrefix2}技能${si}`);
      if (skV[1]) tmpl2.skills.push(skV[0]);
    }
    data.summonTemplates[i] = tmpl2;
  }

  // Store under BTA key
  const btaKey = `bta_char_${uid}`;
  ext.storageSet(btaKey, JSON.stringify(data));
  // Also store a global index so backend can discover
  const indexRaw = ext.storageGet('bta_char_index');
  let index = [];
  if (indexRaw) { try { index = JSON.parse(indexRaw); } catch(e) {} }
  if (!index.includes(uid)) { index.push(uid); ext.storageSet('bta_char_index', JSON.stringify(index)); }

  seal.replyToSender(ctx, msg,
    `${pn} 的角色数据已保存到 BTA 分组！\n` +
    `包含 ${Object.keys(data.attrs).length} 项属性、${Object.keys(data.skills).length} 项技能、${Object.keys(data.spells).length} 个法术。\n` +
    `存储键: ${btaKey}`);
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
// ============================================================
//  .as <序号>  — 绑定魔法少女序号
//  将当前发言者绑定到指定魔法少女序号，后续 .ra/.st 等操作针对该角色卡。
//  序号输入支持：阿拉伯数字（先攻位次/序号）、罗马数字（I,II,III...）、
//  魔法少女序号（Y1, X2 等）、召唤物序号（Y1_sum_1）。
//
//  战斗中：.as 3 → 按先攻表第3位绑定（一次性，回合结束后可能变化）
//          .as Y1 → 按魔法少女序号绑定（持久）
//  非战斗：.as <序号> → 持久绑定到该序号的人物卡
// ============================================================
const cmdAs = seal.ext.newCmdItemInfo();
cmdAs.name = 'as';
cmdAs.help =
  '.as <序号> // 绑定魔法少女序号\n' +
  '  .as Y1 / .as III / .as 3  // 按序号或罗马数字绑定\n' +
  '  战斗中：.as 3 → 绑定先攻表第3位（一次性位次绑定）\n' +
  '  战斗中：.as Y1 → 绑定魔法少女序号（持久绑定）\n' +
  '已加入时追加操控角色，不替换已有绑定。';
cmdAs.allowDelegate = true;
cmdAs.solve = async (ctx, msg, cmdArgs) => {
  if (replySettlementPending(ctx, msg)) return seal.ext.newCmdExecuteResult(true);
  const allArgs = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
  const _asMctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
  const uid = _asMctx.player.userId;
  const gid = getGid(ctx);
  const pn = seal.format(ctx, '{$t玩家}');
  const romanMap = { 'i':1,'ii':2,'iii':3,'iv':4,'v':5,'vi':6,'vii':7,'viii':8,'ix':9,'x':10 };

  if (allArgs.length === 0) {
    // ── No argument: show current bindings ──
    const mySerialsKey = `bta_my_serials_${gid}_${uid}`;
    const myRaw = ext.storageGet(mySerialsKey);
    let mySerials = [];
    if (myRaw) { try { mySerials = JSON.parse(myRaw); } catch(e) {} }
    if (mySerials.length === 0) {
      // Fallback to single binding
      const bindRaw = ext.storageGet(`bta_bind_${gid}_${uid}`);
      if (bindRaw) {
        try { const b = JSON.parse(bindRaw); if (b.serial) mySerials = [b.serial]; } catch(e) {}
      }
    }
    if (mySerials.length === 0) {
      await sendAsImage(ctx, msg,
        `${pn} 当前未绑定任何魔法少女。\n` +
        '用法：.as <序号>（如 .as Y1, .as 3, .as III）\n' +
        '战斗中 .as 3 按先攻位次绑定，.as Y1 按序号绑定。');
    } else {
      // Build detailed list of bindings
      const details = [];
      for (const s of mySerials) {
        const info = resolveCharInfo(gid, s);
        if (info) {
          details.push(formatCharBrief(info));
        } else {
          details.push(`【${s}】（未在战斗中）`);
        }
      }
      seal.replyToSender(ctx, msg,
        `${pn} 当前绑定了 ${mySerials.length} 个角色：\n` + details.join('\n') +
        '\n\n使用 .unbind 解绑，.unbind <序号> 解绑指定角色，.unbind all 清空全群。');
    }
    return seal.ext.newCmdExecuteResult(true);
  }

  // ── Process each argument ──
  const abMode = getAutoMode(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);
  const outputs = [];
  const pvpPromises = [];  // for setab=2 batch mode

  for (const val of allArgs) {
    const lower = val.toLowerCase();
    const isNumeric = /^\d+$/.test(val);
    let serial = val;
    if (romanMap[lower] !== undefined) serial = String(romanMap[lower]);

    let turnIndex = null;
    let resolvedSerial = serial;
    let charInfo = null;

    // ══════════════════════════════════════════════════════════
    //  Resolve binding target
    // ══════════════════════════════════════════════════════════

    if (abMode === 2 && battleId) {
      // ── /setab2 mode: delegate to server ──
      const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleId + '/bind';
      const sendPayload = { player_id: uid };
      if (isNumeric) {
        sendPayload.init_index = parseInt(val);
        turnIndex = parseInt(val);
      } else {
        sendPayload.serial = serial;
      }
      const promise = backendFetch(serverUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sendPayload),
      }).then(r => r.json()).then(async result => {
        if (result.error) {
          return `⚠ 绑定失败：${result.message || '未找到指定角色'}`;
        }
        storeLocalBinding(uid, result.serial || serial, gid);
        const charName = result.char_name || serial;
        const label = turnIndex ? `先攻表#${turnIndex}` : serial;
        let bindMsg = `${pn} 已绑定【${label}】${charName}`;
        if (result.team) bindMsg += ` [${result.team}队]`;
        if (result.is_summon) bindMsg += ` (召唤物)`;
        if (result.my_characters && result.my_characters.length > 0) {
          const names = result.my_characters.map(c =>
            `【${c.serial || '?'}】${c.name}${c.is_summon ? '(召)' : ''}`).join(', ');
          bindMsg += `\n你当前控制: ${names}`;
        }
        if (result.initiative_text) bindMsg += '\n' + result.initiative_text;
        if (result.controlled_characters) {
          bindMsg += '\n\n【玩家绑定】';
          for (const [pid, chars] of Object.entries(result.controlled_characters)) {
            const names = chars.map(c => { const base = c.serial ? `【${c.serial}】${c.name}` : c.name; return c.count > 1 ? `${base} ×${c.count}` : base; }).join(', ');
            bindMsg += `\n  ${pid}: ${names}`;
          }
        }
        // Auto-turns (only show for last binding result)
        if (result.auto_turns && result.auto_turns.length > 0) {
          const nodes = result.auto_turns.map((t, i) => {
            const label = (result.turn_labels && result.turn_labels[i]) || `行动 ${i+1}`;
            return `【${label}】\n${t}`;
          });
          sendForwardMessage(ctx, msg, nodes, 'AI 自动战斗');
        }
        await settleFinishedBackendBattle(gid, result, ctx, msg);
        return bindMsg;
      }).catch(err => {
        if (!ext.storageGet(`pvp_settlement_${gid}`)) ext.storageSet(`pvp_battle_${gid}`, '');
        storeLocalBinding(uid, resolvedSerial, gid);
        return `${pn} 已绑定【${resolvedSerial}】（本地，服务端无响应）`;
      });
      pvpPromises.push(promise);
      continue;
    }

// 退役本地实现见 Git 历史；当前仅支持后端模式。
    charInfo = resolveCharInfo(gid, resolvedSerial);
    storeLocalBinding(uid, resolvedSerial, gid);
    let out = '';
    if (turnIndex) {
      out += `${pn} 已按先攻位次绑定 #${turnIndex}`;
    } else {
      out += `${pn} 已绑定`;
    }

    if (charInfo) {
      out += `【${charInfo.serial || resolvedSerial}】${charInfo.name || ''}`;
      if (charInfo.team) out += ` [${charInfo.team}队]`;
      if (charInfo.isSummon) {
        out += ` (召唤物`;
        if (charInfo.ownerSerial) out += `，所属:${charInfo.ownerSerial}`;
        out += `)`;
      }
      if (charInfo.hp !== undefined) out += ` HP:${charInfo.hp}`;
      if (charInfo.coord) out += ` 位置:${charInfo.coord}`;
    } else {
      out += `【${resolvedSerial}】`;
//       if (abMode === 1) out += `\n⚠ 该序号未在战斗中，但绑定已保存。`;
    }

    outputs.push(out);

// [已退役 setab 1] 旧先攻位次提示。
//     // Handle failure: target not found in battle
//     if (!charInfo && abMode === 1) {
//       const initList2 = getInitiative(gid);
//       if (initList2.length > 0) {
//         const availList = [];
//         for (let i = 0; i < initList2.length; i++) {
//           const e = initList2[i];
//           const bindRaw = ext.storageGet(`bta_bind_${gid}_${e.userId}`);
//           let es = '';
//           if (bindRaw) { try { es = JSON.parse(bindRaw).serial; } catch(_e) {} }
//           availList.push(`  ${i+1}. ${e.name}${es ? '(' + es + ')' : ''} [${e.team}队] ${e.coord || ''}`);
//         }
//         outputs.push(`当前战斗中可用角色：\n` + availList.join('\n') +
//           `\n使用 .as <数字> 按位次绑定，或 .as <序号> 按魔法少女序号绑定。`);
//       }
//     }
  }  // end for each val

  // ══════════════════════════════════════════════════════════
  //  Send output
  // ══════════════════════════════════════════════════════════
  if (abMode === 2 && battleId && pvpPromises.length > 0) {
    Promise.all(pvpPromises).then(results => {
      const validResults = results.filter(r => r);
      // Show all controlled after batch binding
      const mySerialsKey2 = `bta_my_serials_${gid}_${uid}`;
      const myRaw2 = ext.storageGet(mySerialsKey2);
      let mySerials2 = [];
      if (myRaw2) { try { mySerials2 = JSON.parse(myRaw2); } catch(e) {} }
      let finalOut = validResults.join('\n');
      if (mySerials2.length > 1) {
        const details = [];
        for (const s of mySerials2) {
          const info = resolveCharInfo(gid, s);
          details.push(info ? formatCharBrief(info) : `【${s}】`);
        }
        finalOut += `\n你当前控制 (${mySerials2.length}): ` + details.join(', ');
      }
      sendAsImage(ctx, msg, finalOut);
    });
  } else if (outputs.length > 0) {
    // Show all controlled at end (only for batch, single already shows per-item)
    let finalOut = outputs.join('\n');
    if (allArgs.length > 1) {
      const mySerialsKey2 = `bta_my_serials_${gid}_${uid}`;
      const myRaw2 = ext.storageGet(mySerialsKey2);
      let mySerials2 = [];
      if (myRaw2) { try { mySerials2 = JSON.parse(myRaw2); } catch(e) {} }
      if (mySerials2.length > 1) {
        const details = [];
        for (const s of mySerials2) {
          const info = resolveCharInfo(gid, s);
          details.push(info ? formatCharBrief(info) : `【${s}】`);
        }
        finalOut += `\n你当前控制 (${mySerials2.length}): ` + details.join(', ');
      }
    }
    sendAsImage(ctx, msg, finalOut);
  }

  return seal.ext.newCmdExecuteResult(true);
};

// ── Helper: store all local binding keys ──
function storeLocalBinding(uid, serial, gid) {
  // Personal binding (per-group)
  ext.storageSet(`bta_bind_${gid}_${uid}`, JSON.stringify({ serial, boundAt: Date.now() }));
  // Reverse mapping (per-group)
  const revKey = `bta_serial_${gid}_${serial}`;
  const existingRaw = ext.storageGet(revKey);
  let existing = [];
  if (existingRaw) { try { existing = JSON.parse(existingRaw); } catch(e) {} }
  if (!existing.includes(uid)) { existing.push(uid); ext.storageSet(revKey, JSON.stringify(existing)); }
  // Player's my_serials tracking (per-group)
  const myKey = `bta_my_serials_${gid}_${uid}`;
  const myRaw = ext.storageGet(myKey);
  let mySerials = [];
  if (myRaw) { try { mySerials = JSON.parse(myRaw); } catch(e) {} }
  if (!mySerials.includes(serial)) { mySerials.push(serial); ext.storageSet(myKey, JSON.stringify(mySerials)); }
  // Group's all_serials tracking
  const allKey = `bta_all_serials_${gid}`;
  const allRaw = ext.storageGet(allKey);
  let allSerials = [];
  if (allRaw) { try { allSerials = JSON.parse(allRaw); } catch(e) {} }
  if (!allSerials.includes(serial)) { allSerials.push(serial); ext.storageSet(allKey, JSON.stringify(allSerials)); }
}

// ── Helper: resolve character info from serial or initiative ──
// Returns {serial, name, team, userId, coord, isSummon, ownerSerial, hp} or null
function resolveCharInfo(gid, serial) {
  // 1. Check serial reverse mapping → find userId → look up in initiative
  const revRaw = ext.storageGet(`bta_serial_${gid}_${serial}`);
  if (revRaw) {
    try {
      const uids = JSON.parse(revRaw);
      if (Array.isArray(uids) && uids.length > 0) {
        const initList = getInitiative(gid);
        for (const uid of uids) {
          const entry = initList.find(e => e.userId === uid);
          if (entry) {
            const hpStore = getCombatHP(gid);
            return {
              serial, name: entry.name, team: entry.team,
              userId: entry.userId, coord: entry.coord,
              isSummon: !!entry.summonId,
              ownerSerial: entry.ownerSerial || null,
              hp: hpStore[entry.userId],
            };
          }
        }
        // Has binding but not in initiative
        return { serial, name: null, team: null, userId: uids[0], coord: null, isSummon: false, ownerSerial: null, hp: undefined };
      }
    } catch(e) {}
  }

  // 2. Try initiative by name match (for NPCs without formal binding)
  const initList = getInitiative(gid);
  const nameEntry = initList.find(e => e.name && e.name.toLowerCase() === serial.toLowerCase());
  if (nameEntry) {
    const hpStore = getCombatHP(gid);
    return {
      serial, name: nameEntry.name, team: nameEntry.team,
      userId: nameEntry.userId, coord: nameEntry.coord,
      isSummon: !!nameEntry.summonId,
      ownerSerial: nameEntry.ownerSerial || null,
      hp: hpStore[nameEntry.userId],
    };
  }

  // 3. Check if it's a summon ID pattern (e.g., "Y1_sum_1")
  if (serial.includes('_sum_')) {
    const summonEntry = initList.find(e => e.summonId === serial);
    if (summonEntry) {
      const hpStore = getCombatHP(gid);
      return {
        serial, name: summonEntry.name, team: summonEntry.team,
        userId: summonEntry.userId, coord: summonEntry.coord,
        isSummon: true,
        ownerSerial: summonEntry.ownerSerial || null,
        hp: hpStore[summonEntry.userId],
      };
    }
  }

  return null;
}

// ── Helper: format a one-line character brief ──
function formatCharBrief(info) {
  let s = `【${info.serial}】`;
  if (info.name) s += info.name;
  if (info.team) s += `[${info.team}队]`;
  if (info.isSummon) s += '(召)';
  if (info.hp !== undefined) s += ` HP:${info.hp}`;
  return s;
}

// ============================================================
//  .pr  — 战斗正式开始（准备阶段 → 激活状态）
// ============================================================
const cmdPr = seal.ext.newCmdItemInfo();
cmdPr.name = 'pr';
cmdPr.help = '.pr // 战斗正式开始，从准备阶段切换到激活状态。';
cmdPr.solve = (ctx, msg, cmdArgs) => {
  const gid = getGid(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);
  if (!battleId) {
    seal.replyToSender(ctx, msg, '当前没有进行中的战斗。请先使用 .btast 创建战斗。');
    return seal.ext.newCmdExecuteResult(true);
  }
  pvpFetch(`/api/pvp/${battleId}/pr`, { method: 'POST', body: JSON.stringify({}) })
    .then(async result => {
      if (result.error) {
        seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
        return;
      }
      await settleFinishedBackendBattle(gid, result, ctx, msg);
      // Sync state
      if (result.map) ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
      if (result.initiative) setInitiative(gid, result.initiative);
      // Build output+bindings+map as one page (分条 with PANEL_SEP, not 分页)
      let out = result.output || '战斗正式开始！';

      // Player bindings
      if (result.controlled_characters) {
        out += '\n\n【玩家绑定】';
        for (const [pid, chars] of Object.entries(result.controlled_characters)) {
          const names = chars.map(c => { const base = c.serial ? `【${c.serial}】${c.name}` : c.name; return c.count > 1 ? `${base} ×${c.count}` : base; }).join(', ');
          out += `\n  ${pid}: ${names}`;
        }
      }

      // Map — merged into same page with PANEL_SEP (not separate page)
      if (result.map) {
        ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
        const mapText = renderMap(gid);
        if (mapText.trim()) {
          out += '\n' + PANEL_SEP + '\n' + mapText.trim();
        }
      }

      // Send the combined page
      if (out.trim()) {
        await sendTurnMessages(ctx, msg, [out.trim()]);
      }

      // AI turns (awaited so they complete before any further output)
      if (result.auto_turns && result.auto_turns.length > 0) {
        const delayLower = seal.ext.getIntConfig(ext, "AI暂停时长下限");
        const delayUpper = seal.ext.getIntConfig(ext, "AI暂停时长上限");
        const delayEnabled = delayLower > 0 && delayUpper > delayLower;
        if (delayEnabled) {
          await sendAITurnsWithDelay(result.auto_turns, ctx, msg, result.turn_labels);
        } else {
          const nodes = result.auto_turns.map((t, i) => `【行动 ${i+1}】\n${t}`);
          sendForwardMessage(ctx, msg, nodes, 'AI 自动战斗');
        }
      }
      // Pending reaction
      if (result.needs_reaction && result.pending_attack) {
        ext.storageSet(`pvp_pending_${gid}`, JSON.stringify(result.pending_attack));
      }
    });
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .app <魔法少女序号> <Y|X>  — 添加角色（准备阶段或战斗中均可）
// ============================================================
const cmdApp = seal.ext.newCmdItemInfo();
cmdApp.name = 'app';
cmdApp.help = '.app <魔法少女序号> <Y|X> // 添加角色到指定阵营\n' +
  '  .app Y5 Y  // 添加 Y5 到 Y队\n' +
  '  .app Y6 X  // 添加 Y6 到 X队\n' +
  '  战斗开始后也可以使用 .app';
cmdApp.solve = (ctx, msg, cmdArgs) => {
  const uid = ctx.player.userId;
  const gid = getGid(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);
  if (!battleId) {
    seal.replyToSender(ctx, msg, '当前没有进行中的战斗。');
    return seal.ext.newCmdExecuteResult(true);
  }
  const args = (cmdArgs.cleanArgs || '').split(/\s+/).filter(a => a.length > 0);
  if (args.length < 2) {
    seal.replyToSender(ctx, msg, '用法：.app <魔法少女序号> <Y|X>（如 .app Y5 Y）');
    return seal.ext.newCmdExecuteResult(true);
  }
  const serial = args[0].toUpperCase();
  const team = args[args.length - 1].toUpperCase();
  if (!/^[A-Z]\d+$/i.test(serial) || (team !== 'Y' && team !== 'X')) {
    seal.replyToSender(ctx, msg, '格式错误。用法：.app <魔法少女序号> <Y|X>（如 .app Y5 Y）');
    return seal.ext.newCmdExecuteResult(true);
  }
  pvpFetch(`/api/pvp/${battleId}/app`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serial, team, player_id: uid }),
  }).then(result => {
    if (result.error) {
      seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
      return;
    }
    if (result.map) ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
    if (result.initiative) setInitiative(gid, result.initiative);
    const addedNames = (result.added || []).map(a => `【${a.serial}】${a.name} → ${a.coord} (${a.team}队)`).join('\n  ');
    seal.replyToSender(ctx, msg, `已添加角色:\n  ${addedNames}\n\n` + renderMap(gid));
  });
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .rem <魔法少女序号>  — 移除角色（准备阶段或战斗中均可，战斗中视同死亡）
// ============================================================
const cmdRem = seal.ext.newCmdItemInfo();
cmdRem.name = 'rem';
cmdRem.help = '.rem <魔法少女序号> // 移除角色（如 .rem Y5）\n' +
  '  战斗开始后也可以使用，移除后视同死亡。';
cmdRem.solve = (ctx, msg, cmdArgs) => {
  const uid = ctx.player.userId;
  const gid = getGid(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);
  if (!battleId) {
    seal.replyToSender(ctx, msg, '当前没有进行中的战斗。');
    return seal.ext.newCmdExecuteResult(true);
  }
  const serial = (cmdArgs.getArgN(1) || '').toUpperCase();
  if (!serial || !/^[A-Z]\d+$/i.test(serial)) {
    seal.replyToSender(ctx, msg, '用法：.rem <魔法少女序号>（如 .rem Y5）');
    return seal.ext.newCmdExecuteResult(true);
  }
  pvpFetch(`/api/pvp/${battleId}/rem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serial, player_id: uid }),
  }).then(result => {
    if (result.error) {
      seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
      return;
    }
    if (result.map) ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
    if (result.initiative) setInitiative(gid, result.initiative);
    const removed = result.removed || {};
    seal.replyToSender(ctx, msg, `已移除【${removed.serial}】${removed.name}\n\n` + renderMap(gid));
  });
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .asfull <魔法少女序号>  — 绑定角色及其所有（含未来的）召唤物
//  .unbind 移除该魔法少女时也会自动解绑其全部召唤物。
// ============================================================
const cmdAsfull = seal.ext.newCmdItemInfo();
cmdAsfull.name = 'asfull';
cmdAsfull.help =
  '.asfull <魔法少女序号...> // 绑定角色及其全部召唤物（支持多个）\n' +
  '  .asfull Y1  // 控制 Y1 以及 Y1 的所有召唤物（包括未来召唤的）\n' +
  '  .asfull Y1 Y2 Y3  // 同时绑定多个角色及其召唤物\n' +
  '  .unbind Y1  // 自动解绑 Y1 及其全部召唤物';
cmdAsfull.solve = async (ctx, msg, cmdArgs) => {
  if (replySettlementPending(ctx, msg)) return seal.ext.newCmdExecuteResult(true);
  const allArgs = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
  const uid = ctx.player.userId;
  const gid = getGid(ctx);
  const pn = seal.format(ctx, '{$t玩家}');
  const abMode = getAutoMode(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);
  const romanMap = { 'i':1,'ii':2,'iii':3,'iv':4,'v':5,'vi':6,'vii':7,'viii':8,'ix':9,'x':10 };

  if (allArgs.length === 0) {
    seal.replyToSender(ctx, msg, '用法：.asfull <魔法少女序号...>（如 .asfull Y1, .asfull Y1 Y2 Y3）');
    return seal.ext.newCmdExecuteResult(true);
  }

  // Resolve all serials
  const serials = allArgs.map(val => {
    const lower = val.toLowerCase();
    if (romanMap[lower] !== undefined) return String(romanMap[lower]);
    return val;
  });

  const outputs = [];
  const pvpPromises = [];

  for (const serial of serials) {
    if (abMode >= 2 && battleId) {
      const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleId + '/bind';
      const promise = backendFetch(serverUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: uid, serial: serial, full: true }),
      }).then(r => r.json()).then(async result => {
        if (result.error) {
          if (result.code === 'card_sync_pending') return `⚠ 绑定失败：${result.message}`;
          // Battle may be stale — fall back to local binding
          if (!ext.storageGet(`pvp_settlement_${gid}`)) ext.storageSet(`pvp_battle_${gid}`, '');
          storeLocalBinding(uid, serial, gid);
          const fullKey2 = `bta_asfull_${gid}_${uid}`;
          const existing2 = ext.storageGet(fullKey2);
          let fullList2 = [];
          if (existing2) { try { fullList2 = JSON.parse(existing2); } catch(e) {} }
          if (!fullList2.includes(serial)) fullList2.push(serial);
          ext.storageSet(fullKey2, JSON.stringify(fullList2));
          return `${pn} 已完全绑定【${serial}】（本地，战斗不存在）`;
        }
        storeLocalBinding(uid, result.serial || serial, gid);
        // Mark as full-binding in local tracking
        const fullKey = `bta_asfull_${gid}_${uid}`;
        const existing = ext.storageGet(fullKey);
        let fullList = [];
        if (existing) { try { fullList = JSON.parse(existing); } catch(e) {} }
        if (!fullList.includes(serial)) fullList.push(serial);
        ext.storageSet(fullKey, JSON.stringify(fullList));

        const charName = result.char_name || serial;
        let out = `${pn} 已完全绑定【${serial}】${charName}（含全部召唤物）。`;
        if (result.initiative_text) out += '\n' + result.initiative_text;
        if (result.controlled_characters) {
          out += '\n\n【玩家绑定】' +
            Object.entries(result.controlled_characters).map(([pid, chars]) =>
              '\n  ' + pid + ': ' + chars.map(c => { const base = c.serial ? `【${c.serial}】${c.name}` : c.name; return c.count > 1 ? `${base} ×${c.count}` : base; }).join(', ')
            ).join('');
        }
        // Auto_turns
        if (result.auto_turns && result.auto_turns.length > 0) {
          const nodes = result.auto_turns.map((t, i) => `【行动 ${i+1}】\n${t}`);
          sendForwardMessage(ctx, msg, nodes, 'AI 自动战斗');
        }
        await settleFinishedBackendBattle(gid, result, ctx, msg);
        return out;
      }).catch(err => {
        if (!ext.storageGet(`pvp_settlement_${gid}`)) ext.storageSet(`pvp_battle_${gid}`, '');
        storeLocalBinding(uid, serial, gid);
        return `${pn} 已完全绑定【${serial}】（本地，服务端无响应）`;
      });
      pvpPromises.push(promise);
    } else {
      // 战斗前预存绑定（模式2也支持），供后端开战时使用
      storeLocalBinding(uid, serial, gid);
      const fullKey = `bta_asfull_${gid}_${uid}`;
      const existing = ext.storageGet(fullKey);
      let fullList = [];
      if (existing) { try { fullList = JSON.parse(existing); } catch(e) {} }
      if (!fullList.includes(serial)) fullList.push(serial);
      ext.storageSet(fullKey, JSON.stringify(fullList));
      outputs.push(`${pn} 已完全绑定【${serial}】（含全部召唤物）。`);
    }
  }

  // Send output
  if (abMode >= 2 && battleId && pvpPromises.length > 0) {
    Promise.all(pvpPromises).then(async results => {
      const validResults = results.filter(r => r);
      let finalOut = validResults.join('\n');
      if (serials.length > 1) {
        finalOut += `\n你当前控制 (${serials.length}): ` + serials.map(s => `【${s}】`).join(', ');
      }
      await sendAsImage(ctx, msg, finalOut);
    });
  } else if (outputs.length > 0) {
    let finalOut = outputs.join('\n');
    if (serials.length > 1) {
      finalOut += `\n你当前控制 (${serials.length}): ` + serials.map(s => `【${s}】`).join(', ');
    }
    await sendAsImage(ctx, msg, finalOut);
  }

  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .asall  — 绑定全部Y系列魔法少女及其召唤物
//  等同于 .asfull Y1 Y2 ... Y[n]（动态获取总数）
// ============================================================
const cmdAsall = seal.ext.newCmdItemInfo();
cmdAsall.name = 'asall';
cmdAsall.help =
  '.asall // 一键绑定全部Y系列魔法少女及其召唤物\n' +
  '  自动从后端获取魔法少女总数，等同于 .asfull Y1 Y2 ... Y[n]\n' +
  '  自动包含未来召唤物。';
cmdAsall.solve = async (ctx, msg, cmdArgs) => {
  if (replySettlementPending(ctx, msg)) return seal.ext.newCmdExecuteResult(true);
  const uid = ctx.player.userId;
  const gid = getGid(ctx);
  const pn = seal.format(ctx, '{$t玩家}');
  const abMode = getAutoMode(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);

  // Dynamically fetch total Y-series character count from backend
  let MAX_Y = 16;  // fallback default
  if (typeof fetch !== 'undefined') {
    try {
      const baseUrl = getPvpServerUrl();
      const resp = await backendFetch(`${baseUrl}/api/characters`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.count && data.count > 0) {
          MAX_Y = data.count;
        }
      }
    } catch(e) {
      console.log('[.asall] 获取角色总数失败，使用默认值16:', e.message || e);
    }
  }

  // Generate all Y-series serials
  const serials = [];
  for (let i = 1; i <= MAX_Y; i++) {
    serials.push(`Y${i}`);
  }

  const outputs = [];
  const pvpPromises = [];

  for (const serial of serials) {
    if (abMode >= 2 && battleId) {
      const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleId + '/bind';
      const promise = backendFetch(serverUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: uid, serial: serial, full: true }),
      }).then(r => r.json()).then(result => {
        if (result.error) {
          ext.storageSet(`pvp_battle_${gid}`, '');
          storeLocalBinding(uid, serial, gid);
          return `${pn} 已完全绑定【${serial}】（本地，战斗不存在）`;
        }
        storeLocalBinding(uid, result.serial || serial, gid);
        const fullKey = `bta_asfull_${gid}_${uid}`;
        const existing = ext.storageGet(fullKey);
        let fullList = [];
        if (existing) { try { fullList = JSON.parse(existing); } catch(e) {} }
        if (!fullList.includes(serial)) fullList.push(serial);
        ext.storageSet(fullKey, JSON.stringify(fullList));
        const charName = result.char_name || serial;
        return `${pn} 已完全绑定【${serial}】${charName}（含全部召唤物）。`;
      }).catch(err => {
        ext.storageSet(`pvp_battle_${gid}`, '');
        storeLocalBinding(uid, serial, gid);
        return `${pn} 已完全绑定【${serial}】（本地，服务端无响应）`;
      });
      pvpPromises.push(promise);
    } else {
      storeLocalBinding(uid, serial, gid);
      const fullKey = `bta_asfull_${gid}_${uid}`;
      const existing = ext.storageGet(fullKey);
      let fullList = [];
      if (existing) { try { fullList = JSON.parse(existing); } catch(e) {} }
      if (!fullList.includes(serial)) fullList.push(serial);
      ext.storageSet(fullKey, JSON.stringify(fullList));
      outputs.push(`${pn} 已完全绑定【${serial}】（含全部召唤物）。`);
    }
  }

  // Send output
  if (abMode >= 2 && battleId && pvpPromises.length > 0) {
    Promise.all(pvpPromises).then(async results => {
      const validResults = results.filter(r => r);
      const okCount = validResults.filter(r => !r.startsWith('⚠')).length;
      const failCount = validResults.filter(r => r.startsWith('⚠')).length;
      let finalOut = validResults.filter(r => r.startsWith('⚠')).join('\n');
      if (okCount > 0) {
        if (finalOut) finalOut = '\n' + finalOut;
        finalOut = `${pn} 已一键完全绑定全部 ${MAX_Y} 个Y系列魔法少女（含召唤物），成功 ${okCount} 个，失败 ${failCount} 个。` + finalOut;
      }
      await sendAsImage(ctx, msg, finalOut);
    });
  } else if (outputs.length > 0) {
    const finalOut = `${pn} 已一键完全绑定全部 ${MAX_Y} 个Y系列魔法少女（含召唤物）。\n` + outputs.join('\n');
    await sendAsImage(ctx, msg, finalOut);
  }

  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .unbind [魔法少女序号|all]  — 解除对某个角色之控制
//  清除当前发言者的绑定，可选指定序号以解绑特定角色，不指定则解绑全部。
//  .unbind all — 解绑群内全部绑定关系（kp用）。
// ============================================================
const cmdUnbind = seal.ext.newCmdItemInfo();
cmdUnbind.name = 'unbind';
cmdUnbind.help =
  '.unbind [序号] // 解除魔法少女序号绑定（如 .unbind Y1, .unbind）\n' +
  '.unbind all // 解绑群内全部魔法少女绑定关系\n' +
  '不指定序号：清除当前玩家的所有绑定。\n' +
  '指定序号：仅解绑该魔法少女。';
cmdUnbind.allowDelegate = true;
cmdUnbind.solve = (ctx, msg, cmdArgs) => {
  if (replySettlementPending(ctx, msg)) return seal.ext.newCmdExecuteResult(true);
  const allArgs = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
  const _ubMctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
  const uid = _ubMctx.player.userId;
  const gid = getGid(ctx);
  const abMode = getAutoMode(ctx);
  const romanMap = { 'i':1,'ii':2,'iii':3,'iv':4,'v':5,'vi':6,'vii':7,'viii':8,'ix':9,'x':10 };

  /** Remove one player from a bta_serial_* reverse mapping, clearing if empty. */
  function removeFromRevMapping(serial, playerId) {
    const revKey = `bta_serial_${gid}_${serial}`;
    const raw = ext.storageGet(revKey);
    if (!raw) return;
    try {
      let list = JSON.parse(raw);
      list = list.filter(id => id !== playerId);
      ext.storageSet(revKey, list.length > 0 ? JSON.stringify(list) : '');
    } catch(e) {}
  }

  /** Remove one player from a bta_ctrl_* entry, clearing if empty. */
  function removeFromCtrlMapping(serial, playerId) {
    const ctrlKey = `bta_ctrl_${gid}_${serial}`;
    const raw = ext.storageGet(ctrlKey);
    if (!raw) return;
    try {
      let list = JSON.parse(raw);
      list = list.filter(id => id !== playerId);
      ext.storageSet(ctrlKey, list.length > 0 ? JSON.stringify(list) : '');
    } catch(e) {}
  }

  // ──────────────────────────────────────────────
  //  .unbind all  — 群内全部解绑
  // ──────────────────────────────────────────────
  const hasAll = allArgs.some(a => a.toLowerCase() === 'all');
  if (hasAll) {
    const allSerialsKey = `bta_all_serials_${gid}`;
    const allSerialsRaw = ext.storageGet(allSerialsKey);
    let allSerials = [];
    if (allSerialsRaw) {
      try { allSerials = JSON.parse(allSerialsRaw); } catch(e) {}
    }

    if (allSerials.length === 0) {
      seal.replyToSender(ctx, msg, '当前群内没有绑定关系。');
      return seal.ext.newCmdExecuteResult(true);
    }

    // Collect all affected player IDs BEFORE clearing storage
    const affectedPlayers = new Set();
    for (const serial of allSerials) {
      const revRaw = ext.storageGet(`bta_serial_${gid}_${serial}`);
      if (revRaw) {
        try {
          const uids = JSON.parse(revRaw);
          if (Array.isArray(uids)) {
            for (const u of uids) affectedPlayers.add(u);
          }
        } catch(e) {}
      }
    }

    // Clear all reverse mappings, ctrl mappings, and serial tracking
    for (const serial of allSerials) {
      ext.storageSet(`bta_serial_${gid}_${serial}`, '');
      ext.storageSet(`bta_ctrl_${gid}_${serial}`, '');
    }

    // Clear each affected player's personal binding and my_serials
    for (const puid of affectedPlayers) {
      ext.storageSet(`bta_bind_${gid}_${puid}`, '');
      ext.storageSet(`bta_my_serials_${gid}_${puid}`, '');
    }

    // ── Legacy cleanup: also clear old global keys (without gid) from pre-group-isolation ──
    for (const serial of allSerials) {
      ext.storageSet(`bta_serial_${serial}`, '');
    }
    for (const puid of affectedPlayers) {
      ext.storageSet(`bta_bind_${puid}`, '');
      ext.storageSet(`bta_my_serials_${puid}`, '');
    }

    // Clear the all-serials index
    ext.storageSet(allSerialsKey, '');

    // ── Server-side unbind all ──
    const battleIdAll = ext.storageGet(`pvp_battle_${gid}`);
    if (abMode === 2 && battleIdAll) {
      const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleIdAll + '/unbind';
      backendFetch(serverUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: uid, all: true }),
      }).then(r => r.json()).then(result => {
        if (result.error) {
          // Server battle gone — clear stale id, proceed with local unbind
          ext.storageSet(`pvp_battle_${gid}`, '');
        }
        seal.replyToSender(ctx, msg,
          `${seal.format(ctx, '{$t玩家}')} 已解绑群内全部魔法少女绑定关系！（共 ${allSerials.length} 个角色，${affectedPlayers.size} 名玩家）`);
      }).catch(err => {
        // Server unreachable — clear stale id, proceed with local unbind
        ext.storageSet(`pvp_battle_${gid}`, '');
        seal.replyToSender(ctx, msg,
          `${seal.format(ctx, '{$t玩家}')} 已解绑群内全部魔法少女绑定关系！（共 ${allSerials.length} 个角色，${affectedPlayers.size} 名玩家）`);
      });
    } else {
      seal.replyToSender(ctx, msg,
        `${seal.format(ctx, '{$t玩家}')} 已解绑群内全部魔法少女绑定关系！（共 ${allSerials.length} 个角色，${affectedPlayers.size} 名玩家）`);
    }
    return seal.ext.newCmdExecuteResult(true);
  }

  // ──────────────────────────────────────────────
  //  .unbind <serial> [<serial2> ...] — 解绑指定序号(支持批量)
  // ──────────────────────────────────────────────
  if (allArgs.length > 0) {
    const outputs = [];

    for (const val of allArgs) {
      let serial = val;
      const lower = val.toLowerCase();
      if (romanMap[lower] !== undefined) serial = String(romanMap[lower]);

      // Resolve char info BEFORE clearing storage
      const charInfo = resolveCharInfo(gid, serial);

      // Remove from reverse mapping
      removeFromRevMapping(serial, uid);

      // Remove from ctrl mapping (setab1)
      removeFromCtrlMapping(serial, uid);

      // Legacy cleanup: also clear old global key (pre-group-isolation)
      ext.storageSet(`bta_serial_${serial}`, '');

      // If reverse mapping is now empty, remove serial from bta_all_serials_<gid>
      const revAfterRaw = ext.storageGet(`bta_serial_${gid}_${serial}`);
      if (!revAfterRaw || revAfterRaw === '') {
        const allSerialsKey2 = `bta_all_serials_${gid}`;
        const allRaw = ext.storageGet(allSerialsKey2);
        if (allRaw) {
          try {
            let allList = JSON.parse(allRaw);
            allList = allList.filter(s => s !== serial);
            ext.storageSet(allSerialsKey2, allList.length > 0 ? JSON.stringify(allList) : '');
          } catch(e) {}
        }
      }

      // Remove this serial from player's my_serials list
      const mySerialsKey = `bta_my_serials_${gid}_${uid}`;
      const mySerialsRaw = ext.storageGet(mySerialsKey);
      if (mySerialsRaw) {
        try {
          let mySerials = JSON.parse(mySerialsRaw);
          mySerials = mySerials.filter(s => s !== serial);
          ext.storageSet(mySerialsKey, mySerials.length > 0 ? JSON.stringify(mySerials) : '');
        } catch(e) {}
      }

      // Update or clear personal binding
      const bindKey = `bta_bind_${gid}_${uid}`;
      const bindRaw = ext.storageGet(bindKey);
      if (bindRaw) {
        try {
          const bind = JSON.parse(bindRaw);
          if (bind.serial === serial) {
            const mySerialsRaw2 = ext.storageGet(mySerialsKey);
            let remaining = [];
            if (mySerialsRaw2) {
              try { remaining = JSON.parse(mySerialsRaw2); } catch(e) {}
            }
            if (remaining.length > 0) {
              ext.storageSet(bindKey, JSON.stringify({ serial: remaining[0], boundAt: Date.now() }));
            } else {
              ext.storageSet(bindKey, '');
            }
          }
        } catch(e) {}
      }

      // ── Server-side unbind ──
      const battleId = ext.storageGet(`pvp_battle_${gid}`);
      if (abMode === 2 && battleId) {
        const isNumeric = /^\d+$/.test(val);
        const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleId + '/unbind';
        const sendPayload = { player_id: uid };
        if (isNumeric) {
          sendPayload.init_index = parseInt(val);
        } else {
          sendPayload.serial = serial;
        }
        // Fire-and-forget for server sync (result accumulated after Promise.all)
        backendFetch(serverUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sendPayload),
        }).then(r => r.json()).catch(err => {
          ext.storageSet(`pvp_battle_${gid}`, '');
        });
      }

      const charLabel = charInfo && charInfo.name ? `【${serial}】${charInfo.name}` : `【${serial}】`;
      if (abMode === 2) {
        outputs.push(`${seal.format(ctx, '{$t玩家}')} 已解除对${charLabel}的控制（服务端同步中）`);
      // } else if (abMode === 1) { // 旧本地模式提示已退役
      //   outputs.push(`${seal.format(ctx, '{$t玩家}')} 已解除对${charLabel}的控制`);
      } else {
        outputs.push(`${seal.format(ctx, '{$t玩家}')} 已解除对${charLabel}的绑定`);
      }
    }  // end for each val

    // Show remaining bindings after batch unbind
    const mySerialsKey3 = `bta_my_serials_${gid}_${uid}`;
    const mySerialsRaw3 = ext.storageGet(mySerialsKey3);
    let mySerials3 = [];
    if (mySerialsRaw3) { try { mySerials3 = JSON.parse(mySerialsRaw3); } catch(e) {} }
    let finalOut = outputs.join('\n');
    if (mySerials3.length > 0) {
      const details = [];
      for (const s of mySerials3) {
        const info = resolveCharInfo(gid, s);
        details.push(info ? formatCharBrief(info) : `【${s}】`);
      }
      finalOut += `\n你仍控制: ` + details.join(', ');
    } else {
      finalOut += '\n你当前不控制任何角色。';
    }
    seal.replyToSender(ctx, msg, finalOut);
    return seal.ext.newCmdExecuteResult(true);
  }

  // ──────────────────────────────────────────────
  //  .unbind (no args)  — 解绑当前玩家的全部绑定
  //
  //  Strategy: multi-source discovery → background rebind → complete unbind.
  //  This handles ancient bindings from before any tracking keys existed.
  //
  //  Discovery sources (in order):
  //   1. bta_my_serials_<uid>         — new multi-serial tracking
  //   2. bta_bind_<uid>               — old single-serial binding
  //   3. bta_all_serials_<gid> sweep  — scan every known serial's reverse mapping
  //   4. combat_map_<gid> occupants   — serials placed on the battle map
  //   5. combat_initiative_<gid>      — userId→serial via bta_bind_<userId>
  //
  //  Each discovered serial gets a "background rebind" (storeLocalBinding)
  //  to populate all tracking keys, then a complete unbind.
  // ──────────────────────────────────────────────

  /** Collect all serials this player is bound to from every known source. */
  function discoverAllPlayerSerials(playerId, gid) {
    const found = new Set();

    // Source 1: bta_my_serials_<uid> (current tracking)
    const myRaw = ext.storageGet(`bta_my_serials_${gid}_${playerId}`);
    if (myRaw) {
      try { const arr = JSON.parse(myRaw); if (Array.isArray(arr)) arr.forEach(s => found.add(s)); } catch(e) {}
    }

    // Source 2: bta_bind_<uid> (old single-serial binding)
    const bindRaw = ext.storageGet(`bta_bind_${gid}_${playerId}`);
    if (bindRaw) {
      try {
        const b = JSON.parse(bindRaw);
        if (b.serial) found.add(b.serial);
      } catch(e) {}
    }

    // Source 3: bta_all_serials_<gid> — scan every known serial's reverse mapping
    const allRaw = ext.storageGet(`bta_all_serials_${gid}`);
    if (allRaw) {
      try {
        const allList = JSON.parse(allRaw);
        if (Array.isArray(allList)) {
          for (const s of allList) {
            if (found.has(s)) continue;
            const revRaw = ext.storageGet(`bta_serial_${gid}_${s}`);
            if (!revRaw) continue;
            try {
              const uids = JSON.parse(revRaw);
              if (Array.isArray(uids) && uids.includes(playerId)) found.add(s);
            } catch(e) {}
          }
        }
      } catch(e) {}
    }

    // Source 4: combat_map_<gid> occupants — values are serials (keys are coords)
    const mapRaw = ext.storageGet(`combat_map_${gid}`);
    if (mapRaw) {
      try {
        const mapData = JSON.parse(mapRaw);
        if (mapData && mapData.occupants) {
          for (const occ of Object.values(mapData.occupants)) {
            if (typeof occ !== 'string' || occ.length === 0) continue;
            if (found.has(occ)) continue;
            // Check if this serial's reverse mapping includes this player
            const revRaw = ext.storageGet(`bta_serial_${gid}_${occ}`);
            if (!revRaw) continue;
            try {
              const uids = JSON.parse(revRaw);
              if (Array.isArray(uids) && uids.includes(playerId)) found.add(occ);
            } catch(e) {}
          }
        }
      } catch(e) {}
    }

    // Source 5: combat_initiative_<gid> — each entry's userId may have a binding
    const initRaw = ext.storageGet(`combat_initiative_${gid}`);
    if (initRaw) {
      try {
        const initList = JSON.parse(initRaw);
        if (Array.isArray(initList)) {
          for (const entry of initList) {
            if (!entry.userId) continue;
            const ebRaw = ext.storageGet(`bta_bind_${gid}_${entry.userId}`);
            if (!ebRaw) continue;
            try {
              const eb = JSON.parse(ebRaw);
              if (eb.serial && !found.has(eb.serial)) {
                // Check this serial's reverse mapping for our player
                const revRaw = ext.storageGet(`bta_serial_${gid}_${eb.serial}`);
                if (!revRaw) continue;
                try {
                  const uids = JSON.parse(revRaw);
                  if (Array.isArray(uids) && uids.includes(playerId)) found.add(eb.serial);
                } catch(e) {}
              }
            } catch(e) {}
          }
        }
      } catch(e) {}
    }

    return [...found];
  }

  // ── Phase 1: Multi-source discovery ──
  const discoveredSerials = discoverAllPlayerSerials(uid, gid);

  if (discoveredSerials.length === 0) {
    // ── Server-side unbind all ──
    const battleId0 = ext.storageGet(`pvp_battle_${gid}`);
    if (abMode === 2 && battleId0) {
      const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleId0 + '/unbind';
      backendFetch(serverUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: uid }),
      }).then(r => r.json()).then(result => {
        seal.replyToSender(ctx, msg, `${seal.format(ctx, '{$t玩家}')} 当前没有绑定任何魔法少女。`);
      }).catch(_err => {
        seal.replyToSender(ctx, msg, `${seal.format(ctx, '{$t玩家}')} 当前没有绑定任何魔法少女。`);
      });
    } else {
      seal.replyToSender(ctx, msg, `${seal.format(ctx, '{$t玩家}')} 当前没有绑定任何魔法少女。`);
    }
    return seal.ext.newCmdExecuteResult(true);
  }

  // ── Phase 2: Background rebind — populate all tracking keys ──
  // This "upgrades" ancient single-key bindings to the new multi-key system.
  let repairedCount = 0;
  for (const s of discoveredSerials) {
    // Check if this serial was missing from bta_my_serials_<uid>
    const myRaw2 = ext.storageGet(`bta_my_serials_${gid}_${uid}`);
    let myList = [];
    if (myRaw2) { try { myList = JSON.parse(myRaw2); } catch(e) {} }
    if (!myList.includes(s)) { repairedCount++; }

    // Re-bind: ensures bta_bind, bta_serial, bta_my_serials, bta_all_serials are all populated
    storeLocalBinding(uid, s, gid);
  }

  // ── Phase 3: Complete unbind — remove from every key ──
  let cleanedCount = 0;
  let allKnownSerials = [];
  const allSerialsKey3 = `bta_all_serials_${gid}`;
  const allRaw3 = ext.storageGet(allSerialsKey3);
  if (allRaw3) { try { allKnownSerials = JSON.parse(allRaw3); } catch(e) {} }

  for (const serial of discoveredSerials) {
    removeFromRevMapping(serial, uid);
    removeFromCtrlMapping(serial, uid);
    // Remove serial from bta_all_serials_<gid> if now orphaned
    const revAfter = ext.storageGet(`bta_serial_${gid}_${serial}`);
    if (!revAfter || revAfter === '') {
      allKnownSerials = allKnownSerials.filter(s => s !== serial);
    }
    cleanedCount++;
  }

  // Persist updated all-serials list
  ext.storageSet(allSerialsKey3, allKnownSerials.length > 0 ? JSON.stringify(allKnownSerials) : '');

  // Clear personal tracking keys
  ext.storageSet(`bta_bind_${gid}_${uid}`, '');
  ext.storageSet(`bta_my_serials_${gid}_${uid}`, '');
  // Legacy cleanup: also clear old global keys (pre-group-isolation)
  ext.storageSet(`bta_bind_${uid}`, '');
  ext.storageSet(`bta_my_serials_${uid}`, '');
  for (const serial of discoveredSerials) {
    ext.storageSet(`bta_serial_${serial}`, '');
  }

  // ── Server-side unbind all ──
  const battleId = ext.storageGet(`pvp_battle_${gid}`);
  if (abMode === 2 && battleId) {
    const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleId + '/unbind';
    backendFetch(serverUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player_id: uid }),
    }).then(r => r.json()).then(result => {
      if (result.error) {
        // Server battle gone — clear stale id, proceed with local unbind
        ext.storageSet(`pvp_battle_${gid}`, '');
        const count = (result.unbound || []).length;
        seal.replyToSender(ctx, msg, `${seal.format(ctx, '{$t玩家}')} 已解除所有魔法少女控制（共 ${count} 个角色）`);
      } else {
        const count = (result.unbound || []).length;
        seal.replyToSender(ctx, msg, `${seal.format(ctx, '{$t玩家}')} 已解除所有魔法少女控制（共 ${count} 个角色）`);
      }
    }).catch(err => {
      // Server unreachable — clear stale id, proceed with local unbind
      ext.storageSet(`pvp_battle_${gid}`, '');
      seal.replyToSender(ctx, msg, `${seal.format(ctx, '{$t玩家}')} 已解除所有魔法少女控制`);
    });
  } else {
    const pn = seal.format(ctx, '{$t玩家}');
    let repairNote = repairedCount > 0 ? `（后台修复了 ${repairedCount} 个旧版本遗留绑定）` : '';
    seal.replyToSender(ctx, msg,
      `${pn} 已解除所有魔法少女绑定！${repairNote}（共 ${cleanedCount} 个角色）`);
  }

  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .cm  — CM（克苏鲁神话）检定
//  掷 1d100 对比 灵感 + CM，出目越大越好（知识检定）。
//  kp 给出成功值。
// ============================================================
const cmdCm = seal.ext.newCmdItemInfo();
cmdCm.name = 'cm';
cmdCm.help =
  '.cm // 克苏鲁神话知识检定\n' +
  '掷 1d100 对比 灵感 + CM（出目越大越好）';
cmdCm.allowDelegate = true;
cmdCm.solve = (ctx, msg, cmdArgs) => {
  const mctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
  const intel = getAttr(mctx, '智力') || getAttr(mctx, '灵感') || getAttr(mctx, 'int', 50);
  const cm = getAttr(mctx, 'cm') || getAttr(mctx, '克苏鲁神话', 0);
  const threshold = intel + cm;
  const roll = rollDice(mctx, '1d100');
  const pn = seal.format(mctx, '{$t玩家}');
  seal.replyToSender(ctx, msg,
    `${pn} 的 CM 检定：\n` +
    `D100=${roll} / 灵感(${intel})+CM(${cm})=${threshold}\n` +
    `（出目越大越好，kp给出成功值）`);
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  kp GM 指令 — 扩展 .bta handler 处理以下子命令:
//    .bta setreaction X1 d/c  — 设定怪物默认反应
//    .bta new xxx              — 新建战斗模板
//    .bta map [10*10]          — 渲染/创建地图
//    .bta add Y12 A1           — 放置人物到地图
//    .bta save / import        — 保存/载入预设
//  这些在 makeBtaCmd 的 solve 开头统一处理。
// ============================================================
function handleKpCommand(ctx, msg, cmdArgs) {
  const sub = (cmdArgs.getArgN(1) || '').toLowerCase();
  if (sub === 'start') {
    seal.replyToSender(ctx, msg, '请使用 .btast 或 .btastartfullai 开始Python后端战斗。');
    return true;
  }
  if (sub === 'end') {
    cmdBtaEnd.solve(ctx, msg, cmdArgs);
    return true;
  }
  if (['int', 'setreaction', 'new', 'map', 'add', 'save', 'import'].includes(sub)) {
    seal.replyToSender(ctx, msg,
      '此本地战斗管理指令已停用。请使用 .btast 开始后端战斗，.tlist 查看先攻，.e d/c 99# 设置自动反应。');
    return true;
  }
  return false;
}

// 退役本地实现见 Git 历史；当前仅支持后端模式。
/** Get the PvP battle server URL from SealDice config (default: http://127.0.0.1:8889). */
/** Get a stable isolation key for the current conversation context.
 *  Groups are keyed by groupId; private chats are keyed by player userId
 *  so that different private chats (and group vs private) are isolated. */
function getGid(ctx) {
  if (ctx.group) return ctx.group.groupId;
  return 'private_' + (ctx.player ? ctx.player.userId : 'unknown');
}

function getPvpServerUrl() {
  const url = seal.ext.getStringConfig(ext, 'PvP战斗后端地址');
  return (url || 'http://127.0.0.1:8889').trim().replace(/\/+$/, '');
}

/** Collect COC attributes + runtime state from a character card for Python backend.
 *  Spells, damage dice, and special attrs come from Python chData — NOT sent here. */
function serializeCharacterForEngine(ctx) {
  const data = { uid: '', name: '', serial: '', attrs: {}, str_attrs: {} };
  data.uid = ctx.player.userId;
  // Serial number from .as binding
  const mgidV = seal.vars.intGet(ctx, '魔法少女序号');
  const mgid = mgidV[1] ? mgidV[0] : 0;
  if (mgid > 0) {
    data.serial = 'Y' + mgid;
    data.attrs['魔法少女序号'] = mgid;
  }
  // COC base 8
  const cocBase = ['力量','体质','体型','敏捷','外貌','教育','智力','意志','幸运'];
  for (const k of cocBase) {
    const v = seal.vars.intGet(ctx, k);
    if (v[1]) data.attrs[k] = v[0];
  }
  // Runtime state
  const runtime = ['体力','体力上限','魔力','魔力上限','理智','行动力','体格','等级',
                   '额外行动数','闪避','伤害贯穿','可反击','状态'];
  for (const k of runtime) {
    const v = seal.vars.intGet(ctx, k);
    if (v[1]) data.attrs[k] = v[0];
  }
  // Combat skills (player's actual values)
  for (const sk of ALL_COMBAT_SKILLS) {
    const v = seal.vars.intGet(ctx, sk);
    if (v[1]) data.attrs[sk] = v[0];
  }
  // Name
  const nameResult = seal.format(ctx, '{$t玩家}');
  data.name = nameResult || '未知';
  return data;
}

/** Serialize all battle state for sending to Python backend. */
function serializeBattleState(gid) {
  const mapRaw = ext.storageGet(`combat_map_${gid}`);
  let mapData = null;
  if (mapRaw) { try { mapData = JSON.parse(mapRaw); } catch(e) {} }

  const initList = getInitiative(gid);
  const actions = getActions(gid);

  // Collect character data from all initiative participants
  // Note: in SealDice we can only get ctx for the current player.
  // For other players, we rely on data already in initiative + storage.
  const characters = {};

  return {
    group_id: String(gid),
    map: mapData,
    initiative: initList,
    actions: actions,
    characters: characters,
  };
}

/** HTTP POST to PvP backend. Returns parsed JSON or {error:true, message}. */
async function pvpFetch(endpoint, data) {
  try {
    const baseUrl = getPvpServerUrl();
    const resp = await backendFetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!resp.ok) {
      try {
        const err = await resp.json();
        return { error: true, message: err.message || `HTTP ${resp.status}` };
      } catch(e) {
        return { error: true, message: `服务器错误 HTTP ${resp.status}` };
      }
    }
    return await resp.json();
  } catch(e) {
    return { error: true, message: '战斗服务器无响应，请确认 battle_http_server.py 已启动（端口8889）。' };
  }
}

// 正式结算只使用本次后端快照，不以 combat_hp_* 缓存作为人物卡写回来源。
const backendFinalizations = new Map();

function settlementCardContext(ctx, msg, playerId) {
  if (ctx.player && ctx.player.userId === playerId) return ctx;
  if (!ctx.group || !ctx.endPoint || typeof seal.newMessage !== 'function' ||
      typeof seal.createTempCtx !== 'function') {
    throw new Error(`无法取得玩家 ${playerId} 的人物卡上下文`);
  }
  // SealDice官方API：javascript/examples_ts/seal.d.ts 中的 newMessage/createTempCtx。
  const targetMsg = seal.newMessage();
  targetMsg.messageType = 'group';
  targetMsg.groupId = ctx.group.groupId;
  targetMsg.guildId = msg.guildId || '';
  targetMsg.platform = msg.platform || ctx.endPoint.platform;
  targetMsg.sender.userId = playerId;
  const targetCtx = seal.createTempCtx(ctx.endPoint, targetMsg);
  if (!targetCtx || !targetCtx.player || targetCtx.player.userId !== playerId ||
      !targetCtx.group || targetCtx.group.groupId !== ctx.group.groupId) {
    throw new Error(`玩家 ${playerId} 的人物卡上下文不匹配`);
  }
  return targetCtx;
}

function settlementCardWrites(gid, snapshot, ctx, msg) {
  if (snapshot.protocol !== 1 || snapshot.status !== 'prepared' ||
      typeof snapshot.token !== 'string' || !snapshot.token ||
      !Array.isArray(snapshot.characters)) {
    throw new Error('后端不支持完整战后同步，请先更新并重启 battle_http_server.py');
  }
  const byPlayer = new Map();
  for (const row of snapshot.characters) {
    if (!row || typeof row.uid !== 'string' || !Array.isArray(row.player_ids) ||
        !['hp', 'mp', 'san'].every(k => Number.isSafeInteger(row[k]))) {
      throw new Error('后端最终人物数值或绑定不完整');
    }
    for (const playerId of row.player_ids) {
      if (typeof playerId !== 'string' || !playerId) throw new Error('后端玩家绑定无效');
      if (!byPlayer.has(playerId)) byPlayer.set(playerId, []);
      byPlayer.get(playerId).push(row);
    }
  }
  const writes = [];
  for (const [playerId, rows] of byPlayer) {
    const cardCtx = settlementCardContext(ctx, msg, playerId);
    let primary = '';
    const raw = ext.storageGet(`bta_bind_${gid}_${playerId}`);
    if (raw) {
      const binding = JSON.parse(raw);
      primary = String(binding.serial || '').toUpperCase();
    }
    const keys = new Set();
    for (const row of rows) {
      const serial = String(row.serial || '').toUpperCase();
      // 多角色分别保存，当前.as绑定的角色同时写入不带前缀的人物卡属性。
      // 无明确主绑定时，多角色只写各自前缀，避免相互覆盖。
      const prefixes = [];
      if (serial) {
        if (!/^[A-Z0-9_]+$/.test(serial)) throw new Error(`角色序号无效: ${serial}`);
        prefixes.push(serial + '_');
      } else if (rows.length > 1) {
        throw new Error(`玩家 ${playerId} 的多个角色缺少可区分的序号`);
      }
      if (rows.length === 1 || serial === primary) prefixes.push('');
      for (const prefix of prefixes) {
        for (const [attr, field] of [['体力', 'hp'], ['魔力', 'mp'], ['理智', 'san']]) {
          const key = prefix + attr;
          if (keys.has(key)) throw new Error(`玩家 ${playerId} 的角色绑定冲突: ${key}`);
          keys.add(key);
          writes.push({ ctx: cardCtx, key, value: row[field] });
        }
      }
    }
  }
  return writes;
}

async function finalizeBackendBattle(gid, ctx, msg) {
  if (backendFinalizations.has(gid)) return backendFinalizations.get(gid);
  const task = (async () => {
    const battleId = ext.storageGet(`pvp_battle_${gid}`);
    const key = `pvp_settlement_${gid}`;
    if (!battleId) return false;
    try {
      let saved = null;
      const raw = ext.storageGet(key);
      if (raw) saved = JSON.parse(raw);
      if (saved && saved.battle_id !== battleId) throw new Error('存在另一场战斗尚未完成的人物卡同步');
      // 先写标记，防止等待HTTP期间更换绑定或开始新战斗。
      ext.storageSet(key, JSON.stringify(saved || { battle_id: battleId }));
      if (!saved || !saved.token) {
        saved = await pvpFetch(`/api/pvp/${battleId}/settlement`, { player_id: ctx.player.userId });
        if (saved.error) throw new Error(saved.message);
        if (saved.battle_id !== battleId) throw new Error('后端返回的战斗标识不匹配');
      }
      const writes = settlementCardWrites(gid, saved, ctx, msg);
      ext.storageSet(key, JSON.stringify(saved));
      // 先验证整个写入计划，再赋值；失败可重复执行绝对赋值，不重复扣血/扣魔。
      for (const entry of writes) {
        seal.vars.intSet(entry.ctx, entry.key, entry.value);
        const actual = seal.vars.intGet(entry.ctx, entry.key);
        if (!actual[1] || actual[0] !== entry.value) throw new Error(`人物卡 ${entry.key} 写入核验失败`);
      }
      const result = await pvpFetch(`/api/pvp/${battleId}/end`, {
        stage: 'commit', token: saved.token, player_id: ctx.player.userId,
      });
      if (result.error || result.status !== 'ok') throw new Error(result.message || '后端未确认清理成功');
      if (ext.storageGet(`pvp_battle_${gid}`) === battleId) {
        ext.storageSet(`pvp_battle_${gid}`, '');
        ext.storageSet(`pvp_human_${gid}`, '');
        ext.storageSet(`pvp_pending_${gid}`, '');
      }
      ext.storageSet(key, '');
      seal.replyToSender(ctx, msg, '战斗最终HP／MP／SAN已同步到绑定人物卡，后端战斗已清理。');
      return true;
    } catch (error) {
      seal.replyToSender(ctx, msg, `战后人物卡同步未完成：${error.message || error}\n` +
        '战斗及同步记录已保留，请修复后使用 .btaend 重试；不会使用旧本地缓存回写。');
      return false;
    }
  })();
  backendFinalizations.set(gid, task);
  try { return await task; } finally { backendFinalizations.delete(gid); }
}

async function settleFinishedBackendBattle(gid, result, ctx, msg) {
  // preparation 仍是有效战斗，不能按“非active”判定结束。
  if (result.state && result.state.phase === 'ended') {
    return finalizeBackendBattle(gid, ctx, msg);
  }
  return false;
}

function replySettlementPending(ctx, msg) {
  if (!ext.storageGet(`pvp_settlement_${getGid(ctx)}`)) return false;
  seal.replyToSender(ctx, msg, '战后人物卡同步尚未完成，请先使用 .btaend 重试，再更换绑定或创建战斗。');
  return true;
}

/** Apply backend response changes to display cache; final writeback uses settlement. */
function applyServerChanges(gid, result) {
  if (!result) return;
  // HP changes
  if (result.hp_changes) {
    const hpStore = getCombatHP(gid);
    for (const [uid, hp] of Object.entries(result.hp_changes)) {
      hpStore[uid] = hp;
    }
    setCombatHP(gid, hpStore);
  }
  // Effects
  if (result.effects !== undefined) {
    ext.storageSet(`combat_effects_${gid}`, result.effects.length > 0 ? JSON.stringify(result.effects) : '');
  }
}

/**
 * Unified battle response renderer for .setab 2 actions.
 * Handles: map sync, player bindings, map rendering, pending reactions,
 *          AI auto-turns, and battle-end detection.
 * Now async — sequences messages in correct order:
 *   1. Action output (immediate)
 *   2. AI auto-turns (with delay)
 *   3. Meta info: map + bindings + turn prompt (last)
 */
async function renderBattleResponse(gid, result, ctx, msg) {
  applyServerChanges(gid, result);

  // Map sync (from server response)
  if (result.map) {
    ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
  }

  let actionOut = result.output || '';

  // Pending reaction storage
  if (result.needs_reaction && result.pending_attack) {
    ext.storageSet(`pvp_pending_${gid}`, JSON.stringify(result.pending_attack));
    // Swap: map BEFORE reaction prompt. The reaction prompt may be in actionOut
    // (if player's own action triggered it) or in auto_turns[-1] (if AI triggered it).
    const mapText = renderMap(gid);
    if (mapText.trim()) {
      // Check actionOut first
      const reactIdx = actionOut.search(/@[^\n]*请做出反应/);
      if (reactIdx >= 0) {
        actionOut = actionOut.substring(0, reactIdx).trimEnd() + '\n\n' + mapText.trim() + '\n\n' + actionOut.substring(reactIdx);
      } else if (result.auto_turns && result.auto_turns.length > 0) {
        // Reaction prompt is in the last auto_turn
        const lastIdx = result.auto_turns.length - 1;
        const lastTurn = result.auto_turns[lastIdx];
        const reactIdx2 = lastTurn.search(/@[^\n]*请做出反应/);
        if (reactIdx2 >= 0) {
          result.auto_turns[lastIdx] = lastTurn.substring(0, reactIdx2).trimEnd() + '\n\n' + mapText.trim() + '\n\n' + lastTurn.substring(reactIdx2);
        }
      }
    }
  }
  const _hasReaction = result.needs_reaction && result.pending_attack;

  // ── Build meta panels (map + bindings + turn prompt + battle-end) ──
  const metaPanels = [];

  // Player bindings
  if (result.controlled_characters) {
    let bindText = '【玩家绑定】';
    for (const [pid, chars] of Object.entries(result.controlled_characters)) {
      const names = chars.map(c => { const base = c.serial ? `【${c.serial}】${c.name}` : c.name; return c.count > 1 ? `${base} ×${c.count}` : base; }).join(', ');
      bindText += `\n  ${pid}: ${names}`;
    }
    metaPanels.push(bindText);
  }

  // Map rendering (skip if already inserted into output for pending reaction)
  if (!_hasReaction) {
    const mapRaw = ext.storageGet(`combat_map_${gid}`);
    if (mapRaw) {
      metaPanels.push(renderMap(gid));
    }
  }

  // Turn info (initiative + turn announcement + HP/MP + targets + available actions)
  if (result.turn_info && result.turn_info.trim()) {
    metaPanels.push(result.turn_info.trim());
  }

  // Battle end detection
  if (result.state && result.state.phase === 'ended') {
    await settleFinishedBackendBattle(gid, result, ctx, msg);
    const winner = result.state.winner ? `\n胜者: ${result.state.winner}` : '';
    metaPanels.push(`── 战斗结束 ──${winner}`);
  }

  // ── Merge content: action output + AI turns + meta → fewer pages (分条 with PANEL_SEP, not 分页) ──
  const hasAI = result.auto_turns && result.auto_turns.length > 0;
  const delayLower2 = seal.ext.getIntConfig(ext, "AI暂停时长下限");
  const delayUpper2 = seal.ext.getIntConfig(ext, "AI暂停时长上限");
  const delayEnabled2 = hasAI && delayLower2 > 0 && delayUpper2 > delayLower2;

  if (!hasAI) {
    // No AI turns: merge action output + meta into one page (分条)
    const combined = [];
    if (actionOut.trim()) combined.push(actionOut.trim());
    if (metaPanels.length > 0) combined.push(metaPanels.join(PANEL_SEP));
    if (combined.length > 0) {
      await sendTurnMessages(ctx, msg, [combined.join('\n' + PANEL_SEP + '\n')]);
    }
  } else if (!delayEnabled2) {
    // AI turns but no delay: merge everything into one page with PANEL_SEP
    const combined = [];
    if (actionOut.trim()) combined.push(actionOut.trim());
    combined.push(result.auto_turns.join('\n' + PANEL_SEP + '\n'));
    if (metaPanels.length > 0) combined.push(metaPanels.join(PANEL_SEP));
    if (combined.length > 0) {
      await sendTurnMessages(ctx, msg, [combined.join('\n' + PANEL_SEP + '\n')]);
    }
  } else {
    // Delay mode: merge everything into one or two messages based on restim.
    // restim controls WHETHER attack roll results are shown before reaction,
    // NOT how many messages are sent. Both modes should minimize page splits.
    // AI pause delay is handled by sendTurnMessages' internal _delayMs between PAGE_SEP pages.
    const actingId = ctx.player.userId;
    const restimMode = ext.storageGet(`bta_restim_${actingId}`) || '0';

    if (restimMode === '1') {
      // restim=1: everything in ONE message (action + AI turns + meta)
      const combined = [];
      if (actionOut.trim()) combined.push(actionOut.trim());
      if (result.auto_turns && result.auto_turns.length > 0) {
        combined.push(result.auto_turns.join('\n' + PANEL_SEP + '\n'));
      }
      if (metaPanels.length > 0) combined.push(metaPanels.join(PANEL_SEP));
      if (combined.length > 0) {
        await sendTurnMessages(ctx, msg, [combined.join('\n' + PANEL_SEP + '\n')]);
      }
    } else {
      // restim=0: attack roll first (one message), then AI turns + meta (second message)
      if (actionOut.trim()) {
        await sendTurnMessages(ctx, msg, [actionOut.trim()]);
      }
      const rest = [];
      if (result.auto_turns && result.auto_turns.length > 0) {
        rest.push(result.auto_turns.join('\n' + PANEL_SEP + '\n'));
      }
      if (metaPanels.length > 0) rest.push(metaPanels.join(PANEL_SEP));
      if (rest.length > 0) {
        await sendTurnMessages(ctx, msg, [rest.join('\n' + PANEL_SEP + '\n')]);
      }
    }
  }
}

/**
 * Send AI turn outputs one by one with configurable random delays between turns.
 * Delay range is controlled by "AI暂停时长下限" and "AI暂停时长上限" config items.
 * Uses seal.ext.sleep if available, otherwise falls back to setTimeout.
 */
async function sendAITurnsWithDelay(autoTurns, ctx, msg, turnLabels) {
  const delayLower = seal.ext.getIntConfig(ext, "AI暂停时长下限");
  const delayUpper = seal.ext.getIntConfig(ext, "AI暂停时长上限");
  const lowerSec = Math.max(0, delayLower);
  const upperSec = Math.max(lowerSec + 1, delayUpper);
  const minMs = lowerSec * 1000;
  const maxMs = upperSec * 1000;
  const rangeMs = maxMs - minMs;
  const pictmode = seal.ext.getIntConfig(ext, "pictmode");
  console.log('UI:1002', `[sendAITurnsWithDelay] pictmode=${pictmode} turns=${autoTurns.length} fetchAvail=${typeof fetch !== 'undefined'}`);

  for (let i = 0; i < autoTurns.length; i++) {
    const text = autoTurns[i];
    if (!text || !text.trim()) continue;

    const label = (turnLabels && turnLabels[i]) || `AI行动 ${i + 1}`;
    let sent = false;

    if (pictmode === 1 && typeof fetch !== 'undefined') {
      try {
        const baseUrl2 = getPvpServerUrl();
        const renderUrl = `${baseUrl2}/api/render`;
        console.log('UI:1002', `[sendAITurnsWithDelay] 请求图片渲染 #${i} url=${renderUrl} text_len=${text.length}`);
        const resp = await backendFetch(`${baseUrl2}/api/render`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text }),
        });
        console.log('UI:1002', `[sendAITurnsWithDelay] 渲染响应 #${i} status=${resp.status} ok=${resp.ok}`);
        if (resp.ok) {
          const data = await resp.json();
          console.log('UI:1002', `[sendAITurnsWithDelay] 渲染返回 #${i} keys=${Object.keys(data).join(',')} images=${data.images ? data.images.length : 'N/A'}`);
          if (data.images && data.images.length > 0) {
            for (const b64 of data.images) {
              console.log('UI:1002', `[sendAITurnsWithDelay] 发送CQ图片 #${i} base64_len=${b64.length}`);
              seal.replyToSender(ctx, msg, `[CQ:image,file=base64://${b64}]`);
            }
            sent = true;
          }
        }
      } catch(e) {
        console.log('UI:1002', `[sendAITurnsWithDelay] 渲染异常 #${i}: ${e.message || e}，回退文本`);
      }
    }

    if (!sent) {
      console.log('UI:1002', `[sendAITurnsWithDelay] 文本发送 #${i} text_len=${text.length}`);
      seal.replyToSender(ctx, msg, text);
    }

    // Delay between turns (not after the last one)
    if (i < autoTurns.length - 1 && rangeMs > 0) {
      const delayMs = minMs + Math.floor(Math.random() * rangeMs);
      if (typeof seal.ext.sleep === 'function') {
        await seal.ext.sleep(delayMs);
      } else {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
  }
}

// ── Panel & page separators for message formatting ──
const PANEL_SEP = '\n===================\n';
const PAGE_SEP = '【分页符】';

/**
 * Send turn message chunks with configurable delays between them.
 * Uses the same AI delay config items as sendAITurnsWithDelay.
 * @param {object} ctx - seal context
 * @param {object} msg - seal message
 * @param {string[]} chunks - message chunks to send
 */
async function sendTurnMessages(ctx, msg, chunks) {
  const delayLower = seal.ext.getIntConfig(ext, "AI暂停时长下限");
  const delayUpper = seal.ext.getIntConfig(ext, "AI暂停时长上限");
  const lowerSec = Math.max(0, delayLower);
  const upperSec = Math.max(lowerSec + 1, delayUpper);
  const minMs = lowerSec * 1000;
  const maxMs = upperSec * 1000;
  const rangeMs = maxMs - minMs;
  const pictmode = seal.ext.getIntConfig(ext, "pictmode");

  // Flatten chunks into pages: split by 【分页符】 within each chunk
  const pages = [];
  for (const c of chunks) {
    if (!c || !c.trim()) continue;
    const sub = c.split(PAGE_SEP);
    for (const s of sub) {
      if (s.trim()) pages.push(s.trim());
    }
  }

  console.log('UI:1002', `[sendTurnMessages] pictmode=${pictmode} chunks=${chunks.length} pages=${pages.length} fetchAvail=${typeof fetch !== 'undefined'}`);
  for (let i = 0; i < pages.length; i++) {
    let text = pages[i];

    if (pictmode === 1 && typeof fetch !== 'undefined') {
      try {
        const baseUrl2 = getPvpServerUrl();
        const renderUrl = `${baseUrl2}/api/render`;
        console.log('UI:1002', `[sendTurnMessages] 请求图片渲染 page=${i} url=${renderUrl} text_len=${text.length}`);
        const resp = await backendFetch(renderUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text }),
        });
        console.log('UI:1002', `[sendTurnMessages] 渲染响应 page=${i} status=${resp.status} ok=${resp.ok}`);
        if (resp.ok) {
          const data = await resp.json();
          if (data.images && data.images.length > 0) {
            for (const b64 of data.images) {
              seal.replyToSender(ctx, msg, `[CQ:image,file=base64://${b64}]`);
            }
            // Delay between pages in image mode
            if (i < pages.length - 1 && rangeMs > 0) {
              await _delayMs(minMs, maxMs, rangeMs);
            }
            continue;
          }
        }
      } catch(e) {
        console.log('UI:1002', `[sendTurnMessages] 渲染异常 page=${i}: ${e.message || e}`);
      }
    }

    // Text fallback: show =================== as-is
    seal.replyToSender(ctx, msg, text);
    if (i < pages.length - 1 && rangeMs > 0) {
      await _delayMs(minMs, maxMs, rangeMs);
    }
  }
}

function _delayMs(minMs, maxMs, rangeMs) {
  const delayMs = minMs + Math.floor(Math.random() * rangeMs);
  if (typeof seal.ext.sleep === 'function') {
    return seal.ext.sleep(delayMs);
  }
  return new Promise(resolve => setTimeout(resolve, delayMs));
}

/**
 * Send text as image when pictmode=1, otherwise fallback to text reply.
 * @param {object} ctx - seal context
 * @param {object} msg - seal message
 * @param {string} text - the text content to send (may contain PAGE_SEP for multi-image)
 * @returns {Promise<boolean>} true if sent as image(s), false if text fallback
 */
async function sendAsImage(ctx, msg, text) {
  const pictmode = seal.ext.getIntConfig(ext, "pictmode");
  if (pictmode === 1 && typeof fetch !== 'undefined') {
    try {
      // Split by PAGE_SEP for multi-page images
      const pages = text.split(PAGE_SEP).filter(s => s.trim());
      let sentAny = false;
      for (const page of pages) {
        const baseUrl = getPvpServerUrl();
        const renderUrl = `${baseUrl}/api/render`;
        console.log('UI:1002', `[sendAsImage] 请求图片渲染 url=${renderUrl} text_len=${page.length}`);
        const resp = await backendFetch(renderUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: page.trim() }),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.images && data.images.length > 0) {
            for (const b64 of data.images) {
              seal.replyToSender(ctx, msg, `[CQ:image,file=base64://${b64}]`);
            }
            sentAny = true;
            continue;
          }
        }
        // Fallback for this page
        seal.replyToSender(ctx, msg, page.trim());
      }
      return sentAny;
    } catch(e) {
      console.log('UI:1002', `[sendAsImage] 渲染异常: ${e.message || e}`);
    }
  }
  // Text fallback
  seal.replyToSender(ctx, msg, text);
  return false;
}

/**
 * Format battle message sections into pages with panel separators.
 * Each page can contain multiple panels separated by PANEL_SEP.
 * @param {Object} sections - { actionResult?, map?, roundInfo?, initiative?, statusLine?, turnPrompt? }
 * @param {Object} layout - { panelsPerPage?: number }
 * @returns {string[]} Array of page strings
 */
function formatBattleMessage(sections, layout = {}) {
  const panels = [];
  if (sections.actionResult) panels.push(sections.actionResult);
  if (sections.map) panels.push(sections.map);
  if (sections.roundInfo) panels.push(sections.roundInfo);
  if (sections.initiative) panels.push(sections.initiative);
  if (sections.statusLine) panels.push(sections.statusLine);
  if (sections.turnPrompt) panels.push(sections.turnPrompt);

  if (panels.length === 0) return [];

  const panelsPerPage = layout.panelsPerPage || 3;
  const pages = [];
  for (let i = 0; i < panels.length; i += panelsPerPage) {
    pages.push(panels.slice(i, i + panelsPerPage).join(PANEL_SEP));
  }
  return pages;
}

/** 统一迁移旧群变量；不读取旧配置值，避免旧安装再次启用本地模式。
 *  不清除历史本地战斗/角色数据，也不将它们恢复为后端战斗。 */
function getAutoMode(ctx) {
  const v = seal.vars.intGet(ctx, '$gAutoBattleMode');
  if (!v[1] || v[0] !== 2) seal.vars.intSet(ctx, '$gAutoBattleMode', 2);
  return 2;
}

/** 无后端战斗时直接返回；禁止读取旧本地状态继续结算。 */
function replyBackendBattleRequired(ctx, msg) {
  seal.replyToSender(ctx, msg,
    '当前没有Python后端战斗。本地模式0/1已停用。\n' +
    '请确认 battle_http_server.py 已启动，使用 .btast 或 .btastartfullai 开始战斗。');
  return seal.ext.newCmdExecuteResult(true);
}

/** 覆盖旧命令注册（包括热重载），保留可理解的迁移提示。 */
function makeRetiredLocalCmd(name) {
  const cmd = seal.ext.newCmdItemInfo();
  cmd.name = name;
  cmd.help = `.${name} 已停用。请使用Python后端战斗指令。`;
  cmd.solve = (ctx, msg) => {
    getAutoMode(ctx);
    seal.replyToSender(ctx, msg, `.${name} 属于已停用的本地战斗功能。\n` +
      '请使用 .btast 开始战斗、.tlist 查看先攻，物品操作使用 .a eat / .a give。');
    return seal.ext.newCmdExecuteResult(true);
  };
  return cmd;
}

// ============================================================
//  历史本地状态 / 后端响应缓存工具（保留共享读写与渲染函数）
// ============================================================

/** Get current combat state for a group */
function getCombatState(groupId) {
  const raw = ext.storageGet(`combat_state_${groupId}`);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch(e) { return null; }
}
function setCombatState(groupId, state) {
  ext.storageSet(`combat_state_${groupId}`, JSON.stringify(state));
}

/** Get initiative order for a group */
function getInitiative(groupId) {
  const raw = ext.storageGet(`combat_initiative_${groupId}`);
  if (!raw) return [];
  try { return JSON.parse(raw); } catch(e) { return []; }
}
function setInitiative(groupId, list) {
  ext.storageSet(`combat_initiative_${groupId}`, JSON.stringify(list));
}

/**
 * Format initiative table with merged display for same-name summons.
 * Consecutive entries sharing the same `summonGroup` are merged into one line.
 * @returns {string} formatted initiative table
 */
function formatInitiativeTable(initList, hpStore) {
  if (!initList || initList.length === 0) return '';
  // Build merged structure: [{ baseEntry, entries: [{entry, actionNum}] }]
  const merged = [];
  for (const e of initList) {
    const groupKey = e.summonGroup || null;
    const last = merged.length > 0 ? merged[merged.length - 1] : null;
    if (groupKey && last && last.groupKey === groupKey) {
      last.entries.push(e);
    } else {
      merged.push({ groupKey, entries: [e] });
    }
  }
  let out = '';
  let displayIdx = 0;
  for (const group of merged) {
    displayIdx++;
    const base = group.entries[0];
    const hp = hpStore && hpStore[base.userId] !== undefined ? hpStore[base.userId] : '?';
    if (group.entries.length === 1) {
      out += `  ${displayIdx}. ${base.name} D100=${base.initRoll}/DEX=${base.dex} ${rankText(null, base.initRank)} HP:${hp}\n`;
    } else {
      const names = group.entries.map((e, j) => `${e.name} (行动${j + 1})`).join(' / ');
      out += `  ${displayIdx}. ${names} D100=${base.initRoll}/DEX=${base.dex} ${rankText(null, base.initRank)} HP:${hp}\n`;
    }
  }
  return out;
}

/** Get per-character action counts */
function getActions(groupId) {
  const raw = ext.storageGet(`combat_actions_${groupId}`);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch(e) { return {}; }
}
function setActions(groupId, data) {
  ext.storageSet(`combat_actions_${groupId}`, JSON.stringify(data));
}

// ── 控制状态常量 ──
const CONTROL_STATUS_TYPES = ['沉默','缴械','击晕','禁锢','隔离','减速','飞行'];

/** Combined active buffs: physical buff/debuff effects plus a freshly derived
 *  live view from covering zones. Zone views are never stored in effects and
 *  never cached — membership follows the current position. */
function getActiveBuffs(gid, uid) {
  const effects = JSON.parse(ext.storageGet(`combat_effects_${gid}`) || '[]');
  const physical = effects.filter(e =>
    (e.type === 'buff' || e.type === 'debuff') &&
    e.targetUserId === uid &&
    (e.remainingRounds || 0) !== 0
  );
  const views = zoneBuffViews(gid, uid, effects);
  return views.length ? physical.concat(views) : physical;
}

/** Is uid currently isolated? Reads physical effects only (no recursion). */
function hasPhysicalIsolation(effects, uid) {
  return effects.some(e =>
    (e.type === 'buff' || e.type === 'debuff') &&
    e.auxType === '隔离' &&
    e.targetUserId === uid &&
    (e.remainingRounds || 0) !== 0
  );
}

/** Current center of a zone; follow-zones read the caster position live. */
function zoneCenter(gid, eff) {
  if (!eff.centerFollows || !eff.sourceUserId) return eff.center || 'A1';
  const mapRaw = ext.storageGet(`combat_map_${gid}`);
  if (mapRaw) {
    try {
      const md = JSON.parse(mapRaw);
      for (const [c, occ] of Object.entries(md.occupants || {})) {
        if (occ === eff.sourceUserId) return c;
      }
    } catch (e) {}
  }
  return eff.center || 'A1';
}

/** Is uid inside a zone's current area and allowed by its 客体 filter? */
function zoneCoversUid(gid, eff, uid) {
  const radius = eff.radius || 0;
  if (radius <= 0) return false;
  const il = getInitiative(gid);
  const entry = il.find(e => e.userId === uid);
  if (!entry || !entry.coord) return false;
  if (!zoneIncludes(eff.filter === undefined ? 35 : eff.filter, uid, eff.sourceUserId, gid)) {
    return false;
  }
  const cp = parseCoord(zoneCenter(gid, eff));
  const ep = parseCoord(entry.coord);
  if (!cp || !ep) return false;
  return Math.max(Math.abs(ep.col - cp.col), Math.abs(ep.row - cp.row)) <= radius;
}

/** Live, read-only buff views granted by zones covering uid.
 *  Non-stackable zones dedupe by (spellName, effectKey, auxType). */
function zoneBuffViews(gid, uid, effectsIn) {
  const effects = effectsIn || JSON.parse(ext.storageGet(`combat_effects_${gid}`) || '[]');
  const zones = effects.filter(e => e.type === 'zone' && (e.remainingRounds || 0) !== 0);
  if (!zones.length) return [];
  if (hasPhysicalIsolation(effects, uid)) return [];
  const views = [];
  const seen = {};
  for (const eff of zones) {
    let auxType = eff.auxType || '';
    const skillMod = eff.skillMod || '';
    if (!auxType && !skillMod) continue;
    // Unsupported AUX is refused; a valid named modifier on the same zone stays.
    if (auxType && ZONE_UNSUPPORTED_AUX.indexOf(auxType) >= 0) auxType = '';
    if (!auxType && !skillMod) continue;
    if (eff.sourcePassive && hasPhysicalIsolation(effects, eff.sourceUserId)) continue;
    if (!zoneCoversUid(gid, eff, uid)) continue;
    const ident = `${eff.spellName || ''}|${eff.effectKey || ''}|${auxType}`;
    if (!eff.stackable) {
      if (seen[ident]) continue;
      seen[ident] = true;
    }
    views.push({
      type: 'buff', remainingRounds: eff.remainingRounds, skillMod,
      auxType, auxVal: eff.auxVal || '', auxCode: eff.auxCode || 0,
      sourceUserId: eff.sourceUserId, targetUserId: uid,
      spellName: eff.spellName || '', spellIndex: eff.spellIndex || 0,
      effectKey: eff.effectKey || '', stackable: eff.stackable || 0,
      sourceZone: true,
    });
  }
  return views;
}

const ZONE_UNSUPPORTED_AUX = ['免疫一次伤害', '反应惩罚骰',
  '沉默','缴械','击晕','禁锢','隔离','减速','飞行',
  '行动力+','行动力-','移动力+','移动力-','MOV+','MOV-',
  '受到伤害上限','受到伤害减免阈值'];
function hasStatus(gid, uid, statusName) {
  return getActiveBuffs(gid, uid).some(b => b.auxType === statusName);
}
function canMove(gid, uid) { return !hasStatus(gid, uid, '禁锢') && !hasStatus(gid, uid, '击晕'); }
function canBasicAttack(gid, uid) { return !hasStatus(gid, uid, '缴械') && !hasStatus(gid, uid, '击晕'); }
function canCastSkill(gid, uid) { return !hasStatus(gid, uid, '沉默') && !hasStatus(gid, uid, '击晕'); }
function canReactJS(gid, uid) { return !hasStatus(gid, uid, '击晕'); }
function isFlying(gid, uid) {
  const il = getInitiative(gid);
  const entry = il.find(e => e.userId === uid);
  if (!(entry && entry.isSummon) && ext.storageGet(`hs_transformed_${uid}`) !== '1') return false;
  if (entry && entry.flying) return true;
  const ch = getChData(gid, uid);
  if (ch && (ch.attrs['飞行'] || 0)) return true;
  return getActiveBuffs(gid, uid).some(b => b.auxType === '飞行');
}
function calcEffectiveMOV(gid, uid) {
  const ch = getChData(gid, uid);
  let base = ch ? (ch.attrs['MOV'] ?? ch.attrs['行动力'] ?? 8) : 8;
  if (ch && ch.attrs['分离行动力移动力']) base = ch.attrs['移动力'] || base;
  // Named MOV/行动力/移动力 modifiers from buffs and live zone auras
  base += applyBuffAttrMod(gid, uid, 'MOV');
  // Zone 属性削减 penalties (live, non-destructive)
  base += zoneAttrPenalty(gid, uid, 'MOV');
  if (isFlying(gid, uid)) base += 8;
  // Slow — simplified
  return Math.max(0, Math.floor(base));
}
function calcMainActions(gid, uid) {
  const ch = getChData(gid, uid);
  if (ch && ch.attrs['无主动行动']) return 0;
  const baseActs = ch ? (ch.attrs['额外行动数'] ?? ch.attrs['回合行动数'] ?? 0) : 0;
  return Math.max(1, Math.floor((calcEffectiveMOV(gid, uid) + 1) / 5) + baseActs);
}

/** Format a grid coordinate e.g. A1 -> {col:0, row:0} */
function parseCoord(s) {
  const m = s.match(/^([A-Z])(\d+)$/i);
  if (!m) return null;
  return { col: m[1].toUpperCase().charCodeAt(0) - 65, row: parseInt(m[2]) - 1 };
}
function formatCoord(col, row) { return `${String.fromCharCode(65 + col)}${row + 1}`; }

/** Check if a target is within melee range (5x5 square centered on attacker).
 *  Chebyshev distance ≤ 2 in both axes. */
function isInMeleeRange(attackerCoord, targetCoord) {
  const a = parseCoord(attackerCoord);
  const t = parseCoord(targetCoord);
  if (!a || !t) return false;
  return Math.abs(a.col - t.col) <= 2 && Math.abs(a.row - t.row) <= 2;
}

/** Get a character's faction from the initiative list.
 *  Returns team string ('Y','X','Z',etc.) or null if not found. */
function getCharFaction(groupId, userId) {
  const initList = getInitiative(groupId);
  const entry = initList.find(e => e.userId === userId);
  return entry ? entry.team : null;
}

/** Check if a cell can be entered by a character, considering faction-based obstacles.
 *  Different-faction characters block each other's cells. */
function canEnterCell(mapData, groupId, coord, userId) {
  if (!mapData || !mapData.occupants) return true;
  const occ = mapData.occupants[coord];
  if (!occ) return true;  // cell is empty
  // Check if occupant is the same user
  if (occ === userId) return true;
  // Check faction compatibility
  const myFaction = getCharFaction(groupId, userId);
  if (!myFaction) return true;  // not in initiative, allow
  // Find the occupant's faction — occupant might be stored as userId or as serial
  let occUserId = occ;
  // If occ is a serial like "Y1", find the userId from initiative
  const initList = getInitiative(groupId);
  const occEntry = initList.find(e => e.userId === occ || (e.name && e.name === occ));
  if (occEntry) occUserId = occEntry.userId;
  else {
    // occ might be a serial or summon/craft ID — look it up in map occupants
    // For NPCs/summons, check if the stored value contains faction prefix
    const occAsStr = String(occ);
    if (occAsStr.startsWith(myFaction)) return true;  // same faction
    // If it's a different faction prefix, block
    const factionPrefixes = ['Y','X','Z'];
    for (const fp of factionPrefixes) {
      if (fp !== myFaction && occAsStr.startsWith(fp)) return false;
    }
    return true;  // allow for non-faction entities (summons, crafts)
  }
  const occFaction = getCharFaction(groupId, occUserId);
  if (!occFaction) return true;
  return occFaction === myFaction;
}

/** Format map state as logai-compatible markdown for image rendering */
function formatMapForLogai(groupId) {
  const raw = ext.storageGet(`combat_map_${groupId}`);
  if (!raw) return '';
  const m = JSON.parse(raw);
  let md = `【标题】战斗地图 (${m.width}×${m.height})\n\n`;
  md += '|   ';
  for (let c = 0; c < m.width; c++) md += `| ${String.fromCharCode(65 + c)} `;
  md += '|\n';
  md += '|';
  for (let c = 0; c <= m.width; c++) md += '---|';
  md += '\n';
  for (let r = m.height - 1; r >= 0; r--) {
    md += `| **${r+1}** `;
    for (let c = 0; c < m.width; c++) {
      const coord = formatCoord(c, r);
      if (m.obstacles[coord]) md += '| ██ ';
      else if (m.occupants[coord]) md += `| ${m.occupants[coord]} `;
      else md += '|   ';
    }
    md += '|\n';
  }
  return md;
}

/** Try to render map as image via logai backend. Falls back to text grid.
 *  Requires logai_server_release.py running on localhost:8000. */
async function renderMapImage(groupId) {
  const md = formatMapForLogai(groupId);
  if (!md) return '暂无地图。';
  try {
    // Attempt to call logai image API
    if (typeof fetch !== 'undefined') {
      const resp = await backendFetch('http://127.0.0.1:8000/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: md + '\n【主题：赛博】', title: 'combat_map', group_id: groupId }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return `[地图图片] ${data.url || '(正在生成...)'}\n(文本版见下方)\n${renderMap(groupId)}`;
      }
    }
  } catch (e) {
    // Fall back to text rendering
  }
  return renderMap(groupId);
}

/** Render combat map as text grid. Occupants are labelled by serial (e.g. Y1) when available. */
function renderMap(groupId) {
  const raw = ext.storageGet(`combat_map_${groupId}`);
  if (!raw) return '暂无地图。请使用 .bta map [宽*高] 创建。';
  const m = JSON.parse(raw);

  // Build uid→serial lookup from stored initiative
  const uidToLabel = {};
  const initRaw = ext.storageGet(`combat_initiative_${groupId}`);
  if (initRaw) {
    try {
      const il = JSON.parse(initRaw);
      for (const e of il) {
        const label = e.serial || e.name || '';
        if (label) uidToLabel[e.userId] = label;
      }
    } catch(e) {}
  }

  /** Get a 3-char display label for an occupant uid. */
  function occupantLabel(uid) {
    if (uidToLabel[uid]) {
      const s = uidToLabel[uid];
      return s.length > 3 ? s.slice(0, 3) : s.padEnd(3);
    }
    return uid.length > 3 ? uid.slice(0, 3) : uid.padEnd(3);
  }

  let out = `地图 ${m.width}×${m.height} 入口: A${m.entryRow}\n\`\`\`\n`;
  out += '   ';
  for (let c = 0; c < m.width; c++) out += ` ${String.fromCharCode(65 + c)} `;
  out += '\n';
  for (let r = m.height - 1; r >= 0; r--) {
    out += `${(r+1).toString().padStart(2)} `;
    for (let c = 0; c < m.width; c++) {
      const coord = formatCoord(c, r);
      if (m.obstacles[coord]) { out += '[██]'; }
      else if (m.occupants[coord]) {
        out += `[${occupantLabel(m.occupants[coord])}]`;
      } else { out += '[  ]'; }
    }
    out += `\n`;
  }
  out += '```';
  return out;
}

// 退役本地实现见 Git 历史；当前仅支持后端模式。
const cmdBtaStartFull2 = seal.ext.newCmdItemInfo();
cmdBtaStartFull2.name = 'btastartfull2';
cmdBtaStartFull2.help =
  '.btastartfull2 // .setab 2 PvP模式开始战斗（Python后端）\n' +
  '.btast / .btastt2 / .btastart / .btastartfull  // 兼容别名\n' +
  '.btast TEAM1 vs TEAM2  // 多人PvP格式：两队使用空格分隔的序号或TN战队别名\n' +
  '使用前确保 battle_http_server.py 已启动';
cmdBtaStartFull2.solve = (ctx, msg, cmdArgs) => {
  if (replySettlementPending(ctx, msg)) return seal.ext.newCmdExecuteResult(true);
  getAutoMode(ctx);
  const mctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
  const gid = getGid(ctx);
  const rawArgs = (cmdArgs.cleanArgs || '').trim();
  console.log('UI:1002', `[DEBUG btast] cmdBtaStartFull2 入口 rawArgs="${rawArgs}"`);

  // ── New multi-PvP format: .btast TEAM1 vs TEAM2 ──
  const vsMatch = rawArgs.match(/^(.+)\s+vs\s+(.+)$/i);
  console.log('UI:1002', `[DEBUG btast] vsMatch=${!!vsMatch} groups=${vsMatch ? JSON.stringify(vsMatch.slice(1)) : 'null'}`);
  if (vsMatch) {
    const leftTokens = vsMatch[1].split(/\s+/).filter(t => t.length > 0);
    const rightTokens = vsMatch[2].split(/\s+/).filter(t => t.length > 0);

    if (leftTokens.length < 1 || rightTokens.length < 1) {
      seal.replyToSender(ctx, msg, '用法：.btast TEAM1的全体 vs TEAM2的全体\n每侧至少1个角色序号或战队编号。');
      return seal.ext.newCmdExecuteResult(true);
    }

    // Resolve TN aliases from local team cache
    const teamCacheRaw = ext.storageGet('pvp_teams_cache');
    let teamCache = {};
    if (teamCacheRaw) { try { teamCache = JSON.parse(teamCacheRaw); } catch(e) {} }

    function resolveTokens(tokens) {
      const result = [];
      for (const t of tokens) {
        const upper = t.toUpperCase();
        if (teamCache[upper] && Array.isArray(teamCache[upper].members)) {
          result.push(...teamCache[upper].members);
        } else {
          result.push(upper);
        }
      }
      return result;
    }

    const teamA = resolveTokens(leftTokens);
    const teamB = resolveTokens(rightTokens);

    // Build player_bindings: use reverse mappings from .as command.
    // .as stores bta_serial_<serial> → [userId, ...] for each binding,
    // so we can collect ALL player bindings without requiring .bta int.
    const playerBindings = {};
    const allSerials = [...teamA, ...teamB];
    for (const serial of allSerials) {
      const revKey = `bta_serial_${gid}_${serial}`;
      const revRaw = ext.storageGet(revKey);
      if (!revRaw) continue;
      try {
        const userIds = JSON.parse(revRaw);
        if (!Array.isArray(userIds)) continue;
        for (const uid of userIds) {
          if (!playerBindings[uid]) playerBindings[uid] = [];
          if (!playerBindings[uid].includes(serial)) {
            playerBindings[uid].push(serial);
          }
        }
      } catch(e) {}
    }

    // ── Build full_bindings from .asfull storage ──
    const fullBindings = {};
    for (const [uid, serials] of Object.entries(playerBindings)) {
      const fullKey = `bta_asfull_${gid}_${uid}`;
      const fullRaw = ext.storageGet(fullKey);
      if (!fullRaw) continue;
      try {
        const fullList = JSON.parse(fullRaw);
        if (!Array.isArray(fullList)) continue;
        for (const serial of serials) {
          if (fullList.includes(serial)) {
            if (!fullBindings[uid]) fullBindings[uid] = [];
            if (!fullBindings[uid].includes(serial)) {
              fullBindings[uid].push(serial);
            }
          }
        }
      } catch(e) {}
    }

    const requestData = {
      group_id: String(gid),
      mode: 'multi_pvp',
      team_a: teamA,
      team_b: teamB,
      player_bindings: playerBindings,
      full_bindings: fullBindings,
      map_size: '10x10',
    };

    // ── Inject pre-configured AI overrides (from .setaiact outside battle) ──
    const aiOverridesKey = `ai_overrides_${gid}`;
    const storedOverridesRaw = ext.storageGet(aiOverridesKey);
    if (storedOverridesRaw) {
      try {
        const storedOverrides = JSON.parse(storedOverridesRaw);
        if (storedOverrides && Object.keys(storedOverrides).length > 0) {
          requestData.ai_overrides = storedOverrides;
        }
      } catch (e) {}
    }

    console.log('UI:1002', `[DEBUG btast] 发送 /api/pvp/create: mode=${requestData.mode} team_a=${JSON.stringify(teamA)} team_b=${JSON.stringify(teamB)} bindings=${JSON.stringify(Object.keys(playerBindings))}`);

    const aDisp = teamA.join('+');
    const bDisp = teamB.join('+');
    seal.replyToSender(ctx, msg, `Y队：${aDisp} vs X队：${bDisp}\n正在连接 Python 后端...`);

    pvpFetch('/api/pvp/create', requestData).then(async result => {
      console.log('UI:1002', `[DEBUG btast] 响应: error=${result.error} bid=${result.battle_id} outLen=${(result.output||'').length}`);
      if (!result.error) {
        console.log('UI:1002', `[DEBUG btast] output预览: ${(result.output || '').substring(0, 400)}`);
      }
      if (result.error) {
        seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
        return;
      }
      ext.storageSet(`pvp_battle_${gid}`, result.battle_id);
      // Clear consumed AI overrides
      ext.storageSet(aiOverridesKey, '');
      if (result.initiative) setInitiative(gid, result.initiative);
      if (result.map) ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
      // Display via sendTurnMessages for pictmode support
      const chunksMpv = [];
      let outMpv = result.output || '';
      if (result.controlled_characters) {
        outMpv += '\n\n【玩家绑定】';
        for (const [pid, chars] of Object.entries(result.controlled_characters)) {
          const names = chars.map(c => { const base = c.serial ? `【${c.serial}】${c.name}` : c.name; return c.count > 1 ? `${base} ×${c.count}` : base; }).join(', ');
          outMpv += `\n  ${pid}: ${names}`;
        }
      }
      if (outMpv.trim()) chunksMpv.push(outMpv.trim());
      await sendTurnMessages(ctx, msg, chunksMpv);
      // Sync HP
      if (result.characters) {
        const hpStore = {};
        for (const [uid, info] of Object.entries(result.characters)) {
          hpStore[uid] = info.hp;
          hpStore['mp_' + uid] = info.mp;
          hpStore['san_' + uid] = info.san;
        }
        setCombatHP(gid, hpStore);
      }
    });

    return seal.ext.newCmdExecuteResult(true);
  }

  // ── Old PvP format: .btastartfull2 (no args, uses existing map/initiative) ──
  console.log('UI:1002', `[DEBUG btast] vsMatch失败，进入旧PvP格式路径 rawArgs="${rawArgs}"`);

  // Collect player character data
  const playerData = serializeCharacterForEngine(ctx);

  // Build request: send map, initiative, and character data
  const mapRaw = ext.storageGet(`combat_map_${gid}`);
  let mapData = null;
  if (mapRaw) { try { mapData = JSON.parse(mapRaw); } catch(e) {} }
  if (!mapData) {
    seal.replyToSender(ctx, msg, '请使用 .btast Y1 Y2 vs Y3 Y4 格式开始战斗。旧本地地图指令已停用。');
    return seal.ext.newCmdExecuteResult(true);
  }

  const initList = getInitiative(gid);
  if (initList.length < 2) {
    seal.replyToSender(ctx, msg, '请使用 .btast Y1 Y2 vs Y3 Y4 格式开始战斗。旧本地先攻指令已停用。');
    return seal.ext.newCmdExecuteResult(true);
  }

  // Collect character data for all participants
  const characters = {};
  // We can only get ctx for the current player. For other players,
  // we send the basic info we have from initiative.
  for (const e of initList) {
    if (e.userId === ctx.player.userId) {
      characters[e.userId] = playerData;
    } else {
      // For other players: minimal data — Python fills from chData by name/serial
      characters[e.userId] = {
        uid: e.userId,
        name: e.name || e.userId,
        serial: '',
        attrs: { '敏捷': e.dex || 50 },
        str_attrs: {},
      };
    }
  }

  const requestData = {
    group_id: String(gid),
    mode: 'pvp',
    map: mapData,
    initiative: initList,
    characters: characters,
  };

  // ── Inject pre-configured AI overrides (from .setaiact outside battle) ──
  const aiOverridesKey2 = `ai_overrides_${gid}`;
  const storedOverridesRaw2 = ext.storageGet(aiOverridesKey2);
  if (storedOverridesRaw2) {
    try {
      const storedOverrides2 = JSON.parse(storedOverridesRaw2);
      if (storedOverrides2 && Object.keys(storedOverrides2).length > 0) {
        requestData.ai_overrides = storedOverrides2;
      }
    } catch (e) {}
  }

  // ── Inject pre-configured full bindings (from .asfull outside battle) ──
  const fullBindingsPvp = {};
  const currentPlayerUid = ctx.player.userId;
  const fullKeyPvp = `bta_asfull_${gid}_${currentPlayerUid}`;
  const fullRawPvp = ext.storageGet(fullKeyPvp);
  if (fullRawPvp) {
    try {
      const fullList = JSON.parse(fullRawPvp);
      if (Array.isArray(fullList) && fullList.length > 0) {
        fullBindingsPvp[currentPlayerUid] = fullList;
      }
    } catch(e) {}
  }
  if (Object.keys(fullBindingsPvp).length > 0) {
    requestData.full_bindings = fullBindingsPvp;
  }

  seal.replyToSender(ctx, msg, '正在连接 Python 后端...');
  pvpFetch('/api/pvp/create', requestData).then(async result => {
    if (result.error) {
      seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
      return;
    }
    // Store battle_id
    ext.storageSet(`pvp_battle_${gid}`, result.battle_id);
    // Clear consumed AI overrides
    ext.storageSet(aiOverridesKey2, '');
    // Sync state
    if (result.initiative) setInitiative(gid, result.initiative);
    if (result.map) ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
    // Display initial info via sendTurnMessages for pictmode support
    const chunksOld = [];
    if (result.output && result.output.trim()) chunksOld.push(result.output.trim());
    const mapText2 = renderMap(gid);
    if (mapText2 && mapText2.trim()) chunksOld.push(mapText2.trim());
    await sendTurnMessages(ctx, msg, chunksOld);
    // Sync HP to local storage
    if (result.characters) {
      const hpStore = {};
      for (const [uid, info] of Object.entries(result.characters)) {
        hpStore[uid] = info.hp;
        hpStore['mp_' + uid] = info.mp;
        hpStore['san_' + uid] = info.san;
      }
      setCombatHP(gid, hpStore);
    }
  });

  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .btastartfullai <对手编号(s)> as <自己编号> [with <队友编号(s)>]
//  .setab 2 PvE 模式 — 使用 chData 数据，玩家操控指定角色 vs 指定对手
//  所有角色数据（HP/MP/技能等）均来自 characters_data_pvp.py（chData）
// ============================================================
const cmdBtaStartFullAI = seal.ext.newCmdItemInfo();
cmdBtaStartFullAI.name = 'btastartfullai';
cmdBtaStartFullAI.help =
  '.btastartfullai <对手编号(s)> as <自己编号> [with <队友编号(s)>]\n' +
  '  <对手编号(s)> : 敌方队伍魔法少女编号（如 Y1 Y2）\n' +
  '  as <自己编号> : 你操控的角色（该角色的所有数据来自 chData）\n' +
  '  with <队友编号(s)> : 追加AI队友\n' +
  '  所有角色数据均来自 chData，不使用你的角色卡数据。\n' +
  '例:\n' +
  '  .btastartfullai Y1 as Y2          // 你操控Y2 vs 对手Y1\n' +
  '  .btastartfullai Y3 as Y1 with Y2  // 你操控Y1 + AI队友Y2 vs 对手Y3\n' +
  '  .btastartfullai Y12 Y1 as Y9      // 你操控Y9 vs 对手Y12+Y1';
cmdBtaStartFullAI.solve = (ctx, msg, cmdArgs) => {
  if (replySettlementPending(ctx, msg)) return seal.ext.newCmdExecuteResult(true);
  getAutoMode(ctx);
  const gid = getGid(ctx);
  const rawArgs = (cmdArgs.cleanArgs || '').split(/\s+/).filter(a => a.length > 0);

  // ── Parse syntax: <对手编号(s)> as <自己编号> [with <队友编号(s)>] ──
  const asIdx = rawArgs.findIndex(a => a.toLowerCase() === 'as');
  const withIdx = rawArgs.findIndex(a => a.toLowerCase() === 'with');

  // Serial numbers before 'as' or 'with' → opponents
  let mainEnd = rawArgs.length;
  if (asIdx >= 0) mainEnd = Math.min(mainEnd, asIdx);
  if (withIdx >= 0) mainEnd = Math.min(mainEnd, withIdx);
  const opponentSerials = rawArgs.slice(0, mainEnd).filter(a => /^[A-Za-z]\d+$/i.test(a));

  // 'as' designates which chData character the player IS
  let selfSerial = '';
  if (asIdx >= 0 && asIdx + 1 < rawArgs.length) {
    const candidate = rawArgs[asIdx + 1];
    if (/^[A-Za-z]\d+$/i.test(candidate)) {
      selfSerial = candidate.toUpperCase();
    }
  }
  // Default: if no 'as', use the first opponent serial as self (backward compat)
  if (!selfSerial && opponentSerials.length > 0) {
    selfSerial = opponentSerials[0];
    // Remove from opponents so it's not both self and opponent
    opponentSerials.splice(0, 1);
  }

  // 'with' adds AI allies (from chData)
  let allySerials = [];
  if (withIdx >= 0) {
    const rest = rawArgs.slice(withIdx + 1);
    for (const a of rest) {
      if (a.toLowerCase() === 'as') break;
      if (/^[A-Za-z]\d+$/i.test(a)) allySerials.push(a.toUpperCase());
    }
  }

  // Need at least self
  if (!selfSerial) {
    seal.replyToSender(ctx, msg,
      '请指定魔法少女编号。\n' +
      '用法：.btastartfullai <对手编号(s)> as <自己编号> [with <队友编号(s)>]\n' +
      '例：.btastartfullai Y12 as Y9  /  .btastartfullai Y3 as Y1 with Y2');
    return seal.ext.newCmdExecuteResult(true);
  }

  // If no opponents specified, opponent list is empty → Python will generate random opponents
  // Default 10x10 map
  const mapData = { width: 10, height: 10, entryRow: 5, obstacles: {}, occupants: {} };

  const requestData = {
    group_id: String(gid),
    mode: 'pve',
    map: mapData,
    opponent_serials: opponentSerials.map(s => s.toUpperCase()),
    self_serial: selfSerial.toUpperCase(),
    ally_serials: allySerials,
    player_uid: ctx.player.userId,
  };

  // ── Inject pre-configured AI overrides (from .setaiact outside battle) ──
  const aiOverridesKey3 = `ai_overrides_${gid}`;
  const storedOverridesRaw3 = ext.storageGet(aiOverridesKey3);
  if (storedOverridesRaw3) {
    try {
      const storedOverrides3 = JSON.parse(storedOverridesRaw3);
      if (storedOverrides3 && Object.keys(storedOverrides3).length > 0) {
        requestData.ai_overrides = storedOverrides3;
      }
    } catch (e) {}
  }

  // ── Inject pre-configured full bindings (from .asfull outside battle) ──
  const fullBindingsPve = {};
  const currentPlayerUidPve = ctx.player.userId;
  const fullKeyPve = `bta_asfull_${gid}_${currentPlayerUidPve}`;
  const fullRawPve = ext.storageGet(fullKeyPve);
  if (fullRawPve) {
    try {
      const fullList = JSON.parse(fullRawPve);
      if (Array.isArray(fullList) && fullList.length > 0) {
        fullBindingsPve[currentPlayerUidPve] = fullList;
      }
    } catch(e) {}
  }
  if (Object.keys(fullBindingsPve).length > 0) {
    requestData.full_bindings = fullBindingsPve;
  }

  const oppStr = opponentSerials.length > 0 ? opponentSerials.join(' ') : '随机';
  seal.replyToSender(ctx, msg,
    `对手: ${oppStr} | 玩家: ${selfSerial}` +
    (allySerials.length > 0 ? ` | 队友: ${allySerials.join(' ')}` : '') +
    `\n（所有角色数据来自 chData）\n正在连接 Python 后端...`);

  pvpFetch('/api/pvp/create', requestData).then(async result => {
    if (result.error) {
      seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
      return;
    }
    ext.storageSet(`pvp_battle_${gid}`, result.battle_id);
    // Clear consumed AI overrides
    ext.storageSet(aiOverridesKey3, '');
    ext.storageSet(`pvp_human_${gid}`, result.human_uid || ctx.player.userId);
    if (result.initiative) setInitiative(gid, result.initiative);
    if (result.map) ext.storageSet(`combat_map_${gid}`, JSON.stringify(result.map));
    const chunksAi = [];
    if (result.output && result.output.trim()) chunksAi.push(result.output.trim());
    await sendTurnMessages(ctx, msg, chunksAi);
    if (result.characters) {
      const hpStore = {};
      for (const [uid, info] of Object.entries(result.characters)) {
        hpStore[uid] = info.hp;
        hpStore['mp_' + uid] = info.mp;
        hpStore['san_' + uid] = info.san;
      }
      setCombatHP(gid, hpStore);
    }
  });

  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .bteam new/list/delete  — 固定战队管理
// ============================================================
const cmdBteam = seal.ext.newCmdItemInfo();
cmdBteam.name = 'bteam';
cmdBteam.help =
  '.bteam new <名称> <序号...>  // 创建固定战队\n' +
  '.bteam list                  // 查看全部战队\n' +
  '.bteam delete <TN>           // 删除自己创建的战队\n' +
  '战队创建后可用 TN（如 T1）在 .btast 中代替成员列表。';
cmdBteam.solve = (ctx, msg, cmdArgs) => {
  const args = (cmdArgs.cleanArgs || '').split(/\s+/).filter(a => a.length > 0);
  const sub = (args[0] || '').toLowerCase();
  const playerId = ctx.player.userId;

  if (sub === 'new') {
    const name = args[1] || '';
    const members = args.slice(2).map(s => s.toUpperCase()).filter(s => /^[A-Z]?\d+$/i.test(s));
    if (!name || members.length < 1) {
      seal.replyToSender(ctx, msg, '用法：.bteam new <名称> <序号1> <序号2> ...\n例：.bteam new 红队 Y1 Y2 Y3');
      return seal.ext.newCmdExecuteResult(true);
    }
    pvpFetch('/api/pvp/team/create', {
      player_id: playerId,
      name: name,
      members: members,
    }).then(result => {
      if (result.error) {
        seal.replyToSender(ctx, msg, `[战队] ${result.message}`);
        return;
      }
      const cacheRaw = ext.storageGet('pvp_teams_cache');
      let cache = {};
      if (cacheRaw) { try { cache = JSON.parse(cacheRaw); } catch(e) {} }
      cache[result.team_id] = { name: result.name, members: result.members };
      ext.storageSet('pvp_teams_cache', JSON.stringify(cache));
      seal.replyToSender(ctx, msg,
        `战队创建成功：${result.team_id}（${result.name}）\n成员：${result.members.join(' ')}`);
    });

  } else if (sub === 'list') {
    const baseUrl = getPvpServerUrl();
    backendFetch(`${baseUrl}/api/pvp/team/list`, { method: 'GET' })
      .then(r => r.json())
      .then(result => {
        if (result.error) {
          seal.replyToSender(ctx, msg, `[战队] ${result.message}`);
          return;
        }
        const cache = {};
        for (const t of (result.teams || [])) {
          cache[t.id] = { name: t.name, members: t.members };
        }
        ext.storageSet('pvp_teams_cache', JSON.stringify(cache));
        if (!result.teams || result.teams.length === 0) {
          seal.replyToSender(ctx, msg, '暂无战队。使用 .bteam new <名称> <序号...> 创建。');
        } else {
          let out = '── 固定战队列表 ──';
          for (const t of result.teams) {
            out += `\n  ${t.id}: ${t.name} — ${(t.members || []).join(' ')}`;
          }
          out += '\n\n在 .btast 中使用 TN 代替成员列表。';
          seal.replyToSender(ctx, msg, out);
        }
      }).catch(() => {
        const cacheRaw = ext.storageGet('pvp_teams_cache');
        if (cacheRaw) {
          try {
            const cache = JSON.parse(cacheRaw);
            const entries = Object.entries(cache);
            if (entries.length === 0) {
              seal.replyToSender(ctx, msg, '暂无战队。使用 .bteam new <名称> <序号...> 创建。');
            } else {
              let out = '=== 固定战队列表（缓存）===';
              for (const [id, info] of entries) {
                out += `\n  ${id}: ${info.name} — ${(info.members || []).join(' ')}`;
              }
              out += '\n\n在 .btast 中使用 TN 代替成员列表。\n（无法连接后端，显示的是本地缓存。）';
              seal.replyToSender(ctx, msg, out);
            }
          } catch(e) {
            seal.replyToSender(ctx, msg, '暂无战队且无法连接后端。');
          }
        } else {
          seal.replyToSender(ctx, msg, '暂无战队且无法连接后端。');
        }
      });

  } else if (sub === 'delete') {
    const teamId = (args[1] || '').toUpperCase();
    if (!teamId) {
      seal.replyToSender(ctx, msg, '用法：.bteam delete <TN>\n例：.bteam delete T1');
      return seal.ext.newCmdExecuteResult(true);
    }
    pvpFetch('/api/pvp/team/delete', {
      player_id: playerId,
      team_id: teamId,
    }).then(result => {
      if (result.error) {
        seal.replyToSender(ctx, msg, `[战队] ${result.message}`);
        return;
      }
      const cacheRaw = ext.storageGet('pvp_teams_cache');
      if (cacheRaw) {
        try {
          const cache = JSON.parse(cacheRaw);
          delete cache[teamId];
          ext.storageSet('pvp_teams_cache', JSON.stringify(cache));
        } catch(e) {}
      }
      seal.replyToSender(ctx, msg, result.message || `战队 ${teamId} 已删除。`);
    });

  } else {
    seal.replyToSender(ctx, msg, '用法：\n.bteam new <名称> <序号...>\n.bteam list\n.bteam delete <TN>');
  }
  return seal.ext.newCmdExecuteResult(true);
};
ext.cmdMap['bteam'] = cmdBteam;


// ============================================================
//  .alist  — 输出可用操作表
// ============================================================
const cmdAlist = seal.ext.newCmdItemInfo();
cmdAlist.name = 'alist';
cmdAlist.help = '.alist // 输出当前可用操作表（sN, .g, .u 等）';
cmdAlist.allowDelegate = true;
cmdAlist.solve = (ctx, msg, cmdArgs) => {
  const gid = getGid(ctx);
  const autoMode = getAutoMode(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);

  if (autoMode >= 2 && battleId) {
    const _alMctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
    const playerId = _alMctx.player ? _alMctx.player.userId : ctx.player.userId;
    const baseUrl = getPvpServerUrl();
    backendFetch(`${baseUrl}/api/pvp/${battleId}/alist?player_id=${encodeURIComponent(playerId)}`, { method: 'GET' })
      .then(r => r.json())
      .then(result => {
        if (result.error) {
          seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
          return;
        }
        let out = '';
        const chars = result.characters || [];
        for (const ch of chars) {
          out += `\n【${ch.name}${ch.serial ? '(' + ch.serial + ')' : ''} HP:${ch.hp}/${ch.hp_max} MP:${ch.mp}/${ch.mp_max}】`;
          out += `\n主动作(剩余${ch.actions['主动'] || 0}):`;
          for (const sk of ch.skills) {
            if (sk.timing.includes('主') || sk.index === 0) {
              const status = sk.available ? '' : ' [暂不可用]';
              const mpStr = sk.mp_cost > 0 ? ` MP:${sk.mp_cost}` : '';
              const skillDetail = sk.index === 0 ? ` [${sk.skill_name}=${sk.skill_val}]` : '';
              out += `\n  .s${sk.index}  ${sk.name}${mpStr}${skillDetail}${status}`;
            }
          }
          out += `\n附加动作(剩余${ch.actions['附加'] || 0}):`;
          out += `\n  .m <坐标>  — 移动`;
          for (const sk of ch.skills) {
            if (sk.timing.includes('附')) {
              const status = sk.available ? '' : ' [暂不可用]';
              const mpStr = sk.mp_cost > 0 ? ` MP:${sk.mp_cost}` : '';
              out += `\n  .s${sk.index}  ${sk.name}${mpStr}${status}`;
            }
          }
          out += `\n其他:`;
          out += `\n  .i end  — 结束回合`;
          if (ch.has_eat) out += '\n  .a eat  — 食用治疗物品';
          if (ch.has_craft) out += '\n  .g <物品名> @目标  — 转移制造物';
          if (ch.has_items) out += '\n  .u <物品名>  — 使用物品';
          out += '\n';
        }
        if (chars.length === 0) {
          out = '你当前没有操控任何角色。请使用 .as <序号> 加入战斗。';
        }
        seal.replyToSender(ctx, msg, out);
      });

  } else {
    seal.replyToSender(ctx, msg, '当前不在 .setab 2 战斗中。请先使用 .btast 开始战斗。');
  }
  return seal.ext.newCmdExecuteResult(true);
};
ext.cmdMap['alist'] = cmdAlist;


// ============================================================
//  .clist  — 输出战斗内人物列表
// ============================================================
const cmdClist = seal.ext.newCmdItemInfo();
cmdClist.name = 'clist';
cmdClist.help = '.clist // 输出当前战斗内人物列表（含控制者信息）';
cmdClist.allowDelegate = true;
cmdClist.solve = (ctx, msg, cmdArgs) => {
  const gid = getGid(ctx);
  const autoMode = getAutoMode(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);

  if (autoMode >= 2 && battleId) {
    const baseUrl = getPvpServerUrl();
    backendFetch(`${baseUrl}/api/pvp/${battleId}/clist`, { method: 'GET' })
      .then(r => r.json())
      .then(result => {
        if (result.error) {
          seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
          return;
        }
        let out = `── 第${result.round}回合 战斗角色列表 ──`;
        const chars = result.characters || [];
        const yChars = chars.filter(c => c.team === 'Y');
        const xChars = chars.filter(c => c.team === 'X');

        if (yChars.length > 0) {
          out += '\n[Y队]';
          for (const c of yChars) {
            const active = c.is_active ? ' ◀当前行动' : '';
            const summonTag = c.is_summon ? '(召)' : '';
            let ctrlStr = '';
            if (c.is_summon) {
              ctrlStr = c.owner_name ? `所属:${c.owner_name}` : '';
            } else if (c.controller_ids && c.controller_ids.length > 0) {
              ctrlStr = `控制:${c.controller_ids.join(',')}`;
            } else {
              ctrlStr = '控制:AI';
            }
            const nameStr = c.serial ? `【${c.serial}】${c.name}` : c.name;
            out += `\n  [${c.index}] ${nameStr}${summonTag} HP:${c.hp}/${c.hp_max} ${ctrlStr}${active}`;
          }
        }
        if (xChars.length > 0) {
          out += '\n[X队]';
          for (const c of xChars) {
            const active = c.is_active ? ' ◀当前行动' : '';
            const summonTag = c.is_summon ? '(召)' : '';
            let ctrlStr = '';
            if (c.is_summon) {
              ctrlStr = c.owner_name ? `所属:${c.owner_name}` : '';
            } else if (c.controller_ids && c.controller_ids.length > 0) {
              ctrlStr = `控制:${c.controller_ids.join(',')}`;
            } else {
              ctrlStr = '控制:AI';
            }
            const nameStr = c.serial ? `【${c.serial}】${c.name}` : c.name;
            out += `\n  [${c.index}] ${nameStr}${summonTag} HP:${c.hp}/${c.hp_max} ${ctrlStr}${active}`;
          }
        }
        if (chars.length === 0) {
          out += '\n（无存活角色）';
        }
        seal.replyToSender(ctx, msg, out);
      });

  } else {
    seal.replyToSender(ctx, msg, '当前不在 .setab 2 战斗中。请先使用 .btast 开始战斗。');
  }
  return seal.ext.newCmdExecuteResult(true);
};
ext.cmdMap['clist'] = cmdClist;


// ============================================================
//  .s0/.s1...  — 技能使用指令 (.setab 2)
//  语法: .s2 Y12 / .s2 @张三 / .s3 A1
// ============================================================
// ============================================================
//  法术系统 — 加载、执行、效果
// ============================================================

// Chinese number mapping for spell keys (技能一 through 技能二十)
const CN_NUMS = ['零','一','二','三','四','五','六','七','八','九','十',
  '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十'];

// Category letter mapping
const CAT_LETTERS = ['a','b','c','d','e','f'];

// Category type names
const CAT_NAMES = { 1:'伤害', 2:'护盾', 3:'回复', 4:'辅助', 5:'召唤', 6:'制造', 7:'引发', 0:'其他' };

// Standard auxiliary effect types (for dropdown-based parsing)
const AUX_EFFECT_TYPES = {
  1:'受到伤害百分比', 2:'受到伤害加值',
  3:'造成伤害百分比', 4:'伤害骰加值',
  5:'mp回复百分比', 6:'mp回复加值',
  7:'hp回复百分比', 8:'hp回复加值',
  9:'魔能消耗百分比', 10:'魔能消耗加值',
  11:'致死骰优势', 12:'致死骰劣势',
  13:'伤害骰优势', 14:'伤害骰劣势',
  15:'伤害成功率加减', 16:'伤害成功率奖励惩罚',
  17:'技能奖励骰', 18:'技能惩罚骰',
  19:'伤害骰倍增/倍减', 20:'技能值倍增/倍减',
  21:'暴击率', 22:'暴击值',
  33:'反应惩罚骰'
};
const AUX_EFFECT_NAMES_TO_CODE = {};
for (const [k, v] of Object.entries(AUX_EFFECT_TYPES)) {
  AUX_EFFECT_NAMES_TO_CODE[v] = parseInt(k);
}

// Spell timing names
const TIMING_NAMES = { 1:'被动', 2:'主动作', 3:'附加动作', 4:'反应' };

// Target type names (concatenated codes: "14" = 自身+敌方单体)
const TARGET_NAMES = { 1:'自身', 2:'友方单体', 3:'友方群体', 4:'敌方单体', 5:'敌方群体',
  12:'任意己方单体', 13:'自身+友方群体', 14:'自身+敌方单体', 15:'自身+敌方群体',
  124:'任意单体', 35:'领域内全体',
  25:'友方单体+敌方群体', 45:'敌方单体+敌方群体',
  125:'任意己方单体+敌方群体' };

/** Load all spells from a character card. Returns array of spell objects. */
function loadSpells(ctx) {
  const spells = [];
  for (let i = 1; i <= 20; i++) {
    const prefix = `技能${CN_NUMS[i]}`;
    const nameV = seal.vars.strGet(ctx, `${prefix}名称`);
    if (!nameV[1] || !nameV[0]) continue;  // No spell at this slot
    const spell = { index: i, name: nameV[0], effects: [] };
    // Read flat int/str attrs
    const intKeys = ['级别','类别','消耗mp','消耗san','熟练度','里程碑','吟唱回合','默认延续性'];
    // 时机 is read as string (concatenated codes: 1=被动,2=主动作,3=附加动作,4=反应, e.g. "23")
    const timingV = seal.vars.strGet(ctx, `${prefix}时机`);
    if (timingV[1]) spell['时机'] = timingV[0];
    for (const k of intKeys) {
      const v = seal.vars.intGet(ctx, `${prefix}${k}`);
      if (v[1]) spell[k] = v[0];
    }
    const strKeys = ['简介'];
    for (const k of strKeys) {
      const v = seal.vars.strGet(ctx, `${prefix}${k}`);
      if (v[1]) spell[k] = v[0];
    }
    // Defaults
    if (spell['级别'] === undefined) spell['级别'] = 1;
    if (spell['类别'] === undefined) spell['类别'] = 0;
    if (spell['时机'] === undefined) spell['时机'] = '2';  // default: 主动作 (string "2")
    if (spell['消耗mp'] === undefined) spell['消耗mp'] = 0;
    if (spell['消耗san'] === undefined) spell['消耗san'] = 0;
    if (spell['吟唱回合'] === undefined) spell['吟唱回合'] = 0;
    if (spell['默认延续性'] === undefined) spell['默认延续性'] = 0;

    // Parse categories: each letter (a-f) maps to one effect category.
    // The "类别" field stores the primary category number (1-6).
    // Additional categories are detected by the presence of letter-suffixed keys.
    // We scan letters a through f, and include those that have at least one
    // non-empty key (客体, 伤害骰, 护盾值, etc.).
    for (let ci = 0; ci < CAT_LETTERS.length; ci++) {
      const letter = CAT_LETTERS[ci];
      // Check if this category letter has any data
      const hasData = seal.vars.intGet(ctx, `${prefix}类别${letter}客体`)[1] ||
                      seal.vars.strGet(ctx, `${prefix}类别${letter}伤害骰`)[1] ||
                      seal.vars.strGet(ctx, `${prefix}类别${letter}护盾值`)[1] ||
                      seal.vars.strGet(ctx, `${prefix}类别${letter}回复hp`)[1] ||
                      seal.vars.strGet(ctx, `${prefix}类别${letter}技能加减值`)[1] ||
                      seal.vars.strGet(ctx, `${prefix}类别${letter}辅助效果`)[1] ||
                      seal.vars.strGet(ctx, `${prefix}类别${letter}其他辅助效果a`)[1] ||
                      seal.vars.intGet(ctx, `${prefix}类别${letter}召唤个数`)[1] ||
                      seal.vars.intGet(ctx, `${prefix}类别${letter}引发目标法术`)[1] ||
                      seal.vars.intGet(ctx, `${prefix}类别${letter}领域中心跟随`)[1] ||
                      seal.vars.strGet(ctx, `${prefix}类别${letter}每回合伤害骰`)[1];
      if (!hasData && ci > 0) continue;  // Only letter 'a' is mandatory
      // Determine category type (spec: 1伤害 2护盾 3回复 4辅助 5召唤 6制造 0其他)
      // An explicit 类别{letter}type on the card always wins, so a zone that
      // also carries AUX/skillMod stays type 8 instead of being inferred as 4.
      const storedType = seal.vars.intGet(ctx, `${prefix}类别${letter}type`);
      let catType;
      if (storedType[1] && storedType[0] > 0) {
        catType = storedType[0];
      } else if (ci === 0) {
        catType = spell['类别'] || 1;
      } else {
        // Infer from which keys exist
        const isZone = seal.vars.intGet(ctx, `${prefix}类别${letter}领域中心跟随`)[1] ||
          (seal.vars.strGet(ctx, `${prefix}类别${letter}每回合伤害骰`)[1] &&
           seal.vars.intGet(ctx, `${prefix}类别${letter}作用半径`)[1] > 0);
        if (seal.vars.strGet(ctx, `${prefix}类别${letter}伤害骰`)[1]) catType = 1;
        else if (seal.vars.strGet(ctx, `${prefix}类别${letter}护盾值`)[1]) catType = 2;
        else if (seal.vars.strGet(ctx, `${prefix}类别${letter}回复hp`)[1] ||
                 seal.vars.strGet(ctx, `${prefix}类别${letter}回复san`)[1] ||
                 seal.vars.strGet(ctx, `${prefix}类别${letter}回复mp`)[1]) catType = 3;
        else if (!isZone && (seal.vars.strGet(ctx, `${prefix}类别${letter}技能加减值`)[1] ||
                 seal.vars.strGet(ctx, `${prefix}类别${letter}辅助效果`)[1] ||
                 seal.vars.strGet(ctx, `${prefix}类别${letter}其他辅助效果a`)[1])) catType = 4;
        else if (seal.vars.intGet(ctx, `${prefix}类别${letter}召唤个数`)[1]) catType = 5;
        else if (seal.vars.intGet(ctx, `${prefix}类别${letter}引发目标法术`)[1]) catType = 7;
        else if (isZone) catType = 8;
        else catType = 0;
      }
      const eff = { type: catType, letter };
      const catIntKeys = ['客体','作用半径','可调节性','成功率','成功率奖惩骰',
        '可反应性','可贯穿性','致死值','致死值优劣','附加效果时长','持续回合',
        '引发目标法术','引发延迟回合','制造个数','制造花费回合数','领域中心跟随','触发HP比例',
        '可叠加','ally_safe'];
      for (const k of catIntKeys) {
        const v = seal.vars.intGet(ctx, `${prefix}类别${letter}${k}`);
        if (v[1]) eff[k] = v[0];
      }
      const catStrKeys = ['伤害骰','附加效果','护盾值','回复hp','回复san','回复mp',
        '技能加减值','辅助效果','辅助效果值','其他辅助效果a','辅助效果值a',
        '召唤个数','召唤物模板','制造物模板',
        '每回合伤害骰','吸血比例','属性削减'];
      for (const k of catStrKeys) {
        const v = seal.vars.strGet(ctx, `${prefix}类别${letter}${k}`);
        if (v[1]) eff[k] = v[0];
      }
      // Defaults
      if (eff['客体'] === undefined) eff['客体'] = 4;  // default: enemy single
      if (eff['作用半径'] === undefined) eff['作用半径'] = 0;
      if (eff['可反应性'] === undefined) eff['可反应性'] = (catType === 1) ? 1 : 0;
      if (eff['可贯穿性'] === undefined) eff['可贯穿性'] = (catType === 1) ? 1 : 0;
      if (eff['成功率'] === undefined) eff['成功率'] = 0;
      spell.effects.push(eff);
    }
    spells.push(spell);
  }
  return spells;
}

/** Reaction dice an attack effect imposes on the defender (this attack only).
 *  New AUX33 反应惩罚骰; legacy 技能惩罚骰 with a dice value ('p','p2') kept. */
function getReactionPenalty(eff) {
  const auxType = eff['辅助效果'] || eff['其他辅助效果a'] || '';
  const auxVal = String(eff['辅助效果值'] || eff['辅助效果值a'] || '').trim();
  if (!auxType) return '';
  if (AUX_EFFECT_NAMES_TO_CODE[auxType] === 33) return auxVal;
  if (auxType === '技能惩罚骰' && parseBpToken(auxVal) !== 0) return auxVal;
  return '';
}

/** Split a 客体 code string into tokens (longest-first, same as Python engine). */
function parseObjCodes(obj) {
  const s = String(obj === undefined ? 4 : obj).toUpperCase().trim();
  if (s === 'R' || s === 'RP') return [s];
  const codes = [];
  const table = ['135','125','124','45','35','25','24','15','14','13','12','5','4','3','2','1'];
  let i = 0;
  while (i < s.length) {
    let hit = null;
    for (const c of table) { if (s.startsWith(c, i)) { hit = c; break; } }
    if (hit) { if (codes.indexOf(hit) < 0) codes.push(hit); i += hit.length; }
    else i += 1;
  }
  return codes.length ? codes : ['4'];
}

/** Local-mode per-effect target kind: 'self', 'target', or unsupported note. */
function jsEffectTargetKinds(eff, hasTarget) {
  const codes = parseObjCodes(eff['客体']);
  const kinds = [];
  let note = '';
  const wantsSelf = codes.some(c => ['1','12','13','14','15','124','125'].indexOf(c) >= 0);
  const wantsEnemy = codes.some(c => ['4','24','14','124','125'].indexOf(c) >= 0);
  // '24' = 友方单体或敌方单体：本地模式按当前指定目标结算（可选本方）
  const allyOrEnemy = codes.indexOf('24') >= 0;
  const groupOnly = codes.some(c => ['3','5','35','45','135'].indexOf(c) >= 0);
  if (wantsSelf) kinds.push('self');
  if (allyOrEnemy && hasTarget) kinds.push('target');
  else if (wantsEnemy && hasTarget) kinds.push('target');
  if (wantsEnemy && !hasTarget) note += '  （未指定目标，跳过单体部分）';
  if (groupOnly) note += '  （本地单目标模式仅结算当前目标，群体/其他友方需后端模式）';
  return { kinds, note };
}

/** Execute a damage effect against a target. Returns { dmgValue, outText }.
 *  Supports DOT (持续回合>0 stores recurring damage), lifesteal (吸血),
 *  and knockback/stun (附加效果). */
function execDamageEffect(ctx, mctx, spell, eff, gid) {
  let out = '';
  const dmgDice = eff['伤害骰'] || '1d4';
  const pen = eff['可贯穿性'] || 0;
  const leth = eff['致死值'] || 0;
  const successRate = eff['成功率'] || 0;
  const canReact = eff['可反应性'] || 0;
  const dur = eff['持续回合'] || 0;
  const lifestealRatio = eff['吸血比例'] ? parseFloat(eff['吸血比例']) : 0;
  const dotDice = eff['每回合伤害骰'] || '';  // DOT: damage per round

  // If spell has success rate, roll check (奖惩骰 is handled inside the skill)
  if (successRate > 0) {
    const ignoreGlobal = String(eff['忽略全局奖惩骰'] || '') === '1';
    const buffs = ignoreGlobal ? [] : getActiveBuffs(gid, ctx.player.userId);
    const bp = calcNetBp(buffs, '', spell.name,
      [eff['成功率奖惩骰'] || 0], ignoreGlobal);
    const rollInfo = rollD100(ctx, bp);
    const checkRoll = rollInfo.result;
    if (checkRoll > successRate) {
      const bpNote = rollInfo.detail ? `, ${rollInfo.detail}` : '';
      return { dmgValue: 0, outText: `成功率检定: D100=${checkRoll}/${successRate}${bpNote} 失败！法术未命中。\n` };
    }
    out += `成功率检定: D100=${checkRoll}/${successRate}${rollInfo.detail ? ', ' + rollInfo.detail : ''} 成功。\n`;
  }

  // If target can react and is a player, prompt for reaction
  if (canReact && mctx && mctx.player) {
    // Store pending spell attack for reaction
    const attackerName = seal.format(ctx, '{$t玩家}');
    const targetName = seal.format(mctx, '{$t玩家}');
    const pKey = `pending_spell_${gid}_${mctx.player.userId}`;
    ext.storageSet(pKey, JSON.stringify({
      type: 'spell',
      attackerName, attackerUserId: ctx.player.userId,
      spellName: spell.name, spellIndex: spell.index,
      dmgDice: normalizeDice(dmgDice), pen, leth,
      targetName, targetUserId: mctx.player.userId, groupId: gid,
      atkResults: [{ roll: 1, rank: 4, detail: '' }], atkCount: 1,
      attackerRestimMode: 0, ts: Date.now(),
      lifestealRatio, dotDice, dur,
      reactionPenalty: getReactionPenalty(eff)
    }));
    // Track for cleanup
    const tgtKey = `pending_targets_${gid}`;
    const tgtRaw = ext.storageGet(tgtKey);
    let tids = [];
    if (tgtRaw) { try { tids = JSON.parse(tgtRaw); } catch(e) {} }
    if (!tids.includes(mctx.player.userId)) { tids.push(mctx.player.userId); ext.storageSet(tgtKey, JSON.stringify(tids)); }

    out += `@${targetName} 请做出反应：\n.e 闪避 / .e d  /  .e 格挡 / .e b（法术伤害可反应）\n`;
    return { dmgValue: -1, outText: out, pendingReaction: true };
  }

  // Direct damage: calculate and apply
  const dmgVal = calcDamageAndSyncCard(mctx, ctx, mctx.player.userId, ctx.player.userId, gid,
    1, 1, normalizeDice(dmgDice), pen, leth, false, false);
  out += `造成 ${dmgVal} 点伤害。\n`;

  // Lifesteal: heal attacker based on damage dealt
  if (lifestealRatio > 0 && dmgVal > 0) {
    const healAmt = Math.floor(dmgVal * lifestealRatio);
    const hpStore = getCombatHP(gid);
    const atkHP = hpStore[ctx.player.userId];
    if (atkHP !== undefined) {
      const maxHP = getAttr(ctx, '体力上限', atkHP);
      hpStore[ctx.player.userId] = Math.min(atkHP + healAmt, maxHP);
      setCombatHP(gid, hpStore);
      out += `吸血回复 ${healAmt} 点HP。\n`;
    }
  }

  // DOT: store recurring damage effect
  if (dur > 0 || dotDice) {
    const effKey = `combat_effects_${gid}`;
    let effects = [];
    const raw = ext.storageGet(effKey);
    if (raw) { try { effects = JSON.parse(raw); } catch(e) {} }
    const dotTargetId = mctx ? mctx.player.userId : ctx.player.userId;
    effects.push({
      type: 'dot', remainingRounds: Math.max(dur, 1),
      dotDice: dotDice || dmgDice, pen, leth,
      sourceUserId: ctx.player.userId, targetUserId: dotTargetId,
      spellName: spell.name, spellIndex: spell.index,
      auxType: eff['附加效果'] || ''
    });
    ext.storageSet(effKey, JSON.stringify(effects));
    if (dotDice) out += `持续伤害: 每回合 ${dotDice}${Math.max(dur, 1) >= 99 ? '' : '（持续 ' + Math.max(dur, 1) + ' 回合）'}\n`;
  }

  if (leth && avgDamage(normalizeDice(dmgDice)) > 6) {
    const hpStore = getCombatHP(gid);
    const curHP = hpStore[mctx.player.userId];
    if (curHP !== undefined && curHP <= 0) {
      out += '目标生命值归零，退出战斗！\n';
    }
  }
  // Apply knockback/stun
  if (eff['附加效果']) {
    out += `附加效果: ${eff['附加效果']}（持续 ${eff['附加效果时长']||0} 回合）\n`;
  }
  return { dmgValue: dmgVal, outText: out };
}

/** Execute a shield effect. Returns outText. */
function execShieldEffect(ctx, mctx, spell, eff, gid) {
  const shieldVal = rollDice(ctx, eff['护盾值'] || '1d4');
  const dur = eff['持续回合'] || 1;
  // Store shield in combat effects
  const effKey = `combat_effects_${gid}`;
  let effects = [];
  const raw = ext.storageGet(effKey);
  if (raw) { try { effects = JSON.parse(raw); } catch(e) {} }
  const targetUserId = mctx ? mctx.player.userId : ctx.player.userId;
  effects.push({
    type: 'shield', value: shieldVal, remainingRounds: dur,
    sourceUserId: ctx.player.userId, targetUserId, spellName: spell.name,
    spellIndex: spell.index, persistent: spell['默认延续性'] || 0
  });
  ext.storageSet(effKey, JSON.stringify(effects));
  const durText = dur >= 99 ? '' : `（持续 ${dur} 回合）`;
  return `获得 ${shieldVal} 点护盾${durText}。\n`;
}

/** Execute a heal effect. Returns outText. */
function execHealEffect(ctx, mctx, spell, eff, gid) {
  let out = '';
  const targetCtx = mctx || ctx;
  let hpHeal = eff['回复hp'] ? rollDice(ctx, eff['回复hp']) : 0;
  let mpHeal = eff['回复mp'] ? rollDice(ctx, eff['回复mp']) : 0;
  const sanHeal = eff['回复san'] ? rollDice(ctx, eff['回复san']) : 0;
  // AUX 5-8: heal amount modifiers
  if (hpHeal > 0) hpHeal = Math.floor(hpHeal * getBuffHealPct(gid, targetCtx.player.userId, 'hp'));
  if (mpHeal > 0) mpHeal = Math.floor(mpHeal * getBuffHealPct(gid, targetCtx.player.userId, 'mp'));
  if (hpHeal > 0) {
    const hpStore = getCombatHP(gid);
    const curHP = hpStore[targetCtx.player.userId] || getAttr(targetCtx, '体力', 10);
    const maxHP = getAttr(targetCtx, '体力上限', curHP);
    const newHP = Math.min(curHP + hpHeal, maxHP);
    hpStore[targetCtx.player.userId] = newHP;
    setCombatHP(gid, hpStore);
    out += `回复 HP +${hpHeal}（${curHP}→${newHP}）\n`;
  }
  if (sanHeal > 0) {
    const curSAN = getAttr(targetCtx, '理智', 50);
    const newSAN = Math.min(curSAN + sanHeal, 99);
    seal.vars.intSet(targetCtx, '理智', newSAN);
    out += `回复 SAN +${sanHeal}（${curSAN}→${newSAN}）\n`;
  }
  if (mpHeal > 0) {
    const curMP = getAttr(targetCtx, '魔力', 10);
    const maxMP = getAttr(targetCtx, '魔力上限', curMP);
    const newMP = Math.min(curMP + mpHeal, maxMP);
    seal.vars.intSet(targetCtx, '魔力', newMP);
    out += `回复 MP +${mpHeal}（${curMP}→${newMP}）\n`;
  }
  return out;
}

/** Execute a buff/debuff effect. Returns outText. */
function execBuffEffect(ctx, mctx, spell, eff, gid) {
  const dur = eff['持续回合'] || 1;
  const effKey = `combat_effects_${gid}`;
  let effects = [];
  const raw = ext.storageGet(effKey);
  if (raw) { try { effects = JSON.parse(raw); } catch(e) {} }
  const targetUserId = mctx ? mctx.player.userId : ctx.player.userId;
  const auxType = eff['其他辅助效果a'] || '';
  effects.push({
    type: 'buff', remainingRounds: dur,
    skillMod: eff['技能加减值'] || '',
    auxType: auxType, auxVal: eff['辅助效果值a'] || '',
    auxCode: AUX_EFFECT_NAMES_TO_CODE[auxType] || 0,
    sourceUserId: ctx.player.userId, targetUserId, spellName: spell.name,
    spellIndex: spell.index, persistent: spell['默认延续性'] || 0
  });
  ext.storageSet(effKey, JSON.stringify(effects));
  const durText3 = dur >= 99 ? '' : `（持续 ${dur} 回合）`;
  return `施加辅助效果${durText3}：${eff['技能加减值']||''} ${auxType}${eff['辅助效果值a'] ? '('+eff['辅助效果值a']+')' : ''}\n`;
}

/** Execute a trigger/chain effect: after N delayed rounds, automatically
 *  cast the target spell. If source spell is persistent, it ends when trigger fires
 *  (representing a spell transforming form). Returns outText. */
function execTriggerEffect(ctx, mctx, spell, eff, gid) {
  const targetSpellIndex = eff['引发目标法术'] || 0;
  const delayRounds = eff['引发延迟回合'] || 0;
  if (!targetSpellIndex) return '引发类法术未指定目标法术！\n';

  const effKey = `combat_effects_${gid}`;
  let effects = [];
  const raw = ext.storageGet(effKey);
  if (raw) { try { effects = JSON.parse(raw); } catch(e) {} }
  effects.push({
    type: 'trigger',
    remainingRounds: delayRounds,
    triggerSpellIndex: targetSpellIndex,
    sourceSpellIndex: spell.index,
    sourceSpellName: spell.name,
    sourceUserId: ctx.player.userId,
    spellName: spell.name,
    spellIndex: spell.index,
    persistent: spell['默认延续性'] || 0
  });
  ext.storageSet(effKey, JSON.stringify(effects));
  return `引发法术已设置：${delayRounds} 回合后将自动释放技能${targetSpellIndex}。\n`;
}

/** Execute a zone/area effect: creates a persistent area on the map that
 *  applies per-round effects (damage/heal/buff) to all targets within radius.
 *  If 领域中心跟随=1, the zone center moves with the caster each round. */
function execZoneEffect(ctx, mctx, spell, eff, gid) {
  const radius = eff['作用半径'] || 0;
  const dur = eff['持续回合'] || 1;
  const tickDmg = eff['每回合伤害骰'] || '';
  const tickHealHp = eff['回复hp'] || '';
  const tickHealMp = eff['回复mp'] || '';
  const tickHealSan = eff['回复san'] || '';
  const centerFollows = eff['领域中心跟随'] || 0;
  const filter = eff['客体'] || 35;  // default: all in area
  const attributeDebuff = eff['属性削减'] || '';
  // AUX / named modifiers carried by the zone itself (live range view)
  const auxTypeRaw = eff['辅助效果'] || eff['其他辅助效果a'] || '';
  const auxVal = String(eff['辅助效果值'] || eff['辅助效果值a'] || '');
  const skillMod = eff['技能加减值'] || '';
  const stackable = eff['可叠加'] || 0;
  const allySafe = eff['ally_safe'] || 0;
  const effectKey = String(eff.letter !== undefined ? eff.letter : (spell.effects || []).indexOf(eff));
  let auxType = auxTypeRaw;
  let auxCode = AUX_EFFECT_NAMES_TO_CODE[auxTypeRaw] || 0;
  let unsupported = '';
  if (auxTypeRaw && ZONE_UNSUPPORTED_AUX.indexOf(auxTypeRaw) >= 0) {
    unsupported = auxTypeRaw;
    auxType = '';
    auxCode = 0;
  }

  // Find current caster position
  let centerCoord = '';
  const mapRaw = ext.storageGet(`combat_map_${gid}`);
  if (mapRaw) {
    try {
      const md = JSON.parse(mapRaw);
      if (md.occupants) {
        for (const [c, occ] of Object.entries(md.occupants)) {
          if (occ === ctx.player.userId || occ === seal.format(ctx, '{$t玩家}')) {
            centerCoord = c; break;
          }
        }
      }
    } catch(e) {}
  }

  // If mctx is specified and uses a coordinate (e.g. .s3 A1), use that
  const args = [];  // coordinate could be passed differently — for now default to caster position
  if (!centerCoord) centerCoord = 'A1';  // fallback

  const effKey = `combat_effects_${gid}`;
  let effects = [];
  const raw = ext.storageGet(effKey);
  if (raw) { try { effects = JSON.parse(raw); } catch(e) {} }
  effects.push({
    type: 'zone', center: centerCoord, radius, remainingRounds: dur,
    tickDmg, tickHealHp, tickHealMp, tickHealSan,
    centerFollows, filter, attributeDebuff,
    skillMod, auxType, auxVal, auxCode, effectKey,
    stackable, ally_safe: allySafe,
    sourceUserId: ctx.player.userId, spellName: spell.name,
    spellIndex: spell.index, persistent: spell['默认延续性'] || 0
  });
  ext.storageSet(effKey, JSON.stringify(effects));
  const durText4 = dur >= 99 ? '（永久）' : `（持续${dur}回合）`;
  let out = `创建领域【${spell.name}】（半径${radius}格${durText4}，中心${centerCoord}）。\n`;
  if (tickDmg) out += `每回合伤害: ${tickDmg}\n`;
  if (tickHealHp) out += `每回合治疗: HP ${tickHealHp}\n`;
  if (tickHealMp) out += `每回合回复: MP ${tickHealMp}\n`;
  if (attributeDebuff) out += `属性削减: ${attributeDebuff}\n`;
  if (unsupported) out += `（领域辅助效果 ${unsupported} 不生效）\n`;
  if (skillMod) out += `领域内加成: ${skillMod}\n`;
  if (auxType) out += `领域内辅助: ${auxType} ${auxVal}\n`;
  return out;
}

/** Main spell execution dispatch. Returns output text. */
function executeSpell(ctx, mctx, spell, gid, actionType) {
  let out = '';
  const pn = seal.format(ctx, '{$t玩家}');
  const targetName = mctx ? seal.format(mctx, '{$t玩家}') : '自身';
  out += `${pn} 释放【${spell.name}】→ ${targetName}\n`;

  // Check and deduct MP/SAN
  let mpCost = spell['消耗mp'] || 0;
  const sanCost = spell['消耗san'] || 0;
  // AUX 9/10: MP cost modifier
  if (mpCost > 0) mpCost = Math.max(0, Math.floor(mpCost * getBuffMpCostPct(gid, ctx.player.userId)));
  if (mpCost > 0) {
    const curMP = getAttr(ctx, '魔力', 0) || getAttr(ctx, 'mp', 0);
    if (curMP < mpCost) {
      return `${pn} 魔力不足！需要 ${mpCost} MP，当前 ${curMP} MP。`;
    }
    seal.vars.intSet(ctx, '魔力', Math.max(0, curMP - mpCost));
    out += `消耗 ${mpCost} MP`;
  }
  if (sanCost > 0) {
    const curSAN = getAttr(ctx, '理智', 50);
    seal.vars.intSet(ctx, '理智', Math.max(0, curSAN - sanCost));
    out += `${mpCost > 0 ? '，' : '消耗 '}${sanCost} SAN`;
  }
  if (mpCost > 0 || sanCost > 0) out += '\n';

  // Execute each effect (type = spec category number: 1伤害 2护盾 3回复 4辅助 5召唤 6制造)
  // 每个 effect 按自己的 客体 决定施加对象；本地模式只支持单体目标，
  // 无法覆盖的群体部分会明确提示（不静默套用到错误对象）。
  let pendingReaction = false;
  for (const eff of spell.effects) {
    const { kinds, note } = jsEffectTargetKinds(eff, !!(mctx && mctx.player));
    if (note && (kinds.length || eff.type <= 4)) out += `类别${eff.letter || ''}${
      eff.type === 4 ? (eff['技能加减值'] || eff['其他辅助效果a'] || '') : ''}${note}\n`;
    for (const kind of kinds) {
      const effCtx = kind === 'self' ? ctx : mctx;
      if (!effCtx) continue;
      switch (eff.type) {
        case 1: {  // 伤害
          const result = execDamageEffect(ctx, effCtx, spell, eff, gid);
          out += result.outText;
          if (result.pendingReaction) pendingReaction = true;
          break;
        }
        case 2: {  // 护盾
          out += execShieldEffect(ctx, effCtx, spell, eff, gid);
          break;
        }
        case 3: {  // 回复
          out += execHealEffect(ctx, effCtx, spell, eff, gid);
          break;
        }
        case 4: {  // 辅助
          out += execBuffEffect(ctx, effCtx, spell, eff, gid);
          break;
        }
      }
    }
    // 非目标型效果（召唤/制造/引发/领域）每次施法只执行一次
    if (eff.type > 4 || eff.type === 0) {
      switch (eff.type) {
      case 5: {  // 召唤
        const summonCount = eff['召唤个数'] || 1;
        const summonDur = eff['持续回合'] || 1;
        const summonTemplateName = eff['召唤物模板'] || '';
        const effKey2 = `combat_effects_${gid}`;
        let effects2 = [];
        const raw2 = ext.storageGet(effKey2);
        if (raw2) { try { effects2 = JSON.parse(raw2); } catch(e) {} }

        // Load summon template stats
        const summonTmpls = getCachedSummonTemplates(ctx, gid);
        const tmpl = summonTmpls.find(t => t.name === summonTemplateName);
        const stats = tmpl ? getSummonStats(tmpl) : { hp: 10, dex: 50, dodge: 25, mov: 6, actions: 1, canCounter: 1, canReact: 1, skills: [] };

        // Find caster position on map
        let casterCoord = null;
        const mapRaw5 = ext.storageGet(`combat_map_${gid}`);
        if (mapRaw5) {
          try {
            const md5 = JSON.parse(mapRaw5);
            if (md5.occupants) {
              for (const [c, occ] of Object.entries(md5.occupants)) {
                if (occ === ctx.player.userId || occ === seal.format(ctx, '{$t玩家}')) {
                  casterCoord = c; break;
                }
              }
            }
          } catch(e) {}
        }

        // Add summons to initiative (same-name summons share one initiative roll)
        const initList = getInitiative(gid);
        // Shared initiative roll for all same-template summons from this cast
        const sharedInitRoll = summonCount > 1 ? rollDice(mctx, '1d100') : 0;
        const sharedInitRank = summonCount > 1 ? successRank(sharedInitRoll, stats.dex) : 0;
        for (let sc = 0; sc < summonCount; sc++) {
          // Summon ID: {caster_serial}_sum_{n} (e.g. Y12_sum_1)
          const casterSerial = getCharSerial(ctx) || ctx.player.userId;
          const summonKey = `summon_counter_${gid}_${casterSerial}`;
          let summonN = (parseInt(ext.storageGet(summonKey)) || 0) + 1;
          ext.storageSet(summonKey, String(summonN));
          const summonId = `${casterSerial}_sum_${summonN}`;
          const summonName = `${summonTemplateName || spell.name}_${sc + 1}`;
          const summonDisplay = `${ctx.player.nickname || '?'} 的 ${summonTemplateName || spell.name}`;
          effects2.push({
            type: 'summon', summonId, template: summonTemplateName,
            remainingRounds: summonDur,
            sourceUserId: ctx.player.userId, spellName: spell.name,
            spellIndex: spell.index, persistent: spell['默认延续性'] || 0,
            summonName, hp: stats.hp, maxHp: stats.maxHp,
            mp: stats.mp, maxMp: stats.maxMp,
            dex: stats.dex, dodge: stats.dodge, mov: stats.mov,
            actions: stats.actions, canCounter: stats.canCounter,
            canReact: stats.canReact, skills: stats.skills,
            max_simultaneous: stats.max_simultaneous,
            max_total_spawned: stats.max_total_spawned,
          });

          // Add to initiative (summon acts on summoner's team)
          const summonerEntry = initList.find(e => e.userId === ctx.player.userId);
          const team = summonerEntry ? summonerEntry.team : 'Y';
          // Use shared roll for same-template summons, individual roll for single summon
          const sumInitRoll = summonCount > 1 ? sharedInitRoll : rollDice(mctx, '1d100');
          const sumInitRank = summonCount > 1 ? sharedInitRank : successRank(sumInitRoll, stats.dex);
          initList.push({
            userId: summonId, name: summonTemplateName, displayName: summonDisplay, team,
            dex: stats.dex, initRoll: sumInitRoll, initRank: sumInitRank,
            coord: '', isSummon: true, ownerUserId: ctx.player.userId,
            summonGroup: summonTemplateName  // same-name summons share group for display merging
          });

          // Place summon on map near caster
          if (mapRaw5) {
            try {
              const mapData2 = JSON.parse(mapRaw5);
              if (!mapData2.occupants) mapData2.occupants = {};
              if (casterCoord) {
                const cp = parseCoord(casterCoord);
                if (cp) {
                  let placed = false;
                  // Search in expanding radius for empty cell
                  for (let radius = 1; radius <= 5 && !placed; radius++) {
                    for (let dr = -radius; dr <= radius && !placed; dr++) {
                      for (let dc = -radius; dc <= radius && !placed; dc++) {
                        if (Math.abs(dr) + Math.abs(dc) !== radius) continue;
                        const coord = formatCoord(
                          Math.max(0, Math.min(mapData2.width - 1, cp.col + dc)),
                          Math.max(0, Math.min(mapData2.height - 1, cp.row + dr)));
                        if (!mapData2.occupants[coord] && !(mapData2.obstacles && mapData2.obstacles[coord])) {
                          mapData2.occupants[coord] = summonId;
                          // Update initList entry with coord
                          const siEntry = initList.find(e => e.userId === summonId);
                          if (siEntry) siEntry.coord = coord;
                          placed = true;
                        }
                      }
                    }
                  }
                }
              }
              ext.storageSet(`combat_map_${gid}`, JSON.stringify(mapData2));
            } catch(e) {}
          }
        }
        // Sort initiative (higher initRoll first)
        initList.sort((a, b) => b.initRoll - a.initRoll || b.dex - a.dex);
        setInitiative(gid, initList);
        ext.storageSet(effKey2, JSON.stringify(effects2));
        const sDurText = summonDur >= 99 ? '' : ` 持续 ${summonDur} 回合`;
        out += `召唤 ${summonCount} 个【${summonTemplateName || '使魔'}】（HP${stats.hp} DEX${stats.dex}${sDurText}）。\n`;
        break;
      }
      case 6: {  // 制造
        const createCount = parseInt(eff['制造个数']) || 1;
        const craftRounds = parseInt(eff['制造花费回合数']) || 0;
        const createDur = eff['持续回合'] || 0;
        const craftTemplate = eff['制造物模板'] || '';
        const effKey3 = `combat_effects_${gid}`;
        let effects3 = [];
        const raw3 = ext.storageGet(effKey3);
        if (raw3) { try { effects3 = JSON.parse(raw3); } catch(e) {} }
        for (let cc = 0; cc < createCount; cc++) {
          const craftId = `craft_${spell.index}_${cc}_${Date.now()}`;
          effects3.push({
            type: 'create', craftId, template: craftTemplate,
            remainingRounds: createDur,
            craftRoundsRemaining: craftRounds,
            totalCraftRounds: craftRounds,
            sourceUserId: ctx.player.userId,
            targetUserId: mctx ? mctx.player.userId : ctx.player.userId,
            spellName: spell.name, spellIndex: spell.index,
            persistent: spell['默认延续性'] || 0
          });
        }
        ext.storageSet(effKey3, JSON.stringify(effects3));
        out += `开始制造 ${createCount} 个【${craftTemplate || '物品'}】`;
        if (craftRounds > 0) out += `（需要 ${craftRounds} 回合）`;
        out += `\n`;
        break;
      }
      case 7: {  // 引发
        out += execTriggerEffect(ctx, mctx, spell, eff, gid);
        break;
      }
      case 8: {  // 领域/区域效果
        out += execZoneEffect(ctx, mctx, spell, eff, gid);
        break;
      }
      default: {
        out += `类别${eff.letter}: 暂不支持的效果类型(${eff.type})。\n`;
        break;
      }
      }
    }
  }

  // Track spell usage for proficiency
  const profV = seal.vars.intGet(ctx, `技能${CN_NUMS[spell.index]}熟练度`);
  const curProf = profV[1] ? profV[0] : 0;
  seal.vars.intSet(ctx, `技能${CN_NUMS[spell.index]}熟练度`, curProf);

  return out;
}

/** Look up a character's spells and cache them for the combat session */
function getCachedSpells(ctx, gid) {
  const cacheKey = `combat_spells_${gid}_${ctx.player.userId}`;
  const raw = ext.storageGet(cacheKey);
  if (raw) {
    try { return JSON.parse(raw); } catch(e) {}
  }
  const spells = loadSpells(ctx);
  ext.storageSet(cacheKey, JSON.stringify(spells));
  return spells;
}

/** Load craft/created-item templates from character card (same structure as summons).
 *  Reads 制造物模板1 through 制造物模板N keys: HP, MP, SAN, base attrs, skills. */
function loadCraftTemplates(ctx) {
  const templates = [];
  for (let i = 1; i <= 10; i++) {
    const prefix = `制造物模板${CN_NUMS[i] || i}`;
    const nameV = seal.vars.strGet(ctx, `${prefix}名称`);
    // Also try bare key for first template
    let name = '';
    if (nameV[1]) name = nameV[0];
    else if (i === 1) {
      const bareV = seal.vars.strGet(ctx, '制造物模板');
      if (bareV[1]) name = bareV[0];
    }
    if (!name) continue;
    const tmpl = { index: i, name };
    const baseKeys = ['HP','MP','SAN','STR','CON','SIZ','DEX','APP','INT','POW','EDU'];
    for (const k of baseKeys) {
      const v = seal.vars.intGet(ctx, `${prefix}${k}`);
      if (v[1]) tmpl[k] = v[0];
      // Also try abbreviated key pattern
      if (tmpl[k] === undefined) {
        const v2 = seal.vars.intGet(ctx, `制造物模板${i}${k}`);
        if (v2[1]) tmpl[k] = v2[0];
      }
    }
    // Read skills (up to 3)
    tmpl.skills = [];
    for (let si = 1; si <= 3; si++) {
      const skV = seal.vars.strGet(ctx, `${prefix}技能${si}`);
      if (skV[1]) tmpl.skills.push(skV[0]);
      else {
        const skV2 = seal.vars.strGet(ctx, `制造物模板${i}技能${si}`);
        if (skV2[1]) tmpl.skills.push(skV2[0]);
      }
    }
    templates.push(tmpl);
  }
  return templates;
}

/** Look up craft templates and cache them for the combat session */
function getCachedCraftTemplates(ctx, gid) {
  const cacheKey = `combat_crafts_${gid}_${ctx.player.userId}`;
  const raw = ext.storageGet(cacheKey);
  if (raw) {
    try { return JSON.parse(raw); } catch(e) {}
  }
  const tmpls = loadCraftTemplates(ctx);
  ext.storageSet(cacheKey, JSON.stringify(tmpls));
  return tmpls;
}

/** Load summon templates from character card (same structure as craft templates).
 *  Reads 召唤物模板1 through 召唤物模板N keys: HP, MP, SAN, base attrs, skills,
 *  闪避, MOV, 行动次数, 可反击, 可反应. */
function loadSummonTemplates(ctx) {
  const templates = [];
  for (let i = 1; i <= 10; i++) {
    const prefix = `召唤物模板${CN_NUMS[i] || i}`;
    const nameV = seal.vars.strGet(ctx, `${prefix}名称`);
    let name = '';
    if (nameV[1]) name = nameV[0];
    else if (i === 1) {
      const bareV = seal.vars.strGet(ctx, '召唤物模板');
      if (bareV[1]) name = bareV[0];
    }
    if (!name) continue;
    const tmpl = { index: i, name };
    const baseKeys = ['HP','MP','SAN','STR','CON','SIZ','DEX','APP','INT','POW','EDU',
                      '闪避','MOV','行动次数','可反击','可反应',
                      'max_simultaneous', 'max_total_spawned'];
    for (const k of baseKeys) {
      const v = seal.vars.intGet(ctx, `${prefix}${k}`);
      if (v[1]) tmpl[k] = v[0];
      if (tmpl[k] === undefined) {
        const v2 = seal.vars.intGet(ctx, `召唤物模板${i}${k}`);
        if (v2[1]) tmpl[k] = v2[0];
      }
    }
    // Defaults
    if (tmpl['闪避'] === undefined) tmpl['闪避'] = Math.floor((tmpl['DEX'] || 50) / 2);
    if (tmpl['MOV'] === undefined) tmpl['MOV'] = 6;
    if (tmpl['行动次数'] === undefined) tmpl['行动次数'] = 1;
    if (tmpl['可反击'] === undefined) tmpl['可反击'] = 1;
    if (tmpl['可反应'] === undefined) tmpl['可反应'] = 1;
    // Read skills (up to 3)
    tmpl.skills = [];
    for (let si = 1; si <= 3; si++) {
      const skV = seal.vars.strGet(ctx, `${prefix}技能${si}`);
      if (skV[1]) tmpl.skills.push(skV[0]);
      else {
        const skV2 = seal.vars.strGet(ctx, `召唤物模板${i}技能${si}`);
        if (skV2[1]) tmpl.skills.push(skV2[0]);
      }
    }
    templates.push(tmpl);
  }
  return templates;
}

/** Look up summon templates and cache them for the combat session */
function getCachedSummonTemplates(ctx, gid) {
  const cacheKey = `combat_summons_${gid}_${ctx.player.userId}`;
  const raw = ext.storageGet(cacheKey);
  if (raw) {
    try { return JSON.parse(raw); } catch(e) {}
  }
  const tmpls = loadSummonTemplates(ctx);
  ext.storageSet(cacheKey, JSON.stringify(tmpls));
  return tmpls;
}

/** Apply a summon's combat stats to the target context (for when summon acts).
 *  Returns the summon stat block for combat resolution. */
function getSummonStats(tmpl) {
  return {
    hp: tmpl.HP || 10, maxHp: tmpl.HP || 10,
    mp: tmpl.MP || 0, maxMp: tmpl.MP || 0,
    san: tmpl.SAN || 50,
    dex: tmpl.DEX || 50,
    mov: tmpl.MOV || 6,
    dodge: tmpl['闪避'] || Math.floor((tmpl.DEX || 50) / 2),
    actions: tmpl['行动次数'] || 1,
    canCounter: tmpl['可反击'] || 0,
    canReact: tmpl['可反应'] || 1,
    skills: tmpl.skills || [],
    str: tmpl.STR || 50, con: tmpl.CON || 50, siz: tmpl.SIZ || 50,
    app: tmpl.APP || 50, int: tmpl.INT || 50, pow: tmpl.POW || 50, edu: tmpl.EDU || 50,
    max_simultaneous: tmpl.max_simultaneous,
    max_total_spawned: tmpl.max_total_spawned,
  };
}

/** End persistent effects for a given spell index. Called by .sN end command. */
function endPersistentSpell(ctx, msg, gid, skillNum) {
  const effKey = `combat_effects_${gid}`;
  const raw = ext.storageGet(effKey);
  if (!raw) {
    seal.replyToSender(ctx, msg, '没有活跃的战斗效果。');
    return seal.ext.newCmdExecuteResult(true);
  }
  let effects;
  try { effects = JSON.parse(raw); } catch(e) {
    seal.replyToSender(ctx, msg, '效果数据损坏。');
    return seal.ext.newCmdExecuteResult(true);
  }
  const removed = [];
  effects = effects.filter(eff => {
    if (eff.spellIndex === skillNum && (eff.persistent || eff.persistentActive)) {
      removed.push(eff.spellName || `技能${skillNum}`);
      // Remove summon/craft from map if applicable
      if ((eff.type === 'summon' && eff.summonId) || (eff.type === 'create' && eff.craftId)) {
        const entId = eff.summonId || eff.craftId;
        const mapRaw = ext.storageGet(`combat_map_${gid}`);
        if (mapRaw) {
          try {
            const md = JSON.parse(mapRaw);
            if (md.occupants) {
              for (const [coord, occ] of Object.entries(md.occupants)) {
                if (occ === entId) { delete md.occupants[coord]; break; }
              }
              ext.storageSet(`combat_map_${gid}`, JSON.stringify(md));
            }
          } catch(e) {}
        }
      }
      return false;
    }
    return true;
  });
  ext.storageSet(effKey, effects.length > 0 ? JSON.stringify(effects) : '');
  const pn = seal.format(ctx, '{$t玩家}');
  if (removed.length > 0) {
    seal.replyToSender(ctx, msg, `${pn} 结束了持续效果: ${removed.join(', ')}`);
  } else {
    seal.replyToSender(ctx, msg, `未找到技能${skillNum}的活跃持续效果。`);
  }
  return seal.ext.newCmdExecuteResult(true);
}

function makeSkillCmd(skillNum) {
  const cmd = seal.ext.newCmdItemInfo();
  cmd.name = `s${skillNum}`;
  if (skillNum === 0) {
    cmd.help = '.s0 // 基础近战攻击（使用最高近战技能，等同于空 .bta）';
  } else {
    cmd.help = `.s${skillNum} <目标> // 释放技能${skillNum}\n` +
      `.s${skillNum} Y12  // 目标为Y12\n` +
      `.s${skillNum} @某人  // 目标为@某人绑定的魔法少女序号`;
  }
  cmd.allowDelegate = true;
  cmd.solve = async (ctx, msg, cmdArgs) => {
    const gid = getGid(ctx);

    // --- .setab 2 HTTP path (must be checked first — backend manages state) ---
    const _autoMode = getAutoMode(ctx);
    const _battleId = ext.storageGet(`pvp_battle_${gid}`);
    if (_autoMode >= 2 && _battleId) {
      const _skillMctx = seal.getCtxProxyFirst(ctx, cmdArgs);
      const _skillActingId = (_skillMctx && _skillMctx.player && _skillMctx.player.userId !== ctx.player.userId)
          ? _skillMctx.player.userId : ctx.player.userId;
      let _targetId = '';
      // Extract n# count from args before sending to Python
      const _rawArgs = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
      let _sCount = 1;
      const _cleanArgs = _rawArgs.filter(a => {
        const m = a.match(/^(\d+)#$/);
        if (m) { _sCount = Math.max(1, Math.min(99, parseInt(m[1]))); return false; }
        return true;
      });
      const _restimS = ext.storageGet(`bta_restim_${_skillActingId}`) || '0';
      const _failedReactionS = seal.ext.getIntConfig(ext, '失败攻击允许反应');
      pvpFetch(`/api/pvp/${_battleId}/action`, {
        player_id: _skillActingId,
        action: `.s${skillNum}`,
        target: _targetId,
        args: _cleanArgs.join(' '),
        count: _sCount,
        restim_mode: _restimS,
        allow_failed_reaction: _failedReactionS,
      }).then(async _result => {
        if (_result.error) {
          seal.replyToSender(ctx, msg, `[.setab 2] ${_result.message}`);
          return;
        }
        await renderBattleResponse(gid, _result, ctx, msg);
      });
      return seal.ext.newCmdExecuteResult(true);
    }

    return replyBackendBattleRequired(ctx, msg);
// 退役本地实现见 Git 历史；当前仅支持后端模式。
  };
  return cmd;
}

// ============================================================
//  .a  — 附加动作（移动 / 附加技能）
//  语法: .a m A1  (移动)  /  .a s1  (附加动作释放技能1)
// ============================================================
function makeAdditionalCmd() {
  const cmd = seal.ext.newCmdItemInfo();
  cmd.name = 'a';
  cmd.help =
    '.a m <坐标>  // 移动（消耗一次附加动作）\n' +
    '.a s<序号>    // 附加动作释放技能（须为附加动作时机）';
  cmd.allowDelegate = true;
  cmd.solve = async (ctx, msg, cmdArgs) => {
    const gid = getGid(ctx);
    const _aMctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
    const _aActingId = _aMctx.player ? _aMctx.player.userId : ctx.player.userId;

    // --- .setab 2 HTTP path: route additional action through Python backend ---
    const _autoMode = getAutoMode(ctx);
    const _battleId = ext.storageGet(`pvp_battle_${gid}`);
    if (_autoMode >= 2 && _battleId) {
      const _args = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
      if (_args.length < 1) {
        seal.replyToSender(ctx, msg, '用法：.a m <坐标>（移动） 或 .a s<序号>（技能） 或 .a eat [目标]');
        return seal.ext.newCmdExecuteResult(true);
      }
      let _action;
      if (_args[0].toLowerCase() === 'm' && _args.length >= 2) {
        _action = `.a m ${_args[1]}`;
      } else if (_args[0].toLowerCase() === 'eat') {
        _action = '.a eat ' + (_args.slice(1).join(' ') || '');
      } else if (_args[0].toLowerCase() === 'give') {
        _action = '.a give ' + (_args.slice(1).join(' ') || '');
      } else if (/^s\d+$/i.test(_args[0])) {
        _action = `.a ${_args[0]}`;
      } else {
        seal.replyToSender(ctx, msg, '用法：.a m <坐标> 或 .a s<序号> 或 .a eat [目标]');
        return seal.ext.newCmdExecuteResult(true);
      }
      pvpFetch(`/api/pvp/${_battleId}/action`, {
        player_id: _aActingId,
        action: _action,
        target: '',
        args: cmdArgs.cleanArgs,
        restim_mode: ext.storageGet(`bta_restim_${_aActingId}`) || '0',
        allow_failed_reaction: seal.ext.getIntConfig(ext, '失败攻击允许反应'),
      }).then(async _result => {
        if (_result.error) {
          seal.replyToSender(ctx, msg, `[.setab 2] ${_result.message}`);
          return;
        }
        await renderBattleResponse(gid, _result, ctx, msg);
      });
      return seal.ext.newCmdExecuteResult(true);
    }

    return replyBackendBattleRequired(ctx, msg);
// 退役本地实现见 Git 历史；当前仅支持后端模式。
  };
  return cmd;
}

// ============================================================
//  .m  — 移动（附加动作快捷方式，等价于 .a m）
// ============================================================
function makeMoveCmd() {
  const cmd = seal.ext.newCmdItemInfo();
  cmd.name = 'm';
  cmd.help = '.m <坐标> // 移动（消耗一次附加动作，等价于 .a m）';
  cmd.solve = (ctx, msg, cmdArgs) => {
    const gid = getGid(ctx);
    const battleId = ext.storageGet(`pvp_battle_${gid}`);
    const uid = ctx.player.userId;
    const coord = (cmdArgs.getArgN(1) || '').toUpperCase();
    if (!coord || !/^[A-Z]\d+$/i.test(coord)) {
      seal.replyToSender(ctx, msg, '用法：.m <坐标>（如 .m A5）');
      return seal.ext.newCmdExecuteResult(true);
    }
    if (!battleId) {
      seal.replyToSender(ctx, msg, '当前没有进行中的战斗。');
      return seal.ext.newCmdExecuteResult(true);
    }
    pvpFetch(`/api/pvp/${battleId}/batch_action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player_id: uid, action_type: 'move', coord: coord, batch_index: 0 }),
    }).then(async result => {
      if (result.error) {
        seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
      } else {
        await renderBattleResponse(gid, result, ctx, msg);
      }
    });
    return seal.ext.newCmdExecuteResult(true);
  };
  return cmd;
}

// ============================================================
//  .stc <属性> <值>  — 多卡模式 st（支持罗马数字前缀）
//  根据当前绑定的魔法少女序号自动添加前缀。
//  如 .as III 后，.stc 力量 50 → .st III_力量 50
// ============================================================
const cmdStc = seal.ext.newCmdItemInfo();
cmdStc.name = 'stc';
cmdStc.help =
  '.stc <属性> <值> // 多卡模式st（自动添加当前魔法少女序号前缀）\n' +
  '需先使用 .as <序号> 绑定卡片。\n' +
  '如 .as III 后 .stc 力量 50 → 实际设置 III_力量=50';
cmdStc.solve = (ctx, msg, cmdArgs) => {
  const uid = ctx.player.userId;
  const bindRaw = ext.storageGet(`bta_bind_${gid}_${uid}`);
  if (!bindRaw) {
    seal.replyToSender(ctx, msg, '未绑定魔法少女序号！请先使用 .as <序号> 绑定（如 .as II）');
    return seal.ext.newCmdExecuteResult(true);
  }
  let serial;
  try { serial = JSON.parse(bindRaw).serial; } catch(e) {
    seal.replyToSender(ctx, msg, '绑定数据损坏，请重新 .as <序号>');
    return seal.ext.newCmdExecuteResult(true);
  }
  // Convert to Roman numeral if numeric
  let prefix = serial;
  if (/^\d+$/.test(serial)) {
    const romanNums = ['0','I','II','III','IV','V','VI','VII','VIII','IX','X',
      'XI','XII','XIII','XIV','XV'];
    const n = parseInt(serial);
    prefix = romanNums[n] || serial;
  }

  const args = (cmdArgs.cleanArgs || '').trim();
  if (!args) {
    seal.replyToSender(ctx, msg, '用法：.stc <属性> <值>（如 .stc 力量 50）');
    return seal.ext.newCmdExecuteResult(true);
  }

  // Parse st syntax: "attr value" or "attr+value" or "attr-value" or "attr=text"
  let match = args.match(/^(.+?)[\s:：]+(.+)$/);
  if (match) {
    const attrName = `${prefix}_${match[1].trim()}`;
    const val = match[2].trim();
    // If value is numeric, use intSet; otherwise strSet
    if (/^[+-]?\d+$/.test(val)) {
      seal.vars.intSet(ctx, attrName, parseInt(val));
    } else {
      seal.vars.strSet(ctx, attrName, val);
    }
    seal.replyToSender(ctx, msg, `已设置 ${attrName} = ${val}`);
  } else {
    seal.replyToSender(ctx, msg, '格式错误。用法：.stc <属性> <值>（如 .stc 力量 50 或 .stc 伤害值=1d6）');
  }
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .setaiact  — 手动设定AI角色/召唤物的固定策略（仅setab=2）
// ============================================================
function parseSetaiactArgs(cleanArgs) {
  /** Parse .setaiact arguments into structured override config.
   *  Returns { target, clear, overrides: {main, addi, react} } or null on error.
   */
  const tokens = cleanArgs.split(/\s+/).filter(a => a.length > 0);
  if (tokens.length < 1) return { error: '缺少目标。用法：.setaiact <Yx|Yx-N> [clear] [main ...] [addi ...] [react ...]' };

  const target = tokens[0].toUpperCase();
  if (!/^Y\d+(-\d+)?$/.test(target)) {
    return { error: `目标格式错误: ${tokens[0]}。应为 Yx（角色）或 Yx-N（召唤物，N从1开始）` };
  }

  let idx = 1;
  let clear = false;
  if (idx < tokens.length && tokens[idx].toLowerCase() === 'clear') {
    clear = true;
    idx++;
  }

  // Find section boundaries
  const sectionStarts = {};
  const keywords = ['main', 'addi', 'react'];
  for (let i = idx; i < tokens.length; i++) {
    const tl = tokens[i].toLowerCase();
    if (keywords.includes(tl) && !sectionStarts[tl]) {
      sectionStarts[tl] = i;
    }
  }

  // Extract each section's raw tokens
  function extractSection(key) {
    if (!(key in sectionStarts)) return [];
    const start = sectionStarts[key] + 1; // skip keyword itself
    // Find end: next keyword that appears AFTER this one
    let end = tokens.length;
    for (const k of keywords) {
      if (sectionStarts[k] > sectionStarts[key] && sectionStarts[k] < end) {
        end = sectionStarts[k];
      }
    }
    return tokens.slice(start, end);
  }

  // Parse a section into groups: split by 'and', then by 'or', extract (rate N)
  function parseSection(rawTokens, sectionName) {
    if (rawTokens.length === 0) return [];
    // Rejoin and split by ' and ' (the keyword between groups)
    const joined = rawTokens.join(' ');
    const groupStrs = joined.split(/\s+and\s+/);
    const groups = [];
    for (const gs of groupStrs) {
      // Split group by ' or '
      const candStrs = gs.split(/\s+or\s+/);
      const candidates = [];
      for (let cs of candStrs) {
        cs = cs.trim();
        if (!cs) continue;
        // Extract (rate N) suffix
        let weight = null;
        const rateMatch = cs.match(/^(.+?)\s*\(rate\s+(\d+)\)\s*$/i);
        if (rateMatch) {
          cs = rateMatch[1].trim();
          weight = parseInt(rateMatch[2], 10);
        }
        candidates.push([cs, weight]);
      }
      if (candidates.length > 0) groups.push(candidates);
    }
    return groups;
  }

  const mainRaw = extractSection('main');
  const addiRaw = extractSection('addi');
  const reactRaw = extractSection('react');

  const overrides = {};
  const mainGroups = parseSection(mainRaw, 'main');
  const addiGroups = parseSection(addiRaw, 'addi');
  const reactGroups = parseSection(reactRaw, 'react');

  if (mainGroups.length > 0) overrides.main = mainGroups;
  if (addiGroups.length > 0) overrides.addi = addiGroups;
  if (reactGroups.length > 0) overrides.react = reactGroups;

  // If no clear and no overrides and no 'clear' was specified, it's an error
  if (!clear && Object.keys(overrides).length === 0 && idx === 1) {
    return { error: '用法：.setaiact <Yx|Yx-N> [clear] [main ...] [addi ...] [react ...]\n至少需要 clear 或 main/addi/react 之一。' };
  }

  return { target, clear, overrides };
}

function describeOverride(overrides) {
  /** Build a human-readable summary of an override config. */
  const parts = [];
  if (overrides.main) {
    const mainDesc = overrides.main.map(g =>
      g.map(([a, w]) => w ? `${a}(rate ${w})` : a).join(' or ')
    ).join(' and ');
    parts.push(`主动作: ${mainDesc}`);
  }
  if (overrides.addi) {
    const addiDesc = overrides.addi.map(g =>
      g.map(([a, w]) => w ? `${a}(rate ${w})` : a).join(' or ')
    ).join(' and ');
    parts.push(`附加: ${addiDesc}`);
  }
  if (overrides.react) {
    const reactDesc = overrides.react[0].map(([a, w]) =>
      w ? `${a}(rate ${w})` : a
    ).join(' or ');
    parts.push(`反应: ${reactDesc}`);
  }
  return parts.join('；');
}

const cmdSetaiact = seal.ext.newCmdItemInfo();
cmdSetaiact.name = 'setaiact';
cmdSetaiact.help =
  '.setaiact <Yx|Yx-N> [clear] [main <ACT> [or ...] [and ...]] [addi <ADA> [or ...] [and ...]] [react <E> [or ...]]\n' +
  '为AI控制角色/召唤物绑定固定策略（仅setab=2）。\n' +
  '示例：.setaiact Y4 main s0 (rate 70) or s3 and s1 addi eat or none react d\n' +
  '     .setaiact Y4 clear  （清空策略）';
cmdSetaiact.allowDelegate = true;
cmdSetaiact.solve = async (ctx, msg, cmdArgs) => {
  const parsed = parseSetaiactArgs(cmdArgs.cleanArgs);
  if (parsed.error) {
    seal.replyToSender(ctx, msg, parsed.error);
    return seal.ext.newCmdExecuteResult(true);
  }

  const gid = getGid(ctx);
  const _autoMode = getAutoMode(ctx);
  const _battleId = ext.storageGet(`pvp_battle_${gid}`);

  if (_autoMode < 2) {
    seal.replyToSender(ctx, msg, '.setaiact 仅在 setab=2（Python后端模式）下可用。');
    return seal.ext.newCmdExecuteResult(true);
  }

  // ── 无活跃战斗 → 持久化存储，下次战斗创建时自动应用 ──
  if (!_battleId) {
    const storeKey = `ai_overrides_${gid}`;
    let stored = {};
    try { stored = JSON.parse(ext.storageGet(storeKey) || '{}'); } catch (e) {}

    if (parsed.clear && Object.keys(parsed.overrides).length === 0) {
      // Pure clear: remove this target's override
      delete stored[parsed.target];
    }
    if (Object.keys(parsed.overrides).length > 0) {
      // Store/update override for this target (clear + set = overwrite)
      stored[parsed.target] = parsed.overrides;
    }

    ext.storageSet(storeKey, JSON.stringify(stored));

    let confirm = `[.setaiact] 已为 ${parsed.target} 保存AI策略（下次战斗生效）`;
    if (parsed.clear && Object.keys(parsed.overrides).length === 0) {
      confirm = `[.setaiact] 已清空 ${parsed.target} 的预存AI策略`;
    } else {
      confirm += `:\n${describeOverride(parsed.overrides)}`;
    }
    seal.replyToSender(ctx, msg, confirm);
    return seal.ext.newCmdExecuteResult(true);
  }

  // ── 有活跃战斗 → 走现有 API 流程 ──
  const payload = {
    player_id: ctx.player.userId,
    target_serial: parsed.target,
    clear: parsed.clear,
    overrides: parsed.overrides,
  };

  try {
    const result = await pvpFetch(`/api/pvp/${_battleId}/setaiact`, payload);
    if (result.error) {
      seal.replyToSender(ctx, msg, `[.setaiact] ${result.message}`);
      return seal.ext.newCmdExecuteResult(true);
    }
    // Build confirmation message
    let confirm = `[.setaiact] 已为 ${result.target_name || parsed.target} 设定AI策略`;
    if (parsed.clear) confirm += '（已清空旧策略）';
    if (Object.keys(parsed.overrides).length > 0) {
      confirm += `:\n${describeOverride(parsed.overrides)}`;
    } else if (parsed.clear) {
      confirm += '，恢复使用AI学习权重。';
    }
    seal.replyToSender(ctx, msg, confirm);
  } catch (e) {
    seal.replyToSender(ctx, msg, `[.setaiact] 请求失败: ${e.message || e}`);
  }
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .chreload — 手动重载角色卡数据
// ============================================================
const cmdChreload = seal.ext.newCmdItemInfo();
cmdChreload.name = 'chreload';
cmdChreload.help =
  '.chreload — 手动重载Python后端角色卡数据（characters_data_pvp.py），无需重启服务器。';
cmdChreload.allowDelegate = true;
cmdChreload.solve = async (ctx, msg, cmdArgs) => {
  try {
    const serverUrl = getPvpServerUrl();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    const resp = await backendFetch(`${serverUrl}/api/reload_chardata`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({}),
    });
    clearTimeout(timeoutId);
    const result = await resp.json();
    if (result.ok) {
      seal.replyToSender(ctx, msg, `[.chreload] ${result.message}`);
    } else {
      seal.replyToSender(ctx, msg, `[.chreload] 重载失败: ${result.message}`);
    }
  } catch (e) {
    seal.replyToSender(ctx, msg, `[.chreload] 请求失败: ${e.message || e}`);
  }
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .train  — v1.4.0 AI训练指令
// ============================================================
const cmdTrain = seal.ext.newCmdItemInfo();
cmdTrain.name = 'train';
cmdTrain.help =
  '.train // 执行一次PVP训练，完成后自动重载Q表';
cmdTrain.solve = async (ctx, msg, cmdArgs) => {
  const gid = getGid(ctx);
  try {
    const serverUrl = getPvpServerUrl();
    // Start training
    const startResp = await backendFetch(`${serverUrl}/api/train/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const startResult = await startResp.json();
    if (startResult.error) {
      seal.replyToSender(ctx, msg, `[.train] 启动失败: ${startResult.message}`);
      return seal.ext.newCmdExecuteResult(true);
    }

    const jobId = startResult.job_id;
    seal.replyToSender(ctx, msg, `[.train] 训练已启动 (${jobId})，预计需数分钟，完成后将自动通知...`);

    // Poll for completion (every 15 seconds, max 40 minutes)
    const pollInterval = 15000;
    const maxPolls = 160;
    let polled = 0;

    const poll = async () => {
      if (polled >= maxPolls) {
        seal.replyToSender(ctx, msg, '[.train] 训练超时（>40分钟），请检查后端日志。');
        return;
      }
      polled++;
      try {
        const statusResp = await backendFetch(`${serverUrl}/api/train/${jobId}/status`);
        const status = await statusResp.json();
        if (status.status === 'completed') {
          seal.replyToSender(ctx, msg, `[.train] ${status.message || '训练完成！'}`);
          return;
        } else if (status.status === 'failed') {
          seal.replyToSender(ctx, msg, `[.train] ${status.message || '训练失败'}`);
          return;
        }
        setTimeout(poll, pollInterval);
      } catch (e) {
        setTimeout(poll, pollInterval);
      }
    };
    setTimeout(poll, pollInterval);
  } catch (e) {
    seal.replyToSender(ctx, msg, `[.train] 请求失败: ${e.message || e}`);
  }
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .jour  — v1.4.0 AI锦标赛指令
//  语法: .jour [3/2/1/ALL]
//  全部输出以图片形式发送
// ============================================================
const cmdJour = seal.ext.newCmdItemInfo();
cmdJour.name = 'jour';
cmdJour.help =
  '.jour     // 运行全部三种赛制锦标赛 (1v1+2v2+3v3)\n' +
  '.jour 3   // 仅运行 3v3\n' +
  '.jour 2   // 仅运行 2v2\n' +
  '.jour 1   // 仅运行 1v1\n' +
  '.jour stop // 停止当前正在运行的锦标赛\n' +
  '输出格式由 pictmode 配置决定（0=文本, 1=图片）。';
cmdJour.solve = async (ctx, msg, cmdArgs) => {
  const gid = getGid(ctx);
  const arg = (cmdArgs.getArgN(1) || 'ALL').toUpperCase();

  // Handle .jour stop
  if (arg === 'STOP') {
    try {
      const serverUrl = getPvpServerUrl();
      // Find running tournament job
      const listResp = await backendFetch(`${serverUrl}/api/jour/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stop_all: true }),
      });
      // Try stopping via stored job_id
      const storedJobId = ext.storageGet(`jour_job_${gid}`);
      if (storedJobId) {
        const stopResp = await backendFetch(`${serverUrl}/api/jour/${storedJobId}/stop`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const stopResult = await stopResp.json();
        ext.storageSet(`jour_job_${gid}`, '');
        seal.replyToSender(ctx, msg, `[.jour] ${stopResult.message || '锦标赛已停止'}`);
      } else {
        seal.replyToSender(ctx, msg, '[.jour] 当前没有运行中的锦标赛。');
      }
    } catch (e) {
      seal.replyToSender(ctx, msg, `[.jour] 停止失败: ${e.message || e}`);
    }
    return seal.ext.newCmdExecuteResult(true);
  }
  let mode = 'all';
  if (arg === '1') mode = '1';
  else if (arg === '2') mode = '2';
  else if (arg === '3') mode = '3';

  const modeLabel = mode === 'all' ? '1v1+2v2+3v3' : `${mode}v${mode}`;
  seal.replyToSender(ctx, msg, `[.jour] 锦标赛已启动（${modeLabel}），请耐心等待...`);

  try {
    const serverUrl = getPvpServerUrl();
    const startResp = await backendFetch(`${serverUrl}/api/jour/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    const startResult = await startResp.json();
    if (startResult.error) {
      seal.replyToSender(ctx, msg, `[.jour] 启动失败: ${startResult.message}`);
      return seal.ext.newCmdExecuteResult(true);
    }

    const jobId = startResult.job_id;
    ext.storageSet(`jour_job_${gid}`, jobId);

    const pictmode = seal.ext.getIntConfig(ext, 'pictmode');
    // Phase accumulators — collect text for each phase
    let currentPhase = '';
    let phaseBuffer = [];

    const sendOutput = async (text) => {
      if (!text || !text.trim()) return;
      if (pictmode === 1) {
        // Render as image
        try {
          const renderResp = await backendFetch(`${serverUrl}/api/render`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }),
          });
          const renderResult = await renderResp.json();
          if (renderResult.images && renderResult.images.length > 0) {
            for (const b64 of renderResult.images) {
              seal.replyToSender(ctx, msg, `[CQ:image,file=base64://${b64}]`);
            }
            return;
          }
        } catch (e) { /* fall through to text */ }
      }
      // Text mode (or image fallback)
      seal.replyToSender(ctx, msg, text.substring(0, 4000));
    };

    // Phases that should be sent to group chat (prelim process is NOT sent)
    const PUBLIC_PHASES = new Set(['standings', 'bracket', 'ko_result', 'sf_detail', 'final', 'done']);

    const flushPhaseBuffer = async () => {
      if (phaseBuffer.length === 0) return;
      const text = phaseBuffer.join('\n');
      phaseBuffer = [];
      // Only send to group if this phase is public
      if (PUBLIC_PHASES.has(currentPhase) || currentPhase === 'done') {
        await sendOutput(text);
      }
    };

    let phaseEntryCount = 0;
    const pollOutput = async () => {
      try {
        const pollResp = await backendFetch(`${serverUrl}/api/jour/${jobId}/poll`);
        const pollResult = await pollResp.json();

        if (pollResult.entries && pollResult.entries.length > 0) {
          for (const entry of pollResult.entries) {
            if (entry.type === 'done') {
              await flushPhaseBuffer();
              ext.storageSet(`jour_job_${gid}`, '');
              try {
                const resultsResp = await backendFetch(`${serverUrl}/api/jour/${jobId}/results`);
                const resultsData = await resultsResp.json();
                if (resultsData.results && resultsData.results.result) {
                  await sendOutput(resultsData.results.result);
                }
              } catch (e) { /* ignore */ }
              return;
            }
            if (entry.type === 'error') {
              ext.storageSet(`jour_job_${gid}`, '');
              seal.replyToSender(ctx, msg, `[.jour] 错误: ${entry.msg}`);
              return;
            }
            if (entry.type === 'log') {
              const phase = entry.phase;
              const logMsg = entry.msg || '';

              // Phase transition: flush previous phase buffer
              if (phase !== currentPhase && phaseBuffer.length > 0) {
                await flushPhaseBuffer();
                phaseEntryCount = 0;
              }
              currentPhase = phase;
              phaseBuffer.push(logMsg);
              phaseEntryCount++;
              // Mid-phase flush: every 15 entries to prevent excessive accumulation
              // (only for public phases; prelim phases are silently buffered and discarded on phase change)
              if (phaseEntryCount >= 15 && PUBLIC_PHASES.has(phase)) {
                await flushPhaseBuffer();
                phaseEntryCount = 0;
              }
            }
          }
        }

        if (pollResult.status === 'running') {
          setTimeout(pollOutput, 5000);
        } else if (pollResult.status === 'completed') {
          await flushPhaseBuffer();
          setTimeout(pollOutput, 1000);
        } else if (pollResult.status === 'failed') {
          await flushPhaseBuffer();
          seal.replyToSender(ctx, msg, '[.jour] 锦标赛执行失败，请检查后端日志。');
        }
      } catch (e) {
        setTimeout(pollOutput, 10000);
      }
    };

    setTimeout(pollOutput, 5000);
  } catch (e) {
    seal.replyToSender(ctx, msg, `[.jour] 请求失败: ${e.message || e}`);
  }
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .sim  — v1.4.0 快速战斗模拟
//  语法同 python sim.py，但 -- 参数去掉双横线
// ============================================================
const cmdSim = seal.ext.newCmdItemInfo();
cmdSim.name = 'sim';
cmdSim.help =
  '.sim TEAM_A vs TEAM_B [-n N] [-m WxH] [-s SEED] [season S] [verbose]\n' +
  '.sim mode table format 1v1|2v2|3v3 [-n N] [teams "..."] [-s SEED] [season S]';
cmdSim.solve = async (ctx, msg, cmdArgs) => {
  const rawArgs = cmdArgs.cleanArgs || '';
  const args = rawArgs.split(/\s+/).filter(a => a.length > 0);
  if (args.length === 0) {
    seal.replyToSender(ctx, msg, '用法：.sim TEAM_A vs TEAM_B [-n N] [-m WxH] [-s SEED] [season S] [verbose]\n.sim mode table format 1v1|2v2|3v3 [-n N] [teams "..."]');
    return seal.ext.newCmdExecuteResult(true);
  }

  let params = { mode: 'single' };
  let isTable = false;
  let verbose = false;

  // Check for mode table
  const modeIdx = args.findIndex(a => a === 'mode');
  if (modeIdx >= 0 && modeIdx + 1 < args.length && args[modeIdx + 1] === 'table') {
    isTable = true;
    params.mode = 'table';
  }

  if (isTable) {
    // Parse table mode args
    // format
    const fmtIdx = args.findIndex(a => a === 'format');
    if (fmtIdx >= 0 && fmtIdx + 1 < args.length) {
      params.format = args[fmtIdx + 1];
    }
    // teams
    const teamsIdx = args.findIndex(a => a === 'teams');
    if (teamsIdx >= 0 && teamsIdx + 1 < args.length) {
      params.teams = args[teamsIdx + 1];
    }
    // -n, -m, -s, season
    const nIdx = args.findIndex(a => a === '-n');
    if (nIdx >= 0 && nIdx + 1 < args.length) params.n = parseInt(args[nIdx + 1]) || 50;
    const mIdx = args.findIndex(a => a === '-m');
    if (mIdx >= 0 && mIdx + 1 < args.length) params.map_size = args[mIdx + 1];
    const sIdx = args.findIndex(a => a === '-s');
    if (sIdx >= 0 && sIdx + 1 < args.length) params.seed = parseInt(args[sIdx + 1]);
    const seasonIdx = args.findIndex(a => a === 'season');
    if (seasonIdx >= 0 && seasonIdx + 1 < args.length) params.season = parseInt(args[seasonIdx + 1]);
  } else {
    // Single mode: find "vs" separator
    const vsIdx = args.findIndex(a => a.toLowerCase() === 'vs');
    if (vsIdx < 0) {
      seal.replyToSender(ctx, msg, '用法：.sim TEAM_A vs TEAM_B [-n N] [-m WxH] [-s SEED] [season S] [verbose]');
      return seal.ext.newCmdExecuteResult(true);
    }
    // Left side = team_a, parse tokens (can be + separated)
    const leftTokens = args.slice(0, vsIdx);
    const leftStr = leftTokens.join('+');
    params.team_a = leftStr.split('+').filter(a => a.length > 0);

    // Right side = team_b + options
    const right = args.slice(vsIdx + 1);
    const rightParts = [];
    const optionParts = [];
    let inOption = false;
    for (const t of right) {
      if (t === '-n' || t === '-m' || t === '-s' || t === 'verbose' || t === 'season') {
        inOption = true;
        optionParts.push(t);
      } else if (inOption) {
        optionParts.push(t);
        inOption = false;
      } else {
        rightParts.push(t);
      }
    }
    const rightStr = rightParts.join('+');
    params.team_b = rightStr.split('+').filter(a => a.length > 0);

    if (params.team_a.length === 0 || params.team_b.length === 0) {
      seal.replyToSender(ctx, msg, '错误：双方都需要至少一个角色。语法: .sim Y5 vs Y1');
      return seal.ext.newCmdExecuteResult(true);
    }

    // Parse options from combined args and right side options
    const allOptions = [...args, ...optionParts]; // scan all for options
    const nIdx2 = allOptions.findIndex((a, i) => a === '-n' && i + 1 < allOptions.length);
    if (nIdx2 >= 0) params.n = parseInt(allOptions[nIdx2 + 1]) || 100;
    const mIdx2 = allOptions.findIndex((a, i) => a === '-m' && i + 1 < allOptions.length);
    if (mIdx2 >= 0) params.map_size = allOptions[mIdx2 + 1];
    const sIdx2 = allOptions.findIndex((a, i) => a === '-s' && i + 1 < allOptions.length);
    if (sIdx2 >= 0) params.seed = parseInt(allOptions[sIdx2 + 1]);
    const seasonIdx2 = allOptions.findIndex((a, i) => a === 'season' && i + 1 < allOptions.length);
    if (seasonIdx2 >= 0) params.season = parseInt(allOptions[seasonIdx2 + 1]);
    verbose = right.includes('verbose') || args.includes('verbose');
    params.verbose = verbose;
  }

  seal.replyToSender(ctx, msg, '[.sim] 正在模拟，请稍候...');

  try {
    const result = await pvpFetch('/api/sim', params);
    if (result.error) {
      seal.replyToSender(ctx, msg, `[.sim] 错误: ${result.message}`);
      return seal.ext.newCmdExecuteResult(true);
    }
    const output = result.output || '(无输出)';
    // Display respecting pictmode
    const pictmode = seal.ext.getIntConfig(ext, 'pictmode');
    if (pictmode === 1) {
      const serverUrl = getPvpServerUrl();
      try {
        const renderResp = await backendFetch(`${serverUrl}/api/render`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: output }),
        });
        const renderResult = await renderResp.json();
        if (renderResult.images && renderResult.images.length > 0) {
          for (const b64 of renderResult.images) {
            seal.replyToSender(ctx, msg, `[CQ:image,file=base64://${b64}]`);
          }
          return seal.ext.newCmdExecuteResult(true);
        }
      } catch (e) { /* fall through to text */ }
    }
    // Text mode (or image fallback)
    seal.replyToSender(ctx, msg, output.substring(0, 4000));
  } catch (e) {
    seal.replyToSender(ctx, msg, `[.sim] 请求失败: ${e.message || e}`);
  }
  return seal.ext.newCmdExecuteResult(true);
};

// ============================================================
//  .tlist — 显示完整先攻表，按队伍分组
// ============================================================
const cmdTlist = seal.ext.newCmdItemInfo();
cmdTlist.name = 'tlist';
cmdTlist.help = '.tlist — 显示当前先攻表，按队伍分组显示所有角色及召唤物。';
cmdTlist.solve = (ctx, msg, cmdArgs) => {
  getAutoMode(ctx);
  const gid = getGid(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);

  // Setab=2: fetch from server
  if (battleId) {
    const serverUrl = getPvpServerUrl() + '/api/pvp/' + battleId + '/initiative';
    backendFetch(serverUrl).then(r => r.json()).then(result => {
      if (result.error) {
        seal.replyToSender(ctx, msg, `[tlist] ${result.message}`);
        return;
      }
      seal.replyToSender(ctx, msg, result.display || '无先攻数据');
    }).catch(e => {
      seal.replyToSender(ctx, msg, `[tlist] 请求失败: ${e.message || e}`);
    });
    return seal.ext.newCmdExecuteResult(true);
  }

  return replyBackendBattleRequired(ctx, msg);
// 退役本地实现见 Git 历史；当前仅支持后端模式。
};

// ============================================================
//  Register all commands
// ============================================================
ext.cmdMap['setab']     = cmdSetab;
ext.cmdMap['setrestim'] = cmdSetrestim;
ext.cmdMap['bta']       = makeBtaCmd('bta');
// ============================================================
//  Utility: Forward message (合并聊天记录) for AI turn display
//  Adapted from getSong_v2.js sendForwardMessage
// ============================================================
function _getDigits(str) {
  if (!str) return '';
  const m = String(str).match(/\d+/);
  return m ? m[0] : '';
}

function _makeForwardNode(userId, nickname, text) {
  return {
    type: "node",
    data: {
      user_id: userId,
      nickname: nickname,
      content: {
        type: "text",
        data: { text: String(text || "") },
      },
    },
  };
}

function sendForwardMessage(ctx, msg, texts, summaryTitle) {
  const epId = (ctx && ctx.endPoint && ctx.endPoint.userId) || "";
  const userId = _getDigits(epId) || "10000";
  const nickname = seal.formatTmpl(ctx, "核心:骰子名字") || "骰娘";
  const messages = (texts || []).map((t) => _makeForwardNode(userId, nickname, t));

  const title = summaryTitle || "自动战斗回合";
  const data = {
    messages: messages,
    news: [{ text: title }],
    prompt: title,
    summary: `查看${messages.length}条消息`,
    source: `${nickname}聊天记录`,
  };

  if (ctx.isPrivate) {
    const uid = _getDigits(ctx.player && ctx.player.userId);
    if (uid) data.user_id = uid;
  } else {
    const gid = _getDigits(ctx.group && ctx.group.groupId);
    if (gid) data.group_id = gid;
  }

  try {
    if (typeof http !== "undefined" && http && typeof http.getData === "function") {
      http.getData(epId, "send_forward_msg", data);
      return true;
    }
  } catch (e) {
    // fallback
  }
  const fallback = (texts || []).join("\n\n");
  seal.replyToSender(ctx, msg, fallback);
  return false;
}
// ============================================================

ext.cmdMap['btab']      = makeBtaCmd('btab');
ext.cmdMap['btap']      = makeBtaCmd('btap');
ext.cmdMap['btab2']     = makeBtaCmd('btab2');
ext.cmdMap['btab3']     = makeBtaCmd('btab3');
ext.cmdMap['btap2']     = makeBtaCmd('btap2');
ext.cmdMap['btap3']     = makeBtaCmd('btap3');
ext.cmdMap['e']         = makeECmd('e');
ext.cmdMap['eb']        = makeECmd('eb');
ext.cmdMap['ep']        = makeECmd('ep');
ext.cmdMap['eb2']       = makeECmd('eb2');
ext.cmdMap['eb3']       = makeECmd('eb3');
ext.cmdMap['ep2']       = makeECmd('ep2');
ext.cmdMap['ep3']       = makeECmd('ep3');
ext.cmdMap['hs']        = cmdHs;
ext.cmdMap['unh']       = cmdUnh;
// ext.cmdMap['btastart'] = cmdBtaStart; // 旧本地入口已退役
ext.cmdMap['btastart'] = cmdBtaStartFull2;
ext.cmdMap['btaend']   = cmdBtaEnd;
// ext.cmdMap['stb'] = cmdStb; // 旧本地HP修改已退役
ext.cmdMap['stb'] = makeRetiredLocalCmd('stb');
ext.cmdMap['stsave']   = cmdStsave;
ext.cmdMap['as']       = cmdAs;
ext.cmdMap['asfull']   = cmdAsfull;
ext.cmdMap['asall']    = cmdAsall;
ext.cmdMap['unbind']   = cmdUnbind;
ext.cmdMap['pr']       = cmdPr;
ext.cmdMap['app']      = cmdApp;
ext.cmdMap['rem']      = cmdRem;
ext.cmdMap['cm']       = cmdCm;
ext.cmdMap['stc']      = cmdStc;
// ext.cmdMap['btaint'] = cmdBtaInt; // 旧本地先攻已退役
ext.cmdMap['btaint'] = makeRetiredLocalCmd('btaint');
ext.cmdMap['a']        = makeAdditionalCmd();
ext.cmdMap['m']        = makeMoveCmd();
// ext.cmdMap['btastartfull'] = cmdBtaStartFull; // 旧本地入口已退役
ext.cmdMap['btastartfull'] = cmdBtaStartFull2;
ext.cmdMap['btastartfull2'] = cmdBtaStartFull2;
ext.cmdMap['btastt2'] = cmdBtaStartFull2;
ext.cmdMap['btastartfullai'] = cmdBtaStartFullAI;
ext.cmdMap['btastai'] = cmdBtaStartFullAI;
ext.cmdMap['btast'] = cmdBtaStartFull2;  // .btast alias for .btastartfull2
ext.cmdMap['setaiact'] = cmdSetaiact;
ext.cmdMap['chreload']  = cmdChreload;
ext.cmdMap['train']     = cmdTrain;
ext.cmdMap['jour']      = cmdJour;
ext.cmdMap['sim']       = cmdSim;
ext.cmdMap['tlist']     = cmdTlist;


// ============================================================
//  .i end  — 手动结束当前回合 (.setab 2)
// ============================================================
const cmdI = seal.ext.newCmdItemInfo();
cmdI.name = 'i';
cmdI.help = '.i end // 手动结束当前回合，剩余主动作和附加动作清零，推进至下一角色';
cmdI.allowDelegate = true;
cmdI.solve = async (ctx, msg, cmdArgs) => {
  const args = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
  if (args.length < 1 || args[0].toLowerCase() !== 'end') {
    seal.replyToSender(ctx, msg, '用法：.i end // 结束当前回合');
    return seal.ext.newCmdExecuteResult(true);
  }

  const gid = getGid(ctx);
  const _iMctx = seal.getCtxProxyFirst(ctx, cmdArgs) || ctx;
  const _iActingId = _iMctx.player ? _iMctx.player.userId : ctx.player.userId;

  // ── .setab 2 HTTP path ──
  const autoMode = getAutoMode(ctx);
  const battleId = ext.storageGet(`pvp_battle_${gid}`);
  if (autoMode >= 2 && battleId) {
    pvpFetch(`/api/pvp/${battleId}/action`, {
      player_id: _iActingId,
      action: '.i end',
      target: '',
      args: '',
      restim_mode: ext.storageGet(`bta_restim_${_iActingId}`) || '0',
      allow_failed_reaction: seal.ext.getIntConfig(ext, '失败攻击允许反应'),
    }).then(async result => {
      if (result.error) {
        seal.replyToSender(ctx, msg, `[.setab 2] ${result.message}`);
        return;
      }
      if (!result.output || !result.output.trim()) {
        result.output = '回合已结束。';
      }
      await renderBattleResponse(gid, result, ctx, msg);
    });
    return seal.ext.newCmdExecuteResult(true);
  }

  return replyBackendBattleRequired(ctx, msg);
// 退役本地实现见 Git 历史；当前仅支持后端模式。
};
ext.cmdMap['i'] = cmdI;
// Register .s0 through .s30 skill commands
for (let si = 0; si <= 30; si++) {
  ext.cmdMap[`s${si}`] = makeSkillCmd(si);
}

// .c — 主动作前缀命令（.c sN 委托到 .sN）
const cmdC = seal.ext.newCmdItemInfo();
cmdC.name = 'c';
cmdC.help = '.c s<序号> // 主动作：使用技能（等同于直接 .s<序号>）';
cmdC.allowDelegate = true;
cmdC.solve = (ctx, msg, cmdArgs) => {
  const args = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
  if (args.length < 1 || !/^s\d+$/i.test(args[0])) {
    seal.replyToSender(ctx, msg, '用法：.c s<序号>（如 .c s2, .c s0）');
    return seal.ext.newCmdExecuteResult(true);
  }
  // Delegate to the corresponding .sN command
  const skillCmd = ext.cmdMap[args[0].toLowerCase()];
  if (skillCmd && skillCmd.solve) {
    // Rewrite cmdArgs to strip the .c prefix
    const newArgs = cmdArgs.cleanArgs.replace(/^s\d+\s*/, '');
    cmdArgs.cleanArgs = args[0];
    return skillCmd.solve(ctx, msg, cmdArgs);
  }
  seal.replyToSender(ctx, msg, `未找到命令 ${args[0]}`);
  return seal.ext.newCmdExecuteResult(true);
};
ext.cmdMap['c'] = cmdC;

// 退役本地实现见 Git 历史；当前仅支持后端模式。
const cmdU = seal.ext.newCmdItemInfo();
cmdU.name = 'u';
cmdU.help = '.u <物品名> [能力序号] // 使用物品的能力（如 .u 治疗药水）';
cmdU.solve = (ctx, msg, cmdArgs) => {
  const args = cmdArgs.cleanArgs.split(/\s+/).filter(a => a.length > 0);
  if (args.length < 1) {
    seal.replyToSender(ctx, msg, '用法：.u <物品名> [能力序号]');
    return seal.ext.newCmdExecuteResult(true);
  }
  const itemName = args[0];
  // Look up item from character card
  const itemVal = getStrAttr(ctx, `物品_${itemName}`) || getStrAttr(ctx, itemName);
  if (!itemVal) {
    seal.replyToSender(ctx, msg, `未找到物品【${itemName}】。请先使用 .st 录入物品属性。`);
    return seal.ext.newCmdExecuteResult(true);
  }
  seal.replyToSender(ctx, msg, `${seal.format(ctx, '{$t玩家}')} 使用物品【${itemName}】：${itemVal}`);
  return seal.ext.newCmdExecuteResult(true);
};
// ext.cmdMap['g'] = cmdG; // 旧本地制造物转移已退役
ext.cmdMap['g'] = makeRetiredLocalCmd('g');
ext.cmdMap['u'] = cmdU;

// Hook: track spell count / combat flag during transformation,
//       and real-time .st attribute sync during combat
ext.onCommandReceived = (ctx, msg, cmdArgs) => {
  // Use mctx (the @mentioned target) to read transformed/combat state,
  // because .hs / .bta start set flags on mctx, not ctx
  const mctx = seal.getCtxProxyFirst(ctx, cmdArgs);
  const cmd = cmdArgs.command.toLowerCase();

  // --- Transformed state tracking ---
  const transformedV = seal.vars.intGet(mctx, '$gHsTransformed');
  if (transformedV[1] && transformedV[0]) {
    if (cmd === 'bta' || cmd === 'btab' || cmd === 'btap' ||
        cmd === 'btab2' || cmd === 'btab3' || cmd === 'btap2' || cmd === 'btap3' ||
        cmd === 'e' || cmd === 'eb' || cmd === 'ep' ||
        cmd === 'eb2' || cmd === 'eb3' || cmd === 'ep2' || cmd === 'ep3' ||
        /^s[0-9]/i.test(cmd) || cmd === 'a' || cmd === 'g' || cmd === 'i') {
      const flagV = seal.vars.intGet(mctx, '$gHsCombatFlag');
      seal.vars.intSet(mctx, '$gHsCombatFlag', (flagV[1] ? flagV[0] : 0) + 1);
    }
    if (/^s[0-9]/i.test(cmd) || cmd === 'cast' || cmd === 'spell') {
      const cntV = seal.vars.intGet(mctx, '$gHsSpellCount');
      seal.vars.intSet(mctx, '$gHsSpellCount', (cntV[1] ? cntV[0] : 0) + 1);
      // Track per-spell usage for proficiency
      if (/^s(\d+)$/i.test(cmd)) {
        const spellIdx = parseInt(cmd.match(/^s(\d+)$/i)[1]);
        const trackKey = `$gHsSpellUsed_${spellIdx}`;
        const usedV = seal.vars.intGet(mctx, trackKey);
        seal.vars.intSet(mctx, trackKey, (usedV[1] ? usedV[0] : 0) + 1);
      }
    }
  }

  // --- Real-time .st attribute sync during active combat ---
  const combatV = seal.vars.intGet(mctx, '$gCombatActive');
  if (combatV[1] && combatV[0] && mctx && mctx.player) {
    if (cmd === 'st') {
      const args = (cmdArgs.cleanArgs || '').trim();
      if (args) {
        const groupId = mctx.group ? mctx.group.groupId : 'private';
        // COC7 .st format: concatenated key-value pairs without separators.
        // e.g. "体力13魔力11理智65" or "体力+5" or "体力-3"
        // Scan for known attribute names and extract the following signed number.
        const hpPatterns = ['体力','hp','HP'];
        const mpPatterns = ['魔力','mp','MP'];
        const sanPatterns = ['理智','san','SAN'];
        const allPatterns = [...hpPatterns, ...mpPatterns, ...sanPatterns];
        for (const pat of allPatterns) {
          // Find the attribute name in the string
          const idx = args.indexOf(pat);
          if (idx === -1) continue;
          // Extract the value that follows: optional sign + digits
          const after = args.slice(idx + pat.length);
          const valMatch = after.match(/^([+-]?\d+)/);
          if (!valMatch) continue;
          const valStr = valMatch[1];
          const delta = parseInt(valStr);
          if (isNaN(delta)) continue;
          const isHP = hpPatterns.includes(pat);
          const isMP = mpPatterns.includes(pat);
          const isSAN = sanPatterns.includes(pat);
          const hpStore = getCombatHP(groupId);
          const uid = mctx.player.userId;
          let storeKey, curVal;
          if (isHP) { storeKey = uid; curVal = hpStore[uid]; }
          else if (isMP) { storeKey = 'mp_' + uid; curVal = hpStore[storeKey]; }
          else { storeKey = 'san_' + uid; curVal = hpStore[storeKey]; }
          if (curVal === undefined) {
            const cv = seal.vars.intGet(mctx, pat);
            curVal = cv[1] ? cv[0] : (isSAN ? 50 : 10);
          }
          if (valStr.startsWith('+') || valStr.startsWith('-')) {
            hpStore[storeKey] = Math.max(0, curVal + delta);
          } else {
            hpStore[storeKey] = Math.max(0, delta);
          }
          setCombatHP(groupId, hpStore);
        }
      }
    }
  }
};

console.log('[autocombat] 半自动战斗扩展已加载，仅启用Python后端模式（setab=2）');
console.log('[autocombat] 指令: .setab .setrestim .btastart/.btaend .bta .e .hs .unh .stsave .as .asfull .asall .cm .a .s0-.s30 .btastartfull .btastartfull2 .btastartfullai .i end .train .jour');
console.log('[autocombat] v1.4.0: 全setab2指令代骰、AI训练(.train)、锦标赛(.jour)、整合后端');
