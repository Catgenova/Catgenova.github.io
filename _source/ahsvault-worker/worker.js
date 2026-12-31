// AH Vault: the back end of pere.games/ahsvault (a Cloudflare Worker with one
// KV namespace). It acts as one Google account (the vault's owner) so every
// file lands in that account's Drive, and it lets in only the emails listed in
// ALLOWED_EMAILS. Character data and battle narration live in a Google Sheet
// the Worker creates; art lives in Drive folders, one per character.
//
//   GET  /setup                     owner only: connect the Google account (once)
//   GET  /oauth/callback            Google sends the owner back here
//   POST /api/session               { credential: <Google ID token> } -> { token, email }
//   GET  /api/state                 characters, assets, kits, scenes and lines in one go
//   POST /api/characters            create a character
//   PUT  /api/characters/<id>       update a character (a rename renames its files)
//   POST /api/assets/<id>/<slot>    upload an animation or portrait spritesheet (multipart form)
//   DELETE /api/assets/<id>/<slot>  move that slot's files to the Drive trash
//   GET  /api/files/<fileId>        the bytes of one vault file
//   PUT  /api/scenes                create or replace one scene (stage + phase)
//   DELETE /api/scenes/<stage>/<phase>
//   GET  /api/tasks[?archived=1]    art task cards (the Sheet's Tasks tab)
//   POST /api/tasks                 { char, slots: [...], note } -> new card in Request
//   PUT  /api/tasks/<id>            { status?, rank?, slots?, note?, archived? }
//   GET  /api/chat[?after=n]        chat messages (the Sheet's Chat tab)
//   POST /api/chat                  { text }
//   GET  /api/log[?limit=n]         newest changes first (the Sheet's Log tab)
//   GET  /api/attributes            proposed skill attributes (the Sheet's Attributes tab)
//   POST /api/attributes            { name, category, hero?, description, example } -> new proposal
//   PUT  /api/attributes/<id>       { name?, category?, hero?, description?, example?, withdrawn? }
//   GET  /api/canon                 the Lore tab's names (the Sheet's Canon tab): places, peoples, figures, events, things
//   POST /api/canon                 { name, kind, fact, aliases?, avoid?, open?, tags?, when? } or { entries: [those] } -> new names
//   PUT  /api/canon/<id>            { name?, kind?, fact?, aliases?, avoid?, open?, tags?, when?, removed? }
//                                   (when, an event's place on the timeline: "centre", or "[about ]6 days before|after")
//   GET  /api/kits                  every saved skill kit (the Sheet's Kits tab)
//   GET  /api/sects                 the Sects tab (name, theme, lore, colour, tiers) and the game's effect catalog
//   PUT  /api/sects/<key>           { name, theme, lore, color, tiers: [{ count, name, effect, a, b, flavor?, atk?, hp? }] }
//                                   (a name with other letters renames the sect: its heroes, its Roadmap ticks and race,
//                                   and the game's defaults for it move to the new key; the same letters spelled
//                                   another way, "Phoenix Court" to "Phoenixcourt", respell the heroes' Sect too)
//                                   (atk, hp: the tier's own stat line, +% ATK and +% max HP beside its effect)
//   PUT  /export/sect-catalog       the Unity sync, with the export key: the effects a tier can have and the game's
//                                   own tiers (kept in KV; the Sects tab starts from them)
//   POST /api/clips/<id>/request    ask for this hero's preview clips to be rendered again (DELETE takes the ask back);
//                                   the asks ride in /api/state as clipRequests, with fxStamps (when each hero's
//                                   effect recipes were last saved) so the page can tell a clip older than its kit
//   GET  /export/clips-todo         the Unity project: { missing, stale, requested } hero ids whose clips to render
//   PUT  /export/clips/<id>/<slot>  the Unity project, with the export key: a skill's preview GIF (slot fx_s1..fx_s3,
//                                   or fx_all: the hero's skills in a row),
//                                   rendered by Tools/skill-gifs.sh; kept in the hero's Drive folder (kind "clip") and
//                                   shown by the kit builder and the character page
//   GET  /export/manifest           read-only, for the Unity editor's sync: characters, kits,
//                                   narration and every asset's id/slot/kind/meta in one go
//   GET  /export/files/<fileId>     read-only: one vault file's bytes
//        Both need the header X-Export-Key: <UNITY_EXPORT_KEY>, and are off (404) until
//        that secret is set.
//   DELETE /api/characters/<id>?name=<name>  delete a hero's Characters and Kits rows (art in Drive stays)
//   POST /api/characters/<id>/renumber  { to: "c201", name } give a hero a new vault number (rows, kit, tasks, Drive)
//   PUT  /api/kits/<charId>         { kit, power, powerMax, rubric } -> save that hero's kit
//   GET  /api/fx                    every hero's skill-effect recipes (the Sheet's Fx tab)
//   PUT  /api/fx/<charId>           { fx: { s1: { delivery, projectile, impact, ... }, s2, s3 } } -> save them (a hero, or an MC portrait)
//   GET  /api/storymap              the Storymap board (storymap.json in Drive)
//   POST /api/storymap              { items: [...], comments: [...] } merged item by item
//
// Bindings (Workers > this worker > Settings):
//   VAULT                 KV namespace (Google refresh token, folder ids, keys)
//   GOOGLE_CLIENT_ID      OAuth Web client id (also typed into ahsvault/config.js)
//   GOOGLE_CLIENT_SECRET  secret
//   SESSION_SECRET        secret: any long random string
//   OWNER_EMAIL           the Google account whose Drive holds the vault
//   FINANCE_EMAILS        optional; others who may open the Finances tab (comma separated). The owner always may
//   ALLOWED_EMAILS        comma-separated emails that may use the vault
//   ALLOWED_ORIGINS       (optional) comma-separated; default below
//   UNITY_EXPORT_KEY      (optional) secret: turns on /export/* for the Unity editor sync
//
// Scope is drive.file: the Worker can only see files it created itself, which
// is everything in the vault. Files added to the folder by hand in Drive are
// invisible to it.

// Shown on the Worker's front page, so anyone can check which version is deployed.
const BUILD = "2026-12-24 Finances keeps its header";
const DEFAULT_ORIGINS = "https://pere.games,https://www.pere.games,https://catgenova.github.io";
const SCOPES = "openid email https://www.googleapis.com/auth/drive.file";
const SESSION_DAYS = 30;
const ROOT_NAME = "AH Summoners";
const SHEET_NAME = "AH Summoners Data";

export const ELEMENTS = ["fire", "wind", "water", "dark", "light"];
export const CLASSES = ["frontline support", "frontline attack", "frontline tank", "center support", "center attack",
  "backline support", "backline attack"];
export const ANIMATIONS = ["idle", "idle1", "idle2", "skill1", "skill2", "skill3", "death"];
// Dialogue portraits: busts, spritesheets like the animations.
export const PORTRAITS = ["portrait_idle", "portrait_talk", "portrait_laugh", "portrait_react", "portrait_mad"];
// "portrait" is the old single-image portrait: still listed, removable and
// accepted on old task rows, no longer offered for new uploads by the site.
// One still image per kit part, uploaded from the kit builder.
export const ICONS = ["icon_s1", "icon_s2", "icon_s3", "icon_passive", "icon_positional"];
// A skill's own painted effects (the game's docs/SKILL-VFX.md, "Painted effects"): spritesheets cut from a painted set's
// stage layers, played frame for frame with that skill's animation. back and front are drawn on the caster (behind
// it and over it), reach between the caster and each target (stretched to the distance), hit on each target, and
// ally on each ally a skill that also strikes its enemies reaches.
export const FX_PARTS = ["back", "front", "reach", "hit", "ally", "throw"];
export const FX_ART = [...[1, 2, 3].flatMap((n) => FX_PARTS.map((part) => `fx_s${n}_${part}`)),
  ...["surface", "submerge", "return", "sink", "poison"].map((action) => `fx_${action}_front`)];
export const SLOTS = [...ANIMATIONS, ...PORTRAITS, "portrait", ...ICONS, ...FX_ART];
// The MC tab: the player's own art, one row per portrait (m-001, m-002…). The game's players pick one as their
// profile portrait, and it stands in for them in narration. Its sheets: the battle set and the busts, with more
// idles than a hero has, plus death and painted effects.
export const MC_ANIMATIONS = ["idle", "idle1", "idle2", "idle3", "idle4", "skill1", "skill2", "skill3", "death"];
export const MC_PORTRAITS = ["portrait_idle", "portrait_idle1", "portrait_idle2", "portrait_idle3", "portrait_idle4",
  "portrait_talk", "portrait_laugh", "portrait_react", "portrait_mad"];
export const MC_SLOTS = [...MC_ANIMATIONS, ...MC_PORTRAITS, ...FX_ART];
export const MC_COLS = ["ID", "Name", "Created By", "Updated"];
export const isMcId = (id) => /^m-\d{3,6}$/.test(String(id));
// In narration, a slot or speaker is a hero's name, one portrait's code (m-001), or MC: whichever portrait the player chose.
export const MC_PLAYER = "MC";
// The Bosses tab: one row per boss (b-001, b-002…). A boss has three stages; each stage has its own kit (kept on the
// boss's row) and its own art, uploaded like a hero's under the stage's code (b-001-1, b-001-2, b-001-3). "Portrait"
// is the bust's idle (portrait_idle, as for heroes): a sheet, not the old single-image "portrait" slot.
export const BOSS_STAGES = [1, 2, 3];
// "stageup" is the change into the next stage, so the last stage has none (bossSlots).
export const BOSS_ANIMATIONS = ["idle", "idle1", "skill1", "skill2", "skill3", "death", "stageup"];
export const BOSS_PORTRAITS = ["portrait_idle", "portrait_laugh", "portrait_mad", "portrait_talk", "portrait_react"];
export const BOSS_SLOTS = [...BOSS_ANIMATIONS, ...BOSS_PORTRAITS];
/** The art slots of one stage ("b-001-2" or 2): every boss slot, without "stageup" on the last stage. */
export const bossSlots = (stage) => BOSS_SLOTS.filter((s) => s !== "stageup" || Number(String(stage).split("-").pop()) < Math.max(...[].concat(BOSS_STAGES)));
export const BOSS_COLS = ["ID", "Name", "Created By", "Updated", "Stage 1 Kit", "Stage 2 Kit", "Stage 3 Kit"];
export const isBossId = (id) => /^b-\d{3,6}$/.test(String(id));
export const isBossStageId = (id) => /^b-\d{3,6}-[123]$/.test(String(id));
const bossOfStage = (id) => String(id).replace(/-[123]$/, "");
// The Environments tab: one full-resolution background per row, coded e-001, e-002…
export const ENV_COLS = ["ID", "Name", "File", "Created By", "Updated"];
export const isEnvId = (id) => /^e-\d{3,6}$/.test(String(id));
const ENV_MAX = 30 * 1024 * 1024;
export const SCENE_SLOTS = ["L1", "L2", "L3", "R1", "R2", "R3"];
export const PHASES = ["pre", "post"];
// Keep the existing strict pre/post Sheet dropdowns. Cue keys travel in the
// stage cell on both tabs and are decoded at the storage boundary.
export const validPhase = phase => /^(?:pre|post|win|loss|turn-[1-9]\d{0,3}|(?:before|after)-(?:player|enemy)-(?:mc|c\d{3,6})-s[123]-[1-9]\d{0,3})$/.test(phase);
export function narrationKey(stage, phase) {
  return PHASES.includes(phase) ? [stage, phase] : [stage + "@" + phase, "pre"];
}
export function readNarrationKey(r) {
  const [stage, cue] = String(r[0]).split("@");
  return cue && validPhase(cue) ? {stage, phase: cue} : {stage: String(r[0]), phase: String(r[1] || "pre")};
}

// Sheet columns. The app writes these headers when it creates the Sheet and
// reads columns by position, so add new columns only at the end.
// Skills, the passive and the positional live in the Kits tab now (the kit
// builder), so the Characters tab no longer has text columns for them.
export const CHAR_COLS = ["ID", "Name", "Element", "Class", "Stars", "Sect", "Created By", "Updated", "Lore", "Scale"];
// Scale (J): how big the hero's battle art shows in the game, 0.5 to 1.5; blank means 1.
export const SCALE_MIN = 0.5, SCALE_MAX = 1.5;
const CHAR_KEYS = ["id", "name", "element", "class", "stars", "sect", "createdBy", "updated", "lore", "scale"];
// The columns Sheets made before that had between Sect and Created By (G–K).
const OLD_SKILL_COLS = ["Skill 1", "Skill 2", "Skill 3", "Positional Passive", "Hero Passive"];
export const LORE_MAX = 10000;
export const SCENE_COLS = ["Stage", "Phase", ...SCENE_SLOTS, "Comments", "Submitted By", "Updated", "Background", "Status", "Wave"];
// A scene's status: draft while it's written, ready for review, approved for the game. Only
// approved scenes (and their lines) go into the Unity export. Blank (older rows) counts as draft.
export const SCENE_STATUSES = ["draft", "ready", "approved"];
// A scene's background: blank for its stage's own environment, one of the battle environments, or "none".
export const BACKGROUNDS = ["Clearing", "Canyon", "Bonefield", "Meadow", "Valley", "Savanna", "Glade", "Snowfield", "Volcano", "Cliff", "Coliseum", "WetStairs", "Sluice", "none"];
export const LINE_COLS = ["Stage", "Phase", "#", "Speaker", "Text", "Emoter", "Emote"];
// Speaker and Emoter hold a character's name, or a group: LALL (the left slots), RALL (the right), ALL (everyone).
// Emote is what the emoter's face does during the line: laugh, react or mad (blank: nothing).
export const LINE_GROUPS = ["LALL", "RALL", "ALL"];
export const EMOTES = ["laugh", "react", "mad"];
const MAX_LINES = 60;

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const FILE_FIELDS = "id,name,mimeType,modifiedTime,size,appProperties,parents";
// For the long listing (every asset in the vault). Drive answers 1000 files a page only when "parents" is not asked
// for (fewer with it), and a Worker invocation has a limit on its calls out: at 17,000 files /export/manifest began
// to fail with "Too many subrequests" (2026-12-20). Nothing reads an asset's parents.
const LIST_FIELDS = "id,name,mimeType,modifiedTime,size,appProperties";

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origins = (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(",").map((s) => s.trim()).filter(Boolean);
    const origin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": origins.includes(origin) ? origin : origins[0],
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(request, env, url);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err && err.stack || err);
      return json({ error: err.message || String(err) }, status, cors);
    }
  },
};

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}

function kvOf(env) {
  const kv = env.VAULT || env.vault || env["ahsvault"];
  if (!kv) throw new HttpError(500, "KV namespace not bound: add a KV binding named VAULT");
  return kv;
}

function need(env, ...names) {
  for (const n of names) if (!env[n]) throw new HttpError(500, `Worker setting ${n} is missing`);
}

async function route(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  if (path === "/" && method === "GET") {
    const connected = !!(await kvOf(env).get("google:refresh"));
    return new Response(`AH Vault worker, build ${BUILD}. Google account ${connected ? "connected" : "NOT connected: open /setup"}.\n` +
      `Art slots: ${SLOTS.join(", ")}\nMC slots: ${MC_SLOTS.join(", ")}\nBoss slots (each of 3 stages; no stageup on the last): ${BOSS_SLOTS.join(", ")}\n`,
      { headers: { "Content-Type": "text/plain" } });
  }
  if (path === "/setup" && method === "GET") return setupStart(env, url);
  if (path === "/oauth/callback" && method === "GET") return setupFinish(env, url);
  if (path === "/api/session" && method === "POST") return createSession(request, env);

  if (path.startsWith("/export/") && (method === "GET" || (method === "PUT" && (path === "/export/sect-catalog" || path.startsWith("/export/clips/"))))) return exportRoute(request, env, path);
  if (!path.startsWith("/api/")) throw new HttpError(404, "not found");
  const who = await requireSession(request, env);
  const user = who.email;
  const g = new Google(env);
  g.who = who;
  const parts = path.split("/").slice(2).map(decodeURIComponent); // after /api/

  if (parts[0] === "state" && method === "GET") return json(await getState(g));
  if (parts[0] === "characters" && parts.length === 1 && method === "POST") {
    return json(await createCharacter(g, await request.json(), user), 201);
  }
  if (parts[0] === "characters" && parts.length === 2 && method === "PUT") {
    return json(await updateCharacter(g, parts[1], await request.json()));
  }
  if (parts[0] === "characters" && parts.length === 3 && parts[2] === "renumber" && method === "POST") {
    return json(await renumberCharacter(g, parts[1], await request.json()));
  }
  if (parts[0] === "characters" && parts.length === 2 && method === "DELETE") {
    return json(await deleteCharacter(g, parts[1], url.searchParams.get("name")));
  }
  if (parts[0] === "mc" && parts.length === 1 && method === "POST") return json(await createMc(g, await request.json().catch(() => ({})), user), 201);
  if (parts[0] === "mc" && parts.length === 2 && method === "PUT") return json(await updateMc(g, parts[1], await request.json()));
  if (parts[0] === "mc" && parts.length === 2 && method === "DELETE") return json(await deleteMc(g, parts[1]));
  if (parts[0] === "bosses" && parts.length === 1 && method === "POST") return json(await createBoss(g, await request.json().catch(() => ({})), user), 201);
  if (parts[0] === "bosses" && parts.length === 2 && method === "PUT") return json(await updateBoss(g, parts[1], await request.json()));
  if (parts[0] === "bosses" && parts.length === 2 && method === "DELETE") return json(await deleteBoss(g, parts[1]));
  if (parts[0] === "bosses" && parts.length === 4 && parts[2] === "kit" && method === "PUT") return json(await saveBossKit(g, parts[1], parts[3], await request.json(), user));
  if (parts[0] === "env" && parts.length === 1 && method === "POST") return json(await createEnv(g, await request.json().catch(() => ({})), user), 201);
  if (parts[0] === "env" && parts.length === 2 && method === "PUT") return json(await updateEnv(g, parts[1], await request.json()));
  if (parts[0] === "env" && parts.length === 2 && method === "DELETE") return json(await deleteEnv(g, parts[1]));
  if (parts[0] === "env" && parts.length === 3 && parts[2] === "image" && method === "POST") return json(await uploadEnvImage(g, parts[1], await request.formData(), user), 201);
  if (parts[0] === "assets" && parts.length === 3 && method === "POST") {
    return json(await uploadAsset(g, parts[1], parts[2], await request.formData(), user), 201);
  }
  if (parts[0] === "assets" && parts.length === 3 && method === "DELETE") {
    return json(await deleteAsset(g, parts[1], parts[2], url.searchParams.get("name")));
  }
  if (parts[0] === "files" && parts.length === 2 && method === "GET") return getFile(g, parts[1]);
  if (parts[0] === "scenes" && parts.length === 1 && method === "PUT") {
    const input = await request.json();
    return json(input?.records ? await importStory(g,input,user) : await saveScene(g, input, user));
  }
  if (parts[0] === "scenes" && parts.length === 3 && method === "DELETE") {
    return json(await deleteScene(g, parts[1], parts[2]));
  }
  if (parts[0] === "chat" && parts.length === 1 && method === "GET") return json(await listChat(g, url.searchParams.get("after")));
  if (parts[0] === "chat" && parts.length === 1 && method === "POST") return json(await postChat(g, await request.json()), 201);
  if (parts[0] === "log" && parts.length === 1 && method === "GET") return json(await listLog(g, Number(url.searchParams.get("limit")) || 300));
  if (parts[0] === "tasks" && parts.length === 1 && method === "GET") return json(await listTasks(g, url.searchParams.get("archived") === "1"));
  if (parts[0] === "tasks" && parts.length === 1 && method === "POST") return json(await createTask(g, await request.json(), user), 201);
  if (parts[0] === "tasks" && parts.length === 2 && method === "PUT") return json(await updateTask(g, parts[1], await request.json(), user));
  if (parts[0] === "attributes" && parts.length === 1 && method === "GET") return json(await listAttributes(g));
  if (parts[0] === "attributes" && parts.length === 1 && method === "POST") return json(await proposeAttribute(g, await request.json(), user), 201);
  if (parts[0] === "attributes" && parts.length === 2 && method === "PUT") return json(await updateAttribute(g, parts[1], await request.json(), user));
  if (parts[0] === "relationships" && parts.length === 1 && method === "GET") {
    const { sheetId } = await g.setup();
    const info = await g.call(`${SHEETS}/${sheetId}?fields=sheets.properties.title`);
    if (!info.sheets.some(s => s.properties.title === "Lore Relationships")) return json({ relationships: [] });
    // Only the fields the private map needs. No character drafts or perspective notes.
    const [rows] = await g.sheetsGet(["'Lore Relationships'!A2:H"]);
    const relationships = rows.filter(([id, form, title, a, , , , b]) =>
      /^R[0-9]+$/.test(id) && form && title && a && b && a !== b
    ).map(([id, form, title, a, , , , b]) => ({ id, form, title, a, b }));
    return json({ relationships });
  }
  if (parts[0] === "canon" && parts.length === 1 && method === "GET") return json(await listCanon(g));
  if (parts[0] === "canon" && parts.length === 1 && method === "POST") return json(await addCanon(g, await request.json(), user), 201);
  if (parts[0] === "canon" && parts.length === 2 && method === "PUT") return json(await updateCanon(g, parts[1], await request.json(), user));
  if (parts[0] === "kits" && parts.length === 1 && method === "GET") return json(await listKits(g));
  if (parts[0] === "sects" && parts.length === 1 && method === "GET") return json(await listSects(g));
  if (parts[0] === "sects" && parts.length === 2 && method === "PUT") return json(await saveSect(g, parts[1], await request.json(), user));
  if (parts[0] === "kits" && parts.length === 2 && method === "PUT") return json(await saveKit(g, parts[1], await request.json(), user));
  if (parts[0] === "clips" && parts.length === 3 && parts[2] === "request" && (method === "POST" || method === "DELETE")) return json(await requestClips(g, parts[1], user, method === "POST"));
  if (parts[0] === "fx" && parts.length === 1 && method === "GET") return json(await listFx(g));
  if (parts[0] === "fx" && parts.length === 2 && method === "PUT") return json(await saveFx(g, parts[1], await request.json(), user));
  if (parts[0] === "storymap" && parts.length === 1 && method === "GET") return json(await getStorymap(g));
  if (parts[0] === "storymap" && parts.length === 1 && method === "POST") {
    return json(await saveStorymap(g, await request.json(), user));
  }
  if (parts[0] === "roadmap" && parts.length === 1 && method === "GET") return json(await getRoadmap(g));
  if (parts[0] === "roadmap" && parts.length === 1 && method === "PUT") return json(await saveRoadmap(g, await request.json(), user));
  if (parts[0] === "finances") return financesRoute(request, env, g, parts, url, method);
  if (parts[0] === "moderation") return moderationRoute(request, env, g, parts, url, method);
  throw new HttpError(404, "not found");
}

// ---------------------------------------------------------------- setup (owner)

async function setupStart(env, url) {
  need(env, "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SESSION_SECRET", "OWNER_EMAIL");
  const state = await signToken({ p: "oauth", x: Date.now() + 10 * 60 * 1000 }, env.SESSION_SECRET);
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: url.origin + "/oauth/callback",
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    login_hint: env.OWNER_EMAIL,
    state,
  }).toString();
  return Response.redirect(auth.toString(), 302);
}

async function setupFinish(env, url) {
  need(env, "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SESSION_SECRET", "OWNER_EMAIL");
  const page = (title, body, status = 200) => new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${title}</title><body style="font:16px/1.5 system-ui;max-width:36rem;margin:3rem auto;padding:0 1rem">` +
    `<h1 style="font-size:1.4rem">${title}</h1>${body}</body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

  if (url.searchParams.get("error")) return page("Not connected", `<p>Google said: ${esc(url.searchParams.get("error"))}</p>`, 400);
  const st = await verifyToken(url.searchParams.get("state") || "", env.SESSION_SECRET);
  if (!st || st.p !== "oauth") return page("Not connected", "<p>That link expired. Open /setup again.</p>", 400);

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: url.searchParams.get("code") || "",
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: url.origin + "/oauth/callback",
      grant_type: "authorization_code",
    }),
  });
  const tok = await res.json();
  if (!res.ok) return page("Not connected", `<p>Google refused the code: ${esc(tok.error_description || tok.error || res.status)}</p>`, 400);
  // The ID token came straight from Google over TLS, so its claims can be read as is.
  const claims = JSON.parse(b64urlDecodeText(String(tok.id_token || "").split(".")[1] || "e30"));
  if (!sameEmail(claims.email, env.OWNER_EMAIL)) {
    return page("Wrong account", `<p>You signed in as ${esc(claims.email || "?")}, but the vault belongs to the account in OWNER_EMAIL. Open /setup again and pick that account.</p>`, 403);
  }
  if (!String(tok.scope || "").includes("drive.file")) {
    return page("Not connected", "<p>Drive access was not granted. Open /setup again and tick the Drive box.</p>", 400);
  }
  if (!tok.refresh_token) return page("Not connected", "<p>Google sent no refresh token. Open /setup again.</p>", 400);

  const kv = kvOf(env);
  await kv.put("google:refresh", tok.refresh_token);
  await kv.put("google:access", JSON.stringify({ t: tok.access_token, x: Date.now() + (tok.expires_in - 120) * 1000 }));
  const g = new Google(env);
  const cfg = await g.setup(true);
  return page("Connected", `<p>The vault now saves to ${esc(claims.email)}'s Google Drive.</p>` +
    `<p><a href="https://drive.google.com/drive/folders/${cfg.rootId}">Open the “${ROOT_NAME}” folder</a> · ` +
    `<a href="https://docs.google.com/spreadsheets/d/${cfg.sheetId}">Open the Sheet</a></p>`);
}

// ------------------------------------------------------------------- sessions

async function createSession(request, env) {
  need(env, "GOOGLE_CLIENT_ID", "SESSION_SECRET", "ALLOWED_EMAILS");
  const { credential } = await request.json().catch(() => ({}));
  if (!credential) throw new HttpError(400, "credential missing");
  const claims = await verifyGoogleIdToken(credential, env);
  if (!claims) throw new HttpError(401, "Google sign-in could not be verified");
  const allowed = env.ALLOWED_EMAILS.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const email = String(claims.email || "").toLowerCase();
  if (!claims.email_verified || !allowed.includes(email)) throw new HttpError(403, `${email || "That account"} is not on the vault's list`);
  const n = String(claims.given_name || claims.name || email.split("@")[0]).slice(0, 40);
  const token = await signToken({ p: "session", e: email, n, x: Date.now() + SESSION_DAYS * 86400 * 1000 }, env.SESSION_SECRET);
  return json({ token, email, name: claims.given_name || claims.name || email.split("@")[0] });
}

async function requireSession(request, env) {
  need(env, "SESSION_SECRET", "ALLOWED_EMAILS");
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i);
  const data = m && (await verifyToken(m[1], env.SESSION_SECRET));
  if (!data || data.p !== "session") throw new HttpError(401, "sign in again");
  // Taking someone off ALLOWED_EMAILS locks them out straight away.
  const allowed = env.ALLOWED_EMAILS.split(",").map((s) => s.trim().toLowerCase());
  if (!allowed.includes(data.e)) throw new HttpError(401, "sign in again");
  return { email: data.e, name: data.n || data.e.split("@")[0] };
}

let jwksCache = null; // { keys, at }

async function googleKeys(force) {
  if (!force && jwksCache && Date.now() - jwksCache.at < 3600 * 1000) return jwksCache.keys;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new HttpError(502, "could not fetch Google's signing keys");
  jwksCache = { keys: (await res.json()).keys || [], at: Date.now() };
  return jwksCache.keys;
}

export async function verifyGoogleIdToken(jwt, env) {
  const parts = String(jwt).split(".");
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(b64urlDecodeText(parts[0]));
    claims = JSON.parse(b64urlDecodeText(parts[1]));
  } catch { return null; }
  if (header.alg !== "RS256") return null;
  let jwk = (await googleKeys(false)).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await googleKeys(true)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!ok) return null;
  const now = Date.now() / 1000;
  if (claims.aud !== env.GOOGLE_CLIENT_ID) return null;
  if (claims.iss !== "accounts.google.com" && claims.iss !== "https://accounts.google.com") return null;
  if (!(claims.exp > now - 60)) return null;
  return claims;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signToken(data, secret) {
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(data)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body));
  return body + "." + b64urlEncode(new Uint8Array(sig));
}

export async function verifyToken(token, secret) {
  const [body, sig] = String(token).split(".");
  if (!body || !sig) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), b64urlToBytes(sig), new TextEncoder().encode(body));
  } catch { return null; }
  if (!ok) return null;
  const data = JSON.parse(b64urlDecodeText(body));
  return data.x > Date.now() ? data : null;
}

// ------------------------------------------------------------- Google client

class Google {
  // calls: how many requests this invocation has sent to Google. A Worker invocation may only send so many
  // ("Too many subrequests", 2026-12-20); the two answers that list every file (/api/state and /export/manifest)
  // report the count as googleCalls, so how near the limit the vault is can be read instead of guessed.
  constructor(env) { this.env = env; this.kv = kvOf(env); this.cfg = null; this.calls = 0; }

  async accessToken(force) {
    if (!force) {
      const cached = JSON.parse((await this.kv.get("google:access")) || "null");
      if (cached && cached.x > Date.now()) return cached.t;
    }
    const refresh = await this.kv.get("google:refresh");
    if (!refresh) throw new HttpError(503, "The vault's Google account is not connected yet (the owner opens /setup on the worker).");
    this.calls++;
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.env.GOOGLE_CLIENT_ID,
        client_secret: this.env.GOOGLE_CLIENT_SECRET,
        refresh_token: refresh,
        grant_type: "refresh_token",
      }),
    });
    const tok = await res.json();
    if (!res.ok) {
      if (tok.error === "invalid_grant") {
        throw new HttpError(503, "Google revoked the vault's access (or the app is still in Testing mode). The owner opens /setup on the worker again.");
      }
      throw new HttpError(502, "Google token refresh failed: " + (tok.error_description || tok.error || res.status));
    }
    await this.kv.put("google:access", JSON.stringify({ t: tok.access_token, x: Date.now() + (tok.expires_in - 120) * 1000 }));
    return tok.access_token;
  }

  // Any Google API call. Retries once with a fresh token on 401.
  async call(url, init = {}, raw = false) {
    for (let attempt = 0; ; attempt++) {
      const token = await this.accessToken(attempt > 0);
      const headers = new Headers(init.headers || {});
      headers.set("Authorization", "Bearer " + token);
      this.calls++;
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401 && attempt === 0) continue;
      if (raw) return res;
      const text = await res.text();
      const body = text ? JSON.parse(text) : {};
      if (!res.ok) {
        const msg = (body.error && (body.error.message || body.error)) || res.statusText;
        throw new HttpError(res.status === 404 ? 404 : 502, `Google: ${msg}`);
      }
      return body;
    }
  }

  async listFiles(q, fields = FILE_FIELDS) {
    const out = [];
    let pageToken = "";
    do {
      const u = new URL(DRIVE + "/files");
      u.search = new URLSearchParams({ q, fields: `nextPageToken,files(${fields})`, pageSize: "1000", spaces: "drive", ...(pageToken ? { pageToken } : {}) }).toString();
      const res = await this.call(u.toString());
      out.push(...(res.files || []));
      pageToken = res.nextPageToken || "";
    } while (pageToken);
    return out;
  }

  createFolder(name, parent, appProperties) {
    return this.call(`${DRIVE}/files?fields=${FILE_FIELDS}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: parent ? [parent] : undefined, appProperties }),
    });
  }

  // Create a file with content, or replace an existing file's content (Drive
  // keeps the old content in the file's version history).
  upload({ id, name, mimeType, parents, appProperties, data }) {
    const boundary = "ahsvault" + crypto.randomUUID().replace(/-/g, "");
    const meta = id ? { name, mimeType, appProperties } : { name, mimeType, parents, appProperties };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`, data, `\r\n--${boundary}--`,
    ]);
    const url = id
      ? `${UPLOAD}/files/${id}?uploadType=multipart&fields=${FILE_FIELDS}`
      : `${UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`;
    return this.call(url, {
      method: id ? "PATCH" : "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  patchFile(id, meta) {
    return this.call(`${DRIVE}/files/${id}?fields=${FILE_FIELDS}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(meta),
    });
  }

  sheetsGet(ranges) {
    const u = new URL(`${SHEETS}/${this.cfg.sheetId}/values:batchGet`);
    for (const r of ranges) u.searchParams.append("ranges", r);
    u.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
    return this.call(u.toString()).then((r) => (r.valueRanges || []).map((v) => v.values || []));
  }

  sheetsUpdate(data) {
    return this.call(`${SHEETS}/${this.cfg.sheetId}/values:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ valueInputOption: "RAW", data }),
    });
  }

  sheetsClear(ranges) {
    return this.call(`${SHEETS}/${this.cfg.sheetId}/values:batchClear`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ranges }),
    });
  }

  // Adds rows under a tab's last row, always from column A. Google appends after
  // the "table" it finds in the range, starting at that table's first column; a
  // range of A:J let an empty column (Characters' Lore) split it in two, and new
  // characters landed in J–S with no ID in A. Searching column A alone pins it.
  sheetsAppend(range, rows) {
    const tab = range.slice(0, range.lastIndexOf("!"));
    return this.call(`${SHEETS}/${this.cfg.sheetId}/values/${encodeURIComponent(tab + "!A:A")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values: rows }),
    });
  }

  // Folder and Sheet ids, made on first use. `fresh` looks them up in Drive
  // again instead of trusting KV (used by /setup).
  async setup(fresh = false) {
    if (this.cfg) return this.cfg;
    if (!fresh) {
      const saved = JSON.parse((await this.kv.get("cfg")) || "null");
      if (saved) return (this.cfg = saved);
    }
    const find = async (role) => (await this.listFiles(
      `appProperties has { key='ahsvault' and value='${role}' } and trashed=false`))[0];
    const root = (await find("root")) || (await this.createFolder(ROOT_NAME, null, { ahsvault: "root" }));
    const chars = (await find("characters")) || (await this.createFolder("Characters", root.id, { ahsvault: "characters" }));
    let sheet = await find("sheet");
    if (!sheet) {
      sheet = await this.call(`${DRIVE}/files?fields=${FILE_FIELDS}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: SHEET_NAME, mimeType: "application/vnd.google-apps.spreadsheet", parents: [root.id], appProperties: { ahsvault: "sheet" } }),
      });
      this.cfg = { rootId: root.id, charsId: chars.id, sheetId: sheet.id };
      await this.formatSheet();
    }
    this.cfg = { rootId: root.id, charsId: chars.id, sheetId: sheet.id };
    await this.kv.put("cfg", JSON.stringify(this.cfg));
    return this.cfg;
  }

  async formatSheet() {
    const info = await this.call(`${SHEETS}/${this.cfg.sheetId}?fields=sheets.properties`);
    const firstId = info.sheets[0].properties.sheetId;
    const header = (sheetId, n) => ({
      repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: n },
        cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.93, green: 0.91, blue: 0.97 } } },
        fields: "userEnteredFormat(textFormat,backgroundColor)",
      },
    });
    const list = (sheetId, col, values) => ({
      setDataValidation: {
        range: { sheetId, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
        rule: { condition: { type: "ONE_OF_LIST", values: values.map((v) => ({ userEnteredValue: String(v) })) }, strict: true, showCustomUi: true },
      },
    });
    const text = (sheetId, col) => ({ // keep "1-1" as text, never a date
      repeatCell: {
        range: { sheetId, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
        cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } }, fields: "userEnteredFormat.numberFormat",
      },
    });
    await this.call(`${SHEETS}/${this.cfg.sheetId}:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [
        { updateSheetProperties: { properties: { sheetId: firstId, title: "Characters", gridProperties: { frozenRowCount: 1 } }, fields: "title,gridProperties.frozenRowCount" } },
        { addSheet: { properties: { sheetId: 101, title: "Scenes", gridProperties: { frozenRowCount: 1 } } } },
        { addSheet: { properties: { sheetId: 102, title: "Lines", gridProperties: { frozenRowCount: 1 } } } },
        header(firstId, CHAR_COLS.length), header(101, SCENE_COLS.length), header(102, LINE_COLS.length),
        list(firstId, 2, ELEMENTS), list(firstId, 3, CLASSES), list(firstId, 4, [1, 2, 3, 4, 5]), list(101, 1, PHASES), list(102, 1, PHASES),
        text(101, 0), text(102, 0),
      ] }),
    });
    await this.sheetsUpdate([
      { range: "Characters!A1", values: [CHAR_COLS] },
      { range: "Scenes!A1", values: [SCENE_COLS] },
      { range: "Lines!A1", values: [LINE_COLS] },
    ]);
  }
}

// ----------------------------------------------------------------- the vault

export function slugify(name) {
  const s = String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return s.slice(0, 40) || "hero";
}

const fileBase = (c) => `${c.id}_${slugify(c.name)}`;
const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const cell = (v) => (v === undefined || v === null ? "" : v);

function rowToChar(row) {
  const c = {};
  CHAR_KEYS.forEach((k, i) => { c[k] = cell(row[i]); });
  c.id = String(c.id);
  c.name = String(c.name);
  c.stars = Number(c.stars) || "";
  const sc = Number(c.scale);
  c.scale = sc >= SCALE_MIN && sc <= SCALE_MAX ? sc : 1;
  return c;
}
const charToRow = (c) => CHAR_KEYS.map((k) => cell(c[k]));

function cleanCharacter(input, existing = {}) {
  const str = (v, max = 2000) => String(v === undefined ? "" : v).trim().slice(0, max);
  const c = { ...existing };
  for (const k of ["name", "sect"]) {
    if (input[k] !== undefined) c[k] = str(input[k], k === "name" ? 60 : 2000);
  }
  if (input.lore !== undefined) {
    const lore = String(input.lore === null ? "" : input.lore).replace(/\s+$/, "");
    if (lore.length > LORE_MAX) throw new HttpError(400, `Lore is limited to ${LORE_MAX.toLocaleString("en-US")} characters (this is ${lore.length.toLocaleString("en-US")})`);
    c.lore = lore;
  }
  if (input.element !== undefined) {
    const e = str(input.element).toLowerCase();
    if (e && !ELEMENTS.includes(e)) throw new HttpError(400, "element must be one of " + ELEMENTS.join(", "));
    c.element = e;
  }
  if (input.class !== undefined) {
    const k = str(input.class).toLowerCase().replace(/\s+/g, " ");
    if (k && !CLASSES.includes(k)) throw new HttpError(400, "class must be one of " + CLASSES.join(", "));
    c.class = k;
  }
  if (input.stars !== undefined) {
    const s = input.stars === "" ? "" : Number(input.stars);
    if (s !== "" && !(Number.isInteger(s) && s >= 1 && s <= 5)) throw new HttpError(400, "stars must be 1 to 5");
    c.stars = s;
  }
  if (input.scale !== undefined) {
    const s = input.scale === "" || input.scale === null ? 1 : Number(input.scale);
    if (!(Number.isFinite(s) && s >= SCALE_MIN && s <= SCALE_MAX)) throw new HttpError(400, `scale must be ${SCALE_MIN} to ${SCALE_MAX}`);
    c.scale = Math.round(s * 100) / 100;
  }
  if (!c.name) throw new HttpError(400, "a character needs a name");
  if (c.name === MC_PLAYER || /^m-\d+$/i.test(c.name)) throw new HttpError(400, `${c.name} is kept for the MC portraits: pick another name`);
  return c;
}

// Once per Sheet: Sheets made before the kit builder have Skill 1–3,
// Positional Passive and Hero Passive in G–K. Any text in them is copied to an
// "Old skill text" tab first, then the five columns are deleted so Created By,
// Updated and Lore move up to G–I.
async function dropSkillColumns(g) {
  await g.setup();
  if (g.cfg.charsNoSkills) return;
  const [head] = await g.sheetsGet(["Characters!A1:N1"]);
  const h = (head[0] || []).map((x) => String(x));
  if (OLD_SKILL_COLS.every((name, i) => h[6 + i] === name)) {
    const [old] = await g.sheetsGet(["Characters!A2:K"]);
    const kept = old.filter((r) => r[0] && r.slice(6, 11).some((v) => String(v === undefined ? "" : v).trim()));
    if (kept.length) {
      await ensureTab(g, "Old skill text", ["ID", "Name", ...OLD_SKILL_COLS]);
      await g.sheetsAppend("Old skill text!A:G", kept.map((r) => [r[0], r[1] || "", ...[6, 7, 8, 9, 10].map((i) => (r[i] === undefined ? "" : r[i]))]));
    }
    const info = await g.call(`${SHEETS}/${g.cfg.sheetId}?fields=sheets.properties`);
    const tab = info.sheets.find((s) => s.properties.title === "Characters");
    await g.call(`${SHEETS}/${g.cfg.sheetId}:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ deleteDimension: { range: { sheetId: tab.properties.sheetId, dimension: "COLUMNS", startIndex: 6, endIndex: 11 } } }] }),
    });
    await logChange(g, { area: "Characters", action: "edited", target: "Characters tab",
      summary: `Removed the Skill 1–3, Positional Passive and Hero Passive columns from the Characters tab${kept.length ? ` (text from ${kept.length} hero${kept.length === 1 ? "" : "es"} copied to the Old skill text tab)` : ""}` });
  }
  g.cfg = { ...g.cfg, charsNoSkills: true };
  await g.kv.put("cfg", JSON.stringify(g.cfg));
}

async function readAll(g) {
  await g.setup();
  await dropSkillColumns(g);
  const [chars, scenes, lines] = await g.sheetsGet(["Characters!A2:J", "Scenes!A2:N", "Lines!A2:G"]);
  return {
    characters: chars.filter((r) => r[0]).map(rowToChar),
    scenes: scenes.filter((r) => r[0]).map((r) => ({
      ...readNarrationKey(r),
      ...(r[13] ? { wave: JSON.parse(String(r[13])) } : {}),
      slots: Object.fromEntries(SCENE_SLOTS.map((s, i) => [s, String(cell(r[2 + i]))])),
      comments: String(cell(r[8])), submittedBy: String(cell(r[9])), updated: String(cell(r[10])), background: String(cell(r[11])),
      status: SCENE_STATUSES.includes(String(cell(r[12]))) ? String(cell(r[12])) : "draft",
    })),
    lines: lines.filter((r) => r[0]).map((r) => ({
      ...readNarrationKey(r), n: Number(r[2]) || 0, speaker: String(cell(r[3])), text: String(cell(r[4])),
      emoter: String(cell(r[5])), emote: String(cell(r[6])),
    })),
  };
}

async function listAssets(g, char, slot) {
  let q = "appProperties has { key='ahsvault' and value='asset' } and trashed=false";
  if (char) q += ` and appProperties has { key='char' and value='${String(char).replace(/[^A-Za-z0-9_-]/g, "")}' }`;
  if (slot) q += ` and appProperties has { key='slot' and value='${String(slot).replace(/[^A-Za-z0-9_-]/g, "")}' }`;
  const files = await g.listFiles(q, LIST_FIELDS);
  return files.map((f) => ({
    id: f.id, name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime, size: Number(f.size) || 0,
    char: f.appProperties.char, slot: f.appProperties.slot, kind: f.appProperties.kind,
    ...(f.appProperties.kind === "image" ? { width: +f.appProperties.width || 0, height: +f.appProperties.height || 0 } : {}),
    meta: f.appProperties.kind === "sheet" ? {
      columns: +f.appProperties.columns || 1, rows: +f.appProperties.rows || 1, frames: +f.appProperties.frames || 1,
      frameWidth: +f.appProperties.frameWidth || 0, frameHeight: +f.appProperties.frameHeight || 0,
      fps: +f.appProperties.fps || 12, loop: f.appProperties.loop !== "false",
      ...(f.appProperties.releaseFrame != null ? { releaseFrame: +f.appProperties.releaseFrame } : {}),
      ...Object.fromEntries(FX_META.filter((k) => f.appProperties[k] !== undefined).map((k) => [k, +f.appProperties[k] || 0])),
    } : undefined,
  }));
}

async function getState(g) {
  const [data, assets, kits, fx, clipRequests, mc, env, bosses] = await Promise.all([readAll(g), g.setup().then(() => listAssets(g)), listKits(g).then((r) => r.kits), readFx(g).catch(() => []), readClipRequests(g), readMc(g), readEnv(g), readBosses(g)]);
  return {
    ...data,
    mc,
    bosses: bosses.map(({ row, ...x }) => x),
    env: env.map(({ row, ...x }) => x),
    assets,
    kits,
    // When each hero's effect recipes were last saved, and who asked for new preview clips: a clip older than its
    // kit or recipes is out of date.
    fxStamps: Object.fromEntries(fx.filter((x) => x.updated).map((x) => [x.char, x.updated])),
    clipRequests,
    googleCalls: g.calls,
    links: {
      folder: `https://drive.google.com/drive/folders/${g.cfg.rootId}`,
      sheet: `https://docs.google.com/spreadsheets/d/${g.cfg.sheetId}`,
    },
  };
}

async function createCharacter(g, input, user) {
  const { characters } = await readAll(g);
  const next = characters.reduce((m, c) => Math.max(m, Number(String(c.id).replace(/\D/g, "")) || 0), 0) + 1;
  const c = cleanCharacter(input, { id: "c" + String(next).padStart(3, "0"), createdBy: user });
  if (characters.some((o) => o.name.toLowerCase() === c.name.toLowerCase())) throw new HttpError(409, `There is already a character named ${c.name}`);
  c.updated = now();
  const folder = await g.createFolder(fileBase(c), g.cfg.charsId, { ahsvault: "charfolder", char: c.id });
  await g.sheetsAppend("Characters!A:J", [charToRow(c)]);
  const bits = [c.element, c.stars ? c.stars + "★" : "", c.sect].filter(Boolean).join(", ");
  await logChange(g, { area: "Characters", action: "created", target: c.id, summary: `Created ${c.name}${bits ? ` (${bits})` : ""}`, link: `#/c/${c.id}` });
  return { character: c, folderId: folder.id };
}

// ------------------------------------------------------------------ MC portraits
//
// One row per portrait on the Sheet's MC tab; its art sits in Drive under MC/<id>/, uploaded and listed like a
// hero's (the same asset tags, with the portrait's code where a hero's id goes).

async function readMc(g) {
  await ensureTab(g, "MC", MC_COLS);
  const [rows] = await g.sheetsGet(["MC!A2:D"]);
  return rows.map((r, i) => ({ row: i + 2, id: String(cell(r[0])), name: String(cell(r[1])), createdBy: String(cell(r[2])), updated: String(cell(r[3])) }))
    .filter((m) => isMcId(m.id));
}
const mcToRow = (m) => [m.id, m.name, m.createdBy, m.updated];
const mcName = (v) => String(v === undefined || v === null ? "" : v).trim().slice(0, 60);

// The Drive folder the portraits' folders live in, made the first time one is added.
async function mcRoot(g) {
  await g.setup();
  if (g.cfg.mcId) return g.cfg.mcId;
  const found = await g.listFiles("appProperties has { key='ahsvault' and value='mcroot' } and trashed=false");
  const folder = found[0] || await g.createFolder("MC", g.cfg.rootId, { ahsvault: "mcroot" });
  g.cfg = { ...g.cfg, mcId: folder.id };
  await g.kv.put("cfg", JSON.stringify(g.cfg));
  return folder.id;
}

async function createMc(g, input, user) {
  const list = await readMc(g);
  const next = list.reduce((m, o) => Math.max(m, Number(o.id.replace(/\D/g, "")) || 0), 0) + 1;
  const m = { id: "m-" + String(next).padStart(3, "0"), name: mcName(input && input.name), createdBy: user, updated: now() };
  const folder = await g.createFolder(m.id, await mcRoot(g), { ahsvault: "charfolder", char: m.id });
  await g.sheetsAppend("MC!A:D", [mcToRow(m)]);
  await logChange(g, { area: "MC", action: "created", target: m.id, summary: `Added portrait ${m.id}${m.name ? ` (${m.name})` : ""}`, link: `#/mc/${m.id}` });
  return { mc: m, folderId: folder.id };
}

async function updateMc(g, id, input) {
  const list = await readMc(g);
  const old = list.find((o) => o.id === id);
  if (!old) throw new HttpError(404, "no portrait " + id);
  const m = { ...old, name: mcName(input && input.name), updated: now() };
  await g.sheetsUpdate([{ range: `MC!A${old.row}:D${old.row}`, values: [mcToRow(m)] }]);
  if (m.name !== old.name) await logChange(g, { area: "MC", action: "renamed", target: id, summary: `${id}: ${old.name || "no name"} → ${m.name || "no name"}`, link: `#/mc/${id}` });
  const { row, ...out } = m;
  return { mc: out };
}

// Removes a portrait: its row, and its art to the Drive trash (so the code's next owner doesn't inherit it).
// Narration that names it keeps the code.
async function deleteMc(g, id) {
  const list = await readMc(g);
  const old = list.find((o) => o.id === id);
  if (!old) throw new HttpError(404, "no portrait " + id);
  const info = await g.call(`${SHEETS}/${g.cfg.sheetId}?fields=sheets.properties`);
  const tab = info.sheets.find((x) => x.properties.title === "MC");
  await g.call(`${SHEETS}/${g.cfg.sheetId}:batchUpdate`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ deleteDimension: { range: { sheetId: tab.properties.sheetId, dimension: "ROWS", startIndex: old.row - 1, endIndex: old.row } } }] }) });
  const files = await g.listFiles(`appProperties has { key='char' and value='${id}' } and trashed=false`);
  // The folder goes last: trashing it first would take its files out of reach of the list above on a retry.
  for (const f of files.sort((a, b) => (a.mimeType === FOLDER_MIME) - (b.mimeType === FOLDER_MIME))) await g.patchFile(f.id, { trashed: true });
  await logChange(g, { area: "MC", action: "deleted", target: id, summary: `Deleted portrait ${id}${old.name ? ` (${old.name})` : ""}; its art went to the Drive trash`, link: "#/mc" });
  return { ok: true, deleted: id, trashed: files.length };
}

// ------------------------------------------------------------------ Bosses
//
// One row per boss on the Sheet's Bosses tab, with its three stages' kits as JSON (the hero kit format). Each
// stage's art sits in Drive under Bosses/<id>/<id>-<stage>/, uploaded and listed like a hero's, with the stage's
// code (b-001-2) where a hero's id goes.

const parseKit = (text) => { try { const k = JSON.parse(String(text || "")); return k && typeof k === "object" ? k : null; } catch { return null; } };

async function readBosses(g) {
  await ensureTab(g, "Bosses", BOSS_COLS);
  const [rows] = await g.sheetsGet(["Bosses!A2:G"]);
  return rows.map((r, i) => ({ row: i + 2, id: String(cell(r[0])), name: String(cell(r[1])), createdBy: String(cell(r[2])), updated: String(cell(r[3])),
    kits: BOSS_STAGES.map((n) => parseKit(cell(r[3 + n]))) }))
    .filter((b) => isBossId(b.id));
}
const bossToRow = (b) => [b.id, b.name, b.createdBy, b.updated, ...BOSS_STAGES.map((n) => (b.kits[n - 1] ? JSON.stringify(b.kits[n - 1]) : ""))];
const bossName = (v) => String(v === undefined || v === null ? "" : v).trim().slice(0, 60);
const bossOut = ({ row, ...b }) => b;

// The Drive folder the bosses' folders live in, made the first time one is added.
async function bossRoot(g) {
  await g.setup();
  if (g.cfg.bossesId) return g.cfg.bossesId;
  const found = await g.listFiles("appProperties has { key='ahsvault' and value='bossroot' } and trashed=false");
  const folder = found[0] || await g.createFolder("Bosses", g.cfg.rootId, { ahsvault: "bossroot" });
  g.cfg = { ...g.cfg, bossesId: folder.id };
  await g.kv.put("cfg", JSON.stringify(g.cfg));
  return folder.id;
}
// A boss's own folder (its stages' folders go inside), made again if it was lost.
async function bossFolder(g, id) {
  const found = await g.listFiles(`appProperties has { key='char' and value='${id}' } and appProperties has { key='ahsvault' and value='bossfolder' } and trashed=false`);
  return found[0] || g.createFolder(id, await bossRoot(g), { ahsvault: "bossfolder", char: id });
}

async function createBoss(g, input, user) {
  const list = await readBosses(g);
  const next = list.reduce((m, o) => Math.max(m, Number(o.id.replace(/\D/g, "")) || 0), 0) + 1;
  const b = { id: "b-" + String(next).padStart(3, "0"), name: bossName(input && input.name), createdBy: user, updated: now(), kits: [null, null, null] };
  await bossFolder(g, b.id);
  await g.sheetsAppend("Bosses!A:G", [bossToRow(b)]);
  await logChange(g, { area: "Bosses", action: "created", target: b.id, summary: `Added boss ${b.id}${b.name ? ` (${b.name})` : ""}`, link: `#/bosses/${b.id}` });
  return { boss: b };
}

async function updateBoss(g, id, input) {
  const list = await readBosses(g);
  const old = list.find((o) => o.id === id);
  if (!old) throw new HttpError(404, "no boss " + id);
  const b = { ...old, name: bossName(input && input.name), updated: now() };
  await g.sheetsUpdate([{ range: `Bosses!A${old.row}:G${old.row}`, values: [bossToRow(b)] }]);
  if (b.name !== old.name) await logChange(g, { area: "Bosses", action: "renamed", target: id, summary: `${id}: ${old.name || "no name"} → ${b.name || "no name"}`, link: `#/bosses/${id}` });
  return { boss: bossOut(b) };
}

// Saves one stage's kit ({ kit }, the hero kit format; { kit: null } clears it).
async function saveBossKit(g, id, stage, body, user) {
  const n = Number(stage);
  if (!BOSS_STAGES.includes(n)) throw new HttpError(400, "a boss has stages 1, 2 and 3");
  const list = await readBosses(g);
  const old = list.find((o) => o.id === id);
  if (!old) throw new HttpError(404, "no boss " + id);
  const kit = (body || {}).kit;
  if (kit !== null && (!kit || typeof kit !== "object" || Array.isArray(kit) || typeof kit.skills !== "object")) throw new HttpError(400, "send the kit as { kit: { skills, passive, positional } }");
  if (kit && JSON.stringify(kit).length > KIT_MAX) throw new HttpError(413, "that kit is too big to save");
  const b = { ...old, kits: old.kits.map((k, i) => (i === n - 1 ? kit : k)), updated: now() };
  await g.sheetsUpdate([{ range: `Bosses!A${old.row}:G${old.row}`, values: [bossToRow(b)] }]);
  await logChange(g, { area: "Bosses", action: kit ? (old.kits[n - 1] ? "edited kit" : "built kit") : "cleared kit", target: id,
    summary: `${kit ? (old.kits[n - 1] ? "Edited" : "Built") : "Cleared"} ${old.name || id}'s stage ${n} kit`, link: `#/bosses/${id}`, by: user });
  return { boss: bossOut(b) };
}

// Removes a boss: its row (and so its kits), and every stage's art to the Drive trash.
async function deleteBoss(g, id) {
  const list = await readBosses(g);
  const old = list.find((o) => o.id === id);
  if (!old) throw new HttpError(404, "no boss " + id);
  const info = await g.call(`${SHEETS}/${g.cfg.sheetId}?fields=sheets.properties`);
  const tab = info.sheets.find((x) => x.properties.title === "Bosses");
  await g.call(`${SHEETS}/${g.cfg.sheetId}:batchUpdate`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ deleteDimension: { range: { sheetId: tab.properties.sheetId, dimension: "ROWS", startIndex: old.row - 1, endIndex: old.row } } }] }) });
  let files = [];
  for (const owner of [...BOSS_STAGES.map((n) => `${id}-${n}`), id])
    files = files.concat(await g.listFiles(`appProperties has { key='char' and value='${owner}' } and trashed=false`));
  // Folders go last: trashing one first would take its files out of reach of the lists above on a retry.
  for (const f of files.sort((a, b) => (a.mimeType === FOLDER_MIME) - (b.mimeType === FOLDER_MIME))) await g.patchFile(f.id, { trashed: true });
  await logChange(g, { area: "Bosses", action: "deleted", target: id, summary: `Deleted boss ${id}${old.name ? ` (${old.name})` : ""}; its art went to the Drive trash`, link: "#/bosses" });
  return { ok: true, deleted: id, trashed: files.length };
}

// ------------------------------------------------------------------ Environments
//
// One row per background on the Sheet's Environments tab; its picture (full resolution, as uploaded) and a small
// WebP preview sit in Drive under Environments/, tagged like any asset with the environment's code as the char.

async function readEnv(g) {
  await ensureTab(g, "Environments", ENV_COLS);
  const [rows] = await g.sheetsGet(["Environments!A2:E"]);
  return rows.map((r, i) => ({ row: i + 2, id: String(cell(r[0])), name: String(cell(r[1])), file: String(cell(r[2])), createdBy: String(cell(r[3])), updated: String(cell(r[4])) }))
    .filter((e) => isEnvId(e.id));
}
const envToRow = (e) => [e.id, e.name, e.file, e.createdBy, e.updated];
const envName = (v) => String(v === undefined || v === null ? "" : v).trim().slice(0, 60);

async function envRoot(g) {
  await g.setup();
  if (g.cfg.envId) return g.cfg.envId;
  const found = await g.listFiles("appProperties has { key='ahsvault' and value='envroot' } and trashed=false");
  const folder = found[0] || await g.createFolder("Environments", g.cfg.rootId, { ahsvault: "envroot" });
  g.cfg = { ...g.cfg, envId: folder.id };
  await g.kv.put("cfg", JSON.stringify(g.cfg));
  return folder.id;
}

async function createEnv(g, input, user) {
  const list = await readEnv(g);
  const name = envName(input && input.name);
  if (!name) throw new HttpError(400, "an environment needs a name");
  if (list.some((o) => o.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `There is already an environment named ${name}`);
  const next = list.reduce((m, o) => Math.max(m, Number(o.id.replace(/\D/g, "")) || 0), 0) + 1;
  const e = { id: "e-" + String(next).padStart(3, "0"), name, file: "", createdBy: user, updated: now() };
  await g.sheetsAppend("Environments!A:E", [envToRow(e)]);
  await logChange(g, { area: "Environments", action: "created", target: e.id, summary: `Added environment ${e.id} (${e.name})`, link: `#/env/${e.id}` });
  return { env: e };
}

async function updateEnv(g, id, input) {
  const list = await readEnv(g);
  const old = list.find((o) => o.id === id);
  if (!old) throw new HttpError(404, "no environment " + id);
  const name = envName(input && input.name);
  if (!name) throw new HttpError(400, "an environment needs a name");
  if (list.some((o) => o.id !== id && o.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `There is already an environment named ${name}`);
  const e = { ...old, name, updated: now() };
  await g.sheetsUpdate([{ range: `Environments!A${old.row}:E${old.row}`, values: [envToRow(e)] }]);
  if (e.name !== old.name) await logChange(g, { area: "Environments", action: "renamed", target: id, summary: `${id}: ${old.name} → ${e.name}`, link: `#/env/${id}` });
  const { row, ...out } = e;
  return { env: out };
}

// The picture, replaced in place: any size up to 30 MB, kept exactly as sent. The page sends a small WebP beside it
// for the tab's tiles.
async function uploadEnvImage(g, id, form, user) {
  const list = await readEnv(g);
  const e = list.find((o) => o.id === id);
  if (!e) throw new HttpError(404, "no environment " + id);
  const img = form.get("image");
  if (!img || typeof img === "string") throw new HttpError(400, "image missing");
  const ext = PORTRAIT_TYPES[img.type];
  if (!ext) throw new HttpError(400, "the picture must be PNG, JPEG or WebP");
  if (img.size > ENV_MAX) throw new HttpError(413, "the picture must be under 30 MB");
  const dim = (v) => { const x = Math.round(Number(v)); return x >= 1 && x <= 65536 ? String(x) : "0"; };
  const root = await envRoot(g);
  const existing = await listAssets(g, id, "image");
  const props = (kind, extra = {}) => ({ ahsvault: "asset", char: id, slot: "image", kind, ...extra });
  let prev = existing.find((f) => f.kind === "image");
  if (prev && !prev.name.endsWith("." + ext)) { await g.patchFile(prev.id, { trashed: true }); prev = null; } // another format: a new file
  const out = [await g.upload({ id: prev && prev.id, parents: [root], name: `${id}.${ext}`, mimeType: img.type,
    appProperties: props("image", { width: dim(form.get("width")), height: dim(form.get("height")) }), data: img })];
  const oldPreview = existing.find((f) => f.kind === "preview");
  const preview = form.get("preview");
  if (preview && typeof preview !== "string") {
    if (preview.type !== "image/webp") throw new HttpError(400, "preview must be WebP");
    out.push(await g.upload({ id: oldPreview && oldPreview.id, parents: [root], name: `${id}_preview.webp`, mimeType: "image/webp", appProperties: props("preview"), data: preview }));
  } else if (oldPreview) await g.patchFile(oldPreview.id, { trashed: true }); // stale now
  const file = String(img.name || "").slice(0, 200);
  await g.sheetsUpdate([{ range: `Environments!A${e.row}:E${e.row}`, values: [envToRow({ ...e, file, updated: now() })] }]);
  await logChange(g, { area: "Environments", action: prev ? "replaced" : "uploaded", target: id,
    summary: `${prev ? "Replaced" : "Uploaded"} the picture for ${e.name} (${id}${+dim(form.get("width")) ? `, ${dim(form.get("width"))}×${dim(form.get("height"))}` : ""})`, link: `#/env/${id}`, drive: driveLink(out[0]) });
  return { files: out };
}

async function deleteEnv(g, id) {
  const list = await readEnv(g);
  const old = list.find((o) => o.id === id);
  if (!old) throw new HttpError(404, "no environment " + id);
  const info = await g.call(`${SHEETS}/${g.cfg.sheetId}?fields=sheets.properties`);
  const tab = info.sheets.find((x) => x.properties.title === "Environments");
  await g.call(`${SHEETS}/${g.cfg.sheetId}:batchUpdate`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ deleteDimension: { range: { sheetId: tab.properties.sheetId, dimension: "ROWS", startIndex: old.row - 1, endIndex: old.row } } }] }) });
  const files = await listAssets(g, id);
  for (const f of files) await g.patchFile(f.id, { trashed: true });
  await logChange(g, { area: "Environments", action: "deleted", target: id, summary: `Deleted environment ${id} (${old.name}); its picture went to the Drive trash`, link: "#/env" });
  return { ok: true, deleted: id, trashed: files.length };
}

// A skill's preview clip (a GIF of the skill as the game plays it), one per skill, replaced in place.
export const CLIPS = ["fx_s1", "fx_s2", "fx_s3", "fx_all"];
async function saveClip(g, id, slot, request) {
  if (!CLIPS.includes(slot)) throw new HttpError(400, "unknown clip " + slot);
  if (!/^c\d{1,6}$/.test(id)) throw new HttpError(400, "bad character id");
  const data = await request.arrayBuffer();
  const head = new Uint8Array(data.slice(0, 4));
  if (data.byteLength < 16 || String.fromCharCode(...head) !== "GIF8") throw new HttpError(400, "a clip must be a GIF");
  if (data.byteLength > 6 * 1024 * 1024) throw new HttpError(413, "a clip must be under 6 MB");
  await g.setup();
  const folder = await charFolder(g, id);
  if (!folder) throw new HttpError(404, "no art folder for " + id);
  const prev = (await listAssets(g, id, slot)).find((f) => f.kind === "clip");
  const f = await g.upload({ id: prev && prev.id, parents: [folder.id], name: `${folder.name}_${slot}.gif`, mimeType: "image/gif",
    appProperties: { ahsvault: "asset", char: id, slot, kind: "clip" }, data: new Blob([data], { type: "image/gif" }) });
  // A new clip answers the ask for one.
  const asks = await readClipRequests(g);
  if (asks[id]) { delete asks[id]; await g.kv.put("clipRequests", JSON.stringify(asks)); }
  return { id: f.id, replaced: !!prev };
}

// Asks for new clips: { "<charId>": { by, at } } in KV. Anyone signed in can ask; an upload for that hero clears it.
async function readClipRequests(g) {
  try { const o = JSON.parse((await g.kv.get("clipRequests")) || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; }
}

async function requestClips(g, id, user, on) {
  if (!/^c\d{1,6}$/.test(id)) throw new HttpError(400, "bad character id");
  const { characters } = await readAll(g);
  if (!characters.some((c) => c.id === id)) throw new HttpError(404, "no character " + id);
  const asks = await readClipRequests(g);
  if (on) asks[id] = { by: user, at: now() }; else delete asks[id];
  await g.kv.put("clipRequests", JSON.stringify(asks));
  return { clipRequests: asks };
}

// Which heroes' clips the Unity project should render: those with a kit and no clip at all, those whose oldest clip
// is older than the kit or its effect recipes, and those somebody asked for.
async function clipsTodo(g) {
  const [kits, fx, assets, asks] = await Promise.all([readKits(g), readFx(g).catch(() => []), g.setup().then(() => listAssets(g)), readClipRequests(g)]);
  const fxAt = Object.fromEntries(fx.map((x) => [x.char, x.updated || ""]));
  const oldest = {};
  for (const a of assets) if (a.kind === "clip" && (!oldest[a.char] || a.modifiedTime < oldest[a.char])) oldest[a.char] = a.modifiedTime;
  const t = (x) => Date.parse(x) || 0;
  const missing = [], stale = [];
  for (const k of kits) {
    if (!k.kit) continue;
    if (!oldest[k.char]) missing.push(k.char);
    else if (t(oldest[k.char]) < Math.max(t(k.updated), t(fxAt[k.char]))) stale.push(k.char);
  }
  return { missing, stale, requested: Object.keys(asks) };
}

async function charFolder(g, id) {
  const found = await g.listFiles(`appProperties has { key='char' and value='${id}' } and appProperties has { key='ahsvault' and value='charfolder' } and trashed=false`);
  return found[0] || null;
}

// Deletes a hero's row from Characters and its row from Kits (if any). Its art in Drive, its task cards and any
// narration lines naming it stay. The name must be sent too (?name=), so a stale id can't delete the wrong hero.
async function deleteCharacter(g, id, name) {
  const [data, kits, fxRows] = await Promise.all([readAll(g), readKits(g), readFx(g)]);
  const idx = data.characters.findIndex((c) => c.id === id);
  if (idx < 0) throw new HttpError(404, "no character " + id);
  const c = data.characters[idx];
  if (String(name || "").toLowerCase() !== c.name.toLowerCase()) throw new HttpError(400, "send the hero's name (?name=) to confirm");
  const info = await g.call(`${SHEETS}/${g.cfg.sheetId}?fields=sheets.properties`);
  const tabId = (t) => info.sheets.find((x) => x.properties.title === t).properties.sheetId;
  const kit = kits.find((k) => k.char === id);
  // Rows are deleted bottom-up per tab, so one index never shifts another.
  const requests = [{ deleteDimension: { range: { sheetId: tabId("Characters"), dimension: "ROWS", startIndex: idx + 1, endIndex: idx + 2 } } }];
  if (kit) requests.push({ deleteDimension: { range: { sheetId: tabId("Kits"), dimension: "ROWS", startIndex: kit.row - 1, endIndex: kit.row } } });
  const fxRow = fxRows.find((x) => x.char === id);
  if (fxRow) requests.push({ deleteDimension: { range: { sheetId: tabId("Fx"), dimension: "ROWS", startIndex: fxRow.row - 1, endIndex: fxRow.row } } });
  await g.call(`${SHEETS}/${g.cfg.sheetId}:batchUpdate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requests }) });
  await logChange(g, { area: "Characters", action: "deleted", target: id,
    summary: `Deleted ${c.name} (${id}, ${c.stars}★ ${c.element}${c.sect ? ", " + c.sect : ""})${kit ? " and its kit" : ""}; art in Drive kept`, link: "#/" });
  return { ok: true, deleted: id, kit: !!kit };
}

// Gives a hero a new vault number. The name must be sent too, so a stale id can't move the wrong hero. Its Characters
// row keeps its place; the Kits row and task cards follow; its Drive folder and files are renamed and re-tagged.
async function renumberCharacter(g, id, body) {
  const to = String((body || {}).to || "").trim();
  if (!/^c\d{3,6}$/.test(to)) throw new HttpError(400, "the new number must look like c201");
  const [data, kits, tasks, fxRows] = await Promise.all([readAll(g), readKits(g), readTasks(g), readFx(g)]);
  const idx = data.characters.findIndex((c) => c.id === id);
  if (idx < 0) throw new HttpError(404, "no character " + id);
  const old = data.characters[idx];
  if (String(body.name || "").toLowerCase() !== old.name.toLowerCase()) throw new HttpError(400, "send the hero's name to confirm");
  if (data.characters.some((c) => c.id === to)) throw new HttpError(409, to + " is already taken");
  const c = { ...old, id: to, updated: now() };
  const writes = [{ range: `Characters!A${idx + 2}:J${idx + 2}`, values: [charToRow(c)] }];
  const kit = kits.find((k) => k.char === id);
  if (kit) writes.push({ range: `Kits!A${kit.row}`, values: [[to]] });
  const fxRow = fxRows.find((x) => x.char === id);
  if (fxRow) writes.push({ range: `Fx!A${fxRow.row}`, values: [[to]] });
  for (const t of tasks.filter((t) => t.char === id)) writes.push({ range: `Tasks!B${t.row}`, values: [[to]] });
  await g.sheetsUpdate(writes);
  const oldBase = fileBase(old), newBase = fileBase(c);
  const files = await g.listFiles(`appProperties has { key='char' and value='${id}' } and trashed=false`);
  for (const f of files) {
    const meta = { appProperties: { ...(f.appProperties || {}), char: to } };
    if (f.name.startsWith(oldBase)) meta.name = newBase + f.name.slice(oldBase.length);
    await g.patchFile(f.id, meta);
  }
  await logChange(g, { area: "Characters", action: "edited", target: to,
    summary: `Renumbered ${old.name}: ${id} → ${to}${kit ? " (with its kit)" : ""}`, link: `#/c/${to}` });
  return { character: c, files: files.length, kit: !!kit };
}

async function updateCharacter(g, id, input) {
  const data = await readAll(g);
  const idx = data.characters.findIndex((c) => c.id === id);
  if (idx < 0) throw new HttpError(404, "no character " + id);
  const old = data.characters[idx];
  const c = cleanCharacter(input, old);
  if (data.characters.some((o) => o.id !== id && o.name.toLowerCase() === c.name.toLowerCase())) throw new HttpError(409, `There is already a character named ${c.name}`);
  c.updated = now();
  const writes = [{ range: `Characters!A${idx + 2}:J${idx + 2}`, values: [charToRow(c)] }];
  // Sheets made before Lore or Scale existed get the header the first time it's written.
  if (input.lore !== undefined) writes.push({ range: "Characters!I1", values: [["Lore"]] });
  writes.push({ range: "Characters!J1", values: [["Scale"]] });

  if (c.name !== old.name) {
    // Keep file names and the narration in step with the new name.
    const oldBase = fileBase(old), newBase = fileBase(c);
    if (oldBase !== newBase) {
      const folder = await charFolder(g, id);
      if (folder) await g.patchFile(folder.id, { name: newBase });
      const files = await listAssets(g, id);
      for (const f of files) {
        if (f.name.startsWith(oldBase)) await g.patchFile(f.id, { name: newBase + f.name.slice(oldBase.length) });
      }
    }
    const scenes = data.scenes.map((s) => ({ ...s, slots: Object.fromEntries(Object.entries(s.slots).map(([k, v]) => [k, v === old.name ? c.name : v])) }));
    const lines = data.lines.map((l) => ({ ...l, speaker: l.speaker === old.name ? c.name : l.speaker, emoter: l.emoter === old.name ? c.name : l.emoter }));
    await writeNarration(g, scenes, lines, data);
    await renameInTasks(g, id, c.name);
  }
  await g.sheetsUpdate(writes);
  const FIELD = { element: "element", class: "class", stars: "stars", sect: "sect", lore: "lore", scale: "sprite scale" };
  const changed = Object.keys(FIELD).filter((k) => String(cell(old[k])) !== String(cell(c[k]))).map((k) => FIELD[k]);
  if (c.name !== old.name || changed.length) {
    const head = c.name !== old.name ? `Renamed ${old.name} → ${c.name}` : `Edited ${c.name}`;
    await logChange(g, { area: "Characters", action: c.name !== old.name ? "renamed" : "edited", target: id,
      summary: head + (changed.length ? (c.name !== old.name ? "; also " : ": ") + changed.join(", ") : ""), link: `#/c/${id}` });
  }
  return { character: c };
}

const SHEET_MIME = "image/png";
const PORTRAIT_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

async function uploadAsset(g, id, slot, form, user) {
  const mc = isMcId(id), boss = isBossStageId(id);
  if (!(mc ? MC_SLOTS : boss ? bossSlots(id) : SLOTS).includes(slot)) throw new HttpError(400, "unknown slot " + slot);
  if (!mc && !boss && !/^c\d{1,6}$/.test(id)) throw new HttpError(400, "bad character id");
  await g.setup();
  let folder = await charFolder(g, id);
  if (!folder && boss) {
    if (!(await readBosses(g)).some((o) => o.id === bossOfStage(id))) throw new HttpError(404, "no boss " + bossOfStage(id));
    folder = await g.createFolder(id, (await bossFolder(g, bossOfStage(id))).id, { ahsvault: "charfolder", char: id });
  }
  if (!folder && mc) {
    if (!(await readMc(g)).some((o) => o.id === id)) throw new HttpError(404, "no portrait " + id);
    folder = await g.createFolder(id, await mcRoot(g), { ahsvault: "charfolder", char: id });
  }
  if (!folder) { // folder lost: rebuild it from the Sheet
    const c = (await readAll(g)).characters.find((o) => o.id === id);
    if (!c) throw new HttpError(404, "no character " + id);
    folder = await g.createFolder(fileBase(c), g.cfg.charsId, { ahsvault: "charfolder", char: id });
  }
  const existing = await listAssets(g, id, slot);
  const base = `${folder.name}_${slot}`;
  const props = (kind, extra = {}) => ({ ahsvault: "asset", char: id, slot, kind, ...extra });
  const put = (kind, file) => {
    const prev = existing.find((f) => f.kind === kind);
    return g.upload({ id: prev && prev.id, parents: [file.parent || folder.id], name: file.name, mimeType: file.mimeType, appProperties: props(kind, file.props), data: file.data });
  };
  const out = [];

  // Single still images: the old portrait, and skill icons.
  if (slot === "portrait" || ICONS.includes(slot)) {
    const kind = slot === "portrait" ? "portrait" : "icon";
    const img = form.get("image");
    if (!img || typeof img === "string") throw new HttpError(400, "image missing");
    const ext = PORTRAIT_TYPES[img.type];
    if (!ext) throw new HttpError(400, `${kind} must be PNG, JPEG or WebP`);
    if (img.size > 5 * 1024 * 1024) throw new HttpError(413, `${kind} must be under 5 MB`);
    const prev = existing.find((f) => f.kind === kind);
    if (prev && !prev.name.endsWith("." + ext)) { // a different format: start a new file
      await g.patchFile(prev.id, { trashed: true });
      existing.splice(existing.indexOf(prev), 1);
    }
    const had = existing.some((f) => f.kind === kind);
    out.push(await put(kind, { name: `${base}.${ext}`, mimeType: img.type, data: img }));
    await logChange(g, { area: kind === "icon" ? "Skills" : "Art", action: had ? "replaced" : "uploaded", target: id,
      summary: `${had ? "Replaced" : "Uploaded"} ${kind === "icon" ? SLOT_LABEL[slot] : "the portrait"} for ${artName(form, id)}`,
      link: kind === "icon" ? `#/skills/builder/${id}` : `#/c/${id}`, drive: driveLink(out[0]) });
    return { files: out };
  }

  const sheet = form.get("sheet");
  if (!sheet || typeof sheet === "string") throw new HttpError(400, "sheet missing");
  if (sheet.type !== SHEET_MIME) throw new HttpError(400, "spritesheet must be a PNG");
  let meta;
  try { meta = JSON.parse(form.get("meta") || ""); } catch { throw new HttpError(400, "meta missing"); }
  const n = (v, lo, hi) => { const x = Math.round(Number(v)); if (!(x >= lo && x <= hi)) throw new HttpError(400, "bad meta"); return x; };
  const m = {
    character: id,
    animation: slot,
    frameWidth: n(meta.frameWidth, 1, 16384),
    frameHeight: n(meta.frameHeight, 1, 16384),
    columns: n(meta.columns, 1, 512),
    rows: n(meta.rows, 1, 512),
    frameCount: n(meta.frameCount, 1, 4096),
    fps: n(meta.fps, 1, 120),
    loop: meta.loop !== false,
    ...fxMeta(slot, meta, n),
    order: "left-to-right, top-to-bottom",
    source: { file: String(meta.source && meta.source.file || "").slice(0, 200), width: n(meta.source && meta.source.width, 1, 65536), height: n(meta.source && meta.source.height, 1, 65536), repacked: !!(meta.source && meta.source.repacked) },
    uploadedBy: user,
    uploaded: now(),
  };
  if (m.frameCount > m.columns * m.rows) throw new HttpError(400, "Frame count exceeds grid");
  if (meta.releaseFrame != null) m.releaseFrame = n(meta.releaseFrame, -1, m.frameCount - 1);
  const sheetProps = {
    releaseFrame: m.releaseFrame == null ? null : String(m.releaseFrame),
    columns: String(m.columns), rows: String(m.rows), frames: String(m.frameCount),
    frameWidth: String(m.frameWidth), frameHeight: String(m.frameHeight), fps: String(m.fps), loop: String(m.loop),
    ...Object.fromEntries(FX_META.filter((k) => m[k] !== undefined).map((k) => [k, String(m[k])])),
  };
  out.push(await put("sheet", { name: `${base}.png`, mimeType: SHEET_MIME, data: sheet, props: sheetProps }));
  out.push(await put("meta", { name: `${base}.json`, mimeType: "application/json", data: JSON.stringify(m, null, 2) + "\n" }));

  const preview = form.get("preview");
  if (preview && typeof preview !== "string") {
    if (preview.type !== "image/webp") throw new HttpError(400, "preview must be WebP");
    let pf = (await g.listFiles(`'${folder.id}' in parents and appProperties has { key='ahsvault' and value='previews' } and trashed=false`))[0];
    if (!pf) pf = await g.createFolder("previews", folder.id, { ahsvault: "previews", char: id });
    out.push(await put("preview", { name: `${base}.webp`, mimeType: "image/webp", data: preview, parent: pf.id }));
  } else {
    const old = existing.find((f) => f.kind === "preview"); // stale now
    if (old) await g.patchFile(old.id, { trashed: true });
  }
  const had = existing.some((f) => f.kind === "sheet");
  await logChange(g, { area: "Art", action: had ? "replaced" : "uploaded", target: id,
    summary: `${had ? "Replaced" : "Uploaded"} ${SLOT_LABEL[slot]} for ${mc ? id : boss ? `boss ${bossOfStage(id)} stage ${id.slice(-1)}` : artName(form, id)} (${m.frameCount} frames, ${m.fps} fps)`,
    link: mc ? `#/mc/${id}` : boss ? `#/bosses/${bossOfStage(id)}` : `#/c/${id}`, drive: driveLink(out[0]) });
  return { files: out };
}

// What a painted effect sheet (FX_ART) says beyond a plain sheet's meta, all in the sheet's own pixels: pivotX and
// pivotY, the point of a frame (from its top left; it can lie outside the frame) that stands on the caster's feet
// (back, front), on the caster's side of the gap (reach) or on the target's feet (hit); start, the frame of the
// skill's animation its first frame plays on; perFrame, how many of its pixels are as tall as one frame of the
// hero's own sheets; and for a reach: near, how far in front of the caster's feet it starts, span, the length of the
// gap it was drawn for, and far, how far short of the target's feet it ends. dash is 1 when the hero runs to its
// target in the skill's animation: the game moves it there first, and the sheets go with it.
const FX_META = ["pivotX", "pivotY", "start", "perFrame", "span", "near", "far", "dash"];
function fxMeta(slot, meta, n) {
  if (!FX_ART.includes(slot)) return {};
  return { pivotX: n(meta.pivotX, -16384, 16384), pivotY: n(meta.pivotY, -16384, 16384), start: n(meta.start, 0, 4096),
    perFrame: n(meta.perFrame, 1, 16384), span: n(meta.span || 0, 0, 16384), near: n(meta.near || 0, 0, 16384), far: n(meta.far || 0, 0, 16384), dash: n(meta.dash || 0, 0, 1) };
}

const SLOT_LABEL = {
  ...Object.fromEntries(FX_ART.map((s) => [s, /^fx_s[123]_/.test(s) ? `Skill ${s[4]} effect (${s.slice(6)})` : s.slice(3).replace("_", " ")])), portrait: "the old portrait", idle: "Idle", idle1: "Idle 1", idle2: "Idle 2", idle3: "Idle 3", idle4: "Idle 4",
  portrait_idle1: "Portrait idle 1", portrait_idle2: "Portrait idle 2", portrait_idle3: "Portrait idle 3", portrait_idle4: "Portrait idle 4", skill1: "Skill 1", skill2: "Skill 2", skill3: "Skill 3", death: "Death",
  portrait_idle: "Portrait idle", portrait_talk: "Portrait talk", portrait_laugh: "Portrait laugh", portrait_react: "Portrait react", portrait_mad: "Portrait mad",
  icon_s1: "the Skill 1 icon", icon_s2: "the Skill 2 icon", icon_s3: "the Skill 3 icon", icon_passive: "the Passive icon", icon_positional: "the Positional icon" };
const artName = (form, id) => String(form.get("name") || id).slice(0, 60);
const driveLink = (f) => (f && f.id ? `https://drive.google.com/file/d/${f.id}/view` : "");

async function deleteAsset(g, id, slot, name) {
  const mc = isMcId(id), boss = isBossStageId(id);
  if (!(mc ? MC_SLOTS : boss ? bossSlots(id) : SLOTS).includes(slot)) throw new HttpError(400, "unknown slot " + slot);
  await g.setup();
  const files = await listAssets(g, id, slot);
  for (const f of files) await g.patchFile(f.id, { trashed: true });
  if (files.length) {
    const icon = ICONS.includes(slot);
    await logChange(g, { area: icon ? "Skills" : "Art", action: "removed", target: id,
      summary: `Removed ${SLOT_LABEL[slot]} from ${mc ? id : boss ? `boss ${bossOfStage(id)} stage ${id.slice(-1)}` : String(name || id).slice(0, 60)} (to the Drive trash)`, link: mc ? `#/mc/${id}` : boss ? `#/bosses/${bossOfStage(id)}` : icon ? `#/skills/builder/${id}` : `#/c/${id}` });
  }
  return { trashed: files.length };
}

async function getFile(g, fileId) {
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(fileId)) throw new HttpError(400, "bad file id");
  const res = await g.call(`${DRIVE}/files/${fileId}?alt=media`, {}, true);
  if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, "could not read that file");
  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("Content-Type") || "application/octet-stream",
      // The page asks with ?v=<modifiedTime>, so a changed file gets a new URL.
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

function stageKey(stage) {
  if (/^a[1-9]\d*(?:\.[1-9]\d*){3}$/.test(stage))
    return "2-" + stage.slice(1).split(".").map(n => n.length.toString().padStart(10,"0")+n).join("-");
  // Campaign stages (1-1) first, then character stories (c1-1: hero c001's first) by prefix, hero and chapter.
  const m = String(stage).match(/^([a-z]*)(\d+)-(\d+)$/i);
  if (!m) return "9" + String(stage);
  return (m[1] ? "1" + m[1].toLowerCase() : "0") + "-" + [m[2],m[3]].map(n=>n.length.toString().padStart(10,"0")+n).join("-");
}

function sortNarration(scenes, lines) {
  const k = (o) => stageKey(o.stage) + (o.phase === "pre" ? "0" : "1" + o.phase);
  scenes.sort((a, b) => (k(a) < k(b) ? -1 : k(a) > k(b) ? 1 : 0));
  lines.sort((a, b) => (k(a) < k(b) ? -1 : k(a) > k(b) ? 1 : a.n - b.n));
}

async function writeNarration(g, scenes, lines, before) {
  await roomForStory(g,scenes.length,lines.length);
  sortNarration(scenes, lines);
  const sceneRows = scenes.map((s) => [...narrationKey(s.stage, s.phase), ...SCENE_SLOTS.map((k) => s.slots[k] || ""), s.comments, s.submittedBy, s.updated, s.background || "", s.status || "draft", s.wave ? JSON.stringify(s.wave) : ""]);
  const lineRows = lines.map((l) => [...narrationKey(l.stage, l.phase), l.n, l.speaker, l.text, l.emoter || "", l.emote || ""]);
  // Clear only the rows that are going away, then write everything in one go.
  const clear = [];
  if (before.scenes.length > scenes.length) clear.push(`Scenes!A${scenes.length + 2}:N${before.scenes.length + 1}`);
  if (before.lines.length > lines.length) clear.push(`Lines!A${lines.length + 2}:G${before.lines.length + 1}`);
  if (clear.length) await g.sheetsClear(clear);
  // Sheets made before Emoter, Emote and Background existed get their headers the first time narration is written.
  const data = [{ range: "Lines!F1:G1", values: [["Emoter", "Emote"]] }, { range: "Scenes!L1:N1", values: [["Background", "Status", "Wave"]] }];
  if (sceneRows.length) data.push({ range: `Scenes!A2:N${sceneRows.length + 1}`, values: sceneRows });
  if (lineRows.length) data.push({ range: `Lines!A2:G${lineRows.length + 1}`, values: lineRows });
  await g.sheetsUpdate(data);
}

const actStage = /^a[1-9]\d*(?:\.[1-9]\d*){3}$/;
function cleanWave(wave, characters) {
  const title = String(wave?.title || "").trim();
  if (!title || title.length > 80) throw new HttpError(400,"A story entry needs a title of up to 80 characters.");
  if (!wave.battle) return { title, battle: false };
  const ids = new Set(characters.map(c=>c.id));
  const side = list => {
    if (!Array.isArray(list) || !list.some(Boolean) || list.length > 7 || list.some(id=>id !== "" && !ids.has(id)))
      throw new HttpError(400,"Choose one to seven valid fighters on each side.");
    return list;
  };
  const level = n => {
    if (!Number.isInteger(n) || n<1 || n>100) throw new HttpError(400,"Formation levels must be from 1 to 100.");
    return n;
  };
  const opts = {};
  if (wave.owned) opts.owned = true;
  if (wave.boss) {
    if (wave.boss !== "rat_king" || !opts.owned) throw new HttpError(400,"Choose the Rat King with a player team.");
    opts.boss = wave.boss;
  }
  return { ...opts, title, battle:true, mc:wave.mc === true, continueOnLoss:wave.continueOnLoss === true,
    allyLevel:level(wave.allyLevel), enemyLevel:level(wave.enemyLevel),
    allies:opts.owned ? [] : side(wave.allies), enemies:opts.boss ? [] : side(wave.enemies) };
}

// Sheets created with the default grid need more rows as the story grows.
async function roomForStory(g, scenes, lines) {
  if (Math.max(scenes,lines) < 1000) return;
  const url = SHEETS + "/" + g.cfg.sheetId;
  const info = await g.call(url + "?fields=sheets.properties");
  const requests = [];
  for (const {properties:p} of info.sheets) {
    const rows = p.title === "Scenes" ? scenes : p.title === "Lines" ? lines : 0;
    const count = p.gridProperties?.rowCount;
    if (rows && count && rows >= count)
      requests.push({appendDimension:{sheetId:p.sheetId,dimension:"ROWS",length:rows+101-count}});
  }
  if (requests.length) await g.call(url + ":batchUpdate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({requests})});
}

function cleanStage(stage) {
  // A campaign stage (1-1), or a story with a letter prefix: c1-1 is hero c001's first chapter.
  const s = String(stage || "").trim().toLowerCase();
  if (!actStage.test(s) && !/^[a-z]{0,3}\d+-\d+$/.test(s)) throw new HttpError(400, "stage looks like 1-1 or 3-2, or c1-1 for a character story");
  return s;
}

async function importStory(g, body, user) {
  if (!Array.isArray(body?.records) || !body.records.length) throw new HttpError(400,"Select a story package.");
  const original = await readAll(g);
  const batch = { ...original };
  for (const record of body.records) {
    if (!actStage.test(record?.stage) || record.was || !Array.isArray(record.lines) || record.lines.length > MAX_LINES ||
        record.lines.some(l=>typeof l.text !== "string" || l.text.length>2000 || !l.text.trim()))
      throw new HttpError(400,"Invalid story package.");
    await saveScene(g,record,user,batch);
  }
  await writeNarration(g,batch.scenes,batch.lines,original);
  await logChange(g,{area:"Narration",action:"imported",target:body.records[0].stage,summary:body.records.length+" new narration records",link:"#/scenes"});
  return { count: body.records.length };
}

async function saveScene(g, input, user, batch = null) {
  const stage = cleanStage(input.stage);
  const phase = String(input.phase || "");
  if (!validPhase(phase)) throw new HttpError(400, "Choose a battle phase, a turn from 1 to 9999, or a valid skill cue.");
  const data = batch || await readAll(g);
  const str = (v, max) => String(v === undefined || v === null ? "" : v).trim().slice(0, max);
  const scene = {
    stage, phase,
    slots: Object.fromEntries(SCENE_SLOTS.map((k) => [k, str(input.slots && input.slots[k], 60)])),
    comments: str(input.comments, 5000), submittedBy: user, updated: now(),
    background: BACKGROUNDS.includes(str(input.background, 20)) ? str(input.background, 20) : "",
    status: SCENE_STATUSES.includes(str(input.status, 10)) ? str(input.status, 10) : "draft",
  };
  if (actStage.test(stage) && phase === "pre") scene.wave = cleanWave(input.wave, data.characters);
  const newLines = (Array.isArray(input.lines) ? input.lines : [])
    .map((l) => {
      const emote = EMOTES.includes(str(l && l.emote, 10)) ? str(l && l.emote, 10) : "";
      return { speaker: str(l && l.speaker, 60), text: str(l && l.text, 2000), emoter: emote ? str(l && l.emoter, 60) : "", emote };
    })
    .filter((l) => l.text || l.speaker)
    .slice(0, MAX_LINES)
    .map((l, i) => ({ stage, phase, n: i + 1, ...l }));
  if (scene.wave && !scene.wave.battle && !newLines.some(l=>l.text)) throw new HttpError(400,"Add dialogue to this story entry.");
  if (actStage.test(stage) && phase !== "pre" && !data.scenes.some(s=>s.stage===stage && s.wave))
    throw new HttpError(400,"Save the story entry before adding its cues.");
  // A stage renamed in the form arrives with `was` so the old copy is replaced.
  const was = input.was && input.was.stage ? { stage: String(input.was.stage), phase: String(input.was.phase) } : null;
  const same = (o, k) => o.stage === k.stage && o.phase === k.phase;
  if ((!was || !same(was, scene)) && data.scenes.some((s) => same(s, scene))) {
    throw new HttpError(409, `${stage} ${phase === "pre" ? "pre-battle" : phase === "post" ? "post-battle" : phase} already exists: open it from the list to edit it`);
  }
  if (was && actStage.test(was.stage) && was.phase === "pre" && !same(was,scene) && data.scenes.some(s=>s.stage===was.stage && s.phase!=="pre"))
    throw new HttpError(409,"Move the associated cues before moving this entry.");
  const drop = (o) => same(o, scene) || (was && same(o, was));
  const scenes = data.scenes.filter((s) => !drop(s)).concat([scene]);
  const lines = data.lines.filter((l) => !drop(l)).concat(newLines);
  if (batch) { batch.scenes=scenes; batch.lines=lines; return; }
  await writeNarration(g, scenes, lines, data);
  const label = (s) => `stage ${s.stage} ${s.phase === "pre" ? "pre-battle" : s.phase === "post" ? "post-battle" : s.phase}`;
  const isNew = !data.scenes.some((s) => same(s, was || scene));
  const moved = was && !same(was, scene);
  await logChange(g, { area: "Narration", action: isNew ? "wrote" : "edited", target: `${stage} ${phase}`,
    summary: `${isNew ? "Wrote" : moved ? `Moved ${label(was)} to` : "Edited"} ${label(scene)} (${newLines.length} line${newLines.length === 1 ? "" : "s"})`,
    link: `#/scene/${encodeURIComponent(stage)}/${phase}` });
  return { scene, lines: newLines };
}

async function deleteScene(g, stage, phase) {
  const data = await readAll(g);
  if (actStage.test(stage) && phase === "pre" && data.scenes.some(s=>s.stage===stage && s.phase!=="pre"))
    throw new HttpError(409,"Remove this entry’s cues before deleting it.");
  const keep = (o) => !(o.stage === stage && o.phase === phase);
  await writeNarration(g, data.scenes.filter(keep), data.lines.filter(keep), data);
  const n = data.lines.filter((l) => !keep(l)).length;
  if (data.scenes.some((s) => !keep(s))) {
    await logChange(g, { area: "Narration", action: "deleted", target: `${stage} ${phase}`,
      summary: `Deleted stage ${stage} ${phase === "pre" ? "pre-battle" : phase === "post" ? "post-battle" : phase} (${n} line${n === 1 ? "" : "s"})`, link: "#/scenes" });
  }
  return { ok: true };
}

// --------------------------------------------------------------------- tasks
//
// Art requests live on the Sheet's Tasks tab, one row per card, so the log
// stays readable in Drive. Archiving only stamps the Archived column: the
// board hides those rows, the Sheet keeps them.

export const TASK_COLS = ["ID", "Character ID", "Character", "Slots", "Status", "Rank", "Note",
  "Created By", "Created", "Updated By", "Updated", "Archived"];
export const TASK_STATUS = { request: "Request", process: "In process", review: "In review", done: "Completed" };
const STATUS_KEY = Object.fromEntries(Object.entries(TASK_STATUS).map(([k, v]) => [v.toLowerCase(), k]));

// Tabs added after the Sheet was first made (Tasks, Chat, Log) are created on
// first use, with a bold header row. `extra(sheetId)` adds tab-specific rules.
async function ensureTab(g, title, cols, extra) {
  await g.setup();
  const tabs = { ...(g.cfg.tabs || {}), ...(g.cfg.tasks ? { Tasks: true } : {}) };
  if (tabs[title]) return;
  const info = await g.call(`${SHEETS}/${g.cfg.sheetId}?fields=sheets.properties`);
  if (!info.sheets.some((s) => s.properties.title === title)) {
    const res = await g.call(`${SHEETS}/${g.cfg.sheetId}:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }] }),
    });
    const sheetId = res.replies && res.replies[0] && res.replies[0].addSheet ? res.replies[0].addSheet.properties.sheetId : null;
    if (sheetId !== null) {
      await g.call(`${SHEETS}/${g.cfg.sheetId}:batchUpdate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requests: [
          { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: cols.length },
            cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.93, green: 0.91, blue: 0.97 } } },
            fields: "userEnteredFormat(textFormat,backgroundColor)" } },
          ...(extra ? extra(sheetId) : []),
        ] }),
      });
    }
    await g.sheetsUpdate([{ range: `${title}!A1`, values: [cols] }]);
  }
  tabs[title] = true;
  g.cfg = { ...g.cfg, tabs };
  await g.kv.put("cfg", JSON.stringify(g.cfg));
}

const ensureTasks = (g) => ensureTab(g, "Tasks", TASK_COLS, (sheetId) => [
  { setDataValidation: { range: { sheetId, startRowIndex: 1, startColumnIndex: 4, endColumnIndex: 5 },
    rule: { condition: { type: "ONE_OF_LIST", values: Object.values(TASK_STATUS).map((v) => ({ userEnteredValue: v })) }, strict: true, showCustomUi: true } } },
]);

function rowToTask(r, i) {
  const status = STATUS_KEY[String(cell(r[4])).trim().toLowerCase()] || "request";
  return {
    id: String(r[0]), char: String(cell(r[1])), name: String(cell(r[2])),
    slots: String(cell(r[3])).split(",").map((x) => x.trim()).filter((x) => SLOTS.includes(x)),
    status, rank: Number(r[5]) || 0, note: String(cell(r[6])),
    createdBy: String(cell(r[7])), created: String(cell(r[8])), updatedBy: String(cell(r[9])), updated: String(cell(r[10])),
    archived: String(cell(r[11])), row: i + 2,
  };
}
const taskToRow = (t) => [t.id, t.char, t.name, t.slots.join(", "), TASK_STATUS[t.status], t.rank, t.note,
  t.createdBy, t.created, t.updatedBy, t.updated, t.archived || ""];

async function readTasks(g) {
  await ensureTasks(g);
  const [rows] = await g.sheetsGet(["Tasks!A2:L"]);
  return rows.map(rowToTask).filter((t) => t.id);
}

async function listTasks(g, withArchived) {
  const all = await readTasks(g);
  return { tasks: all.filter((t) => withArchived || !t.archived).map(({ row, ...t }) => t), archivedCount: all.filter((t) => t.archived).length };
}

function cleanSlots(slots) {
  const list = [...new Set((Array.isArray(slots) ? slots : []).map(String))].filter((s) => SLOTS.includes(s));
  if (!list.length) throw new HttpError(400, "pick at least one art slot");
  return SLOTS.filter((s) => list.includes(s));
}

async function createTask(g, body, user) {
  const slots = cleanSlots(body.slots);
  const [{ characters }, tasks] = await Promise.all([readAll(g), readTasks(g)]);
  const c = characters.find((o) => o.id === String(body.char || ""));
  if (!c) throw new HttpError(404, "no character " + body.char);
  const next = tasks.reduce((m, t) => Math.max(m, Number(t.id.replace(/\D/g, "")) || 0), 0) + 1;
  const top = tasks.filter((t) => t.status === "request" && !t.archived).reduce((m, t) => Math.min(m, t.rank), 1);
  const t = {
    id: "t" + String(next).padStart(4, "0"), char: c.id, name: c.name, slots, status: "request", rank: top - 1,
    note: String(body.note || "").trim().slice(0, 2000), createdBy: user, created: now(), updatedBy: user, updated: now(), archived: "",
  };
  await g.sheetsAppend("Tasks!A:L", [taskToRow(t)]);
  await logChange(g, { area: "Tasks", action: "requested", target: t.id,
    summary: `Requested ${t.slots.map((s) => (s === "portrait" ? "Portrait (old)" : SLOT_LABEL[s])).join(", ")} for ${c.name}`, link: `#/tasks/card/${t.id}` });
  return { task: t };
}

async function updateTask(g, id, body, user) {
  const tasks = await readTasks(g);
  const t = tasks.find((x) => x.id === id);
  if (!t) throw new HttpError(404, "no task " + id);
  if (t.archived) throw new HttpError(409, "that card is archived");
  const before = { status: t.status, slots: t.slots.join(), note: t.note };
  if (body.status !== undefined) {
    if (!TASK_STATUS[body.status]) throw new HttpError(400, "status is one of " + Object.keys(TASK_STATUS).join(", "));
    t.status = body.status;
  }
  if (body.rank !== undefined) {
    const r = Number(body.rank);
    if (!Number.isFinite(r)) throw new HttpError(400, "bad rank");
    t.rank = r;
  }
  if (body.slots !== undefined) t.slots = cleanSlots(body.slots);
  if (body.note !== undefined) t.note = String(body.note).trim().slice(0, 2000);
  if (body.archived) {
    if (t.status !== "done") throw new HttpError(409, "only completed cards can be archived");
    t.archived = now();
  }
  t.updatedBy = user; t.updated = now();
  await g.sheetsUpdate([{ range: `Tasks!A${t.row}:L${t.row}`, values: [taskToRow(t)] }]);
  const edits = [t.slots.join() !== before.slots ? "slots" : "", t.note !== before.note ? "note" : ""].filter(Boolean);
  const link = `#/tasks/card/${t.id}`;
  if (body.archived) await logChange(g, { area: "Tasks", action: "archived", target: t.id, summary: `Archived ${t.name}'s request (${t.id})`, link });
  else if (t.status !== before.status) {
    await logChange(g, { area: "Tasks", action: "moved", target: t.id,
      summary: `Moved ${t.name}'s request (${t.id}) to ${TASK_STATUS[t.status]}${edits.length ? "; also edited " + edits.join(", ") : ""}`, link });
  } else if (edits.length) await logChange(g, { area: "Tasks", action: "edited", target: t.id, summary: `Edited ${t.name}'s request (${t.id}): ${edits.join(", ")}`, link });
  const { row, ...out } = t;
  return { task: out };
}

async function renameInTasks(g, charId, name) {
  if (!g.cfg || !(g.cfg.tasks || (g.cfg.tabs && g.cfg.tabs.Tasks))) return; // no board yet, nothing to rename
  const tasks = await readTasks(g);
  const hits = tasks.filter((t) => t.char === charId && t.name !== name);
  if (hits.length) await g.sheetsUpdate(hits.map((t) => ({ range: `Tasks!C${t.row}`, values: [[name]] })));
}

// --------------------------------------------------------------- chat + log
//
// Both are plain Sheet tabs, so the conversation and the change history are
// readable (and kept) in Drive. Chat rows are numbered by position: message n
// is row n + 2.

export const CHAT_COLS = ["At", "By", "Name", "Text"];
export const LOG_COLS = ["At", "By", "Name", "Area", "Action", "Target", "Summary", "Link", "Drive"];

const rowToMsg = (r, n) => ({ n, at: String(cell(r[0])), by: String(cell(r[1])), name: String(cell(r[2])), text: String(cell(r[3])) });

async function listChat(g, after) {
  await ensureTab(g, "Chat", CHAT_COLS);
  const from = Number(after);
  if (Number.isInteger(from) && from >= 0) { // just what's new since message `after`
    const [rows] = await g.sheetsGet([`Chat!A${from + 2}:D`]);
    const messages = rows.map((r, i) => rowToMsg(r, from + i)).filter((m) => m.at);
    return { messages, total: from + rows.length };
  }
  const [rows] = await g.sheetsGet(["Chat!A2:D"]);
  const all = rows.map(rowToMsg).filter((m) => m.at);
  return { messages: all.slice(-300), total: rows.length };
}

async function postChat(g, body) {
  const text = String((body && body.text) || "").trim().slice(0, 4000);
  if (!text) throw new HttpError(400, "empty message");
  await ensureTab(g, "Chat", CHAT_COLS);
  const at = now();
  const res = await g.sheetsAppend("Chat!A:D", [[at, g.who.email, g.who.name, text]]);
  const m = String((res && res.updates && res.updates.updatedRange) || "").match(/!A(\d+)/);
  return { message: { n: m ? Number(m[1]) - 2 : -1, at, by: g.who.email, name: g.who.name, text } };
}

// ---------------------------------------------------------------- finances (Finances tab)
//
// The owner's money page: expenses typed in by hand on the Sheet's Finances tab, one row each, either paid once on
// a date or every month on a day of the month (a subscription; the page tallies its charges), and the game's own
// record of purchases, read through its moderation function. Only the owner (and FINANCE_EMAILS) may open it, and
// nothing here is written to the Sitelog, which the whole team reads.

export const FINANCE_COLS = ["ID", "Repeat", "Name", "Amount", "Category", "Date", "Day", "End", "Note",
  "Created By", "Created", "Updated By", "Updated", "Deleted"];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function mayFinance(env, who) {
  return sameEmail(who.email, env.OWNER_EMAIL) || String(env.FINANCE_EMAILS || "").split(",").some((e) => e.trim() && sameEmail(e, who.email));
}

function rowToExpense(r, i) {
  return {
    id: String(cell(r[0])), repeat: String(cell(r[1])) === "monthly" ? "monthly" : "once", name: String(cell(r[2])),
    amount: Number(r[3]) || 0, category: String(cell(r[4])), date: String(cell(r[5])), day: Number(r[6]) || 0, end: String(cell(r[7])),
    note: String(cell(r[8])), createdBy: String(cell(r[9])), created: String(cell(r[10])), updatedBy: String(cell(r[11])),
    updated: String(cell(r[12])), deleted: String(cell(r[13])), row: i + 2,
  };
}
const expenseToRow = (e) => [e.id, e.repeat, e.name, e.amount, e.category, e.date, e.repeat === "monthly" ? e.day : "", e.end || "", e.note,
  e.createdBy, e.created, e.updatedBy, e.updated, e.deleted || ""];

async function readExpenses(g) {
  await ensureTab(g, "Finances", FINANCE_COLS);
  let [rows] = await g.sheetsGet(["Finances!A1:N"]);
  // A tab whose making was cut short has no header row, and the first expense sits in row 1 where nothing reads it:
  // the header goes in and every row moves down one.
  if (!rows.length || String(cell(rows[0][0])) !== FINANCE_COLS[0]) {
    const kept = rows.filter((r) => r && r.some((v) => cell(v) !== ""));
    rows = [FINANCE_COLS, ...kept.map((r) => FINANCE_COLS.map((_, i) => cell(r[i])))];
    await g.sheetsUpdate([{ range: "Finances!A1", values: rows }]);
  }
  return rows.slice(1).map(rowToExpense).filter((e) => e.id);
}

// What the form sent, checked: a name, an amount above zero (cents), a date (paid on, or first charged from), and
// for a subscription the day of the month and an optional last day.
function cleanExpense(body, into) {
  const e = { ...into };
  const b = body || {};
  if (b.repeat !== undefined) e.repeat = b.repeat === "monthly" ? "monthly" : "once";
  if (b.name !== undefined) e.name = String(b.name).trim().slice(0, 120);
  if (b.amount !== undefined) e.amount = Math.round(Number(b.amount) * 100) / 100;
  if (b.category !== undefined) e.category = String(b.category).trim().slice(0, 60);
  if (b.date !== undefined) e.date = String(b.date).trim();
  if (b.day !== undefined) e.day = Math.floor(Number(b.day)) || 0;
  if (b.end !== undefined) e.end = String(b.end || "").trim();
  if (b.note !== undefined) e.note = String(b.note).trim().slice(0, 500);
  if (!e.name) throw new HttpError(400, "give it a name");
  if (!(e.amount > 0) || e.amount > 10000000) throw new HttpError(400, "the amount is a number above zero");
  if (!ISO_DAY.test(e.date) || Number.isNaN(Date.parse(e.date))) throw new HttpError(400, "the date is yyyy-mm-dd");
  if (e.repeat === "monthly") {
    if (!(e.day >= 1 && e.day <= 31)) throw new HttpError(400, "the day of the month is 1 to 31");
    if (e.end && (!ISO_DAY.test(e.end) || Number.isNaN(Date.parse(e.end)))) throw new HttpError(400, "the last day is yyyy-mm-dd, or empty");
    if (e.end && e.end < e.date) throw new HttpError(400, "the last day is before the first");
  } else { e.day = 0; e.end = ""; }
  return e;
}

async function financesRoute(request, env, g, parts, url, method) {
  if (!mayFinance(env, g.who)) throw new HttpError(403, "Finances are the owner's only.");
  const user = g.who.email;
  const out = ({ row, deleted, ...e }) => e;
  if (parts.length === 1 && method === "GET") return json({ expenses: (await readExpenses(g)).filter((e) => !e.deleted).map(out) });
  if (parts.length === 1 && method === "POST") {
    const all = await readExpenses(g);
    const next = all.reduce((m, e) => Math.max(m, Number(e.id.replace(/\D/g, "")) || 0), 0) + 1;
    const e = cleanExpense(await request.json().catch(() => ({})), { id: "x" + String(next).padStart(4, "0"), repeat: "once", name: "", amount: 0,
      category: "", date: "", day: 0, end: "", note: "", createdBy: user, created: now(), updatedBy: user, updated: now(), deleted: "" });
    await g.sheetsAppend("Finances!A:N", [expenseToRow(e)]);
    return json({ expense: out(e) }, 201);
  }
  if (parts.length === 2 && parts[1] === "income" && method === "GET") {
    // The game's purchases (docs/IAP.md): no player in them. A game that can't be reached is said, not thrown: the expenses still show.
    const days = Math.min(400, Math.max(1, Number(url.searchParams.get("days")) || 400));
    try { return json(await moderation(env, "POST", "purchases", { days })); }
    catch (err) { return json({ purchases: [], error: String(err.message || err) }); }
  }
  if (parts.length === 2 && (method === "PUT" || method === "DELETE")) {
    const e = (await readExpenses(g)).find((x) => x.id === parts[1] && !x.deleted);
    if (!e) throw new HttpError(404, "no expense " + parts[1]);
    const next = method === "DELETE" ? { ...e, deleted: now() } : cleanExpense(await request.json().catch(() => ({})), e);
    next.updatedBy = user; next.updated = now();
    await g.sheetsUpdate([{ range: `Finances!A${e.row}:N${e.row}`, values: [expenseToRow(next)] }]);
    return json(method === "DELETE" ? { ok: true } : { expense: out(next) });
  }
  throw new HttpError(404, "not found");
}

// ---------------------------------------------------------------- the game's chat (Moderation tab)

// The game's own Supabase project answers through its `moderation` edge function. The Worker holds only that
// function's key (AHS_MODERATION_KEY), never the project's service key, so all it can do is read the last day of
// chat, mute, unmute, remove a message, ban and unban, read the anticheat's review list, and the live ops (the
// Live ops tab): maintenance, the announcement and slow mode, players' files and save restores, mail, metrics.
// Each change goes in the Sitelog here and in the game's own audit log.
const MODERATION_URL = "https://cslxydcyrywltmqabkul.supabase.co/functions/v1/moderation";

async function moderation(env, method, action, body) {
  need(env, "AHS_MODERATION_KEY");
  const res = await fetch(`${env.AHS_MODERATION_URL || MODERATION_URL}/${action}`, {
    method,
    headers: { "x-moderation-key": env.AHS_MODERATION_KEY, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `the game's moderation said: ${data.error || res.status}`);
  return data;
}

async function moderationRoute(request, env, g, parts, url, method) {
  if (parts.length === 1 && method === "GET") {
    const after = Number(url.searchParams.get("after"));
    return json(await moderation(env, "GET", "messages" + (after > 0 ? `?after=${after}` : "")));
  }
  const action = parts[1];
  // Open cheat flags, chat reports and bans (the anticheat's review list).
  if (parts.length === 2 && method === "GET" && action === "review") {
    const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 14));
    return json(await moderation(env, "POST", "review", { days }));
  }
  // The errors players' phones sent by themselves (the game's Core/ErrorLog.cs), newest first.
  if (parts.length === 2 && method === "GET" && action === "errors") {
    const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 7));
    return json(await moderation(env, "POST", "errors", { days }));
  }
  // Players' bug reports (the game's Settings › Report a bug), newest first, with their last fights; no saves.
  if (parts.length === 2 && method === "GET" && action === "bugs") {
    const days = Math.min(180, Math.max(1, Number(url.searchParams.get("days")) || 30));
    return json(await moderation(env, "POST", "bugs", { days }));
  }
  // A bug report marked new, seen, fixed or won't fix (logged).
  if (parts.length === 2 && method === "POST" && action === "bug-status") {
    const b = (await request.json().catch(() => ({}))) || {};
    const status = ["new", "seen", "fixed", "wontfix"].includes(b.status) ? b.status : "";
    if (!status) throw new HttpError(400, "status: new, seen, fixed or wontfix");
    const res = await moderation(env, "POST", "bug-status", { id: Number(b.id), status, note: b.note == null ? null : String(b.note).slice(0, 1000), by: g.who.name });
    await logChange(g, { area: "Moderation", action: "bug-" + status, target: "Bug report #" + Number(b.id), summary: `Marked bug report #${Number(b.id)} ${status === "wontfix" ? "won't fix" : status}`, link: "#/moderation" });
    return json(res);
  }
  // Flags and reports looked at: they leave the review list (not logged: nothing changes for a player).
  if (parts.length === 2 && method === "POST" && action === "seen") {
    const b = (await request.json().catch(() => ({}))) || {};
    return json(await moderation(env, "POST", "seen", { flags: b.flags || [], reports: b.reports || [] }));
  }
  // Live ops (the Live ops tab): maintenance, the announcement, slow mode; players' files; mail; metrics.
  const body = async () => (method === "POST" ? (await request.json().catch(() => ({}))) || {} : {});
  if (parts.length === 2 && method === "GET" && action === "live") return json(await moderation(env, "POST", "live", {}));
  if (parts.length === 2 && method === "POST" && action === "live") {
    const b = await body();
    const res = await moderation(env, "POST", "set-live", {
      maintenance: String(b.maintenance || "").slice(0, 300), announcement: String(b.announcement || "").slice(0, 500),
      slow: Number(b.slow) || 0, by: g.who.name,
    });
    const said = [res.maintenance ? `maintenance on: ${res.maintenance}` : "no maintenance",
      res.announcement ? `announcement: ${res.announcement}` : "no announcement",
      res.chat_slow_seconds ? `chat slow mode ${res.chat_slow_seconds} s` : "no slow mode"].join(" · ");
    await logChange(g, { area: "Live ops", action: "live", target: "the game", summary: said, link: "#/liveops" });
    return json(res);
  }
  if (parts.length === 2 && method === "GET" && action === "players") {
    return json(await moderation(env, "POST", "players", { query: String(url.searchParams.get("q") || "").slice(0, 60) }));
  }
  if (parts.length === 3 && method === "GET" && action === "player") return json(await moderation(env, "POST", "player", { user_id: parts[2] }));
  if (parts.length === 2 && method === "POST" && action === "restore") {
    const b = await body();
    const res = await moderation(env, "POST", "restore", { user_id: b.user_id, copy: Number(b.copy), by: g.who.name });
    const who = String(b.name || b.user_id).slice(0, 60);
    await logChange(g, { area: "Live ops", action: "restore", target: who,
      summary: `Restored ${who}'s save to the copy from ${String(b.at || "?").slice(0, 40)}`, link: "#/liveops" });
    return json(res);
  }
  // Accounts: an address is only ever sent in (the game answers yes or no about it), never read out, and never logged.
  if (parts.length === 2 && method === "POST" && ["account-check", "account-move", "deletion-start", "deletion-finish"].includes(action)) {
    const b = await body();
    const mail = (v) => String(v || "").trim().slice(0, 320);
    const who = String(b.name || b.user_id || "").slice(0, 60);
    if (action === "account-check") return json(await moderation(env, "POST", action, { user_id: b.user_id, email: mail(b.email) }));
    if (action === "account-move") {
      const res = await moderation(env, "POST", action, { user_id: b.user_id, old_email: mail(b.old_email), new_email: mail(b.new_email), drop_google: b.drop_google === true, by: g.who.name });
      await logChange(g, { area: "Live ops", action: "move-account", target: who,
        summary: `Moved ${who}'s account to a new address${res && res.google_removed ? " and took its Google sign-in off" : ""}`, link: "#/liveops" });
      return json(res);
    }
    if (action === "deletion-start") {
      const res = await moderation(env, "POST", action, { email: mail(b.email), by: g.who.name });
      if (res && res.found) {
        const names = (res.players || []).map((p) => p.name).join(", ").slice(0, 120) || "no player yet";
        await logChange(g, { area: "Live ops", action: "deletion-asked", target: names, summary: `Started an account deletion asked for by email (${names})`, link: "#/liveops" });
      }
      return json(res);
    }
    const res = await moderation(env, "POST", action, { email: mail(b.email), code: String(b.code || "").trim().slice(0, 20), by: g.who.name });
    if (res && res.ok) {
      const names = (res.players || []).join(", ").slice(0, 120) || "no player yet";
      await logChange(g, { area: "Live ops", action: "delete-account", target: names, summary: `Deleted an account asked for by email (${names})`, link: "#/liveops" });
    }
    return json(res);
  }
  if (parts.length === 2 && method === "GET" && action === "mail") return json(await moderation(env, "POST", "mail-list", {}));
  if (parts.length === 2 && method === "POST" && action === "mail") {
    const b = await body();
    const res = await moderation(env, "POST", "mail", {
      user_id: b.user_id || null, title: b.title, body: b.body, gift: b.gift || {}, days: Number(b.days) || 14,
      new_players: b.new_players === true, by: g.who.name,
    });
    const to = b.user_id ? String(b.name || b.user_id).slice(0, 60) : "everyone";
    await logChange(g, { area: "Live ops", action: "mail", target: to,
      summary: `Mail to ${to}: "${String(b.title || "").slice(0, 60)}" ${JSON.stringify(b.gift || {}).slice(0, 300)}`, link: "#/liveops" });
    return json(res);
  }
  if (parts.length === 2 && method === "POST" && action === "mail-cancel") {
    const b = await body();
    const res = await moderation(env, "POST", "mail-cancel", { id: Number(b.id), by: g.who.name });
    await logChange(g, { area: "Live ops", action: "mail-cancel", target: String(b.title || b.id).slice(0, 60),
      summary: `Stopped the letter "${String(b.title || b.id).slice(0, 60)}"`, link: "#/liveops" });
    return json(res);
  }
  // Hero usage (the Hero usage tab): fights and wins per mode and boss, and every hero's in each (counts only).
  if (parts.length === 2 && method === "GET" && action === "hero-usage") {
    return json(await moderation(env, "POST", "hero-usage", { days: Math.min(180, Math.max(1, Number(url.searchParams.get("days")) || 7)) }));
  }
  if (parts.length === 2 && method === "GET" && action === "metrics") {
    return json(await moderation(env, "POST", "metrics", { days: Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 30)) }));
  }
  if (parts.length === 2 && method === "POST" && ["mute", "unmute", "delete", "ban", "unban"].includes(action)) {
    const b = (await request.json().catch(() => ({}))) || {};
    const minutes = b.minutes === null || b.minutes === undefined || b.minutes === "" ? null : Number(b.minutes);
    const res = await moderation(env, "POST", action, {
      user_id: b.user_id, id: b.id, minutes, reason: String(b.reason || "").slice(0, 300), by: g.who.name, devices: b.devices === true,
    });
    const who = String(b.name || b.user_id || "").slice(0, 60);
    const length = minutes === null ? "for good" : minutes < 60 ? `for ${minutes} min` : minutes < 1440 ? `for ${Math.round(minutes / 60)} h` : `for ${Math.round(minutes / 1440)} d`;
    const why = b.reason ? ": " + b.reason : "";
    const summary = action === "mute" ? `Muted ${who} ${length}${why}`
      : action === "unmute" ? `Unmuted ${who}`
      : action === "ban" ? `Banned ${who} ${length}${b.devices === true ? ` (and ${res.devices || 0} phone${res.devices === 1 ? "" : "s"})` : ""}${why}`
      : action === "unban" ? `Unbanned ${who}` : `Removed a message by ${who}: ${String(b.text || "").slice(0, 200)}`;
    await logChange(g, { area: "Moderation", action, target: who, summary, link: "#/moderation" });
    return json(res);
  }
  throw new HttpError(404, "not found");
}

// Never let a failed log line undo or fail the change itself.
async function logChange(g, e) {
  try {
    await ensureTab(g, "Log", LOG_COLS);
    await g.sheetsAppend("Log!A:I", [[now(), g.who.email, g.who.name, e.area, e.action, e.target || "", String(e.summary).slice(0, 500), e.link || "", e.drive || ""]]);
  } catch (err) {
    console.error("log failed", err && err.message);
  }
}

async function listLog(g, limit) {
  await ensureTab(g, "Log", LOG_COLS);
  const [rows] = await g.sheetsGet(["Log!A2:I"]);
  const all = rows.filter((r) => r[0]).map((r) => ({
    at: String(r[0]), by: String(cell(r[1])), name: String(cell(r[2])), area: String(cell(r[3])), action: String(cell(r[4])),
    target: String(cell(r[5])), summary: String(cell(r[6])), link: String(cell(r[7])), drive: String(cell(r[8])),
  }));
  return { entries: all.slice(-Math.min(Math.max(limit, 1), 2000)).reverse(), total: all.length };
}

// ---------------------------------------------------------- skill attributes
//
// Proposals for new entries in the skill rubric's attribute library. A
// proposal is only a description: the weight is worked out afterwards and
// added to ahsvault/rubric.js, whose entry names the proposal's id. The page
// shows a proposal as priced once rubric.js has an entry for it.

export const ATTR_COLS = ["ID", "Name", "Category", "Description", "Example", "Proposed By", "Proposed", "Updated By", "Updated", "Withdrawn", "Hero"];
export const ATTR_CATS = ["damage", "heal", "buff", "debuff", "control", "tempo", "stat", "other"];

const rowToAttr = (r, i) => ({
  id: String(r[0]), name: String(cell(r[1])), category: String(cell(r[2])), description: String(cell(r[3])), example: String(cell(r[4])),
  proposedBy: String(cell(r[5])), proposed: String(cell(r[6])), updatedBy: String(cell(r[7])), updated: String(cell(r[8])),
  withdrawn: String(cell(r[9])), hero: String(cell(r[10])), row: i + 2,
});
const attrToRow = (a) => [a.id, a.name, a.category, a.description, a.example, a.proposedBy, a.proposed, a.updatedBy, a.updated, a.withdrawn || "", a.hero || ""];

async function readAttributes(g) {
  await ensureTab(g, "Attributes", ATTR_COLS);
  const [rows] = await g.sheetsGet(["Attributes!A2:K"]);
  return rows.map(rowToAttr).filter((a) => a.id);
}

async function listAttributes(g) {
  return { attributes: (await readAttributes(g)).map(({ row, ...a }) => a) };
}

function cleanAttr(a, body, partial) {
  const set = (k, max) => { if (body[k] !== undefined) a[k] = String(body[k]).trim().slice(0, max); };
  set("name", 80); set("description", 2000); set("example", 500);
  if (body.hero !== undefined) {
    const h = String(body.hero || "").trim();
    if (h && !/^c\d{3,6}$/.test(h)) throw new HttpError(400, "hero is a character id like c001");
    a.hero = h;
  }
  if (body.category !== undefined || !partial) {
    const c = String(body.category || "").trim().toLowerCase();
    if (!ATTR_CATS.includes(c)) throw new HttpError(400, "category is one of " + ATTR_CATS.join(", "));
    a.category = c;
  }
  if (!a.name) throw new HttpError(400, "give the attribute a name");
  if (!a.description) throw new HttpError(400, "describe what the attribute does");
}

async function proposeAttribute(g, body, user) {
  const all = await readAttributes(g);
  const next = all.reduce((m, a) => Math.max(m, Number(a.id.replace(/\D/g, "")) || 0), 0) + 1;
  const a = { id: "a" + String(next).padStart(4, "0"), name: "", category: "", description: "", example: "",
    proposedBy: user, proposed: now(), updatedBy: user, updated: now(), withdrawn: "", hero: "" };
  cleanAttr(a, body || {}, false);
  // The Hero column came later: keep the header row complete on older tabs.
  await g.sheetsUpdate([{ range: "Attributes!A1:K1", values: [ATTR_COLS] }]);
  await g.sheetsAppend("Attributes!A:K", [attrToRow(a)]);
  await logChange(g, { area: "Skills", action: "proposed", target: a.id, summary: `Proposed the attribute "${a.name}" (${a.id})`, link: `#/skills/attr/${a.id}` });
  return { attribute: a };
}

async function updateAttribute(g, id, body, user) {
  const all = await readAttributes(g);
  const a = all.find((x) => x.id === id);
  if (!a) throw new HttpError(404, "no attribute " + id);
  if (a.withdrawn) throw new HttpError(409, "that proposal was withdrawn");
  body = body || {};
  if (body.withdrawn) a.withdrawn = now();
  else cleanAttr(a, body, true);
  a.updatedBy = user; a.updated = now();
  await g.sheetsUpdate([{ range: `Attributes!A${a.row}:K${a.row}`, values: [attrToRow(a)] }]);
  await logChange(g, { area: "Skills", action: body.withdrawn ? "withdrew" : "edited", target: a.id,
    summary: `${body.withdrawn ? "Withdrew" : "Edited"} the attribute proposal "${a.name}" (${a.id})`, link: `#/skills/attr/${a.id}` });
  const { row, ...out } = a;
  return { attribute: out };
}

// ---------------------------------------------------------- lore: the canon sheet
//
// The Lore tab's sheet of the world's names: a place, a people, a figure, an event or a thing, each with one line the
// written lore agrees on, the other names it goes by, names it must not be called, a question still to settle, and
// tags (a hero, a sect, an event on this sheet, or any word). Where a name is said isn't stored: the page reads the
// lore for that (ahsvault/lore.js). A kind of "ignore" is a word the page should stop offering as a name.
// An event can be placed on the Lore tab's timeline: one event is its centre ("centre"), and any other says how long
// before or after the centre it happened ("6 days before", "about 3 years after").

export const CANON_COLS = ["ID", "Name", "Kind", "Fact", "Aliases", "Avoid", "Open", "Tags", "Created By", "Created", "Updated By", "Updated", "Removed", "When"];
const CANON_WHEN = /^(about )?\d{1,6}(\.\d{1,2})? (day|week|month|year)s? (before|after)$/;
export const CANON_KINDS = ["place", "people", "figure", "event", "thing", "ignore"];

const rowToCanon = (r, i) => ({
  id: String(r[0]), name: String(cell(r[1])), kind: String(cell(r[2])), fact: String(cell(r[3])), aliases: String(cell(r[4])), avoid: String(cell(r[5])),
  open: String(cell(r[6])), tags: String(cell(r[7])), createdBy: String(cell(r[8])), created: String(cell(r[9])), updatedBy: String(cell(r[10])), updated: String(cell(r[11])),
  removed: String(cell(r[12])), when: String(cell(r[13])), row: i + 2,
});
const canonToRow = (a) => [a.id, a.name, a.kind, a.fact, a.aliases, a.avoid, a.open, a.tags, a.createdBy, a.created, a.updatedBy, a.updated, a.removed || "", a.when || ""];
const canonWords = (v) => [...new Set((Array.isArray(v) ? v : String(v || "").split(",")).map((x) => String(x).trim().replace(/\s+/g, " ").slice(0, 60)).filter(Boolean))].slice(0, 24);
// What the page gets: the lists as lists, and when it was last changed (not by whom: that is in the Sitelog).
const canonOut = (a) => ({ id: a.id, name: a.name, kind: a.kind, fact: a.fact, aliases: canonWords(a.aliases), avoid: canonWords(a.avoid), open: a.open, tags: canonWords(a.tags), when: a.when || "", updated: a.updated });
const canonKey = (s) => String(s || "").trim().toLowerCase().replace(/^the\s+/, "").replace(/\s+/g, " ");

async function readCanon(g) {
  await ensureTab(g, "Canon", CANON_COLS);
  const [rows] = await g.sheetsGet(["Canon!A2:N"]);
  return rows.map(rowToCanon).filter((a) => a.id);
}

async function listCanon(g) {
  return { entries: (await readCanon(g)).filter((a) => !a.removed).map(canonOut), kinds: CANON_KINDS };
}

function cleanCanon(a, body, partial) {
  const set = (k, max) => { if (body[k] !== undefined) a[k] = String(body[k] === null ? "" : body[k]).trim().replace(/\s+/g, " ").slice(0, max); };
  set("name", 80); set("fact", 300); set("open", 600);
  for (const k of ["aliases", "avoid", "tags"]) if (body[k] !== undefined) a[k] = canonWords(body[k]).join(", ");
  if (body.kind !== undefined || !partial) {
    const k = String(body.kind || "").trim().toLowerCase();
    if (!CANON_KINDS.includes(k)) throw new HttpError(400, "kind is one of " + CANON_KINDS.join(", "));
    a.kind = k;
  }
  if (body.when !== undefined) {
    const w = String(body.when === null ? "" : body.when).trim().toLowerCase().replace(/\s+/g, " ").replace(/^center$/, "centre");
    if (w && w !== "centre" && !CANON_WHEN.test(w)) throw new HttpError(400, "when is \"centre\", or how long before or after it: \"6 days before\", \"about 3 years after\"");
    a.when = w;
  }
  if (a.kind !== "event") a.when = ""; // only an event is on the timeline
  if (!a.name) throw new HttpError(400, "give it a name");
  if (a.kind !== "ignore" && !a.fact) throw new HttpError(400, "say in one line what it is");
}
// The timeline has one centre.
function oneCentre(all, a) {
  const other = a.when === "centre" && all.find((x) => x !== a && !x.removed && x.when === "centre");
  if (other) throw new HttpError(409, `the timeline's centre is "${other.name}": only one event can be`);
}

async function addCanon(g, body, user) {
  body = body || {};
  const many = Array.isArray(body.entries);
  const asked = many ? body.entries : [body];
  if (!asked.length || asked.length > 100) throw new HttpError(400, "send one name, or up to 100 as entries");
  const all = await readCanon(g);
  const taken = new Set(all.filter((a) => !a.removed).map((a) => canonKey(a.name)));
  let next = all.reduce((m, a) => Math.max(m, Number(a.id.replace(/\D/g, "")) || 0), 0);
  const made = [];
  for (const one of asked) {
    const a = { id: "", name: "", kind: "", fact: "", aliases: "", avoid: "", open: "", tags: "", when: "", createdBy: user, created: now(), updatedBy: user, updated: now(), removed: "" };
    cleanCanon(a, one || {}, false);
    oneCentre([...all, ...made], a);
    if (taken.has(canonKey(a.name))) throw new HttpError(409, `"${a.name}" is on the sheet already`);
    taken.add(canonKey(a.name));
    a.id = "n" + String(++next).padStart(4, "0");
    made.push(a);
  }
  await g.sheetsUpdate([{ range: "Canon!A1:N1", values: [CANON_COLS] }]);
  await g.sheetsAppend("Canon!A:N", made.map(canonToRow));
  await logChange(g, { area: "Lore", action: "added", target: made.length === 1 ? made[0].id : "", link: "#/lore",
    summary: made.length === 1 ? `Added "${made[0].name}" to the lore's names` : `Added ${made.length} names to the lore's names` });
  return many ? { entries: made.map(canonOut) } : { entry: canonOut(made[0]) };
}

async function updateCanon(g, id, body, user) {
  const all = await readCanon(g);
  const a = all.find((x) => x.id === id);
  if (!a) throw new HttpError(404, "no name " + id);
  if (a.removed) throw new HttpError(409, "that name was taken off the sheet");
  body = body || {};
  if (body.removed) a.removed = now();
  else {
    cleanCanon(a, body, true);
    if (all.some((x) => x !== a && !x.removed && canonKey(x.name) === canonKey(a.name))) throw new HttpError(409, `"${a.name}" is on the sheet already`);
    oneCentre(all, a);
  }
  a.updatedBy = user; a.updated = now();
  // The When column came after the tab's first rows: keep the header row complete.
  await g.sheetsUpdate([{ range: "Canon!A1:N1", values: [CANON_COLS] }, { range: `Canon!A${a.row}:N${a.row}`, values: [canonToRow(a)] }]);
  await logChange(g, { area: "Lore", action: body.removed ? "removed" : "edited", target: a.id, link: "#/lore",
    summary: `${body.removed ? "Took" : "Edited"} "${a.name}" ${body.removed ? "off" : "in"} the lore's names` });
  return { entry: canonOut(a) };
}

// ------------------------------------------------------------------ export (Unity)
//
// The Unity editor's "Sync from Vault" pulls everything with one read-only key
// instead of a Google sign-in. Nothing here writes. Off until UNITY_EXPORT_KEY
// is set (at least 24 characters).

async function exportRoute(request, env, path) {
  const want = String(env.UNITY_EXPORT_KEY || "");
  if (want.length < 24) throw new HttpError(404, "not found");
  const got = request.headers.get("X-Export-Key") || "";
  // Compare as HMACs so the time taken says nothing about the key.
  const k = await hmacKey(want);
  const [a, b] = await Promise.all([crypto.subtle.sign("HMAC", k, new TextEncoder().encode(got)), crypto.subtle.sign("HMAC", k, new TextEncoder().encode(want))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  if (diff !== 0) throw new HttpError(401, "bad export key");
  const g = new Google(env);
  g.who = { email: "unity-export", name: "Unity" };
  const parts = path.split("/").slice(2).map(decodeURIComponent); // after /export/
  if (parts[0] === "sect-catalog" && parts.length === 1 && request.method === "PUT") return json(await saveSectCatalog(g, await request.text()));
  if (parts[0] === "clips" && parts.length === 3 && request.method === "PUT") return json(await saveClip(g, parts[1], parts[2], request));
  if (parts[0] === "clips-todo" && parts.length === 1) return json(await clipsTodo(g));
  if (parts[0] === "manifest" && parts.length === 1) return json(await exportManifest(g));
  if (parts[0] === "files" && parts.length === 2) return getFile(g, parts[1]);
  throw new HttpError(404, "not found");
}

function approvedNarration(data) {
  const playable = new Set(data.scenes.filter(s=>s.wave && s.status==="approved").map(s=>s.stage));
  const scenes = data.scenes.filter(s => s.status === "approved" && (!actStage.test(s.stage) || playable.has(s.stage)));
  const ok = new Set(scenes.map((s) => s.stage + "|" + s.phase));
  return { scenes, lines: data.lines.filter((l) => ok.has(l.stage + "|" + l.phase)) };
}

async function exportManifest(g) {
  const [data, allAssets, kits, sects, fx, mc, env, bosses] = await Promise.all([readAll(g), g.setup().then(() => listAssets(g)), listKits(g).then((r) => r.kits), readSects(g), listFx(g).then((r) => r.fx), readMc(g), readEnv(g), readBosses(g)]);
  // Boss art is listed apart (bossAssets), so a game that doesn't read bosses yet downloads none of it.
  const assets = allAssets.filter((a) => !isBossStageId(a.char)), bossAssets = allAssets.filter((a) => isBossStageId(a.char));
  const assetOut = (a) => ({ id: a.id, char: a.char, slot: a.slot, kind: a.kind, name: a.name, mimeType: a.mimeType,
    modifiedTime: a.modifiedTime, size: a.size, ...(a.meta ? { meta: a.meta } : {}), ...(a.width ? { width: a.width, height: a.height } : {}) });
  return {
    format: "ahsvault-export", version: 1, build: BUILD, exportedAt: now(), googleCalls: g.calls,
    // Only approved scenes go to the game; drafts and scenes waiting for review stay in the vault.
    characters: data.characters, kits, ...approvedNarration(data),
    // The MC tab: the players' own portraits (their art is in assets, under the portrait's code). In narration a
    // slot or speaker may be a hero's name, a portrait's code, or "MC": the portrait the player chose.
    mc: mc.map(({ row, createdBy, ...x }) => x),
    // The Environments tab: backgrounds by code. Each one's picture is in assets (char = its code, kind "image", with
    // its width and height); file is the name it was uploaded under.
    environments: env.map(({ row, createdBy, ...x }) => x),
    // The Sects tab: what the game fights with for every sect edited here (who edited it stays in the vault).
    sects: sects.map(({ row, updatedBy, updated, ...x }) => x),
    // The Fx tab: how each skill is shown in a fight (its delivery, shapes and colours). Looks only: never the rules.
    fx: fx.map(({ updatedBy, updated, ...x }) => x),
    // Every vault file: spritesheet PNGs (kind "sheet", with frame meta), their
    // Unity meta JSON ("meta"), WebP previews ("preview"), icons ("icon").
    assets: assets.map(assetOut),
    // The Bosses tab: each boss's three stages, with the stage's kit (null until built) and the code its art is
    // filed under in bossAssets (char = b-001-2; slots idle, idle1, skill1–3, portrait_idle, portrait_laugh,
    // portrait_mad, portrait_talk, portrait_react).
    bosses: bosses.map((b) => ({ id: b.id, name: b.name, updated: b.updated, stages: BOSS_STAGES.map((n) => ({ stage: n, art: `${b.id}-${n}`, kit: b.kits[n - 1] })) })),
    bossAssets: bossAssets.map(assetOut),
  };
}

// ------------------------------------------------------------------ kits
//
// One row per hero: the kit as JSON (skills 1–3, passive, positional, in
// ahsvault/rubric.js's format) plus its scores when it was saved, so the
// Sheet (and the Unity side) can read both without running the rubric.

export const KIT_COLS = ["Character ID", "Character", "Stars", "Kit", "Power L1", "Power Max", "Rubric", "Updated By", "Updated"];
const KIT_MAX = 45000; // a Sheets cell holds 50,000 characters

async function readKits(g) {
  await ensureTab(g, "Kits", KIT_COLS);
  const [rows] = await g.sheetsGet(["Kits!A2:I"]);
  return rows.map((r, i) => ({
    char: String(cell(r[0])), name: String(cell(r[1])), stars: Number(r[2]) || 0, kit: String(cell(r[3])),
    power: Number(r[4]) || 0, powerMax: Number(r[5]) || 0, rubric: String(cell(r[6])), updatedBy: String(cell(r[7])), updated: String(cell(r[8])), row: i + 2,
  })).filter((k) => k.char);
}

async function listKits(g) {
  const kits = await readKits(g);
  return { kits: kits.map(({ row, kit, ...k }) => { let parsed = null; try { parsed = JSON.parse(kit); } catch { /* left null */ } return { ...k, kit: parsed }; }) };
}

async function saveKit(g, charId, body, user) {
  body = body || {};
  const [{ characters }, kits] = await Promise.all([readAll(g), readKits(g)]);
  const c = characters.find((o) => o.id === charId);
  if (!c) throw new HttpError(404, "no character " + charId);
  const kit = body.kit;
  if (!kit || typeof kit !== "object" || typeof kit.skills !== "object") throw new HttpError(400, "send the kit as { skills, passive, positional }");
  const text = JSON.stringify(kit);
  if (text.length > KIT_MAX) throw new HttpError(413, "that kit is too big to save");
  const round = (x) => (Number.isFinite(Number(x)) ? Math.round(Number(x) * 10) / 10 : "");
  const row = [c.id, c.name, Number(kit.stars) || Number(c.stars) || "", text, round(body.power), round(body.powerMax), String(body.rubric || "").slice(0, 40), user, now()];
  const had = kits.find((k) => k.char === c.id);
  if (had) await g.sheetsUpdate([{ range: `Kits!A${had.row}:I${had.row}`, values: [row] }]);
  else await g.sheetsAppend("Kits!A:I", [row]);
  await logChange(g, { area: "Skills", action: had ? "edited kit" : "built kit", target: c.id,
    summary: `${had ? "Edited" : "Built"} ${c.name}'s kit (Power ${row[4]} at level 1, ${row[5]} at max)`, link: `#/skills/builder/${c.id}` });
  return { kit: { char: c.id, name: c.name, stars: row[2], kit, power: row[4], powerMax: row[5], rubric: row[6], updatedBy: user, updated: row[8] } };
}

// ------------------------------------------------------------------ fx
//
// One row per hero: how each of its skills is shown in a fight (the game's docs/SKILL-VFX.md), as JSON keyed by
// skill slot: { s1: { delivery, windup, projectile: { shape, color, trail, ... }, impact: { shape, color, size },
// extras: [...] }, s2, s3 }. Kept apart from the Kits tab on purpose: a recipe changes how a skill looks, never
// what it does, so saving one is never a balance change. Anything a skill leaves out, the game fills in itself.

export const FX_COLS = ["Character ID", "Character", "Fx", "Updated By", "Updated"];
const FX_SLOTS = ["s1", "s2", "s3", "passive", "positional"];

async function readFx(g) {
  await ensureTab(g, "Fx", FX_COLS);
  const [rows] = await g.sheetsGet(["Fx!A2:E"]);
  return rows.map((r, i) => ({ char: String(cell(r[0])), name: String(cell(r[1])), fx: String(cell(r[2])), updatedBy: String(cell(r[3])), updated: String(cell(r[4])), row: i + 2 }))
    .filter((x) => x.char);
}

async function listFx(g) {
  const rows = await readFx(g);
  return { fx: rows.map(({ row, fx, ...x }) => { let parsed = null; try { parsed = JSON.parse(fx); } catch { /* left null */ } return { ...x, fx: parsed }; }).filter((x) => x.fx) };
}

async function saveFx(g, charId, body, user) {
  const fx = (body || {}).fx;
  if (!fx || typeof fx !== "object" || Array.isArray(fx)) throw new HttpError(400, "send the recipes as { fx: { s1: {...}, s2: {...} } }");
  const clean = {};
  for (const slot of FX_SLOTS) {
    const r = fx[slot];
    if (r === undefined || r === null) continue;
    if (typeof r !== "object" || Array.isArray(r)) throw new HttpError(400, slot + " must be an object");
    if (Object.keys(r).length) clean[slot] = r;
  }
  const extra = Object.keys(fx).filter((k) => !FX_SLOTS.includes(k));
  if (extra.length) throw new HttpError(400, "unknown skill slot: " + extra.join(", "));
  const text = JSON.stringify(clean);
  if (text.length > KIT_MAX) throw new HttpError(413, "those recipes are too big to save");
  const [{ characters }, rows, mc] = await Promise.all([readAll(g), readFx(g), isMcId(charId) ? readMc(g) : []]);
  // An MC portrait (m-001…) has a row too: the player character's own skills are in the game's code, but when its
  // effect leaves is a matter of that portrait's animation (its release frames).
  const portrait = mc.find((o) => o.id === charId);
  const c = characters.find((o) => o.id === charId) || (portrait && { id: portrait.id, name: portrait.name || portrait.id });
  if (!c) throw new HttpError(404, "no character " + charId);
  const row = [c.id, c.name, text, user, now()];
  const had = rows.find((x) => x.char === c.id);
  if (had) await g.sheetsUpdate([{ range: `Fx!A${had.row}:E${had.row}`, values: [row] }]);
  else await g.sheetsAppend("Fx!A:E", [row]);
  const n = Object.keys(clean).length;
  await logChange(g, { area: "Skills", action: had ? "edited fx" : "added fx", target: c.id,
    summary: `${had ? "Edited" : "Added"} ${c.name}'s skill effects (${n} skill${n === 1 ? "" : "s"})`, link: portrait ? `#/mc/${c.id}` : `#/skills/builder/${c.id}` });
  return { fx: { char: c.id, name: c.name, fx: clean, updatedBy: user, updated: row[4] } };
}

// ------------------------------------------------------------------ sects
//
// One row per sect the vault has edited: its name, theme, lore, colour and its tiers as JSON (each tier: how many
// of the sect must be fielded, a name, an effect from the game's catalog and its amounts a and b). The Unity sync
// writes them to the game's Content/Data/sects.json; a sect with no row fights with the game's own tiers. The
// catalog (the effects the engine knows, and those default tiers) comes from the Unity sync into KV.

export const SECT_COLS = ["Sect", "Name", "Theme", "Lore", "Color", "Tiers", "Updated By", "Updated"];
const sectKey = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");

async function readSects(g) {
  await ensureTab(g, "Sects", SECT_COLS);
  const [rows] = await g.sheetsGet(["Sects!A2:H"]);
  return rows.map((r, i) => {
    let tiers = [];
    try { tiers = JSON.parse(String(cell(r[5])) || "[]"); } catch { /* left empty */ }
    return { key: sectKey(r[0]), name: String(cell(r[1])), theme: String(cell(r[2])), lore: String(cell(r[3])), color: String(cell(r[4])),
      tiers: Array.isArray(tiers) ? tiers : [], updatedBy: String(cell(r[6])), updated: String(cell(r[7])), row: i + 2 };
  }).filter((x) => x.key);
}

async function sectCatalog(g) {
  try { return JSON.parse((await g.kv.get("sectCatalog")) || "null"); } catch { return null; }
}

async function listSects(g) {
  const [sects, catalog] = await Promise.all([readSects(g), sectCatalog(g)]);
  return { sects: sects.map(({ row, ...x }) => x), catalog };
}

async function saveSect(g, key, body, user) {
  key = sectKey(key);
  if (!key) throw new HttpError(400, "a sect is named with letters");
  body = body || {};
  const catalog = await sectCatalog(g);
  const known = catalog && Array.isArray(catalog.effects) ? new Set(catalog.effects.map((e) => e.id)) : null;
  const text = (v, max) => String(v === undefined || v === null ? "" : v).trim().slice(0, max);
  const name = text(body.name, 40);
  const to = sectKey(name);
  if (!to) throw new HttpError(400, "a sect is named with letters");
  const color = text(body.color, 7);
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new HttpError(400, "a colour is like #7c5cff");
  if (!Array.isArray(body.tiers) || body.tiers.length > 6) throw new HttpError(400, "send up to 6 tiers");
  const amount = (v) => { const n = Number(v); if (v === "" || v === undefined || v === null) return 0; if (!Number.isFinite(n) || Math.abs(n) > 1000) throw new HttpError(400, "amounts are numbers up to 1000"); return Math.round(n * 100) / 100; };
  const tiers = body.tiers.map((t) => {
    const count = Number(t && t.count);
    if (!Number.isInteger(count) || count < 2 || count > 7) throw new HttpError(400, "a tier needs 2 to 7 of the sect fielded");
    const effect = text(t.effect, 40);
    if (!/^[A-Za-z]+$/.test(effect) || (known && !known.has(effect))) throw new HttpError(400, "unknown effect: " + effect);
    const flavor = text(t.flavor, 300);
    const atk = amount(t.atk), hp = amount(t.hp);
    return { count, name: text(t.name, 60) || effect, effect, a: amount(t.a), b: amount(t.b), ...(flavor ? { flavor } : {}), ...(atk ? { atk } : {}), ...(hp ? { hp } : {}) };
  }).sort((x, y) => x.count - y.count);
  const all = await readSects(g);
  const had = all.find((x) => x.key === key);
  let moved = null;
  if (to !== key) {
    if (all.some((x) => x.key === to)) throw new HttpError(409, "there is already a sect called " + name);
    moved = await renameSect(g, key, to, name);
    if (!had && !moved.heroes && !moved.defaults) throw new HttpError(404, "no sect " + key + " to rename");
  }
  // The same letters spelled another way: the heroes say it the new way too (the game shows a hero's own Sect).
  const respelled = moved ? 0 : await spellSect(g, key, name);
  const row = [to, name, text(body.theme, 200), text(body.lore, 10000), color, JSON.stringify(tiers), user, now()];
  if (had) await g.sheetsUpdate([{ range: `Sects!A${had.row}:H${had.row}`, values: [row] }]);
  else await g.sheetsAppend("Sects!A:H", [row]);
  const old = (had && had.name) || key;
  await logChange(g, moved
    ? { area: "Sects", action: "renamed", target: to, link: `#/sects/${to}`,
        summary: `Renamed the ${old} sect to ${name} (${moved.heroes} hero${moved.heroes === 1 ? "" : "es"}${moved.ticks ? ", " + moved.ticks + " Roadmap tick" + (moved.ticks === 1 ? "" : "s") : ""})` }
    : { area: "Sects", action: had ? "edited" : "wrote", target: to,
        summary: `${had ? "Edited" : "Wrote"} the ${name} sect (${tiers.map((t) => t.count + ": " + t.name).join(", ") || "no tiers"})${respelled ? `; ${respelled} hero${respelled === 1 ? "" : "es"} now say ${name}` : ""}`, link: `#/sects/${to}` });
  return { sect: { key: to, name, theme: row[2], lore: row[3], color, tiers, updatedBy: user, updated: row[7] }, ...(moved ? { renamed: { from: key, ...moved } } : {}), ...(respelled ? { respelled } : {}) };
}

// Writes `name` as the Sect of every hero whose sect has the key `from` and is spelled otherwise. How many changed.
async function spellSect(g, from, name) {
  const [chars] = await g.sheetsGet(["Characters!A2:J"]);
  const at = now();
  const writes = [];
  chars.forEach((r, i) => {
    if (r[0] && sectKey(r[5]) === from && String(cell(r[5])) !== name) writes.push({ range: `Characters!F${i + 2}`, values: [[name]] }, { range: `Characters!H${i + 2}`, values: [[at]] });
  });
  if (writes.length) await g.sheetsUpdate(writes);
  return writes.length / 2;
}

// A sect's new name, everywhere the vault keeps its key: the heroes' Sect column, the Roadmap's ticks and race, and
// the game's default tiers from the last Unity sync (so the old key doesn't linger as an empty sect until the next).
// The Sects row itself is rewritten by saveSect.
async function renameSect(g, from, to, name) {
  const heroes = await spellSect(g, from, name);
  let ticks = 0;
  const doc = await readRoadmap(g);
  const head = `hero:${from}:`;
  for (const k of Object.keys(doc.checks)) {
    if (!k.startsWith(head)) continue;
    doc.checks[`hero:${to}:` + k.slice(head.length)] = doc.checks[k];
    delete doc.checks[k];
    ticks++;
  }
  const race = doc.races[from];
  if (race !== undefined) { doc.races[to] = race; delete doc.races[from]; }
  if (ticks || race !== undefined) {
    const id = await roadmapId(g, true);
    await g.upload({ id, name: "roadmap.json", mimeType: "application/json", appProperties: { ahsvault: "roadmap" }, data: JSON.stringify(doc) });
  }
  let defaults = false;
  const catalog = await sectCatalog(g);
  if (catalog && Array.isArray(catalog.defaults)) {
    for (const d of catalog.defaults) if (d && sectKey(d.key) === from) { d.key = to; defaults = true; }
    if (defaults) await g.kv.put("sectCatalog", JSON.stringify(catalog));
  }
  return { heroes, ticks, race: race !== undefined, defaults };
}

async function saveSectCatalog(g, raw) {
  if (raw.length > 200000) throw new HttpError(413, "that catalog is too big");
  let c;
  try { c = JSON.parse(raw); } catch { throw new HttpError(400, "send JSON"); }
  if (!c || !Array.isArray(c.effects) || !Array.isArray(c.defaults)) throw new HttpError(400, "send { effects, defaults }");
  const clean = {
    effects: c.effects.filter((e) => e && /^[A-Za-z]+$/.test(e.id)).map((e) => ({ id: e.id, text: String(e.text || "").slice(0, 200), a: Number(e.a) || 0, b: Number(e.b) || 0, stat: !!e.stat })),
    defaults: c.defaults.filter((d) => d && sectKey(d.key)).map((d) => ({ key: sectKey(d.key), tiers: (Array.isArray(d.tiers) ? d.tiers : []).slice(0, 6).map((t) => ({
      count: Number(t.count) || 2, name: String(t.name || "").slice(0, 60), effect: String(t.effect || ""), a: Number(t.a) || 0, b: Number(t.b) || 0 })) })),
    at: now(),
  };
  await g.kv.put("sectCatalog", JSON.stringify(clean));
  return { effects: clean.effects.length, defaults: clean.defaults.length };
}

// ------------------------------------------------------------------ storymap
//
// The board is one JSON file in the vault folder:
//   { "format": "ahsvault-storymap", "version": 1,
//     "items":    { "<id>": { "id", "type", ...shape fields, "u": <ms saved>, "by": <email>, "del"?: true } },
//     "comments": { "<id>": { "id", "target", "text", "at", "u", "by", "del"?: true } } }
// Stage cards and character bubbles come from the Sheet; the board only keeps
// their positions ("stage:1-1") and what people add: arrows ("edge"), notes,
// sketch shapes, areas and comment pins. Saves send only the changed items and
// the newest save of each item wins, so two people can edit at once.

const STORY_TYPES = ["stage", "edge", "note", "rect", "ellipse", "diamond", "pen", "text", "area", "pin"];
const STORY_ID = /^[a-z]{2,8}:[A-Za-z0-9:_.\-]{1,90}$/;
const TOMBSTONE_DAYS = 60;

function emptyStorymap() {
  return { format: "ahsvault-storymap", version: 1, items: {}, comments: {} };
}

async function storymapId(g, create) {
  await g.setup();
  let id = await g.kv.get("storymap:id");
  if (id) return id;
  const found = (await g.listFiles("appProperties has { key='ahsvault' and value='storymap' } and trashed=false"))[0];
  if (found) id = found.id;
  else if (create) {
    const f = await g.upload({ name: "storymap.json", mimeType: "application/json", parents: [g.cfg.rootId],
      appProperties: { ahsvault: "storymap" }, data: JSON.stringify(emptyStorymap()) });
    id = f.id;
  }
  if (id) await g.kv.put("storymap:id", id);
  return id;
}

async function readStorymap(g) {
  const id = await storymapId(g, false);
  if (!id) return { id: null, doc: emptyStorymap() };
  const res = await g.call(`${DRIVE}/files/${id}?alt=media`, {}, true);
  if (res.status === 404) { // deleted in Drive: start over
    await g.kv.delete("storymap:id");
    return { id: null, doc: emptyStorymap() };
  }
  if (!res.ok) throw new HttpError(502, "could not read the storymap");
  let doc;
  try { doc = JSON.parse(await res.text()); } catch { doc = emptyStorymap(); }
  doc.items = doc.items || {};
  doc.comments = doc.comments || {};
  return { id, doc };
}

async function getStorymap(g) {
  return { doc: (await readStorymap(g)).doc };
}

function cleanStoryItem(it) {
  if (!it || typeof it !== "object" || Array.isArray(it)) throw new HttpError(400, "bad item");
  if (!STORY_ID.test(String(it.id || ""))) throw new HttpError(400, "bad item id");
  if (!STORY_TYPES.includes(it.type)) throw new HttpError(400, "bad item type");
  const size = JSON.stringify(it).length;
  if (size > 60000) throw new HttpError(400, "item too large");
  const out = { ...it };
  delete out.u; delete out.by;
  return out;
}

async function saveStorymap(g, body, user) {
  const items = Array.isArray(body.items) ? body.items : [];
  const comments = Array.isArray(body.comments) ? body.comments : [];
  if (items.length > 2000 || comments.length > 500) throw new HttpError(400, "too many changes at once");
  const { doc } = await readStorymap(g);
  const t = Date.now();
  for (const raw of items) {
    const it = cleanStoryItem(raw);
    doc.items[it.id] = { ...it, u: t, by: user };
  }
  for (const raw of comments) {
    if (!raw || !STORY_ID.test(String(raw.id || "")) || !STORY_ID.test(String(raw.target || ""))) throw new HttpError(400, "bad comment");
    const prev = doc.comments[raw.id];
    if (prev && prev.by !== user) throw new HttpError(403, "you can only change your own comments");
    doc.comments[raw.id] = {
      id: raw.id, target: raw.target, text: String(raw.text || "").slice(0, 4000),
      at: prev ? prev.at : new Date(t).toISOString(), u: t, by: user, ...(raw.del ? { del: true } : {}),
    };
  }
  // Forget deletions old enough that every open board has seen them.
  const cutoff = t - TOMBSTONE_DAYS * 86400 * 1000;
  for (const bag of [doc.items, doc.comments]) {
    for (const [k, v] of Object.entries(bag)) if (v.del && v.u < cutoff) delete bag[k];
  }
  const data = JSON.stringify(doc);
  if (data.length > 8 * 1024 * 1024) throw new HttpError(413, "the storymap is too big");
  const id = await storymapId(g, true);
  await g.upload({ id, name: "storymap.json", mimeType: "application/json", appProperties: { ahsvault: "storymap" }, data });
  const quiet = "log:storymap:" + user;
  if (!(await g.kv.get(quiet))) {
    await g.kv.put(quiet, "1", { expirationTtl: 300 });
    const n = items.length + comments.length;
    await logChange(g, { area: "Storymap", action: "edited", target: "storymap",
      summary: `Edited the Storymap (${n} change${n === 1 ? "" : "s"}${comments.length ? `, ${comments.length} comment${comments.length === 1 ? "" : "s"}` : ""})`, link: "#/map" });
  }
  return { doc };
}

// ------------------------------------------------------------------ roadmap
//
// The Roadmap tab's ticks: one JSON file in the vault's Drive folder (roadmap.json). The page decides what the
// goals are (the sects come from the Characters tab); this only keeps which keys are ticked, by whom and when,
// and the race each sect is filed under. Each key is saved on its own, the newest save winning, so two people
// can tick at once.

const ROADMAP_KEY = /^[a-z0-9]+(:[a-z0-9_-]+){1,3}$/;
const ROADMAP_MAX = 3000;

const emptyRoadmap = () => ({ format: "ahsvault-roadmap", version: 1, checks: {}, races: {} });

async function roadmapId(g, create) {
  await g.setup();
  let id = await g.kv.get("roadmap:id");
  if (id) return id;
  const found = (await g.listFiles("appProperties has { key='ahsvault' and value='roadmap' } and trashed=false"))[0];
  if (found) id = found.id;
  else if (create) {
    const f = await g.upload({ name: "roadmap.json", mimeType: "application/json", parents: [g.cfg.rootId],
      appProperties: { ahsvault: "roadmap" }, data: JSON.stringify(emptyRoadmap()) });
    id = f.id;
  }
  if (id) await g.kv.put("roadmap:id", id);
  return id;
}

async function readRoadmap(g) {
  const id = await roadmapId(g, false);
  if (!id) return emptyRoadmap();
  const res = await g.call(`${DRIVE}/files/${id}?alt=media`, {}, true);
  if (res.status === 404) { await g.kv.delete("roadmap:id"); return emptyRoadmap(); } // deleted in Drive: start over
  if (!res.ok) throw new HttpError(502, "could not read the roadmap");
  let doc;
  try { doc = JSON.parse(await res.text()); } catch { doc = emptyRoadmap(); }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) doc = emptyRoadmap();
  doc.checks = doc.checks && typeof doc.checks === "object" ? doc.checks : {};
  doc.races = doc.races && typeof doc.races === "object" ? doc.races : {};
  return doc;
}

// Names are shown, emails are not: the page gets who ticked a goal by name only.
const roadmapOut = (doc) => ({ checks: doc.checks, races: doc.races });

async function getRoadmap(g) {
  return roadmapOut(await readRoadmap(g));
}

// body: { set: { key: true|false }, races: { sectKey: "race name" | "" } }
async function saveRoadmap(g, body, user) {
  const set = body && body.set && typeof body.set === "object" && !Array.isArray(body.set) ? Object.entries(body.set) : [];
  const races = body && body.races && typeof body.races === "object" && !Array.isArray(body.races) ? Object.entries(body.races) : [];
  if (!set.length && !races.length) throw new HttpError(400, "nothing to save");
  if (set.length > 200 || races.length > 200) throw new HttpError(400, "too many changes at once");
  for (const [k, v] of set) if (!ROADMAP_KEY.test(k) || k.length > 80 || typeof v !== "boolean") throw new HttpError(400, "bad goal");
  for (const [k, v] of races) if (!/^[a-z][a-z0-9_-]{0,39}$/.test(k) || typeof v !== "string") throw new HttpError(400, "bad race"); // a sect's key, or boss_<id>
  const doc = await readRoadmap(g);
  const at = now(), name = (g.who && g.who.name) || user.split("@")[0];
  let ticked = 0, cleared = 0;
  for (const [k, v] of set) {
    if (v) { if (!doc.checks[k]) ticked++; doc.checks[k] = { at, by: name }; }
    else if (doc.checks[k]) { delete doc.checks[k]; cleared++; }
  }
  for (const [k, v] of races) {
    const race = v.replace(/\s+/g, " ").trim().slice(0, 30);
    if (race) doc.races[k] = race; else delete doc.races[k];
  }
  if (Object.keys(doc.checks).length > ROADMAP_MAX) throw new HttpError(413, "the roadmap is too big");
  const id = await roadmapId(g, true);
  await g.upload({ id, name: "roadmap.json", mimeType: "application/json", appProperties: { ahsvault: "roadmap" }, data: JSON.stringify(doc) });
  // One Sitelog line per person every five minutes, not one a tick.
  const quiet = "log:roadmap:" + user;
  if ((ticked || cleared || races.length) && !(await g.kv.get(quiet))) {
    await g.kv.put(quiet, "1", { expirationTtl: 300 });
    await logChange(g, { area: "Roadmap", action: "edited", target: "roadmap", summary: "Updated the Roadmap", link: "#/roadmap" });
  }
  return roadmapOut(doc);
}

// --------------------------------------------------------------------- bits

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function sameEmail(a, b) {
  return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
}

function b64urlEncode(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(s) {
  const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function b64urlDecodeText(s) {
  return new TextDecoder().decode(b64urlToBytes(s));
}
