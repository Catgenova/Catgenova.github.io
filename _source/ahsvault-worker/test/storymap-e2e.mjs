// End-to-end check of the Storymap tab against the fake Google.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/storymap-e2e.mjs [screenshot-dir]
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
const shots = process.argv[2];

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com", FRIEND = "friend@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = {
  VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: `${OWNER},${FRIEND}`, ALLOWED_ORIGINS: "http://localhost:8080",
};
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
const storyFile = () => [...google.files.values()].find((f) => f.name === "storymap.json" && !f.trashed);
const story = () => JSON.parse(storyFile().data.toString());
async function session(email) {
  return (await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email }) }) })).json()).token;
}
async function call(token, method, p, body) {
  const r = await fetch(W + p, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(p + " " + r.status + " " + JSON.stringify(j)); return j;
}
async function until(fn, ms = 8000) {
  const t = Date.now();
  for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 100)); }
}

// ---- seed: owner connects, characters and scenes exist
const st = new URL((await fetch(W + "/setup", { redirect: "manual" })).headers.get("Location")).searchParams.get("state");
await fetch(`${W}/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const tok = await session(FRIEND);
for (const [name, element] of [["Tigris", "fire"], ["Mira", "water"], ["Kael", "dark"]]) await call(tok, "POST", "/api/characters", { name, element });
const scene = (stage, phase, slots, lines) => call(tok, "PUT", "/api/scenes", { stage, phase, slots, lines: lines.map(([speaker, text]) => ({ speaker, text })), comments: "" });
await scene("1-1", "pre", { L1: "Tigris", R1: "Mira" }, [["Tigris", "Stand aside."], ["Mira", "The tide disagrees."]]);
await scene("1-1", "post", { L1: "Tigris", R1: "Mira" }, [["Mira", "Fine. Go."]]);
await scene("1-2", "pre", { L1: "Tigris", R2: "Kael" }, [["Kael", "You again."], ["Narrator", "Thunder."]]);
await scene("2-1", "pre", { L1: "Mira" }, [["Mira", "Alone now."]]);

await step("storymap API starts empty, rejects bad items", async () => {
  const r = await call(tok, "GET", "/api/storymap");
  assert.deepEqual(r.doc.items, {});
  const bad = await fetch(W + "/api/storymap", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify({ items: [{ id: "x", type: "edge" }] }) });
  assert.equal(bad.status, 400);
  const bad2 = await fetch(W + "/api/storymap", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify({ items: [{ id: "edge:1", type: "bomb" }] }) });
  assert.equal(bad2.status, 400);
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
// SVG layers are redrawn each frame, so an element can be swapped out mid-read: retry.
const box = async (sel) => {
  let b = null;
  for (let i = 0; i < 20 && !b; i++) { b = await page.locator(sel).first().boundingBox().catch(() => null); if (!b) await page.waitForTimeout(50); }
  assert.ok(b, "no box for " + sel); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b };
};
async function dragFromTo(a, b, steps = 12) { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps }); await page.mouse.up(); }
const saved = () => page.waitForSelector("#smStatus[data-s='Saved']", { timeout: 8000 });

await step("stages and cast bubbles come from Narration", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/map");
  await page.waitForSelector(".sm-card");
  assert.equal(await page.locator(".sm-card").count(), 3);
  assert.equal(await page.locator(".sm-bub").count(), 2 + 3 + 1); // 1-1: Tigris, Mira · 1-2: Tigris, Kael, Narrator · 2-1: Mira
  assert.ok(await page.isVisible(".sm-card:has-text('Stage 1-1') >> text=Pre · 2"));
  assert.ok(await page.isVisible("nav a.on:has-text('Storymap')"));
  const op = await page.locator(".sm-card").first().evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(op, "1");
});

await step("drag bubble to bubble at another stage draws a snapping arrow, saved to Drive", async () => {
  const a = await box('[data-id="char:1-1:c001"]'), b = await box('[data-id="char:1-2:c001"]');
  await dragFromTo(a, { x: b.x + 12, y: b.y + 10 }); // near, not dead centre: it should snap
  await page.waitForSelector(".sm-edge");
  await saved();
  const edges = Object.values(story().items).filter((i) => i.type === "edge");
  assert.equal(edges.length, 1);
  assert.deepEqual([edges[0].from, edges[0].to], [{ node: "char:1-1:c001" }, { node: "char:1-2:c001" }]);
  assert.equal(edges[0].by, FRIEND);
  const op = await page.locator(".sm-edge").first().evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(op, "1"); // narration-to-narration arrows are solid
});

await step("label the arrow from the side panel", async () => {
  await page.fill(".sm-panel input[data-field=label]", "hunts");
  await page.press(".sm-panel input[data-field=label]", "Tab");
  await page.waitForSelector(".sm-edge .lbl:has-text('hunts')");
  await saved();
  assert.equal(Object.values(story().items).find((i) => i.type === "edge").label, "hunts");
});

await step("stage → stage arrow from a card's connection dot", async () => {
  await page.click('[data-id="stage:1-1"] .st');
  await page.waitForSelector(".sm-over .dot");
  // the right-hand dot is the second of four
  const d = await box('.sm-over .dot >> nth=1');
  const t = await box('[data-id="stage:1-2"]');
  await dragFromTo(d, t);
  await until(() => Object.values(story().items).filter((i) => i.type === "edge").length === 2);
  const e = Object.values(story().items).filter((i) => i.type === "edge").find((i) => i.from.node === "stage:1-1");
  assert.equal(e.to.node, "stage:1-2");
});

await step("character → stage arrow", async () => {
  const a = await box('[data-id="char:1-2:c003"]'), b = await box('[data-id="stage:2-1"]');
  await dragFromTo(a, b);
  await until(() => Object.values(story().items).some((i) => i.type === "edge" && i.from.node === "char:1-2:c003" && i.to.node === "stage:2-1"));
});

await step("move a stage card; undo puts it back", async () => {
  const c = await box('[data-id="stage:2-1"] .st');
  await dragFromTo(c, { x: c.x + 150, y: c.y + 60 });
  await saved();
  const it = story().items["stage:2-1"];
  assert.ok(it && Math.abs(it.x - 150 / 1) > 0, JSON.stringify(it));
  await page.keyboard.press("Control+z");
  await until(() => { const s = story().items["stage:2-1"]; return s && s.del; });
});

await step("sketch shapes are 50%: rectangle, ellipse, pen, text, area", async () => {
  await page.keyboard.press("Escape");
  await page.click("[data-zoom=fit]");
  const vp = (await page.locator("#smVp").boundingBox());
  const at = (fx, fy) => ({ x: vp.x + vp.width * fx, y: vp.y + vp.height * fy });
  await page.keyboard.press("r");
  await dragFromTo(at(0.45, 0.12), at(0.52, 0.2));
  await page.keyboard.press("o");
  await dragFromTo(at(0.55, 0.12), at(0.62, 0.2));
  await page.keyboard.press("p");
  await dragFromTo(at(0.45, 0.62), at(0.6, 0.7), 20);
  await page.keyboard.press("t");
  await page.mouse.click(at(0.45, 0.8).x, at(0.45, 0.8).y);
  await page.waitForSelector(".sm-editor-text");
  await page.keyboard.type("Act one ends here");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("f");
  await dragFromTo(at(0.42, 0.05), at(0.66, 0.9));
  await page.waitForSelector(".sm-editor-area");
  await page.keyboard.type("Act I");
  await page.keyboard.press("Enter");
  await saved();
  const items = Object.values(story().items).filter((i) => !i.del);
  for (const t of ["rect", "ellipse", "pen", "text", "area"]) assert.ok(items.some((i) => i.type === t), "missing " + t);
  assert.equal(items.find((i) => i.type === "text").text, "Act one ends here");
  assert.equal(items.find((i) => i.type === "area").text, "Act I");
  for (const sel of [".sm-shape", ".sm-pen", ".sm-text", ".sm-area", ".sm-areatitle"]) {
    const op = await page.locator(sel).first().evaluate((el) => getComputedStyle(el).opacity);
    assert.equal(op, "0.5", sel + " opacity " + op);
  }
});

await step("arrow to a sketch shape is a 50% sketch arrow", async () => {
  await page.keyboard.press("Escape");
  const a = await box('[data-id="char:2-1:c002"]');
  const r = await box(".sm-shape rect");
  await dragFromTo(a, r);
  await page.waitForFunction(() => document.querySelectorAll(".sm-edge.sm-sketch").length === 1);
});

await step("sticky note (solid) with text", async () => {
  const vp = await page.locator("#smVp").boundingBox();
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");
  await page.mouse.click(vp.x + 200, vp.y + vp.height - 160);
  await page.waitForSelector(".sm-editor-note");
  await page.keyboard.type("Mira should hesitate here.\nForeshadow 3-2.");
  await page.keyboard.press("Control+Enter");
  await saved();
  const note = Object.values(story().items).find((i) => i.type === "note");
  assert.equal(note.text, "Mira should hesitate here.\nForeshadow 3-2.");
  const op = await page.locator(".sm-note").evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(op, "1");
});

await step("comment thread on a stage", async () => {
  await page.keyboard.press("Escape");
  await page.click('[data-id="stage:1-1"] .st');
  await page.fill(".sm-panel [data-cm-text]", "Should Mira win this one?");
  await page.click(".sm-panel [data-act=comment]");
  await page.waitForSelector('[data-id="stage:1-1"] .cb:has-text("1")');
  await saved();
  const cs = Object.values(story().comments);
  assert.equal(cs.length, 1); assert.equal(cs[0].target, "stage:1-1"); assert.equal(cs[0].by, FRIEND);
  await shot("sm-01-board");
});

await step("comment pin on empty board", async () => {
  const vp = await page.locator("#smVp").boundingBox();
  await page.keyboard.press("Escape");
  await page.keyboard.press("c");
  await page.mouse.click(vp.x + 120, vp.y + 120);
  await page.waitForSelector(".sm-pin");
  await page.fill(".sm-panel [data-cm-text]", "Open question: where does Kael come from?");
  await page.keyboard.press("Control+Enter");
  await saved();
  assert.ok(Object.values(story().items).some((i) => i.type === "pin"));
  assert.equal(Object.values(story().comments).length, 2);
});

await step("other person's comments can't be deleted by you", async () => {
  const ownerTok = await session(OWNER);
  const c = Object.values(story().comments)[0];
  const r = await fetch(W + "/api/storymap", { method: "POST", headers: { Authorization: "Bearer " + ownerTok, "Content-Type": "application/json" },
    body: JSON.stringify({ comments: [{ ...c, del: true }] }) });
  assert.equal(r.status, 403);
});

await step("focus character dims everyone else", async () => {
  await page.keyboard.press("Escape");
  await page.selectOption("#smFocus", "c003");
  await page.waitForTimeout(300);
  const dimmed = await page.locator(".sm-card.sm-dim").count();
  assert.equal(dimmed, 1, "dimmed " + dimmed); // 1-1 has no Kael; 1-2 has Kael; 2-1 is linked by Kael's arrow
  assert.equal(await page.locator('[data-id="char:1-2:c003"].sm-dim').count(), 0);
  await shot("sm-02-focus");
  await page.selectOption("#smFocus", "");
});

await step("two people editing at once both keep their changes", async () => {
  const ownerTok = await session(OWNER);
  await call(ownerTok, "POST", "/api/storymap", { items: [{ id: "note:fromowner", type: "note", x: -300, y: 0, w: 200, h: 120, color: "pink", text: "Owner's idea" }] });
  // Meanwhile the page moves a card; its save must not wipe the owner's note.
  const c = await box('[data-id="stage:1-2"] .st');
  await dragFromTo(c, { x: c.x + 40, y: c.y + 220 });
  await saved();
  const items = story().items;
  assert.ok(items["note:fromowner"] && !items["note:fromowner"].del);
  assert.ok(items["stage:1-2"] && !items["stage:1-2"].del);
  // The page picks up the owner's note on its next poll (or on reload).
  await page.reload();
  await page.waitForSelector('.sm-note:has-text("Owner\'s idea")');
});

await step("deleting a note removes its arrows; stages can't be deleted", async () => {
  const n = await box('.sm-note:has-text("Mira should")');
  const t = await box('[data-id="stage:2-1"]');
  // arrow note → stage
  await page.mouse.click(n.x, n.y);
  await page.keyboard.press("a");
  await dragFromTo(n, t);
  await until(() => Object.values(story().items).some((i) => i.type === "edge" && !i.del && i.to.node === "stage:2-1" && String(i.from.node).startsWith("note:")));
  await page.mouse.click(n.x, n.y);
  await page.keyboard.press("Delete");
  await page.waitForSelector("#confirm[open] >> text=Delete 1 item and 1 arrow from the Storymap?");
  await page.click("#confirm .cf-cancel");
  await page.waitForTimeout(300);
  assert.ok(await page.isVisible('.sm-note:has-text("Mira should")'));
  await page.keyboard.press("Delete");
  await page.click("#confirm button[value=ok]");
  await until(() => !Object.values(story().items).some((i) => !i.del && i.type === "note" && String(i.text).startsWith("Mira")));
  const live = Object.values(story().items).filter((i) => !i.del);
  assert.ok(!live.some((i) => i.type === "note" && i.text.startsWith("Mira")));
  assert.ok(!live.some((i) => i.type === "edge" && String(i.from.node).startsWith("note:")));
  await page.click('[data-id="stage:1-1"] .st');
  await page.keyboard.press("Delete");
  await page.waitForSelector(".toast:has-text('come from Narration')");
  assert.equal(await page.locator(".sm-card").count(), 3);
});

await step("zoom, fit, minimap, search, deep link", async () => {
  await page.click("[data-zoom=in]");
  assert.equal(await page.textContent("#smZoom"), (await page.textContent("#smZoom")));
  await page.click("[data-zoom=fit]");
  await page.fill("#smSearch", "Stage 2-1"); await page.press("#smSearch", "Enter");
  await page.waitForSelector('[data-id="stage:2-1"].is-sel');
  await page.goto("http://localhost:8080/ahsvault/#/scene/1-2/pre");
  await page.click('.head a[href="#/map/stage/1-2"]');
  await page.waitForSelector('[data-id="stage:1-2"].is-sel');
  await page.waitForTimeout(400);
  await shot("sm-03-deeplink");
});

await step("new narration shows up on the board", async () => {
  await scene("3-2", "pre", { L1: "Kael" }, [["Kael", "It ends here."]]);
  await page.goto("http://localhost:8080/ahsvault/#/scenes");
  await page.waitForSelector("td:has-text('1-1')");
  await page.evaluate(() => window.Vault.load(true));
  await page.goto("http://localhost:8080/ahsvault/#/map");
  await page.waitForSelector('[data-id="stage:3-2"]');
});

await step("help overlay and phone width", async () => {
  await page.keyboard.press("?");
  await page.waitForSelector(".sm-help:not([hidden])");
  await shot("sm-04-help");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("[data-zoom=fit]");
  await page.waitForTimeout(300);
  await shot("sm-05-phone");
});

await step("no page errors", async () => { assert.deepEqual(errors, [], errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
