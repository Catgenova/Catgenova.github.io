// End-to-end check of the Sects page (theme, lore, colour, tiers from the game's effect catalog), against the fake Google.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/sects-e2e.mjs [screenshot-dir]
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
await N("POST", "/api/characters", { name: "Aniani", element: "water", stars: 5, sect: "Crystalbound" });
await N("POST", "/api/characters", { name: "Rock", element: "light", stars: 4, sect: "Chiseldrake" });
const catalog = { effects: [{ id: "def", text: "+{a}% DEF", a: 10, b: 0, stat: true }, { id: "chisel", text: "ignore {a}% of the DEF of an enemy whose DEF is down", a: 20, b: 0 },
  { id: "lastRites", text: "+{a}% damage to enemies below {b}% HP", a: 30, b: 25 }, { id: "longReach", text: "front-row sweeps also reach the enemy centre", a: 0, b: 0 }],
  defaults: [{ key: "crystalbound", tiers: [{ count: 2, name: "Cold Iron Court", effect: "def", a: 10, b: 0 }] },
    { key: "chiseldrake", tiers: [{ count: 2, name: "Marble Skin", effect: "def", a: 12, b: 0 }, { count: 3, name: "Chisel and Mallet", effect: "chisel", a: 20, b: 0 }] }] };
await fetch(W + "/export/sect-catalog", { method: "PUT", headers: { "X-Export-Key": env.UNITY_EXPORT_KEY }, body: JSON.stringify(catalog) });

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

await step("the tab lists every sect, defaults included", async () => {
  await pg.goto("http://localhost:8080/ahsvault/#/sects/chiseldrake");
  await pg.waitForSelector(".sx-tier");
  const names = await pg.$$eval(".sx-item .sx-name", (l) => l.map((x) => x.textContent));
  assert.deepEqual(names, ["Chiseldrake", "Crystalbound"]);
  assert.equal(await pg.$$eval(".sx-tier", (l) => l.length), 2);
  assert.match(await pg.textContent(".sx-tier .sx-label"), /\+12% DEF/);
  await shot(pg, "sx-01-defaults");
});

await step("edit theme, lore, colour and tiers, then save", async () => {
  await pg.fill("#sxtheme", "Living statues of marble and gold");
  await pg.fill("#sxlore", "Carved in the first atelier.");
  await pg.fill(".sx-tier [data-f=a]", "15");
  assert.match(await pg.textContent(".sx-tier .sx-label"), /\+15% DEF/);
  await pg.click("[data-act=add]");
  const last = pg.locator(".sx-tier").last();
  await last.locator("[data-f=effect]").selectOption("lastRites");
  await last.locator("[data-f=name]").fill("Final Cut");
  await last.locator("[data-f=b]").fill("40");
  await last.locator("[data-f=flavor]").fill("One last stroke for those below {b}% HP.");
  assert.match(await last.locator(".sx-label").textContent(), /\+30% damage to enemies below 40% HP/);
  await shot(pg, "sx-02-edited");
  await pg.click("[data-act=save]");
  await until(() => pg.$eval("h2 .small", (x) => /edited by/.test(x.textContent)));
  const r = (await N("GET", "/api/sects")).body.sects;
  assert.equal(r.length, 1);
  assert.equal(r[0].theme, "Living statues of marble and gold");
  assert.deepEqual(r[0].tiers.map((t) => [t.count, t.effect, t.a, t.b]), [[2, "def", 15, 0], [3, "chisel", 20, 0], [4, "lastRites", 30, 40]]);
  const m = await (await fetch(W + "/export/manifest", { headers: { "X-Export-Key": env.UNITY_EXPORT_KEY } })).json();
  assert.equal(m.sects[0].tiers[2].name, "Final Cut");
  assert.equal(m.sects[0].tiers[2].flavor, "One last stroke for those below {b}% HP.");
  assert.equal(m.sects[0].tiers[0].flavor, undefined);
});

await step("switching with unsaved changes asks first", async () => {
  await pg.fill("#sxtheme", "changed");
  await pg.click(".sx-item[data-sect=crystalbound]");
  await pg.waitForSelector("#confirm[open]");
  await shot(pg, "sx-03-confirm");
});

await step("a new name with other letters renames the sect, its heroes and its Roadmap ticks", async () => {
  await pg.click("#confirm .cf-cancel");
  const pg2 = await open(nick);
  await pg2.goto("http://localhost:8080/ahsvault/#/sects/crystalbound");
  await pg2.waitForSelector(".sx-tier");
  await N("PUT", "/api/roadmap", { set: { "hero:crystalbound:kit": true }, races: { crystalbound: "Human" } });
  await pg2.fill("#sxname", "Glassmarch");
  await pg2.click("[data-act=save]");
  await pg2.waitForSelector("#confirm[open]");
  await pg2.click("#confirm button[value=ok]");
  await until(async () => (await pg2.evaluate(() => location.hash)) === "#/sects/glassmarch");
  await until(async () => (await pg2.$$eval(".sx-item .sx-name", (l) => l.map((x) => x.textContent))).join() === "Chiseldrake,Glassmarch");
  const st = (await N("GET", "/api/state")).body;
  assert.equal(st.characters.find((c) => c.name === "Aniani").sect, "Glassmarch");
  const rm = (await N("GET", "/api/roadmap")).body;
  assert.ok(rm.checks["hero:glassmarch:kit"] && !rm.checks["hero:crystalbound:kit"]);
  assert.equal(rm.races.glassmarch, "Human");
  assert.equal(rm.races.crystalbound, undefined);
  const r = (await N("GET", "/api/sects")).body;
  assert.deepEqual(r.sects.map((s) => s.key).sort(), ["chiseldrake", "glassmarch"]);
  assert.ok(!r.catalog.defaults.some((d) => d.key === "crystalbound"), "the game's defaults follow the new key");
  assert.equal((await N("PUT", "/api/sects/glassmarch", { name: "Chiseldrake", tiers: [] })).status, 409, "a name already taken is refused");
  // The same letters spelled another way: the sect keeps its key and its heroes take the spelling.
  const sp = await N("PUT", "/api/sects/glassmarch", { name: "Glass March", tiers: [] });
  assert.equal(sp.status, 200); assert.equal(sp.body.sect.key, "glassmarch"); assert.equal(sp.body.respelled, 1); assert.equal(sp.body.renamed, undefined);
  assert.equal((await N("GET", "/api/state")).body.characters.find((c) => c.name === "Aniani").sect, "Glass March");
  assert.equal((await N("PUT", "/api/sects/glassmarch", { name: "Glass March", tiers: [] })).body.respelled, undefined, "nothing to respell the second time");
  await shot(pg2, "sx-03b-renamed");
});

await step("on a phone", async () => {
  const ph = await open(nick, 390);
  await ph.goto("http://localhost:8080/ahsvault/#/sects/chiseldrake");
  await ph.waitForSelector(".sx-tier");
  const over = await ph.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(over <= 0, "no sideways scroll, got " + over);
  await shot(ph, "sx-04-phone");
});

await step("no page errors", async () => { for (const p of pages) assert.deepEqual(p.errors, [], p.errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
