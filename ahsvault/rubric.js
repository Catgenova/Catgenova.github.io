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

  const VERSION = "2026-11-30.2";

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
  };

  // Star shelf: a kit's target relative to an ordinary 3★ (the game's shelf curve).
  const SHELF = { 1: 0.70, 2: 0.85, 3: 1.00, 4: 1.15, 5: 1.30 };

  // Which slots each star level fields, and their cooldown ranges.
  const SLOTS_BY_STARS = { 1: ["s1"], 2: ["s1", "s2"], 3: ["s1", "s2", "s3"], 4: ["s1", "s2", "s3"], 5: ["s1", "s2", "s3"] };
  const COOLDOWN = { s1: { min: 0, max: 0, label: "no cooldown" }, s2: { min: 2, max: 4, label: "short (2–4)" }, s3: { min: 4, max: 7, label: "long (4–7)" } };

  // ------------------------------------------------------------------ targeting
  // Expected bodies on a full 7-hero formation; weight = 1 + aoeDecay × (n − 1),
  // plus a small bonus where the game picks the best target for you.
  const aoe = (n) => 1 + K.aoeDecay * (n - 1);
  const TARGETS = {
    self: { label: "Self", side: "ally", n: 1, w: () => 1 },
    ally: { label: "One ally", side: "ally", n: 1, w: () => 1 },
    "lowest-ally": { label: "Lowest-HP ally", side: "ally", n: 1, w: () => 1.15 },
    "lowest-allies": { label: "2 lowest-HP allies", side: "ally", n: 2, w: () => aoe(2) * 1.1 },
    "front-allies": { label: "Front-row allies", side: "ally", n: 3, w: () => aoe(3) },
    "all-allies": { label: "All allies", side: "ally", n: 7, w: () => aoe(7) },
    "dead-ally": { label: "A fallen ally", side: "ally", n: 1, w: () => 1 },
    enemy: { label: "One enemy", side: "enemy", n: 1, w: () => 1 },
    "front-enemies": { label: "Enemy front row", side: "enemy", n: 3, w: () => aoe(3) },
    "back-enemies": { label: "Enemy back row", side: "enemy", n: 2, w: () => aoe(2) + 0.1 },
    "enemy-row": { label: "One enemy row", side: "enemy", n: 3, w: () => aoe(3) },
    "front-and-center-enemies": { label: "Enemy front + center", side: "enemy", n: 5, w: () => aoe(5) },
    "random-enemies": { label: "Random enemies (×3)", side: "enemy", n: 3, w: () => aoe(3) * 0.9 },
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
  };

  // ------------------------------------------------------------------ attributes
  // value(p) → PP per cast on ONE target, before targeting, condition and chance.
  // `chance: true` adds a chance-to-land control (and the accuracy factor).
  const pct = (v) => Number(v) / 100;
  const ATTRIBUTES = [
    // damage
    { id: "damage", cat: "damage", label: "Damage (% ATK)", params: [{ k: "mult", label: "% ATK", def: 100, min: 5, max: 1000, step: 5 }],
      value: (p) => K.hit * pct(p.mult), text: (p) => `${p.mult}% ATK damage` },
    { id: "damageDef", cat: "damage", label: "Damage (% DEF)", params: [{ k: "mult", label: "% DEF", def: 100, min: 5, max: 1000, step: 5 }],
      value: (p) => K.hit * pct(p.mult) * K.defPerAtk, text: (p) => `${p.mult}% DEF damage` },
    { id: "damageHp", cat: "damage", label: "Damage (% caster max HP)", params: [{ k: "mult", label: "% max HP", def: 10, min: 1, max: 100 }],
      value: (p) => K.hit * pct(p.mult) * K.hpPerAtk, text: (p) => `${p.mult}% max-HP damage` },
    { id: "damageTargetHp", cat: "damage", label: "Damage (% target max HP)", params: [{ k: "mult", label: "% target max HP", def: 8, min: 1, max: 50 }],
      value: (p) => K.hit * pct(p.mult) * K.hpPerAtk * 0.9, text: (p) => `damage equal to ${p.mult}% of the target's max HP` },
    { id: "dot", cat: "damage", label: "Poison (% ATK per turn)", params: [{ k: "mult", label: "% ATK per turn", def: 30, min: 5, max: 200, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 6 }],
      chance: true, value: (p) => K.hit * pct(p.mult) * p.turns * K.dotDelay, text: (p) => `poison: ${p.mult}% ATK per turn for ${p.turns} turns` },
    // Burn: each stack deals a % of the TARGET's max HP every turn, priced like
    // a %-target-HP hit (so it hits tanks hardest) per stack, per turn, a little
    // behind for arriving late. Stacks from repeated casts add up.
    { id: "burn", cat: "damage", label: "Burn (% target max HP per turn, per stack)", params: [{ k: "pct", label: "% target max HP per stack per turn", def: 3, min: 0.5, max: 15, step: 0.5 },
      { k: "stacks", label: "stacks applied", def: 1, min: 1, max: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 6 }],
      chance: true, value: (p) => K.hit * pct(p.pct) * K.hpPerAtk * 0.9 * p.stacks * p.turns * K.dotDelay,
      text: (p) => `burn: ${p.stacks} stack${p.stacks === 1 ? "" : "s"}, each ${p.pct}% of the target's max HP per turn for ${p.turns} turns` },
    // healing and protection
    { id: "heal", cat: "heal", label: "Heal (% target max HP)", params: [{ k: "pct", label: "% max HP", def: 25, min: 1, max: 100 }],
      value: (p) => K.hit * p.pct / K.healTurn, multiOverheal: true, text: (p) => `heal ${p.pct}% max HP` },
    { id: "hot", cat: "heal", label: "Heal over time", params: [{ k: "pct", label: "% max HP per turn", def: 8, min: 1, max: 40 }, { k: "turns", label: "turns", def: 2, min: 1, max: 6 }],
      value: (p) => (K.hit * p.pct / K.healTurn) * p.turns * K.dotDelay, multiOverheal: true, text: (p) => `heal ${p.pct}% max HP per turn for ${p.turns} turns` },
    { id: "shield", cat: "heal", label: "Shield (% target max HP)", params: [{ k: "pct", label: "% max HP", def: 20, min: 1, max: 100 }],
      value: (p) => (K.hit * p.pct / K.healTurn) * K.shieldDecay, multiOverheal: true, text: (p) => `shield for ${p.pct}% max HP` },
    { id: "revive", cat: "heal", label: "Revive", params: [{ k: "pct", label: "% max HP restored", def: 30, min: 1, max: 100 }],
      value: (p) => 150 + (K.hit * p.pct / K.healTurn) * 0.5, text: (p) => `revive with ${p.pct}% HP` },
    { id: "cleanse", cat: "heal", label: "Cleanse debuffs", params: [{ k: "count", label: "debuffs removed", def: 1, min: 1, max: 5 }],
      value: (p) => 30 * p.count * 0.7, text: (p) => `remove ${p.count} debuff${p.count === 1 ? "" : "s"}` },
    // buffs (credited a share of what they enable)
    { id: "buffAtk", cat: "buff", label: "Buff: +ATK", params: [{ k: "amt", label: "% ATK", def: 30, min: 5, max: 100, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% ATK for ${p.turns} turns` },
    { id: "buffCrit", cat: "buff", label: "Buff: +crit rate", params: [{ k: "amt", label: "% crit rate", def: 20, min: 5, max: 100, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      value: (p) => pct(p.amt) * 0.5 * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% crit rate for ${p.turns} turns` },
    { id: "buffDef", cat: "buff", label: "Buff: +DEF / damage reduction", params: [{ k: "amt", label: "% reduction", def: 25, min: 5, max: 80, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      value: (p) => pct(p.amt) * K.incomingTurn * p.turns, text: (p) => `${p.amt}% less damage taken for ${p.turns} turns` },
    { id: "buffSpeed", cat: "buff", label: "Buff: +speed", params: [{ k: "amt", label: "% speed", def: 20, min: 5, max: 100, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.tempoCap, text: (p) => `+${p.amt}% speed for ${p.turns} turns` },
    { id: "buffDodge", cat: "buff", label: "Buff: +dodge", params: [{ k: "amt", label: "% dodge", def: 20, min: 5, max: 80, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      value: (p) => pct(p.amt) * K.incomingTurn * p.turns, text: (p) => `+${p.amt}% dodge for ${p.turns} turns` },
    { id: "taunt", cat: "buff", label: "Taunt (draw enemy attacks)", params: [{ k: "turns", label: "turns", def: 1, min: 1, max: 3 }],
      value: (p) => 40 * p.turns, text: (p) => `taunt for ${p.turns} turn${p.turns === 1 ? "" : "s"}` },
    // debuffs (mirror of buffs, on enemies, with chance)
    { id: "debuffDef", cat: "debuff", label: "Debuff: −DEF (armour break)", params: [{ k: "amt", label: "% DEF down", def: 25, min: 5, max: 80, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      chance: true, value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.assist, text: (p) => `−${p.amt}% DEF for ${p.turns} turns` },
    { id: "debuffAtk", cat: "debuff", label: "Debuff: −ATK", params: [{ k: "amt", label: "% ATK down", def: 25, min: 5, max: 80, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      chance: true, value: (p) => pct(p.amt) * K.incomingTurn * p.turns * 1.2, text: (p) => `−${p.amt}% ATK for ${p.turns} turns` },
    { id: "debuffSpeed", cat: "debuff", label: "Debuff: −speed", params: [{ k: "amt", label: "% speed down", def: 20, min: 5, max: 80, step: 5 }, { k: "turns", label: "turns", def: 2, min: 1, max: 5 }],
      chance: true, value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.tempoCap, text: (p) => `−${p.amt}% speed for ${p.turns} turns` },
    { id: "healBlock", cat: "debuff", label: "Debuff: heal block", params: [{ k: "turns", label: "turns", def: 2, min: 1, max: 4 }],
      chance: true, value: (p) => 25 * p.turns, text: (p) => `block healing for ${p.turns} turns` },
    { id: "stripBuffs", cat: "debuff", label: "Strip buffs", params: [{ k: "count", label: "buffs removed", def: 1, min: 1, max: 5 }],
      chance: true, value: (p) => 25 * p.count * 0.7, text: (p) => `remove ${p.count} buff${p.count === 1 ? "" : "s"}` },
    // hard control
    { id: "stun", cat: "control", label: "Stun", params: [{ k: "turns", label: "turns", def: 1, min: 1, max: 3 }],
      chance: true, value: (p) => K.allyTurn * p.turns, text: (p) => `stun for ${p.turns} turn${p.turns === 1 ? "" : "s"}` },
    { id: "freeze", cat: "control", label: "Freeze (skip turn, takes extra damage)", params: [{ k: "turns", label: "turns", def: 1, min: 1, max: 3 }],
      chance: true, value: (p) => K.allyTurn * p.turns * 1.1, text: (p) => `freeze for ${p.turns} turn${p.turns === 1 ? "" : "s"}` },
    // tempo
    { id: "meterGain", cat: "tempo", label: "Action bar +% (allies)", params: [{ k: "pct", label: "% of a turn", def: 25, min: 5, max: 100, step: 5 }],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap, text: (p) => `+${p.pct}% action bar` },
    { id: "meterDrain", cat: "tempo", label: "Action bar −% (enemies)", params: [{ k: "pct", label: "% of a turn", def: 25, min: 5, max: 100, step: 5 }],
      chance: true, value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 1.1, text: (p) => `−${p.pct}% action bar` },
    { id: "cooldownReduce", cat: "tempo", label: "Cooldown reduction (allies)", params: [{ k: "turns", label: "turns", def: 1, min: 1, max: 3 }],
      value: (p) => 35 * p.turns, text: (p) => `reduce skill cooldowns by ${p.turns}` },
    { id: "extraTurn", cat: "tempo", label: "Extra turn (self)", params: [],
      value: () => K.allyTurn * K.tempoCap, text: () => `take another turn` },
    // stat modifiers for passives and positionals (per turn while active)
    { id: "statAtk", cat: "stat", label: "Stat: +ATK (standing)", params: [{ k: "amt", label: "% ATK", def: 10, min: 1, max: 60 }],
      value: (p) => pct(p.amt) * K.allyTurn, text: (p) => `+${p.amt}% ATK` },
    { id: "statDef", cat: "stat", label: "Stat: damage reduction (standing)", params: [{ k: "amt", label: "% less damage", def: 10, min: 1, max: 60 }],
      value: (p) => pct(p.amt) * K.incomingTurn, text: (p) => `${p.amt}% less damage taken` },
    { id: "statDodge", cat: "stat", label: "Stat: +dodge (standing)", params: [{ k: "amt", label: "% dodge", def: 10, min: 1, max: 60 }],
      value: (p) => pct(p.amt) * K.incomingTurn, text: (p) => `+${p.amt}% dodge` },
    { id: "statSpeed", cat: "stat", label: "Stat: +speed (standing)", params: [{ k: "amt", label: "% speed", def: 10, min: 1, max: 60 }],
      value: (p) => pct(p.amt) * K.allyTurn * K.tempoCap, text: (p) => `+${p.amt}% speed` },
    // anything the library can't express yet
    { id: "signature", cat: "signature", label: "Signature (hand-priced)", params: [{ k: "pp", label: "PP (hand-set)", def: 50, min: 0, max: 500, step: 5 }],
      value: (p) => Number(p.pp), text: () => `signature effect (hand-priced: needs testing)` },
  ];
  const ATTR = Object.fromEntries(ATTRIBUTES.map((a) => [a.id, { source: "core", ...a }]));
  const CATEGORIES = { damage: "Damage", heal: "Healing & protection", buff: "Buffs", debuff: "Debuffs", control: "Hard control", tempo: "Tempo", stat: "Standing stats", signature: "Signature" };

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
