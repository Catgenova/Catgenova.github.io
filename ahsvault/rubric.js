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

  const VERSION = "2026-12-08.23";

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
    oiledShare: 0.6,
    titheShare: 0.1,     // Tithed (Tithegnaw): a share of the damage it takes heals the attacker's most hurt ally
    titheKill: 0.15,     // how often a Tithed enemy falls while Tithed (each pays the side 10% meter)
    inundation: 200,     // PP of one Inundation (Rivercrown): every ally heals 10% max HP, every enemy loses 15% meter
    floodPP: 1.6,        // PP of one point of Flood (an Inundation is 100, some of it wasted at the end of a fight)
    floodTypical: 40,    // the Flood a payoff typically finds
    hungerPP: 5,         // PP of one Hunger (Voidscale: +4% speed until spent, up to 5; some wasted at the cap)
    hungerTypical: 2.5,  // the Hunger a Devour typically spends
    packStrike: 0.4,     // a Pack Strike (Foamfang): 40% of the joining ally's ATK
    packHits: 0.5,       // Pack Strikes a Bleeding enemy draws per turn (one per skill, the first Bleeding enemy it hit)
    crackDef: 5,         // % DEF one Crack takes (Chiseldrake), for 3 turns, up to 5
    crackTurns: 3,
    shatterCracks: 2.5,  // Cracks a Shatter typically finds on its target
    diveAloft: 0.5,      // how often a Dive comes from Aloft (Razorwings), getting its bonus
    aloftDodge: 0.5,     // the share of incoming damage Aloft dodges (single-target attacks), per enemy round it lasts
    momentumTypical: 2.5, // Momentum an Unleash typically spends (Zephyrclaw: +1 per meter gain, up to 5)
    momentumPP: 12,      // one Momentum: the Unleash it feeds, and the sect tiers that read it
    flowSaved: 0.15,     // what a Flow adds over plain meter: the AP past a full bar flows on instead of being lost (Stillwater)
    pourGain: 0.35,      // a Pour's net worth per share of a turn: the giver waits, its allies (usually stronger) go sooner
    nightshadeTurn: 18,  // a Nightshade debuff per turn: the average of the seven kinds it picks from, a little more for always being new (Nightflower)
    reapKinds: 2,        // kinds of debuff on a Reap target, typically
    blessWard: 0.2,      // a Benediction's overheal kept as a shield (Reverence)
    haloFull: 0.5,       // a Halo doubles on a target at full HP: about half the time
    smiteShield: 0.5,    // a Smite's own shield, in hits of ATK per 100% (Reverence)
    eggWarmthPP: 20,     // a hatching's shared Warmth (Sunbrood: 30% of the heals its carrier took, to every ally)
    eggRevivePP: 20,     // a hatching's revive at 10% HP, weighed by how often someone has fallen
    flareSwell: 0.2,     // a Flare's typical bonus: +1% per 1% max HP over base (Sunpulse's Swells and Sunrise)
    gustEdge: 0.3,       // a Gust's typical bonus: +1% per point of speed over the target, with Whisperchime's speed buffs and slows
    rekindleRise: 0.35,  // how often a Rekindle is spent on a lethal blow before it runs out (Phoenix Court)
    hexLands: 1.0,       // other debuffs landing on a Hexed enemy per turn, each a bite (Nightbane)
    hexHaunt: 0.2,       // the share of a hex that lives again by haunting the next enemy
    curseTurnPP: 7,      // one more turn on every debuff a hero lands (Vex)
    raiseOdds: 0.6,      // how often a raise finds an enemy corpse (Hollowbone); none in boss fights
    sleepHold: 0.6,      // a sleep is worth this share of a stun: any direct hit ends it early
    dozeCost: 0.5,       // a turn the hero sleeps through itself, as a share of a turn (it's often woken early, and Darksleep pays for it)     // the share of an oilJump's rolls that find an Oilslicked enemy to jump to (Firetroupe oils a lot)
    occupancy: 0.9,      // a positional only works in its position
    offRow: 0.5,         // …and half as often when that isn't the hero's own row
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
    setupOdds: 0.35,     // how often a target is already frozen or DEF-down when a payoff (pressure) checks
    statusPressure: 30,  // PP of buffs/debuffs thrown at one hero per turn (what accuracy and resistance move)
    horizon: 6,          // own turns left in a fight, on average (for permanent effects)
    maxGoal: 2,          // a fully levelled kit's target is this × its level-1 target (5★: 130 → 260)
  };

  // Star shelf: a kit's target relative to an ordinary 3★ (the game's shelf curve).
  const SHELF = { 1: 0.70, 2: 0.85, 3: 1.00, 4: 1.15, 5: 1.30 };

  // Which slots each star level fields, and their cooldown ranges.
  const SLOTS_BY_STARS = { 1: ["s1"], 2: ["s1", "s2"], 3: ["s1", "s2", "s3"], 4: ["s1", "s2", "s3"], 5: ["s1", "s2", "s3"] };
  // Cooldowns at level 1; the last two rungs take 2 off by max level.
  const COOLDOWN = { s1: { min: 0, max: 0, label: "no cooldown" }, s2: { min: 3, max: 5, label: "short (3–5)" }, s3: { min: 5, max: 8, label: "long (5–8)" } };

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
    "readiest-ally": { label: "The readiest other ally (most turn meter)", side: "ally", n: 1, w: () => 1 },
    "strongest-ally": { label: "The other ally with the most ATK", side: "ally", n: 1, w: () => 1.1 },
    "most-debuffed-enemy": { label: "The most-debuffed enemy", side: "enemy", n: 1, w: () => 1.1 },
    "raised-dead": { label: "Its raised dead (Hollowbone)", side: "ally", n: 1, w: () => 0.5 },
    enemy: { label: "One enemy", side: "enemy", n: 1, w: () => 1 },
    "biggest-enemy": { label: "Enemy with the most max HP", side: "enemy", n: 1, w: () => 1 },
    "marked-enemy": { label: "The marked enemy (else the chosen one)", side: "enemy", n: 1, w: () => 1 },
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
    "target-not-frozen": { label: "Target is not frozen", up: 0.88 },
    "target-oiled": { label: "Target is oilslicked", up: 0.3 },
    "attacker-burning": { label: "The one who hit is burning (when hit)", up: 0.35 },
    "target-asleep": { label: "Target is Asleep", up: 0.25 },
    "target-awake": { label: "Target is awake", up: 0.75 },
    "caster-asleep": { label: "Caster is Asleep", up: 0.25 },
    "target-cracked": { label: "Target is Cracked", up: 0.55 },
    "target-cracked-5": { label: "Target has 5 Cracks", up: 0.15 },
    "shattered-3": { label: "This skill's Shatter spent 3+ Cracks", up: 0.35 },
    "flood-high": { label: "The side's Flood is 50 or more", up: 0.4 },
    "target-tithed": { label: "Target is Tithed", up: 0.45 },
    "target-hexed": { label: "Target is Hexed", up: 0.4 },
    "target-rekindled": { label: "Target is Rekindled", up: 0.3 },
    "caster-rekindled": { label: "Caster is Rekindled", up: 0.3 },
    "target-stunned": { label: "Target is stunned", up: 0.25 },
    "target-debuffs-2": { label: "Target has 2+ debuffs", up: 0.4 },
    "hunger-full": { label: "Its Hunger is full (5)", up: 0.3 },
    "target-bleeding": { label: "Target is Bleeding", up: 0.4 },
    "target-marked": { label: "Target is marked", up: 0.4 },
    "self-hunter": { label: "Caster is hunting (has Hunter)", up: 0.5 },
    "target-has-behind": { label: "An enemy stands behind the target", up: 0.5 },
    "target-def-down": { label: "Target has DEF down", up: 0.4 },
    "target-ablaze": { label: "Target has 3+ burns", up: 0.3 },
    "target-front": { label: "Target stands in the front row", up: 0.65 },
    "target-center": { label: "Target stands on the center hex", up: 0.17 },
    "target-back": { label: "Target stands in the back row", up: 0.17 },
    "target-high": { label: "Target above 50% HP", up: 0.6 },
    "target-off-hex": { label: "Target off its positional hex", up: 0.3 },
    "caster-overflowed": { label: "Its turn began over a full bar", up: 0.25 },
    "target-withered": { label: "Target is Withered (3+ kinds of debuff)", up: 0.4 },
    "target-full": { label: "Target at full HP", up: 0.35 },
    "target-shielded": { label: "Target is shielded", up: 0.4 },
    "caster-shielded": { label: "Caster is shielded", up: 0.45 },
    "target-carrying": { label: "Target carries a Sun Egg", up: 0.4 },
    "caster-carrying": { label: "Caster carries a Sun Egg", up: 0.4 },
    "target-scorched": { label: "Target is Scorched", up: 0.35 },
    "caster-swollen": { label: "Caster is Swollen", up: 0.4 },
    "momentum-3": { label: "Caster has 3+ Momentum", up: 0.4 },
    "target-aloft": { label: "Target is Aloft", up: 0.15 },
    "caster-aloft": { label: "Caster is Aloft", up: 0.35 },
    "target-out-of-place": { label: "Target's positional is off", up: 0.35 },
    "target-slower": { label: "Target is slower than the caster", up: 0.6 },
    "target-weak-element": { label: "Target is an element it beats", up: 0.2 },
    "target-meter-low": { label: "Target below 50% action bar", up: 0.45 },
    "target-meter-very-low": { label: "Target below 25% action bar", up: 0.25 },
    "target-meter-high": { label: "Target above 50% action bar", up: 0.5 },
    "caster-faster": { label: "Caster faster than the target", up: 0.5 },
    "caster-fastest": { label: "Caster fastest on the field", up: 0.25 },
    "caster-buffed-3": { label: "Caster holds 3+ buffs", up: 0.3 },
    "ally-in-party": { label: "A named ally is in the party", up: 0.25 },
  };
  // Passive triggers: how many times per turn of the hero's they fire.
  const TRIGGERS = {
    "turn-start": { label: "At the start of each of its turns", rate: 1 },
    "always-on": { label: "Always on (a standing modifier)", rate: 1 },
    "when-hit": { label: "When hit", rate: 1.2 },
    "ally-hit": { label: "When an ally is hit", rate: 2.5 },
    "on-skill": { label: "After using a skill", rate: 1 },
    "ally-dies": { label: "When an ally falls", rate: 0.15 },
    "ally-raised": { label: "When an ally is raised from the dead", rate: 0.15 },
    "raised-dies": { label: "When one of its raised dead falls", rate: 0.1 },
    "enemy-dies": { label: "When an enemy falls", rate: 0.2 },
    "battle-start": { label: "Once, when battle starts", rate: 0.12 },
    "deal-damage": { label: "When it deals damage", rate: 1 },
    "ally-healed": { label: "When an ally is healed", rate: 1.5 },
    "ally-overheal": { label: "When a heal overflows", rate: 0.6 },
    "spill-kill": { label: "When its overheal kills an enemy", rate: 0.05 },
    "ally-buffed": { label: "When an ally is buffed", rate: 1 },
    "ally-debuffed": { label: "When an ally is debuffed", rate: 0.6 },
    "debuff-landed": { label: "When its debuff lands", rate: 0.6 },
    "on-dodge": { label: "When it dodges", rate: 0.2 },
    "enemy-frozen": { label: "When an enemy is frozen", rate: 0.12 },
    "enemy-overboard": { label: "When an enemy goes overboard", rate: 0.15 },
    "enemy-aboard": { label: "When an enemy climbs back aboard", rate: 0.12 },
    "enemy-def-down": { label: "When an enemy's DEF is lowered (Unity)", rate: 0.25 },
    "ally-crit": { label: "When an ally lands a crit (once a skill; Unity)", rate: 1.2 },
    "burn-tick": { label: "When an enemy burn ticks", rate: 1.5 },
    "buff-stripped": { label: "When it strips a buff", rate: 0.2 },
    "turn-end": { label: "At the end of each of its turns", rate: 1 },
    "fall-asleep": { label: "When it falls Asleep", rate: 0.3 },
    "wakes": { label: "When it wakes (a hit, the timer or a wake effect)", rate: 0.3 },
    "woken-by-hit": { label: "When an enemy's hit wakes it", rate: 0.2 },
    "ally-wakes": { label: "When an ally wakes", rate: 0.8 },
    "enemy-falls-asleep": { label: "When an enemy falls Asleep", rate: 0.4 },
    "asleep-turn": { label: "Each turn it sleeps through", rate: 0.3 },
    "cracks-enemy": { label: "When it Cracks an enemy", rate: 0.8 },
    "shatters": { label: "When it Shatters an enemy", rate: 0.25 },
    "enemy-shattered": { label: "When any ally Shatters an enemy", rate: 0.6 },
    "crit": { label: "When it lands a crit", rate: 0.3 },
    "inundation": { label: "When its side's Inundation hits", rate: 0.15 },
    "tithed-dies": { label: "When a Tithed enemy falls", rate: 0.12 },
    "hex-bites": { label: "When its hex bites", rate: 0.5 },
    "rekindled": { label: "When it rises from a Rekindle", rate: 0.06 },
    "ally-rekindled": { label: "When an ally rises from a Rekindle", rate: 0.15 },
    "rekindle-fades": { label: "When its Rekindle runs out unused", rate: 0.15 },
    "moved-enemy": { label: "When it moves an enemy", rate: 0.3 },
    "takes-off": { label: "When it takes off", rate: 0.25 },
    "momentum-full": { label: "When its Momentum fills (5)", rate: 0.15 },
    "unleashes": { label: "When it Unleashes", rate: 0.3 },
    "enemy-withers": { label: "When an enemy becomes Withered", rate: 0.5 },
    "shield-breaks": { label: "When its shield breaks", rate: 0.3 },
    "ally-shield-breaks": { label: "When an ally's shield breaks", rate: 0.6 },
    "flows": { label: "When AP it gives flows on", rate: 0.4 },
    "overflows": { label: "When its turn starts over a full bar", rate: 0.25 },
    "hatches": { label: "When an egg it laid hatches", rate: 0.3 },
    "ally-hatches": { label: "When an ally's egg hatches", rate: 0.5 },
    "swells": { label: "When it Swells someone", rate: 0.4 },
    "scorches": { label: "When it Scorches an enemy", rate: 0.4 },
    "ally-swell-ends": { label: "When an ally's Swell runs out", rate: 0.3 },
    "dives": { label: "When it dives from Aloft", rate: 0.2 },
    "ally-dives": { label: "When an ally dives from Aloft", rate: 0.4 },
    "hex-haunts": { label: "When its hex haunts a new enemy", rate: 0.1 },
    "devours": { label: "When it Devours", rate: 0.15 },
    "ally-devours": { label: "When any ally Devours", rate: 0.4 },
    "pack-strike": { label: "When it joins a Pack Strike", rate: 0.4 },
    "ally-pack-strike": { label: "When any ally joins a Pack Strike", rate: 1.2 },
    "prey-falls": { label: "When its prey (the enemy it marked) falls", rate: 0.12 },
    "marked-dies": { label: "When a marked enemy falls", rate: 0.15 },
    "gores": { label: "When it gores through", rate: 0.5 },
    "ally-gores": { label: "When any ally gores through", rate: 1.0 },
    "fire-spreads": { label: "When it spreads the fire", rate: 0.7 },
  };

  // Events: a passive or positional effect with one of these as its "When"
  // fires on that event at the event's own rate, whatever the part's trigger
  // is. (Aniani's passive: gain a mirror each turn, lose one when hit.)
  const EVENT_LABEL = {
    "when-hit": "Caster is hit", "ally-hit": "An ally is hit", "deal-damage": "Caster deals damage", "on-skill": "Caster uses a skill",
    "turn-start": "Caster's turn starts", "on-dodge": "Caster dodges", "ally-dies": "An ally falls", "ally-raised": "An ally is raised", "raised-dies": "One of its raised dead falls", "enemy-dies": "An enemy falls",
    "battle-start": "Battle starts", "ally-healed": "An ally is healed", "ally-overheal": "A heal overflows", "spill-kill": "Its overheal kills an enemy", "ally-buffed": "An ally is buffed",
    "ally-debuffed": "An ally is debuffed", "debuff-landed": "Caster's debuff lands", "enemy-frozen": "An enemy is frozen", "enemy-overboard": "An enemy goes overboard", "enemy-aboard": "An enemy climbs back aboard", "enemy-def-down": "An enemy's DEF is lowered", "ally-crit": "An ally lands a crit",
    "burn-tick": "An enemy burn ticks", "buff-stripped": "Caster strips a buff",
    "turn-end": "Caster's turn ends", "fall-asleep": "Caster falls Asleep", "wakes": "Caster wakes", "woken-by-hit": "A hit wakes the caster", "ally-wakes": "An ally wakes",
    "enemy-falls-asleep": "An enemy falls Asleep", "asleep-turn": "Caster sleeps through a turn",
    "cracks-enemy": "Caster Cracks an enemy", "shatters": "Caster Shatters an enemy", "enemy-shattered": "An ally Shatters an enemy", "crit": "Caster lands a crit", "inundation": "The Inundation hits", "tithed-dies": "A Tithed enemy falls", "hex-bites": "Caster's hex bites", "rekindled": "Caster rises from a Rekindle", "ally-rekindled": "An ally rises from a Rekindle", "rekindle-fades": "Caster's Rekindle runs out", "moved-enemy": "Caster moves an enemy", "takes-off": "Caster takes off", "dives": "Caster dives from Aloft", "momentum-full": "Caster's Momentum fills", "unleashes": "Caster Unleashes", "swells": "Caster Swells someone", "hatches": "An egg the caster laid hatches", "flows": "AP the caster gave flows on", "enemy-withers": "An enemy becomes Withered", "shield-breaks": "Caster's shield breaks", "ally-shield-breaks": "An ally's shield breaks", "overflows": "Caster's turn starts over a full bar", "ally-hatches": "An ally's egg hatches", "scorches": "Caster Scorches an enemy", "ally-swell-ends": "An ally's Swell runs out", "ally-dives": "An ally dives from Aloft", "hex-haunts": "Caster's hex haunts a new enemy", "devours": "Caster Devours", "ally-devours": "An ally Devours", "pack-strike": "Caster joins a Pack Strike", "ally-pack-strike": "An ally joins a Pack Strike", "fire-spreads": "Caster spreads the fire", "prey-falls": "The caster's prey falls", "marked-dies": "A marked enemy falls", "gores": "Caster gores through", "ally-gores": "An ally gores through",
  };
  for (const [t, label] of Object.entries(EVENT_LABEL)) if (TRIGGERS[t]) CONDITIONS["on:" + t] = { label, event: t, up: 1 };
  // "ally:c001|c003": while one of those heroes fights alongside (Unity's named-ally check); scored like ally-in-party.
  const condOf = (c) => (typeof c === "string" && c.startsWith("ally:") ? { label: "Named ally in the party", up: CONDITIONS["ally-in-party"].up } : CONDITIONS[c]);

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
  // Average charges held: a counter gained as fast as it is lost sits near its
  // cap (it starts full); one drained faster sits at gain/loss of the cap.
  const avgCharges = (p) => Math.min(p.max, p.max * (p.loss > 0 ? Math.min(1, p.gain / p.loss) : 1)) * 0.85;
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
    // Unity's own (Razorwings): its bonus only from Aloft, and diving lands the hero.
    { id: "dive", cat: "damage", game: "dive (Unity: Razorwings)", label: "Dive (% ATK, more from Aloft)", params: [P("mult", "% ATK", 130, 5, 1000, 5), P("bonus", "% more from Aloft", 60, 0, 200, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.bonus) * K.diveAloft), text: (p) => `Dive: ${p.mult}% ATK damage, +${p.bonus}% from Aloft (it lands)` },
    // Unity's own (Whisperchime): ×(1 + the caster's speed over the target's / 100), nothing when slower, no cap.
    // Unity's own (Zephyrclaw): the first Unleash in a skill spends all the caster's Momentum for +per% each.
    { id: "unleash", cat: "damage", game: "unleash (Unity: Zephyrclaw)", label: "Unleash (% ATK, +% per Momentum, spends it)", params: [P("mult", "% ATK", 120, 5, 1000, 5), P("per", "% per Momentum", 20, 0, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.momentumTypical), text: (p) => `Unleash: ${p.mult}% ATK damage, +${p.per}% per Momentum (spends it all)` },
    // Unity's own (Sunpulse): grows with the caster's max HP over its base.
    { id: "flare", cat: "damage", game: "flare (Unity: Sunpulse)", label: "Flare (% ATK, +1% per 1% max HP over base)", params: [P("mult", "% ATK", 110, 5, 1000, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + K.flareSwell), text: (p) => `Flare: ${p.mult}% ATK damage, +1% for every 1% its max HP is over its base` },
    // Unity's own (Nightflower): + a share for each kind of debuff on the target.
    { id: "reap", cat: "damage", game: "reap (Unity: Nightflower)", label: "Reap (% ATK, + % per kind of debuff on the target)", params: [P("mult", "% ATK", 110, 5, 1000, 5), P("per", "% per kind", 20, 0, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.reapKinds), text: (p) => `Reap: ${p.mult}% ATK damage, +${p.per}% for each kind of debuff on the target` },
    // Unity's own (Reverence): + a share of the caster's own shield.
    { id: "smite", cat: "damage", game: "smite (Unity: Reverence)", label: "Smite (% ATK, + % of its own shield)", params: [P("mult", "% ATK", 110, 5, 1000, 5), P("per", "% of its shield", 30, 0, 200, 5)],
      value: (p) => K.hit * (pct(p.mult) + pct(p.per) * K.smiteShield), text: (p) => `Smite: ${p.mult}% ATK damage, plus ${p.per}% of its own shield` },
    { id: "gust", cat: "damage", game: "gust (Unity: Whisperchime)", label: "Gust (% ATK, +1% per point of speed over the target)", params: [P("mult", "% ATK", 100, 5, 1000, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + K.gustEdge), text: (p) => `${p.mult}% ATK damage, +1% for every point of speed over the target` },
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
    // Unity (Lucian): jumps only to Oilslicked enemies, so about half the hops find a target.
    { id: "oilJump", cat: "damage", game: "oilJump (Unity: Lucian)", label: "Hit that jumps between Oilslicked enemies", params: [P("mult", "% ATK per hit", 120, 10, 400, 10), P("hop", "% chance to jump again", 25, 5, 90, 5)],
      value: (p) => { const h = pct(p.hop) * K.oiledShare; return K.hit * pct(p.mult) * aoe(1 / (1 - h)); },
      text: (p) => `${p.mult}% ATK, then ${p.hop}% to jump to another Oilslicked enemy, again and again` },
    { id: "spendBank", cat: "damage", game: "spendPouch", label: "Release a stored bank of damage", params: [P("cap", "% caster max HP banked (cap)", 12.5, 1, 40, 0.5), P("fill", "% full when spent", 80, 10, 100, 5)],
      value: (p) => K.hit * pct(p.cap * p.fill / 100) * K.hpPerAtk, text: (p) => `spend a bank of up to ${p.cap}% max HP (≈${p.fill}% full) as one hit` },
    // A hit that scales with a counter the hero keeps (mirrors, notes, stacks).
    // The counter's average is worked out from its cap and how fast it is
    // gained and lost: a counter refilled faster than it drains sits near full.
    { id: "counterDamage", cat: "damage", game: "perMirror (Aniani), Long Note (Aster), lantern (Malachar)", label: "Counter-scaled hit",
      params: [P("mult", "% base", 60, 0, 500, 5), P("per", "% per charge", 30, 1, 200, 5), P("max", "charge cap", 6, 1, 20),
        P("gain", "charges gained per turn", 1.4, 0, 6, 0.1), P("loss", "charges lost per turn", 1.2, 0, 6, 0.1), P("scale", "stat rate (ATK 100 · DEF 75 · max HP 800)", 100, 10, 800, 5)],
      ladder: ["mult", "per"], value: (p) => K.hit * pct(p.scale) * (pct(p.mult) + pct(p.per) * avgCharges(p)),
      text: (p) => `${p.mult}% + ${p.per}% per charge (≈${n1(avgCharges(p))} of ${p.max} held on average)` },
    { id: "detonateDots", cat: "damage", game: "detonate, detonateDoom", label: "Detonate damage over time", params: [P("pp", "PP of DoT/doom left on the target", 60, 5, 400, 5)],
      value: (p) => p.pp * 0.35, text: (p) => `deal every DoT/doom on the target now (≈${p.pp} PP waiting), removing them` },

    // ---------------------------------------------------------- damage riders (go on a skill beside its hit)
    { id: "ignoreDef", cat: "rider", game: "ignoreDef, defIgnoreAdd", label: "Rider: ignore % DEF", params: [P("amt", "% DEF ignored", 25, 5, 90, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.amt) * K.defBreak, text: (p) => `ignores ${p.amt}% DEF on a ${p.hit}% ATK hit` },
    { id: "critAdd", cat: "rider", game: "critAdd", label: "Rider: + crit chance on this hit", params: [P("amt", "% crit chance", 20, 5, 100, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.amt) * K.critMult, text: (p) => `+${p.amt}% crit chance on a ${p.hit}% ATK hit` },
    // What it counts is the effect's `count` (a COUNTS key); picking one sets
    // the expected count to that thing's typical number on a full board.
    // What it adds is the effect's `scale` (a SCALES key: ATK damage, DEF
    // damage, healing…).
    { id: "perCount", cat: "rider", game: "perTarget, perDeath, perAlly, perDebuff, perMirror", label: "Rider: + % per counted thing",
      counts: true, ladder: ["add"], params: [P("add", "% per count", 10, 0.5, 100, 0.5), P("count", "expected count", 2, 0, 12, 0.5)],
      value: (p) => (p.unit || K.hit / 100) * p.add * p.count, text: (p) => `+${p.add}% ${p.adds || "ATK damage"} per ${p.what || "counted thing"} (≈${n1(p.count)})` },
    { id: "bonusVs", cat: "rider", game: "bonusVs, bonusWhen, bonusPosition", label: "Rider: × damage when a condition holds",
      params: [P("mult", "damage ×, as %", 150, 110, 500, 10), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * (pct(p.mult) - 1), text: (p) => `×${n1(pct(p.mult))} damage on a ${p.hit}% ATK hit (set the condition)` },
    { id: "lifesteal", cat: "rider", game: "healDealt", label: "Rider: heal a share of damage dealt",
      params: [P("share", "% of damage dealt", 50, 5, 100, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => healPP(pct(p.hit) * pct(p.share) * (100 / K.hpPerAtk) * 0.6) * K.overheal,
      text: (p) => `heals ${p.share}% of the damage a ${p.hit}% ATK hit deals` },
    { id: "missingHp", cat: "rider", game: "Franz, Shrike, Ike (missing-HP scaling)", label: "Rider: × damage by missing HP",
      params: [P("k", "% more at 0 HP", 30, 5, 200, 5), P("missing", "% HP missing on average", 40, 5, 90, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.k) * pct(p.missing), text: (p) => `up to +${p.k}% damage as HP runs out (≈${p.missing}% missing) on a ${p.hit}% ATK hit` },
    // Gore Through (Unity: Fellhorn): share% of the hit's damage carries into the enemy behind the target (all of it on a kill);
    // about half of single targets have someone behind them.
    { id: "goreThrough", cat: "rider", game: "goreThrough (Unity: Fellhorn)", label: "Rider: gores through into the enemy behind", params: [P("share", "% of the damage carried", 50, 10, 100, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.share) * 0.5, text: (p) => `gores through: ${p.share}% of a ${p.hit}% ATK hit into the enemy behind (all of it on a kill)` },
    { id: "shatter", cat: "rider", game: "shatter (Unity: Chiseldrake)", label: "Rider: Shatter (+% per Crack, spends them)",
      params: [P("per", "% damage per Crack", 20, 5, 60, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.per) * K.shatterCracks * 0.8, // the Cracks it spends were still worth something
      text: (p) => `Shatter: +${p.per}% damage per Crack on a ${p.hit}% ATK hit, spending them` },
    { id: "devour", cat: "rider", game: "devour (Unity: Voidscale)", label: "Rider: Devour (spend all Hunger for damage and a heal)",
      params: [P("per", "% damage per Hunger", 15, 2, 60, 1), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.per) * K.hungerTypical + healPP(3 * K.hungerTypical) * 0.5 - K.hungerTypical * K.hungerPP * 0.5,
      text: (p) => `Devour: spends all Hunger, +${p.per}% damage each on a ${p.hit}% ATK hit, and heals 3% max HP each` },
    { id: "spendFlood", cat: "rider", game: "spendFlood (Unity: Khamun)", label: "Rider: drain the Flood for damage",
      params: [P("per", "% damage per 10 Flood", 10, 2, 40, 1), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.per) * (K.floodTypical / 10) - K.floodTypical * K.floodPP * 0.5,
      text: (p) => `drains the Flood: +${p.per}% damage per 10 on a ${p.hit}% ATK hit` },
    { id: "gentle", cat: "rider", game: "gentle (Unity: Elder)", label: "Rider: its hits don't wake a sleeper", params: [],
      value: () => 5, text: () => `its hits don't wake an Asleep target` },
    { id: "resetOnKill", cat: "rider", game: "resetOnKill", label: "Rider: cooldown resets on a kill", params: [P("pp", "PP of this skill", 200, 20, 800, 10)],
      value: (p) => p.pp * 0.3 * 0.5, text: (p) => `a kill hands this skill straight back (skill worth ≈${p.pp} PP)` },

    // ---------------------------------------------------------- healing and protection
    { id: "heal", cat: "heal", game: "healHpPct", label: "Heal (% target max HP)", params: [P("pct", "% max HP", 25, 1, 100)],
      value: (p) => healPP(p.pct), multiOverheal: true, text: (p) => `heal ${p.pct}% max HP` },
    { id: "healAtk", cat: "heal", game: "heal", label: "Heal (% caster ATK)", params: [P("pct", "% ATK", 150, 10, 800, 10)],
      value: (p) => atkHeal(p.pct), multiOverheal: true, text: (p) => `heal ${p.pct}% of the caster's ATK` },
    { id: "healDef", cat: "heal", game: "Toll's positional (heal off DEF)", label: "Heal (% caster DEF)", params: [P("pct", "% DEF", 5, 1, 300)],
      value: (p) => atkHeal(p.pct * K.defPerAtk), multiOverheal: true, text: (p) => `heal ${p.pct}% of the caster's DEF` },
    { id: "healHp", cat: "heal", game: "healHp (Unity: Cain)", label: "Heal (% caster max HP)", params: [P("pct", "% own max HP", 20, 1, 100)],
      value: (p) => healPP(p.pct), multiOverheal: true, text: (p) => `heal ${p.pct}% of the caster's max HP` },
    { id: "hot", cat: "heal", game: "hot", label: "Heal over time", params: [P("pct", "% max HP per turn", 8, 1, 40), TURNS(2, 6)],
      value: (p) => healPP(p.pct) * p.turns * K.dotDelay, multiOverheal: true, text: (p) => `heal ${p.pct}% max HP per turn ${turnsTxt(p.turns)}` },
    { id: "healPerDot", cat: "heal", game: "healPerDot", label: "Heal per DoT on the enemy side", params: [P("pct", "% ATK per DoT", 20, 5, 100, 5), P("dots", "expected DoTs", 3, 0, 12)],
      value: (p) => atkHeal(p.pct * p.dots), multiOverheal: true, text: (p) => `heal ${p.pct}% ATK for each DoT on the enemy side (≈${p.dots})` },
    // Unity's own (Sunpulse): +max HP and the HP with it; when it runs out HP fits the old max.
    { id: "swell", cat: "heal", game: "swell (Unity: Sunpulse)", label: "Swell (+% max HP and the HP, for turns)", params: [P("amt", "% max HP", 20, 5, 60, 5), TURNS(3)],
      value: (p) => healPP(p.amt) * (0.6 + 0.05 * p.turns), multiOverheal: true, text: (p) => `Swell: +${p.amt}% max HP ${turnsTxt(p.turns)}` },
    // Unity's own (Sunbrood): heals warm it; hatching heals the carrier, shares 30% of the Warmth and revives the newest fallen at 10%.
    { id: "egg", cat: "heal", game: "egg (Unity: Sunbrood)", label: "Sun Egg (hatches: heal, shared Warmth, a revive)", params: [P("pct", "% max HP when it hatches", 15, 5, 60, 5), TURNS(3)],
      value: (p) => healPP(p.pct) * 0.8 + K.eggWarmthPP + K.eggRevivePP, multiOverheal: true, text: (p) => `lays a Sun Egg (hatches in ${p.turns} turns: heals ${p.pct}% max HP, shares its Warmth, revives the newest fallen at 10%)` },
    { id: "shield", cat: "heal", game: "shield", label: "Shield (% target max HP)", params: [P("pct", "% max HP", 20, 1, 100)],
      value: (p) => healPP(p.pct) * K.shieldDecay, multiOverheal: true, text: (p) => `shield for ${p.pct}% max HP` },
    // Unity's own (Reverence): Benediction, a heal whose overheal becomes a shield; Halo, a shield doubled at full HP.
    { id: "bless", cat: "heal", game: "bless (Unity: Reverence)", label: "Benediction (heal % max HP, overheal becomes a shield)", params: [P("pct", "% max HP", 20, 1, 100)],
      value: (p) => healPP(p.pct) * (1 + K.blessWard), multiOverheal: true, text: (p) => `Benediction: heals ${p.pct}% max HP (past full HP it becomes a shield)` },
    { id: "halo", cat: "heal", game: "halo (Unity: Reverence)", label: "Halo (shield % max HP, twice at full HP)", params: [P("pct", "% max HP", 15, 1, 100), TURNS(3)],
      value: (p) => healPP(p.pct) * K.shieldDecay * (1 + K.haloFull), multiOverheal: true, text: (p) => `Halo: a shield of ${p.pct}% max HP ${turnsTxt(p.turns)} (twice as big at full HP)` },
    { id: "bubble", cat: "heal", game: "bubble", label: "Bubble (swallows the next hit)", params: [TURNS(2, 4)],
      value: (p) => K.incomingTurn * 1.5 * (1 - Math.pow(0.4, p.turns)), text: (p) => `bubble: the next hit is swallowed whole, ${turnsTxt(p.turns)}` },
    { id: "revive", cat: "heal", game: "revive, eggBearer", label: "Revive", params: [P("pct", "% max HP restored", 30, 1, 100)],
      value: (p) => 150 + healPP(p.pct) * 0.5, text: (p) => `revive with ${p.pct}% HP` },
    // Rekindle (Unity: Phoenix Court): a lethal blow while it holds raises the hero at pct% HP instead (twice a fight at most).
    { id: "rekindle", cat: "heal", game: "rekindle (Unity: Phoenix Court)", label: "Rekindle (a lethal blow raises it instead)", params: [P("pct", "% max HP it rises with", 30, 5, 100, 5), TURNS(2, 4)],
      value: (p) => (150 + healPP(p.pct) * 0.5) * K.rekindleRise * Math.min(1, p.turns / 3),
      text: (p) => `Rekindled ${turnsTxt(p.turns)} (a lethal blow raises it at ${p.pct}% HP instead)` },
    { id: "cheatDeath", cat: "heal", game: "lastEmber (Stella), Nemeris", label: "Cheat death (once a battle)", params: [P("pct", "% max HP left standing", 1, 1, 60)],
      value: (p) => 90 + healPP(p.pct) * 0.5, text: (p) => `the first lethal blow each battle leaves it at ${p.pct}% HP instead` },
    { id: "eatCorpses", cat: "heal", game: "eatCorpses", label: "Consume corpses (heal per body)", params: [P("pct", "% caster max HP per corpse", 12, 1, 40), P("bodies", "expected corpses", 2, 0, 8)],
      value: (p) => healPP(p.pct * p.bodies) * K.overheal + 15 * p.bodies, text: (p) => `eat every corpse: heal ${p.pct}% max HP each (≈${p.bodies}), and none can be revived` },
    { id: "cleanse", cat: "heal", game: "cleanse, removeStatus", label: "Cleanse debuffs", params: [P("count", "debuffs removed", 1, 1, 5)],
      value: (p) => 30 * p.count * 0.7, text: (p) => `remove ${plural(p.count, "debuff")}` },
    { id: "drawDebuffs", cat: "heal", game: "drawDebuffs", label: "Draw allies' debuffs onto self", params: [P("count", "debuffs drawn", 2, 1, 8)],
      value: (p) => 30 * p.count * 0.7 * 0.6, text: (p) => `pull ${plural(p.count, "debuff")} off allies onto the caster` },

    // ---------------------------------------------------------- buffs (credited a share of what they enable)
    // Unity's own (Razorwings): single-target attacks can't pick it until it dives; it lasts its own turns.
    { id: "takeOff", cat: "buff", game: "takeOff (Unity: Razorwings)", label: "Take off (Aloft: out of single-target reach)", params: [TURNS(2, 3)],
      value: (p) => K.incomingTurn * K.aloftDodge * (Math.max(2, p.turns) - 0.5), text: (p) => `takes off: Aloft for ${Math.max(2, p.turns)} of its turns (single-target attacks can't reach it until it dives)` },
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
    // Cracks (Unity: Chiseldrake): −5% DEF each, up to 5, 3 turns (a new one restarts them all); a Shatter spends them.
    { id: "crack", cat: "debuff", game: "crack (Unity: Chiseldrake)", label: "Crack (−5% DEF each, stacks to 5)", params: [P("count", "Cracks", 1, 1, 5)],
      chance: true, value: (p) => p.count * pct(K.crackDef) * K.defBreak * K.allyTurn * K.focus * K.crackTurns * K.assist,
      text: (p) => `add ${plural(p.count, "Crack")} (−5% DEF each, up to 5, 3 turns)` },
    // The Flood (Unity: Rivercrown): a side's gauge to 100; full, the Inundation heals every ally 10% and takes 15% meter from every enemy.
    { id: "hunger", cat: "tempo", game: "hunger (Unity: Voidscale)", label: "Gain Hunger (+4% speed each, up to 5)", params: [P("amt", "Hunger", 1, 1, 5)],
      value: (p) => p.amt * K.hungerPP, text: (p) => `+${p.amt} Hunger` },
    { id: "momentum", cat: "tempo", game: "momentum (Unity: Zephyrclaw)", label: "Gain Momentum (up to 5; Unleash spends it)", params: [P("amt", "Momentum", 1, 1, 5)],
      value: (p) => p.amt * K.momentumPP, text: (p) => `+${p.amt} Momentum` },
    // Unity's own (Stillwater): AP past a full bar flows on to the allies with the least, never lost.
    { id: "flow", cat: "tempo", game: "flow (Unity: Stillwater)", label: "Flow: +% AP (the extra flows on to allies)", params: [P("pct", "% of a turn", 25, 5, 100, 5)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * (1 + K.flowSaved), text: (p) => `+${p.pct}% AP (past a full bar it flows on to the allies with the least)` },
    { id: "pour", cat: "tempo", game: "pour (Unity: Stillwater)", label: "Pour: give its own AP to its allies", params: [P("pct", "% of a turn", 20, 5, 100, 5)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * K.pourGain, text: (p) => `pours ${p.pct}% of a turn of its own AP out to its allies` },
    { id: "hatch", cat: "tempo", game: "hatch (Unity: Sunbrood)", label: "Hatch the target's Sun Egg now", params: [],
      value: () => 0.5 * (healPP(15) * 0.8 + K.eggWarmthPP + K.eggRevivePP), text: () => `its Sun Egg hatches now` },
    { id: "flood", cat: "tempo", game: "flood (Unity: Rivercrown)", label: "Raise the Flood", params: [P("amt", "Flood", 5, 1, 50)],
      value: (p) => p.amt * K.floodPP, text: (p) => `+${p.amt} Flood` },
    { id: "inundate", cat: "heal", game: "inundate (Unity: Nymara)", label: "The Inundation now (stronger per 10 Flood)", params: [],
      value: () => K.inundation * (1 + K.floodTypical / 100) - K.floodTypical * K.floodPP, text: () => "the Inundation now, ×(1 + Flood/100), emptying the Flood" },
    // Hexed (Unity: Nightbane): each other debuff that lands on it bites for a share of the hexer's ATK (no DEF, no crit);
    // when it falls, the hex haunts the most-debuffed enemy left.
    { id: "hex", cat: "debuff", game: "hex (Unity: Nightbane)", label: "Hexed (bites when other debuffs land; haunts on death)", params: [P("bite", "% of the hexer's ATK a bite", 20, 5, 60, 5), TURNS(2, 4)],
      chance: true, value: (p) => p.turns * K.hexLands * K.hit * pct(p.bite) * (1 + K.hexHaunt),
      text: (p) => `Hexed ${turnsTxt(p.turns)} (each debuff after it bites for ${p.bite}% ATK; it haunts the next enemy when it falls)` },
    // Tithed (Unity: Tithegnaw): 10% of the damage it takes heals the attacker's most hurt ally; its death pays the attacker's side 10% meter.
    { id: "tithed", cat: "debuff", game: "tithed (Unity: Tithegnaw)", label: "Tithed (its damage heals your side, its death pays meter)", params: [TURNS(2, 4)],
      chance: true, value: (p) => p.turns * (healPP(K.titheShare * K.focus * K.allyTurn * K.hpPerAtk / 100 * 0.6) + K.titheKill / 2 * 7 * 10 * K.tempoCap),
      text: (p) => `Tithed ${turnsTxt(p.turns)} (its damage heals your side, its death pays meter)` },
    // Bleeding (Unity: Foamfang): ticks for a share of the bleeder's OWN ATK; a skill hit on it calls a 40% ATK Pack Strike from an ally.
    { id: "bleeding", cat: "debuff", game: "bleeding (Unity: Foamfang)", label: "Bleeding (ticks % of its own ATK, calls Pack Strikes)", params: [P("pct", "% of its own ATK a turn", 20, 5, 60, 5), TURNS(2, 4)],
      chance: true, value: (p) => p.turns * (K.hit * pct(p.pct) * K.dotDelay + K.hit * K.packStrike * K.packHits),
      text: (p) => `Bleeding ${turnsTxt(p.turns)} (${p.pct}% of its own ATK a turn; skill hits on it call a Pack Strike)` },
    // Spread (Unity: Embermaw): the target's burns (up to {stacks}) leap to each other enemy on its row, fresh turns (2).
    // Priced as ~1.5 burns on the target, ~1.2 row-mates, at the typical 3% burn.
    { id: "spread", cat: "debuff", game: "spread (Unity: Embermaw)", label: "Spread (target's burns leap to its row-mates)", params: [P("stacks", "burns at most, to each", 2, 1, 5)],
      value: (p) => tgtHp(3) * Math.min(p.stacks, 1.5) * 2 * K.dotDelay * 1.2,
      text: (p) => `its burns spread to its row-mates (up to ${plural(p.stacks, "stack")} each)` },
    { id: "debuffVuln", cat: "debuff", game: "debuff damageTaken (vulnerable)", label: "Debuff: vulnerable (+% damage taken)", params: [P("amt", "% more damage", 20, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.allyTurn * K.focus * p.turns * K.assist, text: (p) => `vulnerable: +${p.amt}% damage taken ${turnsTxt(p.turns)}` },
    // Unity's own (Sunpulse): −max HP (all Scorches together at most 30%); HP above it is lost, never below 1.
    { id: "scorch", cat: "debuff", game: "scorch (Unity: Sunpulse)", label: "Scorch (−% max HP, stacks to 30%)", params: [P("amt", "% max HP", 10, 5, 30, 5), TURNS(3)],
      chance: true, value: (p) => healPP(p.amt) * (0.5 + 0.15 * p.turns), text: (p) => `Scorch: −${p.amt}% max HP ${turnsTxt(p.turns)}` },
    { id: "debuffAtk", cat: "debuff", game: "debuff atk", label: "Debuff: −ATK", params: [P("amt", "% ATK down", 25, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.incomingTurn * p.turns * 1.2, text: (p) => `−${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "debuffCrit", cat: "debuff", game: "debuff critChance", label: "Debuff: −crit chance", params: [P("amt", "% crit chance down", 15, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.critMult * K.incomingTurn * p.turns * 1.2, text: (p) => `−${p.amt}% crit chance ${turnsTxt(p.turns)}` },
    { id: "debuffSpeed", cat: "debuff", game: "debuff speed", label: "Debuff: −speed", params: [P("amt", "% speed down", 20, 5, 80, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.tempoCap, text: (p) => `−${p.amt}% speed ${turnsTxt(p.turns)}` },
    { id: "debuffResist", cat: "debuff", game: "debuff resistance", label: "Debuff: −resistance", params: [P("amt", "% resistance down", 30, 5, 85, 5), TURNS()],
      chance: true, value: (p) => pct(p.amt) * K.statusPressure * K.focus * p.turns, text: (p) => `−${p.amt}% resistance ${turnsTxt(p.turns)}` },
    // Unity's own (Nightflower): a random debuff of a kind the target doesn't have yet.
    { id: "nightshade", cat: "debuff", game: "nightshade (Unity: Nightflower)", label: "Nightshade (a random new kind of debuff)", params: [TURNS(2, 4)],
      chance: true, value: (p) => K.nightshadeTurn * p.turns, text: (p) => `Nightshade: a random debuff it doesn't have yet ${turnsTxt(p.turns)}` },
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
      // Marking also makes the caster its Hunter (Unity: Moonbane): +15% speed while the Mark lasts.
      chance: true, value: (p) => p.pp * (pct(p.mult) - 1) * p.turns * 0.8 + pct(15) * K.allyTurn * p.turns * K.tempoCap,
      text: (p) => `marked ${turnsTxt(p.turns)}: the caster hunts it (+15% speed) and its hits (≈${p.pp} PP a turn) deal ×${n1(pct(p.mult))}` },
    { id: "boostKind", cat: "combo", game: "healBoostAdd, buffPowerAdd, dotBoostAdd, shieldPowerAdd, meterGiftAdd, overhealBoost, debuffSpread",
      label: "Boost: +% to one kind of output", params: [P("amt", "% more", 20, 5, 100, 5), P("pp", "PP per turn of that kind", 40, 5, 300, 5)],
      value: (p) => pct(p.amt) * p.pp, text: (p) => `+${p.amt}% to one kind of output (healing, buffs, DoTs, shields, meter gifts…) worth ≈${p.pp} PP a turn` },
    { id: "extendKind", cat: "combo", game: "buffExtraTurns, debuffExtraTurns, shieldExtraTurns, doomExtraTurns, dotExtraTurns",
      label: "Extend: +turns on one kind of effect", params: [P("turns", "extra turns", 1, 1, 3), P("pp", "PP per turn of that effect", 15, 1, 200)],
      value: (p) => p.turns * p.pp, text: (p) => `buffs, debuffs, shields or DoTs it applies last ${plural(p.turns, "turn")} longer (≈${p.pp} PP a turn each)` },
    { id: "overflow", cat: "combo", game: "Cain, Posie, Peck, Khema, Orien (overheal overflow)", label: "Overflow: turn overhealing into something",
      params: [P("share", "% of the overflow", 50, 5, 100, 5), P("pp", "PP of overheal spilled per turn", 25, 1, 200)],
      value: (p) => pct(p.share) * p.pp * 0.8, text: (p) => `${p.share}% of overheal (≈${p.pp} PP a turn) becomes damage, a shield, a heal or a bank` },
    { id: "freeCast", cat: "combo", game: "chain (Oak, Posie), Ari, Koe (free casts)", label: "Free cast of one of its own skills",
      params: [P("pp", "PP of the skill cast", 100, 5, 800, 5), P("rate", "% chance (or casts per turn × 100)", 25, 1, 200, 1)],
      value: (p) => p.pp * pct(p.rate) * 0.9, text: (p) => `casts a skill worth ≈${p.pp} PP for free (${p.rate}%)` },
    { id: "spillStrike", cat: "damage", game: "spillStrike (Unity: Cain)", label: "Overheal hits the healthiest enemy",
      params: [P("share", "% of the overheal", 100, 5, 100, 5), P("pp", "PP of overheal per overflow", 25, 1, 200)],
      value: (p) => pct(p.share) * p.pp * 0.8, text: (p) => `${p.share}% of the overheal hits the healthiest enemy` },
    { id: "growHp", cat: "combo", game: "growHp (Unity: Cain, Carl)", label: "Grow: permanent +max HP (stacks, optional cap)", params: [P("amt", "% base max HP", 10, 1, 50), P("cap", "% cap (0: none)", 0, 0, 100, 1)],
      value: (p) => (pct(p.amt) / (1 + pct(p.amt))) * K.incomingTurn * K.hitsTaken * K.horizon * 0.5 * (p.cap > 0 ? Math.min(1, p.cap / (p.amt * 10)) : 1),
      text: (p) => `+${p.amt}% max HP for the rest of the fight (stacks${p.cap > 0 ? `, to +${p.cap}%` : ""})` },
    { id: "growAtk", cat: "combo", game: "raise, atkPerDebuff", label: "Grow: permanent +ATK (capped)", params: [P("amt", "% base ATK per cast", 10, 1, 50), P("cap", "% cap", 30, 5, 100, 5)],
      value: (p) => pct(Math.min(p.amt, p.cap)) * K.allyTurn * K.horizon * 0.5 * Math.min(1, p.cap / (p.amt * 3)),
      text: (p) => `+${p.amt}% base ATK for the rest of the fight (cap ${p.cap}%), can't be removed` },
    { id: "immunity", cat: "combo", game: "critProof, slowGuard, meterGuard, unstrippableBuffs", label: "Immunity to one kind of effect", params: [P("pp", "PP per turn it would cost", 12, 1, 100)],
      value: (p) => p.pp, text: (p) => `immune to one kind of effect (crits, slows, meter drain, strips…), worth ≈${p.pp} PP a turn` },

    // Costs: a kit can pay for power. These score below zero.
    { id: "selfCost", cat: "combo", game: "Aurek (HP cost per hit)", label: "Cost: lose % max HP", params: [P("pct", "% max HP lost", 3, 1, 50)],
      value: (p) => -healPP(p.pct) * 0.7, text: (p) => `costs the caster ${p.pct}% max HP` },
    { id: "drawback", cat: "combo", game: "Andrew (−DEF), Necros fallback", label: "Cost: hand-priced drawback", params: [P("pp", "PP it costs", 20, 1, 300)],
      value: (p) => -Number(p.pp), text: (p) => `drawback worth −${p.pp} PP` },

    // ---------------------------------------------------------- resources
    // Moving one of the kit's own resources. Worth nothing by itself: the value
    // shows up in whatever counts the resource. Each one is folded into the
    // resource's gain or loss per turn, at how often its part fires.
    { id: "resGain", cat: "resource", game: "mirrors (Aniani), Long Note (Aster), pouch/orb", label: "Gain a resource", resource: "gain",
      params: [P("amt", "amount", 1, 0.5, 20, 0.5)], value: () => 0, text: (p) => `gain ${n1(p.amt)} ${p.resName || "(pick a resource)"}` },
    { id: "resLose", cat: "resource", game: "mirror broken when hit, notes lost", label: "Lose or spend a resource", resource: "loss",
      params: [P("amt", "amount", 1, 0.5, 20, 0.5)], value: () => 0, text: (p) => `lose ${n1(p.amt)} ${p.resName || "(pick a resource)"}` },

    // ---------------------------------------------------------- hard control
    { id: "stun", cat: "control", game: "stun", label: "Stun", params: [TURNS(1, 3)],
      chance: true, value: (p) => K.allyTurn * p.turns, text: (p) => `stun ${turnsTxt(p.turns)}` },
    { id: "freeze", cat: "control", game: "freeze", label: "Freeze (skip turns)", params: [TURNS(1, 3)],
      chance: true, value: (p) => K.allyTurn * p.turns * 1.1, text: (p) => `freeze ${turnsTxt(p.turns)}` },

    // Overboard (Unity: Gulldigger): off the deck for its turns: it loses them, can't be hit or aimed at, and its taunt
    // protects no one; it climbs back where it stood. Not bosses, nor the last enemy on deck.
    { id: "overboard", cat: "control", game: "overboard (Unity: Gulldigger)", label: "Throw overboard (skip turns, untargetable)", params: [TURNS(1, 2)],
      chance: true, value: (p) => K.allyTurn * p.turns * 1.2, text: (p) => `throw overboard ${turnsTxt(p.turns)} (it can't act or be hit; not bosses or the last one on deck)` },

    { id: "deepFreeze", cat: "control", game: "deepFreeze (Unity: Angelica)", label: "Keep a frozen target frozen longer", params: [TURNS(1, 2)],
      chance: false, value: (p) => K.allyTurn * p.turns * 1.1, text: (p) => `a frozen target stays frozen ${turnsTxt(p.turns)} longer` },

    // Asleep (Unity: Darksleep): skips turns like a stun until the timer ends or a direct hit (not a DoT) wakes it.
    { id: "asleep", cat: "control", game: "asleep (Unity: Darksleep)", label: "Asleep (skip turns until hit)", params: [TURNS(1, 3)],
      chance: true, value: (p) => K.allyTurn * p.turns * K.sleepHold, text: (p) => `put to sleep ${turnsTxt(p.turns)} (a direct hit wakes it)` },
    { id: "doze", cat: "combo", game: "doze (Unity: Darksleep)", label: "Cost: the caster falls Asleep", params: [TURNS(1, 2)],
      value: (p) => -K.allyTurn * p.turns * K.dozeCost, text: (p) => `falls Asleep ${turnsTxt(p.turns)}` },
    { id: "wake", cat: "tempo", game: "wake (Unity: Darksleep)", label: "Wake (end Asleep)", params: [],
      value: () => K.allyTurn * 0.1, text: () => `wakes them` },
    { id: "thaw", cat: "control", game: "thaw (Unity)", label: "Break a freeze (after the hit)", params: [],
      chance: false, value: () => 0, text: () => `break the target's freeze` },

    // ---------------------------------------------------------- tempo
    { id: "meterGain", cat: "tempo", game: "turnMeter (gift)", label: "Action bar +% (allies)", params: [P("pct", "% of a turn", 25, 5, 100, 5)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap, text: (p) => `+${p.pct}% action bar` },
    { id: "meterDrain", cat: "tempo", game: "turnMeter (drain)", label: "Action bar −% (enemies)", params: [P("pct", "% of a turn", 25, 5, 100, 5)],
      chance: true, value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 1.1, text: (p) => `−${p.pct}% action bar` },
    { id: "cooldownReduce", cat: "tempo", game: "cooldownReduce", label: "Cooldown reduction (allies)", params: [P("turns", "turns", 1, 1, 3)],
      value: (p) => 35 * p.turns, text: (p) => `reduce skill cooldowns by ${p.turns}` },
    { id: "cooldownPush", cat: "tempo", game: "cooldownPush", label: "Cooldown push (enemies)", params: [P("turns", "turns", 1, 1, 3)],
      chance: true, value: (p) => 30 * p.turns, text: (p) => `add ${p.turns} to every enemy skill cooldown` },
    { id: "nextTurn", cat: "tempo", game: "nextTurn (Unity: Tanner)", label: "The target acts next", params: [],
      value: () => K.allyTurn * K.tempoCap, text: () => "the target takes the next turn" },
    { id: "extraTurn", cat: "tempo", game: "extraTurn, extraTurnAdd", label: "Extra turn (self)", params: [P("chance", "% chance", 100, 5, 100, 5)],
      value: (p) => K.allyTurn * K.tempoCap * pct(p.chance), text: (p) => (Number(p.chance) >= 100 ? "take another turn" : `${p.chance}% chance to take another turn`) },

    // ---------------------------------------------------------- board and bodies
    { id: "summon", cat: "board", game: "summon", label: "Summon a body", params: [P("share", "% of caster's stats", 60, 20, 100, 5)],
      value: (p) => pct(p.share) * (K.allyTurn * 0.9 + K.incomingTurn) * (K.horizon / 2), text: (p) => `summon a body with ≈${p.share}% of the caster's stats` },
    // Raise Dead (Unity: Hollowbone): a 2★ body raised onto an enemy corpse's hex (none in boss fights). Priced as summon,
    // times the odds a corpse is there; otherwise the fallback (a hard ATK buff for a price).
    { id: "raiseCassowary", cat: "board", game: "raiseCassowary (Unity: Hollowbone)", label: "Raise a Bone Cassowary on an enemy corpse", params: [P("hp", "% of the raiser's HP", 60, 10, 100, 5), P("atk", "% of the raiser's ATK", 55, 10, 100, 5), P("def", "% of the raiser's DEF", 60, 10, 100, 5), P("speed", "% of the raiser's speed", 90, 50, 150, 5)],
      value: (p) => (pct(p.hp) + pct(p.atk)) / 2 * (K.allyTurn * 0.9 + K.incomingTurn) * (K.horizon / 2) * K.raiseOdds + (1 - K.raiseOdds) * 40,
      text: (p) => `raise a Bone Cassowary on an enemy corpse (${p.hp}% HP, ${p.atk}% ATK, ${p.def}% DEF, ${p.speed}% speed of the raiser's; the corpse can't be revived; with none, the strongest ally takes +40% ATK, −30% DEF and loses 30% HP)` },
    { id: "raiseHeron", cat: "board", game: "raiseHeron (Unity: Hollowbone)", label: "Raise a Bone Heron on an enemy corpse", params: [P("hp", "% of the raiser's HP", 40, 10, 100, 5), P("atk", "% of the raiser's ATK", 70, 10, 100, 5), P("def", "% of the raiser's DEF", 40, 10, 100, 5), P("speed", "% of the raiser's speed", 105, 50, 150, 5)],
      value: (p) => (pct(p.hp) + pct(p.atk)) / 2 * (K.allyTurn * 0.9 + K.incomingTurn) * (K.horizon / 2) * K.raiseOdds + (1 - K.raiseOdds) * 40,
      text: (p) => `raise a Bone Heron on an enemy corpse (${p.hp}% HP, ${p.atk}% ATK, ${p.def}% DEF, ${p.speed}% speed of the raiser's; the corpse can't be revived; with none, the strongest ally takes +40% ATK, −30% DEF and loses 30% HP)` },
    { id: "reposition", cat: "board", game: "swapRank, rotateFormation", label: "Move enemies off their hex", params: [P("turns", "turns it takes them to recover", 2, 1, 5)],
      value: (p) => (8 + 10) * p.turns, text: (p) => `knock the target out of its hex (loses its positional, exposes the back row)` },
    // Unity's own (Rules/Combat/BattleEffects.cs SwapBack): for good, onto a free back hex or trading places with a back-row ally.
    // Priced as reposition held for the rest of a fight (~2.5 turns of it), since the swapped hero also walks back only by being swapped again.
    { id: "swapBack", cat: "board", game: "swapBack (Unity)", label: "Swap an enemy to the back row", params: [],
      chance: true, value: () => 45, text: () => `swap the target to its back row for the rest of the fight (a back-row ally takes its place)` },
    // Unity's own (Whisperchime): one row, for good, trading hexes if it must; usually turns the target's positional off.
    { id: "shove", cat: "board", game: "shove (Unity: Whisperchime)", label: "Shove an enemy one row back", params: [],
      chance: true, value: () => 35, text: () => `shove the target one row back (front → centre → back), trading hexes if it must` },
    { id: "pull", cat: "board", game: "pull (Unity: Whisperchime)", label: "Pull an enemy one row forward", params: [],
      chance: true, value: () => 35, text: () => `pull the target one row forward (back → centre → front), trading hexes if it must` },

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
    { id: "statBonusVs", cat: "stat", game: "statBonusVs (Unity)", label: "Stat: +% damage while a condition holds (set it)", params: [P("amt", "% more damage", 15, 1, 60)],
      value: (p) => pct(p.amt) * K.allyTurn, text: (p) => `+${p.amt}% damage` },
    { id: "longerCurses", cat: "stat", game: "longerCurses (Unity: Vex)", label: "Its debuffs on enemies last longer", params: [P("amt", "turns longer", 1, 1, 3)],
      value: (p) => p.amt * K.curseTurnPP, text: (p) => `its debuffs on enemies last ${plural(p.amt, "turn")} longer` },
    { id: "statIgnoreDef", cat: "stat", game: "defIgnoreAdd", label: "Stat: ignore % DEF", params: [P("amt", "% DEF ignored", 20, 1, 90)],
      value: (p) => pct(p.amt) * K.defBreak * K.allyTurn, text: (p) => `ignores ${p.amt}% DEF` },
    { id: "sleepwalk", cat: "stat", game: "sleepwalk (Unity: Catcher)", label: "Stat: acts while Asleep", params: [P("amt", "on", 1, 1, 1)],
      value: () => 25, text: () => "acts while Asleep" },
    { id: "crackBane", cat: "stat", game: "crackBane (Unity: Helena)", label: "Stat: allies do +% damage to a Cracked enemy", params: [P("amt", "% damage", 10, 1, 40)],
      value: (p) => pct(p.amt) * K.allyTurn * 2, text: (p) => `allies do +${p.amt}% damage to a Cracked enemy` },
    { id: "floodWard", cat: "stat", game: "floodWard (Unity: Nymara)", label: "Stat: while the Flood is 50+, allies take less damage", params: [P("amt", "% less damage", 10, 1, 40)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * 5 * 0.4, text: (p) => `while the Flood is 50+, allies take ${p.amt}% less damage` },
    { id: "packBite", cat: "stat", game: "packBite (Unity: Foamfang)", label: "Stat: its own Pack Strikes hit harder", params: [P("amt", "% Pack Strike damage", 20, 5, 100, 5)],
      value: (p) => pct(p.amt) * K.hit * K.packStrike * 1.2, text: (p) => `+${p.amt}% damage to its Pack Strikes` },
    { id: "titheBane", cat: "stat", game: "titheBane (Unity: Mortimer)", label: "Stat: allies do +% damage to a Tithed enemy", params: [P("amt", "% damage", 10, 1, 40)],
      value: (p) => pct(p.amt) * K.allyTurn * 1.8, text: (p) => `allies do +${p.amt}% damage to a Tithed enemy` },
    { id: "titheShare", cat: "stat", game: "titheShare (Unity: Obol)", label: "Stat: the side's Tithe collection is bigger", params: [P("amt", "% of the damage", 10, 1, 40)],
      value: (p) => healPP(pct(p.amt) * K.allyTurn * 5 * 0.45 / K.hpPerAtk) , text: (p) => `the collection is +${p.amt}% of the damage` },
    { id: "freezeWard", cat: "stat", game: "freezeWard (Unity: Tanner)", label: "Stat: the team can't be frozen", params: [P("amt", "on", 1, 1, 1)],
      value: () => 5, text: () => "the whole team can't be frozen" },
    { id: "skyGuard", cat: "stat", game: "skyGuard (Unity: Balmor)", label: "Stat: while an ally is Aloft, single hits aimed behind the front row land on it", params: [P("amt", "on", 1, 1, 1)],
      value: () => 6, text: () => "while an ally is Aloft, single hits aimed behind the front row land on it instead" },
    { id: "alsoLowest", cat: "stat", game: "alsoLowest (Unity: Tanner)", label: "Stat: a skill's one-ally effects also reach the lowest-HP ally",
      params: [P("slot", "skill 1–3", 1, 1, 3)],
      value: () => 0, // priced in rawKit: that skill's one-ally effects, again at the AoE decay
      text: (p) => `skill ${p.slot}'s one-ally effects also reach the lowest-HP ally` },
    { id: "defDownChance", cat: "stat", game: "defDownChance (Unity: Andrew)", label: "Stat: more chance on its skills' DEF-downs",
      params: [P("amt", "points more chance", 20, 5, 100, 5)],
      value: () => 0, // priced in rawKit: each skill DEF-down's value at the extra chance, × its usage, × the condition
      text: (p) => `+${p.amt}% chance on its skills' DEF-downs` },
    { id: "pressure", cat: "stat", game: "pressure (Unity: Tide)", label: "Stat: more max-HP damage to a frozen or DEF-down target",
      params: [P("amt", "% more", 50, 5, 200, 5)],
      value: () => 0, // priced in rawKit: the kit's max-HP damage × amt × how often a target is set up
      text: (p) => `+${p.amt}% max-HP damage to a frozen or DEF-down target` },
    { id: "hpLeech", cat: "stat", game: "hpLeech (Unity: Tide)", label: "Stat: heal a share of max-HP damage dealt",
      params: [P("amt", "% healed", 20, 5, 100, 5)],
      value: () => 0, // priced in rawKit: the kit's max-HP damage × amt, at the assist rate
      text: (p) => `heals ${p.amt}% of the max-HP damage it deals` },
    { id: "statHealTaken", cat: "stat", game: "healTakenAdd", label: "Stat: +healing received", params: [P("amt", "% more healing", 30, 1, 100)],
      value: (p) => pct(p.amt) * 30, text: (p) => `+${p.amt}% healing received` },

    // ---------------------------------------------------------- anything the library can't express yet
    { id: "signature", cat: "signature", label: "Signature (hand-priced)", params: [P("pp", "PP (hand-set)", 50, 0, 500, 5)],
      value: (p) => Number(p.pp), text: () => `signature effect (hand-priced: needs testing)` },
  ];
  const ATTR = Object.fromEntries(ATTRIBUTES.map((a) => [a.id, { source: "core", ...a }]));
  const CATEGORIES = { resource: "Resources", damage: "Damage", rider: "Damage riders", heal: "Healing & protection", buff: "Buffs", debuff: "Debuffs", combo: "Combos & amplifiers",
    control: "Hard control", tempo: "Tempo", board: "Board & bodies", stat: "Standing stats", signature: "Signature" };

  // ------------------------------------------------------------------ scoring
  // Things a "per counted thing" rider can count, with their typical number
  // on a full 7 v 7 board. `auto` ones are worked out from the effect itself.
  const COUNTS = {
    "extra-targets": { label: "Each target after the first", per: "extra target", auto: (e) => Math.max(0, ((TARGETS[e.target] || TARGETS.enemy).n || 1) - 1) },
    "target-debuffs": { label: "Debuffs on the target", per: "debuff on the target", typical: 1.5 },
    "target-dots": { label: "DoTs (burn, poison) on the target", per: "DoT on the target", typical: 1.5 },
    "target-cooldowns": { label: "Target's skills on cooldown", per: "target skill on cooldown", typical: 1.5 },
    "caster-buffs": { label: "Buffs on the caster", per: "buff on the caster", typical: 1.5 },
    "caster-debuffs": { label: "Debuffs on the caster", per: "debuff on the caster", typical: 1 },
    "charges": { label: "Charges it holds (mirrors, notes, stacks)", per: "charge held", typical: 3 },
    "deaths": { label: "Deaths this battle (both sides)", per: "death this battle", typical: 2 },
    "living-allies": { label: "Living allies (counting itself)", per: "living ally", typical: 5.5 },
    "raised-allies": { label: "Raised dead on its side", per: "raised body", typical: 0.8 },
    "enemy-corpses": { label: "Enemy corpses to raise on", per: "enemy corpse", typical: 1 },
    "living-enemies": { label: "Living enemies", per: "living enemy", typical: 5 },
    "burning-enemies": { label: "Burning enemies", per: "burning enemy", typical: 1.5 },
    "enemies-overboard": { label: "Enemies overboard", per: "enemy overboard", typical: 0.5 },
    "debuffed-enemies": { label: "Debuffed enemies", per: "debuffed enemy", typical: 2.5 },
    "slow-enemies": { label: "Enemies under 50% action bar", per: "enemy under 50% action bar", typical: 2.5 },
    "asleep-heroes": { label: "Heroes Asleep (both sides)", per: "hero Asleep", typical: 1.5 },
    "asleep-enemies": { label: "Enemies Asleep", per: "enemy Asleep", typical: 1 },
    "asleep-allies": { label: "Allies Asleep", per: "ally Asleep", typical: 0.8 },
    "target-cracks": { label: "Cracks on the target", per: "Crack on the target", typical: 2 },
    "cracked-enemies": { label: "Cracked enemies", per: "Cracked enemy", typical: 2 },
    "flood": { label: "The side's Flood, in tens", per: "10 Flood", typical: 4 },
    "tithed-enemies": { label: "Tithed enemies", per: "Tithed enemy", typical: 2 },
    "hexed-enemies": { label: "Hexed enemies", per: "Hexed enemy", typical: 2 },
    "rekindled-allies": { label: "Rekindled allies", per: "Rekindled ally", typical: 1 },
    "momentum": { label: "Momentum", per: "Momentum", typical: 2.5 },
    "target-debuff-kinds": { label: "Kinds of debuff on the target", per: "kind of debuff on the target", typical: 2 },
    "withered-enemies": { label: "Withered enemies", per: "Withered enemy", typical: 1.5 },
    "full-allies": { label: "Allies at full HP", per: "ally at full HP", typical: 3 },
    "shielded-allies": { label: "Shielded allies", per: "shielded ally", typical: 2.5 },
    "eggs": { label: "Allies carrying Sun Eggs", per: "ally carrying an egg", typical: 1.5 },
    "scorched-enemies": { label: "Scorched enemies", per: "Scorched enemy", typical: 1.5 },
    "aloft-allies": { label: "Aloft allies", per: "Aloft ally", typical: 1 },
    "out-of-place-enemies": { label: "Enemies out of place", per: "enemy out of place", typical: 1.5 },
    "hunger": { label: "Its own Hunger", per: "Hunger", typical: 2.5 },
    "bleeding-enemies": { label: "Bleeding enemies", per: "Bleeding enemy", typical: 1.5 },
    "target-burns": { label: "Burns on the target", per: "burn on the target", typical: 1.5 },
    "custom": { label: "Something else (set the count)", per: "counted thing", typical: 2 },
  };
  // What a "per counted thing" rider adds, as PP per 1% (one target).
  const SCALES = {
    atk: { def: 10, label: "Damage (% ATK)", adds: "ATK damage", unit: () => K.hit / 100 },
    def: { def: 10, label: "Damage (% DEF)", adds: "DEF damage", unit: () => (K.hit / 100) * K.defPerAtk },
    hp: { def: 2, label: "Damage (% caster max HP)", adds: "max-HP damage", unit: () => (K.hit / 100) * K.hpPerAtk },
    targetHp: { def: 1, label: "Damage (% target max HP)", adds: "of the target's max HP as damage", unit: () => tgtHp(1) },
    heal: { def: 3, label: "Heal (% max HP)", adds: "max HP healed", unit: () => healPP(1), heal: true },
    healAtk: { def: 10, label: "Heal (% ATK)", adds: "ATK healed", unit: () => atkHeal(1), heal: true },
    shield: { def: 3, label: "Shield (% max HP)", adds: "max HP shield", unit: () => healPP(1) * K.shieldDecay, heal: true },
    meter: { def: 5, label: "Action bar (% of a turn)", adds: "action bar", unit: () => (K.allyTurn * K.tempoCap) / 100 },
  };
  function paramsOf(attr, given) {
    const p = {};
    for (const d of attr.params) p[d.k] = given && given[d.k] !== undefined && given[d.k] !== "" ? Number(given[d.k]) : d.def;
    return p;
  }

  // One effect → { pp, parts } (pp before usage share / trigger rate).
  // A kit's own resources (mirrors, notes, stacks…): `kit.resources` is a list
  // of { id, name, max, gain, loss }, gained and lost per turn of the hero's.
  // A rider can count one ("res:<id>"); its count is the average held.
  const resHeld = (r) => avgCharges({ max: Number(r.max) || 0, gain: Number(r.gain) || 0, loss: Number(r.loss) || 0 });
  const resPer = (r) => `${String(r.name || "charge").trim().toLowerCase() || "charge"} held`;

  // ctx: { resources } from the kit the effect is part of.
  function scoreEffect(e, ctx) {
    const attr = ATTR[e.attr];
    if (!attr) return { pp: 0, error: `unknown attribute ${e.attr}` };
    const p = paramsOf(attr, e.params);
    if (attr.counts) {
      const res = String(e.count || "").startsWith("res:") && ((ctx && ctx.resources) || []).find((r) => "res:" + r.id === e.count);
      const c = res ? { per: resPer(res), auto: () => resHeld(res) } : COUNTS[e.count] || COUNTS.custom;
      p.what = c.per;
      if (c.auto) p.count = c.auto(e);
      const sc = SCALES[e.scale] || SCALES.atk;
      p.unit = sc.unit(); p.adds = sc.adds;
    }
    if (attr.resource) {
      const r = ((ctx && ctx.resources) || []).find((x) => x.id === e.res);
      if (r) { const nm = String(r.name || "charge").trim().toLowerCase() || "charge"; p.resName = Number(p.amt) === 1 ? nm : nm.endsWith("s") ? nm : nm + "s"; }
    }
    const base = attr.value(p);
    const tgt = TARGETS[e.target] || TARGETS[attr.cat === "damage" || attr.cat === "debuff" || attr.cat === "control" ? "enemy" : "self"];
    let w = tgt.w();
    if ((attr.multiOverheal || (attr.counts && (SCALES[e.scale] || {}).heal)) && tgt.n > 1) w *= K.overheal;
    const cdef = condOf(e.condition) || CONDITIONS.always;
    const cond = cdef.up, event = cdef.event ? TRIGGERS[cdef.event].rate : undefined;
    const chance = attr.chance ? (e.chance === undefined || e.chance === "" ? 100 : Number(e.chance)) / 100 * K.accuracy : 1;
    if (e.locked) return { pp: 0, base, w, cond, chance, event, plain: attr.text(p), text: `${attr.text(p)} (unlocks at level ${e.locked})`, cat: attr.cat, locked: e.locked };
    const pp = base * w * cond * chance;
    return { pp, base, w, cond, chance, event, plain: attr.text(p), text: attr.text(p) + (event !== undefined ? ` · on its own when ${cdef.label.toLowerCase()} (×${n1(event)} a turn)` : ""), cat: attr.cat };
  }

  function scoreSkill(skill, ctx) {
    const effects = (skill && skill.effects) || [];
    const scored = effects.map((e) => scoreEffect(e, ctx));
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

  // ------------------------------------------------------------------ skill levels
  // The web game's ladder rules, kept:
  //   - Skill 1 has 5 rungs (levels 1–6), skill 2 has 6 (1–7), skill 3 has 7
  //     (1–8). Passives and positionals don't level.
  //   - Skills 2 and 3 open one turn slower; their last two rungs are −1
  //     cooldown each (floor 1).
  //   - A chance opens at 50% and reaches 100% at max.
  //   - The game grows damage a flat 10 points a rung on ATK/DEF and 5 on a
  //     health pool. That doubles a 20% heal by max level while a 100% hit
  //     grows ×1.5, so the standard ladder here grows every number by the same
  //     share of its level-1 value a rung. That share is solved per star level
  //     so the yardstick kit reaches exactly K.maxGoal × its level-1 Power.
  // A skill's `levels` is its list of rungs; each rung is a list of changes:
  //   { e: <effect index>, k: <param>, add: <n> }   grow a number
  //   { e: <effect index>, chance: <n> }           raise the chance to land
  //   { cooldown: -1 }                             shorten the cooldown
  //   { addEffect: { attr, params, target, ... } } a new effect from that level on
  // An effect can also carry `from: <level>`: it is part of the skill but
  // does nothing until that level (the simplest way to unlock something).
  // A skill without `levels` gets the standard ladder (autoLadder).
  const RUNGS = { s1: 5, s2: 6, s3: 7 };
  const chanceOf = (e) => (e.chance === undefined || e.chance === "" ? 100 : Number(e.chance));
  function stdStep(attr) {
    const d = attr.params[0];
    if (!d || attr.cat === "rider" || attr.cat === "stat" || attr.cat === "signature") return 0;
    if (/^% (ATK|DEF)\b|^% base/.test(d.label)) return 10;
    if (/per turn|per stack|per DoT/.test(d.label)) return 1;
    if (/^%/.test(d.label)) return 5;
    return 0;
  }
  // Which numbers grow: an attribute's `ladder` keys, else its first parameter.
  const ladderOf = (a) => a.ladder || (stdStep(a) ? [a.params[0].k] : []);
  const roundStep = (x) => (Math.abs(x) >= 10 ? Math.round(x) : Math.round(x * 2) / 2) || (x > 0 ? 0.5 : 0);
  function autoLadder(skill, slot, f = 0.1) {
    const n = RUNGS[slot] || 0, cd = slot === "s1" ? 0 : 2, grow = n - cd;
    const effs = (skill && skill.effects) || [];
    const rungs = [];
    for (let i = 0; i < grow; i++) {
      const ch = [];
      effs.forEach((e, j) => {
        const a = ATTR[e.attr];
        if (!a) return;
        for (const k of ladderOf(a)) {
          const d = a.params.find((x) => x.k === k);
          const base = e.params && e.params[k] !== undefined && e.params[k] !== "" ? Number(e.params[k]) : d ? d.def : 0;
          if (base > 0) ch.push({ e: j, k, add: roundStep(base * f) });
        }
        if (a.chance && chanceOf(e) < 100) ch.push({ e: j, chance: (100 - chanceOf(e)) / grow });
      });
      rungs.push(ch);
    }
    for (let i = 0; i < cd; i++) rungs.push([{ cooldown: -1 }]);
    return rungs;
  }
  function skillAt(skill, slot, level, f) {
    if (!skill) return { skill, rungs: [], applied: 0 };
    const rungs = Array.isArray(skill.levels) ? skill.levels : autoLadder(skill, slot, f);
    const n = level === "max" ? rungs.length : Math.max(0, Math.min(rungs.length, Number(level) - 1));
    const out = { ...skill, cooldown: Number(skill.cooldown) || 0, effects: (skill.effects || []).map((e) => ({ ...e, params: { ...(e.params || {}) } })) };
    for (const r of rungs.slice(0, n)) for (const c of r) {
      if (c.cooldown) { out.cooldown = Math.max(1, out.cooldown + Number(c.cooldown)); continue; }
      if (c.addEffect) { out.effects.push({ ...c.addEffect, params: { ...(c.addEffect.params || {}) } }); continue; }
      const e = out.effects[c.e];
      if (!e) continue;
      if (c.chance) e.chance = Math.min(100, chanceOf(e) + Number(c.chance));
      if (c.k) {
        const d = ATTR[e.attr] && ATTR[e.attr].params.find((x) => x.k === c.k);
        const cur = e.params[c.k] !== undefined && e.params[c.k] !== "" ? Number(e.params[c.k]) : d ? d.def : 0;
        e.params[c.k] = Math.round((cur + Number(c.add)) * 100) / 100;
      }
    }
    const lv = n + 1;
    for (const e of out.effects) { const f = Number(e.from) || 1; if (f > lv) e.locked = f; else delete e.locked; }
    return { skill: out, rungs, applied: n };
  }
  function kitAt(kit, level, f) {
    const step = f === undefined ? rungShare(kit.stars) : f;
    const skills = {};
    for (const [s, sk] of Object.entries(kit.skills || {})) skills[s] = skillAt(sk, s, level, step).skill;
    return { ...kit, skills };
  }

  // The whole kit → per-turn PP and its parts (unnormalized).
  // Where a positional works. A kit's `home` is the hero's own row (from its
  // class); a positional placed elsewhere is in position less often.
  const POSITIONS = { front: "Front row", center: "Center", back: "Back row" };
  // A positional is named for its role, which also sets where it works.
  const ROLES = {
    "front-tank": { label: "Front Row Tank", position: "front", cls: "frontline tank" },
    "front-damage": { label: "Front Row Damage", position: "front", cls: "frontline attack" },
    "front-support": { label: "Front Row Support", position: "front", cls: "frontline support" },
    "center-damage": { label: "Center Damage", position: "center", cls: "center attack" },
    "center-support": { label: "Center Support", position: "center", cls: "center support" },
    "back-damage": { label: "Back Row Damage", position: "back", cls: "backline attack" },
    "back-support": { label: "Back Row Support", position: "back", cls: "backline support" },
  };
  // Default positional icons that ship with the site (ahsvault/roles/<role>.png).
  // A role without one borrows from any hero of that role who has uploaded one.
  const ROLE_ICONS = { "front-support": "roles/front-support.png", "front-damage": "roles/front-damage.png",
    "center-damage": "roles/center-damage.png", "center-support": "roles/center-support.png", "back-damage": "roles/back-damage.png",
    "back-support": "roles/back-support.png" };
  const rowOfClass = (cls) => { const c = String(cls || "").toLowerCase(); return c.startsWith("front") ? "front" : c.startsWith("center") ? "center" : c.startsWith("back") ? "back" : ""; };
  const roleOfClass = (cls) => (Object.entries(ROLES).find(([, r]) => r.cls === String(cls || "").toLowerCase()) || [""])[0];
  const positionOf = (pos) => (pos && ROLES[pos.role] ? ROLES[pos.role].position : pos && pos.position) || "";
  function occupancyOf(kit) {
    const pos = positionOf(kit.positional);
    if (!POSITIONS[pos]) return 0; // no position picked: it doesn't count yet
    return kit.home && POSITIONS[kit.home] && kit.home !== pos ? K.offRow : K.occupancy;
  }
  // How often each part fires per turn of the hero's.
  const trig = (part) => TRIGGERS[(part && part.trigger) || "always-on"] || TRIGGERS["always-on"];
  function partRates(kit) {
    const stars = Number(kit.stars) || 3;
    const slots = SLOTS_BY_STARS[stars] || SLOTS_BY_STARS[3];
    const cds = Object.fromEntries(slots.map((s) => [s, s === "s1" ? 0 : Number((kit.skills && kit.skills[s] && kit.skills[s].cooldown) || 0)]));
    const shares = usageShares(slots, cds);
    return { stars, slots, cds, shares, pRate: trig(kit.passive).rate, qRate: trig(kit.positional).rate * occupancyOf(kit), occ: occupancyOf(kit) };
  }
  // The kit's resources with every gain/lose effect folded in: `gain` and
  // `loss` become the typed-in base plus each effect's amount × how often its
  // part fires × its condition. `fromEffects` keeps the folded-in part.
  function resourcesOf(kit, rates) {
    const list = (kit.resources || []).map((r) => ({ ...r, base: { gain: Number(r.gain) || 0, loss: Number(r.loss) || 0 }, fromEffects: { gain: 0, loss: 0 } }));
    if (!list.length) return list;
    const rt = rates || partRates(kit);
    const parts = [...rt.slots.map((s) => [kit.skills && kit.skills[s], rt.shares[s], 0]), [kit.passive, rt.pRate, 1], [kit.positional, rt.qRate, rt.occ]];
    for (const [part, rate, evOcc] of parts) for (const e of (part && part.effects) || []) {
      const a = ATTR[e.attr];
      if (!a || !a.resource || e.locked) continue;
      const r = list.find((x) => x.id === e.res);
      if (!r) continue;
      const amt = Number(paramsOf(a, e.params).amt) || 0;
      const c = condOf(e.condition) || CONDITIONS.always;
      // An event fires at its own rate (passives and positionals only).
      r.fromEffects[a.resource] += amt * (c.event ? TRIGGERS[c.event].rate * evOcc : rate * c.up);
    }
    for (const r of list) { r.gain = r.base.gain + r.fromEffects.gain; r.loss = r.base.loss + r.fromEffects.loss; }
    return list;
  }
  // A kit's resources at a level (usage shares and unlocks change with level).
  const resourcesAt = (kit, level) => resourcesOf(kitAt(kit, level));

  function rawKit(kit) {
    const rt = partRates(kit);
    const { stars, slots, cds, shares } = rt;
    const ctx = { resources: resourcesOf(kit, rt) };
    const skills = {};
    let active = 0, control = 0;
    for (const s of slots) {
      const sc = scoreSkill(kit.skills && kit.skills[s], ctx);
      sc.pp = sc.effects.reduce((n, x) => n + (x.event !== undefined ? 0 : x.pp), 0); // events are for passives and positionals
      skills[s] = { ...sc, share: shares[s], perTurn: sc.pp * shares[s], cooldown: cds[s] };
      active += sc.pp * shares[s];
      control += sc.effects.filter((x) => x.cat === "control").reduce((n, x) => n + x.pp, 0) * shares[s];
    }
    const passive = scoreSkill(kit.passive, ctx), pRate = rt.pRate;
    const positional = scoreSkill(kit.positional, ctx), qRate = rt.qRate;
    // alsoLowest: the named skill's one-ally effects reach a second ally, worth them again at the AoE decay, per turn.
    for (const [part, sc] of [[kit.passive, passive], [kit.positional, positional]]) ((part && part.effects) || []).forEach((e, i) => {
      if (e.attr !== "alsoLowest" || e.locked || !sc.effects[i]) return;
      const s = "s" + Math.round(Number((e.params || {}).slot) || 1), sk = kit.skills && kit.skills[s], sks = skills[s];
      if (!sk || !sks) return;
      const ally = (sk.effects || []).reduce((n, ef, j) => n + (ef.target === "ally" && sks.effects[j] ? sks.effects[j].pp : 0), 0);
      sc.effects[i].pp = ally * sks.share * K.aoeDecay;
    });
    // pressure and hpLeech: priced off the kit's max-HP damage per turn (damageTargetHp across its skills).
    const hpDmg = slots.reduce((n, s) => { const sk = kit.skills && kit.skills[s], sks = skills[s]; if (!sk || !sks) return n;
      return n + (sk.effects || []).reduce((m, ef, j) => m + (ef.attr === "damageTargetHp" && !ef.locked && sks.effects[j] ? sks.effects[j].pp : 0), 0) * sks.share; }, 0);
    for (const [part, sc] of [[kit.passive, passive], [kit.positional, positional]]) ((part && part.effects) || []).forEach((e, i) => {
      if (e.locked || !sc.effects[i]) return;
      const amt = pct(Number((e.params || {}).amt) || 0);
      if (e.attr === "pressure") sc.effects[i].pp = hpDmg * amt * K.setupOdds;
      if (e.attr === "hpLeech") sc.effects[i].pp = hpDmg * amt * K.assist;
    });
    // defDownChance: every skill DEF-down gains the extra chance (to 100%), × the skill's usage, × the part's condition.
    for (const [part, sc] of [[kit.passive, passive], [kit.positional, positional]]) ((part && part.effects) || []).forEach((e, i) => {
      if (e.attr !== "defDownChance" || e.locked || !sc.effects[i]) return;
      const add = Number((e.params || {}).amt) || 0, up = (condOf(e.condition) || CONDITIONS.always).up;
      sc.effects[i].pp = slots.reduce((n, s) => { const sk = kit.skills && kit.skills[s], sks = skills[s]; if (!sk || !sks) return n;
        return n + (sk.effects || []).reduce((m, ef, j) => { const ch = chanceOf(ef);
          if (ef.attr !== "debuffDef" || ef.locked || !sks.effects[j] || ch <= 0) return m;
          return m + sks.effects[j].pp * (Math.min(100, ch + add) - ch) / ch; }, 0) * sks.share; }, 0) * up;
    });
    // Per turn: each effect at the part's rate, or at its own event's rate.
    const perTurnOf = (sc, rate, occ) => sc.effects.reduce((n, x) => n + x.pp * (x.event !== undefined ? x.event * occ : rate), 0);
    const pPT = perTurnOf(passive, pRate, 1), qPT = perTurnOf(positional, qRate, rt.occ);
    return { stars, slots, shares, skills, active, control, passive: { ...passive, rate: pRate, perTurn: pPT },
      positional: { ...positional, rate: qRate, perTurn: qPT }, perTurn: active + pPT + qPT };
  }

  // The yardstick: an ordinary 3★ kit. Power 100 = this kit at level 1. Its
  // standard ladders set how much every kit should grow by max level.
  const YARDSTICK = {
    name: "Yardstick 3★ (ordinary)", stars: 3,
    skills: {
      s1: { name: "Strike", cooldown: 0, effects: [{ attr: "damage", params: { mult: 100 }, target: "enemy" }] },
      s2: { name: "Sweep", cooldown: 4, effects: [{ attr: "damage", params: { mult: 70 }, target: "front-enemies" }] },
      s3: { name: "Finisher", cooldown: 6, effects: [{ attr: "damage", params: { mult: 220 }, target: "enemy" },
        { attr: "debuffDef", params: { amt: 25, turns: 2 }, target: "enemy", chance: 50 }] },
    },
    passive: { name: "Steady", trigger: "always-on", effects: [{ attr: "statAtk", params: { amt: 8 }, target: "self" }] },
    positional: { name: "Front Row Tank", role: "front-tank", position: "front", effects: [{ attr: "statDef", params: { amt: 10 }, target: "self" }] },
  };
  const yardstickPT = () => rawKit(YARDSTICK).perTurn;
  // The standard rung, as a share of each number's level-1 value, that makes
  // the yardstick (fielding the skills this star level gets) reach exactly
  // K.maxGoal × its level-1 Power. Found by bisection; cached per star level.
  const shareCache = {};
  function rungShare(stars = 3) {
    const st = Number(stars) || 3;
    if (shareCache[st] === undefined) {
      const y = { ...YARDSTICK, stars: st }, base = rawKit(y).perTurn;
      let lo = 0, hi = 2;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (rawKit(kitAt(y, "max", mid)).perTurn / base < K.maxGoal) lo = mid; else hi = mid;
      }
      shareCache[st] = (lo + hi) / 2;
    }
    return shareCache[st];
  }
  const levelGain = () => K.maxGoal;

  function scoreAt(kit, level) {
    const lk = kitAt(kit, level);
    const r = rawKit(lk);
    const unit = yardstickPT();
    const power = (r.perTurn / unit) * 100;
    const target = 100 * (SHELF[r.stars] || 1) * (level === "max" ? levelGain(r.stars) : 1);
    const lo = target * (1 - K.band), hi = target * (1 + K.band);
    const verdict = power < lo ? "under" : power > hi ? "over" : "in band";
    const pp = (x) => (x / unit) * 100; // PP per turn → Power points
    return {
      level, stars: r.stars, slots: r.slots, power, target, lo, hi, verdict, control: r.active > 0 ? r.control / r.active : 0, kit: lk,
      parts: {
        skills: Object.fromEntries(r.slots.map((s) => [s, { cast: r.skills[s].pp, share: r.skills[s].share, cooldown: r.skills[s].cooldown, power: pp(r.skills[s].perTurn), effects: r.skills[s].effects }])),
        passive: { cast: r.passive.pp, rate: r.passive.rate, power: pp(r.passive.perTurn), effects: r.passive.effects },
        positional: { cast: r.positional.pp, rate: r.positional.rate, power: pp(r.positional.perTurn), effects: r.positional.effects },
      },
    };
  }

  // Score a kit at level 1 and at max level; each is held to its own band.
  function scoreKit(kit) {
    const min = scoreAt(kit, 1), max = scoreAt(kit, "max");
    const warnings = [];
    const pct0 = (x) => Math.round(x * 100);
    for (const s of min.slots) {
      const sk = kit.skills && kit.skills[s];
      const cd = min.parts.skills[s].cooldown, rule = COOLDOWN[s];
      const S = s.toUpperCase();
      if (!sk || !(sk.effects || []).length) { warnings.push(`${S} has no effects yet`); continue; }
      if (s !== "s1" && (cd < rule.min || cd > rule.max)) warnings.push(`${S} cooldown ${cd} at level 1 is outside the ${rule.label} range`);
      const lad = skillAt(sk, s, "max", rungShare(min.stars));
      if (Array.isArray(sk.levels)) {
        if (lad.rungs.length !== RUNGS[s]) warnings.push(`${S} has ${lad.rungs.length} rungs; the standard is ${RUNGS[s]}`);
        if (s !== "s1") {
          const tail = lad.rungs.slice(-2);
          if (tail.length < 2 || tail.some((r) => !(r.length === 1 && Number(r[0].cooldown) === -1))) warnings.push(`${S}'s last two rungs should each be −1 cooldown`);
        }
        lad.rungs.forEach((r, i) => { if (!r.length && !(sk.effects || []).some((e) => Number(e.from) === i + 2)) warnings.push(`${S} level ${i + 2} changes nothing`); });
      }
      (sk.effects || []).forEach((e, j) => {
        const a = ATTR[e.attr];
        if ((CONDITIONS[e.condition] || {}).event) warnings.push(`${S} effect ${j + 1}: "${CONDITIONS[e.condition].label}" is for passives and positionals; on a skill it counts for nothing`);
        if (Number(e.from) > lad.rungs.length + 1) warnings.push(`${S} effect ${j + 1} unlocks at level ${e.from}, past its last level (${lad.rungs.length + 1})`);
        if (!a || !a.chance) return;
        const open = chanceOf(e), end = chanceOf(lad.skill.effects[j]);
        const name = a.label.replace(/^\w+: /, "");
        if (open > 50) warnings.push(`${S} ${name} opens at ${open}% to land; the rule is 50%`);
        if (end < 100) warnings.push(`${S} ${name} reaches ${Math.round(end)}% at max, not 100%`);
      });
    }
    const pos = positionOf(kit.positional), role = kit.positional && ROLES[kit.positional.role];
    if (!role) warnings.push(`Pick the positional's role (Front Row Tank, Center Support…)${POSITIONS[pos] ? "" : ": it isn't scored until then"}`);
    if (POSITIONS[pos] && kit.home && POSITIONS[kit.home] && kit.home !== pos) warnings.push(`The positional works in the ${POSITIONS[pos].toLowerCase()}, but this hero's class puts it in the ${POSITIONS[kit.home].toLowerCase()}: counted at ${Math.round(K.offRow * 100)}%`);
    else if (role && kit.homeRole && ROLES[kit.homeRole] && kit.homeRole !== kit.positional.role) warnings.push(`The positional is ${role.label}, but this hero's class is ${ROLES[kit.homeRole].cls}`);
    for (const s of ["s2", "s3"]) if (!min.slots.includes(s) && kit.skills && kit.skills[s] && (kit.skills[s].effects || []).length) warnings.push(`${min.stars}★ heroes don't field ${s.toUpperCase()}: it isn't scored`);
    for (const [lv, r] of [["level 1", min], ["max level", max]]) {
      if (r.control > K.controlCap) warnings.push(`Hard control is ${pct0(r.control)}% of active value at ${lv} (cap ${pct0(K.controlCap)}%)`);
    }
    const growth = max.power / min.power, G = levelGain(min.stars);
    if (Math.abs(growth / G - 1) > 0.1) warnings.push(`Grows ×${n1(growth)} from level 1 to max; the yardstick grows ×${n1(G)}`);
    const sig = [...min.slots.map((s) => min.parts.skills[s]), min.parts.passive, min.parts.positional].some((x) => x.effects.some((e) => e.cat === "signature"));
    if (sig) warnings.push("Contains a hand-priced signature effect: its weight needs testing in play");
    return { version: VERSION, ...min, max, growth, levelGain: G, warnings };
  }

  // ------------------------------------------------------------------ for players
  // A kit as a player would read it in the Compendium, at a level.
  const cap1 = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
  function effectLine(e, ctx) {
    const a = ATTR[e.attr];
    if (!a) return "";
    const sc = scoreEffect({ ...e, locked: undefined }, ctx);
    const c = condOf(e.condition) || CONDITIONS.always;
    const t = TARGETS[e.target];
    const who = !t || a.resource ? "" : t.side === "ally" && t.n === 1 && e.target === "self" ? " (self)" : ` (${t.label.toLowerCase()})`;
    const chance = a.chance ? ` · ${Math.round(chanceOf(e))}% chance` : "";
    let line = `${cap1(sc.plain)}${who}${chance}`;
    if (c.event) line = `When ${c.label.charAt(0).toLowerCase() + c.label.slice(1)}: ${sc.plain}${who}${chance}`;
    else if (e.condition && e.condition !== "always") line += ` · if ${c.label.charAt(0).toLowerCase() + c.label.slice(1)}`;
    return e.locked ? `Unlocks at level ${e.locked}: ${line}` : line;
  }
  function describeKit(kit, level = 1) {
    const lk = kitAt(kit, level), rt = partRates(lk), ctx = { resources: resourcesOf(lk, rt) };
    const parts = rt.slots.map((s, i) => {
      const sk = (lk.skills && lk.skills[s]) || {};
      const top = skillAt(kit.skills && kit.skills[s], s, "max").applied + 1;
      return { key: s, kind: `Skill ${i + 1}`, name: sk.name || "", cooldown: s === "s1" ? 0 : sk.cooldown, level: level === "max" ? top : Math.min(Number(level) || 1, top), top,
        lines: (sk.effects || []).map((e) => effectLine(e, ctx)).filter(Boolean) };
    });
    const pa = kit.passive || {}, po = kit.positional || {};
    parts.push({ key: "passive", kind: "Passive", name: pa.name || "", trigger: (TRIGGERS[pa.trigger] || TRIGGERS["always-on"]).label, lines: (pa.effects || []).map((e) => effectLine(e, ctx)).filter(Boolean) });
    parts.push({ key: "positional", kind: "Positional", name: ROLES[po.role] ? ROLES[po.role].label : po.name || "", position: positionOf(po), trigger: (TRIGGERS[po.trigger] || TRIGGERS["always-on"]).label,
      lines: (po.effects || []).map((e) => effectLine(e, ctx)).filter(Boolean) });
    return { stars: rt.stars, parts, resources: ctx.resources.map((r) => ({ name: r.name, max: r.max, held: resHeld(r) })) };
  }
  // Balanced: in band at level 1 and at max level, by the current rubric.
  function balanceOf(kit) {
    const s = scoreKit(kit);
    return { power: s.power, target: s.target, verdict: s.verdict, maxPower: s.max.power, maxTarget: s.max.target, maxVerdict: s.max.verdict,
      balanced: s.verdict === "in band" && s.max.verdict === "in band", warnings: s.warnings };
  }

  // Example kits for the rubric page (not heroes): one per kind of check.
  const EXAMPLES = [
    YARDSTICK,
    { name: "1★ starter", stars: 1,
      skills: { s1: { name: "Jab", cooldown: 0, effects: [{ attr: "damage", params: { mult: 85 }, target: "enemy" }] } },
      passive: { name: "Scrappy", trigger: "always-on", effects: [{ attr: "statAtk", params: { amt: 15 }, target: "self", condition: "caster-low" }] },
      positional: { name: "Front Row Tank", role: "front-tank", position: "front", effects: [{ attr: "statDef", params: { amt: 8 }, target: "self" }] } },
    { name: "4★ healer", stars: 4,
      skills: {
        s1: { name: "Mend", cooldown: 0, effects: [{ attr: "heal", params: { pct: 18 }, target: "lowest-ally" }, { attr: "damage", params: { mult: 30 }, target: "enemy" }] },
        s2: { name: "Wellspring", cooldown: 4, effects: [{ attr: "hot", params: { pct: 6, turns: 2 }, target: "all-allies" }] },
        s3: { name: "Absolution", cooldown: 6, effects: [{ attr: "heal", params: { pct: 20 }, target: "all-allies" }, { attr: "cleanse", params: { count: 1 }, target: "all-allies" }] },
      },
      passive: { name: "Devotion", trigger: "turn-start", effects: [{ attr: "shield", params: { pct: 3 }, target: "lowest-ally" }] },
      positional: { name: "Back Row Support", role: "back-support", position: "back", effects: [{ attr: "statDef", params: { amt: 10 }, target: "self" }] } },
    { name: "5★ glass cannon (too strong)", stars: 5,
      skills: {
        s1: { name: "Rend", cooldown: 0, effects: [{ attr: "damage", params: { mult: 160 }, target: "enemy" }] },
        s2: { name: "Cleave", cooldown: 3, effects: [{ attr: "damage", params: { mult: 140 }, target: "enemy-row" }] },
        s3: { name: "Execution", cooldown: 5, effects: [{ attr: "damage", params: { mult: 450 }, target: "enemy" }, { attr: "stun", params: { turns: 1 }, target: "enemy", chance: 50 }] },
      },
      passive: { name: "Bloodlust", trigger: "always-on", effects: [{ attr: "statAtk", params: { amt: 25 }, target: "self" }] },
      positional: { name: "Front Row Damage", role: "front-damage", position: "front", effects: [{ attr: "statAtk", params: { amt: 15 }, target: "self" }] } },
    // A real kit from the web game, rebuilt from generic pieces with its own
    // ladders: Aniani's mirrors (6 max, start full; −1 per hit taken, +1 a turn
    // on the front hex, +2 from S3) feed every hit she makes, and each hit she
    // takes reflects 25% back while a mirror is left.
    { name: "Aniani (web game kit, 5★)", stars: 5,
      skills: {
        s1: { name: "Shard", cooldown: 0, effects: [{ attr: "counterDamage", params: { mult: 60, per: 30, max: 6, gain: 1.4, loss: 1.2, scale: 75 }, target: "enemy" }],
          levels: Array.from({ length: 5 }, () => [{ e: 0, k: "mult", add: 10 }, { e: 0, k: "per", add: 5 }]) },
        s2: { name: "Glass Row", cooldown: 4, effects: [{ attr: "counterDamage", params: { mult: 40, per: 20, max: 6, gain: 1.4, loss: 1.2, scale: 75 }, target: "enemy-row" }],
          levels: [...Array.from({ length: 4 }, () => [{ e: 0, k: "mult", add: 10 }, { e: 0, k: "per", add: 5 }]), [{ cooldown: -1 }], [{ cooldown: -1 }]] },
        s3: { name: "Hall of Mirrors", cooldown: 6, effects: [{ attr: "counterDamage", params: { mult: 70, per: 40, max: 6, gain: 1.4, loss: 1.2, scale: 75 }, target: "enemy" }],
          levels: [...Array.from({ length: 5 }, () => [{ e: 0, k: "mult", add: 10 }, { e: 0, k: "per", add: 5 }]), [{ cooldown: -1 }], [{ cooldown: -1 }]] },
      },
      passive: { name: "Mirrors", trigger: "when-hit", effects: [{ attr: "reflect", params: { share: 25, charges: 1 }, target: "self" }] },
      positional: { name: "Front Row Damage", role: "front-damage", position: "front", effects: [] } },
    // Toll's passive and positional: both fire on every hit he survives.
    { name: "Toll's passive and positional (on a plain 5★ kit)", stars: 5,
      skills: YARDSTICK.skills,
      passive: { name: "Toll the bell", trigger: "when-hit", effects: [{ attr: "damageDef", params: { mult: 10 }, target: "all-enemies" }] },
      positional: { name: "Front Row Tank", role: "front-tank", position: "front", trigger: "when-hit", effects: [{ attr: "healDef", params: { pct: 5 }, target: "all-allies" }] } },
  ];

  window.Rubric = { VERSION, K, SHELF, SLOTS_BY_STARS, COOLDOWN, TARGETS, CONDITIONS, TRIGGERS, COUNTS, SCALES, resHeld, resourcesAt, POSITIONS, ROLES, ROLE_ICONS, rowOfClass, roleOfClass, positionOf, describeKit, balanceOf, ATTRIBUTES: Object.values(ATTR), ATTR, CATEGORIES,
    scoreEffect, scoreSkill, usageShares, scoreKit, scoreAt, rawKit, kitAt, skillAt, autoLadder, RUNGS, levelGain, rungShare, YARDSTICK, EXAMPLES, yardstickPT };
})();
