// The Bosses tab: a boss has three stages, each with its own kit and its own art (five battle animations and five
// portraits, filed under the stage's code). Fake Google; no browser.
//   node _source/ahsvault-worker/test/bosses.mjs
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com";
const KEY = "unity-export-key-0123456789abcdef";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker, BOSS_SLOTS, bossSlots } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: OWNER, ALLOWED_ORIGINS: "http://localhost:8080", UNITY_EXPORT_KEY: KEY };
const call = async (method, path, { body, token, headers = {} } = {}) => {
  const isForm = body instanceof FormData;
  const r = await worker.fetch(new Request("http://w" + path, { method, redirect: "manual",
    headers: { ...(isForm || body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: "Bearer " + token } : {}), ...headers },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) }), env);
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
};
function tinyPNG() {
  const w = 8, h = 4, raw = Buffer.alloc((w * 4 + 1) * h, 0x7f);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  const chunk = (type, data) => { const b = Buffer.alloc(8 + data.length + 4); b.writeUInt32BE(data.length, 0); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])) >>> 0, 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const sheetForm = () => {
  const fd = new FormData();
  fd.append("sheet", new Blob([tinyPNG()], { type: "image/png" }), "sheet.png");
  fd.append("meta", JSON.stringify({ frameWidth: 4, frameHeight: 4, columns: 2, rows: 1, frameCount: 2, fps: 12, loop: true, source: { file: "sheet.png", width: 8, height: 4 } }));
  return fd;
};

const st = new URL((await call("GET", "/setup")).headers.get("Location")).searchParams.get("state");
await call("GET", `/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const { token } = (await call("POST", "/api/session", { body: { credential: google.idToken({ email: OWNER, given_name: "Nick" }) } })).body;

// The ten slots asked for: idle, idle 1, skills 1 to 3, and the five portraits ("portrait" is the bust's idle sheet).
assert.deepEqual(BOSS_SLOTS, ["idle", "idle1", "skill1", "skill2", "skill3", "death", "stageup", "portrait_idle", "portrait_laugh", "portrait_mad", "portrait_talk", "portrait_react"]);

// Signed in only.
assert.equal((await call("POST", "/api/bosses", { body: {} })).status, 401);

// A boss gets the next code and three empty stages.
const made = await call("POST", "/api/bosses", { token, body: { name: "Gorath" } });
assert.equal(made.status, 201); assert.equal(made.body.boss.id, "b-001"); assert.deepEqual(made.body.boss.kits, [null, null, null]);
assert.equal((await call("POST", "/api/bosses", { token, body: {} })).body.boss.id, "b-002");
assert.equal((await call("PUT", "/api/bosses/b-001", { token, body: { name: "Gorath the Sundered" } })).body.boss.name, "Gorath the Sundered");
assert.equal((await call("PUT", "/api/bosses/b-009", { token, body: { name: "x" } })).status, 404);

// Each stage keeps its own kit.
const kit = (name) => ({ stars: 5, skills: { s1: { name, cooldown: 0, effects: [{ attr: "damage", params: { mult: 100 }, target: "enemy" }] } }, passive: { effects: [] }, positional: { effects: [] } });
assert.equal((await call("PUT", "/api/bosses/b-001/kit/1", { token, body: { kit: kit("Claw") } })).status, 200);
const k3 = await call("PUT", "/api/bosses/b-001/kit/3", { token, body: { kit: kit("Cataclysm") } });
assert.deepEqual(k3.body.boss.kits.map((k) => k && k.skills.s1.name), ["Claw", null, "Cataclysm"]);
assert.equal((await call("PUT", "/api/bosses/b-001/kit/4", { token, body: { kit: kit("x") } })).status, 400);
assert.equal((await call("PUT", "/api/bosses/b-001/kit/2", { token, body: { kit: "nope" } })).status, 400);
assert.equal((await call("PUT", "/api/bosses/b-007/kit/1", { token, body: { kit: kit("x") } })).status, 404);
// Renaming keeps the kits.
assert.deepEqual((await call("PUT", "/api/bosses/b-001", { token, body: { name: "Gorath" } })).body.boss.kits.map((k) => !!k), [true, false, true]);

// Each stage has its own art, in every slot; the same slot on another stage is another file.
for (const slot of bossSlots(2)) assert.equal((await call("POST", `/api/assets/b-001-2/${slot}`, { token, body: sheetForm() })).status, 201, slot);
assert.equal((await call("POST", "/api/assets/b-001-3/idle", { token, body: sheetForm() })).status, 201);
assert.equal((await call("POST", "/api/assets/b-001-2/idle2", { token, body: sheetForm() })).status, 400, "a hero's slot a boss doesn't have");
// Every stage has a death; only stages 1 and 2 have a stage-up (the last stage has no next one).
assert.equal(bossSlots(1).length, 12); assert.equal(bossSlots("b-001-3").length, 11);
assert.equal((await call("POST", "/api/assets/b-001-3/stageup", { token, body: sheetForm() })).status, 400, "the last stage has no stage-up");
assert.equal((await call("POST", "/api/assets/b-001-4/idle", { token, body: sheetForm() })).status, 400, "no fourth stage");
assert.equal((await call("POST", "/api/assets/b-005-1/idle", { token, body: sheetForm() })).status, 404, "no such boss");

const state = (await call("GET", "/api/state", { token })).body;
assert.deepEqual(state.bosses.map((b) => [b.id, b.name]), [["b-001", "Gorath"], ["b-002", ""]]);
const sheets = state.assets.filter((a) => a.kind === "sheet");
assert.equal(sheets.filter((a) => a.char === "b-001-2").length, 12);
assert.equal(sheets.filter((a) => a.char === "b-001-3").length, 1);
assert.match(sheets.find((a) => a.char === "b-001-2" && a.slot === "portrait_laugh").name, /^b-001-2_portrait_laugh\.png$/);

// Replacing keeps one file; removing empties the slot.
assert.equal((await call("POST", "/api/assets/b-001-3/idle", { token, body: sheetForm() })).status, 201);
assert.equal((await call("GET", "/api/state", { token })).body.assets.filter((a) => a.char === "b-001-3" && a.kind === "sheet").length, 1);
assert.equal((await call("DELETE", "/api/assets/b-001-3/idle", { token })).status, 200);
assert.equal((await call("GET", "/api/state", { token })).body.assets.filter((a) => a.char === "b-001-3").length, 0);

// The export lists bosses and their art apart from the heroes', so a game that doesn't read bosses downloads none.
const m = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
assert.equal(m.assets.filter((a) => /^b-/.test(a.char)).length, 0);
assert.equal(m.bossAssets.filter((a) => a.kind === "sheet").length, 12);
assert.deepEqual(m.bosses[0].stages.map((s) => [s.stage, s.art, s.kit && s.kit.skills.s1.name]), [[1, "b-001-1", "Claw"], [2, "b-001-2", null], [3, "b-001-3", "Cataclysm"]]);
assert.equal(JSON.stringify(m.bosses).includes("@"), false, "no emails in the export");
assert.equal(m.kits.some((k) => /^b-/.test(k.char)), false, "boss kits stay off the heroes' Kits tab");

// Clearing a kit, and deleting a boss: its row, kits and art go.
assert.deepEqual((await call("PUT", "/api/bosses/b-001/kit/1", { token, body: { kit: null } })).body.boss.kits.map((k) => !!k), [false, false, true]);
const gone = await call("DELETE", "/api/bosses/b-001", { token });
assert.equal(gone.status, 200); assert.ok(gone.body.trashed >= 10);
const after = (await call("GET", "/api/state", { token })).body;
assert.deepEqual(after.bosses.map((b) => b.id), ["b-002"]);
assert.equal(after.assets.filter((a) => /^b-001/.test(a.char)).length, 0);
// A code is never reused while a later one exists.
assert.equal((await call("POST", "/api/bosses", { token, body: {} })).body.boss.id, "b-003");

console.log("all passed");
