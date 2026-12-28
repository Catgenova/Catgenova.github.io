// The lore reader (ahsvault/lore.js): names said in the lore, names not on the sheet, and the heroes whose lore
// names one another. Made-up text only: none of the vault's own lore belongs in this repo.
//   node _source/ahsvault-worker/test/lore.mjs
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const Lore = require("../../../ahsvault/lore.js");
let failures = 0;
function step(name, fn) {
  try { fn(); console.log("ok   " + name); }
  catch (e) { failures++; console.log("FAIL " + name + "\n     " + String(e.stack || e).split("\n").slice(0, 5).join("\n     ")); }
}

step("a text is read a sentence at a time", () => {
  const s = Lore.sentences("The gate held. \"Did it?\" asked Mara.\n\nPast\n* a bullet");
  assert.deepEqual(s.map((x) => x.text), ["The gate held.", "\"Did it?\"", "asked Mara.", "Past", "* a bullet"]);
  assert.equal("The gate held. \"Did it?\" asked Mara.".slice(s[2].start, s[2].start + 5), "asked");
});

step("the longest name wins, with plurals, either apostrophe and a small first letter at a sentence's head", () => {
  const m = Lore.matcher([{ key: "wolf", forms: ["Wolves", "Wolf"], plural: true }, { key: "aspect", forms: ["The Wolf Aspect"] }, { key: "lab", forms: ["Oda's workshop"] },
    { key: "oath", forms: ["the oath of salt"], plural: true }, { key: "oda", forms: ["Oda"] }]);
  const keys = (t) => Lore.scan(t, m).map((h) => h.key);
  assert.deepEqual(keys("The Wolf Aspect led the Wolves; one Wolf stayed. Wolfish men did not."), ["aspect", "wolf", "wolf"]);
  assert.deepEqual(keys("In Oda’s  workshop, Oda's tools. Odam is someone else."), ["lab", "oda"]);
  assert.deepEqual(keys("Oath of salt was sworn; two oaths of salt, in fact."), ["oath"], "a plural goes on the end of the name");
  assert.deepEqual(keys("They kept the oath of salts."), ["oath"]);
});

const heroes = [
  { id: "c001", name: "Mara", sect: "Northhold", lore: "Mara was raised in the hold.\nShe trained under Bit for a year. Princess Oda watched from the wall. Dusk fell before they stopped. Vane laughed." },
  { id: "c002", name: "Bit", sect: "Northhold", lore: "A bit of luck saved it. Bit by bit the wall rose." },
  { id: "c003", name: "Princess", sect: "Southmere", lore: "" },
  { id: "c004", name: "Oda", sect: "Northhold", lore: "She never forgave Mara. At dusk she still counts the gates." },
  { id: "c005", name: "Dusk", sect: "Southmere", lore: "It has no word for Mara's people." },
  { id: "c006", name: "Vane", sect: "Southmere", lore: "" },
];

step("heroes whose lore names one another are tied, with the line that says so", () => {
  const { ties, by } = Lore.heroTies(heroes);
  const pair = (a, b) => ties.find((t) => t.a === a && t.b === b);
  assert.ok(pair("c001", "c002"), "named inside a sentence");
  assert.equal(pair("c001", "c002").mutual, false, "Bit's lore says bit, the word, and its own name");
  assert.equal(pair("c001", "c002").says[0].quote, "She trained under Bit for a year.");
  assert.equal(pair("c001", "c004").mutual, true);
  assert.deepEqual(pair("c001", "c004").says.map((s) => s.by).sort(), ["c001", "c004"]);
  assert.equal(pair("c001", "c003"), undefined, "Princess Oda is Oda with a title, not the hero called Princess");
  assert.ok(pair("c001", "c006"), "a name that isn't a word counts at the head of a sentence");
  const dusk = pair("c001", "c005");
  assert.ok(dusk && dusk.says.length === 1 && dusk.says[0].by === "c005", "Dusk at the head of a sentence is the evening: only Dusk's own lore ties them");
  assert.equal(by.get("c001").length, 4);
  assert.equal(by.get("c003"), undefined);
});

step("the sheet is read against the lore: said where, not to be used, not on it, never said", () => {
  const entries = [
    { id: "n0001", name: "Northhold", kind: "place", aliases: "the Hold" },
    { id: "n0002", name: "The Old King", kind: "figure", aliases: "", avoid: "Old Tyrant, the Usurper" },
    { id: "n0003", name: "The oath of salt", kind: "thing", aliases: [] },
    { id: "n0004", name: "Graymalkin", kind: "ignore" },
    { id: "n0005", name: "Gone", kind: "place", removed: "2026-01-01" },
  ];
  const sources = Lore.sourcesOf({
    sects: [{ key: "northhold", name: "Northhold", lore: "Northhold stands on salt. The Hold's walls were raised by the Old King, whom the south calls the Old Tyrant." }, { key: "x", name: "X", lore: " " }],
    characters: [{ id: "c001", name: "Mara", lore: "Past\n\nWhen General Vane reached Northold, King Mara had gone. General Vane burned the Gone road. I come, Graymalkin." }, { id: "c009", name: "Nobody", lore: "" }],
    storymap: { items: { a: { id: "a", text: "Act 1\n* Mara meets Kazz\nKazz again\nMarra\nPast\nUp to Five battles" }, b: { id: "b", text: "old", del: true } } },
    lines: [{ stage: "1-1", phase: "pre", speaker: "Mara", text: "To the Hold!" }, { stage: "1-1", phase: "pre", speaker: "Mara", text: "" }],
  });
  assert.deepEqual(sources.map((s) => s.kind), ["sect", "hero", "storymap", "narration"]);
  assert.equal(sources[3].link, "#/scene/1-1/pre");
  const r = Lore.report({ entries, sources, heroes: [{ id: "c001", name: "Mara" }], sects: [{ key: "northhold", name: "Northhold" }] });
  assert.deepEqual(r.said.get("n0001").map((x) => [sources[x.source].kind, x.n]), [["sect", 2], ["narration", 1]], "by its name and by another it goes by");
  assert.equal(r.said.get("n0002")[0].quotes[0], "The Hold's walls were raised by the Old King, whom the south calls the Old Tyrant.");
  assert.deepEqual(r.avoided.map((a) => [a.id, a.form]), [["n0002", "Old Tyrant"]]);
  assert.deepEqual(r.unsaid, ["n0003"], "a removed entry and an ignored word aren't missed");
  const names = r.candidates.map((c) => c.name);
  assert.deepEqual(names, ["Marra", "Northold", "General Vane", "Gone", "Kazz"],
    "not King (a title), Past (a heading), Graymalkin (ignored), Act or When (a sentence's first word), Five (a number); Gone was taken off the sheet");
  assert.deepEqual(r.candidates.slice(0, 2).map((c) => c.near), ["Mara", "Northhold"], "spelled almost like a name the vault knows; Marra is a line of its own, as in a list of names");
  assert.deepEqual([r.candidates[2].n, r.candidates[2].near], [2, ""]);
  assert.equal(r.said.has("n0005"), false);
});

step("the timeline: events by how long before or after the centre, their heroes, and a thread for a hero in several", () => {
  assert.deepEqual(Lore.when("Centre"), { centre: true, about: false, amount: 0, unit: "day", side: "", days: 0 });
  assert.deepEqual(Lore.when("about 3 years before"), { centre: false, about: true, amount: 3, unit: "year", side: "before", days: -1095.75 });
  assert.equal(Lore.when("6 days after").days, 6);
  assert.equal(Lore.when("last winter"), null);
  assert.equal(Lore.when(""), null);
  assert.deepEqual(["centre", "1 day before", "about 2.5 years after"].map((t) => Lore.whenText(Lore.when(t))), ["centre", "1 day before", "about 2.5 years after"]);
  // Tenfold the days, one step further: a week is told from the centre, and a century still fits.
  assert.equal(Lore.timeX(0), 0);
  assert.equal(Lore.timeX(-9), -1);
  assert.equal(Lore.timeX(99), 2);
  assert.ok(Lore.timeX(-36525) > -5 && Lore.timeX(-6) < -0.8);
  const cast = [{ id: "c001", name: "Mara", element: "water" }, { id: "c002", name: "Oda", element: "light" }, { id: "c003", name: "Bit", element: "fire" }];
  const t = Lore.timeline([
    { id: "n1", name: "The Siege of Salt", kind: "event", when: "centre", tags: ["Mara", "oda", "Northhold", "walls"] },
    { id: "n2", name: "The Salt Feast", kind: "event", when: "1 day before", tags: "Mara, Bit" },
    { id: "n3", name: "The Thaw", kind: "event", when: "about 2 years after", tags: ["Mara"] },
    { id: "n4", name: "The Founding", kind: "event", when: "", tags: ["Oda"] },
    { id: "n5", name: "Northhold", kind: "place", when: "3 days before", tags: ["Mara"] },
    { id: "n6", name: "Gone", kind: "event", when: "9 days before", removed: "x" },
  ], cast);
  assert.equal(t.centre.name, "The Siege of Salt");
  assert.deepEqual(t.events.map((e) => [e.name, e.heroes.map((h) => h.name).join("+")]), [["The Salt Feast", "Mara+Bit"], ["The Siege of Salt", "Mara+Oda"], ["The Thaw", "Mara"]], "earliest first; a tag that is a hero is in it");
  assert.ok(t.events[0].x < 0 && t.events[1].x === 0 && t.events[2].x > 2.8);
  assert.deepEqual(t.threads.map((th) => [th.hero.name, th.events.map((e) => e.id).join(">")]), [["Mara", "n2>n1>n3"]], "only a hero in more than one event has a thread");
  assert.deepEqual(t.unplaced.map((e) => e.name), ["The Founding"]);
  assert.equal(Lore.timeline([{ id: "n2", name: "X", kind: "event", when: "1 day before" }], cast).centre, null);
});

step("scene pairs use IDs, preserve the form and merge reversed pairs without inventing mentions", () => {
  const heroes = ["a", "b", "c"].map(id => ({ id, name: "Hero " + id }));
  const local = { id: "R001", a: "a", b: "b", form: "Local scene", title: "The crossing" };
  const pairs = Lore.mapTies(heroes, [
    local, { ...local, a: "b", b: "a" }, { ...local, b: "missing" }, { ...local, b: "a" },
    { ...local, id: "R002", form: "Parallel only" },
    { ...local, id: "R003", b: "c", form: "Through an intermediary" },
  ]);
  assert.equal(pairs.length, 2);
  assert.deepEqual(pairs[0].says, []);
  assert.deepEqual(pairs[0].scenes.map(s => [s.id, s.direct]), [["R001", true], ["R002", false]]);
  assert.equal(pairs[1].scenes[0].direct, false);
});

console.log(failures ? `\n${failures} step(s) failed` : "\nAll steps passed");
process.exit(failures ? 1 : 0);
