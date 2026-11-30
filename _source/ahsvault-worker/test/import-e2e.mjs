// End-to-end check of the hero import against the fake Google, with GitHub
// served from a local ahsummoners checkout.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/import-e2e.mjs /path/to/ahsummoners [screenshot-dir] [limit]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, "../../../ahsvault");
const gameRepo = process.argv[2];
const shots = process.argv[3];
const limit = Number(process.argv[4]) || 0; // import only the first N heroes (quick runs)

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com", FRIEND = "friend@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: `${OWNER},${FRIEND}`, ALLOWED_ORIGINS: "http://localhost:8080" };
let sheetReads = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => { if (String(input.url || input).includes("values:batchGet")) sheetReads++; return realFetch(input, init); };
const workerServer = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const request = new Request("http://localhost:8787" + req.url, { method: req.method, headers: req.headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: "manual" });
  const out = await worker.fetch(request, env);
  res.writeHead(out.status, Object.fromEntries(out.headers)); res.end(Buffer.from(await out.arrayBuffer()));
}).listen(8787);
const list = JSON.parse(fs.readFileSync(path.join(site, "import/ahsummoners.json"), "utf8"));
if (limit) list.heroes = list.heroes.slice(0, limit);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const pageServer = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/ahsvault\/?/, "/") || "/";
  if (p === "/config.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(`window.AHSVAULT_CONFIG = { api: "http://localhost:8787", googleClientId: "${CLIENT_ID}" };`); }
  if (p === "/import/ahsummoners.json") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(list)); }
  const file = path.join(site, p === "/" ? "index.html" : p);
  if (!file.startsWith(site) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" }); res.end(fs.readFileSync(file));
}).listen(8080);

const W = "http://localhost:8787";
let failures = 0, page;
async function step(name, fn) {
  try { await fn(); console.log("ok   " + name); }
  catch (e) {
    if (page && shots) await page.screenshot({ path: path.join(shots, "FAIL-" + name.slice(0, 30).replace(/\W+/g, "-") + ".png"), fullPage: true }).catch(() => {});
    failures++; console.log("FAIL " + name + "\n     " + String(e.stack || e).split("\n").slice(0, 5).join("\n     "));
  }
}
async function session(email) {
  return (await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email }) }) })).json()).token;
}
const st = new URL((await fetch(W + "/setup", { redirect: "manual" })).headers.get("Location")).searchParams.get("state");
await fetch(`${W}/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const tok = await session(FRIEND);
const hdr = { Authorization: "Bearer " + tok, "Content-Type": "application/json" };

// Already in the vault before the import: one of the game's heroes with no
// element yet (gets filled in, not duplicated), and a character of our own.
const pre = list.heroes.find((h) => h.files.length >= 2);
await fetch(W + "/api/characters", { method: "POST", headers: hdr, body: JSON.stringify({ name: pre.name, sect: "Custom sect" }) });
await fetch(W + "/api/characters", { method: "POST", headers: hdr, body: JSON.stringify({ name: "Tiger King", element: "fire" }) });

await step("batch create: validation and limits", async () => {
  const r = await fetch(W + "/api/characters/batch", { method: "POST", headers: hdr, body: JSON.stringify({ characters: Array.from({ length: 31 }, (_, i) => ({ name: "x" + i })) }) });
  assert.equal(r.status, 400);
  const r2 = await (await fetch(W + "/api/characters/batch", { method: "POST", headers: hdr,
    body: JSON.stringify({ characters: [{ name: "tiger king" }, { name: "Bad", element: "earth" }] }) })).json();
  assert.equal(r2.characters.length, 0); assert.equal(r2.skipped.length, 2);
});

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.addInitScript((t) => { localStorage.setItem("ahsvault.session", JSON.stringify({ token: t, email: "friend@example.com", name: "Friend" })); }, tok);
await ctx.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
let ghHits = 0;
await ctx.route("https://raw.githubusercontent.com/**", (r) => {
  const u = new URL(r.request().url());
  const parts = u.pathname.split("/").slice(4).map(decodeURIComponent); // /Catgenova/ahsummoners/<sha>/...
  const f = path.join(gameRepo, ...parts);
  ghHits++;
  if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "nope" });
  r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: fs.readFileSync(f) });
});
page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/status of (401|403|409)/.test(m.text())) errors.push(m.text()); });

const wantSheets = list.heroes.reduce((n, h) => n + h.files.length, 0);
await step("plan shows what will happen", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/");
  await page.click("text=Import heroes");
  await page.waitForSelector("#go");
  const txt = await page.textContent(".panel");
  assert.match(txt, new RegExp(`New characters to create: ${list.heroes.length - 1}`));
  assert.match(txt, /fill in \(empty element\/stars\/sect only\): 1/);
  assert.match(txt, new RegExp(`Sheets to upload: ${wantSheets}`));
  if (shots) await page.screenshot({ path: path.join(shots, "imp-01-plan.png") });
});

await step(`import runs to the end (${list.heroes.length} heroes, ${wantSheets} sheets)`, async () => {
  const t0 = Date.now();
  await page.click("#go");
  await page.waitForSelector("text=finished", { timeout: 30 * 60 * 1000 });
  console.log(`     took ${Math.round((Date.now() - t0) / 1000)}s, ${ghHits} GitHub fetches, ${sheetReads} Sheet reads`);
  if (shots) await page.screenshot({ path: path.join(shots, "imp-02-done.png") });
  const failed = await page.locator("h3:has-text('Failed') + ul li").allTextContents();
  assert.deepEqual(failed, []);
});

await step("characters have the game's element, stars and sect; existing ones kept", async () => {
  const rows = google.tab("Characters").slice(1).filter((r) => r[0]);
  assert.equal(rows.length, list.heroes.length + 1);
  const ids = new Set(rows.map((r) => r[0])); assert.equal(ids.size, rows.length, "duplicate ids");
  for (const h of list.heroes) {
    const r = rows.find((x) => x[1] === h.name);
    assert.ok(r, "missing " + h.name);
    assert.equal(r[2], h.element, h.name + " element");
    assert.equal(r[4], h.stars, h.name + " stars");
    assert.equal(r[5], h.name === pre.name ? "Custom sect" : h.sect, h.name + " sect");
  }
  assert.ok(rows.find((x) => x[1] === "Tiger King"));
});

await step("every sheet landed with PNG + JSON + WebP and the game's frames/fps", async () => {
  const live = [...google.files.values()].filter((f) => !f.trashed && f.appProperties.ahsvault === "asset");
  const sheets = live.filter((f) => f.appProperties.kind === "sheet");
  assert.equal(sheets.length, wantSheets);
  assert.equal(live.filter((f) => f.appProperties.kind === "meta").length, wantSheets);
  assert.equal(live.filter((f) => f.appProperties.kind === "preview").length, wantSheets);
  assert.equal(live.filter((f) => f.appProperties.kind === "portrait").length, 0);
  const rows = google.tab("Characters").slice(1);
  for (const h of list.heroes) {
    const id = rows.find((r) => r[1] === h.name)[0];
    for (const f of h.files) {
      const s = sheets.find((x) => x.appProperties.char === id && x.appProperties.slot === f.slot);
      assert.ok(s, `${h.name} ${f.slot} missing`);
      if (f.frames) assert.equal(Number(s.appProperties.frames), f.frames, `${h.name} ${f.slot} frames`);
      assert.equal(Number(s.appProperties.fps), Math.round(f.fps || 8));
      assert.equal(s.data.readUInt32BE(12), 0x49484452); // a real PNG IHDR
    }
  }
});

await step("running it again does nothing", async () => {
  await page.click("#again");
  await page.waitForSelector("text=Everything on the list is already in the vault.");
});

await step("character grid and a full hero page", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/");
  await page.waitForSelector(".card");
  assert.equal(await page.locator(".card").count(), list.heroes.length + 1);
  const full = list.heroes.find((h) => h.files.length === 7);
  if (full) {
    await page.click(`.card:has-text("${full.name}")`);
    await page.waitForFunction(() => [...document.querySelectorAll(".slot img")].filter((i) => i.complete && i.naturalWidth > 0).length >= 7, null, { timeout: 30000 });
    if (shots) await page.screenshot({ path: path.join(shots, "imp-03-hero.png"), fullPage: true });
  }
});

await step("no page errors", async () => { assert.deepEqual(errors, [], errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
