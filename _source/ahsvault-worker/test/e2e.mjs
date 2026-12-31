// End-to-end check of AH Vault against a fake Google (mock-google.mjs):
// owner setup, sign-in, characters, spritesheet upload, rename, narration.
//
//   node _source/ahsvault-worker/test/e2e.mjs [path/to/spritesheet.png] [screenshot-dir]
//
// Needs Playwright (require('playwright') must resolve: NODE_PATH=$(npm root -g)).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, "../../../ahsvault");
const sheetPath = process.argv[2];
const shots = process.argv[3];

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com", FRIEND = "friend@example.com", STRANGER = "stranger@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const kv = memoryKV();
const env = {
  VAULT: kv, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: `${OWNER}, ${FRIEND}`, ALLOWED_ORIGINS: "http://localhost:8080",
};

// Worker on :8787
const workerServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request("http://localhost:8787" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body, redirect: "manual" });
  const out = await worker.fetch(request, env);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(8787);

// Page on :8080 (config.js swapped for a test one)
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain" };
// The scene preview's backgrounds come from the web game on the same site: a 1×1 stand-in here, and a note of which were asked for.
const ONE_PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const backgroundsAsked = [];
const pageServer = http.createServer((req, res) => {
  const bgPath = new URL(req.url, "http://x").pathname;
  if (/^\/ahsummoners\/assets\/battle_bg_[a-z]+\.png$/.test(bgPath)) {
    backgroundsAsked.push(bgPath.split("/").pop());
    res.writeHead(200, { "Content-Type": "image/png" }); return res.end(ONE_PX);
  }
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/ahsvault\/?/, "/") || "/";
  if (p === "/config.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" });
    return res.end(`window.AHSVAULT_CONFIG = { api: "http://localhost:8787", googleClientId: "${CLIENT_ID}" };`);
  }
  const file = path.join(site, p === "/" ? "index.html" : p);
  if (!file.startsWith(site) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  res.end(fs.readFileSync(file));
}).listen(8080);

const W = "http://localhost:8787";
let failures = 0;
async function step(name, fn) {
  try { await fn(); console.log("ok   " + name); }
  catch (e) {
    if (typeof page !== "undefined" && shots) await page.screenshot({ path: path.join(shots, "FAIL-" + name.slice(0, 30).replace(/\W+/g, "-") + ".png"), fullPage: true }).catch(() => {});
    failures++; console.log("FAIL " + name + "\n     " + (e.stack || e).toString().split("\n").slice(0, 4).join("\n     ")); }
}

// ---------------------------------------------------------------- API-level

await step("API refuses before sign-in", async () => {
  const r = await fetch(W + "/api/state");
  assert.equal(r.status, 401);
});

await step("state before setup says to connect", async () => {
  const s = await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email: OWNER }) }) })).json();
  const r = await fetch(W + "/api/state", { headers: { Authorization: "Bearer " + s.token } });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /not connected/);
});

let state;
await step("owner setup: wrong account refused, right one connects and builds Drive + Sheet", async () => {
  const start = await fetch(W + "/setup", { redirect: "manual" });
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("Location"));
  assert.equal(loc.host, "accounts.google.com");
  assert.match(loc.searchParams.get("scope"), /drive\.file/);
  const st = loc.searchParams.get("state");
  const wrong = await fetch(`${W}/oauth/callback?code=${encodeURIComponent(FRIEND)}&state=${encodeURIComponent(st)}`);
  assert.equal(wrong.status, 403);
  const bad = await fetch(`${W}/oauth/callback?code=${encodeURIComponent(OWNER)}&state=forged.state`);
  assert.equal(bad.status, 400);
  const ok = await fetch(`${W}/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
  assert.equal(ok.status, 200, await ok.text());
  assert.equal(await kv.get("google:refresh"), "refresh-1");
  const names = [...google.files.values()].map((f) => f.name).sort();
  assert.deepEqual(names, ["AH Summoners", "AH Summoners Data", "Characters"]);
  assert.deepEqual(google.tab("Characters")[0].slice(0, 5), ["ID", "Name", "Element", "Class", "Stars"]);
  assert.deepEqual(google.tab("Scenes")[0][2], "L1");
});

await step("setup run twice reuses the same folder and Sheet", async () => {
  const st = new URL((await fetch(W + "/setup", { redirect: "manual" })).headers.get("Location")).searchParams.get("state");
  const ok = await fetch(`${W}/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
  assert.equal(ok.status, 200);
  assert.equal(google.files.size, 3);
});

await step("sessions: stranger refused, forged token refused, wrong audience refused", async () => {
  const s1 = await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email: STRANGER }) }) });
  assert.equal(s1.status, 403);
  const t = google.idToken({ email: FRIEND });
  const forged = t.slice(0, -6) + (t.endsWith("AAAAAA") ? "BBBBBB" : "AAAAAA");
  assert.equal((await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: forged }) })).status, 401);
  const aud = google.idToken({ email: FRIEND, aud: "someone-else" });
  assert.equal((await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: aud }) })).status, 401);
  const r = await fetch(W + "/api/state", { headers: { Authorization: "Bearer bogus.token" } });
  assert.equal(r.status, 401);
});

await step("validation: bad element / class / stars / stage rejected", async () => {
  const s = await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email: FRIEND }) }) })).json();
  const h = { Authorization: "Bearer " + s.token, "Content-Type": "application/json" };
  const post = (body) => fetch(W + "/api/characters", { method: "POST", headers: h, body: JSON.stringify(body) });
  assert.equal((await post({ name: "X", element: "earth" })).status, 400);
  assert.equal((await post({ name: "X", class: "midline tank" })).status, 400);
  assert.equal((await post({ name: "X", stars: 6 })).status, 400);
  assert.equal((await post({ name: "" })).status, 400);
  const sc = await fetch(W + "/api/scenes", { method: "PUT", headers: h, body: JSON.stringify({ stage: "1/1", phase: "pre" }) });
  assert.equal(sc.status, 400);
  const sc2 = await fetch(W + "/api/scenes", { method: "PUT", headers: h, body: JSON.stringify({ stage: "abcd1-1", phase: "pre" }) });
  assert.equal(sc2.status, 400, "at most 3 letters before the number");
});

// ---------------------------------------------------------------- in the page

var page;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({
  contentType: "text/javascript",
  body: `window.google = { accounts: { id: {
    initialize(o) { window.__gis = o; },
    renderButton(el) { const b = document.createElement('button'); b.id = 'fake-google'; b.textContent = 'Sign in with Google (test)';
      b.onclick = () => window.__gis.callback({ credential: window.__TOKEN }); el.append(b); },
    disableAutoSelect() {} } } };`,
}));
page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
// 4xx answers the tests provoke on purpose show up as console errors; ignore those.
page.on("console", (m) => { if (m.type() === "error" && !/status of (401|403|409)/.test(m.text())) errors.push(m.text()); });
const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png"), fullPage: true }); };

await step("stranger can't sign in on the page", async () => {
  await page.addInitScript((t) => { window.__TOKEN = t; }, google.idToken({ email: STRANGER }));
  await page.goto("http://localhost:8080/ahsvault/");
  await page.click("#fake-google");
  await page.waitForSelector("#signmsg:has-text('not on the vault')");
  await shot("01-signin-refused");
});

await step("friend signs in and sees an empty vault", async () => {
  await page.evaluate((t) => { window.__TOKEN = t; }, google.idToken({ email: FRIEND, given_name: "Friend" }));
  await page.click("#fake-google");
  await page.waitForSelector("h1:has-text('Characters')");
  await page.waitForSelector("text=No characters yet");
  assert.ok(await page.isVisible(`#who >> text=${FRIEND}`));
});

await step("create a character", async () => {
  await page.click("a:has-text('New character')");
  await page.fill("#f-name", "Tiger King");
  await page.selectOption("#f-element", "fire");
  await page.selectOption("#f-class", "frontline attack");
  await page.selectOption("#f-stars", "5");
  await page.fill("#f-sect", "Ember Fist");
  assert.equal(await page.$("#f-skill1"), null, "skills are built on the Skills tab, not here");
  await shot("02-new-character");
  await page.click("button:has-text('Create')");
  await page.waitForSelector("h1:has-text('Tiger King')");
  const row = google.tab("Characters")[1];
  assert.deepEqual(row.slice(0, 7), ["c001", "Tiger King", "fire", "frontline attack", 5, "Ember Fist", FRIEND]);
  assert.deepEqual(google.tab("Characters")[0], ["ID", "Name", "Element", "Class", "Stars", "Sect", "Created By", "Updated", "Lore", "Scale"]);
  assert.equal(row[9], 1, "sprite scale starts as drawn");
  assert.ok([...google.files.values()].some((f) => f.name === "c001_tigerking" && f.mimeType.endsWith("folder")));
  assert.equal(await page.locator(".empty").count(), 12); // 7 animations + 5 dialogue portraits
  await shot("03-character-empty");
});

await step("sprite scale: slider from 0.5 to 1.5, saved to the Sheet, Reset", async () => {
  assert.equal(await page.getAttribute("#f-scale", "min"), "0.5");
  assert.equal(await page.getAttribute("#f-scale", "max"), "1.5");
  assert.equal(await page.textContent("#f-scale-out"), "1.00×");
  await page.$eval("#f-scale", (r) => { r.value = "1.25"; r.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.equal(await page.textContent("#f-scale-out"), "1.25×");
  await shot("03b-sprite-scale");
  await page.click("#cform button:has-text('Save')");
  await page.waitForSelector(".toast:has-text('Saved')");
  assert.equal(google.tab("Characters")[1][9], 1.25);
  await page.click("#f-scale-reset");
  assert.equal(await page.textContent("#f-scale-out"), "1.00×");
  await page.click("#cform button:has-text('Save')");
  await page.waitForTimeout(300);
  assert.equal(google.tab("Characters")[1][9], 1);
});

await step("lore: counter, save to the Sheet, 10,000 limit, kept across a details save, leave prompt", async () => {
  await page.waitForSelector("#lore");
  assert.equal(await page.textContent("#lorecount"), "0 / 10,000");
  assert.equal(await page.isDisabled("#loresave"), true);
  await page.fill("#lore", "Born in the ember wastes.\nSworn to the Ember Fist.");
  await page.waitForSelector("#lorestate:has-text('Unsaved changes')");
  await page.click("#loresave");
  await page.waitForSelector("#lorestate:has-text('Saved')");
  const rows = google.tab("Characters");
  assert.equal(rows[0][8], "Lore");
  assert.equal(rows[1][8], "Born in the ember wastes.\nSworn to the Ember Fist.");
  // the box stops at 10,000; the Worker refuses more
  await page.fill("#lore", "x".repeat(10050));
  assert.equal((await page.inputValue("#lore")).length, 10000);
  assert.ok(await page.locator("#lorecount.full").count());
  const s = await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email: FRIEND }) }) })).json();
  const big = await fetch(W + "/api/characters/c001", { method: "PUT", headers: { Authorization: "Bearer " + s.token, "Content-Type": "application/json" }, body: JSON.stringify({ lore: "y".repeat(10001) }) });
  assert.equal(big.status, 400);
  // unsaved lore survives saving the details form
  await page.fill("#lore", "Draft lore, not saved yet.");
  await page.click("#cform button:has-text('Save')");
  await page.waitForSelector(".toast:has-text('Saved')");
  await page.waitForTimeout(300);
  assert.equal(await page.inputValue("#lore"), "Draft lore, not saved yet.");
  assert.equal(await page.textContent("#lorestate"), "Unsaved changes");
  // leaving asks; staying keeps the text
  await page.click("nav >> text=Narration");
  await page.waitForSelector("#confirm[open] >> text=Leave without saving the lore?");
  await page.click("#confirm .cf-cancel");
  await page.waitForTimeout(300);
  assert.match(page.url(), /#\/c\/c001$/);
  assert.equal(await page.inputValue("#lore"), "Draft lore, not saved yet.");
  await page.click("#loresave");
  await page.waitForSelector("#lorestate:has-text('Saved')");
  assert.equal(google.tab("Characters")[1][8], "Draft lore, not saved yet.");
});

await step("duplicate name refused", async () => {
  const s = await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email: OWNER }) }) })).json();
  const r = await fetch(W + "/api/characters", { method: "POST", headers: { Authorization: "Bearer " + s.token, "Content-Type": "application/json" }, body: JSON.stringify({ name: "tiger king" }) });
  assert.equal(r.status, 409);
});

await step("the upload dialog warns about empty frames, small art and art cut off by its frame", async () => {
  // Four 64×64 frames: 1 and 2 a 10×10 dot, 3 empty, 4 a bar along the frame's left edge.
  const fw = 64, cols = 4, w = fw * cols, h = fw, px = Buffer.alloc(w * h * 4);
  const dot = (f, x0, y0, dw, dh) => { for (let y = y0; y < y0 + dh; y++) for (let x = x0; x < x0 + dw; x++) px.writeUInt32BE(0xff3366ff, (y * w + f * fw + x) * 4); };
  dot(0, 27, 27, 10, 10); dot(1, 27, 27, 10, 10); dot(3, 0, 20, 6, 20);
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])) >>> 0, 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  await page.click("[data-upload='idle']");
  await page.waitForSelector("dialog[open] >> text=Battle sheets face");
  await page.setInputFiles("#sfile", { name: "bad.png", mimeType: "image/png", buffer: png });
  await page.waitForSelector("#work:not([hidden])");
  await page.fill("#cols", "4");
  await page.waitForFunction(() => /empty/.test(document.querySelector("#notes").textContent));
  const notes = await page.textContent("#notes");
  assert.match(notes, /Frame 3 is empty/);
  assert.match(notes, /Lots of empty space/);
  assert.doesNotMatch(notes, /touches the left/); // one frame touching isn't enough to warn
  await page.click("dialog[open] [data-close]");
});

if (sheetPath) {
  await step("upload a dialogue portrait spritesheet (portrait idle)", async () => {
    await page.click("[data-upload='portrait_idle']");
    await page.waitForSelector("dialog[open] >> text=Portrait idle");
    assert.equal(await page.isChecked("#loop"), true);
    await page.setInputFiles("#sfile", sheetPath);
    await page.waitForSelector("#work:not([hidden])");
    await page.click("#save");
    await page.waitForFunction(() => !document.querySelector("#dlg").open, null, { timeout: 60000 });
    const names = [...google.files.values()].filter((f) => !f.trashed).map((f) => f.name);
    for (const n of ["c001_tigerking_portrait_idle.png", "c001_tigerking_portrait_idle.json", "c001_tigerking_portrait_idle.webp"]) assert.ok(names.includes(n), n);
    assert.equal(await page.locator(".empty").count(), 11);
    assert.ok(await page.locator(".slots .floor.bust").count() >= 1);
    // the Characters tab now shows the idle portrait instead of the battle idle
    await page.goto("http://localhost:8080/ahsvault/#/");
    await page.waitForSelector(".tile");
    const pid = [...google.files.values()].find((f) => !f.trashed && f.name === "c001_tigerking_portrait_idle.webp").id;
    await page.waitForSelector(`.tile[data-id="c001"] .floor.bust img[data-file="${pid}"]`);
    await page.waitForSelector(`.ab-insp .floor.bust img[data-file="${pid}"]`);
    await page.waitForSelector(".sheets button.on:has-text('portrait idle')");
    await page.goto("http://localhost:8080/ahsvault/#/c/c001");
    await page.waitForSelector("[data-upload='portrait_talk']");
    await page.click("[data-upload='portrait_talk']");
    await page.waitForSelector("dialog[open] >> text=Portrait talk");
    assert.equal(await page.isChecked("#loop"), true); // talk loops by default
    await page.click("#dlg [data-close]");
  });

  await step("upload idle spritesheet: frames found, repacked, PNG + JSON + WebP saved", async () => {
    await page.click("[data-upload='idle']");
    await page.setInputFiles("#sfile", sheetPath);
    await page.waitForSelector("#work:not([hidden])");
    assert.equal(await page.inputValue("#cols"), "9");
    assert.equal(await page.inputValue("#fps"), "6"); // default speed
    await page.waitForSelector(".note.warn:has-text('repacked')");
    await page.waitForTimeout(400);
    await shot("04-upload-dialog");
    await page.click("#save");
    await page.waitForFunction(() => !document.querySelector("#dlg").open, null, { timeout: 60000 });
    await page.waitForSelector(".slot:has-text('9f · 6 fps · 223×222')");
    const byName = Object.fromEntries([...google.files.values()].filter((f) => !f.trashed).map((f) => [f.name, f]));
    const png = byName["c001_tigerking_idle.png"], meta = byName["c001_tigerking_idle.json"], prev = byName["c001_tigerking_idle.webp"];
    assert.ok(png && meta && prev, Object.keys(byName).join(", "));
    assert.equal(png.data.readUInt32BE(16), 2007); // IHDR width
    assert.equal(png.data.readUInt32BE(20), 222);
    const m = JSON.parse(meta.data.toString());
    assert.equal(m.frameWidth, 223); assert.equal(m.frameCount, 9); assert.equal(m.loop, true); assert.equal(m.source.repacked, true);
    assert.equal(prev.data.subarray(0, 4).toString(), "RIFF");
    const previewsFolder = google.files.get(prev.parents[0]);
    assert.equal(previewsFolder.name, "previews");
    fs.writeFileSync(path.join(shots || "/tmp", "drive-idle.png"), png.data);
    fs.writeFileSync(path.join(shots || "/tmp", "drive-idle.webp"), prev.data);
    fs.writeFileSync(path.join(shots || "/tmp", "drive-idle.json"), meta.data);
  });

  await step("re-upload replaces the same Drive files (version history), death defaults to play-once", async () => {
    const before = [...google.files.values()].find((f) => f.name === "c001_tigerking_idle.png");
    await page.click("[data-upload='idle']");
    await page.setInputFiles("#sfile", sheetPath);
    await page.fill("#fps", "10");
    await page.waitForTimeout(300);
    await page.click("#save");
    await page.waitForSelector("#confirm[open] >> text=Replace Tiger King's Idle?");
    await page.click("#confirm button[value=ok]");
    await page.waitForSelector(".slot:has-text('10 fps')");
    const after = [...google.files.values()].filter((f) => f.name === "c001_tigerking_idle.png");
    assert.equal(after.length, 1); assert.equal(after[0].id, before.id); assert.equal(after[0].versions, 1);

    await page.click("[data-upload='death']");
    assert.equal(await page.isChecked("#loop"), false);
    await page.setInputFiles("#sfile", sheetPath);
    await page.click("#save");
    await page.waitForSelector(".slot:has-text('Death') >> text=once");
  });

  await step("removing a sheet asks first; Cancel keeps it", async () => {
    const live = () => [...google.files.values()].filter((f) => !f.trashed && f.appProperties.slot === "death").length;
    assert.equal(live(), 3);
    await page.click("[data-remove='death']");
    await page.waitForSelector("#confirm[open] >> text=Remove Tiger King's Death?");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    assert.equal(live(), 3);
    await page.click("[data-remove='death']");
    await page.click("#confirm button[value=ok]");
    await page.waitForSelector(".slot:has-text('Death') >> text=Missing");
    assert.equal(live(), 0);
    // put it back for the steps after
    await page.click("[data-upload='death']");
    await page.setInputFiles("#sfile", sheetPath);
    await page.click("#save");
    await page.waitForSelector(".slot:has-text('Death') >> text=once");
  });

  await step("replacing a portrait sheet asks first", async () => {
    await page.click("[data-upload='portrait_idle']");
    await page.setInputFiles("#sfile", sheetPath);
    await page.waitForSelector("#work:not([hidden])");
    await page.click("#save");
    await page.waitForSelector("#confirm[open] >> text=Replace Tiger King's Portrait idle?");
    await page.click("#confirm .cf-cancel");
    await page.click("#dlg [data-close]");
    const p = [...google.files.values()].find((f) => f.appProperties.slot === "portrait_idle" && f.appProperties.kind === "sheet" && !f.trashed);
    assert.ok(!p.versions, "portrait changed after Cancel");
  });

await step("character page shows animated previews", async () => {
    await page.waitForFunction(() => [...document.querySelectorAll(".slot img")].filter((i) => i.complete && i.naturalWidth > 0).length >= 3);
    await shot("05-character-filled");
  });

  await step("size on the battlefield: the hero among dummies of 1.00, at the game's height times its scale", async () => {
    await page.waitForSelector("#bf-hero.on");
    assert.equal(await page.locator(".bf-dummy").count(), 7, "two beside it, five against it");
    const h = (sel) => page.$eval(sel, (e) => e.getBoundingClientRect().height);
    const at1 = await h("#bf-hero"), dummy = await h(".bf-dummy");
    await page.$eval("#f-scale", (r) => { r.value = "1.4"; r.dispatchEvent(new Event("input", { bubbles: true })); });
    assert.ok(Math.abs(await h("#bf-hero") / at1 - 1.4) < 0.01, "the hero grows with the slider");
    assert.equal(await h(".bf-dummy"), dummy, "the dummies stay at 1.00");
    await page.click("#f-scale-reset");
    assert.ok(Math.abs(await h("#bf-hero") - at1) < 0.5);
    await page.click("#bf-view");
    assert.ok(await h(".bf-dummy") < dummy, "the whole field is further away");
    await page.click("#bf-view");
    await shot("05b-size-on-field");
  });
}

await step("rename renames the Drive folder and files", async () => {
  await page.fill("#f-name", "Tigris");
  await page.click("#cform button:has-text('Save')");
  await page.waitForSelector("h1:has-text('Tigris')");
  const live = [...google.files.values()].filter((f) => !f.trashed).map((f) => f.name);
  assert.ok(live.includes("c001_tigris"), live.join(", "));
  assert.ok(!live.some((n) => n.includes("tigerking")), live.join(", "));
  assert.equal(google.tab("Characters")[1][1], "Tigris");
});

await step("second character, then a pre-battle scene for 1-1", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/new");
  await page.fill("#f-name", "Mira");
  await page.selectOption("#f-element", "water");
  await page.selectOption("#f-class", "backline support");
  await page.click("button:has-text('Create')");
  await page.waitForSelector("h1:has-text('Mira')");
  await page.click("nav >> text=Narration");
  await page.waitForSelector("text=No scenes yet");
  await page.click("text=+ New scene");
  await page.fill("#stage", "1-1");
  await page.selectOption("[data-slot='L1']", "Tigris");
  await page.selectOption("[data-slot='R2']", "Mira");
  assert.equal(await page.locator(".line").count(), 15);
  const sp = page.locator("[data-speaker]");
  await sp.nth(0).selectOption("Tigris"); await page.locator("[data-text]").nth(0).fill("Stand aside, little fish.");
  await sp.nth(1).selectOption("Mira"); await page.locator("[data-text]").nth(1).fill("The tide disagrees.");
  await page.fill("#comments", "Camera pans left to right.");
  await shot("06-scene-editor");
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector("h1:has-text('Stage 1-1 · Pre-battle')");
  assert.deepEqual(google.tab("Scenes")[1].slice(0, 9), ["1-1", "pre", "Tigris", "", "", "", "Mira", "", "Camera pans left to right."]);
  assert.deepEqual(google.tab("Lines")[1], ["1-1", "pre", 1, "Tigris", "Stand aside, little fish.", "", ""]);
  assert.deepEqual(google.tab("Lines")[2], ["1-1", "pre", 2, "Mira", "The tide disagrees.", "", ""]);
  assert.deepEqual(google.tab("Lines")[0].slice(5, 7), ["Emoter", "Emote"]);
});

await step("lines said by a side or everyone, with emotes, and the preview plays them", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/scene/1-1/pre");
  await page.waitForSelector("h1:has-text('Stage 1-1')");
  const sp = page.locator("[data-speaker]"), em = page.locator("[data-emoter]"), mood = page.locator("[data-emote]");
  await sp.nth(2).selectOption("LALL"); await page.locator("[data-text]").nth(2).fill("Fair is foul, and foul is fair;");
  await sp.nth(3).selectOption("ALL"); await page.locator("[data-text]").nth(3).fill("Hover through the fog and filthy air.");
  await em.nth(3).selectOption("RALL"); await mood.nth(3).selectOption("laugh");
  await mood.nth(1).selectOption("mad"); // no emoter: the speaker (Mira) is mad
  // A line over the game's 160 characters is counted in red; a short one shows no count.
  const t5 = page.locator("[data-text]").nth(4), len5 = page.locator("[data-len]").nth(4);
  await t5.fill("x".repeat(170));
  assert.equal(await len5.textContent(), "170/160");
  assert.match(await len5.getAttribute("class"), /over/);
  await t5.fill("short");
  assert.equal(await len5.textContent(), "");
  await t5.fill("");
  await page.click("label:has([name=status][value=ready])");
  await page.click("#previewbtn");
  await page.waitForSelector("#scenepreview:not([hidden]) canvas");
  await page.waitForFunction(() => document.querySelector(".sp-count").textContent === "Line 1 of 4");
  assert.equal(await page.inputValue("[data-size]"), "1"); // Normal text until changed, as in the game
  // Once the line has typed out, a click goes on.
  await page.waitForSelector('.sp-canvas[data-typing="false"]');
  await page.click(".sp-canvas");
  await page.waitForFunction(() => document.querySelector(".sp-count").textContent === "Line 2 of 4");
  await page.waitForTimeout(400);
  await shot("06b-scene-preview");
  // The canvas drew something (not a blank frame).
  const painted = await page.evaluate(() => {
    const c = document.querySelector(".sp-canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4000) if (d[i] + d[i + 1] + d[i + 2] > 60) n++; return n;
  });
  assert.ok(painted > 20, "the preview painted the scene");
  // Stage 1-1 plays over chapter 1's Clearing; picking another background replays over that one.
  assert.equal(await page.textContent("#bgsel option[value='']"), "Stage's own (Clearing)");
  assert.ok(backgroundsAsked.includes("battle_bg_clearing.png"), "the stage's own background was loaded");
  await page.selectOption("#bgsel", "Volcano");
  await page.waitForFunction(() => document.querySelector(".sp-count").textContent === "Line 1 of 4");
  await page.waitForTimeout(200);
  assert.ok(backgroundsAsked.includes("battle_bg_volcano.png"), "the chosen background was loaded");
  await page.selectOption("#bgsel", "Snowfield"); // saved with the scene below
  await page.click("[data-act=close]");
  assert.equal(await page.isHidden("#scenepreview"), true);
  await page.evaluate(() => { document.querySelector("#toasts").innerHTML = ""; });
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector(".toast:has-text('Stage 1-1 pre-battle saved')");
  const rows = google.tab("Lines").slice(1).filter((r) => r[0] === "1-1" && r[1] === "pre");
  assert.deepEqual(rows[1], ["1-1", "pre", 2, "Mira", "The tide disagrees.", "", "mad"]);
  assert.deepEqual(rows[2], ["1-1", "pre", 3, "LALL", "Fair is foul, and foul is fair;", "", ""]);
  assert.deepEqual(rows[3], ["1-1", "pre", 4, "ALL", "Hover through the fog and filthy air.", "RALL", "laugh"]);
  const sceneRow = google.tab("Scenes").find((r) => r[0] === "1-1" && r[1] === "pre");
  assert.equal(sceneRow[11], "Snowfield");
  assert.equal(google.tab("Scenes")[0][11], "Background");
  assert.equal(sceneRow[12], "ready");
  assert.equal(google.tab("Scenes")[0][12], "Status");
  // Reopened, the dropdowns hold what was saved.
  await page.reload(); await page.waitForSelector("h1:has-text('Stage 1-1')");
  assert.equal(await page.locator("[data-speaker]").nth(3).inputValue(), "ALL");
  assert.equal(await page.locator("[data-emoter]").nth(3).inputValue(), "RALL");
  assert.equal(await page.locator("[data-emote]").nth(3).inputValue(), "laugh");
  assert.equal(await page.locator("#bgsel").inputValue(), "Snowfield");
  assert.equal(await page.isChecked("[name=status][value=ready]"), true);
  // The Narration list shows it waiting for review.
  await page.goto("http://localhost:8080/ahsvault/#/scenes");
  await page.waitForSelector("text=Battle narration");
  assert.ok(await page.isVisible(".chip.st-ready"));
  assert.match(await page.textContent("#app"), /Only approved scenes go to the game/);
  await page.goto("http://localhost:8080/ahsvault/#/scene/1-1/pre");
  await page.waitForSelector("h1:has-text('Stage 1-1')");
  // Put 1-1 back as the later steps expect it (two lines).
  for (const i of [2, 3]) { await page.locator("[data-text]").nth(i).fill(""); await page.locator("[data-speaker]").nth(i).selectOption(""); }
  await page.locator("[data-emote]").nth(1).selectOption("");
  await page.evaluate(() => { document.querySelector("#toasts").innerHTML = ""; });
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector(".toast:has-text('Stage 1-1 pre-battle saved')");
});

await step("post-battle 1-1, and 10-1 sorts after 2-1", async () => {
  for (const [stage, phase, text] of [["10-1", "pre", "Late game"], ["2-1", "post", "Middle"], ["1-1", "post", "We won."]]) {
    await page.goto("http://localhost:8080/ahsvault/#/scene/new");
    await page.fill("#stage", stage);
    await page.click(`.seg label:has-text('${phase === "pre" ? "Pre-battle" : "Post-battle"}')`);
    assert.equal(await page.isChecked(`[name=phase][value=${phase}]`), true);
    await page.selectOption("[data-slot='L1']", "Mira");
    await page.locator("[data-speaker]").nth(0).selectOption("Mira");
    await page.locator("[data-text]").nth(0).fill(text);
    await page.click("button:has-text('Save to Sheet')");
    await page.waitForSelector(`h1:has-text('Stage ${stage}')`);
  }
  assert.deepEqual(google.tab("Scenes").slice(1).filter((r) => r[0]).map((r) => r[0] + r[1]), ["1-1pre", "1-1post", "2-1post", "10-1pre"]);
  await page.click("nav >> text=Narration");
  await page.waitForSelector("td:has-text('10-1')");
  await shot("07-scenes-list");
});

await step("same stage + phase twice is refused", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/scene/new");
  await page.fill("#stage", "1-1");
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector(".toast.err:has-text('already exists')");
});

await step("editing a scene: fewer lines clears the leftovers; renaming a character updates narration", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/scene/1-1/pre");
  await page.waitForSelector("h1:has-text('Stage 1-1')");
  await page.locator("[data-text]").nth(1).fill("");
  await page.locator("[data-speaker]").nth(1).selectOption("");
  await page.evaluate(() => { document.querySelector("#toasts").innerHTML = ""; });
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector(".toast:has-text('Stage 1-1 pre-battle saved')");
  const lines = google.tab("Lines").slice(1).filter((r) => r[0]);
  assert.equal(lines.filter((r) => r[0] === "1-1" && r[1] === "pre").length, 1);
  assert.equal(lines.length, 4);

  await page.goto("http://localhost:8080/ahsvault/#/c/c001");
  await page.fill("#f-name", "Tigris Rex");
  await page.click("#cform button:has-text('Save')");
  await page.waitForSelector("h1:has-text('Tigris Rex')");
  assert.equal(google.tab("Scenes")[1][2], "Tigris Rex");
  assert.equal(google.tab("Lines")[1][3], "Tigris Rex");
});

await step("delete a scene", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/scene/2-1/post");
  await page.click("#del");
  await page.click("#confirm .cf-cancel"); // cancel keeps it
  await page.waitForTimeout(300);
  assert.ok(google.tab("Scenes").some((r) => r[0] === "2-1"));
  await page.click("#del");
  await page.waitForSelector("#confirm[open] >> text=Delete stage 2-1 post-battle?");
  await page.click("#confirm button[value=ok]");
  await page.waitForSelector("h1:has-text('Battle narration')");
  assert.deepEqual(google.tab("Scenes").slice(1).filter((r) => r[0]).map((r) => r[0] + r[1]), ["1-1pre", "1-1post", "10-1pre"]);
});

await step("a character story: the Character picker fills in its c#, and it sorts after the campaign", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/scene/new");
  assert.equal(await page.isHidden("#storycharfield"), true, "Campaign: no character picker");
  await page.selectOption("#storykind", "character");
  assert.equal(await page.isHidden("#storycharfield"), false);
  await page.selectOption("#storychar", { label: "Mira (c2)" });
  assert.equal(await page.inputValue("#stage"), "c2-1", "the hero's c# and chapter 1");
  await page.fill("#stage", "C1-3");
  await page.dispatchEvent("#stage", "input");
  assert.equal(await page.inputValue("#storychar"), "1", "typing a c# picks its hero");
  await page.selectOption("#storychar", { label: "Mira (c2)" });
  assert.equal(await page.inputValue("#stage"), "c2-3", "switching hero keeps the chapter");
  await page.selectOption("[data-slot='L1']", "Mira");
  await page.locator("[data-speaker]").nth(0).selectOption("Mira");
  await page.locator("[data-text]").nth(0).fill("Before the tide, there was a girl.");
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector("h1:has-text('Stage c2-3')");
  assert.equal(await page.inputValue("#storykind"), "character", "it opens as a character story");
  assert.equal(await page.inputValue("#storychar"), "2");
  assert.deepEqual(google.tab("Scenes").slice(1).filter((r) => r[0]).map((r) => r[0] + r[1]), ["1-1pre", "1-1post", "10-1pre", "c2-3pre"]);
  await page.click("nav >> text=Narration");
  await page.waitForSelector("td:has-text(\"Mira's story\")");
});

await step("battle cue save, preview and reopen", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/scenes");
  await page.locator("[data-phase=cue]").first().click();
  await page.selectOption("#cueKind","after");
  await page.selectOption("#cueSkill","s3");
  await page.fill("#cueN","2");
  await page.selectOption("[data-slot=L1]","MC");
  await page.locator("[data-speaker]").first().selectOption("MC");
  await page.locator("[data-text]").first().fill("Again.");
  await page.click("#previewbtn");
  await page.waitForSelector("#scenepreview:not([hidden]) canvas");
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector("h1:has-text('After player MC s3 #2')");
  assert.equal(await page.inputValue("#cueN"), "2");
  assert.equal(await page.inputValue("#cueActor"), "mc");
  assert.equal(await page.inputValue("#cueSkill"), "s3");
});

await step("new acts, waves and independent skill cues", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/scenes");
  await page.click("text=+ Act");
  await page.waitForSelector("#waveTitle");
  await page.fill("[data-part='0']", "12345");
  await page.fill("[data-part='3']", "10001");
  await page.fill("#waveTitle", "Distant crossing");
  await page.selectOption("#waveKind", "battle");
  await page.selectOption("[data-party=allies] >> nth=1","c001");
  await page.selectOption("[data-party=enemies] >> nth=3","c002");
  await page.check("#continueLoss");
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector("h1:has-text('a12345.1.1.10001')");
  assert.equal(await page.inputValue("#waveTitle"), "Distant crossing");
  assert.equal(await page.inputValue("[data-party=allies] >> nth=1"), "c001");
  assert.ok(await page.isChecked("#continueLoss"));
  await page.goto("http://localhost:8080/ahsvault/#/scenes");
  await page.click("text=+ Wave");
  await page.waitForSelector("#waveTitle");
  assert.equal(await page.inputValue("[data-part='3']"), "10002");
  await page.fill("#waveTitle","Afterwards");
  await page.selectOption("[data-slot=L1]","MC");
  await page.locator("[data-speaker]").first().selectOption("MC");
  await page.locator("[data-text]").first().fill("Clear.");
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector("h1:has-text('a12345.1.1.10002')");
  await page.goto("http://localhost:8080/ahsvault/#/scenes");
  await page.click("[data-phase=cue][data-newstage='a12345.1.1.10001']");
  await page.waitForSelector("#cueKind");
  await page.selectOption("[data-slot=L1]","MC");
  await page.locator("[data-speaker]").first().selectOption("MC");
  await page.locator("[data-text]").first().fill("Ready.");
  await page.click("button:has-text('Save to Sheet')");
  await page.waitForSelector("h1:has-text('a12345.1.1.10001 · Turn 1')");
});

await step("character list", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/");
  await page.waitForSelector(".tile:has-text('Tigris Rex')");
  await page.waitForTimeout(500);
  await shot("08-characters");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:8080/ahsvault/#/c/c001");
  await page.waitForSelector("h1:has-text('Tigris Rex')");
  await page.waitForTimeout(500);
  await shot("09-phone");
});

await step("no page errors", async () => { assert.deepEqual(errors, [], errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
