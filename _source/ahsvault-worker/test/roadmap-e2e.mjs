// End-to-end check of the Roadmap tab (the progress bar and its benchmarks, the goal chart, ticks kept by the Worker), against the fake Google.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/roadmap-e2e.mjs "" [screenshot-dir]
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
const E = as(erik);
await N("POST", "/api/characters", { name: "Aniani", element: "water", stars: 5, sect: "Crystalbound" });
await N("POST", "/api/characters", { name: "Brine", element: "water", stars: 3, sect: "Crystalbound" });
await N("POST", "/api/characters", { name: "Rock", element: "light", stars: 4, sect: "Chiseldrake" });
await N("POST", "/api/characters", { name: "Ember", element: "fire", stars: 4, sect: "Emberpride" });
const rime = (await N("POST", "/api/bosses", { name: "Rime" })).body;
const rimeId = (rime.boss || rime).id;
await N("POST", "/api/mc", { name: "Wanderer" }); await N("POST", "/api/mc", {}); // m-001 (named) and m-002

await step("the roadmap API starts empty, keeps ticks and races, refuses bad keys", async () => {
  assert.deepEqual((await N("GET", "/api/roadmap")).body, { checks: {}, races: {} });
  assert.equal((await N("PUT", "/api/roadmap", { set: { "nope": true } })).status, 400);
  assert.equal((await N("PUT", "/api/roadmap", { set: { "hero:crystalbound:kit": "yes" } })).status, 400);
  assert.equal((await N("PUT", "/api/roadmap", {})).status, 400);
  const a = await N("PUT", "/api/roadmap", { set: { "hero:crystalbound:kit": true, "narr:c1:b1": true } });
  assert.equal(a.status, 200);
  assert.equal(a.body.checks["hero:crystalbound:kit"].by, "Nick");
  assert.ok(!JSON.stringify(a.body).includes("@"), "no emails in the roadmap");
  const b = await E("PUT", "/api/roadmap", { set: { "narr:c1:b1": false, "prod:tester:25": true }, races: { chiseldrake: "  Golem " } });
  assert.deepEqual(Object.keys(b.body.checks).sort(), ["hero:crystalbound:kit", "prod:tester:25"]);
  assert.deepEqual(b.body.races, { chiseldrake: "Golem" });
  assert.deepEqual((await E("PUT", "/api/roadmap", { races: { ["boss_" + rimeId]: "Wolf" } })).body.races, { chiseldrake: "Golem", ["boss_" + rimeId]: "Wolf" });
  assert.equal((await E("PUT", "/api/roadmap", { races: { "Boss 1": "Wolf" } })).status, 400);
  await E("PUT", "/api/roadmap", { set: { "prod:tester:25": false, "hero:crystalbound:kit": false }, races: { chiseldrake: "", ["boss_" + rimeId]: "" } });
  assert.deepEqual((await N("GET", "/api/roadmap")).body, { checks: {}, races: {} });
  const log = (await N("GET", "/api/log")).body.entries.filter((e) => e.area === "Roadmap");
  assert.equal(log.length, 2, "one Sitelog line a person, not one a tick");
});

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
// Three sects and four Empty rows for each of their two races; seven races of loot bosses (Rime and six Empty rows);
// five Empty dungeon bosses; narration; three stores of three; the Play Store.
// (and four kinds of boss with five Empty rows each, and 26 scenes of three UI marks)
const untickable = 2 * 4 * 6 + 6 * 5 + 4 * 5 * 5 + 18 * 4; // … and the eighteen MC portraits not made yet
const total = 3 * 6 + 2 * 4 * 6 + 7 * 5 + 4 * 5 * 5 + 120 + 26 * 3 + 7 * 3 + 20 * 4 + 9 + 14 + 25; // … and seven events of three marks

await step("the tab shows the bar, its four benchmarks and the three sections", async () => {
  await pg.goto("http://localhost:8080/ahsvault/#/roadmap");
  await pg.waitForSelector(".rm-bar");
  assert.equal(await pg.textContent(".rm-pct b"), "0%");
  assert.deepEqual(await pg.$$eval(".rm-mark b", (els) => els.map((e) => e.textContent)), ["Pre-alpha", "Alpha", "Beta", "Launch"]);
  assert.deepEqual(await pg.$$eval(".rm-mark small", (els) => els.map((e) => e.textContent)), ["60%", "70%", "80%", "100%"]);
  assert.deepEqual(await pg.$$eval(".rm-main h2", (els) => els.map((e) => e.firstChild.textContent.trim())), ["Heroes", "MC", "Loot Bosses", "Elemental Bosses", "Dungeon Bosses", "World Bosses", "Guild Bosses", "Narration", "UI", "Events", "Economy", "Production"]);
  assert.ok((await pg.textContent(".ab-bar")).includes(`0 of ${total} goals`));
  // Heroes: a subsection a race, a row a sect, five ticks a row and Lore, which ticks itself (a boss has the five). Chiseldrake has no race on record.
  assert.deepEqual(await pg.$$eval(".rm-main:nth-of-type(1) .rm-sub h3", (els) => els.map((e) => e.firstChild.textContent.trim())), ["Cat", "Human", "No race yet"]);
  assert.equal(await pg.$$eval('input[data-key^="hero:crystalbound:"]', (els) => els.length), 5);
  assert.deepEqual(await pg.$eval('input[data-auto="hero:crystalbound:lore"]', (e) => [e.disabled, e.checked, e.parentElement.title]), [true, false, "Crystalbound: Lore · 0 of 2 heroes have lore written · ticks itself"]);
  assert.deepEqual(await pg.$$eval(".rm-main:nth-of-type(1) .rm-sub:first-of-type thead th", (els) => els.map((e) => e.firstChild.textContent.trim())), ["Sect", "Design", "Kit", "Balance", "Battle Art", "Portraits", "Lore", "Race"]);
  // A race's missing elements are Empty rows: they count, and can't be ticked.
  assert.deepEqual(await pg.$$eval(".rm-main:nth-of-type(1) .rm-sub:first-of-type tbody tr", (els) => els.map((e) => e.querySelector("th").firstElementChild.title + ":" + (e.classList.contains("rm-empty") ? "empty" : "sect"))), ["fire:sect", "wind:empty", "water:empty", "dark:empty", "light:empty"]);
  assert.equal(await pg.$$eval(".rm-empty input", (els) => els.filter((e) => e.disabled && !e.checked).length), untickable);
  // Loot bosses: a row a race. Rime is the Bear's; the other six races are Empty rows.
  assert.deepEqual(await pg.$$eval(".rm-main[data-section=loot] tbody tr", (els) => els.map((e) => e.querySelector("th").textContent.replace(/\s+/g, " ").trim())),
    ["EmptyAvian · no Avian boss yet", "RimeBear", "EmptyBoar · no Boar boss yet", "EmptyCat · no Cat boss yet", "EmptyDrake · no Drake boss yet", "EmptyHuman · no Human boss yet", "EmptyWolf · no Wolf boss yet"]);
  assert.equal(await pg.$$eval(`input[data-key^="boss:${rimeId}:"]`, (els) => els.length), 5);
  assert.ok((await pg.textContent(".rm-main[data-section=loot] h2")).includes("0/35"));
  // Dungeon bosses: five Empty rows. Economy: three stores of Content, Balance, Cost.
  for (const id of ["eboss", "dboss", "wboss", "gboss"]) {
    assert.equal(await pg.$$eval(`.rm-main[data-section="${id}"] tr.rm-empty`, (els) => els.length), 5, id);
    assert.ok((await pg.textContent(`.rm-main[data-section="${id}"] h2`)).includes("0/25"), id);
  }
  // UI: a row a Unity scene, with Background, Wireframe and Buttons.
  assert.deepEqual(await pg.$$eval('.rm-main[data-section="ui"] thead th', (els) => els.map((e) => e.textContent)), ["Scene", "Background", "Wireframe", "Buttons", ""]);
  assert.equal(await pg.$$eval('.rm-main[data-section="ui"] tbody tr', (els) => els.length), 26);
  assert.deepEqual(await pg.$$eval('input[data-key^="ui:mainmenu:"]', (els) => els.map((e) => e.dataset.key)), ["ui:mainmenu:background", "ui:mainmenu:wireframe", "ui:mainmenu:buttons"]);
  // MC: eight starters and twelve more, four marks each.
  assert.deepEqual(await pg.$$eval('.rm-main[data-section="mc"] thead th', (els) => els.map((e) => e.textContent)), ["MC", "Condition", "Design", "Battle Art", "Portraits", ""]);
  // Its rows are the MC tab's portraits by number; one not made yet is an Empty row.
  const mcRows = await pg.$$eval('.rm-main[data-section="mc"] tbody th', (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
  assert.deepEqual([mcRows.length, mcRows[0], mcRows[1], mcRows[2], mcRows[7], mcRows[8], mcRows[19]],
    [20, "WandererStarter 1 · m-001", "m-002Starter 2", "EmptyStarter 3 · not on the MC tab yet", "EmptyStarter 8 · not on the MC tab yet", "EmptyAdditional 1 · not on the MC tab yet", "EmptyAdditional 12 · not on the MC tab yet"]);
  assert.deepEqual(await pg.$$eval('input[data-key^="mc:"]', (els) => els.map((e) => e.dataset.key)), ["m-001", "m-002"].flatMap((id) => ["condition", "design", "battleart", "portraits"].map((c) => `mc:${id}:${c}`)));
  assert.equal(await pg.$$eval('.rm-main[data-section="mc"] .rm-empty input:disabled', (els) => els.length), 72);
  assert.deepEqual(await pg.$$eval('.rm-main[data-section="events"] .rm-sub h3', (els) => els.map((e) => e.firstChild.textContent.trim())), ["Winter", "New Year's", "Valentines", "Spring", "Summer", "Fall", "Halloween"]);
  assert.deepEqual(await pg.$$eval('input[data-key^="event:newyear:"]', (els) => els.map((e) => e.dataset.key)), ["event:newyear:boss", "event:newyear:currency", "event:newyear:store"]);
  assert.equal(await pg.$$eval('input[data-key^="event:"]', (els) => els.length), 21);
  assert.deepEqual(await pg.$$eval('.rm-main[data-section="economy"] .rm-sub h3', (els) => els.map((e) => e.firstChild.textContent.trim())), ["Event Store", "Gem Store", "Cash Store"]);
  assert.deepEqual(await pg.$$eval('input[data-key^="econ:"]', (els) => els.map((e) => e.dataset.key)), ["econ:event:content", "econ:event:balance", "econ:event:cost", "econ:gem:content", "econ:gem:balance", "econ:gem:cost", "econ:cash:content", "econ:cash:balance", "econ:cash:cost"]);
  assert.ok((await pg.textContent(".rm-main:nth-of-type(1) .rm-sub:first-of-type h3")).includes("0/30"));
  assert.equal(await pg.$$eval(".rm-main:nth-of-type(1) .rm-sub:nth-of-type(3) .rm-empty", (els) => els.length), 0, "no Empty rows under No race yet");
  await pg.click(".rm-empty .rm-box", { force: true });
  assert.equal(await pg.$$eval(".rm-empty input:checked", (els) => els.length), 0);
  assert.equal(await pg.$$eval('input[data-key^="narr:"]', (els) => els.length), 120);
  assert.equal(await pg.$$eval('input[data-key^="narr:c10:"]', (els) => els.length), 12);
  assert.equal(await pg.$$eval('input[data-key^="prod:tester:"]', (els) => els.length), 25);
  assert.deepEqual(await pg.$$eval('select[data-race="crystalbound"] option', (els) => els.map((e) => e.textContent)), ["Avian", "Bear", "Boar", "Cat", "Drake", "Human", "Wolf", "New race…"]);
  await shot(pg, "rm-01-empty");
});

await step("a sect's Lore ticks itself once every one of its heroes has lore", async () => {
  const two = (await N("GET", "/api/state")).body.characters.filter((c) => c.sect === "Crystalbound");
  assert.equal(two.length, 2);
  const lore = async (c, text) => assert.equal((await N("PUT", "/api/characters/" + c.id, { ...c, lore: text })).status, 200);
  const box = () => pg.$eval('input[data-auto="hero:crystalbound:lore"]', (e) => [e.checked, e.parentElement.title]);
  await lore(two[0], "Born of glass.");
  await pg.reload(); await pg.waitForSelector(".rm-bar");
  assert.deepEqual(await box(), [false, "Crystalbound: Lore · 1 of 2 heroes have lore written · ticks itself"]);
  assert.ok((await pg.textContent(".ab-bar")).includes(`0 of ${total} goals`));
  await lore(two[1], "Salt and cold.");
  await pg.reload(); await pg.waitForSelector(".rm-bar");
  assert.deepEqual(await box(), [true, "Crystalbound: Lore · 2 of 2 heroes have lore written · ticks itself"]);
  assert.ok((await pg.textContent(".ab-bar")).includes(`1 of ${total} goals`), "it counts on the bar");
  assert.deepEqual((await N("GET", "/api/roadmap")).body.checks, {}, "nothing was saved for it");
  await shot(pg, "rm-01b-lore");
  // Back to no lore, for the counts below.
  await lore(two[0], ""); await lore(two[1], "");
  await pg.reload(); await pg.waitForSelector(".rm-bar");
  assert.ok((await pg.textContent(".ab-bar")).includes(`0 of ${total} goals`));
});

await step("a tick is saved, moves the bar and shows for the other person", async () => {
  // While the save is on its way the tick wears a spinner and a "Saving…" badge shows; both go when it lands.
  let release; const held = new Promise((r) => { release = r; });
  await pg.route("**/api/roadmap", async (r) => { if (r.request().method() === "PUT") await held; await r.continue(); });
  await pg.click('label:has(input[data-key="hero:crystalbound:design"])');
  await pg.waitForSelector('.rm-box.saving input[data-key="hero:crystalbound:design"]', { state: "attached" });
  assert.ok((await pg.textContent(".rm-saving")).includes("Saving"));
  await shot(pg, "rm-01b-saving");
  release();
  await until(async () => (await N("GET", "/api/roadmap")).body.checks["hero:crystalbound:design"]);
  await pg.waitForSelector(".rm-saving", { state: "detached" });
  assert.equal(await pg.$$eval(".rm-box.saving", (els) => els.length), 0);
  await pg.unroute("**/api/roadmap");
  assert.ok((await pg.textContent(".ab-bar")).includes(`1 of ${total} goals`));
  const other = await open(erik);
  await other.goto("http://localhost:8080/ahsvault/#/roadmap");
  await other.waitForSelector('input[data-key="hero:crystalbound:design"]:checked', { state: "attached" });
  await other.click('label:has(input[data-key="hero:crystalbound:design"])');
  await until(async () => !(await N("GET", "/api/roadmap")).body.checks["hero:crystalbound:design"]);
});

await step("ticks made faster than they save all land, one save at a time", async () => {
  let puts = 0, open = 0, most = 0;
  await pg.route("**/api/roadmap", async (r) => {
    if (r.request().method() !== "PUT") return r.continue();
    puts++; open++; most = Math.max(most, open);
    await new Promise((res) => setTimeout(res, 400)); // a slow Worker
    await r.continue(); open--;
  });
  for (let b = 1; b <= 12; b++) await pg.click(`label:has(input[data-key="narr:c3:b${b}"])`);
  await pg.click('label:has(input[data-key="narr:c3:b12"])'); // and one taken back before it was ever sent
  await pg.waitForSelector(".rm-saving", { state: "detached", timeout: 20000 });
  const checks = (await N("GET", "/api/roadmap")).body.checks;
  for (let b = 1; b <= 11; b++) assert.ok(checks[`narr:c3:b${b}`], "battle " + b + " kept");
  assert.ok(!checks["narr:c3:b12"]);
  assert.equal(await pg.$$eval('input[data-key^="narr:c3:"]:checked', (els) => els.length), 11);
  assert.equal(most, 1, "never two saves at once");
  assert.ok(puts < 12, "waiting ticks go together, got " + puts + " saves");
  await pg.unroute("**/api/roadmap");
  await N("PUT", "/api/roadmap", { set: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`narr:c3:b${i + 1}`, false])) });
  await pg.reload(); await pg.waitForSelector(".rm-bar");
});

await step("every goal weighs the same, and the benchmarks wait for the bar", async () => {
  const keys = await pg.$$eval("input[data-key]", (els) => els.map((e) => e.dataset.key));
  assert.equal(keys.length, total - untickable - 3, "every goal but the Empty rows' and the three sects' Lore can be ticked");
  // Every goal weighs the same. This board's Empty rows can't be ticked, so every other goal ticked is 295 of 548
  // (54%): short of the owner's first benchmark, pre-alpha at 60%.
  const half = keys;
  for (let i = 0; i < half.length; i += 150) assert.equal((await N("PUT", "/api/roadmap", { set: Object.fromEntries(half.slice(i, i + 150).map((k) => [k, true])) })).status, 200); // 200 changes a save at most
  await pg.reload();
  await until(async () => (await pg.textContent(".rm-pct b")) === Math.floor((100 * keys.length) / total) + "%");
  assert.equal(await pg.$$eval(".rm-mark.hit", (els) => els.length), 0, "no benchmark before 60%");
  assert.ok((await pg.textContent(".ab-bar")).includes("before pre-alpha · Pre-alpha at 60%"));
  await shot(pg, "rm-02-half");
});

await step("a sect is filed under a race from the page", async () => {
  await pg.selectOption('select[data-race="chiseldrake"]', "Drake");
  await until(async () => (await N("GET", "/api/roadmap")).body.races.chiseldrake === "Drake");
  await until(async () => (await pg.$$eval(".rm-main:nth-of-type(1) .rm-sub h3", (els) => els.map((e) => e.firstChild.textContent.trim()))).join() === "Cat,Drake,Human");
  // Drake has a light sect now, and is owed the other four.
  assert.equal(await pg.$$eval(".rm-main:nth-of-type(1) .rm-empty", (els) => els.length), 12);
  // And a boss is filed under a race the same way: Rime to the Wolves leaves the Bears an Empty row.
  await pg.selectOption(`select[data-race="boss_${rimeId}"]`, "Wolf");
  await until(async () => (await N("GET", "/api/roadmap")).body.races["boss_" + rimeId] === "Wolf");
  await until(async () => (await pg.$$eval(".rm-main[data-section=loot] tbody tr", (els) => els.map((e) => e.querySelector("th").firstChild.textContent.trim()))).join() === "Empty,Empty,Empty,Empty,Empty,Empty,Rime");
});

await step("on a phone nothing scrolls sideways", async () => {
  const ph = await open(nick, 390);
  await ph.goto("http://localhost:8080/ahsvault/#/roadmap");
  await ph.waitForSelector(".rm-bar");
  const over = await ph.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(over <= 0, "no sideways scroll, got " + over);
  await shot(ph, "rm-03-phone");
});

await step("the Characters list is sorted by race, then sect, then element", async () => {
  // Cat (the web game's own): Emberpride (fire) is there; add a wind, a dark and a light sect, a second race filed
  // from the Roadmap, a sect with no race on record and a hero with no sect.
  await N("POST", "/api/characters", { name: "Solen", element: "light", stars: 4, sect: "Sunpulse" });
  await N("POST", "/api/characters", { name: "Umbra", element: "dark", stars: 4, sect: "Nightbane" });
  await N("POST", "/api/characters", { name: "Zeph", element: "wind", stars: 3, sect: "Zephyrclaw" });
  await N("POST", "/api/characters", { name: "Odd", element: "fire", stars: 2, sect: "Mystery" });
  await N("POST", "/api/characters", { name: "Loner", element: "wind", stars: 1 });
  await N("PUT", "/api/roadmap", { races: { chiseldrake: "Drake", crystalbound: "" } });
  const p = await open(nick);
  await p.goto("http://localhost:8080/ahsvault/#/");
  await p.waitForSelector(".race-h");
  assert.equal(await p.$eval("#sort", (e) => e.value), "race", "the default sort");
  assert.deepEqual(await p.$$eval(".race-h b", (els) => els.map((e) => e.textContent)), ["Cat", "Drake", "Human", "No race yet"]);
  assert.deepEqual(await p.$$eval(".race-grp", (els) => els.map((g) => [...g.querySelectorAll(".sect-row")].map((r) => r.dataset.sect).join())),
    ["Emberpride,Zephyrclaw,Nightbane,Sunpulse", "Chiseldrake", "Crystalbound", "Mystery"]);
  assert.match(await p.textContent(".race-grp[data-race=Cat] .race-h .id"), /4 sects · 4 heroes/);
  assert.deepEqual(await p.$$eval(".tile .nm span:last-child", (els) => els.map((e) => e.textContent)),
    ["Ember", "Zeph", "Umbra", "Solen", "Rock", "Aniani", "Brine", "Odd", "Loner"]);
  assert.equal(await p.$$eval("#tiles > .sect-row[data-sect='']", (els) => els.length), 1, "a hero with no sect comes last, under no race");
  assert.equal(await p.$("#sectrow"), null, "the lineups sit in the rows");
  await shot(p, "roadmap-characters-by-race");
  // A sect filed under another race moves on the next visit, and the old sort is still there.
  await N("PUT", "/api/roadmap", { races: { mystery: "Cat" } });
  await p.goto("http://localhost:8080/ahsvault/#/roadmap"); await p.waitForSelector(".rm-main");
  await p.goto("http://localhost:8080/ahsvault/#/");
  await until(async () => (await p.$$eval(".race-grp[data-race=Cat] .sect-row", (els) => els.map((r) => r.dataset.sect).join())) === "Emberpride,Mystery,Zephyrclaw,Nightbane,Sunpulse");
  assert.deepEqual(await p.$$eval(".race-h b", (els) => els.map((e) => e.textContent)), ["Cat", "Drake", "Human"]);
  await p.selectOption("#sort", "sect");
  assert.equal(await p.$$eval(".race-h", (els) => els.length), 0);
  assert.deepEqual(await p.$$eval(".sect-row", (els) => els.map((r) => r.dataset.sect)), ["Crystalbound", "Chiseldrake", "Emberpride", "Sunpulse", "Nightbane", "Zephyrclaw", "Mystery", ""]);
  await p.selectOption("#sort", "id");
  assert.equal(await p.$$eval(".sect-row", (els) => els.length), 0);
  assert.ok(await p.$("#sectrow"));
  // A tab's handlers don't outlive it: after the Mindmap and Live ops, a Characters filter is the list's own click
  // (the Mindmap's used to answer it and throw; "no page errors" below is the check).
  await p.goto("http://localhost:8080/ahsvault/#/mindmap"); await p.waitForSelector("canvas");
  await p.goto("http://localhost:8080/ahsvault/#/sects"); await p.waitForSelector(".sx-item");
  await p.goto("http://localhost:8080/ahsvault/#/");
  await p.waitForSelector(".opt[data-f=el][data-v=fire]");
  assert.equal(await p.evaluate(() => document.querySelector("#app").onclick), null);
  await p.click(".opt[data-f=el][data-v=fire]");
  await until(async () => (await p.$$eval(".tile", (els) => els.length)) === 2);
  await p.click(".opt[data-f=el][data-v=fire]");
  await until(async () => (await p.$$eval(".tile", (els) => els.length)) === 9);
});

await step("no page errors", async () => { for (const p of pages) assert.deepEqual(p.errors, [], p.errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
