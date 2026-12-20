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

  const VERSION = "2026-12-20.54";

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
    rekindleRise: 0.35,  // how often a Rekindle is spent on a lethal blow before it runs out (Phoenixcourt)
    hexLands: 1.0,       // other debuffs landing on a Hexed enemy per turn, each a bite (Nightbane)
    hexHaunt: 0.2,       // the share of a hex that lives again by haunting the next enemy
    curseTurnPP: 7,      // one more turn on every debuff a hero lands (Vex)
    raiseOdds: 0.6,      // how often a raise finds an enemy corpse (Hollowbone); none in boss fights
    sleepHold: 0.6,      // a sleep is worth this share of a stun: any direct hit ends it early
    dozeCost: 0.5,       // a turn the hero sleeps through itself, as a share of a turn (it's often woken early, and Darksleep pays for it)     // the share of an oilJump's rolls that find an Oilslicked enemy to jump to (Firetroupe oils a lot)
    lustrePP: 6,         // one Lustre stack (Gildsanctum): 6% of a hit back, over the ~2.5 hits it lasts, cut by DEF
    lustreTypical: 2.5,  // the Lustre a hero typically holds when it spends it
    shedPP: 8,           // one Shedding stack held (Fireshed): 20% a hit to strike back with its first-skill hit, less 2% DEF, over ~3 turns
    moltPP: 25,          // one Shedding stack cleansed: Fresh Scales (+15% ATK, +10% speed, 2 turns) and a 4% max HP heal, some wasted
    shedTypical: 3,      // the Shedding a hero typically holds when it molts
    shedWorth: 0.3,      // what Fireshed's pieces are worth in play, as a share of the above (the round robin: strikes back and molts come less often than they read)
    luckPP: 8,           // one Luck held (Diceroll): +8% crit chance, dodge and effect chance until it is spent on a low roll
    jinxPP: 6,           // one Jinx on an enemy: -8% crit chance, dodge, effect chance and resistance for 3 turns (dodge is often 0 already)
    luckTypical: 2.5,    // the Luck a hero typically holds when it spends it
    jinxTypical: 2,      // the Jinx typically on one enemy
    dieAvg: 3.6,         // an average die roll, a little over 3.5 for the Luck that pushes low ones up
    diceWorth: 0.3,      // what Diceroll's pieces are worth in play, as a share of the above (the sim of 2026-12-17: at 1 the kits came out too small)
    drownDef: 0.8,       // Drown (Sewercourt): 1% of the TARGET's DEF, ignoring DEF, in % of a caster's ordinary hit (a target's DEF is about 100 where an ATK is 130 to 190 and a hit loses a quarter to DEF)
    drownCount: 3,       // the buffs and debuffs a Drown typically counts, itself included
    decorTypical: 2.5,   // the buffs and debuffs typically on an enemy the court hits
    drownOdds: 0.6,      // how often a payoff finds its target Drowning
    drownWorth: 0.4,      // what Sewercourt's pieces are worth in play, as a share of the above (the sim of 2026-12-18: at 1 the kits came out too small, 17% of fights won)
    windTurn: 1.6,       // Winterstrike: what a wind-up gives up, in ordinary turns: the turn it spends, and what being hit while Exposed, a delay or dying wound up cost on top (the sim of 2026-12-18: at 0.9 the kits came out too small)
    woundStrike: 280,    // PP of one wound-up strike, typically
    woundOwn: 0.2,       // wound-up strikes a hero releases per turn of its own (wind-up skills are ready from the first turn, then every fifth)
    releases: 0.5,       // wound-up strikes a hero's allies release per turn of its own
    woundOdds: 0.25,     // how often an ally is winding up (and Exposed) when a helper looks
    winterWorth: 0.6,    // what Winterstrike's pieces are worth in play, as a share of the above (the sim of 2026-12-18: 37% of fights won at 0.6, with windTurn 1.6)
    daylightPP: 8,       // Lightseeker: one Daylight on the Quarry (+2% damage taken from everyone and 8% of its DEF ignored, for the rest of the fight, up to 10)
    daylightTypical: 4,  // the Daylight a payoff typically finds on the Quarry
    quarryOdds: 0.3,     // how often an untargeted hit, or an enemy's, is on or from the Quarry (the enemy with the most max HP)
    chargeOdds: 0.08,    // enemies that start charging per turn of the holder (a boss's heavy skill, a Winterstrike wind-up; most teams never do)
    quarryHit: 0.6,      // what a skill hit that has to go to the Quarry is worth next to one aimed freely (against a team the biggest enemy is its tank)
    lightWorth: 0.5,     // what Lightseeker's pieces are worth in play, as a share of the above (the sim of 2026-12-18: at 1 the kits came out too small; 7% of fights won at 0.5, 48% of the boss ladders)
    flareRead: 0.65,     // Luxworks: the HP share a Flare typically reads on its holder (1 on a fresh enemy, never under 0.2)
    flareOdds: 0.5,      // how often a payoff finds its target Flared
    flareTypical: 1.5,   // the Flares typically on a Flared enemy, with a turn and a half left
    flareSize: 16,       // the size of a typical Flare, in % of its lighter's max HP
    freshOdds: 0.35,     // how often a target is above 75% HP
    flareWorth: 0.25,    // what Luxworks's pieces are worth in play, as a share of the above (the sim of 2026-12-18: at 1 the kits came out too small, 2% of fights won and 42% of the boss ladders)
    chainStep: 0.7,      // Thunderhorn: what each jump of a chain hits for, of the hit before it
    chainReach: 0.85,    // how often a jump still finds an enemy the bolt has not hit (each jump further, less often)
    chargedOdds: 0.3,    // how often an enemy lightning hits is Charged (the jump on from it is free and loses nothing)
    chargePP: 15,        // one Charge left on an enemy: the free, full-strength jump it gives the next chain, when one comes in time
    chainOwn: 0.2,       // chains a chain-caster starts per turn of its own (a third skill, mostly)
    sideJumps: 2.5,      // jumps of lightning a Thunderhorn side makes per round
    thunderWorth: 0.625, // what Thunderhorn's lightning (a chain's hits, Struck Oak's answer) is worth in play, as a share of the above (the sim of 2026-12-19: at 1 the kits came out too small, 25% of fights won; at 0.625, with chains 1.6 times the size, 45%)
    blastNear: 1.5,      // Scarletpowder: the enemies next to a Blast's target, on average (each takes half of it)
    backblast: 6,        // one backblast, in % of the max HP of the hero who set off the Blast (it never takes the last HP)
    bombPP: 315,         // one Bomb stuck on an enemy: a Blast of 450% ATK when its 2-turn fuse runs out (its holder falls first: half of it on the enemies beside), unless it is cleansed or the enemy holds one already
    bombBlast: 4.5,      // a Bomb's Blast, in hits of 100% ATK
    setOff: 1.5,         // a Bomb a hero sets off itself Blasts this much harder than its fuse would have (what the backblast buys)
    bombHeld: 0.35,      // how often the enemy a skill hits holds a Bomb its caster can set off
    fieldBombs: 1.5,     // Bombs on the enemy side when a skill sets them all off
    sideBombs: 1.2,      // Bombs that go off per round on a Scarletpowder side
    sideBackblasts: 1.5, // backblasts a Scarletpowder side takes per round
    blastKills: 0.2,     // enemies a Scarletpowder side's Blasts knock out per round
    scarletWorth: 0.22,  // what Scarletpowder's Blasts and Bombs are worth in play, as a share of the above
    seedPP: 60,          // Solharvest: one Seed sown on an enemy (120% of the harvester's ATK once it is ripe and someone harvests it; less if it is cleansed, never harvested or its holder is full)
    seedsHeld: 1.2,      // Seeds on the enemy a skill hits, on a side that sows
    ripeShare: 0.6,      // the share of those that are ripe
    fieldSeeds: 4,       // Seeds on the whole enemy side when a skill counts or takes them all
    sideHarvests: 3,     // Seeds a Solharvest side harvests per round
    sideRipens: 3,       // Seeds that ripen on the enemy side per round
    solWorth: 0.1,       // what Solharvest's Seeds and Harvests are worth in a kit, as a share of the above: most of a Harvest comes from the sect's tiers, not from a kit (the sim of 2026-12-19: 54% to 57% of fights at 0.06 to 0.12)
    bloodied: 0.45,      // Oxdominus: the share of its turns a hero of a blood-price side spends Bloodied (at or below half its max HP)
    wornPP: 14,          // Soapstone: one Worn landed on an enemy (5% of its max HP for the whole fight, 3% on a boss; it only costs HP the enemy still has above the new maximum)
    wornHeld: 3,         // Worn on the enemy a skill hits, on a side that wears
    joinPP: 90,          // Turncoat: an ally joining in with its first skill
    joinRate: 0.3,       // the share of second and third skills an ally joins, on a side that joins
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
    "most-buffed-enemy": { label: "The enemy with the most buffs", side: "enemy", n: 1, w: () => 1.1 },
    "most-marked-enemy": { label: "The enemy with the most Demon Marks", side: "enemy", n: 1, w: () => 1.1 },
    "most-debuffed-enemy": { label: "The most-debuffed enemy", side: "enemy", n: 1, w: () => 1.1 },
    "most-worn-enemy": { label: "The enemy with the most Worn", side: "enemy", n: 1, w: () => 1.1 },
    "lagging-ally": { label: "The other ally with the least turn meter", side: "ally", n: 1, w: () => 1 },
    "raised-dead": { label: "Its raised dead (Hollowbone)", side: "ally", n: 1, w: () => 0.5 },
    enemy: { label: "One enemy", side: "enemy", n: 1, w: () => 1 },
    "biggest-enemy": { label: "Enemy with the most max HP", side: "enemy", n: 1, w: () => 1 },
    "marked-enemy": { label: "The marked enemy (else the chosen one)", side: "enemy", n: 1, w: () => 1 },
    "dullest-ally": { label: "The ally with the least Lustre (Gildsanctum)", side: "ally", n: 1, w: () => 1 },
    "most-shed-ally": { label: "The ally with the most Shedding (Fireshed)", side: "ally", n: 1, w: () => 1.05 },
    "least-luck-ally": { label: "The ally with the least Luck (Diceroll)", side: "ally", n: 1, w: () => 1.05 },
    "last-attacker": { label: "Whoever hit it last (Gildsanctum)", side: "enemy", n: 1, w: () => 1.05 },
    "lustre-foe": { label: "The enemy that last hit an ally with Lustre (Gildsanctum)", side: "enemy", n: 1, w: () => 1.05 },
    "worst-enemy": { label: "The enemy that has hurt its side most (Gildsanctum)", side: "enemy", n: 1, w: () => 1.1 },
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
    "caster-bloodied": { label: "Caster Bloodied (at or below 50% HP)", up: 0.45 },
    "target-bloodied": { label: "Target Bloodied (at or below 50% HP)", up: 0.45 },
    "caster-high": { label: "Caster above 50% HP", up: 0.65 },
    "on-kill": { label: "On a kill", up: 0.3 },
    "on-crit": { label: "On a critical hit", up: 0.3 },
    "first-turn": { label: "First turn of battle only", up: 0.12 },
    "caster-full": { label: "Caster at full HP", up: 0.25 },
    "target-burning": { label: "Target is burning", up: 0.45 },
    "target-frozen": { label: "Target is frozen", up: 0.12 },
    "target-chilled": { label: "Target is slowed or frozen", up: 0.35 },
    "target-winding": { label: "Target is winding up (Winterstrike)", up: 0.25 },
    "target-quarry": { label: "Target is the Quarry: the enemy with the most max HP (Lightseeker)", up: 0.4 },
    "target-fresh": { label: "Target above 75% HP (Luxworks)", up: 0.35 },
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
    "target-confused": { label: "Target is Confused", up: 0.35 },
    "target-silenced": { label: "Target is Silenced", up: 0.35 },
    "target-buffed": { label: "Target has a buff", up: 0.45 },
    "target-buffs-2": { label: "Target has 2+ buffs", up: 0.25 },
    "target-sticky": { label: "Target is Sticky", up: 0.6 },
    "caster-thawed": { label: "This hero is Thawed", up: 0.4 },
    "target-pinned": { label: "Target has a Pin", up: 0.6 },
    "target-demonmarked": { label: "Target has a Demon Mark", up: 0.5 },
    "slower-than-target": { label: "Caster is slower than the target (Stillwind)", up: 0.6 },
    "target-hurried": { label: "Target is Hurried", up: 0.35 },
    "last-to-act": { label: "Every enemy has acted since its last turn (Stillwind)", up: 0.5 },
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
    "poison-tick": { label: "When a poison from its side ticks", rate: 1.5 },
    "enemy-holed": { label: "When an enemy is Holed (DEF-downs at the 50% cap; Unity)", rate: 0.1 },
    "ally-bedrock": { label: "When an ally becomes Bedrock (DEF-ups at +60%; Unity)", rate: 0.12 },
    "reflects": { label: "When its Lustre gives a hit back (Unity)", rate: 0.9 },
    "ally-reflects": { label: "When an ally's Lustre gives a hit back (Unity)", rate: 2 },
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
    "ally-warded": { label: "When a debuff is turned away from an ally (Thorncage)", rate: 0.35 },
    "echoed": { label: "When its skill Echoes (Stillwind)", rate: 0.3 },
    "ally-echoed": { label: "When an ally's skill Echoes (Stillwind)", rate: 0.6 },
    "enemy-buff-lost": { label: "When an enemy loses a buff to a strip or a steal", rate: 0.35 },
    "enemy-misfires": { label: "When a Confused enemy's skill misfires", rate: 0.3 },
    "confuse-resisted": { label: "When an enemy resists its side's Confused", rate: 0.2 },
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
    "burn-tick": "An enemy burn ticks", "poison-tick": "A poison from its side ticks", "enemy-holed": "An enemy is Holed", "ally-bedrock": "An ally becomes Bedrock", "reflects": "Its Lustre gives a hit back", "ally-reflects": "An ally's Lustre gives a hit back", "buff-stripped": "Caster strips a buff",
    "turn-end": "Caster's turn ends", "fall-asleep": "Caster falls Asleep", "wakes": "Caster wakes", "woken-by-hit": "A hit wakes the caster", "ally-wakes": "An ally wakes",
    "enemy-falls-asleep": "An enemy falls Asleep", "asleep-turn": "Caster sleeps through a turn",
    "ally-warded": "A debuff is turned away from an ally", "echoed": "Its skill Echoes", "ally-echoed": "An ally's skill Echoes", "enemy-buff-lost": "An enemy loses a buff to a strip or a steal", "cracks-enemy": "Caster Cracks an enemy", "shatters": "Caster Shatters an enemy", "enemy-shattered": "An ally Shatters an enemy", "crit": "Caster lands a crit", "inundation": "The Inundation hits", "tithed-dies": "A Tithed enemy falls", "enemy-misfires": "A Confused enemy misfires", "confuse-resisted": "An enemy resists Confused", "hex-bites": "Caster's hex bites", "rekindled": "Caster rises from a Rekindle", "ally-rekindled": "An ally rises from a Rekindle", "rekindle-fades": "Caster's Rekindle runs out", "moved-enemy": "Caster moves an enemy", "takes-off": "Caster takes off", "dives": "Caster dives from Aloft", "momentum-full": "Caster's Momentum fills", "unleashes": "Caster Unleashes", "swells": "Caster Swells someone", "hatches": "An egg the caster laid hatches", "flows": "AP the caster gave flows on", "enemy-withers": "An enemy becomes Withered", "shield-breaks": "Caster's shield breaks", "ally-shield-breaks": "An ally's shield breaks", "overflows": "Caster's turn starts over a full bar", "ally-hatches": "An ally's egg hatches", "scorches": "Caster Scorches an enemy", "ally-swell-ends": "An ally's Swell runs out", "ally-dives": "An ally dives from Aloft", "hex-haunts": "Caster's hex haunts a new enemy", "devours": "Caster Devours", "ally-devours": "An ally Devours", "pack-strike": "Caster joins a Pack Strike", "ally-pack-strike": "An ally joins a Pack Strike", "fire-spreads": "Caster spreads the fire", "prey-falls": "The caster's prey falls", "marked-dies": "A marked enemy falls", "gores": "Caster gores through", "ally-gores": "An ally gores through",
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
  // Target-HP damage is held to 300% of the attacker's ATK and then is an ordinary hit (Unity, the owner, 2026-12-16).
  const tgtHp = (pHp) => K.hit * Math.min(pct(pHp) * K.hpPerAtk * 0.9, 3);
  // Average charges held: a counter gained as fast as it is lost sits near its
  // cap (it starts full); one drained faster sits at gain/loss of the cap.
  const avgCharges = (p) => Math.min(p.max, p.max * (p.loss > 0 ? Math.min(1, p.gain / p.loss) : 1)) * 0.85;
  // Thunderhorn: what a chain's jumps add to its first hit, in first hits (each jump a body further, like an area's extra bodies).
  const chainSum = (jumps, step) => { let s = 0, m = 1; for (let i = 1; i <= jumps; i++) { m *= step; s += m * Math.pow(K.chainReach, i); } return s; };
  const chainPP = (hitPP, jumps, step) => K.thunderWorth * hitPP * (1 + K.aoeDecay * chainSum(jumps, step === undefined ? K.chainStep : step) * (1 + K.chargedOdds * 0.5));
  // Scarletpowder: a Blast is its hit plus half of it on each enemy beside the target; its backblast is a cost (like selfCost, a little less: it never takes the last HP).
  const blastPP = (hitPP, near) => K.scarletWorth * hitPP * (1 + K.aoeDecay * 0.5 * (near === undefined ? K.blastNear : near));
  const backblastPP = (n) => healPP(K.backblast) * 0.6 * (n === undefined ? 1 : n);
  const setOffPP = (strength) => blastPP(K.hit * K.bombBlast * K.setOff * strength) - K.scarletWorth * K.bombPP * 0.6 - backblastPP(); // the Bomb would have gone off anyway: now it is sooner, surer, half again as strong and its caster's own
  // Solharvest: a harvested Seed is a hit of 60% ATK, 120% if it is ripe; half of a Seed's worth was credited to whoever sowed it.
  const seedHitPP = (ripe) => K.solWorth * K.hit * (ripe ? 1.2 : 0.6);
  const harvestPP = (n, ripeOnly) => n * (K.ripeShare * seedHitPP(true) + (ripeOnly ? 0 : (1 - K.ripeShare) * seedHitPP(false))) - n * (ripeOnly ? K.ripeShare : 1) * K.solWorth * K.seedPP * 0.5;
  const P = (k, label, def, min, max, step) => ({ k, label, def, min, max, ...(step ? { step } : {}) });
  // The caps on stat buffs and debuffs (the owner, 2026-12-16): one kind's buffs add up to +100% at most and its debuffs to
  // 50%, unless a skill says how far (limit: that kind's cap while this one lasts) or a passive does (buffCapUp, debuffCapUp).
  const LIMIT = (cap) => P("limit", `% this kind may add up to in all (0: the usual ${cap}%)`, 0, 0, 300, 5);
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
    // Rekindle (Unity: Phoenixcourt): a lethal blow while it holds raises the hero at pct% HP instead (twice a fight at most).
    { id: "rekindle", cat: "heal", game: "rekindle (Unity: Phoenixcourt)", label: "Rekindle (a lethal blow raises it instead)", params: [P("pct", "% max HP it rises with", 30, 5, 100, 5), TURNS(2, 4)],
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
    { id: "buffAtk", cat: "buff", game: "buff atk", label: "Buff: +ATK", params: [P("amt", "% ATK", 30, 5, 100, 5), TURNS(), LIMIT(100)],
      value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "buffCrit", cat: "buff", game: "buff critChance", label: "Buff: +crit chance", params: [P("amt", "% crit chance", 20, 5, 100, 5), TURNS(), LIMIT(100)],
      value: (p) => pct(p.amt) * K.critMult * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% crit chance ${turnsTxt(p.turns)}` },
    { id: "buffCritDmg", cat: "buff", game: "buff critDamage", label: "Buff: +crit damage", params: [P("amt", "% crit damage", 40, 5, 150, 5), TURNS(), LIMIT(100)],
      value: (p) => pct(p.amt) * K.critRate * K.allyTurn * p.turns * K.assist, text: (p) => `+${p.amt}% crit damage ${turnsTxt(p.turns)}` },
    { id: "buffDef", cat: "buff", game: "buff def", label: "Buff: +DEF", params: [P("amt", "% DEF", 30, 5, 100, 5), TURNS(), LIMIT(100)],
      value: (p) => pct(p.amt) * K.defGain * K.incomingTurn * K.hitsTaken * p.turns, text: (p) => `+${p.amt}% DEF ${turnsTxt(p.turns)}` },
    { id: "buffWard", cat: "buff", game: "buff damageTaken (ward)", label: "Buff: ward (−% damage taken)", params: [P("amt", "% less damage", 20, 5, 80, 5), TURNS()],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * p.turns, text: (p) => `ward: ${p.amt}% less damage taken ${turnsTxt(p.turns)}` },
    { id: "buffSpeed", cat: "buff", game: "buff speed", label: "Buff: +speed", params: [P("amt", "% speed", 20, 5, 100, 5), TURNS(), LIMIT(100)],
      value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.tempoCap, text: (p) => `+${p.amt}% speed ${turnsTxt(p.turns)}` },
    { id: "buffDodge", cat: "buff", game: "dodgeAdd", label: "Buff: +dodge", params: [P("amt", "% dodge", 20, 5, 75, 5), TURNS(), LIMIT(100)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * p.turns, text: (p) => `+${p.amt}% dodge ${turnsTxt(p.turns)}` },
    { id: "buffResist", cat: "buff", game: "buff resistance", label: "Buff: +resistance", params: [P("amt", "% resistance", 20, 5, 70, 5), TURNS(), LIMIT(100)],
      value: (p) => pct(p.amt) * K.statusPressure * p.turns, text: (p) => `+${p.amt}% resistance ${turnsTxt(p.turns)}` },
    { id: "buffAccuracy", cat: "buff", game: "buff accuracy", label: "Buff: +accuracy", params: [P("amt", "% accuracy", 20, 5, 85, 5), TURNS(), LIMIT(100)],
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
    { id: "debuffDef", cat: "debuff", game: "debuff def", label: "Debuff: −DEF (armour break)", params: [P("amt", "% DEF down", 25, 5, 80, 5), TURNS(), LIMIT(50)],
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
    { id: "debuffAtk", cat: "debuff", game: "debuff atk", label: "Debuff: −ATK", params: [P("amt", "% ATK down", 25, 5, 80, 5), TURNS(), LIMIT(50)],
      chance: true, value: (p) => pct(p.amt) * K.incomingTurn * p.turns * 1.2, text: (p) => `−${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "debuffCrit", cat: "debuff", game: "debuff critChance", label: "Debuff: −crit chance", params: [P("amt", "% crit chance down", 15, 5, 80, 5), TURNS(), LIMIT(50)],
      chance: true, value: (p) => pct(p.amt) * K.critMult * K.incomingTurn * p.turns * 1.2, text: (p) => `−${p.amt}% crit chance ${turnsTxt(p.turns)}` },
    { id: "debuffSpeed", cat: "debuff", game: "debuff speed", label: "Debuff: −speed", params: [P("amt", "% speed down", 20, 5, 80, 5), TURNS(), LIMIT(50)],
      chance: true, value: (p) => pct(p.amt) * K.allyTurn * p.turns * K.tempoCap, text: (p) => `−${p.amt}% speed ${turnsTxt(p.turns)}` },
    { id: "debuffResist", cat: "debuff", game: "debuff resistance", label: "Debuff: −resistance", params: [P("amt", "% resistance down", 30, 5, 85, 5), TURNS(), LIMIT(50)],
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
    // Thorncage (Unity): Warded (enemy debuffs don't land), Shackled (no buffs, each one refused bites), and skills that feed on an enemy's buffs.
    { id: "warded", cat: "buff", game: "warded (Unity: Thorncage)", label: "Warded (enemy debuffs don't land)", params: [TURNS(1, 3)],
      value: (p) => K.incomingTurn * 0.3 * p.turns, text: (p) => `Warded ${turnsTxt(p.turns)} (enemy debuffs don't land)` },
    { id: "steady", cat: "buff", game: "steady (Unity: Karroc)", label: "Steady (no stun, freeze, sleep or Confused)", params: [TURNS(2, 3)],
      value: (p) => 10 * p.turns, text: (p) => `can't be stunned, frozen, put to sleep or Confused ${turnsTxt(p.turns)}` },
    { id: "shackled", cat: "debuff", game: "shackled (Unity: Thorncage)", label: "Shackled (no buffs; each one refused bites)", params: [P("bite", "% ATK per buff refused", 30, 0, 150, 5), TURNS(1, 3)],
      chance: true, value: (p) => (20 + pct(p.bite) * K.hit * 0.25) * p.turns, text: (p) => `Shackled ${turnsTxt(p.turns)}: it can't gain buffs, and each one refused bites for ${p.bite}% ATK` },
    { id: "extendWard", cat: "buff", game: "extendWard (Unity: Dial)", label: "Extend Wards", params: [P("turns", "extra turns", 1, 1, 3)],
      value: (p) => p.turns * 15, text: (p) => `Wards last ${plural(p.turns, "turn")} longer` },
    { id: "shortenBuffs", cat: "debuff", game: "shortenBuffs (Unity: Dial)", label: "The target's buffs run down", params: [P("turns", "turns off each buff", 1, 1, 3)],
      value: (p) => p.turns * 18, text: (p) => `its buffs lose ${plural(p.turns, "turn")}` },
    { id: "pry", cat: "damage", game: "pry (Unity: Lana)", label: "Pry (% ATK, + % per buff on the target)", params: [P("mult", "% ATK", 150, 5, 1000, 5), P("per", "% per buff (to 5)", 15, 0, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * 1.2), text: (p) => `${p.mult}% ATK damage, +${p.per}% for each buff on the target (to 5)` },
    { id: "pincushion", cat: "damage", game: "pincushion (Unity: Sorcetta)", label: "Pincushion (2 needles, +1 per buff on the target)", params: [P("mult", "% ATK per needle", 45, 5, 300, 5), P("max", "needles at most", 6, 2, 10)],
      value: (p) => K.hit * pct(p.mult) * 3, text: (p) => `2 needles of ${p.mult}% ATK, and one more for each buff on the target (to ${p.max})` },
    { id: "ironMaiden", cat: "buff", game: "ironMaiden (Unity: Boris)", label: "Iron Maiden (enemy debuffs bounce off him)", params: [P("mult", "% DEF to the sender", 60, 5, 300, 5), TURNS(2, 3), P("pp", "PP (hand-set)", 150, 20, 600, 10)],
      value: (p) => Number(p.pp), text: (p) => `${turnsTxt(p.turns)}, debuffs the enemy aims at his side bounce off him and hit their caster for ${p.mult}% DEF` },
    { id: "bearTrap", cat: "damage", game: "bearTrap (Unity: Pince)", label: "Bear Trap (buffs spring it; unsprung, it bites)", params: [P("snap", "% ATK per buff destroyed", 60, 5, 300, 5), P("mult", "% ATK if never sprung", 220, 5, 1000, 5), TURNS(2, 3)],
      chance: true, value: (p) => K.hit * (pct(p.mult) * 0.6 + pct(p.snap) * 0.8) * K.dotDelay, text: (p) => `a trap ${turnsTxt(p.turns)}: every buff the target gains is destroyed and bites for ${p.snap}% ATK; never sprung, it bites for ${p.mult}% ATK at the end` },
    { id: "soulCage", cat: "debuff", game: "soulCage (Unity: Kavareau)", label: "Soul Cage (buffs caged; a shield for each ally per buff)", params: [P("count", "buffs caged", 3, 1, 5), P("pct", "% max HP shield per buff", 6, 1, 30)],
      chance: true, value: (p) => Math.min(p.count, 1.2) * (25 * 0.7 + healPP(p.pct) * K.shieldDecay * 3), text: (p) => `cages up to ${plural(p.count, "buff")} for good; each ally gets a shield of ${p.pct}% max HP per buff caged` },
    { id: "strings", cat: "debuff", game: "strings (Unity: Karroc)", label: "Strings Attached (its buffs are copied, then cut)", params: [P("mult", "% ATK per buff cut", 60, 5, 300, 5), TURNS(2, 3), P("pp", "PP (hand-set)", 160, 20, 600, 10)],
      chance: true, value: (p) => Number(p.pp), text: (p) => `strung up ${turnsTxt(p.turns)}: every buff it holds or gains is copied to his strongest ally; at the end its buffs are cut and it takes ${p.mult}% ATK for each` },
    { id: "verdict", cat: "damage", game: "verdict (Unity: Seward)", label: "Dead Hand's Verdict (the newest buff off every enemy)", params: [P("mult", "% ATK to all per buff seized", 30, 5, 200, 5), P("count", "buffs seized to Ward his side", 4, 1, 7), TURNS(1, 3)],
      value: (p) => K.hit * pct(p.mult) * 5 + 25, text: (p) => `seizes the newest buff from every enemy: all enemies take ${p.mult}% ATK for each, and with ${p.count} or more his side is Warded ${turnsTxt(p.turns)}` },
    // Cinderhive (Unity): Sticky (never expires, can't be removed) and Bees, the sect's own reflect.
    { id: "sticky", cat: "debuff", game: "sticky (Unity: Cinderhive)", label: "Sticky (permanent: +8% Bee damage, -3% crit chance each, to 10)", params: [P("count", "Sticky", 1, 1, 5)],
      chance: true, value: (p) => p.count * 16, text: (p) => `${p.count} Sticky (it never wears off and can't be removed: +8% damage from Bees and -3% crit chance each, up to 10)` },
    { id: "bees", cat: "buff", game: "bees (Unity: Cinderhive)", label: "Bees (an enemy whose skill hits the holder is stung)", params: [P("pct", "% ATK a sting", 40, 5, 300, 5), TURNS(2, 4), P("def", "1: % DEF instead", 0, 0, 1)],
      value: (p) => K.hit * pct(p.pct) * 0.5 * p.turns, text: (p) => `Bees ${turnsTxt(p.turns)}: an enemy whose skill hits the holder is stung for ${p.pct}% of this hero's ${p.def > 0 ? "DEF" : "ATK"}` },
    { id: "cinderBees", cat: "buff", game: "cinderBees (Unity: Rusk)", label: "Cinder Bees (stings leave Sticky)", params: [P("pct", "% ATK a sting", 40, 5, 300, 5), TURNS(2, 4), P("sticky", "Sticky a sting leaves", 1, 1, 3), P("def", "1: % DEF instead", 0, 0, 1), P("pp", "PP (hand-set)", 180, 20, 600, 10)],
      value: (p) => Number(p.pp), text: (p) => `Bees ${turnsTxt(p.turns)} (${p.pct}% of this hero's ${p.def > 0 ? "DEF" : "ATK"} a sting), and each sting leaves ${p.sticky} Sticky` },
    { id: "waxTomb", cat: "damage", game: "waxTomb (Unity: Waximus)", label: "Wax Tomb (stuns a target with enough Sticky)", params: [P("mult", "% ATK", 180, 5, 1000, 5), P("need", "Sticky needed", 5, 1, 10)],
      value: (p) => K.hit * pct(p.mult) + 60, text: (p) => `${p.mult}% ATK; a target with ${p.need} or more Sticky is stunned for a turn` },
    { id: "queenSwarm", cat: "damage", game: "queenSwarm (Unity: Ambrelle)", label: "The Queen's swarm (a sting per Sticky on each enemy)", params: [P("per", "% ATK a sting", 12, 1, 100, 1), P("pp", "PP (hand-set)", 240, 20, 800, 10)],
      value: (p) => Number(p.pp), text: (p) => `the swarm stings each enemy once for every Sticky on it (${p.per}% ATK a sting)` },
    { id: "burnComb", cat: "damage", game: "burnComb (Unity: Varn)", label: "Burn the Comb (grows with Sticky and spreads half)", params: [P("mult", "% ATK", 150, 5, 1000, 5), P("per", "% ATK more per Sticky", 10, 0, 100, 1)],
      value: (p) => K.hit * pct(p.mult + p.per * 4) + 50, text: (p) => `${p.mult}% ATK, +${p.per}% for each Sticky on the target, and half its Sticky spreads to every other enemy` },
    // Stormstitch (Unity): Pins, and the lightning that finds them.
    { id: "pin", cat: "debuff", game: "pin (Unity: Stormstitch)", label: "Pins (6 call lightning)", params: [P("count", "Pins", 1, 1, 6)],
      chance: true, value: (p) => p.count * K.hit * 0.12, text: (p) => `${p.count} Pin(s) (at 6, lightning strikes the target for 150% ATK and the Pins go)` },
    { id: "threaded", cat: "buff", game: "threaded (Unity: Canophel)", label: "Threaded (skill hits leave extra Pins)", params: [P("pins", "extra Pins a hit", 1, 1, 3), TURNS(2, 4)],
      value: (p) => p.pins * p.turns * K.hit * 0.2, text: (p) => `Threaded ${turnsTxt(p.turns)}: each skill hit leaves ${p.pins} more Pin(s)` },
    { id: "callStorm", cat: "damage", game: "callStorm (Unity: Hemlock)", label: "Call the Storm (a strike per Pin, the Pins stay)", params: [P("per", "% ATK per Pin", 30, 1, 200, 1)],
      value: (p) => K.hit * pct(p.per * 1.5), text: (p) => `lightning strikes each enemy for ${p.per}% ATK for every Pin on it (the Pins stay)` },
    { id: "tearApart", cat: "damage", game: "tearApart (Unity: Cuddles)", label: "Tear It Apart (a flurry, a Pin with each hit)", params: [P("mult", "% ATK a hit", 55, 5, 500, 5), P("hits", "hits", 4, 2, 8)],
      value: (p) => K.hit * pct(p.mult) * p.hits + p.hits * K.hit * 0.12, text: (p) => `${p.hits} hits of ${p.mult}% ATK, a Pin with each` },
    // Frostburrow (Unity): Hibernating (the hero freezes itself) and Thawed.
    { id: "hibernate", cat: "buff", game: "hibernate (Unity: Frostburrow)", label: "Hibernate (no turns, less damage, heals; wakes Thawed)", params: [TURNS(1, 3), P("heal", "% max HP each turn slept", 15, 0, 50), P("wake", "% more damage after waking", 40, 0, 200, 5)],
      value: (p) => healPP(p.heal) * p.turns * 0.5 + K.hit * pct(p.wake) * 0.5, text: (p) => `hibernate ${turnsTxt(p.turns)}: no turns, 50% less damage taken and ${p.heal}% max HP healed each turn; on waking, Thawed (+${p.wake}% damage on the next skill) and half a turn` },
    { id: "denAmbush", cat: "damage", game: "denAmbush (Unity: Scrape)", label: "Out of the Den (lands twice when Thawed)", params: [P("mult", "% ATK", 150, 5, 1000, 5), P("again", "% ATK again when Thawed", 90, 0, 500, 5)],
      value: (p) => K.hit * pct(p.mult + p.again * 0.5), text: (p) => `${p.mult}% ATK, and ${p.again}% again when Thawed` },
    { id: "breakIce", cat: "damage", game: "breakIce (Unity: Glacius)", label: "Break the Ice (wakes every hibernating ally)", params: [P("mult", "% ATK", 120, 5, 1000, 5), P("heal", "% max HP for each ally woken", 10, 0, 50)],
      value: (p) => K.hit * pct(p.mult) + healPP(p.heal) + 40, text: (p) => `${p.mult}% ATK, and every hibernating ally wakes at once and heals ${p.heal}% max HP` },
    { id: "thawBurrow", cat: "damage", game: "thawBurrow (Unity: Nivara)", label: "Thaw the Burrow (harder per ally hibernating or Thawed)", params: [P("mult", "% ATK", 90, 5, 1000, 5), P("per", "% ATK more per ally", 20, 0, 100, 1)],
      value: (p) => K.hit * pct(p.mult + p.per * 2), text: (p) => `${p.mult}% ATK, +${p.per}% for each ally hibernating or Thawed` },
    // Blessbone (Unity): shares of HP.
    { id: "damageCurHp", cat: "damage", game: "damageCurHp (Unity: Blessbone)", label: "Damage (% target current HP)", params: [P("pct", "% target current HP", 15, 1, 50)],
      value: (p) => tgtHp(p.pct * 0.6), text: (p) => `damage equal to ${p.pct}% of the target's current HP` },
    { id: "communion", cat: "heal", game: "communion (Unity: Ossimar)", label: "Communion (shares the party's HP out, then heals)", params: [P("pct", "% max HP", 14, 1, 60)],
      value: (p) => healPP(p.pct) + 15, text: (p) => `share the party's HP out evenly, then heal ${p.pct}% max HP` },
    { id: "requiem", cat: "heal", game: "requiem (Unity: Lyressa)", label: "Requiem (heals a share of missing HP)", params: [P("pct", "% of missing HP", 35, 5, 100, 5)],
      value: (p) => healPP(p.pct * 0.4), multiOverheal: true, text: (p) => `heal ${p.pct}% of the HP the target is missing` },
    { id: "secondWind", cat: "heal", game: "secondWind (Unity: Auregor)", label: "Second Wind (lifts the most hurt ally to a line, shields all)", params: [P("pct", "% max HP shield", 12, 1, 60), P("line", "% HP", 50, 10, 100, 5), TURNS(2, 4)],
      value: (p) => healPP(p.pct) + 12, text: (p) => `bring the ally with the least HP up to ${p.line}% HP, and shield ${p.pct}% max HP ${turnsTxt(p.turns)}` },
    { id: "reckoning", cat: "damage", game: "reckoning (Unity: Vitaurus)", label: "Reckoning (% own max HP, more against a fuller target)", params: [P("mult", "% own max HP", 6, 1, 40), P("per", "% more per 10% HP the target has", 8, 0, 30)],
      value: (p) => K.hit * pct(p.mult) * K.hpPerAtk * (1 + p.per / 100 * 6), text: (p) => `${p.mult}% of own max HP, +${p.per}% for each 10% HP the target has` },
    { id: "ascension", cat: "damage", game: "ascension (Unity: Seraphine)", label: "Ascension (harder for each ally at or over a line of HP)", params: [P("mult", "% ATK", 100, 5, 1000, 5), P("per", "% ATK more per ally", 20, 0, 100, 1), P("line", "% HP", 70, 10, 100, 5)],
      value: (p) => K.hit * pct(p.mult + p.per * 3), text: (p) => `${p.mult}% ATK, +${p.per}% for each ally at ${p.line}% HP or more` },
    // Ghostfire (Unity): the dead and their ghosts (a fallen ally back for a few turns at a share of its stats, untouchable, still counted dead).
    { id: "crackedVessel", cat: "heal", game: "crackedVessel (Unity: Urn)", label: "Cracked Vessel (a shield that bursts when it ends)", params: [P("pct", "% max HP shield", 20, 1, 60), P("per", "% more per dead ally", 8, 0, 30), P("mult", "% DEF to every enemy when it ends", 60, 5, 400, 5), TURNS(2, 4)],
      value: (p) => healPP(p.pct + p.per * 1.5) * K.shieldDecay + K.hit * pct(p.mult) * K.defPerAtk * 2.5, text: (p) => `shield ${p.pct}% max HP, +${p.per}% for each dead ally, ${turnsTxt(p.turns)}; when it breaks or runs out it bursts for ${p.mult}% DEF damage on every enemy` },
    { id: "tendGhosts", cat: "buff", game: "tendGhosts (Unity: Cindara)", label: "Tend ghosts (each ghost stays longer, once)", params: [P("turns", "more turns", 1, 1, 3)],
      value: (p) => p.turns * 25, text: (p) => `a ghost stays ${plural(p.turns, "turn")} longer, once` },
    { id: "rememberThem", cat: "heal", game: "rememberThem (Unity: Memory)", label: "Remember Them (a fallen ally rises as a ghost again)", params: [P("pct", "% of its stats", 75, 10, 100, 5), TURNS(3, 5)],
      value: (p) => 60 + p.turns * p.pct * 0.35, text: (p) => `the ally who fell longest ago rises as a ghost ${turnsTxt(p.turns)} at ${p.pct}% of its stats; with none to call, the ghosts' turns are set back to ${p.turns}` },
    { id: "mourning", cat: "buff", game: "mourning (Unity: Ghostfire)", label: "Mourning (+ATK and speed per dead ally)", params: [P("amt", "% ATK and speed per dead ally", 8, 1, 30), P("stacks", "dead allies at most", 4, 1, 6), TURNS()],
      value: (p) => pct(p.amt) * K.allyTurn * p.turns * (K.assist + K.tempoCap) * 1.5, text: (p) => `+${p.amt}% ATK and speed for each dead ally (up to ${p.stacks}) ${turnsTxt(p.turns)}` },
    // Whisperpack (Unity): the silencers. Silence is the game's "basic attack only".
    { id: "stillGlass", cat: "buff", game: "stillGlass (Unity: Myrr)", label: "Still Glass (swallows the first S2 or S3 that reaches him between his turns)", params: [TURNS(2, 3), P("cut", "% weaker", 50, 10, 80, 5), P("silence", "turns its caster is silenced", 1, 1, 2)],
      value: (p) => p.turns * (pct(p.cut) * 40 + 20 * p.silence), text: (p) => `${turnsTxt(p.turns)}, the first second or third skill that reaches him between his turns is swallowed: ${p.cut}% weaker, none of its effects land on him, and its caster is silenced for ${plural(p.silence, "turn")}` },
    { id: "stopper", cat: "control", game: "stopper (Unity: Vossamir)", label: "Stoppered (aims at the readiest third skill, resets it, silences)", params: [P("turns", "turns silenced", 1, 1, 3), P("gain", "% turn meter to allies on a kill", 15, 0, 50, 5)],
      chance: true, value: (p) => 40 * p.turns + 45 + p.gain * 0.5, text: (p) => `aimed at the enemy whose third skill is nearest ready: that skill goes back to its full cooldown and the enemy is silenced for ${plural(p.turns, "turn")}; if the skill kills, every ally gains ${p.gain}% turn meter` },
    { id: "moonless", cat: "debuff", game: "moonless (Unity: Kairo)", label: "Moonless (the target's sect bonuses are off)", params: [TURNS(2, 3)],
      value: (p) => 22 * p.turns, text: (p) => `its sect bonuses are off ${turnsTxt(p.turns)}` },
    // Bileglass (Unity): the venom-keepers. Poison is the attribute dot; these are its other shapes and the three third skills.
    { id: "dotDef", cat: "damage", game: "dotDef (Unity: Crag)", label: "Poison (% DEF per turn)", params: [P("mult", "% DEF per turn", 30, 5, 300, 5), TURNS(2, 6)],
      chance: true, value: (p) => K.hit * pct(p.mult) * K.defPerAtk * p.turns * K.dotDelay, text: (p) => `poison: ${p.mult}% DEF per turn ${turnsTxt(p.turns)}` },
    { id: "dotHp", cat: "damage", game: "dotHp (Unity: Gulp)", label: "Poison (% caster max HP per turn)", params: [P("pct", "% max HP per turn", 2, 0.5, 30, 0.5), TURNS(2, 6)],
      chance: true, value: (p) => K.hit * pct(p.pct) * K.hpPerAtk * p.turns * K.dotDelay, text: (p) => `poison: ${p.pct}% of its max HP per turn ${turnsTxt(p.turns)}` },
    { id: "extendDots", cat: "debuff", game: "extendDots (Unity: Bileglass)", label: "Extend poisons", params: [P("turns", "extra turns", 1, 1, 3)],
      value: (p) => p.turns * 25, text: (p) => `every poison on the target lasts ${plural(p.turns, "turn")} longer` },
    { id: "redose", cat: "damage", game: "redose (Unity: Vypra)", label: "Empty the Glass (poisons go off, part comes back)", params: [P("share", "% injected back", 40, 0, 100, 5), TURNS(3, 5)],
      value: (p) => 40 + 60 * pct(p.share), text: (p) => `every poison on the target goes off at once, and ${p.share}% of it is injected back as a new poison ${turnsTxt(p.turns)} (it ignores DEF)` },
    { id: "decant", cat: "debuff", game: "decant (Unity: Siphon)", label: "Decant (pour every other enemy's poisons into the target)", params: [TURNS(3, 5)],
      value: (p) => 40 + 5 * p.turns, text: (p) => `every poison on every other enemy is poured into the target, each with at least ${plural(p.turns, "turn")} left` },
    { id: "bottle", cat: "buff", game: "bottle (Unity: Crag)", label: "Bottle It Up (damage taken breaks over the enemy as poison)", params: [TURNS(2, 3), P("share", "% of the damage taken", 40, 5, 100, 5), P("cap", "% DEF at most", 300, 50, 600, 10)],
      value: (p) => Math.min(K.hit * pct(p.cap) * K.defPerAtk, p.turns * 200 * pct(p.share)) * K.dotDelay, text: (p) => `${turnsTxt(p.turns)}, ${p.share}% of the damage enemies do him is bottled (up to ${p.cap}% of his DEF); when it runs out, or he falls, every enemy is poisoned for an even share of it over 3 turns` },
    { id: "potentBrew", cat: "buff", game: "potentBrew (Unity: Elixia)", label: "Potent Brew (the poisons it places are stronger)", params: [P("amt", "% stronger", 25, 5, 100, 5), TURNS(2, 4)],
      value: (p) => pct(p.amt) * 40 * p.turns, text: (p) => `the poisons it places are ${p.amt}% stronger ${turnsTxt(p.turns)}` },
    { id: "healPerPoisoned", cat: "heal", game: "healPerPoisoned (Unity: Gulp)", label: "Heal per poisoned enemy", params: [P("pct", "% max HP per poisoned enemy", 2, 0.5, 15, 0.5), P("foes", "expected poisoned enemies", 3, 0, 7)],
      value: (p) => healPP(p.pct * p.foes), text: (p) => `heal ${p.pct}% max HP for each poisoned enemy (≈${p.foes})` },
    { id: "venomCrit", cat: "stat", game: "venomCrit (Unity: Siphon)", label: "Stat: its poisons can crit", params: [P("amt", "on", 1, 1, 1)],
      value: () => 15, text: () => "its poisons can crit" },
    { id: "venomPierce", cat: "stat", game: "venomPierce (Unity: Vypra)", label: "Stat: its poisons ignore DEF", params: [P("amt", "on", 1, 1, 1)],
      value: () => 20, text: () => "its poisons ignore DEF" },
    { id: "longPoison", cat: "stat", game: "longPoison (Unity: Elixia)", label: "Stat: its poisons last longer", params: [P("amt", "turns longer", 1, 1, 2)],
      value: (p) => 12 * p.amt, text: (p) => `its poisons last ${plural(p.amt, "turn")} longer` },
    // Wreckrust (Unity): the wreck-divers. The DEF-down is debuffDef; these are what they do with it. An enemy whose DEF-downs add up to 75% is Holed.
    { id: "deepenDefDowns", cat: "debuff", game: "deepenDefDowns (Unity: Ballast)", label: "Dead Weight (every DEF-down on the target lasts longer, bites deeper)", params: [P("turns", "extra turns", 1, 1, 3), P("amt", "% more DEF down each", 10, 0, 40, 5), P("drain", "% of a turn, from a target with 2+", 20, 0, 60, 5)],
      value: (p) => 1.5 * pct(25 + p.amt) * K.defBreak * K.allyTurn * K.focus * p.turns * K.assist + 1.5 * pct(p.amt) * K.defBreak * K.allyTurn * K.focus * K.assist + pct(p.drain) * K.allyTurn * 0.4,
      text: (p) => `every DEF-down on the target lasts ${plural(p.turns, "turn")} longer and takes ${p.amt}% more DEF; a target with 2 or more loses ${p.drain}% of a turn` },
    { id: "coralBarbs", cat: "buff", game: "coralBarbs (Unity: Barnabus)", label: "Barnacle Crust (whoever hits it loses DEF)", params: [P("per", "% DEF down on each attacker", 10, 5, 40, 5), TURNS(3, 4)],
      value: (p) => p.turns * K.hitsTaken * pct(p.per) * K.defBreak * K.allyTurn * K.focus * 2 * K.assist, text: (p) => `${turnsTxt(p.turns)}, every enemy that hits it loses ${p.per}% DEF for 2 turns (stacking)` },
    { id: "dissolve", cat: "damage", game: "dissolve (Unity: Caustica)", label: "Dissolve (damage that grows with the DEF the target has lost)", params: [P("mult", "% ATK", 150, 5, 1000, 5), P("per", "% more per 100% DEF lost", 100, 0, 200, 5), P("cap", "% more at most", 100, 0, 200, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + Math.min(pct(p.cap), pct(p.per) * 0.5)), text: (p) => `${p.mult}% ATK damage, ${p.per}% more for every 100% of DEF the target has lost (up to ${p.cap}% more)` },
    { id: "rustedThrough", cat: "damage", game: "rustedThrough (Unity: Reef)", label: "Shipbreaker (ignores 90% DEF; a kill passes the DEF-downs on)", params: [P("mult", "% ATK", 220, 5, 1000, 5)],
      value: (p) => K.hit * pct(p.mult) * 1.4 + 20, text: (p) => `${p.mult}% ATK damage that ignores 90% of the target's DEF; if it falls, its DEF-downs pass to the enemy with the most DEF` },
    { id: "defDownBoost", cat: "stat", game: "defDownBoost (Unity: Caustica)", label: "Stat: its DEF-downs take more DEF", params: [P("amt", "% more DEF down", 10, 5, 30, 5)],
      value: (p) => 2.5 * p.amt, text: (p) => `its DEF-downs take ${p.amt}% more DEF` },
    // Jadetusk (Unity): DEF raised and hit with.
    { id: "jadeEdge", cat: "stat", game: "jadeEdge (Unity: Tecton)", label: "Stat: its hits add a share of its DEF while it has a DEF-up", params: [P("amt", "% DEF added", 20, 5, 100, 5)],
      value: (p) => K.hit * pct(p.amt) * K.defPerAtk * 0.5, text: (p) => `its hits add ${p.amt}% of its DEF while it has a DEF-up` },
    { id: "facets", cat: "buff", game: "facets (Unity: Bastion)", label: "Faceted (an enemy that hits a guarded ally takes a shard of DEF)",
      params: [P("mult", "% DEF a shard", 40, 5, 300, 5), P("per", "% DEF more per DEF-up on the ally hit", 10, 0, 100, 5), P("max", "shards between its turns", 4, 1, 8), TURNS(3, 4)],
      value: (p) => p.turns * Math.min(p.max, 1.5) * K.hit * pct(p.mult + 1.5 * p.per) * K.defPerAtk * 0.6,
      text: (p) => `${turnsTxt(p.turns)}, an enemy that hits an ally with a DEF-up takes a jade shard of ${p.mult}% DEF, +${p.per}% per DEF-up on that ally (up to ${p.max} between its turns)` },
    { id: "thousandHands", cat: "buff", game: "thousandHands (Unity: Sahasra)", label: "Thousand Hands (a jade hand stops the next hit under a share of the caster's DEF)",
      params: [P("mult", "% of the caster's DEF a hand stops", 150, 10, 600, 10), P("up", "% DEF-up an unused hand becomes", 20, 0, 100, 5), TURNS(2, 4)],
      value: (p) => atkHeal(p.mult * K.defPerAtk) * K.shieldDecay + pct(p.up) * K.defGain * K.incomingTurn * K.hitsTaken * 0.5,
      text: (p) => `a jade hand ${turnsTxt(p.turns)}: it stops the next hit under ${p.mult}% of the caster's DEF, or takes that much off a bigger one; unused, a ${p.up}% DEF-up for a turn` },
    { id: "mountainHeart", cat: "buff", game: "mountainHeart (Unity: Golem)", label: "Heart of the Mountain (takes a share of every ally's hits, then bursts on every enemy)",
      params: [P("share", "% of each ally's hits it takes", 50, 10, 90, 5), P("per", "% DEF a Jade stack, on every enemy", 50, 5, 200, 5), TURNS(2, 3)],
      value: (p) => pct(p.share) * K.incomingTurn * K.hitsTaken * p.turns * 0.5 + Math.min(6, p.turns * 2) * pct(p.per) * K.defPerAtk * K.hit * aoe(5),
      text: (p) => `${turnsTxt(p.turns)} it takes ${p.share}% of every ally's hits (cut by its DEF), a Jade stack each (up to 6); then it bursts on every enemy for ${p.per}% DEF a stack` },
    // Fireshed (Unity): Shedding, a debuff the snakes give themselves (up to 5, 5 turns a stack; each 20% to strike back, -2% DEF);
    // only a cleanse takes it, every stack at once, and that is a molt: +15% ATK, +10% speed and 4% max HP for each stack shed.
    { id: "shedding", cat: "buff", game: "shedding (Unity: Fireshed)", label: "Shedding (strikes back, -DEF; a cleanse molts it)", params: [P("n", "Shedding", 1, 1, 5)],
      value: (p) => K.shedWorth * (p.n * K.shedPP), text: (p) => `gains ${p.n} Shedding (20% a stack to strike back, -2% DEF; a cleanse takes it all and it molts)` },
    { id: "shedStrike", cat: "rider", game: "shedStrike (Unity: Flint, Malgorath)", label: "Rider: molt first, +damage per stack shed",
      params: [P("per", "% damage per stack", 20, 2, 60, 1), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.shedWorth * (K.hit * pct(p.hit) * pct(p.per) * K.shedTypical + K.shedTypical * (K.moltPP - K.shedPP * 0.5)),
      text: (p) => `it molts first: +${p.per}% damage for each Shedding stack shed, on a ${p.hit}% ATK hit` },
    { id: "moltShield", cat: "heal", game: "moltShield (Unity: Basaltra)", label: "Molt, then a shield per stack shed", params: [P("pct", "% max HP a stack", 8, 1, 30)],
      value: (p) => K.shedWorth * (K.shedTypical * (K.moltPP - K.shedPP * 0.5 + healPP(p.pct) * K.shieldDecay)), text: (p) => `it molts; a shield of ${p.pct}% max HP for each stack shed` },
    { id: "devourSkins", cat: "heal", game: "devourSkins (Unity: Vorago)", label: "Cleanse every ally's Shedding, heal per stack", params: [P("pct", "% max HP a stack", 4, 1, 20)],
      value: (p) => K.shedWorth * (K.shedTypical * 3 * (K.moltPP - K.shedPP * 0.5 + healPP(p.pct) * K.overheal)), text: (p) => `cleanses every ally's Shedding; heals ${p.pct}% max HP for each stack shed` },
    { id: "strongMolt", cat: "heal", game: "strongMolt (Unity: Solenne)", label: "Cleanse; a molt is stronger", params: [P("count", "debuffs removed", 1, 1, 5), P("amt", "% stronger molt", 50, 10, 200, 5)],
      value: (p) => K.shedWorth * (30 * p.count * 0.7 + K.shedTypical * K.moltPP * pct(p.amt) * 0.7), text: (p) => `remove ${plural(p.count, "debuff")}; a molt is ${p.amt}% stronger` },
    { id: "skinShield", cat: "heal", game: "skinShield (Unity: Manyfold)", label: "Shield per Shedding stack carried", params: [P("pct", "% max HP a stack", 3, 1, 20)],
      value: (p) => K.shedWorth * (healPP(p.pct * K.shedTypical) * K.shieldDecay), multiOverheal: true, text: (p) => `a shield of ${p.pct}% max HP for each Shedding stack it carries` },
    { id: "resetShedding", cat: "buff", game: "resetShedding (Unity: Manyfold)", label: "Every Shedding stack back to 5 turns", params: [],
      value: () => K.shedWorth * (K.shedTypical * K.shedPP * 0.6), text: () => `every Shedding stack goes back to 5 turns` },
    { id: "peelAway", cat: "damage", game: "peelAway (Unity: Sythra)", label: "Peel Away (a hit, + per Shedding stack on its side)",
      params: [P("mult", "% ATK", 150, 5, 1000, 5), P("per", "% more per stack on its side", 6, 0, 20, 1)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.shedTypical * 3 * K.shedWorth), text: (p) => `${p.mult}% ATK damage, +${p.per}% for each Shedding stack on its side` },
    { id: "oldSkin", cat: "stat", game: "oldSkin (Unity: Basaltra)", label: "Stat: Shedding costs it less DEF", params: [P("amt", "% of the cost", 100, 10, 100, 10)],
      value: (p) => K.shedWorth * (pct(p.amt) * 2 * K.shedTypical * K.defGain * K.incomingTurn * K.hitsTaken / 100), text: (p) => `Shedding costs it ${p.amt}% less DEF` },
    { id: "warningRattle", cat: "stat", game: "warningRattle (Unity: Flint)", label: "Stat: whoever it strikes back at loses ATK", params: [P("amt", "% ATK down", 15, 5, 50, 5), TURNS(1, 3)],
      value: (p) => K.shedWorth * (K.shedTypical * 0.2 * K.hitsTaken * pct(p.amt) * K.incomingTurn * p.turns * 0.8), text: (p) => `whoever it strikes back at loses ${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "fastGrower", cat: "stat", game: "fastGrower (Unity: Hiss)", label: "Stat: its Fresh Scales last longer", params: [TURNS(1, 3)],
      value: (p) => K.shedWorth * (p.turns * K.shedTypical * K.moltPP * 0.75 * 0.5 * 0.33), text: (p) => `its Fresh Scales last ${p.turns} more turn(s)` },
    { id: "ribbonVenom", cat: "stat", game: "ribbonVenom (Unity: Sythra)", label: "Stat: under Fresh Scales its hits lower DEF", params: [P("amt", "% DEF down", 15, 5, 50, 5), TURNS(1, 3)],
      value: (p) => K.shedWorth * (0.4 * pct(p.amt) * K.defBreak * K.hit * K.focus * p.turns), text: (p) => `while it has Fresh Scales, its hits take ${p.amt}% DEF ${turnsTxt(p.turns)}` },
    { id: "hungryMolt", cat: "stat", game: "hungryMolt (Unity: Malgorath)", label: "Stat: when an ally molts, Shedding and action bar", params: [P("n", "Shedding", 1, 1, 3), P("amt", "% of a turn", 10, 5, 30, 5)],
      value: (p) => K.shedWorth * (p.n * K.shedPP + pct(p.amt) * K.allyTurn * K.tempoCap), text: (p) => `when an ally molts, it gains ${p.n} Shedding and ${p.amt}% action bar (3 times between its turns)` },
    { id: "moltenGullet", cat: "stat", game: "moltenGullet (Unity: Vorago)", label: "Stat: can't be crit while it has enough Shedding", params: [P("n", "stacks", 3, 1, 5)],
      value: (p) => K.shedWorth * (Math.max(0, 1 - p.n / 5.5) * K.critRate * K.critMult * K.incomingTurn * K.hitsTaken), text: (p) => `it can't be crit while it has ${p.n} Shedding or more` },
    { id: "warmHands", cat: "stat", game: "warmHands (Unity: Vulkira)", label: "Stat: action bar when it cleanses an ally", params: [P("amt", "% of a turn", 15, 5, 40, 5)],
      value: (p) => K.shedWorth * (0.4 * pct(p.amt) * K.allyTurn * K.tempoCap), text: (p) => `it gains ${p.amt}% action bar when it cleanses an ally (once a skill)` },
    { id: "keepsSkin", cat: "stat", game: "keepsSkin (Unity: Manyfold)", label: "Stat: an ally's Shedding that runs out leaves a shield", params: [P("pct", "% max HP", 4, 1, 15)],
      value: (p) => K.shedWorth * (0.6 * healPP(p.pct) * K.shieldDecay), text: (p) => `an ally's Shedding stack that runs out leaves a shield of ${p.pct}% max HP` },
    { id: "firstLight", cat: "stat", game: "firstLight (Unity: Solenne)", label: "Stat: an ally that molts from 5 stacks gains action bar", params: [P("amt", "% of a turn", 30, 5, 60, 5)],
      value: (p) => K.shedWorth * (0.25 * pct(p.amt) * K.allyTurn * K.tempoCap), text: (p) => `an ally that molts from 5 stacks gains ${p.amt}% action bar` },
    // Diceroll (Unity): Luck (+8% crit chance, dodge and effect chance; a low die roll spends it), Jinx (the same off an enemy, and resistance), dice and coins.
    { id: "luck", cat: "buff", game: "luck (Unity: Diceroll)", label: "Luck (+crit, dodge and chance; spent on low rolls)", params: [P("n", "Luck", 1, 1, 5)],
      value: (p) => K.diceWorth * p.n * K.luckPP, text: (p) => `gains ${p.n} Luck (up to 5; each +8% crit chance, dodge and effect chance; a low die roll spends it)` },
    { id: "jinx", cat: "debuff", game: "jinx (Unity: Diceroll)", label: "Jinx (-crit, dodge, chance and resistance)", params: [P("n", "Jinx", 1, 1, 5)],
      chance: true, value: (p) => K.diceWorth * p.n * K.jinxPP, text: (p) => `${p.n} Jinx (up to 5, 3 turns each; -8% crit chance, dodge, effect chance and resistance)` },
    { id: "diceHit", cat: "damage", game: "diceHit (Unity: Aurox, Gravitas)", label: "Die roll: damage per pip",
      params: [P("mult", "% ATK per pip", 35, 5, 200, 5), P("drain", "% action bar on 5-6", 0, 0, 60, 5), P("stun", "stun turns on a 6", 0, 0, 2)],
      value: (p) => K.hit * pct(p.mult) * K.dieAvg + pct(p.drain) * K.allyTurn * K.tempoCap * (2 / 6) * K.accuracy + K.allyTurn * p.stun * (1 / 6) * K.accuracy,
      text: (p) => `rolls a die: ${p.mult}% ATK per pip${p.drain ? `; a 5 or 6 drains ${p.drain}% action bar` : ""}${p.stun ? `; a 6 stuns ${turnsTxt(p.stun)}` : ""}` },
    { id: "fanHammer", cat: "damage", game: "fanHammer (Unity: Sixpence)", label: "Die roll: that many shots at random enemies", params: [P("mult", "% ATK a shot", 30, 5, 200, 5)],
      value: (p) => K.hit * pct(p.mult) * K.dieAvg, text: (p) => `rolls a die: that many shots of ${p.mult}% ATK at random enemies` },
    { id: "roulette", cat: "damage", game: "roulette (Unity: Sixpence)", label: "Die roll: 2-6 a big hit, a 1 jams (Luck)", params: [P("mult", "% ATK", 260, 10, 1000, 10), P("n", "Luck on a 1", 3, 0, 5)],
      value: (p) => K.hit * pct(p.mult) * (5.5 / 6) + K.diceWorth * p.n * K.luckPP * (0.5 / 6), text: (p) => `rolls a die: 2 to 6 deals ${p.mult}% ATK; a 1 jams and it gains ${p.n} Luck` },
    { id: "coinFlip", cat: "damage", game: "coinFlip (Unity: Divedenda)", label: "Coin flip: heads a big hit, tails a small one and Luck",
      params: [P("high", "% ATK on heads", 150, 10, 600, 10), P("low", "% ATK on tails", 60, 0, 300, 10), P("n", "Luck on tails", 1, 0, 3)],
      value: (p) => K.hit * (pct(p.high) * 0.6 + pct(p.low) * 0.4) + K.diceWorth * p.n * K.luckPP * 0.4, text: (p) => `flips a coin: heads ${p.high}% ATK; tails ${p.low}% ATK and ${p.n} Luck` },
    { id: "doubleOrNothing", cat: "damage", game: "doubleOrNothing (Unity: Divedenda)", label: "Coin flip: heads hits 2 random enemies, tails Luck",
      params: [P("mult", "% ATK", 120, 10, 600, 10), P("n", "Luck on tails", 2, 0, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + K.aoeDecay) * 0.6 + K.diceWorth * p.n * K.luckPP * 0.4, text: (p) => `flips a coin: heads ${p.mult}% ATK to 2 random enemies; tails ${p.n} Luck` },
    { id: "dividends", cat: "damage", game: "dividends (Unity: Divedenda)", label: "Spend all Luck: a hit, + per Luck spent",
      params: [P("mult", "% ATK", 80, 5, 600, 5), P("per", "% more per Luck", 30, 0, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.luckTypical) - K.diceWorth * K.luckTypical * K.luckPP * 0.3, text: (p) => `spends all its Luck: ${p.mult}% ATK, +${p.per}% for each Luck spent` },
    { id: "shareLuck", cat: "buff", game: "shareLuck (Unity: Fortuna)", label: "Spend all Luck: each target gains that much", params: [],
      value: () => K.diceWorth * K.luckTypical * K.luckPP * 0.8, text: () => `spends all its Luck: each target gains that much` },
    { id: "touchOfGold", cat: "damage", game: "touchOfGold (Unity: Aurox)", label: "A hit, + per Jinx on the target; the Jinx turns to Luck",
      params: [P("mult", "% ATK", 220, 10, 1000, 10), P("per", "% more per Jinx", 40, 0, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.jinxTypical) + K.diceWorth * K.jinxTypical * (K.luckPP - K.jinxPP * 0.5), text: (p) => `${p.mult}% ATK, +${p.per}% for each Jinx on the target; the Jinx turns to its Luck` },
    { id: "finalTally", cat: "damage", game: "finalTally (Unity: Tally)", label: "A hit, + per Jinx on the enemy side",
      params: [P("mult", "% ATK", 120, 10, 1000, 10), P("per", "% more per Jinx", 20, 0, 60, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.jinxTypical * 2.5), text: (p) => `${p.mult}% ATK, +${p.per}% for every Jinx on the enemy side` },
    { id: "wreckingFortune", cat: "damage", game: "wreckingFortune (Unity: Gravitas)", label: "An undodgeable hit; Luck buys a sure crit",
      params: [P("mult", "% ATK", 230, 10, 1000, 10), P("cost", "Luck", 3, 1, 5)],
      value: (p) => K.hit * pct(p.mult) * (1.05 + 0.5 * (1 - K.critRate) * K.critMult) - K.diceWorth * 0.5 * p.cost * K.luckPP * 0.5, text: (p) => `${p.mult}% ATK that can't be dodged; with ${p.cost} Luck it spends them and crits` },
    { id: "gildedGolem", cat: "heal", game: "gildedGolem (Unity: Midas)", label: "Shield of the caster's max HP; attackers gain Jinx",
      params: [P("pct", "% of its max HP", 12, 1, 50), TURNS(2, 4)],
      value: (p) => healPP(p.pct * 1.3) * K.shieldDecay + K.diceWorth * K.jinxPP * 0.6 * p.turns / 2, multiOverheal: true, text: (p) => `a shield of ${p.pct}% of its max HP ${turnsTxt(p.turns)}; whoever hits a Gilded ally gains a Jinx` },
    { id: "luckyVolley", cat: "heal", game: "luckyVolley (Unity: Broadside)", label: "Die roll: that many random allies gain Luck and heal", params: [P("pct", "% max HP a ball", 6, 1, 30)],
      value: (p) => K.dieAvg * (K.diceWorth * K.luckPP + healPP(p.pct) * K.overheal), text: (p) => `rolls a die: that many random allies each gain 1 Luck and heal ${p.pct}% max HP` },
    { id: "goldenClutch", cat: "heal", game: "goldenClutch (Unity: Ovette)", label: "Die roll: a heal per pip; a 6 gives action bar",
      params: [P("pct", "% max HP per pip", 4, 1, 15), P("amt", "% of a turn on a 6", 50, 0, 100, 5)],
      value: (p) => healPP(p.pct * K.dieAvg) * K.overheal + pct(p.amt) * (1 / 6) * K.allyTurn * K.tempoCap, multiOverheal: true, text: (p) => `rolls a die: heals ${p.pct}% max HP per pip; a 6 gives ${p.amt}% action bar` },
    { id: "nestEgg", cat: "buff", game: "nestEgg (Unity: Ovette)", label: "A Golden Egg: a random buff after a while",
      params: [P("amt", "% of the buff", 30, 5, 100, 5), TURNS(2, 3)],
      value: (p) => pct(p.amt) * K.allyTurn * 2 * K.assist * 0.85 * (7 / 6), text: (p) => `a Golden Egg: in ${p.turns} turns it hatches into a ${p.amt}% buff picked by a die (a 6 gives two)` },
    { id: "pullStrings", cat: "stat", game: "pullStrings (Unity: Midas)", label: "Stat: re-roll an ally's 1 or 2", params: [P("n", "re-rolls between its turns", 1, 1, 3)],
      value: (p) => K.diceWorth * p.n * 0.5 * 2.5 * K.hit * 0.35, text: (p) => `${p.n} time(s) between its turns, an ally's die of 1 or 2 is rolled again` },
    { id: "compoundInterest", cat: "stat", game: "compoundInterest (Unity: Fortuna)", label: "Stat: Luck when it holds enough", params: [P("n", "Luck it needs", 3, 1, 5)],
      value: (p) => K.diceWorth * K.luckPP * 0.5 * (6 - p.n) / 3, text: (p) => `holding ${p.n} Luck or more as its turn starts, it gains 1 more` },
    { id: "goldenHands", cat: "stat", game: "goldenHands (Unity: Aurox)", label: "Stat: its crits Jinx the target", params: [P("n", "Jinx", 1, 1, 3)],
      value: (p) => K.diceWorth * p.n * K.jinxPP * K.critRate * 1.5, text: (p) => `its crits give the target ${p.n} Jinx` },
    { id: "heavyPurse", cat: "stat", game: "heavyPurse (Unity: Gravitas)", label: "Stat: +ATK for each Luck it holds", params: [P("amt", "% ATK per Luck", 4, 1, 15)],
      value: (p) => pct(p.amt) * K.luckTypical * K.allyTurn * 0.8, text: (p) => `+${p.amt}% ATK for each Luck it holds` },
    { id: "loadedScales", cat: "stat", game: "loadedScales (Unity: Tally)", label: "Stat: its side's dice never roll under a floor", params: [P("min", "lowest roll", 2, 2, 4)],
      value: (p) => K.diceWorth * (p.min - 1) * 3, text: (p) => `its side's dice never roll under ${p.min}` },
    { id: "luckyEgg", cat: "stat", game: "luckyEgg (Unity: Ovette)", label: "Stat: an ally that rolls a 1 gains Luck", params: [P("n", "Luck", 1, 1, 3)],
      value: (p) => K.diceWorth * p.n * K.luckPP * 0.3, text: (p) => `an ally that rolls a 1 gains ${p.n} Luck` },
    { id: "payout", cat: "stat", game: "payout (Unity: Divedenda)", label: "Stat: action bar when an ally gains Luck", params: [P("amt", "% of a turn", 5, 1, 20)],
      value: (p) => pct(p.amt) * K.allyTurn * K.tempoCap * 1.5, text: (p) => `it gains ${p.amt}% action bar when an ally gains Luck (once a skill)` },
    { id: "lastChamber", cat: "stat", game: "lastChamber (Unity: Sixpence)", label: "Stat: its rolls of 6 hit harder", params: [P("amt", "% more damage", 50, 10, 150, 10)],
      value: (p) => pct(p.amt) * (1 / 6) * K.hit * 1.4, text: (p) => `its rolls of 6 deal ${p.amt}% more damage` },
    { id: "loadedCannons", cat: "stat", game: "loadedCannons (Unity: Broadside)", label: "Stat: its rolls of 1 count higher", params: [P("face", "what a 1 counts as", 6, 2, 6)],
      value: (p) => (p.face - 1) / 6 * 4, text: (p) => `its rolls of 1 count as ${p.face}` },
    // Sewercourt (Unity): Drown deals a share of the target's own DEF for each buff and debuff on it (itself counted, to 8), ignoring DEF; one a fighter.
    { id: "drown", cat: "debuff", game: "drown (Unity: Sewercourt)", label: "Drown (% of the target's DEF per buff and debuff on it, per turn)", params: [P("pct", "% of its DEF, for each buff and debuff on it", 20, 2, 80, 1), TURNS(2, 5)],
      chance: true, value: (p) => K.drownWorth * K.hit * pct(p.pct) * K.drownDef * K.drownCount * p.turns * K.dotDelay, text: (p) => `Drown ${turnsTxt(p.turns)}: each turn ${p.pct}% of its own DEF for each buff and debuff on it (to 8), ignoring DEF` },
    { id: "waterlog", cat: "debuff", game: "waterlog (Unity: Sewercourt)", label: "Weigh down (a DEF buff on an enemy: more for its Drown)", params: [P("amt", "% DEF, on the enemy", 20, 5, 50, 5), TURNS(2, 4)],
      value: (p) => Math.max(5, (K.drownWorth * K.hit * 0.2 * K.drownDef * K.drownCount * ((1 + pct(p.amt)) * (K.drownCount + 1) / K.drownCount - 1) * K.drownOdds - pct(p.amt) * K.defGain * K.allyTurn) * p.turns), text: (p) => `weighs it down: +${p.amt}% DEF ${turnsTxt(p.turns)} (a buff, so one more for its Drown to count)` },
    { id: "extendDrown", cat: "debuff", game: "extendDrown (Unity: Marielle, Fontaine)", label: "Extend Drown", params: [P("turns", "extra turns", 1, 1, 3)],
      value: (p) => K.drownWorth * p.turns * K.hit * 0.2 * K.drownDef * K.drownCount * K.drownOdds * K.dotDelay, text: (p) => `its Drown lasts ${plural(p.turns, "turn")} longer` },
    { id: "drownHit", cat: "damage", game: "drownHit (Unity: Alexandre)", label: "A hit, + % per buff and debuff on the target", params: [P("mult", "% ATK", 150, 10, 1000, 5), P("per", "% more per buff and debuff (to 8)", 15, 0, 60, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.decorTypical), text: (p) => `${p.mult}% ATK damage, +${p.per}% for each buff and debuff on the target (to 8)` },
    { id: "dragUnder", cat: "damage", game: "dragUnder (Unity: Dredge)", label: "A hit; a Drowning target's Drown bites at once", params: [P("mult", "% ATK", 100, 10, 1000, 5), P("pct", "% of the Drown's bite", 100, 10, 300, 5)],
      value: (p) => K.hit * pct(p.mult) + K.drownWorth * pct(p.pct) * K.hit * 0.2 * K.drownDef * K.drownCount * K.drownOdds, text: (p) => `${p.mult}% ATK damage; a Drowning target's Drown bites at once at ${p.pct}% strength` },
    { id: "refract", cat: "damage", game: "refract (Unity: Rosette)", label: "A hit; the target's Drown is copied to the other enemies", params: [P("mult", "% ATK", 170, 10, 1000, 5), P("pct", "% of its Drown copied", 100, 10, 200, 5)],
      value: (p) => K.hit * pct(p.mult) + K.drownWorth * pct(p.pct) * K.hit * 0.2 * K.drownDef * K.drownCount * 2 * K.dotDelay * K.drownOdds * 2.5 * K.accuracy, text: (p) => `${p.mult}% ATK damage; the target's Drown is copied to every other enemy at ${p.pct}% strength` },
    { id: "moat", cat: "stat", game: "moat (Unity: Rill)", label: "Stat: an enemy whose skill hits it gains Drown", params: [P("pct", "% of its DEF, for each buff and debuff", 15, 2, 60, 1), TURNS(2, 4)],
      value: (p) => K.drownWorth * K.hit * pct(p.pct) * K.drownDef * K.drownCount * K.accuracy * 0.5 * p.turns, text: (p) => `an enemy whose skill hits it gains Drown (${p.pct}% DEF, ${plural(p.turns, "turn")})` },
    { id: "bigSplash", cat: "stat", game: "bigSplash (Unity: Deluge)", label: "Stat: when it falls, every enemy gains Drown", params: [P("pct", "% of its DEF, for each buff and debuff", 20, 2, 80, 1), TURNS(2, 4)],
      value: (p) => K.drownWorth * K.hit * pct(p.pct) * K.drownDef * K.drownCount * p.turns * K.dotDelay * K.accuracy * 3 / K.horizon, text: (p) => `when it falls, every enemy gains Drown (${p.pct}% DEF, ${plural(p.turns, "turn")})` },
    { id: "hostess", cat: "stat", game: "hostess (Unity: Marielle)", label: "Stat: an enemy's buffs count again for its Drown", params: [P("n", "more times each buff counts", 1, 1, 2)],
      value: (p) => K.drownWorth * p.n * K.hit * 0.2 * K.drownDef * K.drownCount / K.drownCount * 1.5, text: (p) => `for an enemy's Drown, each of its buffs counts ${plural(p.n, "more time")}` },
    { id: "bedside", cat: "stat", game: "bedside (Unity: Stillheart)", label: "Stat: Drown damage heals the most hurt ally", params: [P("pct", "% of the Drown damage", 30, 5, 100, 5)],
      value: (p) => K.drownWorth * pct(p.pct) * K.hit * 0.2 * K.drownDef * K.drownCount * 1.5 * K.overheal, text: (p) => `when an enemy takes Drown damage, the most hurt ally heals ${p.pct}% of it` },
    { id: "drownBane", cat: "stat", game: "drownBane (Unity: Rosette)", label: "Stat: +% damage to a Drowning enemy", params: [P("amt", "% damage", 15, 1, 60)],
      value: (p) => pct(p.amt) * K.allyTurn * K.drownOdds, text: (p) => `+${p.amt}% damage to a Drowning enemy` },
    { id: "noAir", cat: "stat", game: "noAir (Unity: Belladelle)", label: "Stat: its side's Drown lasts longer", params: [P("turns", "turns longer", 1, 1, 2)],
      value: (p) => K.drownWorth * p.turns * K.hit * 0.2 * K.drownDef * K.drownCount * 0.5, text: (p) => `the Drown its side places lasts ${plural(p.turns, "turn")} longer` },
    { id: "sinker", cat: "stat", game: "sinker (Unity: Dredge)", label: "Stat: +% damage per buff and debuff on the target", params: [P("amt", "% damage for each", 5, 1, 20, 0.5), P("max", "counted at most", 6, 1, 8)],
      value: (p) => pct(p.amt) * Math.min(p.max, K.decorTypical) * K.allyTurn, text: (p) => `+${p.amt}% damage for each buff and debuff on the target (to ${p.max})` },
    { id: "backwash", cat: "stat", game: "backwash (Unity: Alexandre)", label: "Stat: its hits drain a Drowning enemy's action bar", params: [P("pct", "% of a turn", 8, 1, 30)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 1.1 * K.drownOdds * 1.3, text: (p) => `its skill hits drain ${p.pct}% action bar from a Drowning enemy` },
    { id: "highWater", cat: "stat", game: "highWater (Unity: Fontaine)", label: "Stat: an enemy's Drown grows each time it bites", params: [P("amt", "% stronger each turn", 15, 5, 60, 5)],
      value: (p) => K.drownWorth * pct(p.amt) * K.hit * 0.2 * K.drownDef * K.drownCount * 1.2, text: (p) => `an enemy's Drown grows ${p.amt}% stronger each time it bites on its turn` },
    // Winterstrike (Unity): a wind-up skill spends its hero's turn winding up (Exposed: more damage taken, no buff or debuff) and strikes on the next.
    { id: "windUp", cat: "combo", game: "windUp (Unity: Winterstrike)", label: "Cost: the skill winds up for a turn (Exposed), then strikes", ladder: [], params: [P("cost", "more damage taken while winding up, in %", 30, 0, 100, 5)],
      value: (p) => -(K.allyTurn * K.windTurn + pct(p.cost) * K.incomingTurn * K.hitsTaken), text: (p) => `winds up first: that turn it does nothing else and is Exposed (+${p.cost}% damage taken) until the strike lands, on its next turn` },
    { id: "windTaunt", cat: "combo", game: "windTaunt (Unity: Ragnar)", label: "It taunts while it winds up", params: [],
      value: () => 40, text: () => `it taunts while it winds up` },
    { id: "glacier", cat: "damage", game: "glacier (Unity: Ragnar)", label: "A DEF hit, + a share of the damage taken while winding up", params: [P("mult", "% DEF", 240, 10, 1000, 5), P("share", "% of the damage it took while winding up", 50, 5, 100, 5), P("cap", "% of its max HP, at most", 20, 1, 60)],
      value: (p) => K.hit * pct(p.mult) * K.defPerAtk + K.winterWorth * pct(p.share) * K.incomingTurn * 1.5, text: (p) => `${p.mult}% DEF damage, plus ${p.share}% of the damage it took while winding up (at most ${p.cap}% of its max HP)` },
    { id: "paleFire", cat: "heal", game: "paleFire (Unity: Pyra)", label: "Heal the allies a share of the damage the skill dealt", params: [P("share", "% of the damage dealt", 30, 5, 100, 5), P("hit", "% ATK the skill deals in all", 400, 10, 3000, 10)],
      value: (p) => healPP(pct(p.hit) * pct(p.share) * (100 / K.hpPerAtk) * 0.6) * K.overheal, text: (p) => `heals the allies ${p.share}% of the damage this skill dealt, shared between them` },
    { id: "knitWard", cat: "heal", game: "knitWard (Unity: Ylva)", label: "Shield; a winding ally is no longer Exposed", params: [P("pct", "% max HP", 14, 1, 100), TURNS(2, 4)],
      value: (p) => healPP(p.pct) * K.shieldDecay + K.winterWorth * K.woundOdds * 0.3 * K.incomingTurn * K.hitsTaken, text: (p) => `shield for ${p.pct}% max HP ${turnsTxt(p.turns)}; an ally that is winding up is no longer Exposed` },
    { id: "wheelGuard", cat: "buff", game: "wheelGuard (Unity: Ragnar)", label: "Buff: take a share of the hits on Exposed allies", params: [P("share", "% of the hit", 50, 5, 80, 5), TURNS(2, 4)],
      value: (p) => K.winterWorth * pct(p.share) * K.incomingTurn * K.hitsTaken * p.turns * K.woundOdds * 2 * 0.5, text: (p) => `takes ${p.share}% of the damage aimed at Exposed allies ${turnsTxt(p.turns)}` },
    { id: "bloodied", cat: "stat", game: "bloodied (Unity: Brynhild)", label: "Stat: its wound-up strike grows for each hit taken while winding up", params: [P("amt", "% damage for each hit", 15, 1, 60), P("max", "hits counted at most", 3, 1, 5)],
      value: (p) => K.winterWorth * pct(p.amt) * Math.min(p.max, K.hitsTaken * 1.3) * K.woundStrike * K.woundOwn, text: (p) => `each hit it takes while winding up adds ${p.amt}% to the strike (up to ${plural(p.max, "hit")})` },
    { id: "thickIce", cat: "stat", game: "thickIce (Unity: Ragnar)", label: "Stat: Exposed costs it less", params: [P("cut", "% less", 50, 10, 75, 5)],
      value: (p) => K.winterWorth * pct(p.cut) * 0.3 * K.incomingTurn * K.hitsTaken * K.woundOdds * 2, text: (p) => `Exposed costs it ${p.cut}% less` },
    { id: "keepingTime", cat: "stat", game: "keepingTime (Unity: Torvald)", label: "Stat: its side's wound-up strikes deal more", params: [P("amt", "% damage", 10, 1, 50)],
      value: (p) => K.winterWorth * pct(p.amt) * K.woundStrike * (K.releases + K.woundOwn), text: (p) => `its side's wound-up strikes deal ${p.amt}% more` },
    { id: "clenched", cat: "stat", game: "clenched (Unity: Molar)", label: "Stat: it takes a share of the hits on Exposed allies", params: [P("share", "% of the hit", 30, 5, 60, 5)],
      value: (p) => K.winterWorth * pct(p.share) * K.incomingTurn * K.hitsTaken * K.woundOdds * 2 * 0.5, text: (p) => `it takes ${p.share}% of the damage aimed at an Exposed ally` },
    { id: "deepLungs", cat: "stat", game: "deepLungs (Unity: Bjorn)", label: "Stat: a fighter of its side that releases a wound-up strike heals", params: [P("pct", "% of its max HP", 8, 1, 40)],
      value: (p) => K.winterWorth * healPP(p.pct) * (K.releases + K.woundOwn) * K.overheal, text: (p) => `a fighter of its side that releases a wound-up strike heals ${p.pct}% of its max HP` },
    { id: "brazier", cat: "stat", game: "brazier (Unity: Pyra)", label: "Stat: a fighter of its side that starts winding up gains a shield", params: [P("pct", "% of the holder's max HP", 8, 1, 40)],
      value: (p) => K.winterWorth * healPP(p.pct) * (K.releases + K.woundOwn) * K.shieldDecay, text: (p) => `a fighter of its side that starts winding up gains a shield of ${p.pct}% of this hero's max HP for 2 turns` },
    { id: "followThrough", cat: "stat", game: "followThrough (Unity: Eira)", label: "Stat: action bar after releasing a wound-up strike", params: [P("pct", "% of a turn", 30, 5, 100, 5)],
      value: (p) => K.winterWorth * pct(p.pct) * K.allyTurn * K.tempoCap * K.woundOwn, text: (p) => `after releasing a wound-up strike it gains ${p.pct}% action bar` },
    { id: "winterHide", cat: "stat", game: "winterHide (Unity: Ylva)", label: "Stat: an ally that starts winding up gains action bar", params: [P("pct", "% of a turn", 10, 5, 50, 5)],
      value: (p) => K.winterWorth * pct(p.pct) * K.allyTurn * K.tempoCap * K.releases, text: (p) => `an ally that starts winding up gains ${p.pct}% action bar` },
    { id: "packFollows", cat: "stat", game: "packFollows (Unity: Ulfrick)", label: "Stat: it hits the target of an ally's wound-up strike", params: [P("mult", "% ATK", 50, 10, 300, 5)],
      value: (p) => K.winterWorth * K.hit * pct(p.mult) * K.releases, text: (p) => `when an ally releases a wound-up strike, it hits the same target for ${p.mult}% ATK` },
    // Lightseeker (Unity): the Quarry is the enemy with the most max HP (a boss, always); a Lightseeker's skill that hits it leaves a Daylight
    // (+2% damage taken and 8% of its DEF ignored, up to 10, neither buff nor debuff). Charging: a boss that announced its heavy skill, a hero winding up.
    { id: "kindle", cat: "combo", game: "kindle (Unity: Marigold)", label: "More Daylight on the Quarry", params: [P("n", "more Daylight", 1, 1, 3)],
      value: (p) => K.lightWorth * p.n * K.daylightPP * K.quarryOdds, text: (p) => `leaves ${p.n} more Daylight on the Quarry` },
    { id: "noonday", cat: "debuff", game: "noonday (Unity: Marigold)", label: "The Quarry's Daylight adds twice the damage taken", params: [TURNS(2, 3)],
      value: (p) => K.lightWorth * K.daylightTypical * 0.02 * K.allyTurn * K.focus * p.turns * K.assist, text: (p) => `its Daylight adds twice the damage taken ${turnsTxt(p.turns)}` },
    { id: "sedate", cat: "debuff", game: "sedate (Unity: Doc)", label: "It loses its ATK buffs", params: [],
      value: () => 10, text: () => `it loses its ATK buffs` },
    { id: "layOpen", cat: "damage", game: "layOpen (Unity: Rafe)", label: "Damage, + for each Daylight on the target", params: [P("mult", "% ATK", 260, 10, 1000, 5), P("per", "% more for each Daylight", 8, 1, 20)],
      value: (p) => K.quarryHit * K.hit * pct(p.mult) * (1 + K.lightWorth * pct(p.per) * K.daylightTypical), text: (p) => `${p.mult}% ATK damage, +${p.per}% for each Daylight on it` },
    { id: "sunGuard", cat: "debuff", game: "sunGuard (Unity: Alistair)", label: "The target deals less damage (not resisted)", params: [P("amt", "% less damage", 25, 5, 50, 5), TURNS(2, 3)],
      value: (p) => pct(p.amt) * K.incomingTurn * p.turns * 1.2, text: (p) => `it deals ${p.amt}% less damage ${turnsTxt(p.turns)}` },
    { id: "sunbreaker", cat: "damage", game: "sunbreaker (Unity: Reginald)", label: "Damage, tripled against a shield", params: [P("mult", "% ATK", 280, 10, 1000, 5), P("shield", "% of the damage against a shield", 300, 150, 500, 50), P("pct", "% of a turn when the shield breaks", 30, 5, 100, 5)],
      value: (p) => K.quarryHit * K.hit * pct(p.mult) + K.lightWorth * 0.15 * (K.hit * pct(p.mult) * 0.5 + pct(p.pct) * K.allyTurn * K.tempoCap), text: (p) => `${p.mult}% ATK damage, ${p.shield}% of it against a shield; if the shield breaks it gains ${p.pct}% action bar` },
    { id: "grapeshot", cat: "damage", game: "grapeshot (Unity: Archibald)", label: "Damage to the Quarry, a share of it to every other enemy", params: [P("mult", "% ATK", 190, 10, 1000, 5), P("share", "% of that to every other enemy", 60, 10, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * (K.quarryHit + pct(p.share) * (aoe(7) - 1)), text: (p) => `${p.mult}% ATK damage, and ${p.share}% of that to every other enemy` },
    { id: "breakingShot", cat: "damage", game: "breakingShot (Unity: Elowen)", label: "Damage, + against a charging enemy; a boss's charge breaks", params: [P("mult", "% ATK", 210, 10, 1000, 5), P("bonus", "% more against a charging enemy", 50, 10, 150, 5), P("turns", "turns the broken skill goes back on cooldown", 1, 1, 2)],
      value: (p) => K.quarryHit * K.hit * pct(p.mult) * (1 + K.lightWorth * K.chargeOdds * pct(p.bonus)) + K.lightWorth * K.chargeOdds * 60 * p.turns, text: (p) => `${p.mult}% ATK damage, +${p.bonus}% against a charging enemy; a boss's charge breaks (its skill goes back on cooldown for ${plural(p.turns, "turn")})` },
    { id: "sunWall", cat: "heal", game: "sunWall (Unity: Valencia)", label: "Shield (% of the caster's max HP), doubled while an enemy charges", params: [P("pct", "% of its own max HP", 15, 1, 60), TURNS(2, 3)],
      value: (p) => healPP(p.pct) * 1.2 * K.shieldDecay * (1 + K.lightWorth * K.chargeOdds), multiOverheal: true, text: (p) => `shield for ${p.pct}% of this hero's max HP ${turnsTxt(p.turns)}, doubled while an enemy is charging` },
    { id: "soak", cat: "buff", game: "soak (Unity: Wellington)", label: "Buff: take a share of what the Quarry deals to allies", params: [P("share", "% of the hit", 50, 5, 80, 5), TURNS(2, 3)],
      value: (p) => K.lightWorth * pct(p.share) * K.incomingTurn * K.hitsTaken * p.turns * K.quarryOdds * 0.5, text: (p) => `takes ${p.share}% of the damage the Quarry deals to its allies ${turnsTxt(p.turns)}` },
    { id: "vigil", cat: "stat", game: "vigil (Unity: Marigold)", label: "Stat: a shield on every ally when an enemy starts charging", params: [P("pct", "% of the holder's max HP", 10, 1, 40)],
      value: (p) => K.lightWorth * healPP(p.pct) * 3 * K.shieldDecay * K.chargeOdds, text: (p) => `when an enemy starts charging, every ally gains a shield of ${p.pct}% of this hero's max HP for 2 turns` },
    { id: "longShift", cat: "stat", game: "longShift (Unity: Doc)", label: "Stat: heals every ally each of its turns, late in the fight", params: [P("pct", "% max HP", 3, 1, 15), P("from", "from this turn of its own", 10, 4, 20)],
      value: (p) => K.lightWorth * healPP(p.pct) * 3 * K.overheal * 0.15, text: (p) => `from its turn ${p.from} on, every ally heals ${p.pct}% of its max HP at the start of each of its turns` },
    { id: "giantKiller", cat: "stat", game: "giantKiller (Unity: Rafe)", label: "Stat: +crit chance against an enemy with more max HP", params: [P("amt", "% crit chance", 25, 1, 60)],
      value: (p) => pct(p.amt) * K.critMult * K.allyTurn * 0.6, text: (p) => `+${p.amt}% crit chance against an enemy with more max HP than it` },
    { id: "unbowed", cat: "stat", game: "unbowed (Unity: Alistair)", label: "Stat: −% damage from an enemy with more max HP", params: [P("amt", "% less damage", 20, 1, 50)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * 0.35, text: (p) => `it takes ${p.amt}% less damage from an enemy with more max HP than it` },
    { id: "inRhythm", cat: "stat", game: "inRhythm (Unity: Reginald)", label: "Stat: +% damage for each skill in a row on the same enemy", params: [P("amt", "% damage for each", 6, 1, 20), P("max", "skills counted at most", 5, 1, 8)],
      value: (p) => pct(p.amt) * K.allyTurn * Math.min(p.max, 1.5), text: (p) => `each skill in a row on the same enemy deals ${p.amt}% more (up to ${plural(p.max, "skill")})` },
    { id: "watchful", cat: "stat", game: "watchful (Unity: Elowen)", label: "Stat: action bar when an enemy starts charging", params: [P("pct", "% of a turn", 30, 5, 100, 5)],
      value: (p) => K.lightWorth * pct(p.pct) * K.allyTurn * K.tempoCap * K.chargeOdds, text: (p) => `when an enemy starts charging, it gains ${p.pct}% action bar` },
    { id: "twinShields", cat: "stat", game: "twinShields (Unity: Valencia)", label: "Stat: the first hit between its turns is −% weaker", params: [P("amt", "% weaker", 30, 5, 60, 5)],
      value: (p) => pct(p.amt) * K.incomingTurn * 0.6, text: (p) => `the first hit it takes between its turns is ${p.amt}% weaker` },
    { id: "wellPadded", cat: "stat", game: "wellPadded (Unity: Wellington)", label: "Stat: −% damage from the Quarry", params: [P("amt", "% less damage", 20, 1, 50)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * K.quarryOdds, text: (p) => `it takes ${p.amt}% less damage from the Quarry` },
    // Luxworks (Unity): a Flare burns at the start of each of its holder's turns for a share of its LIGHTER's max HP, times the holder's HP share
    // (never read under 20%), ignoring DEF. A debuff: resisted, cleansed. Up to 3 on a fighter, one from each hero.
    { id: "flared", cat: "debuff", game: "flared (Unity: Luxworks)", label: "Flare (% of the caster's max HP per turn, times the target's HP share)", params: [P("pct", "% of its own max HP", 10.5, 0.5, 40, 0.5), TURNS(2, 5)],
      chance: true, value: (p) => K.flareWorth * K.hit * pct(p.pct) * K.hpPerAtk * K.flareRead * p.turns * K.dotDelay, text: (p) => `Flare ${turnsTxt(p.turns)}: each turn ${p.pct}% of this hero's max HP, times its own HP share (never under 20%), ignoring DEF` },
    { id: "chandelier", cat: "debuff", game: "chandelier (Unity: Lumina)", label: "Flare; an enemy already Flared also loses ATK", params: [P("pct", "% of its own max HP", 14, 0.5, 40, 0.5), P("amt", "% ATK down", 20, 5, 50, 5), TURNS(2, 4)],
      chance: true, value: (p) => K.flareWorth * K.hit * pct(p.pct) * K.hpPerAtk * K.flareRead * p.turns * K.dotDelay + K.flareOdds * pct(p.amt) * K.incomingTurn * p.turns * 1.2, text: (p) => `Flare ${turnsTxt(p.turns)} (${p.pct}% of this hero's max HP); an enemy already Flared also loses ${p.amt}% ATK` },
    { id: "crescendo", cat: "damage", game: "crescendo (Unity: Melody)", label: "Damage and a Flare; on an enemy already Flared its Flares tick at once instead", params: [P("mult", "% ATK", 110, 10, 1000, 5), P("pct", "% of its own max HP", 17.5, 0.5, 40, 0.5), TURNS(3, 5)],
      value: (p) => K.hit * pct(p.mult) + (1 - K.flareOdds) * K.accuracy * K.flareWorth * K.hit * pct(p.pct) * K.hpPerAtk * K.flareRead * p.turns * K.dotDelay + K.flareOdds * K.flareTypical * K.flareWorth * K.hit * pct(K.flareSize) * K.hpPerAtk * K.flareRead * 1 * K.dotDelay, text: (p) => `${p.mult}% ATK damage and a Flare ${turnsTxt(p.turns)} (${p.pct}% of this hero's max HP); on an enemy already Flared, its Flares burn at once instead` },
    { id: "overcharge", cat: "damage", game: "overcharge (Unity: Wattson)", label: "Damage, + by the target's HP share; its Flares last again", params: [P("mult", "% ATK", 240, 10, 1000, 5), P("bonus", "% more at full target HP", 60, 10, 150, 5), TURNS(2, 4)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.bonus) * K.flareRead) + K.flareOdds * K.flareTypical * K.flareWorth * K.hit * pct(K.flareSize) * K.hpPerAtk * K.flareRead * 1 * K.dotDelay, text: (p) => `${p.mult}% ATK damage, up to +${p.bonus}% the more HP the target has; its Flares last at least ${plural(p.turns, "turn")} again` },
    { id: "blownFuse", cat: "damage", game: "blownFuse (Unity: Junker)", label: "Damage; the target's Flares go out for all they had left, at full HP", params: [P("mult", "% ATK", 200, 10, 1000, 5)],
      value: (p) => K.hit * pct(p.mult) + K.flareOdds * K.flareTypical * K.flareWorth * K.hit * pct(K.flareSize) * K.hpPerAtk * 1.5 * (1 - 0.5 * K.flareRead), text: (p) => `${p.mult}% ATK damage; the target's Flares go out and deal all they had left, as if it stood at full HP` },
    { id: "highWire", cat: "damage", game: "highWire (Unity: Electra)", label: "Damage; on a target above 75% HP a Flare, and dodge for itself", params: [P("mult", "% ATK", 210, 10, 1000, 5), P("pct", "% of its own max HP", 21, 0.5, 40, 0.5), P("amt", "% dodge", 30, 5, 75, 5), TURNS(2, 4)],
      value: (p) => K.hit * pct(p.mult) + K.freshOdds * (K.accuracy * K.flareWorth * K.hit * pct(p.pct) * K.hpPerAtk * K.flareRead * p.turns * K.dotDelay / K.flareRead + pct(p.amt) * K.incomingTurn * K.hitsTaken * p.turns), text: (p) => `${p.mult}% ATK damage; if the target was above 75% HP: a Flare ${turnsTxt(p.turns)} (${p.pct}% of this hero's max HP), and +${p.amt}% dodge for itself` },
    { id: "heartlight", cat: "heal", game: "heartlight (Unity: Cogsworth)", label: "Shield (% of the caster's max HP); allies' Flares are lit from the caster's max HP", params: [P("pct", "% of its own max HP", 12, 1, 60), TURNS(2, 3)],
      value: (p) => healPP(p.pct) * 1.2 * K.shieldDecay + 0.1 * K.flareWorth * K.hit * pct(K.flareSize * 0.75) * K.hpPerAtk * K.flareRead * 2 * K.dotDelay * p.turns, multiOverheal: true, text: (p) => `shield for ${p.pct}% of this hero's max HP, and ${turnsTxt(p.turns)} the Flares they light are taken from this hero's max HP if it is higher` },
    { id: "brightIdea", cat: "heal", game: "brightIdea (Unity: Penny)", label: "Shield (% of the caster's max HP)", params: [P("pct", "% of its own max HP", 10, 1, 60), TURNS(2, 3)],
      value: (p) => healPP(p.pct) * K.shieldDecay, multiOverheal: true, text: (p) => `shield for ${p.pct}% of this hero's max HP ${turnsTxt(p.turns)}` },
    { id: "clear", cat: "heal", game: "clear (Unity: Volt)", label: "Heal; every Flare that ally lit ticks at once", params: [P("pct", "% max HP", 35, 1, 100)],
      value: (p) => healPP(p.pct) + K.flareOdds * K.flareTypical * K.flareWorth * K.hit * pct(K.flareSize) * K.hpPerAtk * K.flareRead * 1 * K.dotDelay, multiOverheal: true, text: (p) => `heal ${p.pct}% max HP, and every Flare that ally lit burns at once` },
    { id: "sunnyDisposition", cat: "heal", game: "sunnyDisposition (Unity: Penny)", label: "Heal; an ally brought above 80% HP gains ATK", params: [P("pct", "% max HP", 14, 1, 100), P("amt", "% ATK", 20, 5, 60, 5), TURNS(2, 3)],
      value: (p) => healPP(p.pct) + 0.4 * pct(p.amt) * K.allyTurn * p.turns * K.assist, multiOverheal: true, text: (p) => `heal ${p.pct}% max HP; an ally brought above 80% HP gains +${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "glassHarmony", cat: "stat", game: "glassHarmony (Unity: Melody)", label: "Stat: its Flares deal more to an enemy above 75% HP", params: [P("amt", "% more", 30, 5, 100, 5)],
      value: (p) => pct(p.amt) * K.freshOdds * 1.5 * K.flareWorth * K.hit * pct(K.flareSize) * K.hpPerAtk * K.flareRead * 2 * K.dotDelay, text: (p) => `its Flares deal ${p.amt}% more to an enemy above 75% HP` },
    { id: "pilotLight", cat: "stat", game: "pilotLight (Unity: Cogsworth)", label: "Stat: each turn, a Flare on the enemy with the highest HP share", params: [P("pct", "% of its own max HP", 10.5, 0.5, 40, 0.5), TURNS(1, 3)],
      value: (p) => K.accuracy * K.flareWorth * K.hit * pct(p.pct) * K.hpPerAtk * K.flareRead * p.turns * K.dotDelay / K.flareRead * 0.9, text: (p) => `at the start of each of its turns the enemy with the highest HP share is Flared (${p.pct}% of this hero's max HP, ${plural(p.turns, "turn")})` },
    { id: "arcLamp", cat: "stat", game: "arcLamp (Unity: Wattson)", label: "Stat: +crit chance against an enemy above 75% HP", params: [P("amt", "% crit chance", 25, 1, 60)],
      value: (p) => pct(p.amt) * K.critMult * K.allyTurn * K.freshOdds, text: (p) => `+${p.amt}% crit chance against an enemy above 75% HP` },
    { id: "headOfSteam", cat: "stat", game: "headOfSteam (Unity: Baron)", label: "Stat: -% damage from a Flared enemy", params: [P("amt", "% less damage", 20, 1, 50)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * K.flareOdds, text: (p) => `it takes ${p.amt}% less damage from a Flared enemy` },
    { id: "scrapHeap", cat: "stat", game: "scrapHeap (Unity: Junker)", label: "Stat: action bar when a Flared enemy falls", params: [P("pct", "% of a turn", 30, 5, 100, 5)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 0.15, text: (p) => `when a Flared enemy falls, it gains ${p.pct}% action bar` },
    { id: "belle", cat: "stat", game: "belle (Unity: Lumina)", label: "Stat: its side's Flares last longer", params: [P("turns", "turns longer", 1, 1, 2)],
      value: (p) => p.turns * 1.5 * 0.8 * K.flareWorth * K.hit * pct(K.flareSize * 0.85) * K.hpPerAtk * K.flareRead * 1 * K.dotDelay, text: (p) => `the Flares its side lights last ${plural(p.turns, "turn")} longer` },
    { id: "lanternTank", cat: "stat", game: "lanternTank (Unity: Volt)", label: "Stat: its overheal becomes a shield", params: [P("share", "% of the overheal", 100, 10, 100, 5), P("cap", "% of the ally's max HP at most", 10, 1, 40)],
      value: (p) => pct(p.share) * healPP(p.cap) * K.shieldDecay * 0.3, text: (p) => `what its heals have over becomes a shield, up to ${p.cap}% of the ally's max HP` },
    { id: "brightSide", cat: "stat", game: "brightSide (Unity: Penny)", label: "Stat: allies above 80% HP take less damage", params: [P("amt", "% less damage", 10, 1, 40)],
      value: (p) => pct(p.amt) * K.incomingTurn * 3 * 0.35, text: (p) => `allies above 80% HP take ${p.amt}% less damage` },
    // Thunderhorn (Unity): a chain is lightning that jumps to the nearest enemy not yet hit, each jump 70% of the hit before. Lightning that hits a
    // Charged enemy (a debuff: resisted, cleansed) jumps on for free at full strength, and the Charge is used up.
    { id: "charged", cat: "debuff", game: "charged (Unity: Thunderhorn)", label: "Charged (lightning that hits it jumps on for free, at full strength)", params: [TURNS(2, 4)],
      chance: true, value: (p) => K.chargePP * (0.7 + 0.15 * p.turns), text: (p) => `Charged ${turnsTxt(p.turns)}: lightning that hits it jumps on for free, at full strength (the Charge is used up)` },
    { id: "chain", cat: "damage", game: "chain (Unity: Thunderhorn)", label: "Chain lightning (% ATK, jumps at 70% each)", params: [P("mult", "% ATK", 110, 10, 1000, 5), P("jumps", "jumps", 1, 1, 6)],
      value: (p) => chainPP(K.hit * pct(p.mult), p.jumps), text: (p) => `${p.mult}% ATK lightning that chains: ${plural(p.jumps, "jump")}, each to the nearest enemy not yet hit, at 70% of the hit before` },
    { id: "forkedArrow", cat: "damage", game: "forkedArrow (Unity: Zeraya)", label: "Chain lightning; each enemy it fells adds a jump", params: [P("mult", "% ATK", 190, 10, 1000, 5), P("jumps", "jumps", 3, 1, 6)],
      value: (p) => chainPP(K.hit * pct(p.mult), p.jumps) * 1.05, text: (p) => `${p.mult}% ATK lightning that chains (${plural(p.jumps, "jump")}, each at 70% of the hit before); each enemy it fells adds a jump` },
    { id: "thunderYoke", cat: "damage", game: "thunderYoke (Unity: Torvak)", label: "Chain lightning of DEF; everyone it reaches is Charged", params: [P("mult", "% DEF", 160, 10, 1000, 5), P("jumps", "jumps", 2, 1, 6), TURNS(2, 4)],
      value: (p) => chainPP(K.hit * pct(p.mult) * K.defPerAtk, p.jumps) + K.chargePP * (0.7 + 0.15 * p.turns) * (1 + p.jumps * K.chainReach), text: (p) => `${p.mult}% DEF lightning that chains (${plural(p.jumps, "jump")}, each at 70% of the hit before); every enemy it reaches is Charged ${turnsTxt(p.turns)}` },
    { id: "thunderclap", cat: "damage", game: "thunderclap (Unity: Knuckles)", label: "Chain lightning; each enemy it reaches loses action bar", params: [P("mult", "% ATK", 210, 10, 1000, 5), P("jumps", "jumps", 4, 1, 6), P("drain", "% of a turn", 15, 5, 50, 5)],
      value: (p) => chainPP(K.hit * pct(p.mult), p.jumps) + pct(p.drain) * K.allyTurn * K.tempoCap * (1 + K.aoeDecay * p.jumps * K.chainReach), text: (p) => `${p.mult}% ATK lightning that chains (${plural(p.jumps, "jump")}, each at 70% of the hit before); each enemy it reaches loses ${p.drain}% action bar` },
    { id: "thunderCannon", cat: "damage", game: "thunderCannon (Unity: Brakka)", label: "Chain lightning that grows with each jump", params: [P("mult", "% ATK", 150, 10, 1000, 5), P("jumps", "jumps", 4, 1, 6), P("grow", "% harder each jump", 15, 0, 50, 5)],
      value: (p) => chainPP(K.hit * pct(p.mult), p.jumps, 1 + pct(p.grow)), text: (p) => `${p.mult}% ATK lightning that chains (${plural(p.jumps, "jump")}); each jump hits ${p.grow}% harder than the hit before` },
    { id: "skysWrath", cat: "damage", game: "skysWrath (Unity: Zoltan)", label: "Chain lightning through every enemy; a share of its damage heals every ally", params: [P("mult", "% ATK", 180, 10, 1000, 5), P("share", "% of its damage", 25, 5, 100, 5)],
      value: (p) => chainPP(K.hit * pct(p.mult), 5) + K.thunderWorth * healPP(pct(p.mult) * (1 + chainSum(5, K.chainStep)) * pct(p.share) * (100 / K.hpPerAtk) * 0.6) * K.overheal * aoe(7), text: (p) => `${p.mult}% ATK lightning that chains through every enemy once (each jump at 70% of the hit before); every ally heals ${p.share}% of the damage it did` },
    { id: "drumroll", cat: "damage", game: "drumroll (Unity: Knuckles)", label: "Hits on random enemies, each may leave its target Charged", params: [P("mult", "% ATK a hit", 55, 5, 500, 5), P("hits", "hits", 4, 2, 8), P("odds", "% chance to Charge", 50, 5, 100, 5), TURNS(2, 4)],
      value: (p) => K.hit * pct(p.mult) * p.hits + p.hits * pct(p.odds) * K.accuracy * K.chargePP * (0.7 + 0.15 * p.turns), text: (p) => `${p.hits} hits of ${p.mult}% ATK on random enemies; each has a ${p.odds}% chance to leave its target Charged ${turnsTxt(p.turns)}` },
    { id: "stormTotem", cat: "buff", game: "stormTotem (Unity: Grovan)", label: "Storm Totem (its chains make more jumps)", params: [P("jumps", "more jumps", 2, 1, 3), TURNS(2, 4)],
      value: (p) => p.turns * K.chainOwn * K.hit * 1.5 * K.aoeDecay * (chainSum(3 + p.jumps, K.chainStep) - chainSum(3, K.chainStep)), text: (p) => `${turnsTxt(p.turns)} its chains make ${plural(p.jumps, "more jump")}` },
    { id: "struckOak", cat: "buff", game: "struckOak (Unity: Timber)", label: "Struck Oak (a hit on it sends lightning back at the attacker)", params: [P("pct", "% of its own max HP", 10, 0.5, 40, 0.5), P("jumps", "jumps", 1, 0, 4), TURNS(2, 4)],
      value: (p) => p.turns * K.hitsTaken * 1.5 * chainPP(K.hit * pct(p.pct) * K.hpPerAtk, p.jumps), text: (p) => `${turnsTxt(p.turns)}, each hit on it sends lightning back at the attacker: ${p.pct}% of this hero's max HP, ${plural(p.jumps, "jump")}` },
    { id: "lightningRod", cat: "stat", game: "lightningRod (Unity: Torren)", label: "Stat: the first enemy to hit it between its turns is Charged", params: [TURNS(2, 4)],
      value: (p) => K.accuracy * K.chargePP * (0.7 + 0.15 * p.turns) * 0.9, text: (p) => `the first enemy to hit it between its turns is Charged for ${plural(p.turns, "turn")}` },
    { id: "earthed", cat: "stat", game: "earthed (Unity: Gromm)", label: "Stat: -% damage from a Charged enemy", params: [P("amt", "% less damage", 15, 1, 50)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * K.chargedOdds, text: (p) => `it takes ${p.amt}% less damage from a Charged enemy` },
    { id: "oldBark", cat: "stat", game: "oldBark (Unity: Timber)", label: "Stat: -% damage below half HP", params: [P("amt", "% less damage", 20, 1, 50)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * 0.45, text: (p) => `it takes ${p.amt}% less damage below half HP` },
    { id: "stormEye", cat: "stat", game: "stormEye (Unity: Zeraya)", label: "Stat: +crit chance against a Charged enemy", params: [P("amt", "% crit chance", 15, 1, 60)],
      value: (p) => pct(p.amt) * K.critMult * K.allyTurn * K.chargedOdds, text: (p) => `+${p.amt}% crit chance against a Charged enemy` },
    { id: "backbeat", cat: "stat", game: "backbeat (Unity: Knuckles)", label: "Stat: action bar for each jump of its lightning", params: [P("pct", "% of a turn", 5, 1, 25)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 0.8, text: (p) => `it gains ${p.pct}% action bar for each jump of its lightning` },
    { id: "fullCharge", cat: "stat", game: "fullCharge (Unity: Brakka)", label: "Stat: +% damage for each Charged enemy", params: [P("amt", "% more damage each", 8, 1, 30), P("cap", "% at most", 40, 5, 100, 5)],
      value: (p) => pct(Math.min(p.cap, p.amt * 1.5)) * K.allyTurn, text: (p) => `+${p.amt}% damage for each enemy Charged as its skill begins (up to ${p.cap}%)` },
    { id: "stormCrown", cat: "stat", game: "stormCrown (Unity: Zoltan)", label: "Stat: each jump of its side's lightning heals the most hurt ally", params: [P("pct", "% of its own max HP", 3, 0.5, 15, 0.5)],
      value: (p) => healPP(p.pct) * K.sideJumps * K.overheal, text: (p) => `each time its side's lightning jumps, the most hurt ally heals ${p.pct}% of this hero's max HP` },
    // Scarletpowder (Unity): a Blast hits its target and every enemy beside it for half, each an ordinary hit; the hero who sets one off loses 6% of its own max HP
    // (backblast: no DEF, shields first, never the last HP). A Bomb is a debuff on a 2-turn fuse (resisted, cleansed, one to a fighter): a Blast of 450% of its planter's
    // ATK (DEF for a frontline tank) with no backblast when the fuse runs out, or at once, half again as strong and with a backblast for the hero who sets it off.
    // A Bomb whose holder falls goes off on the enemies beside it for half, with no backblast.
    { id: "bomb", cat: "debuff", game: "bomb (Unity: Scarletpowder)", label: "Bomb (a Blast of 450% ATK when its 2-turn fuse runs out)", params: [],
      chance: true, value: () => K.scarletWorth * K.bombPP, text: () => `sticks a Bomb on the target (a Blast of 450% of this hero's ATK when its 2-turn fuse runs out)` },
    { id: "bombs", cat: "debuff", game: "bombs (Unity: Oleon, Antoine)", label: "Bombs on several enemies (the ones without one first)", params: [P("count", "enemies", 2, 1, 5)],
      value: (p) => K.scarletWorth * K.bombPP * K.accuracy * p.count * 0.9, text: (p) => `sticks a Bomb on ${p.count} ${Number(p.count) === 1 ? "enemy" : "enemies"} (the ones without one first)` },
    { id: "blast", cat: "damage", game: "blast (Unity: Scarletpowder)", label: "Blast (% ATK, half to the enemies beside the target; a backblast)", params: [P("mult", "% ATK", 140, 10, 1000, 5)],
      value: (p) => blastPP(K.hit * pct(p.mult)) - backblastPP(), text: (p) => `a ${p.mult}% ATK Blast (half to each enemy beside the target; a backblast)` },
    { id: "blastDef", cat: "damage", game: "blastDef (Unity: Pierre)", label: "Blast of DEF (half to the enemies beside the target; a backblast)", params: [P("mult", "% DEF", 200, 10, 1000, 5)],
      value: (p) => blastPP(K.hit * pct(p.mult) * K.defPerAtk) - backblastPP(), text: (p) => `a ${p.mult}% DEF Blast (half to each enemy beside the target; a backblast)` },
    { id: "bigOne", cat: "damage", game: "bigOne (Unity: Nicolas)", label: "Blast that reaches every enemy; several backblasts at once", params: [P("mult", "% ATK", 220, 10, 1000, 5), P("times", "backblasts", 3, 1, 5)],
      value: (p) => blastPP(K.hit * pct(p.mult), 4) - backblastPP(p.times), text: (p) => `a ${p.mult}% ATK Blast that reaches every enemy (half to all but the target); ${plural(p.times, "backblast")} at once` },
    { id: "coronation", cat: "damage", game: "coronation (Unity: Oleon)", label: "Sets off every Bomb on the enemy side, then a Blast that grows with each", params: [P("mult", "% ATK", 180, 10, 1000, 5), P("add", "% ATK more for each Bomb", 30, 0, 200, 5)],
      value: (p) => K.fieldBombs * (blastPP(K.hit * K.bombBlast * K.setOff) - K.scarletWorth * K.bombPP * 0.6) + blastPP(K.hit * pct(p.mult + p.add * K.fieldBombs)) - backblastPP(1.7),
      text: (p) => `sets off every Bomb on the enemy side (one backblast for them all), then a ${p.mult}% ATK Blast on the enemy with the most HP left, +${p.add}% ATK for each Bomb set off` },
    { id: "setOff", cat: "damage", game: "setOff (Unity: Jean)", label: "Sets off the target's Bomb (% of its strength; a backblast)", params: [P("pct", "% of the Bomb's strength", 100, 50, 400, 5)],
      value: (p) => K.bombHeld * setOffPP(pct(p.pct)), text: (p) => `sets off the target's Bomb${Number(p.pct) === 100 ? "" : ` at ${p.pct}% strength`} (a backblast)` },
    { id: "trickShot", cat: "damage", game: "trickShot (Unity: Juliette)", label: "Sets off the target's Bomb stronger, or sticks one where there is none", params: [P("pct", "% of the Bomb's strength", 150, 50, 400, 5)],
      value: (p) => K.bombHeld * setOffPP(pct(p.pct)) + (1 - K.bombHeld) * K.accuracy * K.scarletWorth * K.bombPP, text: (p) => `sets off the target's Bomb at ${p.pct}% strength (a backblast); with no Bomb there, sticks one on it` },
    { id: "powderShots", cat: "damage", game: "powderShots (Unity: Juliette)", label: "Shots at random enemies; one that lands on a Bomb sets it off", params: [P("mult", "% ATK a shot", 70, 5, 500, 5), P("hits", "shots", 4, 2, 8)],
      value: (p) => K.hit * pct(p.mult) * p.hits * 0.95 + Math.min(K.fieldBombs, p.hits * K.bombHeld * 0.6) * setOffPP(1), text: (p) => `${p.hits} shots of ${p.mult}% ATK at random enemies; a shot that lands on a Bomb sets it off (a backblast each)` },
    { id: "freeBlast", cat: "buff", game: "freeBlast (Unity: Antoine)", label: "Its next Blast costs no backblast", params: [],
      value: () => backblastPP() * 0.8, text: () => `its next Blast costs no backblast` },
    { id: "primed", cat: "buff", game: "primed (Unity: Antoine)", label: "Its next Blast hits harder", params: [P("amt", "% harder", 30, 5, 100, 5)],
      value: (p) => pct(p.amt) * blastPP(K.hit * 1.4) * K.assist * 0.5, text: (p) => `its next Blast hits ${p.amt}% harder` },
    { id: "absolved", cat: "buff", game: "absolved (Unity: Francois)", label: "Absolved (backblast heals instead of hurting)", params: [TURNS(2, 4)],
      value: (p) => p.turns * (K.sideBackblasts / 5) * (backblastPP() + healPP(K.backblast) * 0.5), text: (p) => `${turnsTxt(p.turns)}, backblast heals it instead of hurting (it still counts as backblast taken)` },
    { id: "vive", cat: "stat", game: "vive (Unity: Oleon)", label: "Stat: action bar each time a Bomb goes off on an enemy", params: [P("pct", "% of a turn", 15, 1, 50)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * K.sideBombs, text: (p) => `each time a Bomb goes off on an enemy, it gains ${p.pct}% action bar` },
    { id: "shortStraw", cat: "stat", game: "shortStraw (Unity: Nicolas)", label: "Stat: its Blasts hit harder the more HP it is missing", params: [P("k", "% more with no HP left", 50, 5, 200, 5), P("cap", "% at most", 40, 5, 100, 5)],
      value: (p) => pct(Math.min(p.cap, p.k * 0.35)) * K.allyTurn * 0.6, text: (p) => `its Blasts hit harder the more HP it is missing: ${p.k}% of the share missing, up to +${p.cap}%` },
    { id: "quickDraw", cat: "stat", game: "quickDraw (Unity: Juliette)", label: "Stat: the first Bomb it sets off each turn costs no backblast and crits more", params: [P("amt", "% crit chance", 30, 1, 100)],
      value: (p) => K.bombHeld * (backblastPP() + pct(p.amt) * K.critMult * blastPP(K.hit * K.bombBlast * K.setOff)), text: (p) => `the first Bomb it sets off each turn costs no backblast and has +${p.amt}% crit chance` },
    { id: "noPain", cat: "stat", game: "noPain (Unity: Jean)", label: "Stat: +ATK for the rest of the fight each time it takes backblast", params: [P("amt", "% ATK each time", 8, 1, 30), P("cap", "% at most", 40, 5, 100, 5)],
      value: (p) => pct(Math.min(p.cap, p.amt * 2)) * K.allyTurn, text: (p) => `+${p.amt}% ATK for the rest of the fight each time it takes backblast (up to ${p.cap}%)` },
    { id: "blastWall", cat: "stat", game: "blastWall (Unity: Pierre)", label: "Stat: less backblast for itself, and a share of each ally's lands on it instead", params: [P("own", "% less backblast for itself", 50, 0, 90, 5), P("takes", "% of each ally's backblast", 50, 0, 100, 5)],
      value: (p) => backblastPP() * pct(p.own) * (0.3 + K.sideBackblasts * pct(p.takes)), text: (p) => `it takes ${p.own}% less backblast, and ${p.takes}% of each ally's backblast lands on it instead` },
    { id: "oldCampaigner", cat: "stat", game: "oldCampaigner (Unity: Antoine)", label: "Stat: its side heals back a share of the backblast it took, a turn later", params: [P("pct", "% of the HP it cost", 50, 5, 100, 5)],
      value: (p) => K.sideBackblasts * healPP(K.backblast) * pct(p.pct) * K.overheal, text: (p) => `this hero and its allies heal back ${p.pct}% of the HP a backblast cost them as their next turn begins` },
    { id: "ashesToAshes", cat: "stat", game: "ashesToAshes (Unity: Francois)", label: "Stat: every ally heals when a Blast knocks an enemy out", params: [P("pct", "% max HP", 8, 1, 30, 0.5)],
      value: (p) => healPP(p.pct) * aoe(5) * K.overheal * K.blastKills, text: (p) => `when a Blast of its side knocks an enemy out, every ally heals ${p.pct}% of its max HP` },
    { id: "mindTheBaby", cat: "stat", game: "mindTheBaby (Unity: Louise)", label: "Stat: each turn, a shield of its own max HP for the most hurt ally", params: [P("pct", "% of its own max HP", 6, 0.5, 30, 0.5), TURNS(2, 3)],
      value: (p) => healPP(p.pct) * K.shieldDecay * 1.15, text: (p) => `as its turn begins, the most hurt ally gets a shield of ${p.pct}% of this hero's max HP ${turnsTxt(p.turns)}` },
    { id: "tipIncluded", cat: "stat", game: "tipIncluded (Unity: Jacques)", label: "Stat: the most hurt ally heals when a Bomb it planted goes off", params: [P("pct", "% max HP", 6, 0.5, 30, 0.5)],
      value: (p) => healPP(p.pct) * 1.15 * 0.4, text: (p) => `when a Bomb it planted goes off, the most hurt ally heals ${p.pct}% of its max HP` },
    // Solharvest (Unity): a Seed is a debuff sown on an enemy (resisted, cleansed, five to a fighter) that stays until it is harvested and is ripe once its holder has begun a turn
    // with it. A Harvest pulls Seeds off its target and hits it for each: 60% of the harvester's ATK a Seed, 120% a ripe one (DEF for a frontline tank). A skill never harvests
    // a Seed it sowed itself.
    { id: "sow", cat: "debuff", game: "sow (Unity: Solharvest)", label: "Seed (it ripens as the target's next turn begins)", params: [],
      chance: true, value: () => K.solWorth * K.seedPP, text: () => `sows a Seed on the target (it ripens as the target's next turn begins)` },
    { id: "sowMany", cat: "debuff", game: "sowMany (Unity: Maisie)", label: "Several Seeds on the target (each can be resisted)", params: [P("count", "Seeds", 2, 2, 5)],
      value: (p) => K.solWorth * K.seedPP * K.accuracy * p.count * 0.9, text: (p) => `sows ${p.count} Seeds on the target (each can be resisted)` },
    { id: "sowBare", cat: "debuff", game: "sowBare (Unity: Maisie)", label: "Seed, if the target holds none", params: [],
      chance: true, value: () => K.solWorth * K.seedPP * 0.55, text: () => `sows a Seed on the target if it holds none` },
    { id: "seedShots", cat: "damage", game: "seedShots (Unity: Daisy)", label: "Shots at different enemies, a Seed where each lands", params: [P("mult", "% ATK a shot", 70, 5, 500, 5), P("hits", "enemies", 3, 2, 7)],
      value: (p) => K.hit * pct(p.mult) * p.hits * 0.95 + p.hits * K.accuracy * K.solWorth * K.seedPP * 0.9, text: (p) => `${p.mult}% ATK shots at ${p.hits} different enemies, a Seed where each lands (each can be resisted)` },
    { id: "ripen", cat: "debuff", game: "ripen (Unity: Solharvest)", label: "The target's Seeds ripen now", params: [],
      value: () => K.seedsHeld * (1 - K.ripeShare) * (seedHitPP(true) - seedHitPP(false)), text: () => `its Seeds ripen now` },
    { id: "harvest", cat: "damage", game: "harvest (Unity: Solharvest)", label: "Harvests every Seed on the target", params: [],
      value: () => harvestPP(K.seedsHeld, false), text: () => `harvests every Seed on the target (60% ATK more for each, 120% for a ripe one)` },
    { id: "harvestRipe", cat: "damage", game: "harvestRipe (Unity: Solharvest)", label: "Harvests the target's ripe Seeds", params: [],
      value: () => harvestPP(K.seedsHeld, true), text: () => `harvests the target's ripe Seeds (120% ATK more for each; DEF for a frontline tank)` },
    { id: "goldenHarvest", cat: "damage", game: "goldenHarvest (Unity: Sienna)", label: "A hit that grows with every Seed on the enemy side, and harvests every Seed on its target", params: [P("mult", "% ATK", 120, 10, 1000, 5), P("add", "% more for each Seed", 5, 0, 50)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.add) * K.fieldSeeds) + harvestPP(K.fieldSeeds / aoe(7), false),
      text: (p) => `${p.mult}% ATK damage, +${p.add}% for each Seed on the enemy side, and harvests every Seed on the target, ripe or not` },
    { id: "gleaning", cat: "damage", game: "gleaning (Unity: Maisie)", label: "A hit and a Harvest; a second hit if it took enough Seeds", params: [P("mult", "% ATK", 170, 10, 1000, 5), P("need", "Seeds taken", 3, 1, 5), P("pct", "% of the hit, the second one", 50, 10, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + 0.25 * pct(p.pct)) + harvestPP(K.seedsHeld * 1.3, false),
      text: (p) => `${p.mult}% ATK damage and harvests every Seed on the target; with ${p.need} or more taken, it strikes again for ${p.pct}% of the hit` },
    { id: "takeRoot", cat: "heal", game: "takeRoot (Unity: Radix)", label: "Heals for each Seed on the enemy side", params: [P("pct", "% max HP for each Seed", 3, 0.5, 20, 0.5)],
      value: (p) => healPP(p.pct * K.fieldSeeds) * 0.9, text: (p) => `heals ${p.pct}% of its max HP for each Seed on the enemy side` },
    { id: "harvestSupper", cat: "heal", game: "harvestSupper (Unity: Rolland)", label: "Heal (% ATK), more for each ripe Seed on the enemy side", params: [P("pct", "% ATK", 60, 10, 800, 5), P("add", "% ATK more for each ripe Seed", 10, 0, 100)],
      value: (p) => atkHeal(p.pct + p.add * K.fieldSeeds * K.ripeShare), multiOverheal: true, text: (p) => `heal ${p.pct}% of the caster's ATK, +${p.add}% ATK for each ripe Seed on the enemy side` },
    { id: "harvestAle", cat: "buff", game: "harvestAle (Unity: Amber)", label: "Its next Harvest yields more", params: [P("amt", "% more", 50, 5, 200, 5)],
      value: (p) => pct(p.amt) * K.solWorth * K.hit * 2 * K.assist, text: (p) => `its next Harvest yields ${p.amt}% more` },
    { id: "summerDay", cat: "buff", game: "summerDay (Unity: Buttercup)", label: "The Seeds it sows are ripe", params: [TURNS(2, 4)],
      value: (p) => p.turns * 0.4 * (seedHitPP(true) - seedHitPP(false)) * 0.6, text: (p) => `${turnsTxt(p.turns)}, the Seeds it sows are ripe` },
    { id: "wheatStand", cat: "buff", game: "wheatStand (Unity: Barleon)", label: "An enemy that hits it gets a Seed", params: [TURNS(2, 3)],
      value: (p) => p.turns * K.hitsTaken * 1.5 * K.accuracy * K.solWorth * K.seedPP * 0.8, text: (p) => `${turnsTxt(p.turns)}, an enemy that hits it gets a Seed` },
    { id: "scarecrow", cat: "buff", game: "scarecrow (Unity: Thatch)", label: "Less damage from enemies holding Seeds", params: [P("amt", "% less damage", 15, 5, 60, 5), TURNS(2, 4)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * p.turns * 0.55, text: (p) => `${turnsTxt(p.turns)}, it takes ${p.amt}% less damage from enemies holding Seeds` },
    { id: "firstCut", cat: "stat", game: "firstCut (Unity: Sienna)", label: "Stat: every Seed it harvests counts as ripe", params: [],
      value: () => 2 * (1 - K.ripeShare) * (seedHitPP(true) - seedHitPP(false)), text: () => `every Seed it harvests counts as ripe` },
    { id: "boundSheaves", cat: "stat", game: "boundSheaves (Unity: Barleon)", label: "Stat: a shield for each Seed an ally harvests", params: [P("pct", "% of its max HP", 2, 0.5, 15, 0.5)],
      value: (p) => healPP(p.pct) * K.shieldDecay * K.sideHarvests, text: (p) => `each Seed an ally harvests gives it a shield of ${p.pct}% of its max HP for 2 turns` },
    { id: "turnToSun", cat: "stat", game: "turnToSun (Unity: Daisy)", label: "Stat: crit chance for each Seed on its target", params: [P("amt", "% crit chance for each Seed", 5, 1, 25)],
      value: (p) => pct(p.amt) * K.seedsHeld * K.critMult * K.allyTurn, text: (p) => `+${p.amt}% crit chance for each Seed on its target` },
    { id: "glow", cat: "stat", game: "glow (Unity: Buttercup)", label: "Stat: the most hurt ally heals each time a Seed ripens", params: [P("pct", "% max HP", 2, 0.5, 15, 0.5)],
      value: (p) => healPP(p.pct) * 1.15 * K.sideRipens * 0.7, text: (p) => `each time a Seed ripens on an enemy, the most hurt ally heals ${p.pct}% of its max HP` },
    { id: "wheatShoulders", cat: "stat", game: "wheatShoulders (Unity: Radix)", label: "Stat: each turn, a Seed on the enemy that last hit it", params: [],
      value: () => K.accuracy * K.solWorth * K.seedPP * 0.8, text: () => `as its turn begins, it sows a Seed on the enemy that last hit it` },
    { id: "greenThumb", cat: "stat", game: "greenThumb (Unity: Maisie)", label: "Stat: the Seeds it sows are worth more to whoever harvests them", params: [P("amt", "% more", 25, 5, 100, 5)],
      value: (p) => pct(p.amt) * K.solWorth * K.hit * 1.2, text: (p) => `the Seeds it sows are worth ${p.amt}% more to whoever harvests them` },
    { id: "bakersDozen", cat: "stat", game: "bakersDozen (Unity: Rolland)", label: "Stat: an ally that harvests heals for each Seed", params: [P("pct", "% max HP for each Seed", 2, 0.5, 15, 0.5)],
      value: (p) => healPP(p.pct) * K.sideHarvests * K.overheal, text: (p) => `an ally that harvests heals ${p.pct}% of its max HP for each Seed` },
    { id: "cellarStock", cat: "stat", game: "cellarStock (Unity: Amber)", label: "Stat: action bar for an ally after a big Harvest", params: [P("pct", "% of a turn", 15, 1, 50), P("need", "Seeds at once", 3, 2, 5)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 0.4, text: (p) => `an ally that harvests ${p.need} or more Seeds at once gains ${p.pct}% action bar (once a skill)` },
    { id: "thatchedRoof", cat: "stat", game: "thatchedRoof (Unity: Thatch)", label: "Stat: its side takes less damage from an enemy for each Seed it holds", params: [P("amt", "% less for each Seed", 3, 0.5, 15, 0.5), P("cap", "% at most", 15, 5, 50, 5)],
      value: (p) => pct(Math.min(p.cap, p.amt * K.seedsHeld)) * K.incomingTurn * K.hitsTaken * aoe(5) * 0.8, text: (p) => `this hero and its allies take ${p.amt}% less damage from an enemy for each Seed it holds, up to ${p.cap}%` },
    // Oxdominus (Unity): Bloodied is a fighter at or below half its max HP (a state, not a buff). A blood price is a share of the HP its hero has left: never the last one, and no shield pays it.
    { id: "bloodPrice", cat: "combo", game: "bloodPrice (Unity: Oxdominus)", label: "Cost: a blood price (% of the HP it has left)", params: [P("cost", "% of the HP left", 15, 5, 50, 5)],
      value: (p) => -healPP(p.cost * 0.6) * 0.3, text: (p) => `pays a blood price: ${p.cost}% of the HP it has left` },
    { id: "furnaceShield", cat: "heal", game: "furnaceShield (Unity: Vincent)", label: "Shield (% caster max HP), bigger on a Bloodied ally", params: [P("pct", "% of the caster's max HP", 12, 1, 50), P("more", "% bigger if Bloodied", 50, 0, 200, 10), TURNS(2, 4)],
      value: (p) => healPP(p.pct * 1.3) * K.shieldDecay * (1 + pct(p.more) * K.bloodied), multiOverheal: true, text: (p) => `a shield of ${p.pct}% of the caster's max HP ${turnsTxt(p.turns)}, ${p.more}% bigger on a Bloodied ally` },
    { id: "bloodShield", cat: "heal", game: "bloodShield (Unity: Florentia, Cressida)", label: "Shield (% target max HP), bigger if it is Bloodied", params: [P("pct", "% max HP", 14, 1, 60), P("more", "% bigger if Bloodied", 100, 0, 200, 10), TURNS(2, 4)],
      value: (p) => healPP(p.pct) * K.shieldDecay * (1 + pct(p.more) * K.bloodied), multiOverheal: true, text: (p) => `a shield of ${p.pct}% max HP ${turnsTxt(p.turns)}, ${p.more}% bigger if it is Bloodied` },
    { id: "unbroken", cat: "buff", game: "unbroken (Unity: Vincent)", label: "Nothing takes it below 1 HP until its next turn", params: [TURNS(1, 2)],
      value: (p) => 40 * p.turns, text: () => `nothing takes it below 1 HP until its next turn` },
    { id: "goldenFans", cat: "buff", game: "goldenFans (Unity: Victoria)", label: "Less damage taken, less still while Bloodied", params: [P("amt", "% less damage", 30, 5, 70, 5), P("more", "% less while Bloodied", 50, 5, 80, 5), TURNS(2, 4)],
      value: (p) => pct(p.amt + Math.max(0, p.more - p.amt) * K.bloodied) * K.incomingTurn * K.hitsTaken * p.turns, text: (p) => `takes ${p.amt}% less damage ${turnsTxt(p.turns)}, ${p.more}% less while Bloodied` },
    { id: "thousandCuts", cat: "damage", game: "thousandCuts (Unity: Sicaria)", label: "Several cuts, more of them while Bloodied", params: [P("mult", "% ATK a cut", 70, 5, 500, 5), P("hits", "cuts", 4, 2, 8), P("more", "more cuts while Bloodied", 2, 0, 4)],
      value: (p) => K.hit * pct(p.mult) * (p.hits + p.more * K.bloodied), text: (p) => `${p.hits} cuts of ${p.mult}% ATK, ${p.more} more while Bloodied` },
    { id: "healToHalf", cat: "heal", game: "healToHalf (Unity: Florentia)", label: "Heal (% max HP), never above half", params: [P("pct", "% max HP", 25, 1, 60)],
      value: (p) => healPP(p.pct) * 0.55, multiOverheal: true, text: (p) => `heal ${p.pct}% max HP, never above half its max HP` },
    { id: "bloodiedCrit", cat: "rider", game: "bloodiedCrit (Unity: Retius)", label: "Rider: + crit chance while Bloodied", params: [P("amt", "% crit chance", 30, 5, 100, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.amt) * K.critMult * K.bloodied, text: (p) => `+${p.amt}% crit chance while Bloodied` },
    { id: "bloodiedPierce", cat: "rider", game: "bloodiedPierce (Unity: Sicaria)", label: "Rider: ignore % DEF while Bloodied", params: [P("amt", "% DEF ignored", 25, 5, 90, 5), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.amt) * K.defBreak * K.bloodied, text: (p) => `ignores ${p.amt}% DEF while Bloodied` },
    { id: "furnaceHeart", cat: "stat", game: "furnaceHeart (Unity: Vincent)", label: "Stat: less damage taken as its HP runs out", params: [P("amt", "% less at 0 HP", 30, 5, 60, 5)],
      value: (p) => pct(p.amt) * 0.4 * K.incomingTurn * K.hitsTaken, text: (p) => `takes up to ${p.amt}% less damage as its HP runs out` },
    { id: "sacredWound", cat: "stat", game: "sacredWound (Unity: Cassia)", label: "Stat: an ally that pays a blood price gets part of it back as a shield", params: [P("pct", "% of what it paid", 50, 10, 100, 5), TURNS(2, 3)],
      value: (p) => pct(p.pct) * healPP(8) * K.shieldDecay * 1.5, text: (p) => `an ally that pays a blood price gets a shield of ${p.pct}% of what it paid ${turnsTxt(p.turns)}` },
    { id: "crowdsFavourite", cat: "stat", game: "crowdsFavourite (Unity: Retius)", label: "Stat: its turn meter fills the first time it is Bloodied", params: [],
      value: () => K.allyTurn * K.tempoCap * 0.35, text: () => `the first time it is Bloodied in a fight, its action bar fills` },
    { id: "hardToPin", cat: "stat", game: "hardToPin (Unity: Sicaria)", label: "Stat: dodge while Bloodied", params: [P("amt", "% dodge", 25, 5, 50, 5)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * K.bloodied, text: (p) => `+${p.amt}% dodge while Bloodied` },
    { id: "playToCrowd", cat: "stat", game: "playToCrowd (Unity: Octavia)", label: "Stat: action bar when an ally becomes Bloodied", params: [P("pct", "% of a turn", 20, 1, 50)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 0.6, text: (p) => `whenever an ally becomes Bloodied, it gains ${p.pct}% action bar` },
    { id: "featheredGuard", cat: "stat", game: "featheredGuard (Unity: Victoria)", label: "Stat: while Bloodied, the first hit on it each turn does less", params: [P("amt", "% less", 50, 10, 80, 5)],
      value: (p) => pct(p.amt) * K.incomingTurn * 0.8 * K.bloodied, text: (p) => `while Bloodied, the first hit on it each turn does ${p.amt}% less` },
    { id: "laurels", cat: "stat", game: "laurels (Unity: Florentia)", label: "Stat: its Bloodied allies resist debuffs better", params: [P("amt", "% resistance", 20, 5, 50, 5)],
      value: (p) => pct(p.amt) * K.incomingTurn * 0.5 * aoe(3) * K.bloodied, text: (p) => `its Bloodied allies have +${p.amt}% resistance` },
    { id: "arenaScales", cat: "stat", game: "arenaScales (Unity: Cressida)", label: "Stat: DEF while Bloodied", params: [P("amt", "% DEF", 25, 5, 80, 5)],
      value: (p) => pct(p.amt) * K.defBreak * K.incomingTurn * K.hitsTaken * K.bloodied, text: (p) => `+${p.amt}% DEF while Bloodied` },
    { id: "reckless", cat: "stat", game: "reckless (Unity: Fulmina)", label: "Stat: more damage as its HP runs out", params: [P("k", "% more at 0 HP", 25, 5, 100, 5)],
      value: (p) => pct(p.k) * 0.4 * K.allyTurn, text: (p) => `up to +${p.k}% damage as its HP runs out` },
    // Soapstone (Unity): Worn is a stack on an enemy for the whole fight, 10 at most, each taking 5% of its max HP (3% on a boss); HP above the new maximum is lost. It can be
    // resisted as it lands; once on, nothing cleanses or steals it. A fighter at 10 Worn is Crumbling.
    { id: "wear", cat: "debuff", game: "wear (Unity: Soapstone)", label: "Worn on the target", params: [P("count", "Worn", 1, 1, 5)],
      chance: true, value: (p) => K.wornPP * p.count, text: (p) => `${p.count} Worn on the target` },
    { id: "wearMore", cat: "debuff", game: "wearMore (Unity: Triton)", label: "Worn on the target, more if it already holds some", params: [P("count", "Worn", 1, 1, 5), P("worn", "Worn if it already holds some", 2, 1, 5)],
      chance: true, value: (p) => K.wornPP * (p.count + p.worn) / 2, text: (p) => `${p.count} Worn on the target, ${p.worn} if it already holds some` },
    { id: "drip", cat: "debuff", game: "drip (Unity: Delphine)", label: "A steady drip: 1 Worn as each of its next turns begins", params: [TURNS(3, 4)],
      chance: true, value: (p) => K.wornPP * p.turns * 0.9, text: (p) => `a steady drip: 1 Worn as each of its next ${p.turns} turns begins (a cleanse stops it)` },
    { id: "springTide", cat: "buff", game: "springTide (Unity: Delphine)", label: "Its skill hits leave Worn for certain", params: [TURNS(2, 3)],
      value: (p) => K.wornPP * p.turns * 0.55, text: (p) => `${turnsTxt(p.turns)}, its skill hits leave 1 Worn for certain, once a skill for each enemy` },
    { id: "stoneSkin", cat: "heal", game: "stoneSkin (Unity: Marblos)", label: "Shield (% caster max HP)", params: [P("pct", "% of the caster's max HP", 12, 1, 50), TURNS(2, 4)],
      value: (p) => healPP(p.pct * 1.3) * K.shieldDecay, multiOverheal: true, text: (p) => `a shield of ${p.pct}% of the caster's max HP ${turnsTxt(p.turns)}` },
    { id: "waterfall", cat: "damage", game: "waterfall (Unity: Niagaros)", label: "A hit that grows with the Worn on its target", params: [P("mult", "% ATK", 300, 10, 1000, 5), P("add", "% more for each Worn", 6, 0, 30), P("pierce", "% DEF ignored on a Crumbling target", 40, 0, 90, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.add) * K.wornHeld) * (1 + pct(p.pierce) * K.defBreak * 0.15), text: (p) => `${p.mult}% ATK damage, +${p.add}% for each Worn on the target; it ignores ${p.pierce}% of a Crumbling target's DEF` },
    { id: "whirlpool", cat: "damage", game: "whirlpool (Unity: Cyrene)", label: "Several hits over the enemy front row, each of which may leave Worn", params: [P("mult", "% ATK a hit", 60, 5, 500, 5), P("hits", "hits", 5, 2, 8), P("odds", "% chance of 1 Worn each", 50, 5, 100, 5)],
      value: (p) => K.hit * pct(p.mult) * p.hits * 0.95 + p.hits * pct(p.odds) * K.accuracy * K.wornPP, text: (p) => `${p.hits} hits of ${p.mult}% ATK over the enemy front row, each with a ${p.odds}% chance to leave 1 Worn` },
    { id: "patientHand", cat: "stat", game: "patientHand (Unity: Cerulea)", label: "Stat: each turn, 1 more Worn on the enemy with the most", params: [],
      value: () => K.wornPP * 0.8, text: () => `as its turn begins, the enemy with the most Worn gains 1 more` },
    { id: "softStone", cat: "stat", game: "softStone (Unity: Delphine)", label: "Stat: an enemy with enough Worn hits its side softer", params: [P("amt", "% less damage", 10, 1, 40), P("need", "Worn", 5, 1, 10)],
      value: (p) => pct(p.amt) * K.incomingTurn * K.hitsTaken * aoe(5) * 0.35, text: (p) => `an enemy with ${p.need} or more Worn deals ${p.amt}% less damage to its side` },
    { id: "headwaters", cat: "stat", game: "headwaters (Unity: Niagaros)", label: "Stat: its hit always leaves 1 Worn on an enemy that has none", params: [],
      value: () => K.wornPP * 0.6, text: () => `its hit always leaves 1 Worn on an enemy that has none` },
    { id: "sharpWater", cat: "stat", game: "sharpWater (Unity: Cyrene)", label: "Stat: crit chance against a Worn enemy", params: [P("amt", "% crit chance", 15, 1, 50)],
      value: (p) => pct(p.amt) * K.critMult * K.allyTurn * 0.6, text: (p) => `+${p.amt}% crit chance against a Worn enemy` },
    { id: "deepWater", cat: "stat", game: "deepWater (Unity: Triton)", label: "Stat: more damage to an enemy with enough Worn", params: [P("amt", "% more damage", 20, 1, 60), P("need", "Worn", 5, 1, 10)],
      value: (p) => pct(p.amt) * K.allyTurn * 0.35, text: (p) => `+${p.amt}% damage to an enemy with ${p.need} or more Worn` },
    { id: "millNeverStops", cat: "stat", game: "millNeverStops (Unity: Brontus)", label: "Stat: an enemy that hits it may take 1 Worn", params: [P("odds", "% chance", 25, 5, 100, 5)],
      value: (p) => pct(p.odds) * K.hitsTaken * 1.5 * K.accuracy * K.wornPP, text: (p) => `an enemy that hits it has a ${p.odds}% chance to take 1 Worn` },
    { id: "wornSmooth", cat: "stat", game: "wornSmooth (Unity: Marblos)", label: "Stat: less damage from an enemy for each Worn on it", params: [P("amt", "% less for each Worn", 2, 0.5, 8, 0.5)],
      value: (p) => pct(p.amt * K.wornHeld) * K.incomingTurn * K.hitsTaken, text: (p) => `takes ${p.amt}% less damage from an enemy for each Worn on it` },
    { id: "keenEye", cat: "stat", game: "keenEye (Unity: Marina)", label: "Stat: more damage to a Worn enemy", params: [P("amt", "% more damage", 10, 1, 40)],
      value: (p) => pct(p.amt) * K.allyTurn * 0.6, text: (p) => `+${p.amt}% damage to a Worn enemy` },
    { id: "resonance", cat: "stat", game: "resonance (Unity: Aria)", label: "Stat: the ally it heals leaves Worn with its next skill hit", params: [],
      value: () => K.wornPP * 0.7, text: () => `the ally it heals leaves 1 Worn for certain with its next skill hit` },
    // Turncoat (Unity): after a hero's second or third skill, a random other ally may join in with its own first skill on the same target (no turn spent; a join never starts another).
    { id: "joinUp", cat: "rider", game: "joinUp (Unity: Roxie, Roland)", label: "Rider: an ally is more likely to join in", params: [P("odds", "% more chance", 20, 5, 100, 5)],
      value: (p) => pct(p.odds) * K.joinPP, text: (p) => `+${p.odds}% chance that an ally joins in` },
    { id: "joinHarder", cat: "rider", game: "joinHarder (Unity: Roland)", label: "Rider: the ally that joins in hits harder", params: [P("amt", "% more damage", 30, 5, 100, 5)],
      value: (p) => pct(p.amt) * K.joinPP * 0.5, text: (p) => `the ally that joins in hits ${p.amt}% harder` },
    { id: "toTheColours", cat: "rider", game: "toTheColours (Unity: Roland)", label: "Rider: the ally that joins in is the one with the most ATK", params: [],
      value: () => K.joinPP * K.joinRate * 0.2, text: () => `the ally that joins in is the one with the most ATK` },
    { id: "secondBarrel", cat: "rider", game: "secondBarrel (Unity: Gaspard)", label: "Rider: if an ally joins in, the caster fires its first skill too", params: [],
      value: () => K.hit * K.joinRate * 1.3, text: () => `if an ally joins in, it fires its first skill at the target too` },
    { id: "toast", cat: "rider", game: "toast (Unity: Gaston)", label: "Rider: an ally that joins in gets a shield", params: [P("pct", "% of its max HP", 15, 1, 50), TURNS(2, 3)],
      value: (p) => healPP(p.pct) * K.shieldDecay * K.joinRate * 1.3, text: (p) => `an ally that joins in gets a shield of ${p.pct}% of its max HP ${turnsTxt(p.turns)}` },
    { id: "flourish", cat: "damage", game: "flourish (Unity: Roxie)", label: "Several hits, each rolling its own join", params: [P("mult", "% ATK a hit", 110, 5, 500, 5), P("hits", "hits", 3, 2, 6)],
      value: (p) => K.hit * pct(p.mult) * p.hits + (p.hits - 1) * K.joinRate * K.joinPP, text: (p) => `${p.hits} hits of ${p.mult}% ATK, each rolling its own join` },
    { id: "grandBouquet", cat: "buff", game: "grandBouquet (Unity: Fleurine)", label: "Its next second or third skill is joined for certain", params: [TURNS(4, 5)],
      value: () => K.joinPP * (1 - K.joinRate) * 0.6, text: (p) => `the next second or third skill it uses within ${p.turns} turns is joined for certain` },
    { id: "upbeat", cat: "buff", game: "upbeat (Unity: Cadence)", label: "Its skills are more likely to be joined", params: [P("odds", "% more chance", 20, 5, 100, 5), TURNS(2, 4)],
      value: (p) => pct(p.odds) * K.joinPP * p.turns * 0.5, text: (p) => `${turnsTxt(p.turns)}, its skills are ${p.odds}% more likely to be joined` },
    { id: "onMyMark", cat: "debuff", game: "onMyMark (Unity: Odette)", label: "Allies are twice as likely to join in against it", params: [TURNS(2, 4)],
      chance: true, value: (p) => K.joinPP * K.joinRate * p.turns * 0.6, text: (p) => `called ${turnsTxt(p.turns)}: allies are twice as likely to join in against it` },
    { id: "favoured", cat: "buff", game: "favoured (Unity: Antoinette)", label: "It is the next ally to join in", params: [],
      value: () => K.joinPP * K.joinRate * 0.2, text: () => `it is the next ally to join in` },
    { id: "enVogue", cat: "stat", game: "enVogue (Unity: Fleurine)", label: "Stat: the most hurt ally heals whenever an ally joins in", params: [P("pct", "% max HP", 4, 0.5, 20, 0.5)],
      value: (p) => healPP(p.pct) * 1.5 * K.overheal, text: (p) => `whenever an ally joins in, the most hurt ally heals ${p.pct}% of its max HP` },
    { id: "showOff", cat: "stat", game: "showOff (Unity: Roxie)", label: "Stat: its joining hit always crits", params: [],
      value: () => K.joinPP * K.joinRate * K.critMult, text: () => `its joining hit always crits` },
    { id: "goodCompany", cat: "stat", game: "goodCompany (Unity: Gaston)", label: "Stat: a shield when it joins in", params: [P("pct", "% of its max HP", 8, 1, 30)],
      value: (p) => healPP(p.pct) * K.shieldDecay * K.joinRate, text: (p) => `when it joins in, it gains a shield of ${p.pct}% of its max HP for 2 turns` },
    { id: "standardBearer", cat: "stat", game: "standardBearer (Unity: Roland)", label: "Stat: ATK for an ally that joins its skills", params: [P("amt", "% ATK", 15, 5, 60, 5)],
      value: (p) => pct(p.amt) * K.allyTurn * K.assist * K.joinRate, text: (p) => `an ally that joins its skills gains ${p.amt}% ATK for 2 turns` },
    { id: "coveringFire", cat: "stat", game: "coveringFire (Unity: Gaspard)", label: "Stat: more likely to be the ally that joins in", params: [P("weight", "times as likely", 2, 2, 4)],
      value: (p) => K.joinPP * 0.12 * (p.weight - 1), text: (p) => `it is ${p.weight} times as likely to be the ally that joins in` },
    { id: "steadyAim", cat: "stat", game: "steadyAim (Unity: Odette)", label: "Stat: its joining hit ignores DEF", params: [P("amt", "% DEF ignored", 30, 5, 90, 5)],
      value: (p) => K.joinPP * K.joinRate * pct(p.amt) * K.defBreak, text: (p) => `its joining hit ignores ${p.amt}% DEF` },
    { id: "accompaniment", cat: "stat", game: "accompaniment (Unity: Cadence)", label: "Stat: action bar for an ally that joins in", params: [P("pct", "% of a turn", 10, 1, 40)],
      value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * 0.9, text: (p) => `an ally that joins in gains ${p.pct}% action bar` },
    { id: "goodManners", cat: "stat", game: "goodManners (Unity: Antoinette)", label: "Stat: when it joins in, it cleanses a debuff from the ally it joined", params: [],
      value: () => 6, text: () => `when it joins in, it cleanses a debuff from the ally it joined` },
    { id: "eager", cat: "stat", game: "eager (Unity: Sabine)", label: "Stat: more damage when it joins in", params: [P("amt", "% more damage", 20, 5, 100, 5)],
      value: (p) => K.joinPP * K.joinRate * pct(p.amt), text: (p) => `its joining hits do ${p.amt}% more damage` },
    // Gildsanctum (Unity): Lustre gives hits back (each stack 6% of a hit, up to 5; a hit dulls one; ~6 PP a stack over its life).
    { id: "lustre", cat: "buff", game: "lustre (Unity: Gildsanctum)", label: "Lustre (each stack gives back 6% of a hit; a hit dulls one)", params: [P("n", "Lustre", 1, 1, 5)],
      value: (p) => p.n * K.lustrePP, text: (p) => `gains ${p.n} Lustre (each gives back 6% of a hit, up to 5; a hit dulls one)` },
    { id: "spendLustre", cat: "rider", game: "spendLustre (Unity: Kintsugi)", label: "Rider: spend all Lustre for damage",
      params: [P("per", "% damage per Lustre", 15, 2, 60, 1), P("hit", "% ATK of the hit it rides", 100, 10, 1000, 10)],
      value: (p) => K.hit * pct(p.hit) * pct(p.per) * K.lustreTypical - K.lustreTypical * K.lustrePP * 0.5,
      text: (p) => `spends its Lustre: +${p.per}% damage each on a ${p.hit}% ATK hit` },
    { id: "goldCracks", cat: "stat", game: "goldCracks (Unity: Kintsugi)", label: "Stat: below half HP the first time, Lustre and an ATK-up",
      params: [P("n", "Lustre", 5, 1, 5), P("amt", "% ATK", 30, 5, 100, 5), TURNS(2, 4)],
      value: (p) => (p.n * K.lustrePP + pct(p.amt) * K.allyTurn * p.turns * 0.8) * 0.6 / K.horizon, text: (p) => `the first time it drops below half HP: ${p.n} Lustre and +${p.amt}% ATK ${turnsTxt(p.turns)}` },
    { id: "steadyGlaze", cat: "stat", game: "steadyGlaze (Unity: Chip)", label: "Stat: while it taunts, hits don't dull its Lustre", params: [P("amt", "% chance", 100, 10, 100, 10)],
      value: (p) => pct(p.amt) * K.lustrePP * K.hitsTaken * 0.5, text: (p) => `while it taunts, a hit leaves its Lustre (${p.amt}% chance)` },
    { id: "matchedSet", cat: "buff", game: "matchedSet (Unity: Opaline)", label: "Matched Set (the most-buffed ally lends its biggest stat buff to the others)", params: [TURNS(2, 4)],
      value: (p) => p.turns * 12 * aoe(5) * 0.7, text: (p) => `the ally with the most buffs lends its biggest stat buff to every other ally ${turnsTxt(p.turns)}` },
    { id: "roseMedallion", cat: "buff", game: "roseMedallion (Unity: Roxanne)", label: "Rose Medallion (Lustre doesn't dull and gives back more; heals from it after)",
      params: [P("mult", "% Lustre gives back", 200, 110, 400, 10), P("heal", "% of what it gave back, healed after", 50, 0, 200, 5), TURNS(2, 3)],
      value: (p) => p.turns * K.incomingTurn * (0.12 * pct(p.mult) + 0.06) * 0.6 * (1 + pct(p.heal) * 0.5),
      text: (p) => `${turnsTxt(p.turns)} its Lustre doesn't dull and gives back ${p.mult}% as much; then it heals ${p.heal}% of what it gave back` },
    { id: "thornedRose", cat: "stat", game: "thornedRose (Unity: Roxanne)", label: "Stat: an ally hit with no Lustre gains some", params: [P("n", "Lustre", 1, 1, 3)],
      value: (p) => p.n * K.lustrePP * 1.2, text: (p) => `an ally hit while it has no Lustre gains ${p.n} (once between its turns)` },
    { id: "keeperOfRelics", cat: "stat", game: "keeperOfRelics (Unity: Sanctus)", label: "Stat: a share of what its side gives back is kept in its Reliquary", params: [P("amt", "% kept", 50, 5, 100, 5)],
      value: (p) => pct(p.amt) * 18 * 0.8, text: (p) => `${p.amt}% of everything its side gives back goes into its Reliquary` },
    { id: "relics", cat: "heal", game: "relics (Unity: Sanctus)", label: "Open the Reliquary (every ally heals % max HP and a share of it, gains Lustre)",
      params: [P("pct", "% max HP", 10, 0, 60), P("n", "Lustre", 2, 0, 5)],
      value: (p) => (healPP(p.pct) * K.overheal + 8 + p.n * K.lustrePP) * aoe(7), text: (p) => `every ally heals ${p.pct}% max HP and an even share of the Reliquary, which empties, and gains ${p.n} Lustre` },
    { id: "celestialSphere", cat: "buff", game: "celestialSphere (Unity: Atlas)", label: "Celestial Sphere (takes single-target hits on allies, gives more back, then falls on every enemy)",
      params: [P("share", "% of each hit given back", 40, 0, 100, 5), P("mult", "% DEF on every enemy", 100, 0, 400, 5), P("per", "% of all it took, on every enemy", 30, 0, 100, 5), TURNS(2, 3)],
      value: (p) => p.turns * K.incomingTurn * (0.8 + pct(p.share) * 1.5 * 0.6) + (pct(p.mult) * K.hit * K.defPerAtk + pct(p.per) * K.incomingTurn * p.turns) * aoe(5),
      text: (p) => `${turnsTxt(p.turns)} it takes every single-target hit aimed at an ally and gives back ${p.share}% more of each; then ${p.mult}% DEF plus ${p.per}% of all it took to every enemy` },
    { id: "worldsWeight", cat: "stat", game: "worldsWeight (Unity: Atlas)", label: "Stat: +DEF for each Lustre", params: [P("amt", "% DEF per Lustre", 6, 1, 20)],
      value: (p) => p.amt * K.lustreTypical * K.defGain * K.incomingTurn * K.hitsTaken / 100, text: (p) => `+${p.amt}% DEF for each Lustre it has` },
    { id: "heliotrope", cat: "damage", game: "heliotrope (Unity: Matron)", label: "Heliotrope (a hit plus a share of all its side gave back)",
      params: [P("mult", "% ATK", 230, 5, 1000, 5), P("share", "% of all its side gave back", 25, 0, 100, 5)],
      value: (p) => K.hit * pct(p.mult) + pct(p.share) * 120, text: (p) => `${p.mult}% ATK damage, plus ${p.share}% of everything its side has given back this battle` },
    { id: "followsSun", cat: "stat", game: "followsSun (Unity: Matron)", label: "Stat: +damage for each Lustre on its side", params: [P("amt", "% damage per Lustre", 4, 1, 15)],
      value: (p) => pct(p.amt) * 8 * K.hit * 0.8, text: (p) => `+${p.amt}% damage for each Lustre on its side` },
    { id: "answerInKind", cat: "damage", game: "answerInKind (Unity: Severin)", label: "Answer in Kind (a hit plus a share of what it took; spends Lustre)",
      params: [P("mult", "% ATK", 180, 5, 1000, 5), P("share", "% of what it took since its last turn", 60, 0, 200, 5), P("per", "% more per Lustre spent", 20, 0, 60, 1)],
      value: (p) => (K.hit * pct(p.mult) + pct(p.share) * K.incomingTurn * K.hitsTaken * 0.6) * (1 + pct(p.per) * K.lustreTypical) - K.lustreTypical * K.lustrePP * 0.5,
      text: (p) => `${p.mult}% ATK damage plus ${p.share}% of what it took since its last turn; spends its Lustre: +${p.per}% each` },
    { id: "buffCapUp", cat: "stat", game: "buffCapUp (Unity)", label: "Stat: its stat buffs can add up past the +100% cap", params: [P("amt", "% past +100%", 25, 5, 200, 5)],
      value: (p) => 0.6 * p.amt, text: (p) => `its stat buffs of a kind can add up to +${100 + p.amt}%` },
    { id: "debuffCapUp", cat: "stat", game: "debuffCapUp (Unity)", label: "Stat: the stat debuffs it lands can add up past the 50% cap", params: [P("amt", "% past 50%", 15, 5, 50, 5)],
      value: (p) => 1.5 * p.amt, text: (p) => `the stat debuffs it lands can add up to ${50 + p.amt}%` },
    // Demonmark (Unity): Demon Marks (the next crit on the holder bursts them for crit damage) and the skills that set a crit up.
    { id: "demonMark", cat: "debuff", game: "demonMark (Unity: Demonmark)", label: "Demon Mark (a crit bursts them: +25% crit damage each)", params: [P("count", "marks", 1, 1, 5), TURNS(3, 4)],
      chance: true, value: (p) => p.count * 14, text: (p) => `${plural(p.count, "Demon Mark")} ${turnsTxt(p.turns)} (the next crit on it bursts them: +25% crit damage each)` },
    { id: "iai", cat: "damage", game: "iai (Unity: Chibimaru)", label: "Iai (marks now; a certain crit as her next turn begins)", params: [P("mult", "% ATK, always a crit", 300, 5, 1000, 5), P("count", "marks now", 2, 0, 5), P("pp", "PP (hand-set)", 240, 20, 800, 10)],
      value: (p) => Number(p.pp), text: (p) => `${plural(p.count, "Demon Mark")} now, and as her next turn begins a cut of ${p.mult}% ATK that always crits` },
    { id: "furnace", cat: "buff", game: "furnace (Unity: Jigokumaru)", label: "Hell Furnace (whoever hits him is marked)", params: [TURNS(2, 3), P("pp", "PP (hand-set)", 120, 20, 600, 10)],
      value: (p) => Number(p.pp), text: (p) => `${turnsTxt(p.turns)}, whoever hits him is given a Demon Mark` },
    { id: "lanterns", cat: "buff", game: "lanterns (Unity: Shiragami)", label: "Lanterns (hits that would not crit do)", params: [P("count", "lanterns", 4, 1, 8), TURNS(3, 4), P("pp", "PP (hand-set)", 200, 20, 600, 10)],
      value: (p) => Number(p.pp), text: (p) => `lights ${plural(p.count, "lantern")} ${turnsTxt(p.turns)}: each makes a hit of his side that would not crit into one` },
    { id: "condemn", cat: "damage", game: "condemn (Unity: Onikatsu)", label: "Execution Order (likelier to crit; a crit spreads the marks)", params: [P("mult", "% ATK", 180, 5, 1000, 5), P("crit", "% crit chance on this hit", 30, 0, 100, 5), P("count", "marks spread at most", 3, 1, 5)],
      value: (p) => K.hit * pct(p.mult) * (1 + pct(p.crit) * 0.5) + p.count * 14 * 2, text: (p) => `${p.mult}% ATK with +${p.crit}% crit chance; if it crits, the marks it burst (to ${p.count}) are stamped on every other enemy` },
    // Stillwind (Unity): Echo (a skill acts a second time, weaker), Hurried, and being slower than what it hits.
    { id: "echo", cat: "rider", game: "echo (Unity: Stillwind)", label: "Rider: Echo (the skill may act again)", params: [P("chance", "% chance", 25, 5, 100, 5), P("chain", "Echoes in a row at most", 1, 1, 3), P("falloff", "% of the last, each further Echo", 100, 10, 100, 5), P("pp", "PP of this skill", 150, 20, 800, 10)],
      value: (p) => p.pp * pct(p.chance) * 0.6 * (p.chain > 1 ? 1 + pct(p.chance) * pct(p.falloff) : 1), text: (p) => `${p.chance}% chance to Echo: the skill acts a second time, at 60%${p.chain > 1 ? ` (an Echo may Echo again, to ${p.chain}, each ${p.falloff}% of the last)` : ""}` },
    { id: "echoUp", cat: "buff", game: "echoUp (Unity: Stillwind)", label: "+% Echo chance", params: [P("amt", "% Echo chance", 10, 5, 50, 5), TURNS(2, 3)],
      value: (p) => pct(p.amt) * 150 * 0.6 * p.turns, text: (p) => `+${p.amt}% Echo chance ${turnsTxt(p.turns)}` },
    { id: "resonant", cat: "buff", game: "resonant (Unity: Suun)", label: "Resonant (the next skill is certain to Echo)", params: [TURNS(2, 3)],
      value: () => 150 * 0.6 * 0.8, text: (p) => `its next skill within ${plural(p.turns, "turn")} is certain to Echo` },
    { id: "lull", cat: "buff", game: "lull (Unity: Shyren)", label: "Lulled (slower on purpose)", params: [P("amt", "% slower", 10, 5, 40, 5), TURNS(2, 3)],
      value: () => 0, text: (p) => `${p.amt}% slower ${turnsTxt(p.turns)}` },
    { id: "hurried", cat: "debuff", game: "hurried (Unity: Stillwind)", label: "Hurried (faster; more damage from anyone slower)", params: [P("amt", "% faster", 20, 5, 50, 5), P("vuln", "% more damage from the slower", 15, 5, 50, 5), TURNS(2, 3)],
      chance: true, value: (p) => pct(p.vuln) * K.incomingTurn * 0.6 * p.turns, text: (p) => `Hurried ${turnsTxt(p.turns)}: ${p.amt}% faster, and ${p.vuln}% more damage from anyone slower` },
    { id: "immovable", cat: "buff", game: "immovable (Unity: Zoar)", label: "Immovable (a stance: less damage, answers hits)", params: [P("cut", "% less damage", 30, 5, 60, 5), P("chance", "% chance to answer a hit", 35, 5, 100, 5), P("mult", "% DEF", 60, 5, 300, 5), TURNS(2, 3), P("pp", "PP (hand-set)", 150, 20, 600, 10)],
      value: (p) => Number(p.pp), text: (p) => `a stance ${turnsTxt(p.turns)}: ${p.cut}% less damage, and ${p.chance}% chance to answer each hit with ${p.mult}% DEF` },
    { id: "aftershock", cat: "damage", game: "aftershock (Unity: Khyren)", label: "Aftershock (lands again as the target's next turn begins)", params: [P("mult", "% ATK, now and again", 200, 5, 1000, 5), P("splash", "% ATK to the rest of its row", 80, 0, 300, 5)],
      value: (p) => K.hit * (pct(p.mult) * (1 + K.dotDelay) + pct(p.splash) * 0.8), text: (p) => `${p.mult}% ATK, ${p.splash}% to the rest of its row, and the blow lands again as the target's next turn begins` },
    { id: "encore", cat: "buff", game: "encore (Unity: Shyren)", label: "Encore (an ally repeats its last skill)", params: [P("pct", "% of the skill", 80, 10, 100, 5), P("pp", "PP (hand-set)", 160, 20, 600, 10)],
      value: (p) => Number(p.pp), text: (p) => `repeats its last skill at once, at ${p.pct}%` },
    { id: "stillHour", cat: "buff", game: "stillHour (Unity: Pride)", label: "The Still Hour (meters fill slowest first)", params: [TURNS(2, 3), P("pp", "PP (hand-set)", 180, 20, 600, 10)],
      value: (p) => Number(p.pp), text: (p) => `${turnsTxt(p.turns)}, the whole field's turn meters fill slowest first` },
    { id: "stillAir", cat: "stat", game: "stillAir (Unity: Pride)", label: "Stat: nobody's speed stands above its base", params: [P("amt", "on", 1, 1, 1)],
      value: () => 30, text: () => "while it lives, nobody's speed stands above its base" },
    { id: "unhurried", cat: "stat", game: "unhurried (Unity: Zoar)", label: "Stat: −% damage from faster attackers", params: [P("amt", "% less damage", 20, 5, 60, 5)],
      value: (p) => pct(p.amt) * K.incomingTurn * 2 * 0.7, text: (p) => `takes ${p.amt}% less damage from attackers faster than it` },
    { id: "stillness", cat: "stat", game: "stillness (Unity: Stillwind)", label: "Stat: −speed (slow on purpose)", params: [P("amt", "% slower", 15, 5, 40, 5)],
      value: (p) => -pct(p.amt) * K.allyTurn * K.tempoCap, text: (p) => `${p.amt}% slower, on purpose` },
    { id: "dotProof", cat: "stat", game: "dotProof (Unity: Lana)", label: "Stat: burns, poisons and bleeds don't land on it", params: [P("amt", "on", 1, 1, 1)],
      value: () => 12, text: () => "burns, poisons and bleeds don't land on it" },
    // A staged boss (the Bosses tab; Unity: Combat/BattleStages.cs). Bosses answer to no budget: these values are rough.
    { id: "bound", cat: "stat", game: "bound (Unity: a chained boss)", label: "Boss: −% damage taken per pedestal standing", params: [P("amt", "% less damage per pedestal", 10, 1, 15, 1)],
      value: (p) => pct(p.amt) * K.incomingTurn * 3, text: (p) => `takes ${p.amt}% less damage for each pedestal still standing` },
    { id: "slippingLinks", cat: "stat", game: "slippingLinks (Unity: a chained boss)", label: "Boss: +% ATK each time a pedestal falls", params: [P("amt", "% ATK per pedestal", 10, 1, 50, 1)],
      value: (p) => K.hit * pct(p.amt) * 3, text: (p) => `+${p.amt}% ATK for the rest of the fight each time a pedestal falls` },
    { id: "thickHide", cat: "stat", game: "thickHide (Unity: a staged boss)", label: "Boss: the first hit between its turns is −% weaker", params: [P("amt", "% weaker", 40, 5, 90, 5)],
      value: (p) => pct(p.amt) * K.incomingTurn * 0.3, text: (p) => `the first hit it takes between its turns is ${p.amt}% weaker` },
    { id: "hpScaled", cat: "rider", game: "hpScaled (Unity: a staged boss)", label: "Rider: damage × the caster's share of HP left", params: [P("floor", "% of the damage at the least", 40, 0, 100, 5)],
      value: () => 0, text: (p) => `its damage is multiplied by the share of HP it has left (${p.floor}% at the least)` },
    { id: "strainChains", cat: "combo", game: "strainChains (Unity: a chained boss)", label: "Boss: damage one of its own pedestals", params: [P("share", "% of the pedestal's max HP", 34, 5, 100, 1)],
      value: () => 0, text: (p) => `one of its own pedestals loses ${p.share}% of its max HP` },
    { id: "wardedGuard", cat: "stat", game: "wardedGuard (Unity: Boris)", label: "Stat: −% damage taken while Warded", params: [P("amt", "% less damage", 15, 5, 60, 5)],
      value: (p) => pct(p.amt) * K.incomingTurn * 2 * 0.4, text: (p) => `takes ${p.amt}% less damage while Warded` },
    { id: "longWard", cat: "stat", game: "longWard (Unity: Dial)", label: "Stat: each ally's first Ward lasts a turn longer", params: [P("amt", "on", 1, 1, 1)],
      value: () => 25, text: () => "each ally's first Ward lasts a turn longer" },
    // Blindeyes (Unity): Confused. Half its skills land on the wrong side (its attacks on its own allies, its support on yours); never on a boss.
    { id: "confused", cat: "control", game: "confused (Unity: Blindeyes)", label: "Confused (half its skills hit its own side)", params: [TURNS(1, 3)],
      chance: true, value: (p) => K.allyTurn * p.turns * 0.45, text: (p) => `Confused ${turnsTxt(p.turns)} (half its skills land on its own side)` },
    { id: "prophecy", cat: "debuff", game: "prophecy (Unity: Seer)", label: "Its Confused always misfires", params: [],
      value: () => 35, text: () => `its Confused always misfires` },
    { id: "confession", cat: "debuff", game: "confession (Unity: Inquisitor)", label: "Its Confused is locked (no cleanse, no countdown)", params: [TURNS(2, 3)],
      value: (p) => p.turns * 20, text: (p) => `its Confused can't be cleansed and doesn't run down ${turnsTxt(p.turns)}` },
    { id: "extendConfused", cat: "debuff", game: "extendConfused (Unity: Witness)", label: "Extend Confused", params: [P("turns", "extra turns", 1, 1, 3)],
      value: (p) => p.turns * 20, text: (p) => `Confused on the target lasts ${plural(p.turns, "turn")} longer` },
    { id: "gaze", cat: "buff", game: "gaze (Unity: Shudder)", label: "Gaze (enemies that hit it may be Confused)", params: [P("chance", "% to Confuse an enemy that hits it", 60, 10, 100, 5), TURNS(2, 3)],
      value: (p) => pct(p.chance) * p.turns * K.allyTurn * 0.3, text: (p) => `${turnsTxt(p.turns)}, an enemy that hits it has a ${p.chance}% chance to be Confused for a turn` },
    { id: "turnBlades", cat: "control", game: "turnBlades (Unity: Quathris)", label: "Every Confused enemy strikes its own side", params: [P("pp", "PP (hand-set)", 120, 20, 600, 10)],
      value: (p) => Number(p.pp), text: () => `every Confused enemy at once strikes its own side with its skill 1` },
    { id: "masquerade", cat: "control", game: "masquerade (Unity: Morpheus)", label: "The target casts its heaviest ready skill for your side", params: [P("pp", "PP (hand-set)", 150, 20, 600, 10)],
      chance: true, value: (p) => Number(p.pp), text: () => `the target at once casts its heaviest ready skill for your side, and it goes on cooldown` },
    { id: "confusePierce", cat: "stat", game: "confusePierce (Unity: Seer)", label: "Stat: its Confused ignores % resistance", params: [P("amt", "% resistance ignored", 30, 5, 80, 5)],
      value: (p) => pct(p.amt) * 40, text: (p) => `its Confused ignores ${p.amt}% of the target's resistance` },
    { id: "wakingDream", cat: "stat", game: "wakingDream (Unity: Morpheus)", label: "Stat: an enemy whose Confused ends takes % ATK", params: [P("amt", "% ATK", 60, 10, 200, 5)],
      value: (p) => pct(p.amt) * K.hit * 0.35, text: (p) => `an enemy whose Confused ends takes ${p.amt}% ATK` },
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

// >>> S3 signatures rubric
{ id: "shelter", cat: "heal", game: "shelter (Unity: Bark, Mother)", label: "Sheltered (out of the enemy's reach)", params: [P("turns", "turns", 2, 1, 3)],
  value: (p) => K.incomingTurn * 0.6 * p.turns, text: (p) => `sheltered for ${p.turns} turn(s): out of the enemy's reach while anyone else stands` },
{ id: "silence", cat: "control", game: "silence (Unity: Silencia)", label: "Silence (basic attack only)", params: [P("turns", "turns", 2, 1, 3)],
  chance: true, value: (p) => 40 * p.turns, text: (p) => `silenced for ${p.turns} turn(s): its basic attack only, and it pays double Tithe` },
{ id: "buffLock", cat: "buff", game: "buffLock (Unity: Locke)", label: "Buffs locked against stripping", params: [P("turns", "turns", 2, 1, 4)],
  value: (p) => 8 * p.turns, text: (p) => `buffs can't be stripped or stolen for ${p.turns} turn(s)` },
{ id: "roughcut", cat: "damage", game: "roughcut (Unity: Roughcut)", label: "Roughcut: carve himself, then strike", params: [P("mult", "% ATK", 180, 5, 1000, 5), P("amt", "% ATK per carving", 15, 1, 50), P("cost", "% more damage taken per carving", 8, 0, 30)],
  value: (p) => K.hit * pct(p.mult) * 1.4 + pct(p.amt) * K.allyTurn * K.horizon * 0.5 - pct(p.cost) * K.incomingTurn * K.horizon * 0.3, text: (p) => `carves himself (3 times a fight: +${p.amt}% ATK, half that in speed, +${p.cost}% damage taken), then ${p.mult}% ATK damage; fully carved, it hits the whole row` },
{ id: "twinBlades", cat: "damage", game: "twinBlades (Unity: Pietra)", label: "Twin blades: two enemies, each other's Cracks", params: [P("mult", "% ATK", 200, 5, 1000, 5), P("per", "% per Crack on the other", 25, 0, 100, 5)],
  value: (p) => K.hit * pct(p.mult) * aoe(2) * (1 + pct(p.per) * K.shatterCracks), text: (p) => `${p.mult}% ATK damage to the target and to the most-Cracked other enemy, each +${p.per}% per Crack on the other; then both sets of Cracks shatter` },
{ id: "mosaic", cat: "heal", game: "mosaic (Unity: Mosaic)", label: "Mosaic: share buffs, heal per kind", params: [P("pct", "% max HP", 14, 1, 100), P("per", "% more per different buff", 10, 0, 50), P("turns", "turns", 2, 1, 4)],
  value: (p) => healPP(p.pct) * (1 + pct(p.per) * 2) * aoe(7) * K.overheal + 60, text: (p) => `every ally gains a buff a teammate has and it lacks (${p.turns} turns); all allies heal ${p.pct}% max HP, +${p.per}% for each different buff on the team` },
{ id: "ricochet", cat: "damage", game: "ricochet (Unity: Pietro)", label: "Ricochet between Cracked enemies", params: [P("mult", "% ATK", 90, 5, 1000, 5), P("per", "% more per bounce", 20, 0, 100, 5), P("bounces", "bounces", 4, 1, 7), P("back", "% turn meter per bounce", 8, 0, 30)],
  value: (p) => K.hit * pct(p.mult) * aoe(p.bounces) * (1 + pct(p.per) * (p.bounces - 1) / 2) + p.bounces * 12 + pct(p.back) * p.bounces * K.allyTurn * K.tempoCap, text: (p) => `ricochets through up to ${p.bounces} enemies, the most Cracked first: ${p.mult}% ATK, +${p.per}% each bounce, a Crack each; returns as ${p.back}% turn meter per bounce` },
{ id: "envyShield", cat: "heal", game: "envyShield (Unity: Envy)", label: "Shield the size of the max-HP gap", params: [P("share", "% of the gap", 100, 10, 200, 5), P("pct", "% max HP at least", 15, 1, 100), P("turns", "turns", 3, 1, 5)],
  value: (p) => healPP(Math.max(p.pct, 25 * pct(p.share))) * K.shieldDecay, text: (p) => `a shield of ${p.share}% of the gap between the biggest enemy's max HP and his own (at least ${p.pct}% of his max HP, at most all of it)` },
{ id: "mirrorGift", cat: "damage", game: "mirrorGift (Unity: Aniani)", label: "Mirrors to allies, the rest as the lance", params: [P("mult", "% DEF", 80, 5, 1000, 5), P("mirrors", "mirrors (her charges, when she has them)", 6, 1, 8), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.hit * pct(p.mult) * K.defPerAtk * p.mirrors * 0.6, text: (p) => `a mirror to each ally for ${p.turns} turns (it answers the next hit on that ally for ${p.mult}% of her DEF; unused, it fires at a random enemy); mirrors left over strike the target for ${p.mult}% DEF each` },
{ id: "drill", cat: "damage", game: "drill (Unity: Bit)", label: "Drill that stays lodged", params: [P("mult", "% DEF", 120, 5, 1000, 5), P("tick", "% DEF each turn", 50, 5, 300, 5), P("turns", "turns", 4, 1, 6)],
  value: (p) => K.hit * K.defPerAtk * (pct(p.mult) + pct(p.tick) * Math.min(p.turns, 3) * K.dotDelay) + 20, text: (p) => `${p.mult}% DEF damage and the drill lodges for ${p.turns} turns: ${p.tick}% DEF each turn and no shields, until the target attacks Bit` },
{ id: "decree", cat: "buff", game: "decree (Unity: Polarus)", label: "Decree: skills freeze their users", params: [P("turns", "turns", 2, 1, 4)],
  value: (p) => 35 * p.turns, text: (p) => `for ${p.turns} turns any enemy that uses a skill other than its basic is frozen after it (it can resist)` },
{ id: "overflowHeal", cat: "heal", game: "overflowHeal (Unity: Cain)", label: "Great heal whose overheal strikes a chain", params: [P("pct", "% own max HP", 70, 5, 300, 5), P("share", "% of the overheal", 100, 10, 200, 5), P("chain", "enemies in the chain", 3, 1, 7)],
  value: (p) => healPP(p.pct) * 0.8 + K.hit * pct(p.pct * 0.12) * K.hpPerAtk * pct(p.share) * aoe(p.chain), text: (p) => `heals ${p.pct}% of his own max HP; ${p.share}% of what overflows strikes a chain of ${p.chain} enemies, the healthiest first` },
{ id: "breakingWave", cat: "damage", game: "breakingWave (Unity: Tide)", label: "Wave: more vs high HP, drains meter", params: [P("mult", "% target max HP", 14, 1, 50), P("drain", "% of the HP share lost, as turn meter", 200, 0, 500, 10)],
  value: (p) => tgtHp(p.mult) * 1.1 + pct(p.mult) * pct(p.drain) * K.allyTurn * K.tempoCap, text: (p) => `damage of ${p.mult}% of the target's max HP at full HP (half that at none); it loses ${p.drain}% turn meter for each 1% of HP it lost` },
{ id: "skullSpirit", cat: "buff", game: "skullSpirit (Unity: Gravok)", label: "Skull spirit repeats his hits", params: [P("share", "% of each hit", 40, 5, 100, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => pct(p.share) * K.allyTurn * p.turns * 0.9, text: (p) => `a skull spirit for ${p.turns} turns: each of his skill hits lands again at ${p.share}%` },
{ id: "bellRinger", cat: "buff", game: "bellRinger (Unity: Allarm)", label: "Bell: an extra turn with cooldowns refreshed", params: [P("turns", "turns", 2, 1, 4)],
  value: (p) => K.allyTurn * K.tempoCap + 70, text: (p) => `sets the bell: in ${p.turns} turns the ally's cooldowns refresh and it takes another turn` },
{ id: "seeds", cat: "heal", game: "seeds (Unity: Bloom)", label: "Seeds: delayed revive and heal", params: [P("pct", "% max HP the fallen rise with", 30, 5, 100, 5), P("heal", "% max HP for the most hurt", 30, 5, 100, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => (150 + healPP(p.pct) * 0.5) * 0.5 + healPP(p.heal) * 0.8, text: (p) => `plants seeds: in ${p.turns} turns every fallen ally rises at ${p.pct}% HP and the most hurt ally heals ${p.heal}%` },
{ id: "dream", cat: "control", game: "dream (Unity: Elder)", label: "Shared dream", params: [P("mult", "% ATK each turn", 80, 5, 400, 5), P("turns", "turns", 3, 1, 4)],
  chance: true, value: (p) => K.allyTurn * p.turns * 0.8 + K.hit * pct(p.mult) * p.turns * K.dotDelay - K.allyTurn * K.dozeCost * p.turns, text: (p) => `both fall asleep for ${p.turns} turns: the target takes ${p.mult}% ATK each turn and no hit wakes it; only waking him does` },
{ id: "bearHug", cat: "debuff", game: "bearHug (Unity: Thorn)", label: "Bear hug: taunt and poison per attack", params: [P("mult", "% ATK poison per attack", 40, 5, 200, 5), P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => 30 * p.turns + K.hit * pct(p.mult) * 2 * K.dotDelay, text: (p) => `bear hug for ${p.turns} turns: it can only attack him, and each attack poisons it (${p.mult}% ATK a turn for 3 turns)` },
{ id: "stakes", cat: "damage", game: "stakes (Unity: Kaz)", label: "Javelins: staked enemies share burns", params: [P("mult", "% ATK", 120, 5, 1000, 5), P("count", "enemies", 4, 1, 7), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.hit * pct(p.mult) * aoe(p.count) + 25, text: (p) => `${p.mult}% ATK damage to up to ${p.count} enemies, staked for ${p.turns} turns: a burn on one staked enemy lands on them all` },
{ id: "furnaceFists", cat: "damage", game: "furnaceFists (Unity: Vulkarn)", label: "Furnace fists: heat to burns, then detonate", params: [P("mult", "% ATK", 150, 5, 1000, 5), P("pct", "% max HP per burn", 3, 0.5, 15, 0.5), P("turns", "turns", 2, 1, 4)],
  value: (p) => K.hit * pct(p.mult) + tgtHp(p.pct) * 3 * p.turns, text: (p) => `a burn (${p.pct}% max HP, ${p.turns} turns) for each heat stoked (one a turn, up to 5), ${p.mult}% ATK damage, then every burn on the target goes off at once` },
{ id: "hoard", cat: "buff", game: "hoard (Unity: Greed)", label: "Hoard a share of all damage, then pay out", params: [P("share", "% of the side's damage", 25, 5, 100, 5), P("pct", "% turn meter at the payout", 20, 0, 100, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => pct(p.share) * K.allyTurn * 3 * p.turns * 0.5 + pct(p.pct) * K.allyTurn * K.tempoCap * aoe(7), text: (p) => `for ${p.turns} turns ${p.share}% of all his side's damage is hoarded; then it pays out as healing, split across the team, with ${p.pct}% turn meter each` },
{ id: "meltBeam", cat: "damage", game: "meltBeam (Unity: Magna)", label: "Beam down the column, melting shields", params: [P("mult", "% ATK", 170, 5, 1000, 5), P("pct", "% max HP per burn", 3, 0.5, 15, 0.5), P("turns", "turns", 2, 1, 4)],
  value: (p) => K.hit * pct(p.mult) * aoe(2) + tgtHp(p.pct) * p.turns * K.dotDelay * 0.8, text: (p) => `${p.mult}% ATK damage down the target's column; shields and DEF buffs on those hit melt into burns (${p.pct}% max HP, ${p.turns} turns) first` },
{ id: "heldBreath", cat: "damage", game: "heldBreath (Unity: Ignar)", label: "Held breath: a delayed great hit", params: [P("mult", "% ATK", 400, 5, 2000, 5)],
  value: (p) => K.hit * pct(p.mult) * 0.8, text: (p) => `breathes in: at the start of his next turn, ${p.mult}% ATK damage; a heavy hit (15% of his max HP) makes him cough it at a random enemy at half` },
{ id: "bothBarrels", cat: "damage", game: "bothBarrels (Unity: Rajan)", label: "Both barrels, again on a kill", params: [P("mult", "% ATK per barrel", 150, 5, 1000, 5)],
  value: (p) => K.hit * pct(p.mult) * 2.2, text: (p) => `${p.mult}% ATK damage to the target and to the lowest-HP enemy; if either falls, he fires once more` },
{ id: "magmaBall", cat: "buff", game: "magmaBall (Unity: Boros)", label: "Magma ball passed round the team", params: [P("crit", "% crit chance for its holder", 25, 5, 100, 5), P("mult", "% ATK when it returns", 150, 5, 1000, 5), P("per", "% ATK more per pass", 50, 0, 300, 5)],
  value: (p) => pct(p.crit) * K.critMult * K.allyTurn * 3 + K.hit * (pct(p.mult) + pct(p.per) * 3) * 0.8, text: (p) => `tosses the magma ball to an ally: its holder has +${p.crit}% crit chance and it passes to each ally that acts; back with him it explodes for ${p.mult}% ATK, +${p.per}% per pass` },
{ id: "bulwark", cat: "heal", game: "bulwark (Unity: Magnus)", label: "Planted shield that taunts until broken", params: [P("pct", "% max HP", 30, 1, 100), P("turns", "turns", 3, 1, 5)],
  value: (p) => healPP(p.pct) * K.shieldDecay + 40 * Math.min(p.turns, 2), text: (p) => `plants his shield: ${p.pct}% max HP for ${p.turns} turns, and he taunts until it breaks` },
{ id: "spiritHerd", cat: "damage", game: "spiritHerd (Unity: Morthuun)", label: "Spirit herd: a bull per fallen hero", params: [P("mult", "% ATK per bull", 90, 5, 1000, 5), P("pct", "% max HP per bull for the risen ally", 10, 1, 50), P("cap", "bulls at most", 6, 1, 12)],
  value: (p) => K.hit * pct(p.mult) * 2.5 * 0.95 + (150 + healPP(p.pct * 2.5) * 0.5) * 0.5, text: (p) => `a spirit bull for every hero fallen this fight (either side, 1 to ${p.cap}), each ${p.mult}% ATK on a random enemy; the newest fallen ally rises with ${p.pct}% HP per bull` },
{ id: "takeAim", cat: "damage", game: "takeAim (Unity: Zharaka)", label: "Aimed shot, loosed next turn", params: [P("mult", "% ATK", 350, 5, 2000, 5), P("per", "% more per hit the target took meanwhile", 10, 0, 50)],
  value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * 2) * 0.85, text: (p) => `takes aim: at the start of her next turn, ${p.mult}% ATK damage that can't be dodged, +${p.per}% for every hit the target took meanwhile (if it fell, the enemy behind it)` },
{ id: "bloodPact", cat: "buff", game: "bloodPact (Unity: Azrakar)", label: "Pact: the ally's healing hurts the enemy", params: [P("share", "% of the healing", 100, 10, 200, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.hit * 0.6 * pct(p.share) * p.turns, text: (p) => `binds an ally and an enemy for ${p.turns} turns: whatever heals the ally damages the enemy for ${p.share}% of it` },
{ id: "stampede", cat: "damage", game: "stampede (Unity: Thaarmor)", label: "Shield charge that drives the row back", params: [P("mult", "% DEF", 120, 5, 1000, 5)],
  value: (p) => K.hit * pct(p.mult) * K.defPerAtk * 1.5 + 35, text: (p) => `${p.mult}% DEF damage and driven a row back; with no free hex behind it is hit again and stunned (it can resist the stun)` },
{ id: "yoke", cat: "buff", game: "yoke (Unity: Maulgor)", label: "Yoked to an ally", params: [P("share", "% of its damage he takes", 50, 5, 90, 5), P("mult", "% of its ATK when he gores", 80, 5, 400, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.incomingTurn * pct(p.share) * p.turns * 0.5 + K.hit * pct(p.mult) * 0.5 * p.turns, text: (p) => `yoked to an ally for ${p.turns} turns: he takes ${p.share}% of its damage, and whenever he gores it strikes too for ${p.mult}% of its ATK` },
{ id: "foretell", cat: "debuff", game: "foretell (Unity: Cleo)", label: "Foretell an enemy's next skill", params: [P("cut", "% weaker", 50, 10, 90, 5), P("pct", "% turn meter for her team", 15, 0, 50, 5), P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => K.incomingTurn * 1.5 * pct(p.cut) + pct(p.pct) * K.allyTurn * K.tempoCap * aoe(7), text: (p) => `foretells its next skill (within ${p.turns} turns): it lands ${p.cut}% weaker and her team gains ${p.pct}% turn meter` },
{ id: "juggle", cat: "damage", game: "juggle (Unity: Lucian)", label: "Throw every juggled ball", params: [P("mult", "% ATK per ball", 110, 5, 1000, 5)],
  value: (p) => K.hit * pct(p.mult) * 3 * 0.95, text: (p) => `throws every ball he is juggling (+1 each turn he isn't hit, up to 5; a hit drops one): ${p.mult}% ATK each, the first at the target, the rest at random` },
{ id: "fireSwig", cat: "damage", game: "fireSwig (Unity: Franz)", label: "Fire swig, bigger each cast", params: [P("mult", "% max HP", 6, 1, 100), P("per", "% more per earlier swig", 30, 0, 100, 5), P("pct", "% max HP burn on the oiled", 3, 0.5, 15, 0.5)],
  value: (p) => K.hit * pct(p.mult) * K.hpPerAtk * (1 + pct(p.per)) + tgtHp(p.pct) * 2 * K.oiledShare * 0.5, text: (p) => `${p.mult}% max-HP damage, +${p.per}% for each earlier swig (up to two); oiled enemies burn (${p.pct}% max HP, 2 turns), and lighting three earns a taunt and +10% max HP (to +30%)` },
{ id: "ballGuard", cat: "heal", game: "ballGuard (Unity: Lin)", label: "Ball that takes hits, then is kicked", params: [P("pct", "% max HP shield", 25, 1, 100), P("mult", "% max HP kick", 12, 1, 100)],
  value: (p) => healPP(p.pct) * K.shieldDecay + K.hit * pct(p.mult) * K.hpPerAtk * aoe(3) * 0.5, text: (p) => `the ball shields her for ${p.pct}% max HP; if it survives to her next turn she kicks it through the enemy front row for ${p.mult}% max HP` },
{ id: "callOut", cat: "debuff", game: "callOut (Unity: Carl)", label: "Call out the strongest enemy", params: [P("pct", "% turn meter if it falls", 20, 0, 100, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => 40 * p.turns + pct(p.pct) * K.allyTurn * K.tempoCap * aoe(7) * 0.3, text: (p) => `calls out the enemy with the most ATK for ${p.turns} turns: they can only go for each other (it can resist); if it falls his team gains ${p.pct}% turn meter` },
{ id: "reservoir", cat: "heal", game: "reservoir (Unity: Sloth)", label: "Reservoir of the side's overheal", params: [P("pct", "% max HP", 12, 1, 100), P("cap", "% of his max HP stored at most", 60, 10, 200, 5)],
  value: (p) => (healPP(p.pct) + healPP(p.cap * 0.15)) * aoe(7) * K.overheal, text: (p) => `heals all allies ${p.pct}% max HP, and pours out the reservoir (all his side's overhealing, up to ${p.cap}% of his max HP), split across the team` },
{ id: "tideDance", cat: "damage", game: "tideDance (Unity: Wave)", label: "Dance, a step longer each cast", params: [P("mult", "% ATK per step", 90, 5, 1000, 5), P("steps", "steps at first", 3, 1, 8)],
  value: (p) => K.hit * pct(p.mult) * (p.steps + 1), text: (p) => `${p.steps} steps, one more each cast (up to 4 more; a stun starts her over): each step is ${p.mult}% ATK on the next bleeding enemy` },
{ id: "barnacles", cat: "damage", game: "barnacles (Unity: Othragon)", label: "Shed barnacles as shrapnel", params: [P("mult", "% ATK", 60, 5, 1000, 5), P("per", "% ATK more per barnacle", 12, 0, 100), P("pct", "% of its own ATK bled a turn", 20, 5, 100, 5), P("amt", "% speed up, DEF down", 20, 0, 100, 5)],
  value: (p) => K.hit * (pct(p.mult) + pct(p.per) * 4) + 25, text: (p) => `sheds his barnacles (one grown each time he is hit, up to 10): ${p.mult}% ATK, +${p.per}% per barnacle, and a bleed (${p.pct}%, 2 turns); he gains ${p.amt}% speed and loses ${p.amt}% DEF for 2 turns` },
{ id: "coral", cat: "damage", game: "coral (Unity: Kaisha)", label: "Coral that grows in the wound", params: [P("mult", "% ATK", 180, 5, 1000, 5), P("burst", "% ATK when it bursts", 120, 5, 1000, 5), P("pct", "% of its own ATK bled a turn", 20, 5, 100, 5)],
  value: (p) => K.hit * pct(p.mult) + K.hit * pct(p.burst) * 1.5 * aoe(2) * 0.7 + 45, text: (p) => `${p.mult}% ATK damage, a bleed (${p.pct}%, 3 turns), and coral that grows each turn: after three it bursts on the target's row for ${p.burst}% ATK (+25% per turn grown) and calls a Pack Strike` },
{ id: "uncork", cat: "damage", game: "uncork (Unity: Hallow)", label: "Uncorked bottle: lightning each turn", params: [P("mult", "% ATK per strike", 120, 5, 1000, 5), P("chance", "% chance of overboard", 30, 0, 100, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.hit * pct(p.mult) * (1 + p.turns) * 0.95 + pct(p.chance) * 90 * p.turns * 0.85, text: (p) => `uncorks: ${p.mult}% ATK now, and for ${p.turns} turns lightning strikes a random enemy each turn for the same, ${p.chance}% to throw it overboard; the cooldown starts when the bottle is corked` },
{ id: "xMark", cat: "debuff", game: "xMark (Unity: Polo)", label: "X marks the spot", params: [P("amt", "% more damage taken", 30, 5, 100, 5), P("turns", "turns", 3, 1, 5)],
  chance: true, value: (p) => pct(p.amt) * K.allyTurn * K.focus * p.turns * K.assist + 10, text: (p) => `X marks the spot for ${p.turns} turns: +${p.amt}% damage taken, and if it dies there his team's cooldowns drop by 1` },
{ id: "anchorDive", cat: "damage", game: "anchorDive (Unity: Talon)", label: "Hook an enemy and dive", params: [P("mult", "% DEF", 180, 5, 1000, 5), P("pct", "% max HP shield", 20, 1, 100), P("turns", "turns", 2, 1, 3)],
  value: (p) => K.hit * pct(p.mult) * K.defPerAtk + 120 * p.turns * K.accuracy * 0.8 - K.allyTurn * 0.5 + healPP(p.pct) * K.shieldDecay, text: (p) => `${p.mult}% DEF damage, then both go overboard (it can resist): the enemy for ${p.turns} turns, Talon for 1, and he surfaces with a ${p.pct}% max HP shield` },
{ id: "feast", cat: "combo", game: "feast (Unity: Carrion)", label: "Eat a corpse for permanent stats", params: [P("amt", "% HP, ATK and DEF", 10, 1, 50)],
  value: (p) => pct(p.amt) * (K.allyTurn + K.incomingTurn * K.hitsTaken) * K.horizon * 0.5 * 0.7, text: (p) => `eats a corpse (either side's): +${p.amt}% HP, ATK and DEF for the rest of the fight, every time; the corpse can't be revived` },
{ id: "raiseFlock", cat: "board", game: "raiseFlock (Unity: Necros)", label: "Raise two bird skeletons from enemy corpses", params: [P("pct", "% of the corpse's HP, ATK and DEF", 60, 10, 150, 5)],
  value: (p) => pct(p.pct) * (K.allyTurn * 0.9 + K.incomingTurn) * (K.horizon / 2) * K.raiseOdds * 1.6 + (1 - K.raiseOdds) * 40, text: (p) => `raises a Bone Heron and a Bone Cassowary on enemy corpses, each with ${p.pct}% of its corpse's HP, ATK and DEF and all its speed (one of each; standing ones are restored; with no corpse, the strongest ally takes +40% ATK, −30% DEF and loses 30% HP)` },
{ id: "ghostCast", cat: "board", game: "ghostCast (Unity: Malachar)", label: "A fallen ally's ghost casts its skill 3", params: [P("pp", "PP of the skill cast", 150, 20, 800, 10)],
  value: (p) => p.pp * 0.7, text: (p) => `a fallen ally's ghost returns to cast its own skill 3 once` },
{ id: "omen", cat: "debuff", game: "omen (Unity: Omen)", label: "A death pronounced", params: [P("share", "% of the damage taken meanwhile", 50, 5, 200, 5), P("turns", "turns", 3, 1, 5)],
  chance: true, value: (p) => pct(p.share) * K.allyTurn * K.focus * p.turns * 0.8, text: (p) => `pronounces its death: in ${p.turns} turns, ${p.share}% of all the damage it took meanwhile lands again (nothing cleanses it)` },
{ id: "impale", cat: "damage", game: "impale (Unity: Shrike)", label: "Impale: pinned, bleeding, bound for the larder", params: [P("mult", "% ATK", 200, 5, 1000, 5), P("pct", "% of its own ATK bled a turn", 20, 5, 100, 5), P("amt", "% ATK for good if it dies impaled", 15, 1, 50), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.hit * pct(p.mult) + 45 + pct(p.amt) * K.allyTurn * K.horizon * 0.5 * 0.3, text: (p) => `impales for ${p.turns} turns: ${p.mult}% ATK damage, a bleed (${p.pct}%), and it can't be moved; if it dies impaled it can't be revived and Shrike keeps +${p.amt}% ATK` },
{ id: "challenge", cat: "debuff", game: "challenge (Unity: Brakkus)", label: "Marked enemy's hits land on him", params: [P("mark", "his damage to it ×, as %", 140, 100, 400, 10), P("turns", "turns", 3, 1, 4)],
  chance: true, value: (p) => K.incomingTurn * p.turns * 0.6 + 30, text: (p) => `marks it for ${p.turns} turns (his hits ×${p.mark}%): while the mark holds, its hits on his allies land on him instead` },
{ id: "cub", cat: "heal", game: "cub (Unity: Selvara)", label: "Cub: an ally can't fall this turn", params: [P("turns", "turns", 1, 1, 3)],
  value: (p) => 90 + K.allyTurn * K.tempoCap * 0.7, text: (p) => `her cub guards an ally for ${p.turns} turn(s): it can't drop below 1 HP, and the first time it is attacked she takes the next turn` },
{ id: "packHunt", cat: "damage", game: "packHunt (Unity: Nythra)", label: "Every ally attacks the prey", params: [P("mult", "% of each ally's ATK", 70, 5, 400, 5), P("amt", "% more damage taken per bite", 8, 0, 50), P("turns", "turns", 2, 1, 4)],
  value: (p) => K.hit * pct(p.mult) * 5 + pct(p.amt) * 3 * K.allyTurn * K.focus * p.turns * 0.5, text: (p) => `every other ally strikes the prey for ${p.mult}% of its ATK, each leaving it ${p.amt}% more vulnerable for ${p.turns} turns` },
{ id: "ambush", cat: "damage", game: "ambush (Unity: Vaelith)", label: "Vanish, then strike from hiding", params: [P("mult", "% ATK", 320, 5, 2000, 5)],
  value: (p) => K.hit * pct(p.mult) * (1 + K.critMult) * 0.9 + K.incomingTurn * 0.5, text: (p) => `vanishes until her next turn, then ${p.mult}% ATK damage on her prey: a crit that can't be dodged; a kill keeps her hidden and readies the skill again` },
{ id: "ribbonLock", cat: "debuff", game: "ribbonLock (Unity: Locke)", label: "Lock an enemy's skill 3", params: [P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => 30 * p.turns, text: (p) => `its skill 3 is locked for ${p.turns} more turns` },
{ id: "scapegoat", cat: "buff", game: "scapegoat (Unity: Drazan)", label: "Takes the debuffs aimed at his allies", params: [P("amt", "% DEF per debuff taken", 15, 0, 100, 5), P("bite", "% ATK bite of the Hex returned", 30, 5, 200, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => 30 * 0.7 * 2 * p.turns + pct(p.amt) * K.defGain * K.incomingTurn * 4 + pct(p.bite) * K.hit * p.turns, text: (p) => `for ${p.turns} turns every debuff an enemy aims at his allies lands on him; each gives him +${p.amt}% DEF (2 turns) and Hexes its caster (bite ${p.bite}%)` },
{ id: "masks", cat: "buff", game: "masks (Unity: Vesper)", label: "A mask for an ally, cycling", params: [P("pct", "% max HP healed per debuff (Comedy)", 8, 1, 50), P("amt", "% dodge (the Fox)", 40, 5, 75, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => (healPP(p.pct) * 1.5 * p.turns + K.nightshadeTurn * 2 * p.turns + pct(p.amt) * K.incomingTurn * p.turns) / 3, text: (p) => `a mask for ${p.turns} turns, the next each cast: Comedy (each debuff landed on it heals ${p.pct}% max HP), Tragedy (its hits add a Nightshade), the Fox (+${p.amt}% dodge)` },
{ id: "blind", cat: "debuff", game: "blind (Unity: Nox)", label: "Steal every buff and blind", params: [P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => 60 + 25 * p.turns, text: (p) => `takes all its buffs for herself and blinds it for ${p.turns} turns: its single-target skills pick at random` },
{ id: "scars", cat: "damage", game: "scars (Unity: Skar)", label: "Five scars that reopen", params: [P("mult", "% DEF", 160, 5, 1000, 5), P("tick", "% DEF each reopening", 60, 5, 400, 5), P("share", "% of it as his shield", 100, 0, 200, 5)],
  value: (p) => K.hit * K.defPerAtk * (pct(p.mult) + pct(p.tick) * 4 * K.dotDelay) + pct(p.share) * healPP(6) * 4 * 0.5, text: (p) => `${p.mult}% DEF damage and five scars: each time the target attacks, one reopens for ${p.tick}% DEF and shields Skar for ${p.share}% of it; nothing cleanses them` },
{ id: "effigy", cat: "debuff", game: "effigy (Unity: Vex)", label: "Effigy: debuffs elsewhere are copied here", params: [P("bite", "% ATK bite per copy", 30, 5, 200, 5), P("turns", "turns", 3, 1, 5)],
  chance: true, value: (p) => pct(p.bite) * K.hit * 1.5 * p.turns + K.statusPressure * p.turns * 0.5, text: (p) => `an effigy for ${p.turns} turns: every debuff landed on another enemy is copied onto it, and each copy bites for ${p.bite}% ATK` },
{ id: "snip", cat: "damage", game: "snip (Unity: Dorian)", label: "Reap that snips shields and buffs", params: [P("mult", "% ATK", 180, 5, 1000, 5), P("per", "% per kind of debuff", 20, 0, 100, 5), P("cut", "% more next time, per thing cut", 15, 0, 100, 5)],
  value: (p) => K.hit * pct(p.mult) * (1 + pct(p.per) * K.reapKinds) * (1 + pct(p.cut) * 0.5) + 40, text: (p) => `snips its shields, ATK buffs and Swells, then Reaps: ${p.mult}% ATK, +${p.per}% per kind of debuff; each thing cut makes his next reap on it ${p.cut}% stronger` },
{ id: "threePasses", cat: "damage", game: "threePasses (Unity: Sawyer)", label: "Three passes of the scythe", params: [P("mult", "% ATK per pass", 90, 5, 1000, 5), P("per", "% per kind of debuff", 20, 0, 100, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => K.hit * pct(p.mult) * 3 * (1 + pct(p.per) * (K.reapKinds + 1)) + K.nightshadeTurn * p.turns * 3 * K.accuracy, text: (p) => `three passes: a Nightshade (${p.turns} turns, it can resist), then a Reap of ${p.mult}% ATK, +${p.per}% per kind of debuff; what overkills carries into the next enemy` },
{ id: "nocturne", cat: "buff", game: "nocturne (Unity: Evelune)", label: "Nocturne: Nightshade on every enemy that acts", params: [P("pct", "% max HP healed each time", 5, 1, 30), P("turns", "turns", 2, 1, 4)],
  value: (p) => (K.nightshadeTurn * 2 * K.accuracy + healPP(p.pct)) * 3 * p.turns * 0.5, text: (p) => `plays for ${p.turns} turns: every enemy that acts takes a Nightshade (it can resist) and her most hurt ally heals ${p.pct}% max HP; a stun, freeze or sleep ends it` },
{ id: "thread", cat: "debuff", game: "thread (Unity: Lysandra)", label: "A string tied for good: it takes what she takes", params: [],
  chance: true, value: (p) => K.incomingTurn * K.hitsTaken * K.horizon * 0.6, text: (p) => `ties a string to an enemy for the rest of the fight: it takes all the damage she takes, until one of them dies (an enemy already tied: the next one; nothing cleanses it)` },
{ id: "coffin", cat: "debuff", game: "coffin (Unity: Morrow)", label: "Coffin: no revive if it dies in time", params: [P("pct", "% max HP he heals", 20, 1, 100), P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => 40 + healPP(p.pct) * 0.3, text: (p) => `names it for the coffin for ${p.turns} turns: if it dies it can't be revived and he heals ${p.pct}% max HP` },
{ id: "bouquet", cat: "heal", game: "bouquet (Unity: Valere)", label: "A different bloom for each ally", params: [P("pct", "% max HP heal", 20, 1, 100), P("amt", "% ATK (half as speed)", 30, 5, 100, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => (21 + healPP(p.pct) * 0.5 + pct(p.amt) * K.allyTurn * p.turns * K.assist + pct(p.amt / 2) * K.allyTurn * p.turns * K.tempoCap + healPP(p.pct)) / 4, text: (p) => `a bloom for each ally in turn: a cleanse of 2 and half the heal, +${p.amt}% ATK, half that in speed (${p.turns} turns), or a heal of ${p.pct}% max HP` },
{ id: "blackRose", cat: "debuff", game: "blackRose (Unity: Valere)", label: "Black rose: three Nightshades at once", params: [P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => K.nightshadeTurn * p.turns * 3 + 30, text: (p) => `the black rose: three Nightshades at once (${p.turns} turns), so it Withers` },
{ id: "lifeGift", cat: "heal", game: "lifeGift (Unity: Korvid)", label: "Give his life to raise the fallen", params: [P("pct", "% of his max HP given", 50, 5, 100, 5), P("rise", "% max HP he Rekindles at", 30, 5, 100, 5)],
  value: (p) => 165 + healPP(p.pct) * 0.2, text: (p) => `gives ${p.pct}% of his max HP to raise a fallen ally with that much; if it kills him he Rekindles at ${p.rise}% (with no one fallen, the most hurt ally is Rekindled)` },
{ id: "finisher", cat: "damage", game: "finisher (Unity: Kavit)", label: "Finish the weakest enemy", params: [P("mult", "% ATK", 200, 5, 1000, 5), P("under", "% HP it must be under", 30, 5, 50, 5)],
  value: (p) => K.hit * pct(p.mult) + pct(p.under) * K.hit * K.hpPerAtk * 0.5, text: (p) => `the weakest enemy, under ${p.under}% HP, is finished and his side's Rekindles last 2 turns longer; otherwise ${p.mult}% ATK damage, and he finishes it the moment it falls under (a boss takes twice the hit instead)` },
{ id: "veil", cat: "heal", game: "veil (Unity: Sarena)", label: "Veil and Rekindle an ally", params: [P("pct", "% max HP it rises with", 40, 5, 100, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => K.incomingTurn * 0.6 + (150 + healPP(p.pct) * 0.5) * K.rekindleRise * Math.min(1, p.turns / 3) + 20, text: (p) => `veils an ally for a turn (out of reach) and Rekindles it for ${p.turns} turns at ${p.pct}% HP; whoever rises from her Rekindle returns with skill 3 ready` },
{ id: "flockDive", cat: "damage", game: "flockDive (Unity: Nehru)", label: "The whole flock dives", params: [P("mult", "% ATK", 150, 5, 1000, 5), P("bonus", "% more from Aloft", 80, 0, 200, 5), P("mate", "% of each Aloft ally's ATK", 100, 5, 400, 5)],
  value: (p) => K.hit * pct(p.mult) * (1 + pct(p.bonus) * K.diveAloft) * (aoe(2) + 0.1) + K.hit * pct(p.mate) * (1 + pct(p.bonus)) * 1.2, text: (p) => `Dive on the enemy back row: ${p.mult}% ATK, +${p.bonus}% from Aloft; every Aloft ally dives with him, each on a different enemy there for ${p.mate}% of its ATK` },
{ id: "puffUp", cat: "buff", game: "puffUp (Unity: Brannoc)", label: "Puffed up: taunt, DEF, shields for landers", params: [P("amt", "% DEF", 40, 5, 200, 5), P("pct", "% max HP shield for an ally that lands", 15, 1, 100), P("turns", "turns", 2, 1, 4)],
  value: (p) => 40 * p.turns + pct(p.amt) * K.defGain * K.incomingTurn * K.hitsTaken * p.turns + healPP(p.pct) * K.shieldDecay * 1.2, text: (p) => `puffs up for ${p.turns} turns: taunt and +${p.amt}% DEF; any ally that lands from Aloft meanwhile gets a ${p.pct}% max HP shield` },
{ id: "stoopStay", cat: "damage", game: "stoopStay (Unity: Cirrus)", label: "A dive that doesn't land him", params: [P("mult", "% ATK", 240, 5, 1000, 5), P("bonus", "% more from Aloft", 80, 0, 200, 5)],
  value: (p) => K.hit * pct(p.mult) * (1 + pct(p.bonus) * K.diveAloft) + 40, text: (p) => `Dive: ${p.mult}% ATK, +${p.bonus}% from Aloft; the first dive of each flight doesn't land him` },
{ id: "absolve", cat: "heal", game: "absolve (Unity: Javarious)", label: "Take every ally's debuffs", params: [P("pct", "% max HP Halo per debuff taken", 8, 1, 50), P("turns", "turns", 3, 1, 5)],
  value: (p) => 30 * 0.7 * 4 + healPP(p.pct) * K.shieldDecay * 3, text: (p) => `takes every ally's debuffs onto himself with one turn left on each; each ally gets a Halo of ${p.pct}% max HP for every debuff it lost` },
{ id: "threeTolls", cat: "heal", game: "threeTolls (Unity: Toll)", label: "Three tolls of the bell", params: [P("pct", "% max HP", 9, 1, 100)],
  value: (p) => healPP(p.pct) * K.shieldDecay * (1 + K.haloFull) * 1.5 * aoe(7) * K.overheal, text: (p) => `three tolls: a Halo of ${p.pct}% max HP for every ally now, topped back up to half at his next turn and a quarter the turn after` },
{ id: "spinSmite", cat: "damage", game: "spinSmite (Unity: Catherine)", label: "Spins that spend her shield", params: [P("mult", "% ATK per spin", 70, 5, 1000, 5), P("per", "% of the shield spent, as damage", 100, 0, 300, 5), P("spend", "% of her shield spent per spin", 25, 5, 100, 5), P("spins", "spins at first", 3, 1, 8)],
  value: (p) => K.hit * (pct(p.mult) + pct(p.per) * pct(p.spend) * K.smiteShield) * (p.spins + 1), text: (p) => `${p.spins} spins, one more each cast (up to 3 more; a stun starts her over): each strikes the next enemy for ${p.mult}% ATK and spends ${p.spend}% of her shield for ${p.per}% of it as damage` },
{ id: "dawnlight", cat: "heal", game: "dawnlight (Unity: Emily)", label: "Dawn: Halo and ATK, doubled by need", params: [P("pct", "% max HP Halo", 6, 1, 100), P("amt", "% ATK", 20, 5, 100, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => healPP(p.pct) * K.shieldDecay * 1.5 + pct(p.amt) * 1.5 * K.allyTurn * p.turns * K.assist, text: (p) => `a Halo of ${p.pct}% max HP and +${p.amt}% ATK for ${p.turns} turns: allies at full HP get the ATK doubled, hurt allies the Halo doubled` },
{ id: "reveal", cat: "debuff", game: "reveal (Unity: Emily)", label: "Revealed: no dodging, no hiding", params: [P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => 10 * p.turns, text: (p) => `caught in the light for ${p.turns} turns: it can't dodge, and it comes down from Aloft or out of shelter` },
{ id: "comboPunch", cat: "damage", game: "comboPunch (Unity: Oak)", label: "Triple punch that may repeat for ever", params: [P("mult", "% ATK per punch", 55, 5, 1000, 5), P("per", "% of his shield per punch", 10, 0, 200, 5), P("again", "% chance to repeat", 40, 5, 80, 5)],
  value: (p) => K.hit * (pct(p.mult) + pct(p.per) * K.smiteShield) * 3 / (1 - pct(p.again)), text: (p) => `three punches of ${p.mult}% ATK (plus ${p.per}% of his own shield), then a ${p.again}% chance to throw three more, again and again` },
{ id: "floodgate", cat: "buff", game: "floodgate (Unity: Khazuun)", label: "Floodgate: the Flood only rises, twice as fast", params: [P("turns", "turns", 2, 1, 4)],
  value: (p) => K.floodPP * 15 * p.turns + 20, text: (p) => `for ${p.turns} turns the Flood can't be spent or drained, and everything that raises it counts double` },
{ id: "judgement", cat: "damage", game: "judgement (Unity: Nekhessa)", label: "Judgement: burn its buffs or detonate its debuffs", params: [P("mult", "% ATK", 150, 5, 1000, 5), P("per", "% ATK more per buff or debuff", 30, 0, 200, 5)],
  value: (p) => K.hit * (pct(p.mult) + pct(p.per) * 2) + 60, text: (p) => `more buffs than debuffs: its buffs burn away for ${p.mult}% ATK, +${p.per}% each; otherwise ${p.mult}% ATK, +${p.per}% per debuff, and its burns and poisons go off at once` },
{ id: "dam", cat: "buff", game: "dam (Unity: Lothet)", label: "Dam the Flood, then break it", params: [P("turns", "turns", 2, 1, 4)],
  value: (p) => K.inundation * 0.4, text: (p) => `dams the river for ${p.turns} turns: the Flood rises past its cap (to twice) without breaking; when the dam goes, it all releases as one Inundation, as strong as the Flood is high` },
{ id: "lotus", cat: "heal", game: "lotus (Unity: Nymara)", label: "Lotus that blooms on the Inundation", params: [P("pct", "% max HP", 20, 1, 100), P("count", "debuffs cleansed", 2, 1, 5), P("turns", "turns", 6, 1, 8)],
  value: (p) => (healPP(p.pct) + 21 * p.count) * 0.7, text: (p) => `a lotus for ${p.turns} turns: on the next Inundation it blooms, healing ${p.pct}% max HP and cleansing ${p.count}` },
{ id: "tidePool", cat: "tempo", game: "tidePool (Unity: Tub)", label: "Pour out the pool of overflow", params: [P("pct", "% of a turn to each ally", 20, 5, 100, 5), P("shield", "% max HP shield per full bar poured", 80, 0, 300, 5)],
  value: (p) => (pct(p.pct) * K.allyTurn * K.tempoCap * (1 + K.flowSaved) * 1.3 + healPP(p.shield * p.pct / 100) * K.shieldDecay * 1.3) * aoe(6), text: (p) => `pours ${p.pct}% AP to each ally, plus an even share of the pool (all AP his side had past a full bar since the last cast), with a shield of ${p.shield}% max HP for each full bar poured` },
{ id: "passCup", cat: "tempo", game: "passCup (Unity: Donut)", label: "Pass the cup down the line", params: [P("pct", "% of a turn for the first", 100, 10, 100, 5)],
  value: (p) => pct(p.pct) * K.allyTurn * K.tempoCap * (1 + K.flowSaved) * 1.9, text: (p) => `the ally with the least AP drinks ${p.pct}% AP, the next half of that, and on down the line` },
{ id: "rewind", cat: "heal", game: "rewind (Unity: Sands)", label: "Turn the glass back a round", params: [P("pp", "PP (hand-set)", 260, 50, 600, 10)],
  value: (p) => Number(p.pp), text: (p) => `his side returns to the HP it had at the start of his previous turn (never lower) and loses every debuff gained since` },
{ id: "halfShell", cat: "heal", game: "halfShell (Unity: Nemeris)", label: "Half-shell: a bubble that hatches the egg", params: [P("bonus", "% stronger hatching", 50, 0, 200, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.incomingTurn * 1.5 * (1 - Math.pow(0.4, p.turns)) * 0.9 + pct(p.bonus) * 15, text: (p) => `a half-shell that swallows the next hit; when it breaks within ${p.turns} turns, that ally's Sun Egg hatches early, ${p.bonus}% stronger` },
{ id: "phoenixEgg", cat: "heal", game: "phoenixEgg (Unity: Nestora)", label: "Egg that hatches as a fallen ally", params: [P("rise", "% max HP it rises with", 40, 5, 100, 5), P("pct", "% max HP egg when no one has fallen", 15, 5, 60, 5)],
  value: (p) => (150 + healPP(p.rise) * 0.5) * 0.6 + (healPP(p.pct) * 0.8 + 40) * 0.4, text: (p) => `an egg where an ally fell: at her next turn it hatches as that ally, at ${p.rise}% HP (with no one fallen, a Sun Egg of ${p.pct}% on the most hurt ally)` },
{ id: "brooding", cat: "buff", game: "brooding (Unity: Mavros)", label: "Brooding: eggs safe, shield-breakers kicked", params: [P("mult", "% DEF kick", 100, 5, 1000, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.hit * pct(p.mult) * K.defPerAtk * p.turns * 0.5 + 10, text: (p) => `broods for ${p.turns} turns: Sun Eggs can't be stripped, and whoever breaks an ally's shield is kicked for ${p.mult}% DEF` },
{ id: "cuckooEgg", cat: "debuff", game: "cuckooEgg (Unity: Orien)", label: "Sun Egg laid in an enemy", params: [P("pct", "% max HP healed, each ally", 12, 1, 100), P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => healPP(p.pct) * aoe(7) * K.overheal + 90, text: (p) => `lays a Sun Egg in an enemy: in ${p.turns} turns it hatches, healing every ally ${p.pct}% max HP and stunning the host` },
{ id: "flareEcho", cat: "buff", game: "flareEcho (Unity: Helios)", label: "The Flare again on Swollen allies' turns", params: [P("mult", "% ATK", 55, 5, 1000, 5)],
  value: (p) => K.hit * pct(p.mult) * (1 + K.flareSwell) * aoe(3) * 1.5, text: (p) => `at the start of each Swollen ally's next turn the Flare strikes the enemy front row again for ${p.mult}% ATK` },
{ id: "sunOver", cat: "heal", game: "sunOver (Unity: Khema)", label: "A sun over one ally", params: [P("amt", "% max HP Swell, again each turn", 12, 1, 60), P("share", "% of the Swell healed to all at sunset", 50, 5, 200, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => healPP(p.amt) * 2 * 0.75 + healPP(p.amt * 2) * pct(p.share) * aoe(7) * K.overheal, text: (p) => `a sun over one ally for ${p.turns} turns: a Swell of ${p.amt}% max HP that grows by as much each turn; at sunset it bursts, healing every ally ${p.share}% of it` },
{ id: "sunward", cat: "heal", game: "sunward (Unity: Bram)", label: "Two shields that Scorch attackers", params: [P("pct", "% of his max HP, each shield", 20, 1, 100), P("amt", "% max HP Scorch on attackers", 8, 1, 30), P("turns", "turns", 3, 1, 5)],
  value: (p) => healPP(p.pct) * K.shieldDecay * 2 * 0.9 + healPP(p.amt) * 0.8 * p.turns * 0.6, text: (p) => `shields himself and the most hurt ally for ${p.pct}% of his max HP (${p.turns} turns); whoever hits either is Scorched for ${p.amt}% max HP` },
{ id: "noonScorch", cat: "damage", game: "noonScorch (Unity: Cassian)", label: "Max-HP cleave that Scorches by his growth", params: [P("mult", "% max HP", 13, 1, 100), P("amt", "% max HP Scorch", 5, 1, 30), P("share", "% of his own growth added", 50, 0, 200, 5), P("turns", "turns", 3, 1, 5)],
  value: (p) => K.hit * pct(p.mult) * K.hpPerAtk + healPP(p.amt + 20 * pct(p.share)) * 0.9, text: (p) => `${p.mult}% max-HP damage and a Scorch of ${p.amt}% max HP, plus ${p.share}% of the max HP he has grown, for ${p.turns} turns` },
{ id: "lantern", cat: "heal", game: "lantern (Unity: Sunny)", label: "A lantern that drifts to the lowest", params: [P("pct", "% max HP each turn", 10, 1, 50), P("turns", "turns", 3, 1, 5)],
  value: (p) => healPP(p.pct) * p.turns * K.dotDelay * 1.15, text: (p) => `a lantern for ${p.turns} turns: its holder heals ${p.pct}% max HP each turn, overheal becomes a Swell, and it drifts to whoever is lowest` },
{ id: "gravestone", cat: "heal", game: "gravestone (Unity: Gravesty)", label: "Gravestone: the fallen rises in two turns", params: [P("pct", "% max HP it rises with", 100, 10, 100, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => (150 + healPP(p.pct) * 0.5) * 0.75, text: (p) => `plants the stone on a fallen ally: if he is still standing in ${p.turns} turns, it rises at ${p.pct}% HP` },
{ id: "tolls", cat: "damage", game: "tolls (Unity: Mortimer)", label: "Counted tolls: the third is far heavier", params: [P("mult", "% ATK", 180, 5, 1000, 5), P("third", "% ATK on the third toll", 450, 5, 3000, 5)],
  value: (p) => K.hit * (pct(p.mult) * 2 + pct(p.third)) / 3 + 5, text: (p) => `${p.mult}% ATK damage, and a toll counted on the target: his third toll on the same enemy is ${p.third}% instead` },
{ id: "wheel", cat: "heal", game: "wheel (Unity: Rottilda)", label: "The wheel: one of eight for each ally", params: [P("pct", "% max HP (heal or shield)", 20, 1, 100), P("amt", "% ATK (half as speed; or as turn meter)", 30, 5, 100, 5)],
  value: (p) => (healPP(p.pct) * (1 + K.shieldDecay) + 21 + pct(p.amt) * K.allyTurn * 2 * K.assist + pct(p.amt / 2) * K.allyTurn * 2 * K.tempoCap + pct(p.amt) * K.allyTurn * K.tempoCap + 60) / 8, text: (p) => `the wheel turns for each ally: a heal or a shield of ${p.pct}% max HP, a cleanse of 2, +${p.amt}% ATK or half that in speed (2 turns), ${p.amt}% turn meter, a Rekindle, or nothing` },
{ id: "wick", cat: "debuff", game: "wick (Unity: Waxford)", label: "A wick that burns down to a stun", params: [P("pct", "% max HP burn", 3, 0.5, 15, 0.5), P("amt", "% speed down each turn", 10, 1, 50)],
  chance: true, value: (p) => tgtHp(p.pct) * 3 * K.dotDelay + pct(p.amt) * K.allyTurn * K.tempoCap * 3 + 80, text: (p) => `a wick for 3 turns: a burn of ${p.pct}% max HP, ${p.amt}% slower each turn (2 turns each), and when it burns out, a stun` },
{ id: "mourningFlames", cat: "buff", game: "mourningFlames (Unity: Mournath)", label: "Flames that keep the fallen's positionals", params: [P("turns", "turns", 3, 1, 5)],
  value: (p) => 35 * p.turns * 0.75, text: (p) => `a flame for each fallen ally (up to three): for ${p.turns} turns his whole side holds those heroes' positional bonuses` },
{ id: "swallow", cat: "damage", game: "swallow (Unity: Gluttony)", label: "Swallow an enemy whole", params: [P("mult", "% max HP", 18, 1, 100)],
  value: (p) => K.hit * pct(p.mult) * K.hpPerAtk + 165 * K.accuracy, text: (p) => `${p.mult}% max-HP damage, then swallowed for a turn (it can resist): it loses its buffs and comes back on the back row; a boss only takes the damage` },
{ id: "hollow", cat: "debuff", game: "hollow (Unity: Zyther)", label: "Hollowed: its healing feeds her", params: [P("turns", "turns", 2, 1, 4)],
  chance: true, value: (p) => (30 + K.hungerPP * 1.5) * p.turns, text: (p) => `hollowed for ${p.turns} turns: whatever would heal it gives her 1 Hunger instead` },
{ id: "brokenGround", cat: "debuff", game: "brokenGround (Unity: Draz)", label: "Broken ground under a row", params: [P("turns", "turns", 2, 1, 4)],
  value: (p) => (15 * p.turns + K.hungerPP * 2 * 0.3) * aoe(3), text: (p) => `breaks the ground under the target's row for ${p.turns} turns: healing is halved there, and a death there gives him 2 Hunger` },
{ id: "shockwave", cat: "damage", game: "shockwave (Unity: Asher)", label: "Peal that shoves the target's row-mates", params: [P("mult", "% ATK", 200, 5, 1000, 5), P("side", "% ATK on its row-mates", 80, 5, 1000, 5)],
  value: (p) => K.hit * (pct(p.mult) + pct(p.side) * 1.5) * (1 + K.gustEdge) + 35 * 1.5 * K.accuracy, text: (p) => `a Gust of ${p.mult}% ATK; its row-mates take ${p.side}% and are shoved a row back (they can resist)` },
{ id: "herd", cat: "board", game: "herd (Unity: Posie)", label: "Herd the enemy into the front row", params: [P("turns", "turns", 1, 1, 3)],
  chance: true, value: (p) => 18 * p.turns, text: (p) => `herded for ${p.turns} turn(s): it counts as standing on the front row` },
{ id: "scale", cat: "damage", game: "scale (Unity: Imani)", label: "A run of notes down the slowest", params: [P("mult", "% ATK", 70, 5, 1000, 5), P("per", "% more each note", 25, 0, 100, 5), P("notes", "notes", 4, 1, 7)],
  value: (p) => K.hit * pct(p.mult) * (1 + K.gustEdge) * aoe(p.notes) * (1 + pct(p.per) * (p.notes - 1) / 2) + 90 * K.accuracy, text: (p) => `${p.notes} notes down the slowest enemies, each a Gust of ${p.mult}% ATK, +${p.per}% a note; the last stuns the slowest (it can resist)` },
{ id: "hookSwap", cat: "damage", game: "hookSwap (Unity: Ryn)", label: "Hook two enemies and swap them", params: [P("mult", "% ATK", 110, 5, 1000, 5)],
  value: (p) => K.hit * pct(p.mult) * (1 + K.gustEdge) * aoe(2) + 70 * K.accuracy, text: (p) => `hooks the target and the enemy furthest from its row and swaps their places (it can resist), then a Gust of ${p.mult}% ATK for each` },
{ id: "tumble", cat: "board", game: "tumble (Unity: Tumble)", label: "Bump every enemy, then one a turn", params: [P("pp", "PP (hand-set)", 150, 20, 600, 10)],
  value: (p) => Number(p.pp), text: (p) => `bumps every enemy into a neighbouring row (each can resist), and keeps bumping one a turn until a stun, freeze or sleep stops him` },
{ id: "reverseOrder", cat: "tempo", game: "reverseOrder (Unity: Vivian)", label: "Reverse the enemy's turn order", params: [P("pp", "PP (hand-set)", 120, 20, 600, 10)],
  value: (p) => Number(p.pp), text: (p) => `the enemy's turn order runs backwards: each enemy's turn meter is flipped (not a boss's)` },
{ id: "discReturn", cat: "damage", game: "discReturn (Unity: Lira)", label: "The disc comes back", params: [P("mult", "% ATK", 80, 5, 1000, 5)],
  value: (p) => K.hit * pct(p.mult) * (aoe(3) + K.momentumTypical * 0.95) * 0.9, text: (p) => `at the start of her next turn the disc returns through the enemy front row for ${p.mult}% ATK, then skips to a random enemy once for each Momentum she spent` },
{ id: "funnel", cat: "buff", game: "funnel (Unity: Aveline)", label: "Funnel multi-target hits into herself", params: [P("share", "% of each hit", 40, 5, 90, 5), P("turns", "turns", 2, 1, 4)],
  value: (p) => K.incomingTurn * pct(p.share) * 3 * p.turns * 0.5, text: (p) => `for ${p.turns} turns ${p.share}% of every multi-target hit on her allies lands on her instead` },
{ id: "lure", cat: "board", game: "lure (Unity: Tessa)", label: "Lure to the front row and silence", params: [P("turns", "turns", 1, 1, 3)],
  chance: true, value: (p) => 52 + 35 * p.turns, text: (p) => `lured to the front row and silenced for ${p.turns} turn(s): its basic attack only` },
// <<< S3 signatures rubric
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
    "dead-allies": { label: "Dead allies (ghosts count)", per: "dead ally", typical: 1.5 },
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
    "target-def-downs": { label: "DEF-downs on the target (Unity)", per: "DEF-down on the target", typical: 1.5 },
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
    "bloodied-allies": { label: "Bloodied allies (the caster too)", per: "Bloodied ally", typical: 1.5 },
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
