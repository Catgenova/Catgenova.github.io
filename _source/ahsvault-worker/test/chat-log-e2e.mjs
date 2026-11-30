// End-to-end check of Chat and Sitelog with two people, against the fake Google.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/chat-log-e2e.mjs [screenshot-dir]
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

await step("sessions carry first names", async () => {
  assert.equal(nick.name, "Nick"); assert.equal(erik.name, "Erik");
});

await step("Erik posts; the Chat tab lands on the Sheet with name and time", async () => {
  await nickPage.goto("http://localhost:8080/ahsvault/#/");
  await nickPage.waitForSelector(".tile");
  await erikPage.goto("http://localhost:8080/ahsvault/#/chat");
  await erikPage.waitForSelector("#chtext");
  await erikPage.fill("#chtext", "Hey! Can you look at c001's idle?");
  await erikPage.press("#chtext", "Enter");
  await erikPage.waitForSelector(".ch-msg.mine:not(.pending) >> text=Can you look at");
  const rows = google.tab("Chat");
  assert.deepEqual(rows[0], ["At", "By", "Name", "Text"]);
  assert.equal(rows[1][1], ERIK); assert.equal(rows[1][2], "Erik"); assert.match(rows[1][0], /^\d{4}-\d\d-\d\dT/);
});

await step("Nick sees an unread badge on Chat, which clears when he opens it", async () => {
  await nickPage.click("nav >> text=Narration");
  await nickPage.waitForSelector('#nav a[data-nav="chat"] .nav-badge:has-text("1")', { timeout: 8000 });
  await shot(nickPage, "cl-01-badge");
  await nickPage.click('#nav a[data-nav="chat"]');
  await nickPage.waitForSelector(".ch-msg:not(.mine) >> text=Erik");
  assert.ok(await nickPage.isVisible('.ch-text a[href="#/c/c001"]'));
  await nickPage.click("nav >> text=Characters");
  await nickPage.waitForTimeout(2200);
  assert.equal(await nickPage.locator(".nav-badge").count(), 0);
});

await step("Nick replies (multi-line, with a link); Erik's open chat picks it up", async () => {
  await nickPage.click('#nav a[data-nav="chat"]');
  await nickPage.waitForSelector("#chtext");
  await nickPage.fill("#chtext", "Sure.");
  await nickPage.press("#chtext", "Shift+Enter");
  await nickPage.type("#chtext", "Reference: https://example.com/ref.png");
  await nickPage.press("#chtext", "Enter");
  await nickPage.waitForSelector(".ch-msg.mine:not(.pending) .ch-text a[href='https://example.com/ref.png']");
  assert.equal(google.tab("Chat")[2][3], "Sure.\nReference: https://example.com/ref.png");
  await erikPage.waitForSelector(".ch-msg:not(.mine) >> text=Reference:", { timeout: 9000 });
  await shot(erikPage, "cl-02-chat");
});

await step("changes by both people are logged with links", async () => {
  await E("PUT", "/api/characters/c001", { sect: "Cryst Order", skill1: "Mirror Lance" });
  await N("PUT", "/api/characters/c001", { name: "Aniani Prime" });
  const fd = new FormData();
  fd.append("sheet", new Blob([tinyPNG()], { type: "image/png" }), "idle.png");
  fd.append("meta", JSON.stringify({ frameWidth: 4, frameHeight: 4, columns: 2, rows: 1, frameCount: 2, fps: 6, loop: true, source: { file: "x.png", width: 8, height: 4 } }));
  fd.append("name", "Aniani Prime");
  await E("POST", "/api/assets/c001/idle", fd);
  await E("DELETE", "/api/assets/c001/idle?name=Aniani%20Prime");
  await N("PUT", "/api/scenes", { stage: "1-1", phase: "pre", slots: { L1: "Aniani Prime" }, lines: [{ speaker: "Aniani Prime", text: "Hold." }], comments: "" });
  await N("PUT", "/api/scenes", { stage: "1-1", phase: "pre", slots: { L1: "Aniani Prime" }, lines: [{ speaker: "Aniani Prime", text: "Hold." }, { speaker: "", text: "…" }], comments: "", was: { stage: "1-1", phase: "pre" } });
  await N("DELETE", "/api/scenes/1-1/pre");
  const t = (await E("POST", "/api/tasks", { char: "c001", slots: ["portrait_mad", "skill1"] })).body.task;
  await E("PUT", "/api/tasks/" + t.id, { status: "review", rank: 0 });
  await E("PUT", "/api/tasks/" + t.id, { rank: 5 }); // reorder only: not logged
  await E("PUT", "/api/tasks/" + t.id, { status: "done" });
  await E("PUT", "/api/tasks/" + t.id, { archived: true });
  await N("POST", "/api/storymap", { items: [{ id: "note:a", type: "note", x: 0, y: 0, w: 100, h: 80, text: "hi" }] });
  await N("POST", "/api/storymap", { items: [{ id: "note:b", type: "note", x: 0, y: 0, w: 100, h: 80, text: "again" }] }); // folded into the first
  const log = (await N("GET", "/api/log")).body.entries.reverse();
  const sums = log.map((e) => `${e.name}|${e.area}|${e.summary}|${e.link}`);
  const want = [
    "Nick|Characters|Created Aniani (water, 5★, Cryst)|#/c/c001",
    "Erik|Characters|Edited Aniani: sect, skill 1|#/c/c001",
    "Nick|Characters|Renamed Aniani → Aniani Prime|#/c/c001",
    "Erik|Art|Uploaded Idle for Aniani Prime (2 frames, 6 fps)|#/c/c001",
    "Erik|Art|Removed Idle from Aniani Prime (to the Drive trash)|#/c/c001",
    "Nick|Narration|Wrote stage 1-1 pre-battle (1 line)|#/scene/1-1/pre",
    "Nick|Narration|Edited stage 1-1 pre-battle (2 lines)|#/scene/1-1/pre",
    "Nick|Narration|Deleted stage 1-1 pre-battle (2 lines)|#/scenes",
    `Erik|Tasks|Requested Skill 1, Portrait mad for Aniani Prime|#/tasks/card/${t.id}`,
    `Erik|Tasks|Moved Aniani Prime's request (${t.id}) to In review|#/tasks/card/${t.id}`,
    `Erik|Tasks|Moved Aniani Prime's request (${t.id}) to Completed|#/tasks/card/${t.id}`,
    `Erik|Tasks|Archived Aniani Prime's request (${t.id})|#/tasks/card/${t.id}`,
    "Nick|Storymap|Edited the Storymap (1 change)|#/map",
  ];
  assert.deepEqual(sums, want, "\n" + sums.join("\n"));
  assert.match(log[3].drive, /^https:\/\/drive\.google\.com\/file\/d\//);
  assert.deepEqual(google.tab("Log")[0], ["At", "By", "Name", "Area", "Action", "Target", "Summary", "Link", "Drive"]);
});

await step("Sitelog page: newest first, filters, links open the change", async () => {
  await nickPage.goto("http://localhost:8080/ahsvault/#/log");
  await nickPage.waitForSelector(".lg-row");
  assert.equal(await nickPage.locator(".lg-row").count(), 13);
  assert.match(await nickPage.locator(".lg-row").first().textContent(), /Storymap/);
  await shot(nickPage, "cl-03-sitelog");
  await nickPage.selectOption("#lgwho", ERIK);
  assert.equal(await nickPage.locator(".lg-row").count(), 7);
  await nickPage.click('[data-area="Art"]');
  assert.equal(await nickPage.locator(".lg-row").count(), 2);
  assert.ok(await nickPage.isVisible('.lg-row a[href^="https://drive.google.com/"]'));
  await nickPage.selectOption("#lgwho", "");
  await nickPage.click('[data-area=""]');
  await nickPage.click(".lg-row a:has-text('Renamed Aniani')");
  await nickPage.waitForSelector(".head h1:has-text('Aniani Prime')");
  await nickPage.goto("http://localhost:8080/ahsvault/#/log");
  await nickPage.waitForSelector(".lg-row");
  await nickPage.click(".lg-row a:has-text('Archived')");
  await nickPage.waitForSelector(".toast:has-text('is archived')");
});

await step("Sitelog badge: only the other person's changes, cleared by opening it", async () => {
  await nickPage.setViewportSize({ width: 1280, height: 860 });
  await nickPage.goto("http://localhost:8080/ahsvault/#/log");   // seen: everything so far
  await nickPage.waitForSelector(".lg-row");
  await nickPage.click("nav >> text=Characters");
  await N("PUT", "/api/characters/c001", { sect: "Nick's own edit" });  // Nick's own: no badge
  await nickPage.click("nav >> text=Narration");
  await nickPage.waitForTimeout(2500);
  assert.equal(await nickPage.locator('#nav a[data-nav="log"] .nav-badge').count(), 0);
  await E("PUT", "/api/characters/c001", { sect: "Erik's edit" });
  await E("POST", "/api/tasks", { char: "c001", slots: ["idle"] });
  await nickPage.click("nav >> text=Characters");
  await nickPage.waitForSelector('#nav a[data-nav="log"] .nav-badge:has-text("2")', { timeout: 8000 });
  assert.equal(await nickPage.locator('#nav a[data-nav="chat"] .nav-badge').count(), 0); // no unread chat
  await shot(nickPage, "cl-06-badges");
  await nickPage.click('#nav a[data-nav="log"]');
  await nickPage.waitForSelector(".lg-row");
  await nickPage.waitForTimeout(300);
  assert.equal(await nickPage.locator('#nav a[data-nav="log"] .nav-badge').count(), 0);
  await nickPage.click("nav >> text=Characters");
  await nickPage.waitForTimeout(2500);
  assert.equal(await nickPage.locator('#nav a[data-nav="log"] .nav-badge').count(), 0);
  // Erik doesn't get a chat badge for his own messages
  await erikPage.goto("http://localhost:8080/ahsvault/#/chat");
  await erikPage.fill("#chtext", "Pushed the new sect name.");
  await erikPage.press("#chtext", "Enter");
  await erikPage.waitForSelector(".ch-msg.mine:not(.pending) >> text=new sect name");
  await erikPage.click("nav >> text=Characters");
  await erikPage.waitForTimeout(2500);
  assert.equal(await erikPage.locator('#nav a[data-nav="chat"] .nav-badge').count(), 0);
  await nickPage.click("nav >> text=Narration");
  await nickPage.waitForSelector('#nav a[data-nav="chat"] .nav-badge:has-text("1")', { timeout: 8000 });
});

await step("a task link from the log opens that card", async () => {
  const t = (await E("POST", "/api/tasks", { char: "c001", slots: ["death"] })).body.task;
  await nickPage.goto("http://localhost:8080/ahsvault/#/log");
  await nickPage.waitForSelector(".lg-row");
  await nickPage.click(`.lg-row a[href="#/tasks/card/${t.id}"]`);
  await nickPage.waitForSelector(`#tkdlg[open]:has-text("${t.id}")`);
});

await step("phone width", async () => {
  await nickPage.setViewportSize({ width: 390, height: 844 });
  await nickPage.goto("http://localhost:8080/ahsvault/#/chat");
  await nickPage.waitForSelector(".ch-msg");
  await shot(nickPage, "cl-04-phone-chat");
  await nickPage.goto("http://localhost:8080/ahsvault/#/log");
  await nickPage.waitForSelector(".lg-row");
  await shot(nickPage, "cl-05-phone-log");
});

await step("no page errors", async () => { for (const p of pages) assert.deepEqual(p.errors, [], p.errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
