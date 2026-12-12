// End-to-end check of the Bosses tab (three stages, each with a kit and ten art slots), against the fake Google.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/bosses-e2e.mjs [screenshot-dir]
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
const sheetForm = () => {
  const fd = new FormData();
  fd.append("sheet", new Blob([tinyPNG()], { type: "image/png" }), "sheet.png");
  fd.append("meta", JSON.stringify({ frameWidth: 4, frameHeight: 4, columns: 2, rows: 1, frameCount: 2, fps: 12, loop: true, source: { file: "sheet.png", width: 8, height: 4 } }));
  return fd;
};
await N("POST", "/api/characters", { name: "Aniani", element: "water", stars: 5, sect: "Cryst" });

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


await step("the tab starts empty and adds a boss with three stages of twelve slots (eleven on the last)", async () => {
  await pg.goto("http://localhost:8080/ahsvault/#/bosses");
  await pg.waitForSelector("#addboss");
  assert.equal(await pg.$$eval("#nav a.on", (a) => a.map((x) => x.textContent.trim()).join()), "Bosses");
  assert.match(await pg.textContent("#app"), /No bosses yet/);
  await pg.click("#addboss");
  await pg.waitForSelector("#bossform");
  assert.ok(pg.url().endsWith("#/bosses/b-001"));
  assert.equal(await pg.$$eval(".boss-stage", (x) => x.length), 3);
  const titles = await pg.$$eval('.boss-stage[data-stage="2"] .slot .title b', (x) => x.map((b) => b.textContent));
  assert.deepEqual(titles, ["Idle", "Idle 1", "Skill 1", "Skill 2", "Skill 3", "Death", "Stage up", "Portrait", "Portrait laugh", "Portrait mad", "Portrait talk", "Portrait react"]);
  assert.equal(await pg.$$eval("[data-upload]", (x) => x.length), 35);
  await pg.fill("#bossname", "Gorath");
  await pg.click('#bossform button[type="submit"]');
  await until(async () => (await pg.textContent(".head h1")) === "Gorath");
  assert.deepEqual(google.tab("Bosses")[1].slice(0, 2), ["b-001", "Gorath"]);
  await shot(pg, "boss-01-page");
});

await step("a stage's art shows on its own stage only, and can be removed", async () => {
  assert.equal((await N("POST", "/api/assets/b-001-2/skill1", sheetForm())).status, 201);
  assert.equal((await N("POST", "/api/assets/b-001-2/portrait_mad", sheetForm())).status, 201);
  await pg.reload(); await pg.waitForSelector("#bossform");
  await until(async () => (await pg.$$eval('.boss-stage[data-stage="2"] [data-remove]', (x) => x.length)) === 2);
  assert.equal(await pg.$$eval('.boss-stage[data-stage="1"] [data-remove], .boss-stage[data-stage="3"] [data-remove]', (x) => x.length), 0);
  assert.match(await pg.textContent('.boss-stage[data-stage="2"] .row'), /b-001-2 · 2\/12 art/);
  await pg.click('.boss-stage[data-stage="2"] [data-remove="portrait_mad"]');
  await pg.waitForSelector("#confirm[open]");
  assert.match(await pg.textContent("#confirm"), /Remove stage 2's Portrait mad\?/);
  await pg.click("#confirm button[value=ok]");
  await until(async () => (await pg.$$eval('.boss-stage[data-stage="2"] [data-remove]', (x) => x.length)) === 1);
});

await step("the upload dialog opens for a stage's slot", async () => {
  await pg.click('.boss-stage[data-stage="3"] [data-upload="portrait_idle"]');
  await pg.waitForSelector("dialog[open] #drop");
  assert.match(await pg.textContent("dialog[open] h2"), /Gorath stage 3 · Portrait idle/);
  assert.match(await pg.textContent("dialog[open]"), /b-001-3_…_portrait_idle\.png/);
  await pg.click("dialog[open] [data-close]");
});

await step("a stage's kit is built in the kit builder and kept on the boss", async () => {
  await pg.click('.boss-stage[data-stage="2"] a[href="#/skills/builder/b-001-2"]');
  await pg.waitForSelector("#blsave");
  assert.equal(await pg.inputValue("#blh"), "b-001-2");
  assert.match(await pg.textContent("#blstate"), /A boss stage/);
  await pg.fill('.bl-part[data-part="s1"] .bl-name', "Sunder");
  await pg.fill('.bl-part[data-part="s1"] [data-p="mult"]', "250");
  await pg.press('.bl-part[data-part="s1"] [data-p="mult"]', "Tab");
  await pg.click("#blsave");
  await until(() => google.tab("Bosses")[1][5]);
  await until(async () => (await pg.textContent("#blsave")) === "Saved");
  const saved = JSON.parse(google.tab("Bosses")[1][5]);
  assert.equal(saved.skills.s1.name, "Sunder"); assert.equal(saved.skills.s1.effects[0].params.mult, 250);
  assert.equal(google.tab("Bosses")[1][4] || "", ""); assert.equal(google.tab("Bosses")[1][6] || "", "");
  assert.equal((google.tab("Kits") || []).length <= 1, true, "nothing on the heroes' Kits tab");
  await shot(pg, "boss-02-builder");
  await pg.goto("http://localhost:8080/ahsvault/#/bosses/b-001");
  await pg.waitForSelector("#bossform");
  assert.match(await pg.textContent('.boss-stage[data-stage="2"] .boss-kitline'), /Skill 1: Sunder/);
  assert.match(await pg.textContent('.boss-stage[data-stage="1"] .boss-kitline'), /No kit yet/);
  assert.match(await pg.textContent(".head"), /1\/3 kits · 1\/35 art/);
  // Reopening loads it.
  await pg.goto("http://localhost:8080/ahsvault/#/skills/builder/b-001-2");
  await pg.waitForSelector("#blsave");
  assert.equal(await pg.inputValue('.bl-part[data-part="s1"] .bl-name'), "Sunder");
  await shot(pg, "boss-03-kit");
});

await step("the list shows the boss; clearing a kit and deleting the boss work", async () => {
  await pg.goto("http://localhost:8080/ahsvault/#/bosses");
  await pg.waitForSelector(".tile");
  assert.match(await pg.textContent(".tile"), /Gorath/); assert.match(await pg.textContent(".tile"), /1\/3 kits/);
  await shot(pg, "boss-04-list");
  await pg.click(".tile"); await pg.waitForSelector("#bossform");
  await pg.click('.boss-stage[data-stage="2"] [data-clearkit]');
  await pg.waitForSelector("#confirm[open]");
  await pg.click("#confirm button[value=ok]");
  await until(async () => /No kit yet/.test(await pg.textContent('.boss-stage[data-stage="2"] .boss-kitline')));
  await pg.click("#bossdel");
  await pg.waitForSelector("#confirm[open]");
  await pg.click("#confirm button[value=ok]");
  await until(() => pg.url().endsWith("#/bosses"));
  await until(async () => /No bosses yet/.test(await pg.textContent("#app")));
  assert.equal(google.tab("Bosses").length, 1);
});

await step("no page errors", async () => { assert.deepEqual(pg.errors, []); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
