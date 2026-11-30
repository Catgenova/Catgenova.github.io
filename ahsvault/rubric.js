// AH Vault skill rubric: prices a hero kit so heroes stay balanced against a
// target set by their star level, while any one skill can still be unusual.
// Plain browser JS, no dependencies: window.Rubric.
//
// WHERE THE RULES COME FROM (the web game's archetype balance sheet, used as
// the only reference):
//   - One currency. The sheet's "worth" is damage + healing + mitigation +
//     assist, all counted as HP: a support who buys the team an extra swing has
//     done the same size of favour as one who heals the swing back. Here every
//     effect is priced in POWER POINTS (PP), where 1 PP = 1% ATK of damage
//     landed on one enemy. One ordinary hit (100% ATK, one target) = 100 PP.
//   - Healing is not damage 1:1 in raw HP. On the sheet, healers post ~435
//     HP/s against ~115 for damage dealers at the same strength, because heals
//     are big numbers that overheal. So heals are priced per OUTPUT TYPE: one
//     ordinary heal (25% max HP on one ally) is worth one ordinary hit.
//   - Assist. Buffs are credited with a share of the damage they help land
//     (the sheet splits each hit's credit between attacker and helpers).
//   - Tempo cap. Action-bar pushes are capped at 60% of a turn's output: a turn
//     is never entirely somebody else's doing.
//   - Poison is damage. Damage over time goes through DEF like everything else,
//     so it is priced as damage, a little behind for arriving late, a little
//     ahead for not missing.
//   - Full boards. Everything is measured 7 v 7; an ability that hits a row or
//     the whole field is priced against a full formation.
//
// HOW A KIT IS SCORED
//   1. Each effect: PP = attribute value (per cast, one target)
//                        × targeting weight × condition uptime × chance.
//   2. Each active skill: sum of its effects.
//   3. Cooldowns become usage shares: every turn the hero uses its best ready
//      skill (3, then 2, then 1); shares come from playing that out.
//   4. Per turn = Σ(skill PP × share) + passive PP per turn
//                 + positional PP per turn × occupancy.
//   5. Power = per-turn PP ÷ the yardstick 3★ kit's per-turn PP × 100.
//      Target = 100 × the star shelf (1★ 70 … 5★ 130), ± the band.
//
// ADDING AN ATTRIBUTE: proposals come in on the Skills page (the Sheet's
// Attributes tab). Each is priced in the same currency, then added to
// ATTRIBUTES with `source: "custom"`, `proposal: "<id>"` (which marks the
// proposal as priced on the page) and `rationale` (how its weight was set).
(function () {
  "use strict";

  const VERSION = "2026-11-30.3";

  // ------------------------------------------------------------------ tunables
  const K = {
    hit: 100,            // PP for 100% ATK on one enemy
    healTurn: 25,        // % max HP heal that equals one ordinary hit (so 1% = 4 PP)
    allyTurn: 100,       // PP an ally's turn is worth (what an ATK buff multiplies)
    incomingTurn: 60,    // PP of damage one hero takes per enemy turn (what DEF buffs protect)
    assist: 0.8,         // share of enabled damage credited to a buff
    tempoCap: 0.6,       // action bar pushes: 60% of a turn's output
    accuracy: 0.85,      // debuffs and control vs resistance, before the skill's own chance
    dotDelay: 0.9,       // damage over time arrives later
    overheal: 0.8,       // heals on several allies partly overheal
    shieldDecay: 0.85,   // shields can expire unused
    aoeDecay: 0.5,       // each extra body hit is worth half the first
    occupancy: 0.9,      // a positional only works in its hex
    band: 0.06,          // ± around the star target
    controlCap: 0.35,    // warn when hard control is over this share of active value
    defPerAtk: 0.75,     // 1% DEF scaling ≈ 0.75% ATK
    hpPerAtk: 8,         // 1% max HP scaling ≈ 8% ATK (HP is a much bigger number)
    // The game's DEF curve, damage × (1 − DEF/(DEF+300)), at a typical DEF of 200:
    defBreak: 0.44,      // 1% DEF removed ≈ 0.44% more damage taken
    defGain: 0.36,       // 1% DEF added ≈ 0.36% less damage taken
    focus: 1.5,          // allies' turns of damage that land on one debuffed enemy per turn
    hitsTaken: 1.2,      // hits a hero takes per turn of its own
    critRate: 0.2,       // typical crit chance (what +crit damage multiplies)
    critMult: 0.5,       // a crit adds +50% damage
    statusPressure: 30,  // PP of buffs/debuffs thrown at one hero per turn (what accuracy and resistance move)
    horizon: 6,          // own turns left in a fight, on average (for permanent effects)
  };

  // Star shelf: a kit's target relative to an ordinary 3★ (the game's shelf curve).
  const SHELF = { 1: 0.70, 2: 0.85, 3: 1.00, 4: 1.15, 5: 1.30 };

  // Which slots each star level fields, and their cooldown ranges.
  const SLOTS_BY_STARS = { 1: ["s1"], 2: ["s1", "s2"], 3: ["s1", "s2", "s3"], 4: ["s1", "s2", "s3"], 5: ["s1", "s2", "s3"] };
  const COOLDOWN = { s1: { min: 0, max: 0, label: "no cooldown" }, s2: { min: 2, max: 4, label: "short (2–4)" }, s3: { min: 4, max: 7, label: "long (4–7)" } };

  // ------------------------------------------------------------------ targeting
  // Expected bodies on a full 7-hero formation; weight = 1 + aoeDecay × (n − 1),
  // plus a small bonus where the game picks the best target for you.
  const n1 = (x) => Math.round(x * 10) / 10;
  const aoe = (n) => 1 + K.aoeDecay * (n - 1);
  const TARGETS = {
    self: { label: "Self", side: "ally", n: 1, w: () => 1 },
    ally: { label: "One ally", side: "ally", n: 1, w: () => 1 },
    "lowest-ally": { label: "Lowest-HP ally", side: "ally", n: 1, w: () => 1.15 },
    "lowest-allies": { label: "2 lowest-HP allies", side: "ally", n: 2, w: () => aoe(2) * 1.1 },
    "self-and-wounded-allies": { label: "Self + 2 most-wounded allies", side: "ally", n: 3, w: () => aoe(3) * 1.05 },
    "front-allies": { label: "Front-row allies", side: "ally", n: 3, w: () => aoe(3) },
    "all-allies": { label: "All allies", side: "ally", n: 7, w: () => aoe(7) },
    "dead-ally": { label: "A fallen ally", side: "ally", n: 1, w: () => 1 },
    enemy: { label: "One enemy", side: "enemy", n: 1, w: () => 1 },
    "front-enemies": { label: "Enemy front row", side: "enemy", n: 3, w: () => aoe(3) },
    "back-enemies": { label: "Enemy back row", side: "enemy", n: 2, w: () => aoe(2) + 0.1 },
    "enemy-row": { label: "One enemy row", side: "enemy", n: 3, w: () => aoe(3) },
    "front-and-center-enemies": { label: "Enemy front + center", side: "enemy", n: 5, w: () => aoe(5) },
    "random-enemy": { label: "A random enemy", side: "enemy", n: 1, w: () => 0.95 },
    "random-enemies": { label: "Random enemies (×3)", side: "enemy", n: 3, w: () => aoe(3) * 0.9 },
    "flank-enemies": { label: "Enemy front + back rows (not center)", side: "enemy", n: 6, w: () => aoe(6) },
    "all-enemies": { label: "All enemies", side: "enemy", n: 7, w: () => aoe(7) },
  };

  // ------------------------------------------------------------------ conditions
  // How often a conditional effect is actually on, as a multiplier.
  const CONDITIONS = {
    always: { label: "Always", up: 1 },
    "target-low": { label: "Target below 50% HP", up: 0.4 },
    "target-debuffed": { label: "Target has a debuff", up: 0.6 },
    "caster-low": { label: "Caster below 50% HP", up: 0.35 },
    "caster-high": { label: "Caster above 50% HP", up: 0.65 },
    "on-kill": { label: "On a kill", up: 0.3 },
    "on-crit": { label: "On a critical hit", up: 0.3 },
    "first-turn": { label: "First turn of battle only", up: 0.12 },
    "caster-full": { label: "Caster at full HP", up: 0.25 },
    "target-burning": { label: "Target is burning", up: 0.45 },
    "target-frozen": { label: "Target is frozen", up: 0.12 },
    "target-oiled": { label: "Target is oilslicked", up: 0.3 },
    "target-front": { label: "Target stands in the front row", up: 0.65 },
    "target-center": { label: "Target stands on the center hex", up: 0.17 },
    "target-back": { label: "Target stands in the back row", up: 0.17 },
  };
  // Passive triggers: how many times per turn of the hero's they fire.
  const TRIGGERS = {
    "turn-start": { label: "At the start of each of its turns", rate: 1 },
    "always-on": { label: "Always on (a standing modifier)", rate: 1 },
    "when-hit": { label: "When hit", rate: 1.2 },
    "ally-hit": { label: "When an ally is hit", rate: 2.5 },
    "on-skill": { label: "After using a skill", rate: 1 },
    "ally-dies": { label: "When an ally falls", rate: 0.15 },
    "enemy-dies": { label: "When an enemy falls", rate: 0.2 },
    "battle-start": { label: "Once, when battle starts", rate: 0.12 },
    "deal-damage": { label: "When it deals damage", rate: 1 },
    "ally-healed": { label: "When an ally is healed", rate: 1.5 },
    "ally-overheal": { label: "When a heal overflows", rate: 0.6 },
    "ally-buffed": { label: "When an ally is buffed", rate: 1 },
    "ally-debuffed": { label: "When an ally is debuffed", rate: 0.6 },
    "debuff-landed": { label: "When its debuff lands", rate: 0.6 },
    "on-dodge": { label: "When it dodges", rate: 0.2 },
    "enemy-frozen": { label: "When an enemy is frozen", rate: 0.12 },
    "burn-tick": { label: "When an enemy burn ticks", rate: 1.5 },
    "buff-stripped": { label: "When it strips a buff", rate: 0.2 },
  };

  // ------------------------------------------------------------------ attributes
  // value(p) → PP per cast on ONE target, before targeting, condition and chance.
  // `chance: true` adds a chance-to-land control (and the accuracy factor).
  // `game` names the web game's mechanic the attribute stands for, if any.
  const pct = (v) => Number(v) / 100;
  const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? "" : "s"}`;
  const turnsTxt = (t) => `for ${plural(t, "turn")}`;
  // A heal sized in % ATK, in heal PP (ATK is about 1/8 of max HP).
  const atkHeal = (pAtk) => (pAtk / K.hpPerAtk / K.healTurn) * K.hit;
  const healPP = (pHp) => (pHp / K.healTurn) * K.hit;
  // PP of a %-target-max-HP tick or hit.
  const tgtHp = (pHp) => K.hit * pct(pHp) * K.hpPerAtk * 0.9;
  const P = (k, label, def, min, max, step) => ({ k, label, def, min, max, ...(step ? { step } : {}) });
  const TURNS = (def = 2, max = 5) => P("turns", "turns", def, 1, max);

  const ATTRIBUTES = [
    // ---------------------------------------------------------- damage
    { id: "damage", cat: "damage", game: "damage", label: "Damage (% ATK)", params: [P("mult", "% ATK", 100, 5, 1000, 5)],
      value: (p) => K.hit * pct(p.mult), text: (p) => `${p.mult}% ATK damage` },
    { id: "damageDef", cat: "damage", game: "damageDef", label: "Damage (% DEF)", params: [P("mult", "% DEF", 100, 5, 1000, 5)],
      value: (p) => K.hit * pct(p.mult) * K.defPerAtk, text: (p) => `${p.mult}% DEF damage` },
    { id: "damageHp", cat: "damage", game: "damageHp, damageHpPct", label: "Damage (% caster max HP)", params: [P("mult", "% max HP", 10, 1, 100)],
      value: (p) => K.hit * pct(p.mult) * K.hpPerAtk, text: (p) => `${p.mult}% max-HP damage` },
    { id: "damageTargetHp", cat: "damage", game: "targetHpPct", label: "Damage (% target max HP)", params: [P("mult", "% target max HP", 8, 1, 50)],
      value: (p) => tgtHp(p.mult), text: (p) => `damage equal to ${p.mult}% of the target's max HP` },
    { id: "dot", cat: "damage", game: "dot (poison, rot)", label: "Poison (% ATK per turn)", params: [P("mult", "% ATK per turn", 30, 5, 200, 5), TURNS(2, 6)],
      chance: true, value: (p) => K.hit * pct(p.mult) * p.turns * K.dotDelay, text: (p) => `poison: ${p.mult}% ATK per turn ${turnsTxt(p.turns)}` },
    // Burn: each stack deals a % of the TARGET's max HP every turn, priced like
    // a %-target-HP hit per stack, per turn, a little behind for arriving late.
    // Every application is its own stack; there is no cap.
    { id: "burn", cat: "damage", game: "dot (burn)", label: "Burn (% target max HP per turn, per stack)",
      params: [P("pct", "% target max HP per stack per turn", 3, 0.5, 15, 0.5), P("stacks", "stacks applied", 1, 1, 5), TURNS(2, 6)],
      chance: true, value: (p) => tgtHp(p.pct) * p.stacks * p.turns * K.dotDelay,
      text: (p) => `burn: ${plural(p.stacks, "stack")}, each ${p.pct}% of the target's max HP per turn ${turnsTxt(p.turns)}` },
    { id: "doom", cat: "damage", game: "doom", label: "Doom (delayed hit that grows)", params: [P("mult", "% ATK when it lands", 160, 20, 500, 10), TURNS(3, 5)],
      chance: true, value: (p) => K.hit * pct(p.mult) * 1.25 * Math.pow(K.dotDelay, p.turns - 1),
      text: (p) => `doom: ${p.mult}% ATK in ${plural(p.turns, "turn")}, growing with damage the target takes; can't be dodged` },
    { id: "bounce", cat: "damage", game: "bounce, chain", label: "Bouncing hit", params: [P("mult", "% ATK per hit", 140, 10, 400, 10), P("hop", "% chance to hop again", 75, 10, 90, 5)],
      value: (p) => { const hits = 1 / (1 - pct(p.hop)); return K.hit * pct(p.mult) * aoe(hits); },
      text: (p) => `${p.mult}% ATK, then ${p.hop}% to hop to another enemy (≈${n1(1 / (1 - pct(p.hop)))} hits)` },
    { id: "spendBank", cat: "damage", game: "spendPouch", label: "Release a stored bank of damage", params: [P("cap", "% caster max HP banked (cap)", 12.5, 1, 40, 0.5), P("fill", "% full when spent", 80, 10, 100, 5)],
      value: (p) => K.hit * pct(p.cap * p.fill / 100) * K.hpPerAtk, text: (p) => `spend a bank of up to ${p.cap}% max HP (≈${p.fill}% full) as one hit` },
    { id: "detonateDots", cat: "damage", game: "detonate, detonateDoom", label: "Detonate damage over time", params: [P("pp", "PP of DoT/doom left on the target", 60, 5, 400, 5)],
      value: (p) => p.pp * 0.35, text: (p) => `deal every DoT/doom on the target now (≈${p.pp} PP waiting), removing them` },

    // ---------------------------------------------------------- damage riders (go on a skill beside its hit)
    { id: "ignoreDef", cat: "rider", game: "ignoreDef, defIgnoreAdd", label: "Rider: ignore % DEF", params: [P("amt", "% DEF ignored", 25, 5, 90, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.amt) * K.defBreak, text: (p) => `ignores ${p.amt}% DEF on a ${p.hit}% ATK hit` },
    { id: "critAdd", cat: "rider", game: "critAdd", label: "Rider: + crit chance on this hit", params: [P("amt", "% crit chance", 20, 5, 100, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.amt) * K.critMult, text: (p) => `+${p.amt}% crit chance on a ${p.hit}% ATK hit` },
    { id: "perCount", cat: "rider", game: "perTarget, perDeath, perAlly, perDebuff, perMirror", label: "Rider: + % ATK per counted thing",
      params: [P("add", "% ATK per count", 10, 1, 100), P("count", "expected count", 2, 0.5, 10, 0.5)],
      value: (p) => K.hit * pct(p.add) * p.count, text: (p) => `+${p.add}% ATK per count (≈${p.count}: extra targets, deaths, allies, debuffs or mirrors)` },
    { id: "bonusVs", cat: "rider", game: "bonusVs, bonusWhen, bonusPosition", label: "Rider: × damage when a condition holds",
      params: [P("mult", "damage ×, as %", 150, 110, 500, 10), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * (pct(p.mult) - 1), text: (p) => `×${n1(pct(p.mult))} damage on a ${p.hit}% ATK hit (set the condition)` },
    { id: "lifesteal", cat: "rider", game: "healDealt", label: "Rider: heal a share of damage dealt",
      params: [P("share", "% of damage dealt", 50, 5, 100, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => healPP(pct(p.hit) * pct(p.share) * (100 / K.hpPerAtk) * 0.6) * K.overheal,
      text: (p) => `heals ${p.share}% of the damage a ${p.hit}% ATK hit deals` },
    { id: "resetOnKill", cat: "rider", game: "resetOnKill", label: "Rider: cooldown resets on a kill", params: [P("pp", "PP of this skill", 200, 20, 800, 10)],
      value: (p) => p.pp * 0.3 * 0.5, text: (p) => `a kill hands this skill straight back (skill worth ≈${p.pp} PP)` },

    // ---------------------------------------------------------- healing and protection
    { id: "heal", cat: "heal", game: "healHpPct", label: "Heal (% target max HP)", params: [P("pct", "% max HP", 25, 1, 100)],
      value: (p) => healPP(p.pct), multiOverheal: true, text: (p) => `heal ${p.pct}% max HP` },
    { id: "healAtk", cat: "heal", game: "heal", label: "Heal (% caster ATK)", params: [P("pct", "% ATK", 150, 10, 800, 10)],
      value: (p) => atkHeal(p.pct), multiOverheal: true, text: (p) => `heal ${p.pct}% of the caster's ATK` },
    { id: "hot", cat: "heal", game: "hot", label: "Heal over time", params: [P("pct", "% max HP per turn", 8, 1, 40), TURNS(2, 6)],
      value: (p) => healPP(p.pct) * p.turns * K.dotDelay, multiOverheal: true, text: (p) => `heal ${p.pct}% max HP per turn ${turnsTxt(p.turns)}` },
    { id: "healPerDot", cat: "heal", game: "healPerDot", label: "Heal per DoT on the enemy side", params: [P("pct", "% ATK per DoT", 20, 5, 100, 5), P("dots", "expected DoTs", 3, 0, 12)],
      value: (p) => atkHeal(p.pct * p.dots), multiOverheal: true, text: (p) => `heal ${p.pct}% ATK for each DoT on the enemy side (≈${p.dots})` },
    { id: "shield", cat: "heal", game: "shield", label: "Shield (% target max HP)", params: [P("pct", "% max HP", 20, 1, 100)],
      value: (p) => healPP(p.pct) * K.shieldDecay, multiOverheal: true, text: (p) => `shield for ${p.pct}% max HP` },
    { id: "bubble", cat: "heal", game: "bubble", label: "Bubble (swallows the next hit)", params: [TURNS(2, 4)],
      value: (p) => K.incomingTurn * 1.5 * (1 - Math.pow(0.4, p.turns)), text: (p) => `bubble: the next hit is swallowed whole, ${turnsTxt(p.turns)}` },
    { id: "revive", cat: "heal", game: "revive, eggBearer", label: "Revive", params: [P("pct", "% max HP restored", 30, 1, 100)],
      value: (p) => 150 + healPP(p.pct) * 0.5, text: (p) => `revive with ${p.pct}% HP` },
    { id: "eatCorpses", cat: "heal", game: "eatCorpses", label: "Consume corpses (heal per body)", params: [P("pct", "% caster max HP per corpse", 12, 1, 40), P("bodies", "expected corpses", 2, 0, 8)],
      value: (p) => healPP(p.pct * p.bodies) * K.overheal + 15 * p.bodies, text: (p) => `eat every corpse: heal ${p.pct}% max HP each (≈${p.bodies}), and none can be revived` },
    { id: "cleanse", cat: "heal", game: "cleanse, removeStatus", label: "Cleanse debuffs", params: [P("count", "debuffs removed", 1, 1, 5)],
      value: (p) => 30 * p.count * 0.7, text: (p) => `remove ${plural(p.count, "debuff")}` },
    { id: "drawDebuffs", cat: "heal", game: "drawDebuffs", label: "Draw allies' debuffs onto self", params: [P("count", "debuffs drawn", 2, 1, 8)],
      value: (p) => 30 * p.count * 0.7 * 0.6, text: (p) => `pull ${plural(p.count, "debuff")} off allies onto the caster` },

    // ---------------------------------------------------------- buffs (credited a share of what they enable)
    { id: "buffAtk", cat: "buff", game: "buff atk", label: "Buff: +ATK", params: [P("amt", "% ATK", 30, 5, 100, 5), TURNS()],
      value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "buffCrit", cat: "buff", game: "buff critChance", label: "Buff: +crit chance", params: [P("amt", "% crit chance", 20, 5, 100, 5), TURNS()],
      value: (p) => pct(p.amt) * K.critMult * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% crit chance ${turnsTxt(p.turns)}` },
    { id: "buffCritDmg", cat: "buff", game: "buff critDamage", label: "Buff: +crit damage", params: [P("amt", "% crit damage", 40, 5, 150, 5), TURNS()],
      value: (p) => pct(p.amt) * K.critRate * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% crit damage ${turnsTxt(p.turns)}` },
    { id: "buffDef", cat: "buff", game: "buff def", label: "Buff: +DEF", params: [P("amt", "% DEF", 30, 5, 100, 5), TURNS()],
      value: (p) => pct(p.amt) * K.defGain * K.incomingTurn * K.hitsTaken * p.turns, text: (p) => `+${p.amt}% DEF ${turnsTxt(p.turns)}` },
    { id: "buffWard", cat: "buff", game: "buff damageTaken (ward)", label: "Buff: ward (−% damage taken)", params: [P("amt", "% less damage", 20, 5, 80, 5), TURNS()],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * p.turns, text: (p) => `ward: ${p.amt}% less damage taken ${turnsTxt(p.turns)}` },
    { id: "buffSpeed", cat: "buff", game: "buff speed", label: "Buff: +speed", params: [P("amt", "% speed", 20, 5, 100, 5), TURNS()],
      value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.tempoCap, text: (p) => `+${p.amt}% speed ${turnsTxt(p.turns)}` },
    { id: "buffDodge", cat: "buff", game: "dodgeAdd", label: "Buff: +dodge", params: [P("amt", "% dodge", 20, 5, 75, 5), TURNS()],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * p.turns, text: (p) => `+${p.amt}% dodge ${turnsTxt(p.turns)}` },
    { id: "buffResist", cat: "buff", game: "buff resistance", label: "Buff: +resistance", params: [P("amt", "% resistance", 20, 5, 70, 5), TURNS()],
      value: (p) => pct(p.amt) * K.statusPressure * p.turns, text: (p) => `+${p.amt}% resistance ${turnsTxt(p.turns)}` },
    { id: "buffAccuracy", cat: "buff", game: "buff accuracy", label: "Buff: +accuracy", params: [P("amt", "% accuracy", 20, 5, 85, 5), TURNS()],
      value: (p) => pct(p.amt) * K.statusPressure * p.turns, text: (p) => `+${p.amt}% accuracy ${turnsTxt(p.turns)}` },
    { id: "extendBuffs", cat: "buff", game: "extendBuffs", label: "Extend buffs", params: [P("turns", "extra turns", 1, 1, 3)],
      value: (p) => p.turns * 20, text: (p) => `every buff on the target lasts ${plural(p.turns, "turn")} longer` },
    { id: "taunt", cat: "buff", game: "taunt", label: "Taunt (enemies must target the caster)", params: [TURNS(2, 3)],
      value: (p) => 40 * p.turns, text: (p) => `taunt ${turnsTxt(p.turns)}` },
    { id: "blocker", cat: "buff", game: "blocker", label: "Blocker (take front-row hits, skip own turns)", params: [TURNS(2, 3), P("own", "PP of the caster's own turn", 40, 0, 150, 5)],
      value: (p) => p.turns * (0.25 * K.incomingTurn * 3 + 30 - p.own),
      text: (p) => `blocker ${turnsTxt(p.turns)}: takes front-row allies' hits at 25% less, can't be dodged, and loses its own turns` },
    { id: "crystalline", cat: "buff", game: "crystalline", label: "Freeze-on-contact (when hit, may freeze the attacker)", params: [P("chance", "% to freeze", 30, 5, 100, 5), P("freeze", "freeze turns", 2, 1, 3), TURNS()],
      value: (p) => K.hitsTaken * pct(p.chance) * K.accuracy * K.allyTurn * 1.1 * p.freeze * p.turns * 0.6,
      text: (p) => `when hit, ${p.chance}% to freeze the attacker for ${plural(p.freeze, "turn")}, ${turnsTxt(p.turns)}` },
    { id: "reflect", cat: "buff", game: "mirrors, reflectAdd", label: "Reflect a share of damage taken", params: [P("share", "% reflected", 25, 5, 100, 5), P("charges", "hits / charges", 2, 1, 6)],
      value: (p) => K.incomingTurn * pct(p.share) * p.charges, text: (p) => `reflect ${p.share}% of the next ${plural(p.charges, "hit")} taken` },
    { id: "charge", cat: "buff", game: "aiming", label: "Charge (the next damaging skill hits harder)", params: [P("mult", "damage ×, as %", 200, 120, 400, 10), P("pp", "PP of that skill", 150, 20, 800, 10)],
      value: (p) => p.pp * (pct(p.mult) - 1) * 0.8, text: (p) => `the next damaging skill (≈${p.pp} PP) deals ×${n1(pct(p.mult))}` },
    { id: "charted", cat: "buff", game: "charted", label: "Positional works on any hex", params: [P("pp", "positional PP per turn", 10, 1, 60), TURNS()],
      value: (p) => p.pp * (1 - K.occupancy) * 3 * p.turns, text: (p) => `the positional bonus works on any hex ${turnsTxt(p.turns)}` },

    // ---------------------------------------------------------- debuffs (on enemies, with a chance to land)
    { id: "debuffDef", cat: "debuff", game: "debuff def", label: "Debuff: −DEF (armour break)", params: [P("amt", "% DEF down", 25, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.defBreak * K.allyTurn * K.focus * p.turns * K.assist, text: (p) => `−${p.amt}% DEF ${turnsTxt(p.turns)}` },
    { id: "debuffVuln", cat: "debuff", game: "debuff damageTaken (vulnerable)", label: "Debuff: vulnerable (+% damage taken)", params: [P("amt", "% more damage", 20, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.allyTurn * K.focus * p.turns * K.assist, text: (p) => `vulnerable: +${p.amt}% damage taken ${turnsTxt(p.turns)}` },
    { id: "debuffAtk", cat: "debuff", game: "debuff atk", label: "Debuff: −ATK", params: [P("amt", "% ATK down", 25, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.incomingTurn * p.turns * 1.2, text: (p) => `−${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "debuffCrit", cat: "debuff", game: "debuff critChance", label: "Debuff: −crit chance", params: [P("amt", "% crit chance down", 15, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.critMult * K.incomingTurn * p.turns * 1.2, text: (p) => `−${p.amt}% crit chance ${turnsTxt(p.turns)}` },
    { id: "debuffSpeed", cat: "debuff", game: "debuff speed", label: "Debuff: −speed", params: [P("amt", "% speed down", 20, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.tempoCap, text: (p) => `−${p.amt}% speed ${turnsTxt(p.turns)}` },
    { id: "debuffResist", cat: "debuff", game: "debuff resistance", label: "Debuff: −resistance", params: [P("amt", "% resistance down", 30, 5, 85, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.statusPressure * K.focus * p.turns, text: (p) => `−${p.amt}% resistance ${turnsTxt(p.turns)}` },
    { id: "healBlock", cat: "debuff", game: "healBlock", label: "Debuff: heal block", params: [TURNS(2, 4)],
      chance: true, value: (p) => 25 * p.turns, text: (p) => `can't be healed ${turnsTxt(p.turns)}` },
    { id: "buffBlock", cat: "debuff", game: "buffBlock", label: "Debuff: buff block (sealed)", params: [TURNS(2, 4)],
      chance: true, value: (p) => 20 * p.turns, text: (p) => `sealed: can't receive new buffs ${turnsTxt(p.turns)}` },
    { id: "tauntedBy", cat: "debuff", game: "taunted", label: "Debuff: taunted (must basic-attack the caster)", params: [TURNS(2, 3)],
      chance: true, value: (p) => (30 + 25) * (p.turns - 0.5), text: (p) => `taunted ${turnsTxt(p.turns)}: its turn goes on skill 1 at the caster` },
    { id: "soulBond", cat: "debuff", game: "soulBond", label: "Soul bond (the target takes what the caster takes)", params: [TURNS(4, 8)],
      chance: true, value: (p) => K.incomingTurn * K.hitsTaken * p.turns * 0.8, text: (p) => `bond: every hit the caster takes is also dealt to the target (≈${plural(p.turns, "turn")})` },
    { id: "stripBuffs", cat: "debuff", game: "stripBuffs", label: "Strip buffs", params: [P("count", "buffs removed", 1, 1, 5)],
      chance: true, value: (p) => 25 * p.count * 0.7, text: (p) => `remove ${plural(p.count, "buff")}` },
    { id: "stealBuffs", cat: "debuff", game: "stealBuffs", label: "Steal buffs", params: [P("count", "buffs stolen", 1, 1, 5)],
      chance: true, value: (p) => 25 * p.count * 0.7 * 1.7, text: (p) => `take ${plural(p.count, "buff")} for the caster` },
    { id: "transferDebuffs", cat: "debuff", game: "transferDebuffs", label: "Move allies' debuffs onto an enemy", params: [P("count", "debuffs moved", 2, 1, 8)],
      chance: true, value: (p) => p.count * (30 * 0.7 + 20), text: (p) => `move ${plural(p.count, "debuff")} from allies onto the target` },

    // ---------------------------------------------------------- combos and amplifiers
    // Oilslicked doubles burn ticks on its holder: worth the burn it doubles.
    { id: "oilslicked", cat: "combo", game: "oilslicked", label: "Oilslicked (burns tick ×2 on the target)",
      params: [P("burn", "% max HP of burn on it per turn", 3, 0.5, 20, 0.5), TURNS(3, 5)],
      chance: true, value: (p) => tgtHp(p.burn) * p.turns * K.dotDelay,
      text: (p) => `oilslicked ${turnsTxt(p.turns)}: burns tick twice (≈${p.burn}% max HP of burn a turn doubled)` },
    { id: "mark", cat: "combo", game: "methane (boss), bonusVs targets", label: "Mark (certain attacks deal × to it)",
      params: [P("mult", "damage ×, as %", 200, 110, 400, 10), P("pp", "PP of matching hits per turn", 60, 5, 400, 5), TURNS(2, 4)],
      chance: true, value: (p) => p.pp * (pct(p.mult) - 1) * p.turns * 0.8,
      text: (p) => `marked ${turnsTxt(p.turns)}: matching attacks (≈${p.pp} PP a turn) deal ×${n1(pct(p.mult))}` },
    { id: "boostKind", cat: "combo", game: "healBoostAdd, buffPowerAdd, dotBoostAdd, shieldPowerAdd, meterGiftAdd, overhealBoost, debuffSpread",
      label: "Boost: +% to one kind of output", params: [P("amt", "% more", 20, 5, 100, 5), P("pp", "PP per turn of that kind", 40, 5, 300, 5)],
      value: (p) => pct(p.amt) * p.pp, text: (p) => `+${p.amt}% to one kind of output (healing, buffs, DoTs, shields, meter gifts…) worth ≈${p.pp} PP a turn` },
    { id: "extendKind", cat: "combo", game: "buffExtraTurns, debuffExtraTurns, shieldExtraTurns, doomExtraTurns, dotExtraTurns",
      label: "Extend: +turns on one kind of effect", params: [P("turns", "extra turns", 1, 1, 3), P("pp", "PP per turn of that effect", 15, 1, 200)],
      value: (p) => p.turns * p.pp, text: (p) => `buffs, debuffs, shields or DoTs it applies last ${plural(p.turns, "turn")} longer (≈${p.pp} PP a turn each)` },
    { id: "growAtk", cat: "combo", game: "raise, atkPerDebuff", label: "Grow: permanent +ATK (capped)", params: [P("amt", "% base ATK per cast", 10, 1, 50), P("cap", "% cap", 30, 5, 100, 5)],
      value: (p) => pct(Math.min(p.amt, p.cap)) * K.allyTurn * K.horizon * 0.5 * Math.min(1, p.cap / (p.amt * 3)),
      text: (p) => `+${p.amt}% base ATK for the rest of the fight (cap ${p.cap}%), can't be removed` },
    { id: "immunity", cat: "combo", game: "critProof, slowGuard, meterGuard, unstrippableBuffs", label: "Immunity to one kind of effect", params: [P("pp", "PP per turn it would cost", 12, 1, 100)],
      value: (p) => p.pp, text: (p) => `immune to one kind of effect (crits, slows, meter drain, strips…), worth ≈${p.pp} PP a turn` },

    // ---------------------------------------------------------- hard control
    { id: "stun", cat: "control", game: "stun", label: "Stun", params: [TURNS(1, 3)],
      chance: true, value: (p) => K.allyTurn * p.turns, text: (p) => `stun ${turnsTxt(p.turns)}` },
    { id: "freeze", cat: "control", game: "freeze", label: "Freeze (skip turns)", params: [TURNS(1, 3)],
      chance: true, value: (p) => K.allyTurn * p.turns * 1.1, text: (p) => `freeze ${turnsTxt(p.turns)}` },

    // ---------------------------------------------------------- tempo
    { id: "meterGain", cat: "tempo", game: "turnMeter (gift)", label: "Action bar +% (allies)", params: [P("pct", "% of a turn", 25, 5, 100, 5)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap, text: (p) => `+${p.pct}% action bar` },
    { id: "meterDrain", cat: "tempo", game: "turnMeter (drain)", label: "Action bar −% (enemies)", params: [P("pct", "% of a turn", 25, 5, 100, 5)],
      chance: true, value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 1.1, text: (p) => `−${p.pct}% action bar` },
    { id: "cooldownReduce", cat: "tempo", game: "cooldownReduce", label: "Cooldown reduction (allies)", params: [P("turns", "turns", 1, 1, 3)],
      value: (p) => 35 * p.turns, text: (p) => `reduce skill cooldowns by ${p.turns}` },
    { id: "cooldownPush", cat: "tempo", game: "cooldownPush", label: "Cooldown push (enemies)", params: [P("turns", "turns", 1, 1, 3)],
      chance: true, value: (p) => 30 * p.turns, text: (p) => `add ${p.turns} to every enemy skill cooldown` },
    { id: "extraTurn", cat: "tempo", game: "extraTurn, extraTurnAdd", label: "Extra turn (self)", params: [P("chance", "% chance", 100, 5, 100, 5)],
      value: (p) => K.allyTurn * K.tempoCap * pct(p.chance), text: (p) => (Number(p.chance) >= 100 ? "take another turn" : `${p.chance}% chance to take another turn`) },

    // ---------------------------------------------------------- board and bodies
    { id: "summon", cat: "board", game: "summon", label: "Summon a body", params: [P("share", "% of caster's stats", 60, 20, 100, 5)],
      value: (p) => pct(p.share) * (K.allyTurn * 0.9 + K.incomingTurn) * (K.horizon / 2), text: (p) => `summon a body with ≈${p.share}% of the caster's stats` },
    { id: "reposition", cat: "board", game: "swapRank, rotateFormation", label: "Move enemies off their hex", params: [P("turns", "turns it takes them to recover", 2, 1, 5)],
      value: (p) => (8 + 10) * p.turns, text: (p) => `knock the target out of its hex (loses its positional, exposes the back row)` },

    // ---------------------------------------------------------- standing stats (passives and positionals, per turn)
    { id: "statAtk", cat: "stat", game: "damageDealtMult, ATK ×", label: "Stat: +ATK / damage dealt", params: [P("amt", "% ATK", 10, 1, 60)],
      value: (p) => pct(p.amt) * K.allyTurn, text: (p) => `+${p.amt}% ATK` },
    { id: "statDef", cat: "stat", game: "damageTakenMult", label: "Stat: −% damage taken", params: [P("amt", "% less damage", 10, 1, 60)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken, text: (p) => `${p.amt}% less damage taken` },
    { id: "statDefPct", cat: "stat", game: "DEF ×", label: "Stat: +DEF", params: [P("amt", "% DEF", 25, 1, 100)],
      value: (p) => pct(p.amt) * K.defGain * K.incomingTurn * K.hitsTaken, text: (p) => `+${p.amt}% DEF` },
    { id: "statHp", cat: "stat", game: "HP ×", label: "Stat: +max HP", params: [P("amt", "% max HP", 15, 1, 60)],
      value: (p) => (pct(p.amt) / (1 + pct(p.amt))) * K.incomingTurn * K.hitsTaken, text: (p) => `+${p.amt}% max HP` },
    { id: "statDodge", cat: "stat", game: "dodgeAdd", label: "Stat: +dodge", params: [P("amt", "% dodge", 10, 1, 75)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken, text: (p) => `+${p.amt}% dodge` },
    { id: "statSpeed", cat: "stat", game: "SPD ×", label: "Stat: +speed", params: [P("amt", "% speed", 10, 1, 60)],
      value: (p) => pct(p.amt) * K.allyTurn * K.tempoCap, text: (p) => `+${p.amt}% speed` },
    { id: "statCrit", cat: "stat", game: "critChance", label: "Stat: +crit chance", params: [P("amt", "% crit chance", 10, 1, 60)],
      value: (p) => pct(p.amt) * K.critMult * K.allyTurn, text: (p) => `+${p.amt}% crit chance` },
    { id: "statCritDmg", cat: "stat", game: "critDamage +", label: "Stat: +crit damage", params: [P("amt", "% crit damage", 25, 1, 150)],
      value: (p) => pct(p.amt) * K.critRate * K.allyTurn, text: (p) => `+${p.amt}% crit damage` },
    { id: "statAccuracy", cat: "stat", game: "accuracyAdd", label: "Stat: +accuracy", params: [P("amt", "% accuracy", 20, 1, 85)],
      value: (p) => pct(p.amt) * K.statusPressure, text: (p) => `+${p.amt}% accuracy` },
    { id: "statResist", cat: "stat", game: "resistanceAdd", label: "Stat: +resistance", params: [P("amt", "% resistance", 20, 1, 85)],
      value: (p) => pct(p.amt) * K.statusPressure, text: (p) => `+${p.amt}% resistance` },
    { id: "statIgnoreDef", cat: "stat", game: "defIgnoreAdd", label: "Stat: ignore % DEF", params: [P("amt", "% DEF ignored", 20, 1, 90)],
      value: (p) => pct(p.amt) * K.defBreak * K.allyTurn, text: (p) => `ignores ${p.amt}% DEF` },
    { id: "statHealTaken", cat: "stat", game: "healTakenAdd", label: "Stat: +healing received", params: [P("amt", "% more healing", 30, 1, 100)],
      value: (p) => pct(p.amt) * 30, text: (p) => `+${p.amt}% healing received` },

    // ---------------------------------------------------------- anything the library can't express yet
    { id: "signature", cat: "signature", label: "Signature (hand-priced)", params: [P("pp", "PP (hand-set)", 50, 0, 500, 5)],
      value: (p) => Number(p.pp), text: () => `signature effect (hand-priced: needs testing)` },
  ];
  const ATTR = Object.fromEntries(ATTRIBUTES.map((a) => [a.id, { source: "core", ...a }]));
  const CATEGORIES = { damage: "Damage", rider: "Damage riders", heal: "Healing & protection", buff: "Buffs", debuff: "Debuffs", combo: "Combos & amplifiers",
    control: "Hard control", tempo: "Tempo", board: "Board & bodies", stat: "Standing stats", signature: "Signature" };

  // ------------------------------------------------------------------ scoring
  function paramsOf(attr, given) {
    const p = {};
    for (const d of attr.params) p[d.k] = given && given[d.k] !== undefined && given[d.k] !== "" ? Number(given[d.k]) : d.def;
    return p;
  }

  // One effect → { pp, parts } (pp before usage share / trigger rate).
  function scoreEffect(e) {
    const attr = ATTR[e.attr];
    if (!attr) return { pp: 0, error: `unknown attribute ${e.attr}` };
    const p = paramsOf(attr, e.params);
    const base = attr.value(p);
    const tgt = TARGETS[e.target] || TARGETS[attr.cat === "damage" || attr.cat === "debuff" || attr.cat === "control" ? "enemy" : "self"];
    let w = tgt.w();
    if (attr.multiOverheal && tgt.n > 1) w *= K.overheal;
    const cond = (CONDITIONS[e.condition] || CONDITIONS.always).up;
    const chance = attr.chance ? (e.chance === undefined || e.chance === "" ? 100 : Number(e.chance)) / 100 * K.accuracy : 1;
    const pp = base * w * cond * chance;
    return { pp, base, w, cond, chance, text: attr.text(p), cat: attr.cat };
  }

  function scoreSkill(skill) {
    const effects = (skill && skill.effects) || [];
    const scored = effects.map(scoreEffect);
    return { pp: scored.reduce((n, s) => n + s.pp, 0), effects: scored };
  }

  // Play out a long fight: each turn the hero uses its best ready skill.
  // Skills start on cooldown (s1 never has one).
  function usageShares(slots, cds, turns = 120) {
    const left = {}, used = {};
    for (const s of slots) { left[s] = s === "s1" ? 0 : Math.max(0, cds[s] || 0); used[s] = 0; }
    for (let t = 0; t < turns; t++) {
      const pick = ["s3", "s2", "s1"].find((s) => slots.includes(s) && left[s] <= 0) || "s1";
      used[pick]++;
      for (const s of slots) if (s !== pick && left[s] > 0) left[s]--;
      if (pick !== "s1") left[pick] = Math.max(0, cds[pick] || 0);
    }
    return Object.fromEntries(slots.map((s) => [s, used[s] / turns]));
  }

  // The whole kit → per-turn PP and its parts (unnormalized).
  function rawKit(kit) {
    const stars = Number(kit.stars) || 3;
    const slots = SLOTS_BY_STARS[stars] || SLOTS_BY_STARS[3];
    const cds = Object.fromEntries(slots.map((s) => [s, s === "s1" ? 0 : Number((kit.skills && kit.skills[s] && kit.skills[s].cooldown) || 0)]));
    const shares = usageShares(slots, cds);
    const skills = {};
    let active = 0, control = 0;
    for (const s of slots) {
      const sc = scoreSkill(kit.skills && kit.skills[s]);
      skills[s] = { ...sc, share: shares[s], perTurn: sc.pp * shares[s], cooldown: cds[s] };
      active += sc.pp * shares[s];
      control += sc.effects.filter((x) => x.cat === "control").reduce((n, x) => n + x.pp, 0) * shares[s];
    }
    const trigger = TRIGGERS[(kit.passive && kit.passive.trigger) || "always-on"] || TRIGGERS["always-on"];
    const passive = scoreSkill(kit.passive);
    const passivePT = passive.pp * trigger.rate;
    const positional = scoreSkill(kit.positional);
    const positionalPT = positional.pp * K.occupancy;
    return { stars, slots, shares, skills, active, control, passive: { ...passive, rate: trigger.rate, perTurn: passivePT },
      positional: { ...positional, perTurn: positionalPT }, perTurn: active + passivePT + positionalPT };
  }

  // The yardstick: what an ordinary 3★ kit looks like. Power 100 = this.
  const YARDSTICK = {
    name: "Yardstick 3★ (ordinary)", stars: 3,
    skills: {
      s1: { name: "Strike", cooldown: 0, effects: [{ attr: "damage", params: { mult: 100 }, target: "enemy" }] },
      s2: { name: "Sweep", cooldown: 3, effects: [{ attr: "damage", params: { mult: 70 }, target: "front-enemies" }] },
      s3: { name: "Finisher", cooldown: 5, effects: [{ attr: "damage", params: { mult: 220 }, target: "enemy" },
        { attr: "debuffDef", params: { amt: 25, turns: 2 }, target: "enemy", chance: 75 }] },
    },
    passive: { name: "Steady", trigger: "always-on", effects: [{ attr: "statAtk", params: { amt: 8 }, target: "self" }] },
    positional: { name: "Hold the line", effects: [{ attr: "statDef", params: { amt: 10 }, target: "self" }] },
  };
  const yardstickPT = () => rawKit(YARDSTICK).perTurn;

  function scoreKit(kit) {
    const r = rawKit(kit);
    const unit = yardstickPT();
    const power = (r.perTurn / unit) * 100;
    const target = 100 * (SHELF[r.stars] || 1);
    const lo = target * (1 - K.band), hi = target * (1 + K.band);
    const verdict = power < lo ? "under" : power > hi ? "over" : "in band";
    const warnings = [];
    for (const s of r.slots) {
      const sk = kit.skills && kit.skills[s];
      const cd = r.skills[s].cooldown, rule = COOLDOWN[s];
      if (!sk || !(sk.effects || []).length) warnings.push(`${s.toUpperCase()} has no effects yet`);
      else if (s !== "s1" && (cd < rule.min || cd > rule.max)) warnings.push(`${s.toUpperCase()} cooldown ${cd} is outside the ${rule.label} range`);
    }
    for (const s of ["s2", "s3"]) if (!r.slots.includes(s) && kit.skills && kit.skills[s] && (kit.skills[s].effects || []).length) warnings.push(`${r.stars}★ heroes don't field ${s.toUpperCase()}: it isn't scored`);
    if (r.active > 0 && r.control / r.active > K.controlCap) warnings.push(`Hard control is ${Math.round((r.control / r.active) * 100)}% of active value (cap ${Math.round(K.controlCap * 100)}%)`);
    const sig = [...r.slots.map((s) => r.skills[s]), r.passive, r.positional].some((x) => x.effects.some((e) => e.cat === "signature"));
    if (sig) warnings.push("Contains a hand-priced signature effect: its weight needs testing in play");
    const pp = (x) => (x / unit) * 100; // PP per turn → Power points
    return {
      version: VERSION, stars: r.stars, power, target, lo, hi, verdict, warnings,
      parts: {
        skills: Object.fromEntries(r.slots.map((s) => [s, { cast: r.skills[s].pp, share: r.skills[s].share, power: pp(r.skills[s].perTurn), effects: r.skills[s].effects }])),
        passive: { cast: r.passive.pp, rate: r.passive.rate, power: pp(r.passive.perTurn), effects: r.passive.effects },
        positional: { cast: r.positional.pp, power: pp(r.positional.perTurn), effects: r.positional.effects },
      },
    };
  }

  // Example kits for the rubric page (not heroes): one per kind of check.
  const EXAMPLES = [
    YARDSTICK,
    { name: "1★ starter", stars: 1,
      skills: { s1: { name: "Jab", cooldown: 0, effects: [{ attr: "damage", params: { mult: 85 }, target: "enemy" }] } },
      passive: { name: "Scrappy", trigger: "always-on", effects: [{ attr: "statAtk", params: { amt: 15 }, target: "self", condition: "caster-low" }] },
      positional: { name: "Brace", effects: [{ attr: "statDef", params: { amt: 8 }, target: "self" }] } },
    { name: "4★ healer", stars: 4,
      skills: {
        s1: { name: "Mend", cooldown: 0, effects: [{ attr: "heal", params: { pct: 20 }, target: "lowest-ally" }, { attr: "damage", params: { mult: 30 }, target: "enemy" }] },
        s2: { name: "Wellspring", cooldown: 3, effects: [{ attr: "hot", params: { pct: 6, turns: 2 }, target: "all-allies" }] },
        s3: { name: "Absolution", cooldown: 5, effects: [{ attr: "heal", params: { pct: 15 }, target: "all-allies" }, { attr: "cleanse", params: { count: 1 }, target: "all-allies" }] },
      },
      passive: { name: "Devotion", trigger: "turn-start", effects: [{ attr: "shield", params: { pct: 5 }, target: "lowest-ally" }] },
      positional: { name: "Sanctuary", effects: [{ attr: "statDef", params: { amt: 10 }, target: "self" }] } },
    { name: "5★ glass cannon (too strong)", stars: 5,
      skills: {
        s1: { name: "Rend", cooldown: 0, effects: [{ attr: "damage", params: { mult: 160 }, target: "enemy" }] },
        s2: { name: "Cleave", cooldown: 2, effects: [{ attr: "damage", params: { mult: 140 }, target: "enemy-row" }] },
        s3: { name: "Execution", cooldown: 4, effects: [{ attr: "damage", params: { mult: 450 }, target: "enemy" }, { attr: "stun", params: { turns: 1 }, target: "enemy", chance: 100 }] },
      },
      passive: { name: "Bloodlust", trigger: "always-on", effects: [{ attr: "statAtk", params: { amt: 25 }, target: "self" }] },
      positional: { name: "Flank", effects: [{ attr: "statAtk", params: { amt: 15 }, target: "self" }] } },
  ];

  window.Rubric = { VERSION, K, SHELF, SLOTS_BY_STARS, COOLDOWN, TARGETS, CONDITIONS, TRIGGERS, ATTRIBUTES: Object.values(ATTR), ATTR, CATEGORIES,
    scoreEffect, scoreSkill, usageShares, scoreKit, rawKit, YARDSTICK, EXAMPLES, yardstickPT };
})();
