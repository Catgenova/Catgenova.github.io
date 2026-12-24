// End-to-end check of the Finances tab against the fake Google: the tally, the owner-only gate, the expenses' API, the page.
//   NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/finances-e2e.mjs "" [screenshot-dir]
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
const shots = process.argv[3] || process.argv[2];
const { charges, nextCharge } = require(path.join(site, "finances.js"));

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com", FRIEND = "friend@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: `${OWNER},${FRIEND}`, ALLOWED_ORIGINS: "http://localhost:8080",
  AHS_MODERATION_KEY: "k", AHS_MODERATION_URL: "http://localhost:8788" };
const today = new Date(), iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// The game's side: two purchases this month (one a test, one with no price) and one priced.
const gameServer = http.createServer((req, res) => {
  const ok = req.headers["x-moderation-key"] === "k" && req.url === "/purchases";
  res.writeHead(ok ? 200 : 404, { "Content-Type": "application/json" });
  res.end(JSON.stringify(ok ? { purchases: [
    { at: today.toISOString(), product: "diamonds_500", diamonds: 500, test: false, price_micros: 4990000, currency: "USD" },
    { at: today.toISOString(), product: "diamonds_1200", diamonds: 1200, test: true, price_micros: 9990000, currency: "USD" },
    { at: today.toISOString(), product: "diamonds_500", diamonds: 500, test: false, price_micros: null, currency: null }],
    limited: [{ id: "beginner", taken: 4, players: 4 }, { id: "lightdark1", taken: 7, players: 3 }], players: 9 } : { error: "no" }));
}).listen(8788);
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

await step("tally: a one-time expense counts from its date; a subscription on its day each month", async () => {
  const once = { id: "a", repeat: "once", name: "Logo", amount: 120, date: "2026-03-10" };
  assert.deepEqual(charges([once], "2026-03-09"), []);
  assert.equal(charges([once], "2026-03-10").length, 1);
  const sub = { id: "b", repeat: "monthly", name: "Server", amount: 20, date: "2026-01-15", day: 5 };
  // First charged from the 15th: January's 5th is before it, so the first charge is February's.
  assert.deepEqual(charges([sub], "2026-04-04").map((c) => c.date), ["2026-02-05", "2026-03-05"]);
  assert.deepEqual(charges([sub], "2026-04-05").map((c) => c.date), ["2026-02-05", "2026-03-05", "2026-04-05"]);
  assert.deepEqual(charges([{ ...sub, end: "2026-03-05" }], "2026-12-31").map((c) => c.date), ["2026-02-05", "2026-03-05"]);
  assert.equal(nextCharge(sub, "2026-04-05"), "2026-05-05");
  assert.equal(nextCharge({ ...sub, end: "2026-04-30" }, "2026-04-05"), "");
});

await step("tally: the 31st falls on a short month's last day, and years roll over", async () => {
  const sub = { id: "c", repeat: "monthly", name: "Tool", amount: 9.99, date: "2027-12-31", day: 31 };
  assert.deepEqual(charges([sub], "2028-04-30").map((c) => c.date), ["2027-12-31", "2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]);
  assert.equal(nextCharge(sub, "2028-01-31"), "2028-02-29");
});

const st = new URL((await fetch(W + "/setup", { redirect: "manual" })).headers.get("Location")).searchParams.get("state");
await fetch(`${W}/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const token = async (email) => (await (await fetch(W + "/api/session", { method: "POST", body: JSON.stringify({ credential: google.idToken({ email }) }) })).json()).token;
const owner = await token(OWNER), friend = await token(FRIEND);
const call = async (tok, method, p, body) => {
  const r = await fetch(W + p, { method, headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: body && method !== "GET" ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
const tab = () => google.tab("Finances").slice(1).filter((r) => r && r[0]);

await step("API: only the owner (and FINANCE_EMAILS) may open it", async () => {
  for (const [m, p] of [["GET", "/api/finances"], ["POST", "/api/finances"], ["GET", "/api/finances/income"], ["DELETE", "/api/finances/x0001"]]) assert.equal((await call(friend, m, p, {})).status, 403, m + " " + p);
  assert.equal((await call(owner, "GET", "/api/finances")).status, 200);
  env.FINANCE_EMAILS = FRIEND;
  assert.equal((await call(friend, "GET", "/api/finances")).status, 200);
  delete env.FINANCE_EMAILS;
});

await step("API: validation, then add, edit and remove; the Sheet keeps the removed row", async () => {
  const good = { repeat: "monthly", name: "Fly.io", amount: 12.5, category: "Servers", date: "2026-10-03", day: 3, note: "game server" };
  for (const bad of [{ name: "" }, { amount: 0 }, { amount: -4 }, { date: "soon" }, { day: 0 }, { day: 32 }, { end: "2026-01-01" }])
    assert.equal((await call(owner, "POST", "/api/finances", { ...good, ...bad })).status, 400, JSON.stringify(bad));
  const a = (await call(owner, "POST", "/api/finances", good)).body.expense;
  assert.equal(a.id, "x0001"); assert.equal(a.day, 3); assert.equal(a.createdBy, OWNER);
  const b = (await call(owner, "POST", "/api/finances", { repeat: "once", name: "Title art", amount: 300.129, date: "2026-11-20", day: 9, end: "2027-01-01" })).body.expense;
  assert.equal(b.amount, 300.13); assert.equal(b.day, 0); assert.equal(b.end, "");
  const c = (await call(owner, "PUT", "/api/finances/" + a.id, { amount: 15, end: "2027-06-03" })).body.expense;
  assert.equal(c.amount, 15); assert.equal(c.name, "Fly.io"); assert.equal(c.end, "2027-06-03");
  assert.equal((await call(owner, "PUT", "/api/finances/x0099", { amount: 1 })).status, 404);
  assert.equal((await call(owner, "DELETE", "/api/finances/" + b.id)).status, 200);
  assert.deepEqual((await call(owner, "GET", "/api/finances")).body.expenses.map((e) => e.id), ["x0001"]);
  assert.equal(tab().length, 2); assert.ok(tab()[1][13], "stamped Deleted");
  assert.equal((await call(owner, "DELETE", "/api/finances/" + b.id)).status, 404);
  assert.equal(google.tab("Log") ? google.tab("Log").slice(1).filter((r) => r && /financ|Fly\.io/i.test(r.join(" "))).length : 0, 0, "nothing in the team's Sitelog");
});

await step("API: a tab left without its header row is put right, and the expense in row 1 is kept", async () => {
  const sheet = google.tab("Finances"), was = sheet.map((r) => [...r]);
  sheet.splice(0, 1); // as when the tab's making was cut short: the first expense is in row 1
  const got = (await call(owner, "GET", "/api/finances")).body.expenses;
  assert.deepEqual(got.map((e) => e.id), ["x0001"]);
  assert.equal(google.tab("Finances")[0][0], "ID");
  assert.equal(google.tab("Finances").filter((r) => r && r[0]).length, was.length);
  const c = (await call(owner, "PUT", "/api/finances/x0001", { note: "still editable" })).body.expense;
  assert.equal(c.note, "still editable");
  assert.equal(google.tab("Finances")[1][8], "still editable", "the edit lands on its own row");
});

await step("API: income is the game's purchases; an unreachable game is said, not thrown", async () => {
  const r = await call(owner, "GET", "/api/finances/income");
  assert.equal(r.status, 200); assert.equal(r.body.purchases.length, 3);
  env.AHS_MODERATION_URL = "http://localhost:8788/nowhere";
  const down = await call(owner, "GET", "/api/finances/income");
  assert.equal(down.status, 200); assert.deepEqual(down.body.purchases, []); assert.ok(down.body.error);
  env.AHS_MODERATION_URL = "http://localhost:8788";
});

const browser = await chromium.launch();
const open = async (tok, email) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(([t, e]) => { localStorage.setItem("ahsvault.session", JSON.stringify({ token: t, email: e, name: "Tester" })); }, [tok, email]);
  await ctx.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/status of (401|403|409|400)/.test(m.text())) errors.push(m.text()); });
  return p;
};
const errors = [];
page = await open(owner, OWNER);

await step("page: the tiles, the subscription from the API, and this month's income without the test purchase", async () => {
  await page.goto("http://localhost:8080/ahsvault/#/finances");
  await page.waitForSelector(".fi-tile");
  assert.ok(await page.isVisible("nav a.on:has-text('Finances')"));
  await page.waitForSelector("text=diamonds_1200");
  assert.equal((await page.locator(".fi-tile b").first().textContent()).trim(), "$4.99");
  assert.match(await page.locator(".fi-exp").first().textContent(), /Fly\.io[\s\S]*\$15\.00/);
  assert.match(await page.textContent(".fi"), /1 purchase has no price recorded/);
});

await step("page: each package's price and sales: the free ones by takes, the cash ones by purchases", async () => {
  const row = async (name) => (await page.locator(".fi-packs tr", { hasText: name }).innerText()).replace(/\s+/g, " ");
  assert.match(await row("Beginner Pack"), /1 a player.*1,000 energy.*Free 4 4 of 9 players/);
  assert.match(await row("Light & Dark I 3"), /Free 7 3 of 9 players/);
  assert.match(await row("Advanced Pack"), /Free 0 0 of 9 players/);
  assert.match(await row("Pouch of Diamonds"), /500 diamonds \$4\.99 2 \$4\.99/, "two sold, one with no price recorded");
  assert.match(await row("Purse of Diamonds"), /\$9\.99 0 \+ 1 test \$0\.00/, "a test purchase shows the price and sells nothing");
  assert.match(await row("Hoard of Diamonds"), /not set 0 \$0\.00/);
});

await step("page: add a one-time expense today and a subscription; the sums move", async () => {
  await page.click('[data-act="new"]');
  await page.fill("#finame", "Composer"); await page.fill("#fiamount", "250"); await page.fill("#ficat", "Music");
  assert.ok(await page.locator("#fiday").isHidden(), "no day of the month for a one-time expense");
  await page.click('[data-act="save"]');
  await page.waitForSelector(".fi-exp >> text=Composer");
  await page.click('[data-act="new"]');
  await page.check('input[name="firepeat"][value="monthly"]');
  const first = new Date(today.getFullYear(), today.getMonth() - 2, 1);
  await page.fill("#finame", "PixelLab"); await page.fill("#fiamount", "24"); await page.fill("#ficat", "Art"); await page.fill("#fidate", iso(first));
  await page.locator("#fidate").dispatchEvent("change");
  assert.equal(await page.inputValue("#fiday"), "1", "the day of the month follows the first date");
  await page.click('[data-act="save"]');
  await page.waitForSelector(".fi-exp >> text=PixelLab");
  const row = await page.locator(".fi-exp tr", { hasText: "PixelLab" }).textContent();
  assert.match(row, /\$72\.00/, "three charges tallied: " + row);
  // This month: the composer (250) and PixelLab's charge on the 1st (24); Fly.io's from the 3rd on.
  const out = 250 + 24 + (today.getDate() >= 3 ? 15 : 0);
  assert.equal((await page.locator(".fi-tile b").nth(1).textContent()).trim(), "$" + out.toFixed(2));
  assert.equal(tab().length, 4);
  if (shots) await page.screenshot({ path: path.join(shots, "finances.png"), fullPage: true });
});

await step("page: edit to end a subscription, and remove an expense", async () => {
  await page.locator(".fi-exp tr", { hasText: "PixelLab" }).locator('[data-act="edit"]').click();
  await page.fill("#fiend", iso(new Date(today.getFullYear(), today.getMonth() - 1, 15)));
  await page.click('[data-act="save"]');
  await page.waitForSelector(".fi-ended >> text=PixelLab");
  assert.match(await page.locator(".fi-exp tr", { hasText: "PixelLab" }).textContent(), /ended[\s\S]*\$48\.00/);
  await page.locator(".fi-exp tr", { hasText: "Composer" }).locator('[data-act="remove"]').click();
  await page.locator("#confirm button", { hasText: "Remove" }).click();
  await page.waitForFunction(() => !document.querySelector(".fi").textContent.includes("Composer"));
  if (shots) await page.screenshot({ path: path.join(shots, "finances-after.png"), fullPage: true });
});

await step("page: someone else on the team is told it is the owner's", async () => {
  const other = await open(friend, FRIEND);
  await other.goto("http://localhost:8080/ahsvault/#/finances");
  await other.waitForSelector("text=Finances are the owner's only.");
  await other.context().close();
});

await step("no page errors", async () => { assert.deepEqual(errors, [], errors.join("\n")); });

await browser.close();
workerServer.close(); pageServer.close(); gameServer.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
