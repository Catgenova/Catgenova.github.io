// End-to-end check of the Skills page (scoring rubric + attribute proposals), against the fake Google.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/skills-e2e.mjs [screenshot-dir]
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
const shots = process.argv[2];

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const NICK = "owner@example.com", ERIK = "erik@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: NICK, ALLOWED_EMAILS: `${NICK},${ERIK}`, ALLOWED_ORIGINS: "http://localhost:8080" };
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
const N = as(nick), E = as(erik);
await N("POST", "/api/characters", { name: "Aniani", element: "water", stars: 5, sect: "Cryst" });

const browser = await chromium.launch();
async function open(s) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript((sess) => { localStorage.setItem("ahsvault.session", JSON.stringify(sess)); }, s);
  await ctx.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/status of (401|403|409)/.test(m.text())) p.errors.push(m.text()); });
  pages.push(p);
  return p;
}
const shot = async (p, n) => { if (shots) await p.screenshot({ path: path.join(shots, n + ".png") }); };
const nickPage = await open(nick), erikPage = await open(erik);
const URL0 = "http://localhost:8080/ahsvault/#/skills";

await step("the rubric scores its own examples as labelled", async () => {
  await nickPage.goto(URL0 + "/library");
  await nickPage.waitForSelector(".sk-table");
  const r = await nickPage.evaluate(() => Rubric.EXAMPLES.map((k) => [k.name, Rubric.scoreKit(k).verdict, Math.round(Rubric.scoreKit(k).power)]));
  assert.equal(r[0][2], 100, "the yardstick is Power 100");
  assert.deepEqual(r.map((x) => x[1]), ["in band", "in band", "in band", "over", "over", "under"]);
  const mx = await nickPage.evaluate(() => Rubric.EXAMPLES.slice(0, 3).map((k) => Rubric.scoreKit(k).max.verdict));
  assert.deepEqual(mx, ["in band", "in band", "in band"], "balanced at max level too");
  // Max-level goal is exactly double; S3's chance 50% → 100%, cooldown 6 → 4.
  const y = await nickPage.evaluate(() => { const k = Rubric.kitAt(Rubric.YARDSTICK, "max"); const s = Rubric.scoreKit(Rubric.YARDSTICK);
    return [Math.round(s.max.target), Math.round(s.max.power), k.skills.s3.effects[1].chance, k.skills.s3.cooldown, Math.round(Rubric.scoreAt({ ...Rubric.YARDSTICK, stars: 5 }, "max").target)]; });
  assert.deepEqual(y, [200, 199, 100, 4, 260]);
});

await step("Skills nav is on; the library lists every attribute with a price", async () => {
  assert.equal(await nickPage.getAttribute('#nav a[data-nav="skills"]', "class"), "on");
  const n = await nickPage.evaluate(() => Rubric.ATTRIBUTES.length);
  const rows = await nickPage.$$eval(".sk-table tbody tr:not(.sk-cat)", (t) => t.length);
  assert.equal(rows, n);
  assert.match(await nickPage.textContent(".sk-table"), /100% ATK damage\s*100/);
  await shot(nickPage, "sk-01-library");
});

await step("the pricer prices a 3-target stun with a 60% chance", async () => {
  await nickPage.click('a[href="#/skills/pricer"]');
  await nickPage.waitForSelector("#pa");
  await nickPage.selectOption("#pa", "stun");
  await nickPage.selectOption("#pt", "front-enemies");
  await nickPage.fill("#ph", "60"); await nickPage.press("#ph", "Tab");
  // 100 × (1 + 0.5 × 2) × 0.6 × 0.85 = 102
  await until(async () => /^102\b/.test((await nickPage.textContent(".sk-big .num")).trim()));
  await shot(nickPage, "sk-02-pricer");
});

await step("burn prices per stack, per turn, as % of target max HP", async () => {
  await nickPage.selectOption("#pa", "burn");
  await nickPage.fill("#pp-stacks", "2"); await nickPage.press("#pp-stacks", "Tab");
  await nickPage.fill("#ph", "100"); await nickPage.press("#ph", "Tab");
  // 100 × 3% × 8 × 0.9 per stack-turn × 2 stacks × 2 turns × 0.9 late × 0.85 accuracy = 66.1
  await until(async () => (await nickPage.textContent(".sk-big .num")).trim() === "66.1");
  assert.match(await nickPage.textContent(".sk-out"), /2 stacks, each 3% of the target's max HP per turn for 2 turns/);
});

await step("targets & timing and example pages render", async () => {
  await nickPage.click('a[href="#/skills/timing"]');
  await nickPage.waitForSelector(".sk-stars");
  assert.equal(await nickPage.$$eval(".sk-star", (s) => s.length), 5);
  await shot(nickPage, "sk-03-timing");
  await nickPage.click('a[href="#/skills/examples"]');
  await nickPage.waitForSelector(".sk-kit");
  assert.equal(await nickPage.$$eval(".sk-kit", (s) => s.length), 6);
  assert.equal(await nickPage.$$eval(".sk-kit:first-of-type .sk-mrow", (s) => s.length), 2);
  await shot(nickPage, "sk-04a-examples");
  assert.match(await nickPage.textContent(".sk-kit:nth-of-type(4)"), /too strong/);
  await nickPage.click('a[href="#/skills/levels"]');
  await nickPage.waitForSelector(".sk-sec h2");
  await until(async () => /Lv 8/.test(await nickPage.textContent(".sk-main")));
  await shot(nickPage, "sk-04b-levels");
  await shot(nickPage, "sk-04-examples");
});

await step("Erik proposes an attribute; it lands on the Attributes tab and in the log", async () => {
  await erikPage.goto(URL0 + "/proposals");
  await erikPage.waitForSelector("#pf");
  await erikPage.fill("#pfn", "Mark for death");
  await erikPage.selectOption("#pfc", "debuff");
  await erikPage.selectOption("#pfh", "c001");
  await erikPage.fill("#pfd", "Marked enemies take 20% more damage from every source for 2 turns.");
  await erikPage.fill("#pfe", "Skill 3: 180% ATK, then mark the target");
  await erikPage.click("#pf button[type=submit]");
  await erikPage.waitForSelector("#attr-a0001");
  const rows = google.tab("Attributes");
  assert.deepEqual(rows[0].slice(0, 4), ["ID", "Name", "Category", "Description"]);
  assert.equal(rows[0][10], "Hero"); assert.equal(rows[1][10], "c001");
  assert.match(await erikPage.textContent("#attr-a0001"), /Aniani/);
  assert.equal(rows[1][0], "a0001"); assert.equal(rows[1][1], "Mark for death"); assert.equal(rows[1][2], "debuff"); assert.equal(rows[1][5], ERIK);
  const log = google.tab("Log").at(-1);
  assert.equal(log[3], "Skills"); assert.match(log[6], /Proposed the attribute "Mark for death" \(a0001\)/); assert.equal(log[7], "#/skills/attr/a0001");
  assert.match(await erikPage.textContent("#attr-a0001"), /Waiting for a weight/);
  await shot(erikPage, "sk-05-proposed");
});

await step("the API refuses a proposal with no description or a bad category", async () => {
  assert.equal((await N("POST", "/api/attributes", { name: "x", category: "debuff", description: "" })).status, 400);
  assert.equal((await N("POST", "/api/attributes", { name: "x", category: "nope", description: "y" })).status, 400);
  assert.equal((await N("POST", "/api/attributes", { name: "x", category: "debuff", description: "y", hero: "Aniani" })).status, 400);
});

await step("Nick follows the sitelog link, edits it, then Erik withdraws a second one", async () => {
  await nickPage.goto("http://localhost:8080/ahsvault/#/log");
  await nickPage.waitForSelector(".lg-area.a-skills");
  await nickPage.click('.lg-sum a[href="#/skills/attr/a0001"]');
  await nickPage.waitForSelector("#attr-a0001.focus");
  await nickPage.click('[data-edit="a0001"]');
  assert.equal(await nickPage.inputValue("#pfn"), "Mark for death");
  await nickPage.fill("#pfd", "Marked enemies take 15% more damage from every source for 2 turns.");
  await nickPage.click("#pf button[type=submit]");
  await until(() => google.tab("Attributes")[1][3].startsWith("Marked enemies take 15%"));
  assert.equal(google.tab("Attributes")[1][7], NICK);
  await E("POST", "/api/attributes", { name: "Echo", category: "other", description: "Repeats the last skill at half power." });
  await erikPage.goto(URL0 + "/proposals"); await erikPage.reload();
  await erikPage.waitForSelector('[data-withdraw="a0002"]');
  await erikPage.click('[data-withdraw="a0002"]');
  await erikPage.click("#confirm button[value=ok]");
  await erikPage.waitForSelector(".sk-gone");
  assert.ok(google.tab("Attributes")[2][9], "withdrawn time is set");
  assert.equal((await E("PUT", "/api/attributes/a0002", { name: "again" })).status, 409);
});

await step("a priced attribute shows as in the library", async () => {
  await nickPage.evaluate(() => {
    const a = { id: "markForDeath", source: "custom", proposal: "a0001", cat: "debuff", label: "Debuff: marked", rationale: "Priced like −DEF for all damage sources.",
      params: [{ k: "amt", label: "% more damage", def: 15, min: 5, max: 50 }, { k: "turns", label: "turns", def: 2, min: 1, max: 4 }],
      chance: true, value: (p) => p.amt / 100 * 100 * p.turns * 0.8, text: (p) => `+${p.amt}% damage taken for ${p.turns} turns` };
    Rubric.ATTRIBUTES.push(a); Rubric.ATTR[a.id] = a;
  });
  await nickPage.goto(URL0 + "/library"); await nickPage.goto(URL0 + "/proposals");
  await nickPage.waitForSelector("#attr-a0001 .sk-price");
  assert.match(await nickPage.textContent("#attr-a0001"), /Priced · in the library/);
  assert.match(await nickPage.textContent("#attr-a0001 .sk-price"), /24 PP/);
  await shot(nickPage, "sk-06-priced");
});

await step("phone layout", async () => {
  await nickPage.setViewportSize({ width: 390, height: 844 });
  await nickPage.goto(URL0 + "/examples");
  await nickPage.waitForSelector(".sk-kit");
  const over = await nickPage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const wide = await nickPage.evaluate(() => [...document.querySelectorAll(".sk-main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest(".scroll")).slice(0, 5).map((e) => e.className || e.tagName));
  assert.ok(over <= 0, "no sideways scroll, got " + over + " " + wide.join(","));
  await shot(nickPage, "sk-07-phone");
});

await step("builder: a 5★ hero shows goals of 130 and 260, and scores live", async () => {
  await nickPage.setViewportSize({ width: 1280, height: 860 });
  await nickPage.goto(URL0 + "/builder/c001");
  await nickPage.waitForSelector(".bl-line");
  const goals = await nickPage.$$eval(".bl-goal i", (g) => g.map((x) => x.textContent));
  assert.deepEqual(goals, ["130", "260"]);
  assert.equal(await nickPage.$$eval(".bl-part.off", (x) => x.length), 0);
  const before = await nickPage.textContent(".bl-line .bl-big b");
  await nickPage.fill('.bl-part[data-part="s1"] [data-p="mult"]', "180");
  await until(async () => (await nickPage.textContent(".bl-line .bl-big b")) !== before);
  // Aniani has no class here, so the positional has no role yet: flagged and not scored (saving is still allowed).
  assert.ok(await nickPage.$('.bl-pos.need'));
  assert.match(await nickPage.textContent("#blscore"), /Pick the positional's role/);
  await nickPage.selectOption('[data-f="role"]', "front-damage");
  await until(async () => !/Pick the positional's role/.test(await nickPage.textContent("#blscore")));
  assert.equal((await nickPage.textContent('.bl-part[data-part="positional"] .bl-name')).trim(), "Front Row Damage");
  // Build skill 3: a big hit plus a 50% stun; a passive; a positional.
  await nickPage.fill('.bl-part[data-part="s3"] .bl-name', "Shatter");
  await nickPage.click('.bl-part[data-part="s3"] [data-add]');
  await nickPage.fill('.bl-part[data-part="s3"] [data-p="mult"]', "300");
  await nickPage.click('.bl-part[data-part="s3"] [data-add]');
  await nickPage.selectOption('.bl-part[data-part="s3"] .bl-eff[data-i="1"] [data-e="attr"]', "stun");
  assert.equal(await nickPage.inputValue('.bl-part[data-part="s3"] .bl-eff[data-i="1"] [data-e="chance"]'), "50");
  assert.match(await nickPage.textContent('.bl-part[data-part="s3"] [data-out="s3:1"]'), /stun for 1 turn/);
  await nickPage.click('.bl-part[data-part="passive"] [data-add]');
  await nickPage.selectOption('.bl-part[data-part="passive"] [data-f="trigger"]', "when-hit");
  assert.match(await nickPage.textContent('[data-cdmax="s3"]'), /→ 4 at level 8/);
  await shot(nickPage, "sk-08-builder");
  const shown = await nickPage.textContent(".bl-line .bl-big b");
  assert.ok(Number(shown.replace(/,/g, "")) > 100, "a 180% skill 1 kit scores > 100, got " + shown);
  await nickPage.evaluate(() => scrollTo(0, 0));
  await shot(nickPage, "sk-08b-builder-top");
});

await step("builder: saving puts the kit on the Kits tab and in the log; reopening loads it", async () => {
  await nickPage.click("#blsave");
  await until(() => google.tab("Kits") && google.tab("Kits")[1]);
  const row = google.tab("Kits")[1];
  assert.equal(row[0], "c001"); assert.equal(row[1], "Aniani"); assert.equal(row[2], 5);
  const kit = JSON.parse(row[3]);
  assert.equal(kit.skills.s3.name, "Shatter"); assert.equal(kit.skills.s3.effects[1].attr, "stun"); assert.equal(kit.passive.trigger, "when-hit");
  assert.ok(row[4] > 0 && row[5] > row[4]);
  const log = google.tab("Log").at(-1);
  assert.match(log[6], /Built Aniani's kit \(Power [\d.]+ at level 1, [\d.]+ at max\)/); assert.equal(log[7], "#/skills/builder/c001");
  await until(async () => (await nickPage.textContent("#blsave")) === "Saved");
  await erikPage.goto(URL0 + "/builder/c001");
  await erikPage.waitForSelector(".bl-line");
  assert.equal(await erikPage.inputValue('.bl-part[data-part="s3"] .bl-name'), "Shatter");
  assert.match(await erikPage.textContent("#blstate"), /Saved by owner/);
  // Erik saves over Nick's kit: asked first; Cancel keeps Nick's.
  await erikPage.fill('.bl-part[data-part="s3"] .bl-name', "Shatterstorm");
  await erikPage.click("#blsave");
  await erikPage.waitForSelector("#confirm[open]");
  assert.match(await erikPage.textContent("#confirm"), /last saved by owner/);
  await erikPage.click("#confirm .cf-cancel");
  assert.equal(JSON.parse(google.tab("Kits")[1][3]).skills.s3.name, "Shatter");
  await erikPage.click("#blsave");
  await erikPage.click("#confirm button[value=ok]");
  await until(() => JSON.parse(google.tab("Kits")[1][3]).skills.s3.name === "Shatterstorm");
  assert.equal(google.tab("Kits")[1][7], ERIK);
  // Erik saving again over his own save doesn't ask.
  await erikPage.fill('.bl-part[data-part="s3"] .bl-name', "Shatter");
  await erikPage.click("#blsave");
  await until(() => JSON.parse(google.tab("Kits")[1][3]).skills.s3.name === "Shatter");
  assert.equal(await erikPage.$("#confirm[open]"), null);
  // Nick's page opened before Erik's saves: asked, mentioning it changed since.
  await nickPage.fill('.bl-part[data-part="s3"] .bl-name', "Shatter");
  await nickPage.fill('.bl-part[data-part="s1"] [data-p="mult"]', "180");
  await nickPage.click("#blsave");
  await nickPage.waitForSelector("#confirm[open]");
  assert.match(await nickPage.textContent("#confirm"), /last saved by erik.*after you opened it here/s);
  await nickPage.click("#confirm button[value=ok]");
  await until(() => google.tab("Kits")[1][7] === NICK);
});

await step("characters: Kit, Balanced and Lore boxes on the cards; the kit as a compendium on the character page", async () => {
  await nickPage.goto("http://localhost:8080/ahsvault/#/"); await nickPage.reload();
  await nickPage.waitForSelector('.tile[data-id="c001"] .kboxes');
  const boxes = await nickPage.$$eval('.tile[data-id="c001"] .kbx', (b) => b.map((x) => [x.textContent.trim(), x.classList.contains("on")]));
  assert.deepEqual(boxes[0], ["✓Kit", true]);
  const bal = await nickPage.evaluate(() => { const k = Vault.state().kits.find((x) => x.char === "c001"); return Rubric.balanceOf(k.kit).balanced; });
  assert.equal(boxes[1][1], bal);
  // The third box is the hero's lore: ticked once some is written.
  const lore0 = await nickPage.evaluate(() => !!String(Vault.state().characters.find((x) => x.id === "c001").lore || "").trim());
  assert.deepEqual(boxes[2], [lore0 ? "✓Lore" : "Lore", lore0]);
  const c1 = (await N("GET", "/api/state")).body.characters.find((x) => x.id === "c001");
  assert.equal((await N("PUT", "/api/characters/c001", { ...c1, lore: lore0 ? "" : "Born of glass." })).status, 200);
  await nickPage.reload();
  await nickPage.waitForSelector('.tile[data-id="c001"] .kboxes');
  assert.deepEqual(await nickPage.$$eval('.tile[data-id="c001"] .kbx', (b) => b.map((x) => [x.textContent.trim(), x.classList.contains("on")])[2]), [lore0 ? "Lore" : "✓Lore", !lore0]);
  await nickPage.goto("http://localhost:8080/ahsvault/#/c/c001");
  await nickPage.waitForSelector(".kv-card");
  assert.equal(await nickPage.$$eval(".kv-card", (c) => c.length), 5);
  assert.match(await nickPage.textContent(".kv-s3"), /Shatter/);
  assert.match(await nickPage.textContent(".kv-s3 .kv-meta"), /Cooldown 6 · Lv 1\/8/);
  assert.match(await nickPage.textContent(".kv-positional"), /Front Row Damage/);
  await nickPage.$eval("#kitview", (e) => e.scrollIntoView({ block: "start" }));
  await shot(nickPage, "sk-14-compendium");
  await nickPage.click('[data-kvlv="max"]');
  await until(async () => /Cooldown 4 · Lv 8\/8/.test(await nickPage.textContent(".kv-s3 .kv-meta")));
  // Three layers since 2026-12-18: the simple line, then the details and the keywords.
  assert.match(await nickPage.textContent(".kv-s3"), /Hits one enemy and stuns it\./);
  assert.match(await nickPage.textContent(".kv-s3"), /An enemy: stun for 1 turn/);
  // A hero with no kit gets empty boxes and a link to build one.
  await N("POST", "/api/characters", { name: "Bare", element: "fire", stars: 2, sect: "" });
  await nickPage.goto("http://localhost:8080/ahsvault/#/"); await nickPage.reload();
  await nickPage.waitForSelector(".tile .kboxes");
  const bare = await nickPage.evaluate(() => [...document.querySelectorAll(".tile")].find((t) => /Bare/.test(t.textContent)).dataset.id);
  assert.deepEqual(await nickPage.$$eval(`.tile[data-id="${bare}"] .kbx.on`, (b) => b.length), 0);
  await shot(nickPage, "sk-15-tiles");
  await nickPage.goto("http://localhost:8080/ahsvault/#/c/" + bare);
  await nickPage.waitForSelector(".kv-none");
  assert.match(await nickPage.textContent(".kv-none"), /No kit built yet/);
});

await step("positional icons: role defaults, and borrowed from a same-role hero", async () => {
  // Aniani's positional is Front Row Damage: the shipped dripping-sword icon fills in.
  await nickPage.goto("http://localhost:8080/ahsvault/#/c/c001");
  await nickPage.waitForSelector(".kv-positional .kv-icon img");
  assert.equal(await nickPage.getAttribute(".kv-positional .kv-icon img", "src"), "roles/front-damage.png");
  await nickPage.goto(URL0 + "/builder/c001");
  await nickPage.waitForSelector('.bl-part[data-part="positional"] .bl-icon.dflt img');
  assert.equal(await nickPage.getAttribute('.bl-part[data-part="positional"] .bl-icon.dflt img', "src"), "roles/front-damage.png");
  assert.match(await nickPage.textContent('.bl-part[data-part="positional"] .bl-dfltbadge'), /Role/);
  // Front Row Tank has no shipped icon: once one tank hero uploads theirs, the others borrow it.
  await nickPage.selectOption('[data-f="role"]', "front-tank");
  await nickPage.waitForSelector('.bl-part[data-part="positional"] .bl-icon.none');
  let chooser = nickPage.waitForEvent("filechooser");
  await nickPage.click('[data-icon="positional"]');
  await (await chooser).setFiles({ name: "shield.png", mimeType: "image/png", buffer: tinyPNG() });
  await nickPage.waitForSelector('.bl-part[data-part="positional"] [data-iconimg]');
  await nickPage.click("#blsave");
  await nickPage.waitForSelector("#confirm[open]").then(() => nickPage.click("#confirm button[value=ok]")).catch(() => {});
  await until(() => JSON.parse(google.tab("Kits")[1][3]).positional.role === "front-tank");
  const t = await N("POST", "/api/characters", { name: "Tank", element: "dark", stars: 3, class: "frontline tank", sect: "" });
  const tid = t.body.character.id;
  await nickPage.goto(URL0 + "/builder/" + tid); await nickPage.reload();
  await nickPage.waitForSelector('.bl-part[data-part="positional"] .bl-icon.dflt img[data-iconimg]');
  await until(async () => (await nickPage.getAttribute('.bl-part[data-part="positional"] .bl-icon.dflt img', "src") || "").startsWith("blob:"));
  await shot(nickPage, "sk-16-role-icon");
});

const iconFile = { name: "icon.png", mimeType: "image/png", buffer: tinyPNG() };
const iconAssets = async (slot) => (await N("GET", "/api/state")).body.assets.filter((a) => a.char === "c001" && a.slot === slot);

await step("builder: upload, replace and remove a skill icon", async () => {
  await nickPage.goto(URL0 + "/builder/c001");
  await nickPage.waitForSelector('[data-icon="s1"]');
  let chooser = nickPage.waitForEvent("filechooser");
  await nickPage.click('[data-icon="s1"]');
  await (await chooser).setFiles(iconFile);
  await nickPage.waitForSelector('.bl-part[data-part="s1"] [data-iconimg]');
  await until(async () => (await nickPage.getAttribute('.bl-part[data-part="s1"] [data-iconimg]', "src") || "").startsWith("blob:"));
  let files = await iconAssets("icon_s1");
  assert.equal(files.length, 1); assert.equal(files[0].kind, "icon"); assert.match(files[0].name, /_icon_s1\.png$/);
  let log = google.tab("Log").at(-1);
  assert.equal(log[3], "Skills"); assert.match(log[6], /Uploaded the Skill 1 icon for Aniani/); assert.equal(log[7], "#/skills/builder/c001");
  // Replacing asks first, and keeps one file.
  chooser = nickPage.waitForEvent("filechooser");
  await nickPage.click('[data-icon="s1"]');
  await (await chooser).setFiles(iconFile);
  await nickPage.waitForSelector("#confirm[open] .bl-cficon");
  await nickPage.click("#confirm button[value=ok]");
  await until(() => /Replaced the Skill 1 icon/.test(google.tab("Log").at(-1)[6]));
  assert.equal((await iconAssets("icon_s1")).length, 1);
  await shot(nickPage, "sk-10-icon");
  // Removing asks first.
  await nickPage.hover('.bl-part[data-part="s1"] .bl-iconwrap');
  await nickPage.click('[data-icondel="s1"]');
  await nickPage.click("#confirm button[value=ok]");
  await nickPage.waitForSelector('.bl-part[data-part="s1"] .bl-icon.none');
  assert.equal((await iconAssets("icon_s1")).length, 0);
  // Icons can be requested on the Tasks board.
  assert.equal((await N("POST", "/api/tasks", { char: "c001", slots: ["icon_s2", "icon_passive"] })).status, 201);
});

await step("builder: custom upgrades and an effect that unlocks at a level", async () => {
  const pow = async (n) => Number((await nickPage.$$eval(".bl-line .bl-big b", (b) => b.map((x) => x.textContent)))[n].replace(/,/g, ""));
  const [l1, mx] = [await pow(0), await pow(1)];
  // Skill 3's stun only from level 5: level 1 drops, max doesn't.
  await nickPage.selectOption('.bl-part[data-part="s3"] .bl-eff[data-i="1"] [data-e="from"]', "5");
  await until(async () => /unlocks at level 5/.test(await nickPage.textContent('[data-out="s3:1"]')));
  assert.ok(await pow(0) < l1, "level 1 goes down"); assert.equal(await pow(1), mx);
  // Standard ladder shown read-only, then customized.
  await nickPage.click('.bl-up[data-up="s3"] summary');
  assert.equal(await nickPage.$$eval('.bl-up[data-up="s3"] .bl-lv', (x) => x.length), 8);
  assert.match(await nickPage.textContent('.bl-up[data-up="s3"] .bl-lv[data-rung="6"]'), /cooldown −1/);
  assert.match(await nickPage.textContent('.bl-up[data-up="s3"] .bl-lv[data-rung="3"]'), /unlocks #2 Stun/);
  await nickPage.click('[data-upcustom="s3"]');
  await nickPage.waitForSelector('.bl-up[data-up="s3"][open] [data-addchg="0"]');
  assert.match(await nickPage.textContent('.bl-up[data-up="s3"] summary'), /custom/);
  const before = await pow(1);
  await nickPage.click('.bl-up[data-up="s3"] [data-addchg="0"]');
  const last = '.bl-up[data-up="s3"] .bl-lv[data-rung="0"] .bl-chg.edit:last-of-type';
  await nickPage.fill(`${last} [data-cf="add"]`, "200");
  await until(async () => (await pow(1)) > before);
  assert.match(await nickPage.textContent('[data-lvpp="s3:8"]'), /PP/);
  // A cooldown rung, and a level removed (the rubric then flags the ladder).
  await nickPage.click('.bl-up[data-up="s3"] [data-uplv="del"]');
  await nickPage.waitForSelector('.bl-up[data-up="s3"] .bl-lv[data-rung="5"]');
  assert.equal(await nickPage.$$eval('.bl-up[data-up="s3"] .bl-lv', (x) => x.length), 7);
  await until(async () => /S3 has 6 rungs; the standard is 7/.test(await nickPage.textContent("#blscore")));
  await nickPage.click('.bl-up[data-up="s3"] [data-uplv="add"]');
  await nickPage.waitForSelector('.bl-up[data-up="s3"] .bl-lv[data-rung="6"]');
  await nickPage.click('.bl-up[data-up="s3"] [data-addchg="6"]');
  await nickPage.selectOption('.bl-up[data-up="s3"] .bl-lv[data-rung="6"] [data-cf="type"]', "cooldown");
  await until(async () => !/S3 has 6 rungs/.test(await nickPage.textContent("#blscore")));
  await shot(nickPage, "sk-11-upgrades");
  await nickPage.click("#blsave");
  await until(() => { try { return JSON.parse(google.tab("Kits")[1][3]).skills.s3.levels.length === 7; } catch { return false; } });
  const kit = JSON.parse(google.tab("Kits")[1][3]);
  assert.equal(kit.skills.s3.effects[1].from, 5);
  assert.deepEqual(kit.skills.s3.levels[0].at(-1), { e: 0, k: "mult", add: 200 });
  assert.deepEqual(kit.skills.s3.levels[6], [{ cooldown: -1 }]);
  // Back to standard asks first.
  await nickPage.click('[data-upstd="s3"]');
  await nickPage.click("#confirm button[value=ok]");
  await until(async () => /standard/.test(await nickPage.textContent('.bl-up[data-up="s3"] summary')));
});

await step("builder: a per-count rider says what it counts", async () => {
  const card = '.bl-part[data-part="s2"]';
  await nickPage.click(`${card} [data-add]`);
  await nickPage.selectOption(`${card} .bl-eff[data-i="0"] [data-e="attr"]`, "perCount");
  // Default: extra targets, worked out from Affects.
  assert.equal(await nickPage.inputValue(`${card} [data-e="count"]`), "extra-targets");
  assert.equal(await nickPage.isDisabled(`${card} [data-p="count"]`), true);
  await nickPage.selectOption(`${card} [data-e="target"]`, "all-enemies");
  await until(async () => (await nickPage.inputValue(`${card} [data-p="count"]`)) === "6");
  assert.match(await nickPage.textContent('[data-out="s2:0"]'), /per extra target \(≈6\)/);
  // Something else: pick deaths, its typical count fills in and stays editable.
  await nickPage.selectOption(`${card} [data-e="count"]`, "deaths");
  await until(async () => (await nickPage.inputValue(`${card} [data-p="count"]`)) === "2");
  assert.equal(await nickPage.isDisabled(`${card} [data-p="count"]`), false);
  await nickPage.fill(`${card} [data-p="count"]`, "3");
  await until(async () => /\+10% ATK damage per death this battle \(≈3\)/.test(await nickPage.textContent('[data-out="s2:0"]')));
  // Adds: DEF damage instead of ATK; then healing, which moves it onto allies.
  await nickPage.selectOption(`${card} [data-e="scale"]`, "def");
  await until(async () => /\+10% DEF damage per death this battle/.test(await nickPage.textContent('[data-out="s2:0"]')));
  await nickPage.selectOption(`${card} [data-e="scale"]`, "heal");
  await until(async () => /\+3% max HP healed per death this battle/.test(await nickPage.textContent('[data-out="s2:0"]')));
  assert.equal(await nickPage.inputValue(`${card} [data-e="target"]`), "ally");
  // Aniani's mirrors: a resource (cap 6, +1.4 a turn, −1.2 a turn) that the rider counts.
  await nickPage.selectOption(`${card} [data-e="scale"]`, "def");
  await nickPage.click("#blres summary");
  await nickPage.click("#blresadd");
  await nickPage.fill('[data-res="0"] [data-r="name"]', "Mirror");
  await nickPage.press('[data-res="0"] [data-r="name"]', "Tab");
  await nickPage.fill('[data-res="0"] [data-r="gain"]', "1.4");
  await nickPage.fill('[data-res="0"] [data-r="loss"]', "1.2");
  await until(async () => /≈ 5\.1 held/.test(await nickPage.textContent('[data-held="0"]')));
  await nickPage.selectOption(`${card} [data-e="count"]`, "res:r1");
  await until(async () => /per mirror held \(≈5\.1\)/.test(await nickPage.textContent('[data-out="s2:0"]')));
  assert.equal(await nickPage.inputValue(`${card} [data-p="count"]`), "5.1");
  assert.equal(await nickPage.isDisabled(`${card} [data-p="count"]`), true);
  // Draining faster than she refills lowers it everywhere at once.
  await nickPage.fill('[data-res="0"] [data-r="loss"]', "2.8");
  await until(async () => (await nickPage.inputValue(`${card} [data-p="count"]`)) === "2.6");
  // Now from effects instead: the positional gains 1 a turn (×0.9 in its hex),
  // the passive loses 1 when hit (≈1.2 a turn). 6 × 0.9/1.2 × 0.85 ≈ 3.8.
  await nickPage.fill('[data-res="0"] [data-r="gain"]', "0");
  await nickPage.fill('[data-res="0"] [data-r="loss"]', "0");
  const pos = '.bl-part[data-part="positional"]', pas = '.bl-part[data-part="passive"]';
  await nickPage.selectOption(`${pos} [data-f="trigger"]`, "turn-start");
  await nickPage.click(`${pos} [data-add]`);
  await nickPage.selectOption(`${pos} .bl-eff[data-i="0"] [data-e="attr"]`, "resGain");
  assert.equal(await nickPage.inputValue(`${pos} [data-e="res"]`), "r1");
  await nickPage.click(`${pas} [data-add]`);
  await nickPage.selectOption(`${pas} .bl-eff[data-i="1"] [data-e="attr"]`, "resLose");
  await until(async () => (await nickPage.inputValue(`${card} [data-p="count"]`)) === "3.8");
  // The same loss as an event on a turn-start passive: "Caster is hit" fires on its own.
  await nickPage.selectOption(`${pas} [data-f="trigger"]`, "turn-start");
  await until(async () => (await nickPage.inputValue(`${card} [data-p="count"]`)) !== "3.8");
  await nickPage.selectOption(`${pas} .bl-eff[data-i="1"] [data-e="condition"]`, "on:when-hit");
  await until(async () => (await nickPage.inputValue(`${card} [data-p="count"]`)) === "3.8");
  assert.match(await nickPage.textContent('[data-out="passive:1"]'), /on its own when caster is hit \(×1\.2 a turn\)/);
  // Skills don't offer events.
  assert.equal(await nickPage.$$eval(`${card} [data-e="condition"] option[value^="on:"]`, (o) => o.length), 0);
  assert.match(await nickPage.textContent('[data-held="0"]'), /\+0\.9 \/ −1\.2 a turn \(effects \+0\.9 \/ −1\.2\)/);
  assert.match(await nickPage.textContent('[data-out="passive:1"]'), /lose 1 mirror/);
  await shot(nickPage, "sk-13-resources");
  // Flavor text: chips put variables in at the cursor; the preview fills them at level 1 and max, and marks unknown ones.
  const flv = `${card} textarea[data-f="flavor"]`;
  await nickPage.fill(flv, "Hits for ");
  await nickPage.click(`${card} [data-var="{1.add}"]`);
  await nickPage.type(flv, "% per ");
  await nickPage.click(`${card} [data-var="{r1}"]`);
  await nickPage.type(flv, " (cap {r1.max}), cooldown {cooldown} {9.mult}");
  assert.equal(await nickPage.inputValue(flv), "Hits for {1.add}% per {r1} (cap {r1.max}), cooldown {cooldown} {9.mult}");
  await until(async () => /Lv 1 Hits for 10% per Mirror \(cap 6\), cooldown 4/.test(await nickPage.textContent('[data-flv="s2"]')));
  assert.match(await nickPage.textContent('[data-flv="s2"]'), /Lv 7 Hits for 18% per Mirror \(cap 6\), cooldown 2/);
  assert.equal(await nickPage.textContent('[data-flv="s2"] .bad'), "{9.mult}");
  await shot(nickPage, "sk-14-flavor");
  await nickPage.fill(flv, "Hits for {1.add}% per {r1}.");
  await nickPage.click("#blsave");
  await until(async () => (await N("GET", "/api/kits")).body.kits.find((k) => k.char === "c001")?.kit?.skills?.s2?.flavor === "Hits for {1.add}% per {r1}.");
  // Emptied, the field leaves the kit, and the preview shows the line the game writes itself.
  await nickPage.fill(flv, "");
  assert.equal(await nickPage.evaluate(() => document.querySelector('.bl-part[data-part="s2"] .bl-flvout').textContent.includes("The game writes")), true);
  // Removing the resource asks, and the rider falls back to "Something else".
  await nickPage.click('[data-resdel="0"]');
  await nickPage.click("#confirm button[value=ok]");
  await until(async () => (await nickPage.inputValue(`${card} [data-e="count"]`)) === "custom");
  await shot(nickPage, "sk-12-counts");
});

await step("builder: a 1★ hero fields skill 1 only, with goals of 70 and 140", async () => {
  await N("POST", "/api/characters", { name: "Pip", element: "wind", stars: 1, sect: "" });
  await nickPage.goto(URL0 + "/builder"); await nickPage.reload();
  await nickPage.waitForSelector("#blh");
  const id = await nickPage.evaluate(() => [...document.querySelectorAll("#blh option")].find((o) => o.textContent.startsWith("Pip")).value);
  await nickPage.selectOption("#blh", id);
  await nickPage.waitForSelector('.bl-part[data-part="s2"].off');
  assert.deepEqual(await nickPage.$$eval(".bl-goal i", (g) => g.map((x) => x.textContent)), ["70", "140"]);
  assert.equal(await nickPage.$$eval(".bl-part.off", (x) => x.length), 2);
});

await step("builder: a positional starts in the hero's class row; another row counts at half", async () => {
  const r = await N("POST", "/api/characters", { name: "Quill", element: "light", stars: 3, class: "backline attack", sect: "" });
  const id = r.body.character ? r.body.character.id : r.body.id;
  await nickPage.goto(URL0 + "/builder/" + id); await nickPage.reload();
  await nickPage.waitForSelector('[data-f="role"]');
  assert.equal(await nickPage.inputValue('[data-f="role"]'), "back-damage");
  assert.equal((await nickPage.textContent('.bl-part[data-part="positional"] .bl-name')).trim(), "Back Row Damage");
  assert.match(await nickPage.textContent('[data-f="role"] option[value="back-damage"]'), /this hero's class/);
  const pos = '.bl-part[data-part="positional"]';
  await nickPage.click(`${pos} [data-add]`);
  const pow = async () => Number((await nickPage.textContent(`${pos} [data-pp="positional"] b`)).replace(/,/g, ""));
  await until(async () => (await pow()) > 0);
  const home = await pow();
  // Same row, other role: priced the same, with a note.
  await nickPage.selectOption('[data-f="role"]', "back-support");
  await until(async () => /Back Row Support/.test(await nickPage.textContent('.bl-part[data-part="positional"] .bl-name')));
  assert.match(await nickPage.textContent("#blscore"), /is Back Row Support, but this hero's class is backline attack/);
  assert.ok(Math.abs((await pow()) - home) < 0.05);
  await nickPage.selectOption('[data-f="role"]', "front-tank");
  await until(async () => /Off this hero's row/.test(await nickPage.textContent("[data-posnote]")));
  assert.ok(Math.abs((await pow()) - home * 0.5 / 0.9) < 0.2, "off-row counts at 50% instead of 90%");
  assert.match(await nickPage.textContent("#blscore"), /class puts it in the back row/);
});

await step("builder on a phone", async () => {
  await nickPage.setViewportSize({ width: 390, height: 844 });
  await nickPage.goto(URL0 + "/builder/c001");
  await nickPage.waitForSelector(".bl-line");
  const over = await nickPage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(over <= 0, "no sideways scroll, got " + over);
  await shot(nickPage, "sk-09-builder-phone");
});

await step("builder: a skill's battle effects save to the Fx tab, apart from the kit", async () => {
  await nickPage.goto(URL0 + "/builder/c001"); await nickPage.reload();
  const s1 = '.bl-part[data-part="s1"] ';
  await nickPage.waitForSelector(s1 + ".bl-fx");
  await nickPage.evaluate((sel) => { document.querySelector(sel + ".bl-fx").open = true; }, s1);
  await nickPage.selectOption(s1 + '[data-fx="delivery"]', "projectile");
  await nickPage.selectOption(s1 + '[data-fx="projectile.shape"]', "shard");
  await nickPage.selectOption(s1 + '[data-fx="impact.sheet"]', "ice/ice-spike");
  await nickPage.click(s1 + "[data-fxsave]");
  await until(() => google.tab("Fx") && google.tab("Fx")[1]);
  const row = google.tab("Fx")[1];
  assert.equal(row[0], "c001");
  assert.deepEqual(JSON.parse(row[2]), { s1: { delivery: "projectile", projectile: { shape: "shard" }, impact: { sheet: "ice/ice-spike" } } });
  assert.match(google.tab("Log").at(-1)[6], /Added Aniani's skill effects \(1 skill\)/);
  await nickPage.reload();
  await nickPage.waitForSelector(s1 + ".bl-fx");
  assert.equal(await nickPage.inputValue(s1 + '[data-fx="delivery"]'), "projectile");
  assert.equal(await nickPage.inputValue(s1 + '[data-fx="projectile.shape"]'), "shard");
  assert.equal(await nickPage.inputValue(s1 + '[data-fx="impact.sheet"]'), "ice/ice-spike");
});

await step("no page errors", async () => { for (const p of pages) assert.deepEqual(p.errors, [], p.errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
