// Load ahsummoners in headless Chromium and dump every hero's element,
// rarity, sect and sprite strips.
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.env.AHS_REPO || "/home/user/ahsummoners";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/json" };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" });
  res.end(fs.readFileSync(f));
}).listen(8099);
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.route("**/sw.js", (r) => r.fulfill({ body: "", contentType: "text/javascript" }));
  await p.goto("http://localhost:8099/index.html", { waitUntil: "load" });
  await p.waitForFunction(() => typeof HEROES === "object" && Object.keys(HEROES).length > 10, null, { timeout: 20000 });
  const heroes = await p.evaluate(() => Object.values(HEROES).map((h) => {
    const s = (typeof RACES !== "undefined" && RACES.sectOf) ? RACES.sectOf(h.id) : null;
    const strips = (h.sprite && h.sprite.strips) || {};
    return {
      id: h.id, name: h.name, title: h.title || "", element: h.element || "", rarity: h.rarity || null,
      sect: s ? s.name : "", sectId: s ? s.id : "", faceLeft: !!(h.sprite && h.sprite.faceLeft),
      enemyOnly: !!h.enemyOnly, isBoss: !!(h.isBoss || h.boss), playable: h.playable,
      strips: Object.fromEntries(Object.entries(strips).map(([k, v]) => [k, { src: v.src, frames: v.frames, fps: v.fps, loop: v.loop, rows: v.rows, cols: v.cols, frameW: v.frameW, frameH: v.frameH }])),
      abilities: (h.abilities || []).map((a) => ({ name: a.name, description: a.description })),
      passive: h.passive ? { name: h.passive.name, description: h.passive.description } : null,
      positional: h.positional ? { name: h.positional.name, description: h.positional.description } : null,
    };
  }));
  fs.writeFileSync(process.argv[2], JSON.stringify(heroes, null, 1));
  console.log("heroes:", heroes.length, "errors:", errs.slice(0, 3));
  await b.close(); srv.close();
})();
