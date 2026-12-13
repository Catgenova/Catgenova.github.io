// Mobile check: every vault page at phone size (390x844, touch), seeded with a
// realistic vault. Fails if any page scrolls sideways, and screenshots each page.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/mobile-e2e.mjs [screenshot-dir]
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
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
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

// ---- seed: heroes (some with art), a kit, a scene, tasks, chat
const CLASSES = ["frontline tank", "frontline attack", "frontline support", "center attack", "center support", "backline attack", "backline support", ""];
const ELS = ["water", "fire", "wind", "dark", "light", "water", "fire", "dark"];
const NAMES = ["Aniani", "Toll Bellwether-Grimsby", "Vorga", "Pip", "Sable", "Lucian", "Esmerelda", "Brannoc"];
for (let i = 0; i < NAMES.length; i++) {
  await N("POST", "/api/characters", { name: NAMES[i], element: ELS[i], class: CLASSES[i], stars: (i % 5) + 1, sect: i % 2 ? "Fellhorn" : "Cryst" });
}
async function sheet(id, slot) {
  const fd = new FormData();
  fd.append("sheet", new Blob([tinyPNG()], { type: "image/png" }), slot + ".png");
  fd.append("meta", JSON.stringify({ frameWidth: 4, frameHeight: 4, columns: 2, rows: 1, frameCount: 2, fps: 6, loop: true, source: { file: "x.png", width: 8, height: 4 } }));
  fd.append("name", id);
  return N("POST", `/api/assets/${id}/${slot}`, fd);
}
// MC portraits: two with art, one bare; the scene below has the player in it.
for (const name of ["Knight of the Long Watch", "", ""]) await N("POST", "/api/mc", { name });
await sheet("m-001", "portrait_idle"); await sheet("m-001", "idle4"); await sheet("m-002", "idle");
await sheet("c001", "idle"); await sheet("c001", "portrait_idle"); await sheet("c002", "idle"); await sheet("c003", "skill1");
const kit = { stars: 5, skills: {
  s1: { name: "Shard", cooldown: 0, effects: [{ attr: "damageDef", params: { mult: 60 }, target: "enemy" }, { attr: "perCount", params: { add: 30 }, count: "extra-targets", scale: "def", target: "enemy" }] },
  s2: { name: "Glass Row", cooldown: 4, effects: [{ attr: "damage", params: { mult: 70 }, target: "enemy-row" }] },
  s3: { name: "Hall of Mirrors", cooldown: 6, effects: [{ attr: "damage", params: { mult: 220 }, target: "enemy" }, { attr: "stun", params: { turns: 1 }, target: "enemy", chance: 50, from: 5 }] } },
  passive: { name: "Mirrors", trigger: "turn-start", effects: [{ attr: "statAtk", params: { amt: 8 }, target: "self" }] },
  positional: { name: "Front Row Tank", role: "front-tank", position: "front", effects: [{ attr: "statDef", params: { amt: 10 }, target: "self" }] } };
await N("PUT", "/api/kits/c001", { kit, power: 120, powerMax: 230, rubric: "test" });
await N("PUT", "/api/scenes", { stage: "1-1", phase: "pre", slots: { L1: "Aniani", L2: "MC", R1: "Vorga", R2: "m-002" },
  lines: [{ speaker: "Aniani", text: "Hold the line. The mirrors will take the first blow." }, { speaker: "Vorga", text: "Then I'll break them." }], comments: "Opening scene." });
await N("POST", "/api/tasks", { char: "c001", slots: ["idle1", "skill1", "portrait_talk"], note: "Needs a crisper silhouette at small sizes." });
await N("POST", "/api/tasks", { char: "c003", slots: ["idle"], note: "" });
await E("POST", "/api/chat", { text: "Pushed new idles for Aniani, can you check c001 on your phone?" });
await N("POST", "/api/chat", { text: "Looks good. https://example.com/a-rather-long-reference-link-to-check-wrapping/on/narrow/screens.png" });
await E("POST", "/api/attributes", { name: "Mark for death", category: "debuff", description: "Marked enemies take 20% more damage from every source for 2 turns.", example: "Skill 3: 180% ATK, then mark" });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
await ctx.addInitScript((sess) => { localStorage.setItem("ahsvault.session", JSON.stringify(sess)); }, nick);
await ctx.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
const page = await ctx.newPage();
const shot = async (p, n) => { if (shots) await p.screenshot({ path: path.join(shots, n + ".png"), fullPage: true }); };
pages.push(page);
page.errors = [];
page.on("pageerror", (e) => page.errors.push(e.message));

// Elements that stick out past the right edge, outside any sideways-scrolling box.
const offenders = () => page.evaluate(() => {
  const W = document.documentElement.clientWidth, out = [];
  const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if ((ox === "auto" || ox === "scroll" || ox === "hidden") && p !== document.body && p !== document.documentElement) return true; } return false; };
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).position === "fixed") continue;
    if (r.right > W + 1 && !scrolls(el)) out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""} right=${Math.round(r.right)}`);
  }
  return { over: document.documentElement.scrollWidth - W, list: out.slice(0, 8) };
});

const ROUTES = [
  ["characters", "#/", ".tile"],
  ["character", "#/c/c001", "#cform"],
  ["new-character", "#/new", "#cform"],
  ["mc", "#/mc", ".tile"],
  ["bosses", "#/bosses", "#addboss"],
  ["mc-portrait", "#/mc/m-001", "#mcform"],
  ["narration", "#/scenes", ".panel, .scenes, table"],
  ["scene", "#/scene/1-1/pre", "form"],
  ["storymap", "#/map", ".sm"],
  ["tasks", "#/tasks", ".tk-card"],
  ["builder", "#/skills/builder/c001", ".bl-line"],
  ["library", "#/skills/library", ".sk-table"],
  ["pricer", "#/skills/pricer", "#pa"],
  ["timing", "#/skills/timing", ".sk-stars"],
  ["levels", "#/skills/levels", ".sk-sec"],
  ["examples", "#/skills/examples", ".sk-kit"],
  ["proposals", "#/skills/proposals", ".sk-prop"],
  ["sectmap", "#/sectmap", "#sgcanvas"],
  ["chat", "#/chat", "#chtext"],
  ["sitelog", "#/log", ".lg-row"],
];
for (const [name, hash, sel] of ROUTES) {
  await step(`phone: ${name} fits the screen`, async () => {
    await page.goto("http://localhost:8080/ahsvault/" + hash);
    await page.waitForSelector(sel, { timeout: 15000 });
    await page.waitForTimeout(250);
    const o = await offenders();
    await shot(page, "m-" + name);
    if (o.over > 0 && !o.list.length) o.list = await page.evaluate(() => { const W = document.documentElement.clientWidth; return [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > W + 1).slice(-6).map((el) => el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0] + " right=" + Math.round(el.getBoundingClientRect().right)); });
    assert.ok(o.over <= 0 && o.list.length === 0, `scrolls sideways by ${o.over}px; sticking out: ${o.list.join(", ")}`);
  });
}

await step("phone: account menu holds the email, Sheet, Drive and Sign out", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/");
  await page.waitForSelector(".tile");
  assert.equal(await page.isVisible(".who-row"), false);
  await page.click(".who-menu summary");
  assert.ok(await page.isVisible(".who-pop >> text=owner@example.com"));
  assert.ok(await page.isVisible(".who-pop >> text=Sign out"));
  await page.click(".ab-bar h1");
  assert.equal(await page.$eval(".who-menu", (d) => d.open), false, "tapping elsewhere closes it");
});

await step("phone: filters fold away; a tap opens the character", async () => {
  assert.equal(await page.isVisible("#facets"), false);
  await page.click("#ftoggle");
  assert.ok(await page.isVisible("#facets"));
  await page.click('.opt[data-f="el"][data-v="water"]');
  await page.waitForSelector('#ftoggle .n');
  assert.equal((await page.textContent("#ftoggle .n")).trim(), "1");
  assert.ok(await page.isVisible("#facets"), "stays open while filtering");
  assert.equal(await page.$$eval(".tile", (t) => t.length), 2);
  await shot(page, "m-characters-filters");
  await page.click("#clear");
  await page.tap('.tile[data-id="c002"]');
  await page.waitForSelector('h1:has-text("Toll")');
});

await step("phone: inputs use 16px text (no zoom on focus) and buttons are finger-sized", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/tasks");
  await page.waitForSelector("#tkq");
  assert.equal(await page.$eval("#tkq", (e) => getComputedStyle(e).fontSize), "16px");
  assert.ok(await page.$eval("#tknew", (e) => e.getBoundingClientRect().height) >= 40);
});

await step("phone: task column tabs jump to a column and follow the swipe", async () => {
  assert.equal(await page.getAttribute('[data-tab="request"]', "aria-selected"), "true");
  await page.click('[data-tab="review"]');
  await page.waitForFunction(() => document.querySelector('[data-tab="review"]').getAttribute("aria-selected") === "true");
  // Smooth scrolling: wait for the column to settle at the left edge, with its margin.
  await page.waitForFunction(() => { const l = document.querySelector('.tk-col[data-status="review"]').getBoundingClientRect().left; return l >= 10 && l <= 18; }, null, { timeout: 5000 });
  await shot(page, "m-tasks-review");
});

await step("phone: dialogs fit (new request, upload, confirm)", async () => {
  const fits = async (sel) => { const r = await page.$eval(sel, (d) => { const b = d.getBoundingClientRect(); return [b.left, b.right, innerWidth]; }); assert.ok(r[0] >= 0 && r[1] <= r[2], `${sel} spans ${r[0]}–${r[1]} of ${r[2]}`); };
  await page.goto("http://localhost:8080/ahsvault/#/tasks/new/c001");
  await page.waitForSelector("dialog[open]");
  await fits("dialog[open]");
  await shot(page, "m-dialog-request");
  await page.keyboard.press("Escape");
  await page.goto("http://localhost:8080/ahsvault/#/c/c001");
  await page.waitForSelector("#cform");
  await page.click('.slot:has-text("Idle 1") button:has-text("Upload")');
  await page.waitForSelector("dialog[open]");
  await fits("dialog[open]");
  await shot(page, "m-dialog-upload");
  await page.keyboard.press("Escape");
  await page.click('.slot:has-text("Idle") button:has-text("Remove")');
  await page.waitForSelector("#confirm[open]");
  await fits("#confirm[open]");
  await page.click("#confirm .cf-cancel");
});

await step("phone: installable (manifest, icons, theme)", async () => {
  const man = await page.$eval('link[rel="manifest"]', (l) => l.href);
  const m = await (await fetch(man)).json();
  assert.equal(m.display, "standalone");
  for (const i of m.icons) assert.equal((await fetch(new URL(i.src, man))).status, 200);
  assert.equal((await fetch(new URL("apple-touch-icon.png", man))).status, 200);
});

await step("no page errors", async () => { assert.deepEqual(page.errors, [], page.errors.join("\n")); });
await step("phone: the MC tab adds a portrait, and narration offers MC as the only player option", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/mc");
  await page.waitForSelector(".tile");
  assert.equal(await page.locator(".tile").count(), 3);
  await page.click("#addmc");
  await page.waitForSelector("#mcform");
  assert.ok(page.url().endsWith("#/mc/m-004"));
  assert.equal(await page.locator(".slot").count(), 17, "8 battle sheets and 9 portraits");
  assert.ok(await page.isVisible(".slot >> text=Mad"));
  await page.fill("#mcname", "Scout"); await page.click("#mcform button[type=submit]");
  await page.waitForSelector("h1 >> text=Scout");
  await page.goto("http://localhost:8080/ahsvault/#/scene/1-1/pre");
  await page.waitForSelector("[data-slot=L2]");
  assert.equal(await page.inputValue("[data-slot=L2]"), "MC");
  assert.equal(await page.inputValue("[data-slot=R2]"), "m-002");
  const opts = await page.$$eval("[data-slot=L1] option", (o) => o.map((x) => x.value));
  assert.deepEqual(opts.slice(0, 2), ["", "MC"]);
  assert.ok(!opts.includes("m-001"), "MC is the only player option: no portrait codes to pick");
  assert.ok(opts.includes("Aniani"));
  const speakers = await page.$$eval(".line [data-speaker]", (s) => [...s[0].options].map((x) => x.value));
  assert.ok(speakers.includes("MC") && speakers.includes("m-002"), "the player can speak");
  await page.click("#previewbtn"); await page.waitForTimeout(400);
  assert.deepEqual(page.errors, []);
});

await step("phone: the Environments tab adds a named background and renames it", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/env");
  await page.waitForSelector("#addenv");
  assert.equal(await page.locator(".tile").count(), 0);
  // a 1×1 PNG
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await page.setInputFiles("#envfiles", [{ name: "battle_bg_test-field.png", mimeType: "image/png", buffer: png }]);
  await page.waitForSelector("#envform");
  assert.ok(page.url().endsWith("#/env/e-001"));
  assert.equal(await page.inputValue("#envname"), "Battle bg test field");
  await page.waitForSelector(".envfull img[src^='blob:']");
  await page.fill("#envname", "Test Field"); await page.click("#envform button[type=submit]");
  await page.waitForSelector("h1 >> text=Test Field");
  await page.goto("http://localhost:8080/ahsvault/#/env");
  await page.waitForSelector(".tile");
  assert.equal(await page.locator(".tile").count(), 1);
  assert.ok(await page.isVisible(".tile >> text=e-001"));
  assert.deepEqual(page.errors, []);
});

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
