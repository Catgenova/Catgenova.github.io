// New rows start in column A on every tab. Google appends after the "table" it
// finds in the range, from that table's first column; with A:J, the empty Lore
// column (I) beside Scale (J) sent new characters to J–S with no ID, so the vault
// couldn't see them (c153, 2026-12-03). The mock refuses any append range but
// column A, so a wider one fails here. Fake Google; no browser.
//   node _source/ahsvault-worker/test/append-columns.mjs
import assert from "node:assert/strict";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: OWNER, ALLOWED_ORIGINS: "http://localhost:8080" };
const call = async (method, path, { body, token } = {}) => {
  const r = await worker.fetch(new Request("http://w" + path, { method, redirect: "manual",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
};

const st = new URL((await call("GET", "/setup")).headers.get("Location")).searchParams.get("state");
await call("GET", `/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const { token } = (await call("POST", "/api/session", { body: { credential: google.idToken({ email: OWNER, given_name: "Nick" }) } })).body;

const make = async (name, scale) => {
  const r = await call("POST", "/api/characters", { token, body: { name, element: "dark", class: "frontline tank", stars: 4, sect: "Fellhorn", scale } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.character.id;
};
const a = await make("Vorga", 1.2);
// An edit writes the Scale header (J1) and a scale while Lore (I) stays empty: the layout that broke the live sheet.
assert.equal((await call("PUT", "/api/characters/" + a, { token, body: { scale: 1.2 } })).status, 200);
const b = await make("Thaarmor", 1.35);
assert.equal(b, "c002");
assert.equal((await call("POST", "/api/chat", { token, body: { text: "hello" } })).status, 201);
assert.equal((await call("POST", "/api/tasks", { token, body: { char: b, slots: ["idle"] } })).status, 201);

const state = (await call("GET", "/api/state", { token })).body;
assert.deepEqual(state.characters.map((c) => [c.id, c.name, c.scale]), [["c001", "Vorga", 1.2], ["c002", "Thaarmor", 1.35]]);
for (const tab of ["Characters", "Log", "Chat", "Tasks"]) {
  const rows = google.tab(tab).filter((r) => (r || []).some((v) => v !== "" && v !== undefined));
  assert.ok(rows.length >= 2, `${tab}: header and at least one row`);
  for (const r of rows) assert.ok(r[0] !== "" && r[0] !== undefined, `${tab}: a row without column A: ${JSON.stringify(r)}`);
}
assert.ok(google.tab("Log").length >= 4, "every change logged (a failed log append is swallowed)");
console.log("all passed");
