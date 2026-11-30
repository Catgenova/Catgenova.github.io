// End-to-end check of the art task board against the fake Google.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/tasks-e2e.mjs [screenshot-dir]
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
const OWNER = "owner@example.com", FRIEND = "friend@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: `${OWNER},${FRIEND}`, ALLOWED_ORIGINS: "http://localhost:8080" };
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
let failures = 0, page;
async function step(name, fn) {
  try { await fn(); console.log("ok   " + name); }
  catch (e) {
    if (page && shots) await page.screenshot({ path: path.join(shots, "FAIL-" + name.slice(0, 30).replace(/\W+/g, "-") + ".png") }).catch(() => {});
    failures++; console.log("FAIL " + name + "\n     " + String(e.stack || e).split("\n").slice(0, 5).join("\n     "));
  }
}
async function until(fn, ms = 8000) {
  const t = Date.now();
  for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 100)); }
}
// A tiny 2-frame PNG sheet (8x4), so one hero has an idle in the vault.
function tinyPNG() {
  const w = 8, h = 4, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.writeUInt32BE(0xff6633ff, y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type, data) => { const b = Buffer.alloc(8 + data.length + 4); b.writeUInt32BE(data.length, 0); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])) >>> 0, 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const st = new URL((await fetch(W + "/setup", { redirect: "manual" })).headers.get("Location")).searchParams.get("state");
await fetch(`${W}/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const tok = (await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email: FRIEND }) }) })).json()).token;
const call = async (method, p, body) => {
  const r = await fetch(W + p, { method, headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
for (const [name, element, sect] of [["Aniani", "water", "Cryst"], ["Polarus", "water", "Cryst"], ["Cleo", "fire", "Firetroupe"]]) await call("POST", "/api/characters", { name, element, sect, stars: 5 });
{
  const fd = new FormData();
  fd.append("sheet", new Blob([tinyPNG()], { type: "image/png" }), "idle.png");
  fd.append("meta", JSON.stringify({ frameWidth: 4, frameHeight: 4, columns: 2, rows: 1, frameCount: 2, fps: 6, loop: true, source: { file: "x.png", width: 8, height: 4 } }));
  await fetch(W + "/api/assets/c001/idle", { method: "POST", headers: { Authorization: "Bearer " + tok }, body: fd });
}
const tab = () => google.tab("Tasks").slice(1).filter((r) => r && r[0]);

await step("API: the Tasks tab is added to an existing Sheet on first use", async () => {
  const r = await call("GET", "/api/tasks");
  assert.equal(r.status, 200); assert.deepEqual(r.body.tasks, []);
  assert.deepEqual(google.tab("Tasks")[0].slice(0, 5), ["ID", "Character ID", "Character", "Slots", "Status"]);
});

await step("API: validation (no slots, unknown hero, bad status, archiving an open card)", async () => {
  assert.equal((await call("POST", "/api/tasks", { char: "c001", slots: [] })).status, 400);
  assert.equal((await call("POST", "/api/tasks", { char: "c001", slots: ["hat"] })).status, 400);
  assert.equal((await call("POST", "/api/tasks", { char: "c999", slots: ["idle"] })).status, 404);
  const t = (await call("POST", "/api/tasks", { char: "c003", slots: ["death"], note: "api card" })).body.task;
  assert.equal((await call("PUT", "/api/tasks/" + t.id, { status: "nope" })).status, 400);
  assert.equal((await call("PUT", "/api/tasks/" + t.id, { archived: true })).status, 409);
});

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
await ctx.addInitScript((t) => { localStorage.setItem("ahsvault.session", JSON.stringify({ token: t, email: "friend@example.com", name: "Friend" })); }, tok);
await ctx.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/status of (401|403|409)/.test(m.text())) errors.push(m.text()); });
const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, n + ".png") }); };
// The board redraws after each save, so a card can be swapped out mid-read: retry.
const boxOf = async (sel) => {
  for (let i = 0; i < 30; i++) { const b = await page.locator(sel).first().boundingBox().catch(() => null); if (b) return b; await page.waitForTimeout(50); }
  throw new Error("no box for " + sel);
};
const center = async (sel) => { const b = await boxOf(sel); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
async function dragTo(fromSel, toSel, dy = 0) {
  const a = await center(fromSel), b = await center(toSel);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(a.x + 20, a.y + 10, { steps: 4 });
  await page.mouse.move(b.x, b.y + dy, { steps: 14 });
  await page.mouse.up();
}

await step("board shows four columns with the API card in Request", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/tasks");
  await page.waitForSelector(".tk-col");
  assert.deepEqual(await page.locator(".tk-colh h2").allTextContents(), ["Request", "In process", "In review", "Completed"]);
  assert.ok(await page.isVisible("nav a.on:has-text('Tasks')"));
  assert.equal(await page.locator('.tk-list[data-status="request"] .tk-card').count(), 1);
});

await step("new request: search the hero, bubble slots (at least one), create", async () => {
  await page.click("#tknew");
  await page.fill("#tkhero", "ani");
  await page.waitForSelector('#tkopts li[data-id="c001"]');
  assert.equal(await page.locator("#tkopts li[data-id]").count(), 1);
  await page.press("#tkhero", "Enter");
  await page.waitForSelector(".tk-chosen:has-text('Aniani')");
  assert.equal(await page.isDisabled("#tkcreate"), true);
  assert.ok(await page.isVisible('.tk-bub[data-slot="idle"] i')); // idle is already in the vault
  await page.click('.tk-bub[data-slot="portrait_laugh"]');
  await page.click('.tk-bub[data-slot="skill1"]');
  assert.equal(await page.isDisabled("#tkcreate"), false);
  await page.click('.tk-bub[data-slot="skill1"]'); await page.click('.tk-bub[data-slot="skill1"]'); // off and on again
  await page.fill("#tknote", "Needs a calmer face.");
  await shot("tk-01-new");
  await page.click("#tkcreate");
  await page.waitForSelector('.tk-list[data-status="request"] .tk-card:has-text("Aniani")');
  const row = tab().find((r) => r[1] === "c001");
  assert.deepEqual([row[2], row[3], row[4], row[6], row[7]], ["Aniani", "skill1, portrait_laugh", "Request", "Needs a calmer face.", FRIEND]);
  // the new card goes on top of Request
  assert.ok((await page.locator('.tk-list[data-status="request"] .tk-card').first().textContent()).includes("Aniani"));
});

await step("drag a card to In review", async () => {
  await dragTo('.tk-card:has-text("Aniani")', '.tk-list[data-status="review"]');
  await page.waitForSelector('.tk-list[data-status="review"] .tk-card:has-text("Aniani")');
  await until(() => tab().find((r) => r[1] === "c001")[4] === "In review");
});

await step("drag within a column reorders it (rank saved)", async () => {
  // put the Cleo card in In review too, then drag Aniani above it
  await dragTo('.tk-card:has-text("Cleo")', '.tk-list[data-status="review"]', 60);
  await until(() => tab().find((r) => r[1] === "c003")[4] === "In review");
  await page.waitForTimeout(200);
  const order = async () => (await page.locator('.tk-list[data-status="review"] .tk-who b').allTextContents());
  assert.deepEqual(await order(), ["Aniani", "Cleo"]);
  await page.waitForTimeout(400);
  const cb = await boxOf('.tk-card:has-text("Cleo")');
  const a = await center('.tk-card:has-text("Aniani")');
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x, a.y + 20, { steps: 3 });
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height - 4, { steps: 12 }); await page.mouse.up();
  await page.waitForFunction(() => [...document.querySelectorAll('.tk-list[data-status="review"] .tk-who b')].map((b) => b.textContent).join() === "Cleo,Aniani");
  await until(() => { const r = tab(); return Number(r.find((x) => x[1] === "c001")[5]) > Number(r.find((x) => x[1] === "c003")[5]); });
});

await step("click opens the card: edit slots, move to Completed", async () => {
  await page.click('.tk-card:has-text("Aniani") .tk-who');
  await page.waitForSelector("#tkdlg[open] #tkstatus");
  await page.click('#tkdlg .tk-bub[data-slot="portrait_laugh"]'); // drop portrait laugh
  await page.click('#tkdlg .tk-bub[data-slot="skill1"]');   // drop skill1 -> none left
  assert.equal(await page.isDisabled("#tksave"), true);
  await page.click('#tkdlg .tk-bub[data-slot="death"]');
  await page.selectOption("#tkstatus", "done");
  await page.click("#tksave");
  await page.waitForSelector('.tk-list[data-status="done"] .tk-card:has-text("Aniani")');
  await until(() => { const r = tab().find((x) => x[1] === "c001"); return r[4] === "Completed" && r[3] === "death"; });
  await shot("tk-02-board");
});

await step("keyboard: Enter on a focused card opens it", async () => {
  await page.focus('.tk-card:has-text("Cleo")');
  await page.keyboard.press("Enter");
  await page.waitForSelector("#tkdlg[open]:has-text('Cleo')");
  await page.keyboard.press("Escape");
});

await step("archive a completed card: gone from the board, kept on the Sheet", async () => {
  await page.click('.tk-card:has-text("Aniani") [data-archive]');
  await page.waitForSelector('.tk-card:has-text("Aniani")', { state: "detached" });
  const row = tab().find((x) => x[1] === "c001");
  assert.ok(row && row[11], "archived stamp");
  await page.waitForSelector("text=1 archived (Sheet)");
  await page.reload();
  await page.waitForSelector(".tk-col");
  assert.equal(await page.locator('.tk-card:has-text("Aniani")').count(), 0);
  const all = await call("GET", "/api/tasks?archived=1");
  assert.ok(all.body.tasks.some((t) => t.char === "c001" && t.archived));
});

await step("Archive all asks first", async () => {
  await dragTo('.tk-card:has-text("Cleo")', '.tk-list[data-status="done"]');
  await until(() => tab().find((r) => r[1] === "c003")[4] === "Completed");
  await page.click("[data-archive-all]");
  await page.click("#confirm .cf-cancel");
  assert.equal(await page.locator('.tk-card:has-text("Cleo")').count(), 1);
  await page.click("[data-archive-all]");
  await page.click("#confirm button[value=ok]");
  await page.waitForSelector('.tk-card:has-text("Cleo")', { state: "detached" });
});

await step("Request art from a character page preselects the hero", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/c/c002");
  await page.click("a:has-text('Request art')");
  await page.waitForSelector("#tkdlg[open] .tk-chosen:has-text('Polarus')");
  await page.click("#tkdlg .link[aria-label=Close]");
});

await step("renaming a hero renames it on the Tasks tab", async () => {
  await call("POST", "/api/tasks", { char: "c002", slots: ["idle"] });
  await call("PUT", "/api/characters/c002", { name: "Polaris" });
  await until(() => tab().filter((r) => r[1] === "c002").every((r) => r[2] === "Polaris"));
});

await step("phone width", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:8080/ahsvault/#/tasks");
  await page.waitForSelector(".tk-card");
  await shot("tk-03-phone");
});

await step("no page errors", async () => { assert.deepEqual(errors, [], errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
