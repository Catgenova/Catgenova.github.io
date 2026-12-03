// The Characters tab drops its old skill columns (G–K) once, keeping any text
// in an "Old skill text" tab. Runs the Worker against the fake Google; no browser.
//   node _source/ahsvault-worker/test/columns-migration.mjs
import assert from "node:assert/strict";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: OWNER, ALLOWED_ORIGINS: "http://localhost:8080" };
const W = "http://w";
const call = async (method, path, body, token) => {
  const r = await worker.fetch(new Request(W + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
};

const st = new URL((await call("GET", "/setup")).headers.get("Location")).searchParams.get("state");
await call("GET", `/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const { token } = (await call("POST", "/api/session", { credential: google.idToken({ email: OWNER, given_name: "Nick" }) })).body;

// A brand-new Sheet already has the new layout.
await call("GET", "/api/state", undefined, token);
assert.deepEqual(google.tab("Characters")[0], ["ID", "Name", "Element", "Class", "Stars", "Sect", "Created By", "Updated", "Lore", "Scale"]);

// Now pretend it's an older Sheet: the old 14-column layout, two heroes, one with skill text.
const tab = google.tab("Characters");
tab.length = 0;
tab.push(["ID", "Name", "Element", "Class", "Stars", "Sect", "Skill 1", "Skill 2", "Skill 3", "Positional Passive", "Hero Passive", "Created By", "Updated", "Lore"]);
tab.push(["c001", "Aniani", "water", "frontline tank", 5, "Cryst", "", "", "", "", "", OWNER, "2026-11-30T00:00:00Z", "Lore A"]);
tab.push(["c002", "Toll", "light", "frontline tank", 5, "", "Bell: 100% DEF", "", "", "Front: heal 5% DEF", "", OWNER, "2026-11-30T00:00:00Z", ""]);
const cfg = JSON.parse(await env.VAULT.get("cfg"));
delete cfg.charsNoSkills;
await env.VAULT.put("cfg", JSON.stringify(cfg));

const s = (await call("GET", "/api/state", undefined, token)).body;
assert.deepEqual(google.tab("Characters")[0], ["ID", "Name", "Element", "Class", "Stars", "Sect", "Created By", "Updated", "Lore"]);
assert.deepEqual(google.tab("Characters")[1], ["c001", "Aniani", "water", "frontline tank", 5, "Cryst", OWNER, "2026-11-30T00:00:00Z", "Lore A"]);
assert.equal(s.characters[0].lore, "Lore A");
assert.equal(s.characters[1].createdBy, OWNER);
assert.equal(s.characters[0].scale, 1, "no Scale column yet: as drawn");
// Toll's text was kept; Aniani's empty row wasn't copied.
assert.deepEqual(google.tab("Old skill text"), [["ID", "Name", "Skill 1", "Skill 2", "Skill 3", "Positional Passive", "Hero Passive"],
  ["c002", "Toll", "Bell: 100% DEF", "", "", "Front: heal 5% DEF", ""]]);
assert.match(google.tab("Log").at(-1)[6], /Removed the Skill 1–3, Positional Passive and Hero Passive columns .*text from 1 hero copied/);

// Only once: a later read leaves it alone, and edits land in the right columns.
await call("PUT", "/api/characters/c001", { lore: "Lore B", sect: "Cryst Order" }, token);
assert.deepEqual(google.tab("Characters")[1].slice(5), ["Cryst Order", OWNER, google.tab("Characters")[1][7], "Lore B", 1]);
assert.equal(google.tab("Characters")[0].length, 10, "Scale's header added on the first write");
assert.equal(google.tab("Characters")[0][9], "Scale");

// The sprite scale: 0.5 to 1.5, rounded to hundredths, anything else refused.
assert.equal((await call("PUT", "/api/characters/c001", { scale: "1.25" }, token)).body.character.scale, 1.25);
assert.equal(google.tab("Characters")[1][9], 1.25);
assert.equal((await call("GET", "/api/state", undefined, token)).body.characters[0].scale, 1.25);
assert.equal((await call("PUT", "/api/characters/c001", { scale: 2 }, token)).status, 400);
assert.equal((await call("PUT", "/api/characters/c001", { scale: 0.4 }, token)).status, 400);
assert.equal((await call("PUT", "/api/characters/c001", { lore: "Lore C" }, token)).body.character.scale, 1.25, "other edits keep it");
assert.match(google.tab("Log").filter((r) => r[4] === "edited").map((r) => r[6]).join(" | "), /sprite scale/);
const made = (await call("POST", "/api/characters", { name: "Pip", element: "wind", stars: 1 }, token)).body.character;
assert.deepEqual(google.tab("Characters")[3].slice(0, 7), [made.id, "Pip", "wind", "", 1, "", OWNER]);
console.log("all passed");
