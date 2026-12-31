// The read-only Unity export: off without a key, refuses a wrong key, and with
// the right one returns the manifest and file bytes. Fake Google; no browser.
//   node _source/ahsvault-worker/test/export.mjs
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com";
const KEY = "unity-export-key-0123456789abcdef";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: OWNER, ALLOWED_ORIGINS: "http://localhost:8080" };
const call = async (method, path, { body, token, headers = {}, raw } = {}) => {
  const isForm = body instanceof FormData;
  const r = await worker.fetch(new Request("http://w" + path, { method, redirect: "manual",
    headers: { ...(isForm || body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: "Bearer " + token } : {}), ...headers },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) }), env);
  return { status: r.status, headers: r.headers, body: raw ? Buffer.from(await r.arrayBuffer()) : await r.json().catch(() => null) };
};
function tinyPNG() {
  const w = 4, h = 4, raw = Buffer.alloc((w * 4 + 1) * h, 0x7f);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  const chunk = (type, data) => { const b = Buffer.alloc(8 + data.length + 4); b.writeUInt32BE(data.length, 0); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])) >>> 0, 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const st = new URL((await call("GET", "/setup")).headers.get("Location")).searchParams.get("state");
await call("GET", `/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const { token } = (await call("POST", "/api/session", { body: { credential: google.idToken({ email: OWNER, given_name: "Nick" }) } })).body;
await call("POST", "/api/characters", { token, body: { name: "Aniani", element: "water", class: "frontline tank", stars: 5, sect: "Cryst" } });
const png = tinyPNG();
const fd = new FormData();
fd.append("image", new Blob([png], { type: "image/png" }), "icon.png"); fd.append("name", "Aniani");
assert.equal((await call("POST", "/api/assets/c001/icon_s1", { token, body: fd })).status, 201);
const kit = { stars: 5, skills: { s1: { name: "Shard", cooldown: 0, effects: [{ attr: "damage", params: { mult: 100 }, target: "enemy" }] } },
  passive: { effects: [] }, positional: { role: "front-tank", position: "front", name: "Front Row Tank", effects: [] } };
assert.equal((await call("PUT", "/api/kits/c001", { token, body: { kit, power: 90, powerMax: 180, rubric: "test" } })).status, 200);

// Off until the secret is set.
assert.equal((await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).status, 404);
env.UNITY_EXPORT_KEY = KEY;
assert.equal((await call("GET", "/export/manifest")).status, 401);
assert.equal((await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY + "x" } })).status, 401);
// A session token is not an export key, and the export can't write.
assert.equal((await call("GET", "/export/manifest", { token })).status, 401);
assert.equal((await call("PUT", "/export/manifest", { headers: { "X-Export-Key": KEY } })).status, 404);

const m = await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } });
assert.equal(m.status, 200);
assert.equal(m.body.format, "ahsvault-export"); assert.equal(m.body.version, 1);
assert.deepEqual(m.body.characters.map((c) => [c.id, c.name, c.element, c.class, c.stars, c.sect]), [["c001", "Aniani", "water", "frontline tank", 5, "Cryst"]]);
assert.equal(m.body.kits[0].char, "c001"); assert.equal(m.body.kits[0].kit.skills.s1.name, "Shard"); assert.equal(m.body.kits[0].powerMax, 180);
const icon = m.body.assets.find((a) => a.slot === "icon_s1");
assert.equal(icon.kind, "icon"); assert.equal(icon.char, "c001"); assert.match(icon.name, /^c001_aniani_icon_s1\.png$/);
assert.ok(Array.isArray(m.body.scenes) && Array.isArray(m.body.lines));

// Only approved scenes, and their lines, go to the game.
const scene = (stage, status) => call("PUT", "/api/scenes", { token, body: { stage, phase: "pre", status, slots: { L1: "Aniani" }, lines: [{ speaker: "Aniani", text: "Line of " + stage }] } });
assert.equal((await scene("1-1", "approved")).status, 200);
assert.equal((await scene("1-2", "ready")).status, 200);
assert.equal((await scene("1-3", undefined)).status, 200); // no status: a draft
assert.equal((await scene("1-4", "published")).status, 200); // not a status: a draft
const m2 = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
assert.deepEqual(m2.scenes.map((s) => [s.stage, s.status]), [["1-1", "approved"]]);
assert.deepEqual(m2.lines.map((l) => l.text), ["Line of 1-1"]);
const all = (await call("GET", "/api/state", { token })).body;
assert.deepEqual(all.scenes.map((s) => [s.stage, s.status]), [["1-1", "approved"], ["1-2", "ready"], ["1-3", "draft"], ["1-4", "draft"]]);

// A second cast, a listener reaction and alternate endings coexist with the old stage.
const cue = (phase, status = "approved") => call("PUT", "/api/scenes", { token, body: {
  stage: "1-1", phase, status, slots: { L1: "MC", R1: "Aniani" },
  lines: [{ speaker: "MC", text: phase, emoter: "Aniani", emote: "react" }]
} });
for (const phase of ["turn-1","before-enemy-c158-s2-1","after-player-mc-s3-2","win","loss"])
  assert.equal((await cue(phase)).status, 200);
assert.equal((await cue("turn-0")).status, 400);
assert.equal((await cue("after-player-mc-s3-2")).status, 409);
assert.equal((await cue("turn-7","draft")).status, 200);
const played = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
assert.equal(played.scenes.length, 6);
assert.equal(played.lines.length, 6);
assert.ok(played.lines.some(l => l.phase === "after-player-mc-s3-2" && l.emoter === "Aniani" && l.emote === "react"));
assert.ok(!played.lines.some(l => l.phase === "turn-7"));
assert.equal((await call("DELETE", "/api/scenes/1-1/win", {token})).status, 200);
assert.equal((await call("GET", "/api/state", {token})).body.scenes.filter(s=>s.phase==="win").length,0);

const wave = {title:"Test",battle:true,allies:["c001"],enemies:["c001","c001"],mc:true,continueOnLoss:true,allyLevel:12,enemyLevel:3};
const act = (stage, phase, config, status="approved") => call("PUT","/api/scenes",{token,body:{
  stage,phase,wave:config,status,slots:{L1:"MC"},lines:[{speaker:"MC",text:stage}]
}});
assert.equal((await act("a1.1.2.10000","pre",wave)).status,200);
assert.equal((await act("a1.1.2.9","pre",{title:"Before",battle:false})).status,200);
assert.equal((await act("a1.1.2.10000","turn-1")).status,200);
assert.equal((await act("a1.1.2.10","pre",wave,"draft")).status,200);
assert.equal((await act("a1.1.2.10","turn-1")).status,200);
assert.equal((await act("a1.1.2.0","pre",wave)).status,400);
assert.equal((await act("a1.1.2.11","pre",{...wave, enemies:[]})).status,400);
assert.equal((await act("a1.1.2.11","pre",{...wave, allies:["bad"]})).status,400);
const story = (await call("GET","/export/manifest",{headers:{"X-Export-Key":KEY}})).body;
const steps = story.scenes.filter(s=>s.stage.startsWith("a"));
assert.deepEqual(steps.map(s=>s.stage),["a1.1.2.9","a1.1.2.10000","a1.1.2.10000"]);
assert.deepEqual(steps[1].wave,wave);
assert.ok(!story.lines.some(l=>l.stage==="a1.1.2.10"));

const f = await call("GET", "/export/files/" + icon.id, { headers: { "X-Export-Key": KEY }, raw: true });
assert.equal(f.status, 200); assert.equal(f.headers.get("Content-Type"), "image/png"); assert.ok(f.body.equals(png));
assert.equal((await call("GET", "/export/files/" + icon.id, { headers: { "X-Export-Key": "nope-nope-nope-nope-nope-nope" }, raw: true })).status, 401);

// Sects: the Unity sync sends the effect catalog (with the export key only); the vault edits a sect's tiers from
// it; the export carries the edit, without who made it.
const catalog = { effects: [{ id: "def", text: "+{a}% DEF", a: 10, b: 0, stat: true }, { id: "chisel", text: "ignore {a}% DEF", a: 20, b: 0 }],
  defaults: [{ key: "cryst", tiers: [{ count: 2, name: "Cold Iron Court", effect: "def", a: 10, b: 0 }] }] };
assert.equal((await call("PUT", "/export/sect-catalog", { body: catalog })).status, 401);
assert.equal((await call("PUT", "/export/sect-catalog", { body: catalog, headers: { "X-Export-Key": KEY } })).status, 200);
const sl = (await call("GET", "/api/sects", { token })).body;
assert.equal(sl.catalog.effects.length, 2); assert.deepEqual(sl.sects, []);
assert.equal((await call("PUT", "/api/sects/cryst", { token, body: { name: "Cryst", tiers: [{ count: 2, effect: "nope" }] } })).status, 400);
assert.equal((await call("PUT", "/api/sects/cryst", { token, body: { name: "123", tiers: [] } })).status, 400); // a name needs letters (other letters rename: sects-e2e)
const saved = await call("PUT", "/api/sects/cryst", { token, body: { name: "Cryst", theme: "Cold iron", lore: "Old", color: "#88ccff",
  tiers: [{ count: 3, name: "Chisel", effect: "chisel", a: 25 }, { count: 2, name: "Iron", effect: "def", a: "12.5" }] } });
assert.equal(saved.status, 200);
assert.deepEqual(saved.body.sect.tiers.map((t) => [t.count, t.effect, t.a]), [[2, "def", 12.5], [3, "chisel", 25]]);
const m3 = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
assert.deepEqual(m3.sects.map((x) => [x.key, x.name, x.theme, x.lore, x.color, x.tiers.length]), [["cryst", "Cryst", "Cold iron", "Old", "#88ccff", 2]]);
assert.equal(m3.sects[0].updatedBy, undefined, "no emails in the export");

// Skill effect recipes (the Fx tab): saved per hero by skill slot, apart from the kit; the export carries them
// without who saved them.
assert.equal((await call("GET", "/api/fx", { token })).body.fx.length, 0);
assert.equal((await call("PUT", "/api/fx/c001", { token, body: { fx: [] } })).status, 400);
assert.equal((await call("PUT", "/api/fx/c001", { token, body: { fx: { s9: { delivery: "melee" } } } })).status, 400, "unknown slot");
assert.equal((await call("PUT", "/api/fx/c999", { token, body: { fx: { s1: { delivery: "melee" } } } })).status, 404);
assert.equal((await call("PUT", "/api/fx/c001", { body: { fx: { s1: { delivery: "melee" } } } })).status, 401, "needs a session");
const fxSaved = await call("PUT", "/api/fx/c001", { token, body: { fx: { s1: { delivery: "projectile", projectile: { shape: "shard", color: "#9fdcff" } }, s2: {} } } });
assert.equal(fxSaved.status, 200); assert.deepEqual(Object.keys(fxSaved.body.fx.fx), ["s1"], "an empty recipe isn't kept");
assert.equal((await call("PUT", "/api/fx/c001", { token, body: { fx: { s1: { delivery: "melee" }, s3: { impact: { shape: "slam" } } } } })).status, 200, "saved again: the same row");
assert.deepEqual((await call("GET", "/api/fx", { token })).body.fx.map((x) => [x.char, x.fx.s1.delivery, x.fx.s3.impact.shape]), [["c001", "melee", "slam"]]);
const mFx = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
assert.deepEqual(mFx.fx.map((x) => [x.char, x.fx.s1.delivery]), [["c001", "melee"]]);
assert.equal(mFx.fx[0].updatedBy, undefined, "no emails in the export");
assert.equal(mFx.kits[0].kit.skills.s1.fx, undefined, "the kit is untouched");

// Deleting a hero: the name must match; its Characters and Kits rows go, the next hero's stay put.
await call("POST", "/api/characters", { token, body: { name: "Coral", element: "water", class: "center attack", stars: 4, sect: "Cryst" } });
await call("POST", "/api/characters", { token, body: { name: "Tanner", element: "water", stars: 4, sect: "Cryst" } });
assert.equal((await call("PUT", "/api/kits/c002", { token, body: { kit, power: 90, powerMax: 180, rubric: "test" } })).status, 200);
assert.equal((await call("DELETE", "/api/characters/c002?name=Tanner", { token })).status, 400, "wrong name refused");
const del = await call("DELETE", "/api/characters/c002?name=coral", { token });
assert.equal(del.status, 200); assert.equal(del.body.kit, true);
const m4 = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
assert.deepEqual(m4.characters.map((c) => [c.id, c.name]), [["c001", "Aniani"], ["c003", "Tanner"]]);
assert.deepEqual(m4.kits.map((k) => k.char), ["c001"]);
assert.equal((await call("DELETE", "/api/characters/c002?name=Coral", { token })).status, 404);

// Renumbering a hero: the name must match and the number be free; the row, kit and Drive files follow.
assert.equal((await call("POST", "/api/characters/c001/renumber", { token, body: { to: "c201", name: "Tanner" } })).status, 400, "wrong name refused");
// Skill preview clips: the game renders them, the export key uploads them, the vault lists them as assets.
const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(40, 1)]);
const putClip = async (path, body, key) => { const r = await worker.fetch(new Request("http://w" + path, { method: "PUT", headers: key ? { "X-Export-Key": key } : {}, body }), env); return { status: r.status, body: await r.json().catch(() => null) }; };
assert.equal((await putClip("/export/clips/c001/fx_s1", gif)).status, 401);
assert.equal((await putClip("/export/clips/c001/fx_s9", gif, KEY)).status, 400, "not a skill slot");
assert.equal((await putClip("/export/clips/c001/fx_s1", Buffer.from("not a gif at all"), KEY)).status, 400, "not a GIF");
assert.equal((await putClip("/export/clips/c999/fx_s1", gif, KEY)).status, 404, "no such hero");
const c1 = await putClip("/export/clips/c001/fx_s1", gif, KEY); assert.equal(c1.status, 200); assert.equal(c1.body.replaced, false);
const c2 = await putClip("/export/clips/c001/fx_s1", gif, KEY); assert.equal(c2.status, 200); assert.equal(c2.body.replaced, true, "a new render replaces the old");
const clips = (await call("GET", "/api/state", { token })).body.assets.filter((a) => a.kind === "clip");
assert.deepEqual(clips.map((a) => [a.char, a.slot]), [["c001", "fx_s1"]]);
// Asking for new clips, and what the Unity project is told to render.
const todo0 = (await call("GET", "/export/clips-todo", { headers: { "X-Export-Key": KEY } })).body;
assert.deepEqual([todo0.missing, todo0.stale, todo0.requested], [[], [], []], "c001's clip is newer than its kit");
assert.equal((await call("POST", "/api/clips/c999/request", { token })).status, 404);
assert.equal((await call("POST", "/api/clips/c001/request", { token })).status, 200);
const asked = (await call("GET", "/api/state", { token })).body;
assert.equal(asked.clipRequests.c001.by, OWNER); assert.equal(typeof asked.fxStamps, "object");
assert.deepEqual((await call("GET", "/export/clips-todo", { headers: { "X-Export-Key": KEY } })).body.requested, ["c001"]);
assert.equal((await call("DELETE", "/api/clips/c001/request", { token })).status, 200);
assert.deepEqual((await call("GET", "/api/state", { token })).body.clipRequests, {});
await call("POST", "/api/clips/c001/request", { token });
assert.equal((await putClip("/export/clips/c001/fx_all", gif, KEY)).status, 200, "the skills in a row");
assert.deepEqual((await call("GET", "/api/state", { token })).body.clipRequests, {}, "a new clip answers the ask");
assert.equal((await call("POST", "/api/characters/c001/renumber", { token, body: { to: "c003", name: "Aniani" } })).status, 409, "taken");
assert.equal((await call("POST", "/api/characters/c001/renumber", { token, body: { to: "201", name: "Aniani" } })).status, 400, "bad number");
const ren = await call("POST", "/api/characters/c001/renumber", { token, body: { to: "c201", name: "Aniani" } });
assert.equal(ren.status, 200); assert.equal(ren.body.kit, true); assert.ok(ren.body.files > 0, "Drive files re-tagged");
const m5 = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
assert.deepEqual(m5.characters.map((c) => [c.id, c.name]), [["c201", "Aniani"], ["c003", "Tanner"]]);
assert.deepEqual(m5.kits.map((k) => k.char), ["c201"]);
assert.ok(m5.assets.length && m5.assets.every((a) => a.char === "c201"), "assets follow");
const st2 = (await call("GET", "/api/state", { token })).body;
assert.ok(st2.assets.every((a) => a.char === "c201" && !a.name.startsWith("c001_")), "files renamed");
assert.deepEqual(m5.fx.map((x) => x.char), ["c201"], "its effect recipes follow");

// MC portraits: their own codes (m-001…), their own art slots, in the state and the export; hero ids and slots stay apart.
assert.deepEqual((await call("GET", "/api/state", { token })).body.mc, []);
const mc1 = await call("POST", "/api/mc", { token, body: {} });
assert.equal(mc1.status, 201); assert.equal(mc1.body.mc.id, "m-001"); assert.equal(mc1.body.mc.name, "");
assert.equal((await call("POST", "/api/mc", { token, body: { name: "Scout" } })).body.mc.id, "m-002");
const sheetForm = (slot) => { const d = new FormData(); d.append("sheet", new Blob([png], { type: "image/png" }), slot + ".png");
  d.append("meta", JSON.stringify({ frameWidth: 2, frameHeight: 4, columns: 2, rows: 1, frameCount: 2, fps: 6, loop: true, source: { file: "x.png", width: 4, height: 4 } })); return d; };
for (const slot of ["idle4", "portrait_idle3", "portrait_mad"]) assert.equal((await call("POST", "/api/assets/m-001/" + slot, { token, body: sheetForm(slot) })).status, 201, slot);
assert.equal((await call("POST", "/api/assets/m-001/death", { token, body: sheetForm("death") })).status, 201, "an MC can have a death sheet");
assert.equal((await call("POST", "/api/assets/m-001/icon_s1", { token, body: fd })).status, 400, "MC icons remain unsupported");
assert.equal((await call("POST", "/api/assets/c201/idle4", { token, body: sheetForm("idle4") })).status, 400, "a hero has no idle 4");
assert.equal((await call("POST", "/api/assets/m-009/idle", { token, body: sheetForm("idle") })).status, 404, "no such portrait");
assert.equal((await call("PUT", "/api/mc/m-001", { token, body: { name: "Knight" } })).body.mc.name, "Knight");
assert.equal((await call("PUT", "/api/mc/m-007", { token, body: { name: "x" } })).status, 404);
assert.equal((await call("POST", "/api/characters", { token, body: { name: "MC" } })).status, 400, "the name is kept for the player");
const st3 = (await call("GET", "/api/state", { token })).body;
assert.deepEqual(st3.mc.map((m) => [m.id, m.name]), [["m-001", "Knight"], ["m-002", "Scout"]]);
assert.deepEqual(st3.assets.filter((a) => a.char === "m-001" && a.kind === "sheet").map((a) => a.name).sort(), ["m-001_death.png", "m-001_idle4.png", "m-001_portrait_idle3.png", "m-001_portrait_mad.png"]);
// A portrait has effect recipes too (its skill animations' release frames), under its code.
const mcFx = await call("PUT", "/api/fx/m-001", { token, body: { fx: { s1: { release: 4 } } } });
assert.equal(mcFx.status, 200); assert.deepEqual([mcFx.body.fx.char, mcFx.body.fx.name, mcFx.body.fx.fx.s1.release], ["m-001", "Knight", 4]);
assert.equal((await call("PUT", "/api/fx/m-009", { token, body: { fx: { s1: { release: 4 } } } })).status, 404, "no such portrait");
const painted = sheetForm("fx_s1_throw");
const paintMeta = { ...JSON.parse(painted.get("meta")), frameCount: 1, start: 7, perFrame: 512, pivotX: -22, pivotY: 240, span: 336 };
painted.set("meta", JSON.stringify(paintMeta));
assert.equal((await call("POST", "/api/assets/m-001/fx_s1_throw", { token, body: painted })).status, 201);
assert.equal((await call("POST", "/api/assets/c201/fx_surface_front", { token, body: painted })).status, 201);
assert.equal((await call("POST", "/api/assets/c201/fx_unknown_front", { token, body: painted })).status, 400);
painted.set("meta", JSON.stringify({ ...paintMeta, frameCount: 3 }));
assert.equal((await call("POST", "/api/assets/c201/fx_s2_throw", { token, body: painted })).status, 400);
const m6 = (await call("GET", "/export/manifest", { headers: { "X-Export-Key": KEY } })).body;
const toss = m6.assets.find(a => a.char === "m-001" && a.slot === "fx_s1_throw" && a.kind === "sheet").meta;
assert.deepEqual([toss.frames, toss.pivotX, toss.span, toss.start], [1, -22, 336, 7]);
assert.equal(m6.fx.find((x) => x.char === "m-001").fx.s1.release, 4, "the portrait's recipes are exported");
assert.deepEqual(m6.mc.map((m) => [m.id, m.name, m.createdBy, m.row]), [["m-001", "Knight", undefined, undefined], ["m-002", "Scout", undefined, undefined]], "no emails in the export");
assert.equal(m6.assets.filter((a) => a.char === "m-001" && a.kind === "sheet").length, 5);
assert.deepEqual(m6.characters.map((c) => c.id), ["c201", "c003"], "portraits are not heroes");
assert.equal((await call("DELETE", "/api/assets/m-001/idle4", { token })).body.trashed, 2);
const gone = await call("DELETE", "/api/mc/m-001", { token });
assert.equal(gone.status, 200); assert.ok(gone.body.trashed >= 5, "its art and folder go to the trash");
const st4 = (await call("GET", "/api/state", { token })).body;
assert.deepEqual(st4.mc.map((m) => m.id), ["m-002"]); assert.ok(!st4.assets.some((a) => a.char === "m-001"));
assert.equal((await call("POST", "/api/mc", { token, body: {} })).body.mc.id, "m-003", "codes are not reused while a later one stands");
console.log("all passed");

const bulk = records => call("PUT","/api/scenes",{token,body:{records}});
const entry = {stage:"a50.2.1.1",phase:"pre",status:"approved",wave:{...wave,owned:true,boss:"rat_king",allies:[],enemies:[]},lines:[],background:"Sluice"};
assert.equal((await bulk([entry,entry])).status,409);
assert.equal((await bulk([entry])).status,200);
assert.equal((await bulk([entry])).status,409);
