// The Lore tab's sheet of names (the Sheet's Canon tab): add one or many, edit, take off, tags. Fake Google; no browser.
//   node _source/ahsvault-worker/test/canon.mjs
import assert from "node:assert/strict";
import { createMockGoogle, memoryKV } from "./mock-google.mjs";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const OWNER = "owner@example.com";
const google = createMockGoogle({ clientId: CLIENT_ID });
google.installFetch();
const { default: worker, CANON_COLS, CANON_KINDS } = await import("../worker.js");
const env = { VAULT: memoryKV(), GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "shh", SESSION_SECRET: "test-session-secret-0123456789",
  OWNER_EMAIL: OWNER, ALLOWED_EMAILS: OWNER, ALLOWED_ORIGINS: "http://localhost:8080", UNITY_EXPORT_KEY: "unity-export-key-0123456789abcdef" };
const call = async (method, path, { body, token } = {}) => {
  const r = await worker.fetch(new Request("http://w" + path, { method, redirect: "manual",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
};
const st = new URL((await call("GET", "/setup")).headers.get("Location")).searchParams.get("state");
await call("GET", `/oauth/callback?code=${encodeURIComponent(OWNER)}&state=${encodeURIComponent(st)}`);
const { token } = (await call("POST", "/api/session", { body: { credential: google.idToken({ email: OWNER, given_name: "Nick" }) } })).body;
const api = (method, path, body) => call(method, path, { body, token });

assert.equal((await call("GET", "/api/canon")).status, 401, "signed in only");
const empty = await api("GET", "/api/canon");
assert.deepEqual([empty.status, empty.body.entries, empty.body.kinds], [200, [], CANON_KINDS]);
assert.equal(CANON_COLS.length, 14);

// What a name needs.
assert.equal((await api("POST", "/api/canon", { kind: "place", fact: "x" })).status, 400, "a name");
assert.equal((await api("POST", "/api/canon", { name: "Northhold", kind: "castle", fact: "x" })).status, 400, "a kind the sheet has");
assert.equal((await api("POST", "/api/canon", { name: "Northhold", kind: "place" })).status, 400, "its line");
assert.equal((await api("POST", "/api/canon", { entries: [] })).status, 400);

const one = await api("POST", "/api/canon", { name: "  Northhold ", kind: "Place", fact: "The salt  fortress of the north.", aliases: "the Hold, the Hold, ", tags: ["Mara", " Northhold  sect "], open: "" });
assert.equal(one.status, 201);
assert.deepEqual(one.body.entry, { id: "n0001", name: "Northhold", kind: "place", fact: "The salt fortress of the north.", aliases: ["the Hold"], avoid: [], open: "", tags: ["Mara", "Northhold sect"], when: "", updated: one.body.entry.updated },
  "trimmed, lists as lists, and not who wrote it");

// Many at once (one write to the Sheet), numbered on from the last; a word set aside needs no line.
const many = await api("POST", "/api/canon", { entries: [
  { name: "The Old King", kind: "figure", fact: "Raised the walls.", avoid: "Old Tyrant", open: "Who followed him?" },
  { name: "The Siege of Salt", kind: "event", fact: "The winter the south came north.", tags: "Northhold, Mara" },
  { name: "Graymalkin", kind: "ignore" }] });
assert.equal(many.status, 201);
assert.deepEqual(many.body.entries.map((e) => [e.id, e.kind]), [["n0002", "figure"], ["n0003", "event"], ["n0004", "ignore"]]);
assert.equal((await api("POST", "/api/canon", { name: "the old king", kind: "figure", fact: "x" })).status, 409, "the same name, however it is written");
const bad = await api("POST", "/api/canon", { entries: [{ name: "Saltmarsh", kind: "place", fact: "x" }, { name: "Northhold", kind: "place", fact: "x" }] });
assert.equal(bad.status, 409);
assert.equal((await api("GET", "/api/canon")).body.entries.length, 4, "none of a refused batch is written");

// Editing: only what is sent changes; tags can be an event on the sheet.
const put = await api("PUT", "/api/canon/n0001", { tags: ["Mara", "The Siege of Salt"], open: "Is it the Hold or the hold?" });
assert.deepEqual([put.status, put.body.entry.tags, put.body.entry.open, put.body.entry.fact], [200, ["Mara", "The Siege of Salt"], "Is it the Hold or the hold?", "The salt fortress of the north."]);
assert.equal((await api("PUT", "/api/canon/n0002", { name: "Northhold" })).status, 409, "not another's name");
assert.equal((await api("PUT", "/api/canon/n0002", { name: "The Old King", fact: "" })).status, 400);
assert.equal((await api("PUT", "/api/canon/n0002", { kind: "nope" })).status, 400);
assert.equal((await api("PUT", "/api/canon/n9999", { fact: "x" })).status, 404);
assert.deepEqual((await api("PUT", "/api/canon/n0003", { tags: [] })).body.entry.tags, []);

// Taken off: gone from the list, its name free again, and it can't be edited.
assert.equal((await api("PUT", "/api/canon/n0004", { removed: true })).status, 200);
assert.deepEqual((await api("GET", "/api/canon")).body.entries.map((e) => e.id), ["n0001", "n0002", "n0003"]);
assert.equal((await api("PUT", "/api/canon/n0004", { fact: "x" })).status, 409);
assert.equal((await api("POST", "/api/canon", { name: "Graymalkin", kind: "figure", fact: "A cat." })).body.entry.id, "n0005", "codes are not reused");

// The timeline: one event is its centre, another says how long before or after; only events are on it.
assert.equal((await api("PUT", "/api/canon/n0003", { when: "last winter" })).status, 400);
assert.equal((await api("PUT", "/api/canon/n0003", { when: " Center " })).body.entry.when, "centre");
assert.equal((await api("PUT", "/api/canon/n0001", { when: "6 days before" })).body.entry.when, "", "a place has no time");
const feast = await api("POST", "/api/canon", { name: "The Salt Feast", kind: "event", fact: "The night before.", when: "About  1 day  before" });
assert.deepEqual([feast.status, feast.body.entry.when], [201, "about 1 day before"]);
assert.equal((await api("PUT", "/api/canon/" + feast.body.entry.id, { when: "centre" })).status, 409, "one centre");
assert.equal((await api("POST", "/api/canon", { name: "Another", kind: "event", fact: "x", when: "centre" })).status, 409);
assert.equal((await api("PUT", "/api/canon/" + feast.body.entry.id, { when: "2.5 years after", fact: "Later." })).body.entry.when, "2.5 years after");
assert.equal((await api("PUT", "/api/canon/" + feast.body.entry.id, { kind: "thing" })).body.entry.when, "", "no longer an event, no longer on the timeline");
assert.equal((await api("PUT", "/api/canon/n0003", { when: "" })).body.entry.when, "");
assert.equal((await api("PUT", "/api/canon/" + feast.body.entry.id, { removed: true })).status, 200);

// The Sitelog says what was done.
const log = (await api("GET", "/api/log?limit=50")).body.entries.filter((e) => e.area === "Lore");
assert.deepEqual([...new Set(log.map((e) => e.action))].sort(), ["added", "edited", "removed"]);
assert.ok(log.some((e) => /Added 3 names/.test(e.summary)) && log.every((e) => e.link === "#/lore"));
console.log("all passed");
