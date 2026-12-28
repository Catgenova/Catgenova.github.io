// End-to-end check of the Lore tab (the sheet of the world's names, where the lore says each, what there is to settle,
// tags) and of the Mindmap's Lore box (the heroes whose lore names one another), against the fake Google. Made-up
// lore only: none of the vault's own belongs in this repo.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/lore-e2e.mjs "" [screenshot-dir]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, "../../../ahsvault");
const shots = process.argv[3] || process.argv[2];

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const NICK = "owner@example.com", ERIK = "erik@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: NICK, ALLOWED_EMAILS: `${NICK},${ERIK}`, ALLOWED_ORIGINS: "http://localhost:8080", UNITY_EXPORT_KEY: "unity-export-key-0123456789abcdef" };
const workerServer = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const request = new Request("http://localhost:8787" + req.url, { method: req.method, headers: req.headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: "manual" });
  const out = await worker.fetch(request, env);
  res.writeHead(out.status, Object.fromEntries(out.headers)); res.end(Buffer.from(await out.arrayBuffer()));
}).listen(8787);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const pageServer = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/ahsvault\/?/, "/") || "/";
  if (p === "/config.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(`window.AHSVAULT_CONFIG = { api: "http://localhost:8787", googleClientId: "${CLIENT_ID}" };`); }
  const file = path.join(site, p === "/" ? "index.html" : p);
  if (!file.startsWith(site) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" }); res.end(fs.readFileSync(file));
}).listen(8080);

const W = "http://localhost:8787";
let failures = 0;
const pages = [];
async function step(name, fn) {
  try { await fn(); console.log("ok   " + name); }
  catch (e) {
    if (shots) for (const [i, p] of pages.entries()) await p.screenshot({ path: path.join(shots, `FAIL-${i}-` + name.slice(0, 26).replace(/\W+/g, "-") + ".png") }).catch(() => {});
    failures++; console.log("FAIL " + name + "\n     " + String(e.stack || e).split("\n").slice(0, 5).join("\n     "));
  }
}
async function until(fn, ms = 10000) {
  const t = Date.now();
  for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 150)); }
}
function tinyPNG() {
  const w = 8, h = 4, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.writeUInt32BE(0x33aaffff, y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type, data) => { const b = Buffer.alloc(8 + data.length + 4); b.writeUInt32BE(data.length, 0); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])) >>> 0, 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const st = new URL((await fetch(W + "/setup", { redirect: "manual" })).headers.get("Location")).searchParams.get("state");
await fetch(`${W}/oauth/callback?code=${encodeURIComponent(NICK)}&state=${encodeURIComponent(st)}`);
const signIn = async (email, given_name) => (await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email, given_name }) }) })).json());
const nick = await signIn(NICK, "Nick"), erik = await signIn(ERIK, "Erik");
const as = (s) => async (method, p, body) => {
  const r = await fetch(W + p, { method, headers: { Authorization: "Bearer " + s.token, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }) },
    body: body instanceof FormData ? body : body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const N = as(nick);
for (const [name, element, sect] of [["Mara", "water", "Northhold"], ["Oda", "light", "Northhold"], ["Bit", "fire", "Southmere"]]) await N("POST", "/api/characters", { name, element, stars: 5, sect });
const LORE = { Mara: "Mara held the gate of Northhold with Oda. When General Vane reached Northold, the Old Tyrant had gone.", Oda: "She never forgave Mara for the Siege of Salt." };
for (const c of (await N("GET", "/api/state")).body.characters) if (LORE[c.name]) assert.equal((await N("PUT", "/api/characters/" + c.id, { ...c, lore: LORE[c.name] })).status, 200);
await fetch(W + "/export/sect-catalog", { method: "PUT", headers: { "X-Export-Key": env.UNITY_EXPORT_KEY }, body: JSON.stringify({ effects: [{ id: "def", text: "+{a}% DEF", a: 10, b: 0, stat: true }], defaults: [] }) });
assert.equal((await N("PUT", "/api/sects/northhold", { name: "Northhold", theme: "", lore: "Northhold stands on salt. The Hold's walls were raised by the Old King.", color: "", tiers: [] })).status, 200);
assert.equal((await N("POST", "/api/canon", { entries: [
  { name: "Northhold", kind: "place", fact: "The salt fortress of the north.", aliases: "the Hold" },
  { name: "The Old King", kind: "figure", fact: "Raised the walls of Northhold.", avoid: "Old Tyrant", open: "Who followed him?" },
  { name: "The Siege of Salt", kind: "event", fact: "The winter Mara and Oda held the gate." },
  { name: "Saltmarsh", kind: "place", fact: "The fens below the walls." }] })).status, 201);

const browser = await chromium.launch();
async function open(s, width = 1280) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 } });
  await ctx.addInitScript((sess) => { localStorage.setItem("ahsvault.session", JSON.stringify(sess)); }, s);
  await ctx.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/status of (401|403|409)/.test(m.text())) p.errors.push(m.text()); });
  pages.push(p);
  return p;
}
const shot = async (p, n) => { if (shots) await p.screenshot({ path: path.join(shots, n + ".png"), fullPage: true }); };
const pg = await open(nick);

const rows = () => pg.$$eval(".cn-row h3", (l) => l.map((x) => x.textContent));
const cands = () => pg.$$eval(".cn-cand > div > b:first-child", (l) => l.map((x) => x.textContent));

await step("the Lore tab lists the world's names by kind, with where the lore says each", async () => {
  await pg.goto("http://localhost:8080/ahsvault/#/lore");
  await pg.waitForSelector(".cn-row");
  assert.equal(await pg.textContent(".ab-bar h1"), "Lore");
  assert.equal(await pg.$eval('#nav a[data-nav="lore"]', (a) => a.classList.contains("on")), true);
  assert.deepEqual(await pg.$$eval(".cn-kind", (l) => l.map((x) => x.textContent.trim().replace(/\s+/g, " "))), ["Places 2", "Figures 1", "Events 1"]);
  assert.deepEqual(await rows(), ["Northhold", "Saltmarsh", "The Old King", "The Siege of Salt"]);
  assert.match(await pg.textContent(".ab-bar .count"), /4 names · 4 to settle · read from 1 sect, 2 heroes, 0 Storymap notes and 0 narration scenes/);
  assert.equal(await pg.textContent("#cn-n0001 .cn-aka"), "also the Hold");
  const said = (await pg.textContent("#cn-n0001 .cn-said")).replace(/\s+/g, " ");
  assert.match(said, /Said 3 times: Northhold \(sect\) 2 · Mara/, "by its name and by the other it goes by; Northold is not it");
  assert.deepEqual(await pg.$$eval("#cn-n0001 .cn-said a", (l) => l.map((a) => a.getAttribute("href"))), ["#/sects/northhold", "#/c/c001"]);
  assert.match(await pg.textContent("#cn-n0004 .cn-said"), /Not said in the written lore yet/);
  await pg.click('[data-lines="n0001"]');
  assert.deepEqual(await pg.$$eval("#cn-n0001 .cn-quotes li", (l) => l.map((x) => x.textContent.trim())),
    ["Northhold (sect) Northhold stands on salt.", "Northhold (sect) The Hold's walls were raised by the Old King.", "Mara Mara held the gate of Northhold with Oda."]);
  await shot(pg, "lore-01-list");
});

await step("beside it, what there is to settle", async () => {
  const side = (await pg.textContent(".cn-settle")).replace(/\s+/g, " ");
  assert.match(side, /Questions 1 The Old King Who followed him\?/);
  assert.match(side, /Not to be used, still used 1 Old Tyrant for The Old King in Mara/);
  assert.deepEqual(await cands(), ["Northold", "General Vane"], "names in the lore that aren't on the sheet; never a hero, a sect, or a sentence's first word");
  assert.match(await pg.textContent(".cn-cand .cn-near"), /Spelled almost like Northhold: the same name\?/);
  assert.match(side, /On the sheet, not in the lore yet 1 Saltmarsh/);
  assert.equal(await pg.$eval("#cn-n0002", (e) => e.classList.contains("unsettled")), true);
});

await step("a name found in the lore is added from the list, and tagged with a hero, an event and a word", async () => {
  await pg.click('[data-add="General Vane"]');
  await pg.waitForSelector("#cndlg[open]");
  assert.equal(await pg.inputValue("#cnname"), "General Vane");
  await pg.selectOption("#cnkind", "figure");
  await pg.fill("#cnfact", "Led the south against Northhold in the Siege of Salt.");
  assert.deepEqual(await pg.$$eval("#cndlg .cn-sug [data-addtag]", (l) => l.map((b) => b.dataset.addtag)), ["Northhold", "The Siege of Salt"], "what its own line names");
  await pg.click('#cndlg [data-addtag="The Siege of Salt"]');
  await pg.fill("#cntag", "mara"); await pg.press("#cntag", "Enter");
  await pg.fill("#cntag", "villain"); await pg.press("#cntag", "Enter");
  assert.deepEqual(await pg.$$eval("#cndlg #cntags > .cn-tags .cn-tag", (l) => l.map((x) => x.className.match(/cn-(hero|sect|event|word)/)[1])), ["event", "hero", "word"]);
  await pg.click("#cnsave");
  await pg.waitForSelector("#cn-n0005");
  assert.deepEqual(await pg.$$eval("#cn-n0005 .cn-tag", (l) => l.map((x) => x.textContent.trim())), ["✦ The Siege of Salt", "Mara", "# villain"]);
  assert.deepEqual((await N("GET", "/api/canon")).body.entries.find((e) => e.id === "n0005").tags, ["The Siege of Salt", "Mara", "villain"], "a hero's tag takes the hero's spelling");
  assert.deepEqual(await cands(), ["Northold"]);
  assert.match((await pg.textContent("#cn-n0005 .cn-said")).replace(/\s+/g, " "), /Said once: Mara/);
});

await step("a tag picked shows everything that carries it; an event shows with what is tagged with it", async () => {
  assert.deepEqual(await pg.$$eval(".cn-taggroup", (l) => l.map((x) => x.textContent.trim().replace(/\s+/g, " "))), ["Heroes Mara 1", "Events ✦ The Siege of Salt 1", "Other # villain 1"]);
  await pg.click('#cn-n0005 [data-tag="Mara"]');
  assert.deepEqual(await rows(), ["General Vane"]);
  assert.match((await pg.textContent(".cn-picked")).replace(/\s+/g, " "), /Tagged Mara 1 name open the hero show all/);
  assert.equal(await pg.getAttribute(".cn-picked a", "href"), "#/c/c001");
  await pg.click('.cn-tagbar [data-tag="The Siege of Salt"]');
  assert.deepEqual(await rows(), ["General Vane", "The Siege of Salt"]);
  await shot(pg, "lore-02-tag");
  await pg.click('.cn-picked [data-tag]');
  assert.equal((await rows()).length, 5);
  await pg.fill("#cnfind", "villain");
  assert.deepEqual(await rows(), ["General Vane"]);
  await pg.fill("#cnfind", "");
  await pg.click('.cn-kinds [data-kind="event"]');
  assert.deepEqual(await rows(), ["The Siege of Salt"]);
  await pg.click('.cn-kinds [data-kind=""]');
});

await step("a word that isn't a name is set aside, and a name can be taken off the sheet", async () => {
  await pg.click('[data-skip="Northold"]');
  await until(async () => (await cands()).length === 0);
  assert.match(await pg.textContent(".cn-ignored summary"), /1 word set aside as not a name/);
  await pg.click(".cn-ignored summary");
  await pg.click(".cn-ignored [data-unskip]");
  await until(async () => (await cands()).join() === "Northold");
  await pg.click('[data-edit="n0004"]');
  await pg.waitForSelector("#cndlg[open]");
  assert.equal(await pg.inputValue("#cnname"), "Saltmarsh");
  await pg.click("#cndlg [data-remove]");
  await pg.click('#confirm button[value="ok"]');
  await until(async () => (await rows()).join() === "Northhold,General Vane,The Old King,The Siege of Salt");
  assert.deepEqual((await N("GET", "/api/canon")).body.entries.map((e) => e.name), ["Northhold", "The Old King", "The Siege of Salt", "General Vane"]);
});

await step("a name already on the sheet is refused, and the form keeps what was typed", async () => {
  await pg.click("[data-new]");
  await pg.waitForSelector("#cndlg[open]");
  await pg.fill("#cnname", "the old king"); await pg.fill("#cnfact", "Someone else.");
  await pg.click("#cnsave");
  await pg.waitForSelector("#cndlg[open]");
  await until(async () => (await pg.inputValue("#cnfact")) === "Someone else.");
  assert.equal(await pg.inputValue("#cnname"), "the old king");
  await pg.click("#cndlg [data-cancel]");
  assert.equal((await rows()).length, 4);
});

await step("the timeline: an event is made its centre, the others stand before or after it, and a hero's thread joins its events", async () => {
  const T = () => pg.evaluate(() => window.LoreTimeline.state());
  assert.equal(await pg.$("#cntime"), null, "nothing is placed yet, so there is nothing to draw");
  assert.match((await pg.textContent(".cn-time")).replace(/\s+/g, " "), /Timeline open an event and say when it happened to place it here Not placed yet ?The Siege of Salt/);
  await pg.click('.cn-unplaced [data-edit="n0003"]');
  await pg.waitForSelector("#cndlg[open]");
  assert.equal(await pg.isVisible("#cnwhen"), true);
  assert.equal(await pg.isDisabled("#cnwamount"), true, "how long is for an event before or after the centre");
  await pg.selectOption("#cnwside", "centre");
  await pg.fill("#cntag", "Mara, Oda");
  await pg.click("#cnsave");
  await pg.waitForSelector("#cntime");
  let t = await T();
  assert.deepEqual([t.centre, t.events.length, t.events[0].heroes.join("+")], ["The Siege of Salt", 1, "Mara+Oda"]);
  assert.ok(Math.abs(t.events[0].x - t.width / 2) < 1 && t.events[0].y === t.line, "the centre is in the middle, on the line");
  assert.equal((await pg.textContent("#cn-n0003 .cn-whenis")).trim(), "the centre of the timeline");

  // Three more, one of them through the form: a day before, about two years after, a century before.
  const made = (await N("POST", "/api/canon", { entries: [
    { name: "The Salt Feast", kind: "event", fact: "The night before the siege.", tags: "Mara, Bit", when: "1 day before" },
    { name: "The Founding", kind: "event", fact: "The first stone of Northhold.", tags: "Oda", when: "100 years before" },
    { name: "The Thaw", kind: "event", fact: "The marsh opens again.", tags: "Mara" }] })).body.entries;
  await pg.reload();
  await pg.waitForSelector("#cntime");
  assert.match(await pg.textContent(".cn-unplaced"), /The Thaw/);
  await pg.click(`.cn-unplaced [data-edit="${made[2].id}"]`);
  await pg.waitForSelector("#cndlg[open]");
  assert.equal(await pg.$eval('#cnwside option[value="centre"]', (o) => o.disabled), true, "the timeline has its centre already");
  await pg.selectOption("#cnwside", "after");
  assert.equal(await pg.isDisabled("#cnwamount"), false);
  await pg.check("#cnwabout"); await pg.fill("#cnwamount", "2"); await pg.selectOption("#cnwunit", "year");
  await pg.selectOption("#cnkind", "place");
  assert.equal(await pg.isVisible("#cnwhen"), false, "only an event is on the timeline");
  await pg.selectOption("#cnkind", "event");
  await pg.click("#cnsave");
  await until(async () => ((await T()) || { events: [] }).events.length === 4);
  assert.equal((await N("GET", "/api/canon")).body.entries.find((e) => e.name === "The Thaw").when, "about 2 years after");
  assert.equal(await pg.$(".cn-unplaced"), null);

  t = await T();
  const at = Object.fromEntries(t.events.map((e) => [e.name, e])), mid = t.width / 2;
  assert.deepEqual(t.events.map((e) => e.name), ["The Founding", "The Salt Feast", "The Siege of Salt", "The Thaw"], "earliest first");
  assert.ok(at["The Founding"].x < at["The Salt Feast"].x && at["The Salt Feast"].x < mid && mid < at["The Thaw"].x, "before is to the left, after to the right");
  assert.ok(mid - at["The Salt Feast"].x < at["The Thaw"].x - mid && at["The Thaw"].x - mid < mid - at["The Founding"].x, "the further in time, the further from the centre");
  assert.ok(t.events.every((e) => e.x > 0 && e.x < t.width && e.y > 0 && e.y < t.height));
  assert.deepEqual([at["The Salt Feast"].when, at["The Thaw"].when, at["The Siege of Salt"].when], ["1 day before", "about 2 years after", "the centre"]);
  assert.deepEqual(t.threads.sort((a, b) => a.hero.localeCompare(b.hero)), [{ hero: "Mara", events: ["The Salt Feast", "The Siege of Salt", "The Thaw"] }, { hero: "Oda", events: ["The Founding", "The Siege of Salt"] }],
    "a hero in more than one event has a thread through them; Bit, in one, has none");
  assert.equal(t.dots.length, 6, "each event's heroes circle it");
  assert.ok(t.dots.every((d) => Math.hypot(d.x - at[d.event].x, d.y - at[d.event].y) < 40));
  const before = t.dots[0];
  await until(async () => { const d = (await T()).dots[0]; return Math.hypot(d.x - before.x, d.y - before.y) > 1; });

  // The list has the events in order, each with its place in time.
  await pg.click('.cn-kinds [data-kind="event"]');
  assert.deepEqual(await rows(), ["The Founding", "The Salt Feast", "The Siege of Salt", "The Thaw"]);
  assert.equal((await pg.textContent(`#cn-${made[0].id} .cn-whenis`)).trim(), "1 day before The Siege of Salt");
  await pg.click('.cn-kinds [data-kind=""]');
  await shot(pg, "lore-05-timeline");

  // A click on an event, or on a hero circling one, picks it as the tag the list is shown by.
  const box = await pg.$eval("#cntime", (c) => { const b = c.getBoundingClientRect(); return { x: b.left, y: b.top }; });
  await pg.mouse.click(box.x + at["The Salt Feast"].x, box.y + at["The Salt Feast"].y);
  await until(async () => /Tagged The Salt Feast/.test(((await pg.$(".cn-picked")) && (await pg.textContent(".cn-picked"))) || ""));
  assert.deepEqual(await rows(), ["The Salt Feast"]);
  await pg.emulateMedia({ reducedMotion: "reduce" }); // the circling stops, so a hero can be aimed at
  await pg.waitForTimeout(100);
  const bit = (await T()).dots.find((d) => d.hero === "Bit"), box2 = await pg.$eval("#cntime", (c) => { const b = c.getBoundingClientRect(); return { x: b.left, y: b.top }; });
  await pg.mouse.move(box2.x + bit.x, box2.y + bit.y);
  await until(async () => (await T()).hover === "Bit");
  await pg.mouse.click(box2.x + bit.x, box2.y + bit.y);
  await until(async () => /Tagged Bit/.test(await pg.textContent(".cn-picked")));
  assert.deepEqual(await rows(), ["The Salt Feast"]);
  await pg.emulateMedia({ reducedMotion: "no-preference" });
  await pg.click(".cn-picked [data-tag]");
  assert.equal((await rows()).length, 7);
});

await step("the Mindmap's Lore box joins the heroes whose lore names one another", async () => {
  // The game's fight counts aren't part of this: a picked hero's panel asks for them, and gets none.
  await pg.route("**/api/moderation/hero-usage*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}",
    headers: { "Access-Control-Allow-Origin": "http://localhost:8080", "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "GET, OPTIONS" } }));
  await pg.goto("http://localhost:8080/ahsvault/#/mindmap");
  await pg.waitForSelector("#sgcanvas, .panel.center");
  if (!(await pg.$("#sgcanvas"))) { console.log("     (no WebGL in this browser: the map itself is not checked)"); return; }
  const lore = () => pg.evaluate(() => window.SectMap.lore());
  assert.deepEqual([(await lore()).on, (await lore()).ties], [false, [["Mara", "Oda", true]]]);
  assert.equal(await pg.$eval("#sgside", (e) => e.hidden), true);
  await pg.check("#sglore");
  const side = async () => (await pg.textContent("#sgside")).replace(/\s+/g, " ");
  await until(async () => /1 tie between 2 heroes/.test(await side()));
  assert.match(await side(), /2 of 3 heroes have lore written/);
  assert.match(await side(), /Mara and Oda/);
  await until(async () => { const l = (await lore()).lit; return l.includes("Mara") && l.includes("Oda") && !l.includes("Bit"); });
  await shot(pg, "lore-03-mindmap");
  await pg.click('#sgside [data-hero="c001"]');
  await until(async () => /In the lore/.test(await side()));
  assert.deepEqual(await pg.$$eval("#sgside .sg-lore", (l) => l.map((x) => x.textContent.replace(/\s+/g, " ").trim())),
    ["Mara's lore Mara held the gate of Northhold with Oda.", "Oda's lore She never forgave Mara for the Siege of Salt."]);
  await pg.uncheck("#sglore");
  await until(async () => /Tick Lore over the map/.test(await side()));
  // With Mara still picked the other sect stays stepped back; with nothing picked and Lore off, every hero is lit again.
  // Dimming a selection takes several animation frames, even after the panel has changed.
  await until(async () => { const l = (await lore()).lit; return l.includes("Mara") && !l.includes("Bit"); });
  await pg.click('#sgside [data-pick=""]');
  await until(async () => (await lore()).lit.includes("Bit"));
  assert.equal(await pg.$eval("#sgside", (e) => e.hidden), true);
});

await step("the Mindmap merges scene pairs and separates planned encounters", async () => {
  const sheet = [...google.sheets.values()][0];
  sheet.props.push({ sheetId: 900, title: "Lore Relationships" });
  sheet.tabs.set("Lore Relationships", [
    ["Scene", "Form", "Shared situation", "ID A", "Hero A", "Sect A", "A believes", "ID B"],
    ["R001", "Local scene", "The ferry", "c003", "", "", "private draft", "c001"],
    ["R002", "Proposed encounter", "An invitation", "c003", "", "", "", "c002"],
    ["R003", "Earlier event", "A meeting", "c002", "", "", "", "c001"],
  ]);
  const resp = await N("GET", "/api/relationships");
  assert.equal(resp.body.relationships.length, 3);
  assert.ok(!JSON.stringify(resp.body).includes("private draft"));
  await pg.reload();
  await pg.check("#sglore");
  const side = async () => (await pg.textContent("#sgside")).replace(/\s+/g, " ");
  await until(async () => /2 ties between 3 heroes/.test(await side()));
  assert.doesNotMatch(await side(), /Proposed encounter/);
  await pg.check("#sgother");
  await until(async () => /3 ties between 3 heroes/.test(await side()));
  await pg.click('#sgside [data-hero="c003"]');
  await until(async () => /R002 · Proposed encounter An invitation/.test(await side()));
  await pg.uncheck("#sgother");
  assert.match(await side(), /R001 · Local scene The ferry/);
  assert.doesNotMatch(await side(), /An invitation/);
});

await step("on a phone the Lore tab doesn't scroll sideways", async () => {
  const ph = await open(nick, 390);
  await ph.goto("http://localhost:8080/ahsvault/#/lore");
  await ph.waitForSelector(".cn-row");
  assert.ok(await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll");
  await ph.waitForSelector("#cntime");
  const tl = await ph.evaluate(() => window.LoreTimeline.state());
  assert.ok(tl.width <= 390 && tl.events.length === 4 && tl.events.every((e) => e.x > 20 && e.x < tl.width - 20), "the timeline fits a phone");
  await ph.click("[data-new]");
  await ph.waitForSelector("#cndlg[open]");
  assert.ok(await ph.$eval("#cndlg", (d) => d.getBoundingClientRect().right <= window.innerWidth + 1));
  await shot(ph, "lore-04-phone");
});

await step("no page errors", async () => { for (const p of pages) assert.deepEqual(p.errors, [], p.errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
