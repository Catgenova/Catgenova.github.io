// AH Vault page: characters, their art, and battle narration. Talks only to
// the Worker (config.js `api`), which reads and writes the Google Drive.
(function () {
  "use strict";

  const CFG = window.AHSVAULT_CONFIG || {};
  const API = String(CFG.api || "").replace(/\/+$/, "");
  const ELEMENTS = ["fire", "wind", "water", "dark", "light"];
  const CLASSES = ["frontline support", "frontline attack", "frontline tank", "center support", "center attack", "backline support", "backline attack"];
  const ANIMS = ["idle", "idle1", "idle2", "skill1", "skill2", "skill3", "death"];
  const PORTRAITS = ["portrait_idle", "portrait_talk", "portrait_laugh", "portrait_react", "portrait_mad"];
  const SHEET_SLOTS = [...ANIMS, ...PORTRAITS];
  // The MC tab: the players' own portraits (m-001…), with more idles than a hero and death (the Worker's MC_SLOTS).
  const MC_ANIMS = ["idle", "idle1", "idle2", "idle3", "idle4", "skill1", "skill2", "skill3", "death"];
  const MC_PORTRAITS = ["portrait_idle", "portrait_idle1", "portrait_idle2", "portrait_idle3", "portrait_idle4", "portrait_talk", "portrait_laugh", "portrait_react", "portrait_mad"];
  const MC_SLOTS = [...MC_ANIMS, ...MC_PORTRAITS];
  const MC_BUST_LABEL = { portrait_idle: "Idle", portrait_idle1: "Idle 1", portrait_idle2: "Idle 2", portrait_idle3: "Idle 3", portrait_idle4: "Idle 4",
    portrait_talk: "Talk", portrait_laugh: "Laugh", portrait_react: "React", portrait_mad: "Mad" };
  // In narration: "MC" is whichever portrait the player chose; a code (m-001) is that portrait whoever plays.
  // The Bosses tab: each boss (b-001…) has three stages, and each stage its own art, filed under the stage's code
  // (b-001-2) with these slots (the Worker's BOSS_SLOTS). "Portrait" is the bust's idle sheet.
  const BOSS_ANIMS = ["idle", "idle1", "skill1", "skill2", "skill3", "death", "stageup"];
  const BOSS_PORTRAITS = ["portrait_idle", "portrait_laugh", "portrait_mad", "portrait_talk", "portrait_react"];
  const BOSS_SLOTS = [...BOSS_ANIMS, ...BOSS_PORTRAITS];
  // "Stage up" is the change into the next stage: the last stage has none.
  const bossAnims = (n) => BOSS_ANIMS.filter((s) => s !== "stageup" || n < 3);
  const bossSlots = (n) => [...bossAnims(n), ...BOSS_PORTRAITS];
  const BOSS_SLOT_TOTAL = [1, 2, 3].reduce((sum, n) => sum + bossSlots(n).length, 0);
  const BOSS_BUST_LABEL = { portrait_idle: "Portrait", portrait_laugh: "Portrait laugh", portrait_mad: "Portrait mad", portrait_talk: "Portrait talk", portrait_react: "Portrait react" };
  const BOSS_STAGES = [1, 2, 3];
  const MC_PLAYER = "MC";
  const isMc = (id) => /^m-\d{3,6}$/.test(String(id));
  const isBust = (slot) => String(slot).startsWith("portrait_");
  const ANIM_LABEL = { idle: "Idle", idle1: "Idle 1", idle2: "Idle 2", idle3: "Idle 3", idle4: "Idle 4",
    portrait_idle1: "Portrait idle 1", portrait_idle2: "Portrait idle 2", portrait_idle3: "Portrait idle 3", portrait_idle4: "Portrait idle 4", skill1: "Skill 1", skill2: "Skill 2", skill3: "Skill 3", death: "Death", stageup: "Stage up",
    portrait_idle: "Portrait idle", portrait_talk: "Portrait talk", portrait_laugh: "Portrait laugh", portrait_react: "Portrait react", portrait_mad: "Portrait mad", portrait: "Old portrait" };
  const BUST_LABEL = { portrait_idle: "Idle", portrait_talk: "Talk", portrait_laugh: "Laugh", portrait_react: "React", portrait_mad: "Mad" };
  // A skill's own painted effects (the worker's FX_ART): sheets the game cuts from a painted set's stage layers with its
  // Tools/painted-fx.mjs and plays with the skill's animation. They carry placement the upload dialog cannot give
  // (pivot, start frame, reach), so the page shows and removes them but does not upload them.
  const FX_PARTS = ["back", "front", "reach", "hit", "ally"];
  const FX_PART_LABEL = { back: "Behind caster", front: "Over caster", reach: "Caster to target", hit: "On target", ally: "On ally" };
  const FX_SLOTS = [1, 2, 3].flatMap((n) => FX_PARTS.map((part) => `fx_s${n}_${part}`));
  for (const s of FX_SLOTS) ANIM_LABEL[s] = `Skill ${s[4]} effect (${FX_PART_LABEL[s.slice(6)].toLowerCase()})`;
  const SCENE_SLOTS = ["L1", "L2", "L3", "R1", "R2", "R3"];
  const PHASE_LABEL = { pre: "Pre-battle", post: "Post-battle", win: "Victory", loss: "Defeat" };
  function phaseTitle(phase) {
    if (PHASE_LABEL[phase]) return PHASE_LABEL[phase];
    const [when,side,id,skill,n] = phase.split("-");
    if (when === "turn") return "Turn " + side;
    const who = id === "mc" ? "MC" : state.characters.find(c=>c.id === id)?.name || id;
    return [when === "before" ? "Before" : "After",side,who,skill,"#" + n].join(" ");
  }
  // A line can be said (or emoted) by a whole side or the whole room, as well as by one character.
  const LINE_GROUPS = [["LALL", "Left · all (LALL)"], ["RALL", "Right · all (RALL)"], ["ALL", "Everyone (ALL)"]];
  const EMOTES = [["laugh", "Laugh"], ["react", "React"], ["mad", "Mad"]];
  // The most characters a dialogue line holds in the game (DialogueScene.MaxLine); the counter shows from 3/4 of it.
  const MAX_LINE = 160;
  // A scene's status, as the Worker keeps it: only approved scenes go to the game.
  const SCENE_STATUS = [["draft", "Draft"], ["ready", "Ready for review"], ["approved", "Approved"]];
  const statusChip = (s) => { const st = s.status || "draft"; return `<span class="chip st-${st}" title="${st === "approved" ? "Goes to the game" : "Stays in the vault until approved"}">${(SCENE_STATUS.find(([v]) => v === st) || SCENE_STATUS[0])[1]}</span>`; };
  const lenText = (n) => (n >= MAX_LINE * 0.75 ? `${n}/${MAX_LINE}` : "");
  // The battle environments, as the web game (same site) serves them; chapter n is fought in location n-1.
  const LOCATIONS = ["Clearing", "Canyon", "Bonefield", "Meadow", "Valley", "Savanna", "Glade", "Snowfield", "Volcano"];
  // Unreleased paintings stay in this authenticated tab. Never request them from the public game.
  const localMaps = new Map();
  const privateMaps = ["Cliff","Coliseum","WetStairs","Sluice"];
  const locationURL = (name) => privateMaps.includes(name) ? localMaps.get(name) || null : `/ahsummoners/assets/battle_bg_${name.toLowerCase()}.png`;
  const stageLocation = (stage) => (isAct(stage) && state.scenes.find(s=>s.stage===stage && s.wave)?.background) || LOCATIONS[(Math.max(1, parseInt(stage, 10) || 1) - 1) % LOCATIONS.length];
  const BLANK_LINES = 15;
  const SESSION_KEY = "ahsvault.session";
  const LORE_MAX = 10000;
  // Set by the character page while it shows lore: true when it holds unsaved edits.
  let loreGuard = null, lastHash = location.hash, skipRoute = false;
  window.addEventListener("beforeunload", (e) => { if (loreGuard && loreGuard()) { e.preventDefault(); e.returnValue = ""; } });

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const app = $("#app");
  const dlg = $("#dlg");

  let session = readSession();
  let state = null;
  let loading = null;
  // Characters browser: facets, sort and the selected hero.
  const filter = { q: "", els: new Set(), stars: new Set(), status: "any", sect: "", sort: "race" };
  let selectedId = "", lastOrder = [];
  let kitLevel = "1"; // the character page's kit view: "1" or "max"
  let facetsOpen = false; // the Characters filters, folded away on phones
  // The phone account menu closes when you tap anywhere else.
  document.addEventListener("click", (e) => { const m = document.querySelector(".who-menu"); if (m && m.open && !m.contains(e.target)) m.open = false; });
  const phone = () => window.matchMedia("(max-width: 700px)").matches;

  // ------------------------------------------------------------ helpers

  function esc(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  const cap = (s) => String(s || "").replace(/(^|\s)\S/g, (m) => m.toUpperCase());
  // True while the page that started a save is still the one on screen, so a
  // slow save never drags you back from wherever you went meanwhile.
  const stillOn = (hash) => location.hash === hash;
  const stars = (n) => (n ? "★".repeat(n) + "☆".repeat(5 - n) : "");

  function readSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { return null; }
  }
  function saveSession(s) {
    session = s;
    try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch { /* private mode */ }
  }

  function toast(msg, err) {
    const t = document.createElement("div");
    t.className = "toast" + (err ? " err" : "");
    t.textContent = msg;
    $("#toasts").append(t);
    while ($("#toasts").children.length > 3) $("#toasts").firstChild.remove();
    setTimeout(() => t.remove(), err ? 6000 : 3000);
  }

  // A styled yes/no box for anything that deletes or replaces. Resolves true
  // only on the confirm button; Escape, Cancel and closing all mean no.
  // `body` and `media` are HTML: pass only escaped text and our own markup.
  function confirmBox({ title, body = "", media = "", ok = "Delete", danger = true }) {
    return new Promise((resolve) => {
      let d = document.getElementById("confirm");
      if (!d) { d = document.createElement("dialog"); d.id = "confirm"; d.className = "confirm"; document.body.append(d); }
      if (d.open) d.close("");
      d.innerHTML = `<form method="dialog" class="cf">
        <h2>${esc(title)}</h2>${body ? `<p>${body}</p>` : ""}${media ? `<div class="cf-media">${media}</div>` : ""}
        <div class="row end"><button value="" class="cf-cancel">Cancel</button><button value="ok" class="${danger ? "danger-fill" : "primary"}">${esc(ok)}</button></div></form>`;
      d.returnValue = "";
      d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true });
      d.showModal();
      d.querySelector(".cf-cancel").focus();
      hydrate(d);
    });
  }

  async function api(path, opts = {}) {
    const headers = new Headers(opts.headers || {});
    if (session) headers.set("Authorization", "Bearer " + session.token);
    if (opts.json !== undefined) { headers.set("Content-Type", "application/json"); opts.body = JSON.stringify(opts.json); }
    const res = await fetch(API + path, { method: opts.method || "GET", headers, body: opts.body });
    if (res.status === 401 && path !== "/api/session") { saveSession(null); state = null; route(); throw new Error("Please sign in again."); }
    if (opts.raw) { if (!res.ok) throw new Error("Couldn't load a file (" + res.status + ")"); return res; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Something went wrong (" + res.status + ")");
    return body;
  }

  async function load(force) {
    if (state && !force) return state;
    if (!loading) loading = api("/api/state").then((s) => (state = s)).finally(() => { loading = null; });
    return loading;
  }

  // Vault files need the session token, so they're fetched and shown as blob
  // URLs. The ?v= makes a replaced file a new URL (and lets the browser cache).
  const blobs = new Map();
  function fileURL(asset) {
    const key = asset.id + "@" + asset.modifiedTime;
    if (!blobs.has(key)) {
      blobs.set(key, api(`/api/files/${asset.id}?v=${encodeURIComponent(asset.modifiedTime)}`, { raw: true })
        .then((r) => r.blob()).then((b) => URL.createObjectURL(b))
        .catch((e) => { blobs.delete(key); throw e; }));
    }
    return blobs.get(key);
  }

  function assetsOf(id) {
    const out = {};
    for (const a of state.assets) if (a.char === id) (out[a.slot] = out[a.slot] || {})[a.kind] = a;
    return out;
  }

  const placeholder = (label) => `<div class="empty"><div>${esc(label)}</div></div>`;

  // Art box for a slot: the WebP preview if there is one, else the sheet
  // animated on a canvas, else "Empty".
  const floorCls = (el) => "floor fl-" + (ELEMENTS.includes(el) ? el : "none");
  function artInner(a) {
    if (a.portrait) return `<img alt="" data-file="${esc(a.portrait.id)}" data-v="${esc(a.portrait.modifiedTime)}">`;
    if (a.preview) return `<img alt="" data-file="${esc(a.preview.id)}" data-v="${esc(a.preview.modifiedTime)}">`;
    if (a.sheet) return `<canvas data-sheet="${esc(a.sheet.id)}" data-v="${esc(a.sheet.modifiedTime)}"></canvas>`;
    return "";
  }
  function artBox(slotAssets, emptyLabel, element, bust) {
    const inner = artInner(slotAssets || {});
    return inner ? `<div class="art ${floorCls(element)}${bust ? " bust" : ""}">${inner}</div>` : placeholder(emptyLabel);
  }

  // Fill in every image and canvas the last render left waiting.
  function fill(el) {
    if (el.tagName === "IMG") {
      fileURL({ id: el.dataset.file, modifiedTime: el.dataset.v }).then((u) => { el.src = u; }).catch(() => { el.alt = "couldn't load"; });
      return;
    }
    const a = state.assets.find((x) => x.id === el.dataset.sheet);
    if (!a) return;
    fileURL(a).then((u) => {
      const im = new Image();
      im.onload = () => Sprite.play(el, im, a.meta);
      im.src = u;
    }).catch(() => {});
  }
  let seeer = null;
  function hydrate(root = app) {
    const els = $$("img[data-file], canvas[data-sheet]", root);
    if (!("IntersectionObserver" in window)) { els.forEach(fill); return; }
    if (root === app && seeer) { seeer.disconnect(); seeer = null; }
    if (!seeer) {
      seeer = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { seeer.unobserve(e.target); fill(e.target); }
      }, { rootMargin: "600px 0px" });
    }
    els.forEach((el) => seeer.observe(el));
  }

  // Full-height pages (chat, tasks, storymap) size themselves to what's left under the
  // top bar, which is taller on phones (brand row + nav row).
  function topHeight() { const t = $(".top"); if (t) document.documentElement.style.setProperty("--top-h", t.offsetHeight + "px"); }
  window.addEventListener("resize", topHeight);

  function setNav(which) {
    $("#nav").hidden = !session;
    for (const a of $$("#nav a")) a.classList.toggle("on", a.dataset.nav === which);
    const who = $("#who");
    who.hidden = !session;
    if (session) {
      const links = state ? `<a href="#/import">Import</a> <a href="${esc(state.links.sheet)}" target="_blank" rel="noopener">Sheet</a>
        <a href="${esc(state.links.folder)}" target="_blank" rel="noopener">Drive</a>` : "";
      // Wide screens: everything in a row. Phones: one round button with the same inside.
      who.innerHTML = `<span class="who-row">${links}<span>${esc(session.email)}</span><button class="link signout">Sign out</button></span>
        <details class="who-menu"><summary aria-label="Account">${esc((session.name || session.email || "?").charAt(0).toUpperCase())}</summary>
          <div class="who-pop"><span class="mono">${esc(session.email)}</span>${links}<button class="link signout">Sign out</button></div></details>`;
      for (const b of $$(".signout", who)) b.onclick = () => { saveSession(null); state = null; blobs.clear(); try { google.accounts.id.disableAutoSelect(); } catch { /* not loaded */ } route(); };
    }
    topHeight();
    // On a phone the nav is one sideways-scrolling row: keep the current tab in view.
    const on = $("#nav a.on");
    if (on && on.scrollIntoView && $("#nav").scrollWidth > $("#nav").clientWidth) on.scrollIntoView({ block: "nearest", inline: "center" });
  }

  // ------------------------------------------------------------ routing

  window.addEventListener("hashchange", route);

  async function route() {
    if (skipRoute) { skipRoute = false; return; }
    // Leaving a character page with unsaved lore asks first; staying keeps the text.
    const guard = loreGuard && loreGuard();
    if (guard && location.hash !== lastHash) {
      const leave = await confirmBox(typeof guard === "string" ? { title: "Leave without saving?", body: guard, ok: "Leave" }
        : { title: "Leave without saving the lore?", body: "Your changes to this character's lore haven't been saved.", ok: "Leave" });
      if (!leave) { skipRoute = true; location.hash = lastHash; return; }
    }
    loreGuard = null;
    lastHash = location.hash;
    if (dlg.open) dlg.close();
    const cf = document.getElementById("confirm"); if (cf && cf.open) cf.close("");
    if (window.Storymap) Storymap.unmount();
    if (window.Tasks) Tasks.unmount();
    if (window.Chat) Chat.unmount();
    if (window.Sitelog) Sitelog.unmount();
    if (window.Moderation) Moderation.unmount();
    if (window.LiveOps) LiveOps.unmount();
    if (window.Roadmap) Roadmap.unmount();
    if (window.HeroUsage) HeroUsage.unmount();
    if (window.Finances) Finances.unmount();
    if (window.Skills) Skills.unmount();
    if (window.Sects) Sects.unmount();
    if (window.SectMap) SectMap.unmount();
    if (window.Canon) Canon.unmount();
    app.onclick = app.oninput = app.onchange = null; // a tab's handlers on the shared element (Sects, Lore, Live ops, Hero usage) go with it
    document.body.classList.remove("wide");
    if (!API || !CFG.googleClientId) return notConfigured();
    if (!session) return signIn();
    const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const [page, a, b] = hash.split("/");
    const navKey = page === "mc" ? "mc" : page === "env" ? "env" : page === "scenes" || page === "scene" ? "scenes" : page === "map" ? "map" : page === "tasks" ? "tasks" : page === "chat" ? "chat" : page === "log" ? "log" : page === "skills" ? "skills" : page === "moderation" ? "moderation" : page === "liveops" ? "liveops" : page === "roadmap" ? "roadmap" : page === "herousage" ? "herousage" : page === "finances" ? "finances" : page === "sects" ? "sects" : page === "lore" || page === "canon" ? "lore" : page === "mindmap" || page === "sectmap" ? "mindmap" : page === "bosses" ? "bosses" : "characters";
    setNav(navKey);
    try {
      if (!state) app.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading the vault…</p>`;
      // The Characters list is sorted by race: a first visit waits for the races, a later one draws with the ones
      // kept and draws again only if they have changed since.
      const kept = !!filedRaces, races = !page ? loadRaces() : null;
      await load();
      setNav(navKey);
      if (!page) {
        if (!kept) await races;
        else races.then((changed) => { if (changed && !location.hash.replace(/^#\/?/, "") && $("#tiles")) charactersView(); });
        return charactersView();
      }
      if (page === "import") return AnimationImport.mount(app, state, api, load);
      if (page === "new") return characterForm(null);
      if (page === "c" && a) return characterView(a);
      if (page === "mc") return a ? mcPage(a) : mcView();
      if (page === "bosses") return a ? bossPage(a) : bossesView();
      if (page === "env") return a ? envPage(a) : envView();
      if (page === "scenes") return scenesView();
      if (page === "scene") return sceneEditor(a === "new" ? null : a, b);
      if (page === "map") return Storymap.mount(app, { stage: a === "stage" ? b : "" });
      if (page === "tasks") return Tasks.mount(app, a === "new" ? { newFor: b || "" } : a === "card" ? { open: b } : {});
      if (page === "chat") return Chat.mount(app);
      if (page === "log") return Sitelog.mount(app);
      if (page === "moderation") return Moderation.mount(app);
      if (page === "liveops") return LiveOps.mount(app);
      if (page === "roadmap") return Roadmap.mount(app);
      if (page === "herousage") return HeroUsage.mount(app);
      if (page === "finances") return Finances.mount(app);
      if (page === "mindmap" || page === "sectmap") return SectMap.mount(app);
      if (page === "lore" || page === "canon") return Canon.mount(app);
      if (page === "sects") { loreGuard = () => Sects.unsaved() && "Your changes to this sect haven't been saved."; return Sects.mount(app, { sect: a }); }
      if (page === "skills") return Skills.mount(app, a === "attr" ? { attr: b } : { section: a, hero: a === "builder" ? b : "" });
      location.hash = "#/";
    } catch (e) {
      if (!session) return;
      app.innerHTML = `<div class="panel center pad"><h2>Couldn't open the vault</h2><p class="muted">${esc(e.message)}</p>
        <button class="primary" id="retry">Try again</button></div>`;
      $("#retry").onclick = () => { state = null; route(); };
    }
  }

  function notConfigured() {
    setNav(null);
    app.innerHTML = `<div class="signin"><div class="panel"><h1>AH Vault</h1>
      <p class="muted">Not set up yet: fill in <code>ahsvault/config.js</code> with the Worker address and the Google client id.</p></div></div>`;
  }

  function signIn() {
    setNav(null);
    app.innerHTML = `<div class="signin"><div class="panel"><h1>AH Vault</h1>
      <p class="muted">Sign in with an approved Google account.</p><div id="gbtn"></div><p class="small muted" id="signmsg"></p></div></div>`;
    const go = () => {
      if (!window.google || !google.accounts || !google.accounts.id) return setTimeout(go, 150);
      google.accounts.id.initialize({ client_id: CFG.googleClientId, callback: onCredential, auto_select: true, use_fedcm_for_prompt: true });
      google.accounts.id.renderButton($("#gbtn"), { theme: "outline", size: "large", shape: "pill", text: "signin_with" });
    };
    go();
  }

  async function onCredential(resp) {
    const msg = $("#signmsg");
    if (msg) msg.innerHTML = `<span class="spinner"></span> Checking…`;
    try {
      const s = await api("/api/session", { method: "POST", json: { credential: resp.credential } });
      saveSession(s);
      route();
    } catch (e) {
      if (msg) msg.textContent = e.message;
    }
  }

  // ------------------------------------------------------------ characters

  function completeness(id) {
    const a = assetsOf(id);
    const have = SHEET_SLOTS.filter((s) => a[s] && a[s].sheet).length;
    return { have, of: SHEET_SLOTS.length };
  }

  const SLOT_ORDER = SHEET_SLOTS;
  const SLOT_SHORT = { idle: "idle", idle1: "idle1", idle2: "idle2", skill1: "skill1", skill2: "skill2", skill3: "skill3", death: "death", stageup: "stage up",
    portrait_idle: "portrait idle", portrait_talk: "portrait talk", portrait_laugh: "portrait laugh", portrait_react: "portrait react", portrait_mad: "portrait mad" };
  const STATUS = [
    ["any", "Any", () => true],
    ["full", "All animations", (i) => i.anims === ANIMS.length],
    ["idleonly", "Idle only", (i) => i.has.idle && i.anims === 1],
    ["noidle", "No idle", (i) => !i.has.idle],
    ["allportraits", "All portraits", (i) => i.busts === PORTRAITS.length],
    ["noportrait", "No portraits", (i) => i.busts === 0],
  ];
  function artInfo(id) {
    const a = assetsOf(id);
    const has = Object.fromEntries(SLOT_ORDER.map((s) => [s, !!(a[s] && a[s].sheet)]));
    return { a, has, anims: ANIMS.filter((s) => has[s]).length, busts: PORTRAITS.filter((s) => has[s]).length };
  }
  const idNum = (id) => Number(String(id).replace(/\D/g, "")) || 0;
  const SORTS = {
    id: (x, y) => idNum(x.id) - idNum(y.id),
    name: (x, y) => x.name.localeCompare(y.name),
    stars: (x, y) => (Number(y.stars) || 0) - (Number(x.stars) || 0) || idNum(x.id) - idNum(y.id),
    element: (x, y) => ELEMENTS.indexOf(x.element) - ELEMENTS.indexOf(y.element) || idNum(x.id) - idNum(y.id),
    // Sects in roster order (where each sect's first hero sits), then by ID within the sect; no sect last.
    sect: (x, y) => sectRank(x.sect) - sectRank(y.sect) || idNum(x.id) - idNum(y.id),
  };
  // A sect's race: the one it is filed under on the Roadmap (/api/roadmap), else the web game's own fifteen
  // (roadmap.js). The last answer is kept in this browser, so the list is drawn at once and in the same order when
  // the Roadmap can't be read; a first visit waits for it.
  const NO_RACE = "No race yet", RACES_KEY = "ahsvault.races";
  const sectKeyOf = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  let filedRaces = null;
  try { const kept = JSON.parse(localStorage.getItem(RACES_KEY) || "null"); if (kept && typeof kept === "object") filedRaces = kept; } catch { /* none kept */ }
  const raceOf = (sect) => { const k = sectKeyOf(sect); return (filedRaces && filedRaces[k]) || ((window.Roadmap && Roadmap.knownRace) || {})[k] || NO_RACE; };
  // -> whether the races differ from the ones the list was last drawn with
  async function loadRaces() {
    try {
      const res = await api("/api/roadmap");
      const next = {};
      for (const [k, v] of Object.entries((res && res.races) || {})) if (!k.startsWith("boss_")) next[k] = v;
      const changed = JSON.stringify(next) !== JSON.stringify(filedRaces || {});
      filedRaces = next;
      try { localStorage.setItem(RACES_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return changed;
    } catch { if (!filedRaces) filedRaces = {}; return false; }
  }
  // Every race with its sects: races by name (a sect with none on record last), a race's sects in the order of the
  // elements (each sect by its heroes' commonest one), then by name. The order of the list sorted by race.
  function raceGroups() {
    const sects = new Map();
    for (const c of state.characters) {
      if (!c.sect) continue;
      const s = sects.get(c.sect) || { name: c.sect, heroes: 0, els: {} };
      s.heroes++;
      if (c.element) s.els[c.element] = (s.els[c.element] || 0) + 1;
      sects.set(c.sect, s);
    }
    const races = new Map();
    for (const s of sects.values()) {
      s.el = elRank((Object.entries(s.els).sort((a, b) => b[1] - a[1])[0] || [])[0]);
      const race = raceOf(s.name);
      if (!races.has(race)) races.set(race, { race, sects: [], heroes: 0 });
      races.get(race).sects.push(s); races.get(race).heroes += s.heroes;
    }
    const out = [...races.values()].sort((a, b) => (a.race === NO_RACE) - (b.race === NO_RACE) || a.race.localeCompare(b.race));
    for (const g of out) g.sects = g.sects.sort((a, b) => a.el - b.el || a.name.localeCompare(b.name)).map((s) => s.name);
    return out;
  }
  const elRank = (e) => (ELEMENTS.indexOf(e) + 1) || 9;
  function sectRank(sect) {
    if (!sect) return Infinity;
    let best = Infinity;
    for (const c of state.characters) if (c.sect === sect) best = Math.min(best, idNum(c.id));
    return best;
  }
  // A hero's positional icon: its own upload, else its role's default (shipped
  // with the site), else one uploaded by another hero with the same role.
  // -> { asset } (a Drive file) | { url } (a site file) | null, plus `own`.
  function positionalIcon(id, role) {
    const own = state && assetsOf(id).icon_positional;
    if (own && own.icon) return { asset: own.icon, own: true };
    if (!role || !window.Rubric) return null;
    if (Rubric.ROLE_ICONS[role]) return { url: Rubric.ROLE_ICONS[role], own: false };
    const donor = ((state && state.kits) || []).filter((k) => k.char !== id && k.kit && k.kit.positional && k.kit.positional.role === role)
      .map((k) => assetsOf(k.char).icon_positional).find((x) => x && x.icon);
    return donor ? { asset: donor.icon, own: false } : null;
  }

  // Saved kits (the Sheet's Kits tab): built, and balanced by the current rubric.
  const kitOf = (id) => ((state && state.kits) || []).find((k) => k.char === id && k.kit);
  const balanceMemo = new Map();
  function kitInfo(id) {
    const k = kitOf(id);
    if (!k || !window.Rubric) return { built: !!k, balanced: false };
    const key = id + "@" + k.updated;
    if (!balanceMemo.has(key)) { let b = null; try { b = Rubric.balanceOf(k.kit); } catch { /* unreadable kit */ } balanceMemo.set(key, b); }
    const b = balanceMemo.get(key);
    return { built: true, balanced: !!(b && b.balanced), b, rec: k };
  }
  // `c` (the hero, on a card in the Characters list) adds a third box: whether its lore is written.
  const kitBoxes = (id, c) => {
    const k = kitInfo(id);
    const box = (on, label, tip) => `<span class="kbx${on ? " on" : ""}" title="${esc(tip)}"><i aria-hidden="true">${on ? "✓" : ""}</i>${label}</span>`;
    const lore = c ? !!String(c.lore || "").trim() : false;
    return `<span class="kboxes">${box(k.built, "Kit", k.built ? "Kit built" : "No kit yet")}${box(k.balanced, "Balanced", k.balanced ? "In band at level 1 and at max" : k.built ? "Built, not balanced yet" : "No kit yet")}${c ? box(lore, "Lore", lore ? "Lore written" : "No lore yet") : ""}</span>`;
  };
  const pips = (has) => `<span class="pips" aria-hidden="true">${SLOT_ORDER.map((s) => `<i class="${has[s] ? "on" : ""}" title="${s}"></i>`).join("")}</span>`;

  function charactersView() {
    document.body.classList.add("wide");
    const all = state.characters;
    const info = new Map(all.map((c) => [c.id, artInfo(c.id)]));
    const q = filter.q.trim().toLowerCase();
    const statusFn = (STATUS.find((x) => x[0] === filter.status) || STATUS[0])[2];
    // A facet's own counts ignore that facet, so each option shows what picking it would give.
    const pass = (c, skip) =>
      (!q || `${c.id} ${c.name} ${c.sect} ${c.class}`.toLowerCase().includes(q)) &&
      (skip === "el" || !filter.els.size || filter.els.has(c.element)) &&
      (skip === "stars" || !filter.stars.size || filter.stars.has(Number(c.stars))) &&
      (skip === "status" || statusFn(info.get(c.id))) &&
      (skip === "sect" || !filter.sect || c.sect === filter.sect);
    const count = (skip, test) => all.filter((c) => pass(c, skip) && test(c)).length;
    // By race: the races' sects in raceGroups' order, a sect's heroes by element and then ID; no sect last.
    const groups = filter.sort === "race" ? raceGroups() : [];
    const rank = new Map(groups.flatMap((g) => g.sects).map((s, i) => [s, i]));
    const at = (c) => (rank.has(c.sect) ? rank.get(c.sect) : 1e9);
    const byRace = (x, y) => at(x) - at(y) || elRank(x.element) - elRank(y.element) || idNum(x.id) - idNum(y.id);
    const grouped = filter.sort === "race" || filter.sort === "sect";
    const list = all.filter((c) => pass(c)).sort(filter.sort === "race" ? byRace : SORTS[filter.sort] || SORTS.id);
    // One row a sect: its cards then its lineup as the last cell, so the two can't drift apart (the cards empty
    // when filtered out); heroes without a sect in a last row with no lineup.
    const sectRow = (sect) => {
      const mine = list.filter((c) => (c.sect || "") === sect);
      if (!sect && !mine.length) return "";
      return `<div class="sect-row" data-sect="${esc(sect)}"><div class="tile-row">${mine.map((c) => tileHTML(c, info.get(c.id))).join("")}</div>${sect ? lineupHTML(sect) : ""}</div>`;
    };
    lastOrder = list.map((c) => c.id);
    if (!list.some((c) => c.id === selectedId)) selectedId = list.length ? list[0].id : "";
    const sheets = list.reduce((n, c) => n + info.get(c.id).anims + info.get(c.id).busts, 0);
    const sects = [...new Set(all.map((c) => c.sect).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const opt = (f, v, on, label, n, box = true) =>
      `<button class="opt${on ? " on" : ""}" data-f="${f}" data-v="${esc(v)}" aria-pressed="${on}">${box ? '<span class="box"></span>' : ""}${label}<span class="n">${n}</span></button>`;
    const summary = [
      filter.els.size ? [...filter.els].map(cap).join(" + ") : "",
      filter.stars.size ? [...filter.stars].sort().reverse().map((n) => n + "★").join(" ") : "",
      filter.status !== "any" ? STATUS.find((x) => x[0] === filter.status)[1] : "",
      filter.sect, q ? `“${filter.q.trim()}”` : "",
    ].filter(Boolean).join(" · ") || "All";

    const active = filter.els.size + filter.stars.size + (filter.status !== "any") + !!filter.sect;
    app.innerHTML = `
      <div class="ab">
        <aside class="ab-side${facetsOpen ? " open" : ""}" aria-label="Filters">
          <div class="ab-search">
            <label class="search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input type="search" id="q" placeholder="Filter by name, sect, ID" aria-label="Filter characters" value="${esc(filter.q)}"></label>
            <button type="button" class="ftoggle" id="ftoggle" aria-expanded="${facetsOpen}" aria-controls="facets">Filters${active ? ` <span class="n">${active}</span>` : ""}</button>
          </div>
          <div class="facets" id="facets">
            <div class="facet"><h3>Element</h3>
              ${ELEMENTS.map((e) => opt("el", e, filter.els.has(e), `<span class="sq el-${e}"></span>${cap(e)}`, count("el", (c) => c.element === e))).join("")}</div>
            <div class="facet"><h3>Rarity</h3>
              ${[5, 4, 3, 2, 1].map((n) => opt("stars", n, filter.stars.has(n), `<span class="stars">${"★".repeat(n)}</span>`, count("stars", (c) => Number(c.stars) === n))).join("")}</div>
            <div class="facet"><h3>Art status</h3>
              ${STATUS.map(([k, label, fn]) => opt("status", k, filter.status === k, label, count("status", (c) => fn(info.get(c.id))), false)).join("")}</div>
            <div class="facet"><h3>Sect</h3><div class="more">
              ${opt("sect", "", !filter.sect, "All sects", count("sect", () => true), false)}
              ${sects.map((t) => opt("sect", t, filter.sect === t, esc(t), count("sect", (c) => c.sect === t), false)).join("")}</div></div>
          </div>
        </aside>
        <section class="ab-main" aria-label="Characters">
          <div class="ab-bar">
            <span class="crumbs"><h1>Characters</h1><span class="sep">/</span><b>${esc(summary)}</b></span>
            <span class="count">${list.length} of ${all.length} · ${sheets} sheets</span>
            ${summary !== "All" ? `<button class="link" id="clear">Clear filters</button>` : ""}
            <span class="spacer"></span>
            <label class="row" style="margin:0;gap:6px">Sort<select id="sort" aria-label="Sort">
              ${[["race", "Race"], ["sect", "Sect"], ["element", "Element"], ["stars", "Rarity"], ["name", "Name"], ["id", "ID"]].map(([k, l]) => `<option value="${k}"${filter.sort === k ? " selected" : ""}>${l}</option>`).join("")}
            </select></label>
            <a class="btn primary" href="#/new">New character</a>
          </div>
          ${list.length ? (grouped
              // By race: a heading a race, then its sects' rows. By sect: the rows alone, in roster order.
              ? `<div class="tiles grouped" id="tiles">${filter.sort === "race"
                  ? groups.map((g) => `<section class="race-grp" data-race="${esc(g.race)}">
                      <h2 class="race-h"><b>${esc(g.race)}</b><span class="id">${g.sects.length} sect${g.sects.length === 1 ? "" : "s"} · ${g.heroes} hero${g.heroes === 1 ? "" : "es"}</span></h2>
                      ${g.sects.map(sectRow).join("")}</section>`).join("") + sectRow("")
                  : [...sectOrder(), ""].map(sectRow).join("")}</div>`
              : `<div class="tiles" id="tiles">${list.map((c) => tileHTML(c, info.get(c.id))).join("")}</div>`)
            : `<div class="none-msg">${all.length ? "Nothing matches these filters." : "No characters yet. Create the first one."}</div>`}
        </section>
        ${grouped && list.length ? "" : `<aside class="ab-sect" id="sectrow" aria-label="Every sect, by size"></aside>`}
      </div>`;

    let t = 0;
    $("#q").oninput = (e) => {
      clearTimeout(t);
      t = setTimeout(() => { filter.q = e.target.value; const pos = e.target.selectionStart; charactersView(); const qi = $("#q"); qi.focus(); qi.setSelectionRange(pos, pos); }, 160);
    };
    $("#sort").onchange = (e) => { filter.sort = e.target.value; charactersView(); };
    $("#ftoggle").onclick = () => { facetsOpen = !facetsOpen; $(".ab-side").classList.toggle("open", facetsOpen); $("#ftoggle").setAttribute("aria-expanded", facetsOpen); };
    const clear = $("#clear");
    if (clear) clear.onclick = () => { Object.assign(filter, { q: "", status: "any", sect: "" }); filter.els.clear(); filter.stars.clear(); charactersView(); };
    for (const b of $$(".opt")) b.onclick = () => {
      const f = b.dataset.f, v = b.dataset.v;
      if (f === "el") filter.els.has(v) ? filter.els.delete(v) : filter.els.add(v);
      else if (f === "stars") { const n = Number(v); filter.stars.has(n) ? filter.stars.delete(n) : filter.stars.add(n); }
      else if (f === "status") filter.status = v;
      else if (f === "sect") filter.sect = v;
      charactersView();
    };
    // Cards and lineups alike: phones have no room for a selection, so a tap opens the character.
    const pick = (box) => {
      if (!box) return;
      box.onclick = (e) => { const b = e.target.closest(".tile, .lu"); if (!b) return; if (phone()) location.hash = "#/c/" + b.dataset.id; else select(b.dataset.id); };
      box.ondblclick = (e) => { const b = e.target.closest(".tile, .lu"); if (b) location.hash = "#/c/" + b.dataset.id; };
    };
    sectRows();
    pick($("#tiles"));
    pick($("#sectrow"));
    hydrate();
  }

  // Every sect with heroes, in roster order (the order of the lineups and of the cards sorted by sect).
  const sectOrder = () => [...new Set(state.characters.map((x) => x.sect).filter(Boolean))].sort((x, y) => sectRank(x) - sectRank(y));

  // A sect as a row of its heroes in their idle battle poses, largest first. Each frame stands LINEUP_H × its
  // sprite scale tall (as in the game), all on one baseline: the bottom of the frames. Always shown, whoever
  // is selected; the selected hero is marked, a tap selects, a double tap opens.
  const LINEUP_H = 100, LINEUP_BODY = 0.62; // the share of a 256px idle frame a hero's body fills, side to side
  function lineupHTML(sect) {
    const scaleOf = (x) => Number(x.scale) || 1;
    const mates = state.characters.filter((x) => x.sect === sect)
      .sort((x, y) => scaleOf(y) - scaleOf(x) || (Number(y.stars) || 0) - (Number(x.stars) || 0) || idNum(x.id) - idNum(y.id));
    const tall = Math.round(LINEUP_H * Math.max(...mates.map(scaleOf)));
    const el = (mates.find((x) => x.element) || {}).element;
    return `<section class="lu-sect" data-sect="${esc(sect)}">
      <div class="insp-h"><b>${esc(sect)}</b><span class="id">${mates.length} heroes · by size</span></div>
      <div class="lineup ${floorCls(el)}">${mates.map((x) => {
        const a = idleOf(x.id);
        // Each slot is as wide as the hero's body (the square frame less its empty sides), so the gap between
        // heroes is the same whatever their size.
        return `<button class="lu${x.id === selectedId ? " on" : ""}" data-id="${esc(x.id)}" title="${esc(x.name)} · ${esc(x.id)} · ${scaleOf(x).toFixed(2)}×" style="width:${Math.round(LINEUP_H * scaleOf(x) * LINEUP_BODY)}px">
          <span class="lu-hero" style="height:${tall}px"><span class="lu-fig" style="height:${Math.round(LINEUP_H * scaleOf(x))}px">${a ? artInner(a) : ""}</span></span>
          <span class="lu-nm">${esc(x.name)}</span></button>`;
      }).join("")}</div></section>`;
  }

  // Any other sort: every sect's lineup, in roster order, in a column beside the cards.
  function sectRows() {
    const box = $("#sectrow");
    if (box) box.innerHTML = sectOrder().map(lineupHTML).join("") || `<div class="none-msg">No sects yet.</div>`;
  }

  function tileHTML(c, i) {
    const sheetOf = (s) => (a[s] && a[s].sheet ? { preview: a[s].preview, sheet: a[s].sheet } : null);
    const a = i.a, bust = sheetOf("portrait_idle");
    const inner = artInner(bust || sheetOf("idle") || (a.portrait ? a.portrait : {}));
    return `<button class="tile${c.id === selectedId ? " on" : ""}" data-id="${esc(c.id)}" aria-pressed="${c.id === selectedId}" title="Double-click to open">
      <div class="${floorCls(c.element)}${bust || (!a.idle && a.portrait) ? " bust" : ""}">${inner || '<span class="muted small" style="align-self:center">No idle</span>'}</div>
      <div class="nm"><span class="sq el-${esc(c.element || "none")}"></span><span>${esc(c.name)}</span></div>
      <div class="sub"><span>${esc(c.id)}</span><span>${c.stars ? c.stars + "★" : ""}</span></div>
      ${pips(i.has)}${kitBoxes(c.id, c)}</button>`;
  }

  function select(id) {
    if (id === selectedId) return;
    selectedId = id;
    for (const b of $$(".tile")) { const on = b.dataset.id === id; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }
    for (const b of $$(".lu")) b.classList.toggle("on", b.dataset.id === id);
  }

  // On a hero's own page this stands over its battlefield (fieldPanelHTML), outside the form it is saved with.
  const scaleFieldHTML = (c) => `<div class="field"><label for="f-scale">Sprite scale</label>
        <div class="row"><input id="f-scale" name="scale" form="cform" type="range" min="0.5" max="3" step="0.05" value="${esc(Number(c.scale) || 1)}" style="flex:1">
          <output for="f-scale" id="f-scale-out" class="mono" style="min-width:3.5em;text-align:right">${(Number(c.scale) || 1).toFixed(2)}×</output>
          <button type="button" id="f-scale-reset" title="Back to 1.00">Reset</button>${c.id ? `<button type="submit" form="cform" class="primary">Save</button>` : ""}</div>
        <div class="muted small">How big the hero stands in the game, 0.5 to 3. 1.00 is as drawn.</div></div>`;

  function fieldsHTML(c) {
    c = c || {};
    const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? " selected" : ""}>${esc(label || v)}</option>`;
    return `
      <div class="field"><label for="f-name">Name</label><input id="f-name" name="name" required maxlength="60" value="${esc(c.name)}" autocomplete="off"></div>
      <div class="grid2">
        <div class="field"><label for="f-element">Element</label><select id="f-element" name="element">${opt("", c.element, "—")}${ELEMENTS.map((e) => opt(e, c.element, cap(e))).join("")}</select></div>
        <div class="field"><label for="f-class">Class</label><select id="f-class" name="class">${opt("", c.class, "—")}${CLASSES.map((k) => opt(k, c.class, cap(k))).join("")}</select></div>
        <div class="field"><label for="f-stars">Star level</label><select id="f-stars" name="stars">${opt("", c.stars, "—")}${[1, 2, 3, 4, 5].map((n) => opt(n, c.stars, stars(n) + "  " + n)).join("")}</select></div>
        <div class="field"><label for="f-sect">Sect</label><input id="f-sect" name="sect" value="${esc(c.sect)}" autocomplete="off"></div>
      </div>
      ${c.id ? "" : scaleFieldHTML(c)}`;
    // Skills, the passive and the positional are built on the Skills tab now (the
    // old text columns stay on the Sheet, untouched by this form).
  }

  const formData = (form) => Object.fromEntries(new FormData(form).entries());
  // The sprite scale slider: its readout and Reset, and the hero on the battlefield.
  function wireScale(c) {
    const r = $("#f-scale"), out = $("#f-scale-out"), reset = $("#f-scale-reset");
    if (!r) return;
    const show = () => { out.value = Number(r.value).toFixed(2) + "×"; sizeHero(); };
    r.addEventListener("input", show);
    reset.onclick = () => { r.value = "1"; show(); };
    if (c) wireField(c);
  }

  const idleOf = (id) => { const a = assetsOf(id).idle; return a && (a.preview || a.sheet) ? a : null; };

  // ---- Size on the battlefield: the hero in the front row among training dummies of 1.00, laid out as the game lays
  // the field out (Unity's Battlefield.UnityLayout and Hex), in its pixels: 960 × 540, the hexes 59.8 in size.
  // How tall the game draws each hero at 1.00 is measured there (hero-sizes.json, Tools/hero-sizes.mjs): a painted set
  // has its own correction, so a frame's height alone doesn't tell. A hero that isn't in it yet goes by its frame.
  const FIELD = { w: 960, h: 540, size: 59.8, squash: 0.68, player: 319.6, enemy: 640.4, y: 328, foot: 5 };
  const FIELD_VIEW_KEY = "ahsvault.fieldView";
  const SLOTS = [[0, 0], [1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]; // 0 centre, then clockwise from the one facing the enemy
  const slotAt = (enemy, i) => {
    const [q, r] = SLOTS[i], dx = FIELD.size * Math.sqrt(3) * (q + r / 2);
    return { x: enemy ? FIELD.enemy - dx : FIELD.player + dx, y: FIELD.y + FIELD.size * 1.5 * r * FIELD.squash };
  };
  const heroSlot = slotAt(false, 1);
  let sizes = null;
  const heroSizes = () => (sizes = sizes || fetch("hero-sizes.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => { sizes = null; return { frame: 88, dummy: 80.6, heroes: {} }; }));

  function fieldPanelHTML(c) {
    const mine = idleOf(c.id);
    let whole = false; try { whole = localStorage.getItem(FIELD_VIEW_KEY) === "whole"; } catch { /* private mode */ }
    const hex = (enemy, i) => {
      const at = slotAt(enemy, i), pts = [0, 1, 2, 3, 4, 5].map((k) => { const a = Math.PI / 180 * (60 * k - 30); return `${(at.x + FIELD.size * Math.cos(a)).toFixed(1)},${(at.y + FIELD.size * Math.sin(a) * FIELD.squash).toFixed(1)}`; });
      return `<polygon class="${enemy ? "foe" : "ally"}" points="${pts.join(" ")}"/>`;
    };
    const stand = (enemy, i) => { const at = slotAt(enemy, i); return `<img class="bf-dummy${enemy ? " foe" : ""}" alt="" src="field/dummy.png" style="--x:${at.x.toFixed(1)};--y:${(at.y + FIELD.foot).toFixed(1)};z-index:${Math.round(at.y)}">`; };
    return `<div class="panel bf" id="fieldsize" data-id="${esc(c.id)}">
      <div class="row"><h2 style="margin:0">Size on the battlefield</h2><span class="spacer"></span>
        ${mine ? `<button type="button" id="bf-view" aria-pressed="${whole}">Whole field</button>` : ""}</div>
      ${scaleFieldHTML(c)}
      ${mine ? `<div class="bf-stage${whole ? " whole" : ""}"><div class="bf-world">
          <img class="bf-bg" alt="" src="field/clearing.jpg">
          <svg viewBox="0 0 ${FIELD.w} ${FIELD.h}" aria-hidden="true">${[false, true].map((e) => SLOTS.map((_, i) => hex(e, i)).join("")).join("")}</svg>
          ${stand(false, 0)}${stand(false, 2)}${[1, 2, 6, 0, 4].map((i) => stand(true, i)).join("")}
          <div id="bf-hero" style="--x:${heroSlot.x.toFixed(1)};--y:${(heroSlot.y + FIELD.foot).toFixed(1)};z-index:${Math.round(heroSlot.y) + 1}">${artInner(mine)}</div>
          <div id="bf-line"><span>1.00</span></div>
        </div></div>
        <div class="small" id="bf-says" aria-live="polite">Measuring the art…</div>` : `<div class="muted small">Upload an idle sheet to see the size.</div>`}</div>`;
  }

  // What is painted of the frame showing: its height and the room under it, as shares of the frame.
  function paintedShare(el) {
    const w = el.naturalWidth || el.width, h = el.naturalHeight || el.height;
    if (!w || !h) return null;
    const k = document.createElement("canvas"); k.width = w; k.height = h;
    const x = k.getContext("2d", { willReadFrequently: true }); x.drawImage(el, 0, 0);
    const d = x.getImageData(0, 0, w, h).data; let top = -1, bottom = -1;
    for (let y = 0; y < h; y++) {
      let n = 0;
      for (let i = y * w * 4 + 3, end = i + w * 4; i < end && n < 2; i += 4) if (d[i] >= 128) n++;
      if (n >= 2) { if (top < 0) top = y; bottom = y; }
    }
    return top < 0 ? null : { tall: (bottom - top + 1) / h, under: (h - 1 - bottom) / h, aspect: w / h, smooth: h >= 400 };
  }

  let onField = null; // the hero standing there: { tall, dummy, share, pivot }
  async function wireField(c) {
    onField = null;
    const view = $("#bf-view"), hero = $("#bf-hero");
    if (view) view.onclick = () => {
      const whole = $(".bf-stage").classList.toggle("whole"); view.setAttribute("aria-pressed", whole);
      try { localStorage.setItem(FIELD_VIEW_KEY, whole ? "whole" : "close"); } catch { /* private mode */ }
    };
    if (!hero) return;
    const all = await heroSizes(), art = hero.firstElementChild;
    $("#fieldsize").style.setProperty("--dummy", all.dummy);
    const look = () => {
      if (!hero.isConnected) return;
      const share = art.tagName === "IMG" && !(art.complete && art.naturalWidth) ? null : paintedShare(art);
      if (!share) { setTimeout(look, 150); return; }
      const known = all.heroes[c.id];
      onField = { tall: known ? known[0] : all.frame * share.tall, pivot: known ? known[1] : 0.5, dummy: all.dummy, share, known: !!known };
      hero.classList.toggle("smooth", share.smooth); hero.classList.add("on");
      sizeHero();
    };
    look();
  }
  function sizeHero() {
    const hero = $("#bf-hero"), r = $("#f-scale"), f = onField;
    if (!hero || !r || !f) return;
    const s = Number(r.value), frame = f.tall * s / f.share.tall, set = (k, v) => hero.style.setProperty(k, v.toFixed(2));
    set("--h", frame); set("--w", frame * f.share.aspect); set("--left", frame * f.share.aspect * f.pivot); set("--under", frame * f.share.under);
    // The close view has 175 px over the hero's feet: it pulls back for a taller one, as far as the field goes up (333).
    $(".bf-stage").style.setProperty("--back", Math.min(1.9, Math.max(1, (f.tall * s + 12) / 175)).toFixed(3));
    const tall = f.tall * s / f.dummy, plain = f.tall / f.dummy;
    $("#bf-says").innerHTML = `At <b>${s.toFixed(2)}×</b> it stands <b>${tall.toFixed(2)}</b> dummies tall, weapon and hat included. Every dummy is 1.00, a usual hero's height.${
      plain > 1.12 || plain < 0.85 ? ` <span class="bf-warn">This art is drawn ${plain.toFixed(2)} dummies tall even at 1.00×.</span>` : ""}${
      f.known ? "" : " New here: sized by its frame until the next Unity sync."}`;
  }

  function characterForm(c) {
    app.innerHTML = `<div class="head"><a href="#/" class="btn">← Characters</a><h1>New character</h1></div>
      <form class="panel" id="cform" style="max-width:720px">${fieldsHTML(c)}
        <div class="row end"><a class="btn" href="#/">Cancel</a><button class="primary" type="submit">Create</button></div></form>`;
    wireScale(null);
    $("#f-name").focus();
    $("#cform").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      try {
        const res = await api("/api/characters", { method: "POST", json: formData(e.target) });
        await load(true);
        toast(res.character.name + " created");
        if (stillOn("#/new")) location.hash = "#/c/" + res.character.id;
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    };
  }

  // The hero's kit as a player would see it in the Compendium.
  // Preview clips (the game's own render of each skill, uploaded from the Unity project). A clip is out of date when
  // the kit or its effect recipes were saved after it was made; anyone can ask for new ones, and the next render
  // run on the Unity side picks the ask up (an upload for that hero clears it).
  const clipStale = (id, f) => {
    const k = ((state && state.kits) || []).find((x) => x.char === id), t = (x) => Date.parse(x) || 0;
    return !!f && t(f.modifiedTime) < Math.max(t(k && k.updated), t(state && state.fxStamps && state.fxStamps[id]));
  };
  function clipAskHTML(id) {
    const ask = state && state.clipRequests && state.clipRequests[id];
    return `<p class="clip-ask muted small" data-id="${esc(id)}">${ask
      ? `New clips asked for by ${esc(String(ask.by).split("@")[0])}, ${esc(new Date(ask.at).toLocaleDateString())}: they come with the next render run. <button type="button" class="link" data-clipask="off">Take it back</button>`
      : `<button type="button" class="link" data-clipask="on">Ask for new clips</button> of this hero's skills.`}</p>`;
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest && e.target.closest("[data-clipask]");
    if (!b || !state) return;
    const id = b.closest(".clip-ask").dataset.id;
    b.disabled = true;
    try {
      const r = await api(`/api/clips/${encodeURIComponent(id)}/request`, { method: b.dataset.clipask === "on" ? "POST" : "DELETE" });
      state.clipRequests = r.clipRequests || {};
      for (const el of $$(".clip-ask")) if (el.dataset.id === id) el.outerHTML = clipAskHTML(id);
    } catch (err) { b.disabled = false; toast(err.message); }
  });
  // The hero's skills in a row (its fx_all clip), shown beside a card the mouse rests on in the Characters list.
  let popT = 0, popEl = null;
  const hidePop = () => { clearTimeout(popT); if (popEl) { document.body.removeChild(popEl); popEl = null; } };
  document.addEventListener("mouseover", (e) => {
    const tile = e.target.closest && e.target.closest("#tiles .tile");
    if (!tile) { hidePop(); return; }
    const id = tile.dataset.id;
    if (popEl && popEl.dataset.id === id) return;
    hidePop();
    const f = state && !phone() && (assetsOf(id).fx_all || {}).clip;
    if (!f) return;
    popT = setTimeout(() => {
      const r = tile.getBoundingClientRect(), w = 440;
      popEl = document.createElement("div"); popEl.className = "clip-pop"; popEl.dataset.id = id;
      popEl.style.left = (r.right + 8 + w < window.innerWidth ? r.right + 8 : Math.max(8, r.left - 8 - w)) + "px";
      popEl.style.top = Math.max(8, Math.min(r.top, window.innerHeight - 340)) + "px";
      popEl.innerHTML = `<img alt=""><span>${clipStale(id, f) ? "Out of date: the kit changed after this clip" : "Its skills, as the game plays them"}</span>`;
      document.body.appendChild(popEl);
      fileURL(f).then((u) => { if (popEl && popEl.dataset.id === id) popEl.firstChild.src = u; }).catch(() => {});
    }, 450);
  });
  window.addEventListener("hashchange", hidePop);
  window.addEventListener("scroll", hidePop, true);

  function kitSection(c) {
    const k = kitInfo(c.id);
    if (!k.built) return `<div class="kv-none panel"><span class="muted">No kit built yet.</span> <a class="btn" href="#/skills/builder/${esc(c.id)}">Build the kit</a></div>`;
    if (!window.Rubric) return "";
    let d;
    try { d = Rubric.describeKit(k.rec.kit, kitLevel === "max" ? "max" : 1); } catch { return `<div class="panel muted">This kit couldn't be read. <a href="#/skills/builder/${esc(c.id)}">Open it in the builder</a></div>`; }
    const a = assetsOf(c.id);
    const icon = (key) => {
      const f = key === "positional" ? positionalIcon(c.id, k.rec.kit.positional && k.rec.kit.positional.role) : a["icon_" + key] && a["icon_" + key].icon ? { asset: a["icon_" + key].icon } : null;
      if (f && f.url) return `<img alt="" src="${esc(f.url)}">`;
      if (f && f.asset) return `<img alt="" data-file="${esc(f.asset.id)}" data-v="${esc(f.asset.modifiedTime)}">`;
      return `<span class="kv-noicon" aria-hidden="true"></span>`;
    };
    const b = k.b;
    // Each part as the game says it (skilltext.js, generated from the Unity rules): the simple line players read
    // first, then what a tap opens there: the details in numbers (the part's own flavor text, else a line for each
    // effect) and the keywords it names.
    const ST = window.SkillText, lk = ST ? Rubric.kitAt(k.rec.kit, kitLevel === "max" ? "max" : 1) : null;
    const said = (p) => {
      const part = !lk ? null : p.key.startsWith("s") ? (lk.skills || {})[p.key] : lk[p.key];
      if (!part || !(part.effects || []).length) return p.lines.length ? `<ul>${p.lines.map((l) => `<li${/^Unlocks at/.test(l) ? ' class="kv-locked"' : ""}>${esc(l)}</li>`).join("")}</ul>` : `<p class="muted small">Nothing yet.</p>`;
      const line = esc(ST.simpleRaw(part, lk)).replace(/\[([^\[\]]+)\]/g, (m, w) => { const kw = ST.find(w); return kw ? `<span class="kv-kw" title="${esc(kw.name + ": " + kw.text)}">${w}</span>` : w; });
      const own = String(part.simple || "").trim() ? ` <span class="kv-own" title="Written in the builder's Simple line box; it replaces the line the game would write">written</span>` : "";
      if (ST.isPlainStats(part)) return `<p class="kv-simple">${line}${own}</p>`;
      const flv = String(part.flavor || "").trim();
      const locked = (part.effects || []).filter((e) => e.locked).map((e) => `<li class="kv-locked">Unlocks at level ${esc(e.locked)}: ${esc(ST.effect(e, lk))}</li>`).join("");
      const details = flv ? `<p class="kv-flv">${esc(ST.flavor(flv, part, lk))}</p>` : `<ul>${ST.lines(part, lk).map((l) => `<li>${esc(l)}</li>`).join("")}${locked}</ul>`;
      const kws = ST.keywordsOf(part, lk);
      return `<p class="kv-simple">${line}${own}</p>
          <details class="kv-more" open><summary>Details${kws.length ? " and keywords" : ""}</summary>
            ${details}
            ${kws.length ? `<dl class="kv-kws">${kws.map((w) => `<dt>${esc(w.name)}</dt><dd>${esc(w.text)}</dd>`).join("")}</dl>` : ""}
          </details>`;
    };
    // A skill's preview clip (rendered from the Unity project, kind "clip"): the skill as the game plays it.
    const clip = (p) => { const f = a["fx_" + p.key] && a["fx_" + p.key].clip; return f ? `<img class="kv-clip" alt="A clip of ${esc(p.name || p.kind)} in a fight" data-file="${esc(f.id)}" data-v="${esc(f.modifiedTime)}">${clipStale(c.id, f) ? `<p class="clip-stale small">Out of date: the kit or its effects were saved after this clip was made (${esc(new Date(f.modifiedTime).toLocaleDateString())}).</p>` : ""}` : ""; };
    const meta = (p) => p.key.startsWith("s") ? `${p.cooldown ? `Cooldown ${p.cooldown}` : "No cooldown"} · Lv ${p.level}/${p.top}`
      : p.key === "passive" ? esc(p.trigger) : `${p.position ? Rubric.POSITIONS[p.position] : "No position"}${p.trigger && !/^Always/.test(p.trigger) ? " · " + esc(p.trigger) : ""}`;
    return `<div class="kv">
      <div class="kv-bar">
        <div class="kv-lv" role="group" aria-label="Skill level">
          <button class="opt${kitLevel === "max" ? "" : " on"}" data-kvlv="1" aria-pressed="${kitLevel !== "max"}">Level 1</button>
          <button class="opt${kitLevel === "max" ? " on" : ""}" data-kvlv="max" aria-pressed="${kitLevel === "max"}">Max level</button></div>
        ${kitBoxes(c.id)}
        ${b ? `<span class="muted small">Power <b class="num">${Math.round(b.power)}</b>/${Math.round(b.target)} → <b class="num">${Math.round(b.maxPower)}</b>/${Math.round(b.maxTarget)}</span>` : ""}
        <span class="spacer"></span><a class="btn" href="#/skills/builder/${esc(c.id)}">Edit in builder</a></div>
      <ol class="kv-list">${d.parts.map((p) => `<li class="kv-card kv-${p.key}">
        <div class="kv-icon">${icon(p.key)}</div>
        <div class="kv-body"><div class="kv-head"><span class="kv-kind">${esc(p.kind)}</span><b>${esc(p.name || "Unnamed")}</b><span class="kv-meta">${meta(p)}</span></div>
          ${said(p)}
          ${clip(p)}</div></li>`).join("")}</ol>
      ${d.resources.length ? `<p class="muted small">${d.resources.map((r) => `${esc(r.name || "Resource")}: up to ${r.max}`).join(" · ")}</p>` : ""}
      <p class="muted small">Saved by ${esc(String(k.rec.updatedBy).split("@")[0])}, ${esc(new Date(k.rec.updated).toLocaleString())}.</p>
      ${clipAskHTML(c.id)}
    </div>`;
  }
  function wireKitView(c) {
    for (const b of $$("[data-kvlv]")) b.onclick = () => { kitLevel = b.dataset.kvlv; $("#kitview").innerHTML = kitSection(c); wireKitView(c); hydrate($("#kitview")); };
  }

  function characterView(id) {
    const c = state.characters.find((x) => x.id === id);
    if (!c) { app.innerHTML = `<div class="panel center pad">No character ${esc(id)}. <a href="#/">Back</a></div>`; return; }
    const a = assetsOf(id);
    const { have, of } = completeness(id);
    const here = location.hash;
    const again = () => { if (stillOn(here)) characterView(id); };
    const oldLore = $("#lore");
    const carryLore = oldLore && oldLore.dataset.char === id && oldLore.value.replace(/\s+$/, "") !== (oldLore.dataset.saved || "") ? oldLore.value : null;
    const order = lastOrder.length ? lastOrder : state.characters.map((x) => x.id);
    const at = order.indexOf(id);
    const nav = { prev: at > 0 ? order[at - 1] : "", next: at >= 0 && at < order.length - 1 ? order[at + 1] : "" };
    app.innerHTML = `
      <div class="head">
        <span class="crumbs"><a href="#/">Characters</a><span class="sep">/</span><span class="sq el-${esc(c.element || "none")}"></span><h1>${esc(c.name)}</h1>
          <span class="mono muted small">${esc(c.id)}</span></span>
        ${c.stars ? `<span class="stars">${stars(c.stars)}</span>` : ""}
        <span class="spacer"></span><span class="mono muted small">${have}/${of} art</span>
        <a class="btn" href="#/tasks/new/${esc(c.id)}">Request art</a>
        ${nav.prev ? `<a class="btn" href="#/c/${esc(nav.prev)}" aria-label="Previous character">‹</a>` : ""}${nav.next ? `<a class="btn" href="#/c/${esc(nav.next)}" aria-label="Next character">›</a>` : ""}</div>
      <div class="charpage">
        <div>
          <form class="panel" id="cform">${fieldsHTML(c)}
            <div class="row end"><span class="muted small" id="saved"></span><button class="primary" type="submit">Save</button></div></form>
        </div>
        <div>
          ${fieldPanelHTML(c)}
          <div class="row"><h2 style="margin:0">Battle animations</h2><span class="spacer"></span>
            ${ANIMS.some((s) => a[s] && a[s].sheet) ? `<button id="mirrorart" title="For art drawn facing left: flip every frame so the hero faces right">Mirror…</button>` : ""}</div>
          <div class="slots">${ANIMS.map((s) => animSlotHTML(s, a[s], c.element)).join("")}</div>
          <h2 class="section">Dialogue portraits</h2>
          <div class="slots">${PORTRAITS.map((s) => animSlotHTML(s, a[s], c.element)).join("")}
          ${a.portrait ? `<div class="slot">
            <div class="title"><b>Old portrait</b><span class="chip">image</span></div>
            ${artBox({ portrait: a.portrait.portrait }, "", c.element)}
            <div class="info">Single image from before portraits were spritesheets</div>
            <div class="acts"><a class="btn" target="_blank" rel="noopener" href="https://drive.google.com/file/d/${esc(a.portrait.portrait.id)}/view">Drive</a>
              <button class="danger" data-remove="portrait">Remove</button></div></div>` : ""}</div>
          ${fxSectionHTML(a, c.element)}
          <h2 class="section">Kit</h2>
          <div id="kitview">${kitSection(c)}</div>
          <form class="panel lore" id="loreform">
            <div class="row"><h2 style="margin:0">Lore</h2><span class="spacer"></span>
              <span class="muted small" id="lorestate"></span><span class="mono small lore-n" id="lorecount"></span>
              <button class="primary" id="loresave" disabled>Save lore</button></div>
            <label for="lore" class="sr">Lore notes for ${esc(c.name)}</label>
            <textarea id="lore" data-char="${esc(c.id)}" maxlength="${LORE_MAX}" rows="14" placeholder="Backstory, personality, voice, relationships, secrets…">${esc(c.lore || "")}</textarea>
          </form>
        </div>
      </div>`;

    wireKitView(c);
    wireScale(c);

    // Lore: its own Save, a live counter, and a guard against leaving unsaved.
    const loreBox = $("#lore"), loreSave = $("#loresave"), loreState = $("#lorestate");
    let loreSaved = c.lore || "";
    loreBox.dataset.saved = loreSaved;
    if (carryLore !== null) loreBox.value = carryLore;
    const loreDirty = () => loreBox.isConnected && loreBox.value.replace(/\s+$/, "") !== loreSaved;
    loreGuard = loreDirty;
    const loreCount = () => {
      const n = loreBox.value.length;
      const el = $("#lorecount");
      el.textContent = `${n.toLocaleString()} / ${LORE_MAX.toLocaleString()}`;
      el.classList.toggle("near", n >= LORE_MAX * 0.9 && n < LORE_MAX);
      el.classList.toggle("full", n >= LORE_MAX);
      loreSave.disabled = !loreDirty();
      loreState.textContent = loreDirty() ? "Unsaved changes" : "";
    };
    loreCount();
    loreBox.addEventListener("input", loreCount);
    $("#loreform").onsubmit = async (e) => {
      e.preventDefault();
      if (!loreDirty()) return;
      loreSave.disabled = true; loreState.innerHTML = `<span class="spinner"></span> Saving`;
      try {
        const res = await api("/api/characters/" + id, { method: "PUT", json: { lore: loreBox.value } });
        loreSaved = res.character.lore || "";
        loreBox.dataset.saved = loreSaved;
        const sc = state.characters.find((x) => x.id === id); if (sc) sc.lore = loreSaved;
        loreCount();
        loreState.textContent = "Saved";
        toast("Lore saved");
      } catch (err) { toast(err.message, true); loreCount(); }
    };
    loreBox.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); $("#loreform").requestSubmit(); } });

    $("#cform").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      try {
        await api("/api/characters/" + id, { method: "PUT", json: formData(e.target) });
        await load(true);
        toast("Saved");
        again();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    };
    for (const b of $$("[data-upload]")) b.onclick = () => uploadDialog(c, b.dataset.upload);
    if ($("#mirrorart")) $("#mirrorart").onclick = () => mirrorDialog(c);
    for (const b of $$("[data-remove]")) b.onclick = async () => {
      const slot = b.dataset.remove;
      const what = slot === "portrait" ? "old portrait" : ANIM_LABEL[slot];
      const cur = slot === "portrait" ? a.portrait && { portrait: a.portrait.portrait } : a[slot] && { preview: a[slot].preview, sheet: a[slot].sheet };
      if (!(await confirmBox({
        title: `Remove ${c.name}'s ${what}?`,
        body: slot === "portrait" ? "The image goes to the Drive trash. You can restore it from there for 30 days."
          : "The spritesheet, its Unity JSON and its preview go to the Drive trash. You can restore them from there for 30 days.",
        media: artBox(cur, "", c.element, PORTRAITS.includes(slot) || slot === "portrait"), ok: "Remove",
      }))) return;
      b.disabled = true;
      try { await api(`/api/assets/${id}/${slot}?name=${encodeURIComponent(c.name)}`, { method: "DELETE" }); await load(true); toast("Removed"); }
      catch (err) { toast(err.message, true); }
      again();
    };
    hydrate();
  }

  // The hero's painted skill effects, a row per skill: only for a hero that has any.
  function fxSectionHTML(a, element) {
    const has = (s) => a[s] && a[s].sheet;
    if (!FX_SLOTS.some(has)) return "";
    const card = (slot) => {
      const sheet = a[slot].sheet, m = sheet.meta || {};
      return `<div class="slot">
        <div class="title"><b>${FX_PART_LABEL[slot.slice(6)]}</b>${m.dash ? '<span class="chip" title="The hero runs to its target in this skill: the effect goes with it">dash</span>' : ""}</div>
        ${artBox({ sheet }, "", element)}
        <div class="info">${m.frames}f · ${m.fps} fps · ${m.frameWidth}×${m.frameHeight}<br>from frame ${m.start || 0} of the skill</div>
        <div class="acts"><a class="btn" target="_blank" rel="noopener" href="https://drive.google.com/file/d/${esc(sheet.id)}/view">Drive</a>
          <button class="danger" data-remove="${slot}">Remove</button></div></div>`;
    };
    return `<h2 class="section">Skill effects</h2>
      <p class="muted small" style="margin:-.2rem 0 .6rem">Painted effects the game plays with each skill, in place of its effect recipe. They are cut from the painted set by the game's tools, so they are replaced from there, not uploaded here.</p>
      ${[1, 2, 3].map((n) => { const slots = FX_PARTS.map((p) => `fx_s${n}_${p}`).filter(has);
        return slots.length ? `<h3 class="muted small" style="margin:.6rem 0 .3rem">Skill ${n}</h3><div class="slots">${slots.map(card).join("")}</div>` : ""; }).join("")}`;
  }

  function animSlotHTML(slot, a, element, labels = BUST_LABEL) {
    const m = a && a.sheet && a.sheet.meta;
    return `<div class="slot">
      <div class="title"><b>${labels[slot] || ANIM_LABEL[slot]}</b>${m ? `<span class="chip">${m.loop ? "loop" : "once"}</span>` : ""}</div>
      ${artBox(a && a.sheet ? { preview: a.preview, sheet: a.sheet } : null, "Missing", element, isBust(slot))}
      <div class="info">${m ? `${m.frames}f · ${m.fps} fps · ${m.frameWidth}×${m.frameHeight}` : "no sheet"}</div>
      <div class="acts">
        <button data-upload="${slot}">${m ? "Replace" : "Upload"}</button>
        ${m ? `<a class="btn" target="_blank" rel="noopener" href="https://drive.google.com/file/d/${esc(a.sheet.id)}/view">Drive</a>
          <button class="danger" data-remove="${slot}">Remove</button>` : ""}
      </div></div>`;
  }

  // ------------------------------------------------------------ MC (the players' portraits)

  const mcLabel = (m) => (m.name ? `${m.id} · ${m.name}` : m.id);
  const mcHave = (id) => { const a = assetsOf(id); return MC_SLOTS.filter((s) => a[s] && a[s].sheet).length; };

  // ---------------------------------------------------------------- Bosses

  const bossLabel = (b) => (b.name ? `${b.id} · ${b.name}` : b.id);
  const stageId = (id, n) => `${id}-${n}`;
  const bossHave = (id) => BOSS_STAGES.reduce((sum, n) => { const a = assetsOf(stageId(id, n)); return sum + bossSlots(n).filter((s) => a[s] && a[s].sheet).length; }, 0);
  const bossKitCount = (b) => (b.kits || []).filter(Boolean).length;

  function bossesView() {
    const list = state.bosses || [];
    const tile = (b) => {
      // The tile shows the first stage that has art: its battle idle first, else any sheet.
      let pick = null;
      for (const n of BOSS_STAGES) {
        const a = assetsOf(stageId(b.id, n));
        const sheetOf = (s) => (a[s] && a[s].sheet ? { preview: a[s].preview, sheet: a[s].sheet } : null);
        pick = BOSS_SLOTS.map(sheetOf).find(Boolean);
        if (pick) break;
      }
      return `<a class="tile" href="#/bosses/${esc(b.id)}">
        <div class="${floorCls("")}">${artInner(pick || {}) || '<span class="muted small" style="align-self:center">No art</span>'}</div>
        <div class="nm"><span>${esc(b.name || b.id)}</span></div>
        <div class="sub"><span>${esc(b.id)} · ${bossKitCount(b)}/3 kits</span><span>${bossHave(b.id)}/${BOSS_SLOT_TOTAL}</span></div></a>`;
    };
    app.innerHTML = `
      <div class="head"><h1>Bosses</h1><span class="mono muted small">${list.length} boss${list.length === 1 ? "" : "es"}</span><span class="spacer"></span>
        <button class="primary" id="addboss">+ Add boss</button></div>
      <p class="muted small">Each boss gets a code (b-001, b-002…) and has three stages. Every stage has its own kit and its own art: five battle animations and five portraits.</p>
      ${list.length ? `<div class="panel"><div class="tiles" id="tiles">${list.map(tile).join("")}</div></div>`
        : `<div class="panel center pad muted">No bosses yet. Add the first: it becomes b-001.</div>`}`;
    $("#addboss").onclick = async (e) => {
      e.target.disabled = true;
      try {
        const res = await api("/api/bosses", { method: "POST", json: {} });
        await load(true);
        toast(`Added ${res.boss.id}`);
        if (stillOn("#/bosses")) location.hash = "#/bosses/" + res.boss.id;
      } catch (err) { toast(err.message, true); e.target.disabled = false; }
    };
    hydrate();
  }

  function bossPage(id) {
    const list = state.bosses || [];
    const b = list.find((x) => x.id === id);
    if (!b) { app.innerHTML = `<div class="panel center pad">No boss ${esc(id)}. <a href="#/bosses">Back</a></div>`; return; }
    const here = location.hash;
    const again = () => { if (stillOn(here)) bossPage(id); };
    const at = list.indexOf(b);
    const prev = at > 0 ? list[at - 1].id : "", next = at < list.length - 1 ? list[at + 1].id : "";
    // The upload and mirror dialogs take a hero: a stage stands in as one, and comes back to this page.
    const stageAs = (n) => ({ id: stageId(id, n), name: `${b.name || id} stage ${n}`, element: "", reopen: () => bossPage(id), anims: bossAnims(n) });
    const kitLine = (kit) => {
      if (!kit) return `<span class="muted">No kit yet.</span>`;
      const part = (label, p) => (p && (p.name || (p.effects || []).length) ? `<span class="chip">${label}: ${esc(p.name || "unnamed")}</span>` : "");
      return [part("Skill 1", (kit.skills || {}).s1), part("Skill 2", (kit.skills || {}).s2), part("Skill 3", (kit.skills || {}).s3), part("Passive", kit.passive), part("Positional", kit.positional)].join(" ") || `<span class="muted">An empty kit.</span>`;
    };
    const stage = (n) => {
      const sid = stageId(id, n), a = assetsOf(sid), kit = (b.kits || [])[n - 1];
      const have = bossSlots(n).filter((s) => a[s] && a[s].sheet).length;
      return `<section class="panel boss-stage" data-stage="${n}">
        <div class="row"><h2 style="margin:0">Stage ${n}</h2><span class="mono muted small">${esc(sid)} · ${have}/${bossSlots(n).length} art</span><span class="spacer"></span>
          ${BOSS_ANIMS.some((s) => a[s] && a[s].sheet) ? `<button data-mirror title="For art drawn facing left: flip every frame so it faces right">Mirror…</button>` : ""}</div>
        <h3 class="boss-h">Kit</h3>
        <div class="row boss-kit"><span class="boss-kitline">${kitLine(kit)}</span><span class="spacer"></span>
          ${kit ? `<button class="danger" data-clearkit>Clear</button>` : ""}<a class="btn${kit ? "" : " primary"}" href="#/skills/builder/${esc(sid)}">${kit ? "Edit kit" : "Build kit"}</a></div>
        <h3 class="boss-h">Battle animations</h3>
        <div class="slots">${bossAnims(n).map((s) => animSlotHTML(s, a[s], "")).join("")}</div>
        <h3 class="boss-h">Portraits</h3>
        <div class="slots">${BOSS_PORTRAITS.map((s) => animSlotHTML(s, a[s], "", BOSS_BUST_LABEL)).join("")}</div>
      </section>`;
    };
    app.innerHTML = `
      <div class="head">
        <span class="crumbs"><a href="#/bosses">Bosses</a><span class="sep">/</span><h1>${esc(b.name || id)}</h1>
          <span class="mono muted small">${esc(id)}</span></span>
        <span class="spacer"></span><span class="mono muted small">${bossKitCount(b)}/3 kits · ${bossHave(id)}/${BOSS_SLOT_TOTAL} art</span>
        ${prev ? `<a class="btn" href="#/bosses/${esc(prev)}" aria-label="Previous boss">‹</a>` : ""}${next ? `<a class="btn" href="#/bosses/${esc(next)}" aria-label="Next boss">›</a>` : ""}</div>
      <form class="panel boss-form" id="bossform">
        <div class="field"><label for="bossname">Name</label><input id="bossname" name="name" maxlength="60" value="${esc(b.name)}" placeholder="The boss's name" autocomplete="off"></div>
        <p class="muted small">The game goes by the code, <b>${esc(id)}</b>, which never changes; a stage's art is filed under <b>${esc(id)}-1</b>, <b>-2</b> and <b>-3</b>.</p>
        <div class="row end"><button type="button" class="danger" id="bossdel">Delete</button><span class="spacer"></span><button class="primary" type="submit">Save</button></div></form>
      ${BOSS_STAGES.map(stage).join("")}`;
    $("#bossform").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      try { await api("/api/bosses/" + id, { method: "PUT", json: { name: $("#bossname").value } }); await load(true); toast("Saved"); again(); }
      catch (err) { toast(err.message, true); btn.disabled = false; }
    };
    $("#bossdel").onclick = async () => {
      const n = bossHave(id), k = bossKitCount(b);
      if (!(await confirmBox({ title: `Delete ${bossLabel(b)}?`,
        body: `Its row leaves the Sheet with its ${k} kit${k === 1 ? "" : "s"}, and its ${n} sheet${n === 1 ? "" : "s"} go to the Drive trash (restorable for 30 days). The kits can't be brought back.` }))) return;
      try { await api("/api/bosses/" + id, { method: "DELETE" }); await load(true); toast("Deleted"); if (stillOn(here)) location.hash = "#/bosses"; }
      catch (err) { toast(err.message, true); }
    };
    const stageOf = (el) => Number(el.closest("[data-stage]").dataset.stage);
    for (const btn of $$("[data-upload]")) btn.onclick = () => uploadDialog(stageAs(stageOf(btn)), btn.dataset.upload);
    for (const btn of $$("[data-mirror]")) btn.onclick = () => mirrorDialog(stageAs(stageOf(btn)));
    for (const btn of $$("[data-clearkit]")) btn.onclick = async () => {
      const n = stageOf(btn);
      if (!(await confirmBox({ title: `Clear stage ${n}'s kit?`, body: "The kit is removed from the boss's row. It can't be brought back.", ok: "Clear" }))) return;
      btn.disabled = true;
      try { await api(`/api/bosses/${id}/kit/${n}`, { method: "PUT", json: { kit: null } }); await load(true); toast("Cleared"); }
      catch (err) { toast(err.message, true); }
      again();
    };
    for (const btn of $$("[data-remove]")) btn.onclick = async () => {
      const slot = btn.dataset.remove, n = stageOf(btn), sid = stageId(id, n), a = assetsOf(sid);
      if (!(await confirmBox({
        title: `Remove stage ${n}'s ${BOSS_BUST_LABEL[slot] || ANIM_LABEL[slot]}?`,
        body: "The spritesheet, its Unity JSON and its preview go to the Drive trash. You can restore them from there for 30 days.",
        media: artBox(a[slot] && { preview: a[slot].preview, sheet: a[slot].sheet }, "", "", isBust(slot)), ok: "Remove",
      }))) return;
      btn.disabled = true;
      try { await api(`/api/assets/${sid}/${slot}`, { method: "DELETE" }); await load(true); toast("Removed"); }
      catch (err) { toast(err.message, true); }
      again();
    };
    hydrate();
  }

  // ---------------------------------------------------------------- Environments
  //
  // Backgrounds at full resolution, one per code (e-001…). The picture is kept exactly as uploaded; the page makes a
  // small WebP beside it for the tiles.
  const ENV_TYPES = ["image/png", "image/jpeg", "image/webp"];
  const envShot = (id) => { const a = assetsOf(id).image || {}; return { full: a.image, preview: a.preview || a.image }; };
  const envDims = (f) => (f && f.width ? `${f.width}×${f.height}` : "");
  const mb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  // "battle_bg_bonefield.png" → "Battle bg bonefield"
  const envNameFrom = (file) => { const s = String(file).replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 60); return s ? s[0].toUpperCase() + s.slice(1) : "Environment"; };

  async function envSend(id, file) {
    if (!ENV_TYPES.includes(file.type)) throw new Error(`${file.name}: the picture must be PNG, JPEG or WebP`);
    if (file.size > 30 * 1024 * 1024) throw new Error(`${file.name}: the picture must be under 30 MB`);
    const fd = new FormData();
    fd.append("image", file, file.name);
    try { // the tile's preview; without it the tile shows the full picture
      const bmp = await createImageBitmap(file);
      fd.append("width", bmp.width); fd.append("height", bmp.height);
      const k = Math.min(1, 640 / bmp.width), cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      const small = await new Promise((r) => cv.toBlob(r, "image/webp", 0.82));
      if (small && small.type === "image/webp") fd.append("preview", small, "preview.webp");
    } catch { /* a picture the browser can't draw still uploads */ }
    await api(`/api/env/${id}/image`, { method: "POST", body: fd });
  }

  function envView() {
    const list = state.env || [];
    const tile = (e) => {
      const s = envShot(e.id);
      return `<a class="tile" href="#/env/${esc(e.id)}">
        <div class="shot">${s.preview ? `<img alt="" data-file="${esc(s.preview.id)}" data-v="${esc(s.preview.modifiedTime)}">` : '<span class="muted small">No picture</span>'}</div>
        <div class="nm"><span>${esc(e.name)}</span></div>
        <div class="sub"><span>${esc(e.id)}</span><span>${esc(envDims(s.full))}</span></div></a>`;
    };
    app.innerHTML = `
      <div class="head"><h1>Environments</h1><span class="mono muted small">${list.length} background${list.length === 1 ? "" : "s"}</span><span class="spacer"></span>
        <span class="muted small" id="envbusy" aria-live="polite"></span>
        <button class="primary" id="addenv">+ Add environments</button>
        <input type="file" id="envfiles" accept="image/png,image/jpeg,image/webp" multiple hidden></div>
      <p class="muted small">Backgrounds at full resolution: battlefields, menus, scenes. Pick one picture or several; each becomes an environment with the next code (e-001, e-002…), named after its file. Rename it on its page. PNG, JPEG or WebP, up to 30 MB, kept exactly as uploaded.</p>
      ${list.length ? `<div class="panel"><div class="tiles envtiles" id="tiles">${list.map(tile).join("")}</div></div>`
        : `<div class="panel center pad muted">No environments yet. Add the first: it becomes e-001.</div>`}`;
    $("#addenv").onclick = () => $("#envfiles").click();
    $("#envfiles").onchange = async (ev) => {
      const files = [...ev.target.files];
      if (!files.length) return;
      const btn = $("#addenv"); btn.disabled = true;
      const taken = new Set((state.env || []).map((e) => e.name.toLowerCase()));
      let done = 0, last = "";
      try {
        for (const f of files) {
          if ($("#envbusy")) $("#envbusy").textContent = `Uploading ${done + 1} of ${files.length}…`;
          let name = envNameFrom(f.name);
          for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${envNameFrom(f.name).slice(0, 56)} ${n}`;
          taken.add(name.toLowerCase());
          const res = await api("/api/env", { method: "POST", json: { name } });
          last = res.env.id;
          await envSend(last, f);
          done++;
        }
        toast(done === 1 ? `Added ${last}` : `Added ${done} environments`);
      } catch (err) { toast(err.message, true); }
      await load(true);
      if (stillOn("#/env")) { if (done === 1 && files.length === 1) location.hash = "#/env/" + last; else envView(); }
    };
    hydrate();
  }

  function envPage(id) {
    const list = state.env || [];
    const e = list.find((x) => x.id === id);
    if (!e) { app.innerHTML = `<div class="panel center pad">No environment ${esc(id)}. <a href="#/env">Back</a></div>`; return; }
    const s = envShot(id), here = location.hash;
    const again = () => { if (stillOn(here)) envPage(id); };
    const at = list.indexOf(e);
    const prev = at > 0 ? list[at - 1].id : "", next = at < list.length - 1 ? list[at + 1].id : "";
    app.innerHTML = `
      <div class="head">
        <span class="crumbs"><a href="#/env">Environments</a><span class="sep">/</span><h1>${esc(e.name)}</h1>
          <span class="mono muted small">${esc(id)}</span></span>
        <span class="spacer"></span>
        ${prev ? `<a class="btn" href="#/env/${esc(prev)}" aria-label="Previous environment">‹</a>` : ""}${next ? `<a class="btn" href="#/env/${esc(next)}" aria-label="Next environment">›</a>` : ""}</div>
      <div class="envpage">
        <form class="panel" id="envform">
          <div class="field"><label for="envname">Name</label><input id="envname" name="name" maxlength="60" required value="${esc(e.name)}" autocomplete="off"></div>
          <p class="muted small">The game goes by the code, <b>${esc(id)}</b>, which never changes.${e.file ? ` Uploaded as <span class="mono">${esc(e.file)}</span>.` : ""}</p>
          <div class="row end"><button type="button" class="danger" id="envdel">Delete</button><span class="spacer"></span><button class="primary" type="submit">Save</button></div></form>
        <div class="panel">
          <div class="row"><span class="mono muted small">${s.full ? esc([envDims(s.full), mb(s.full.size), s.full.mimeType.replace("image/", "").toUpperCase()].filter(Boolean).join(" · ")) : "No picture yet"}</span><span class="spacer"></span>
            <span class="muted small" id="envbusy" aria-live="polite"></span>
            ${s.full ? `<button type="button" id="envopen">Open full size</button>` : ""}
            <button type="button" id="envreplace">${s.full ? "Replace picture" : "Upload picture"}</button>
            <input type="file" id="envfile" accept="image/png,image/jpeg,image/webp" hidden></div>
          <div class="envfull">${s.full ? `<img alt="${esc(e.name)}" data-file="${esc(s.full.id)}" data-v="${esc(s.full.modifiedTime)}">` : placeholder("No picture")}</div>
        </div>
      </div>`;
    $("#envform").onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = ev.submitter; btn.disabled = true;
      try { await api("/api/env/" + id, { method: "PUT", json: { name: $("#envname").value } }); await load(true); toast("Saved"); again(); }
      catch (err) { toast(err.message, true); btn.disabled = false; }
    };
    $("#envdel").onclick = async () => {
      if (!(await confirmBox({ title: `Delete ${e.name} (${id})?`, body: "Its row leaves the Sheet and its picture goes to the Drive trash (restorable for 30 days)." }))) return;
      try { await api("/api/env/" + id, { method: "DELETE" }); await load(true); toast("Deleted"); if (stillOn(here)) location.hash = "#/env"; }
      catch (err) { toast(err.message, true); }
    };
    $("#envreplace").onclick = () => $("#envfile").click();
    $("#envfile").onchange = async (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      $("#envreplace").disabled = true; $("#envbusy").textContent = "Uploading…";
      try { await envSend(id, f); await load(true); toast("Uploaded"); }
      catch (err) { toast(err.message, true); }
      again();
    };
    if ($("#envopen")) $("#envopen").onclick = async () => {
      try { window.open(await fileURL(s.full), "_blank", "noopener"); } catch (err) { toast(err.message, true); }
    };
    hydrate();
  }

  function mcView() {
    const list = state.mc || [];
    const tile = (m) => {
      const a = assetsOf(m.id);
      const sheetOf = (s) => (a[s] && a[s].sheet ? { preview: a[s].preview, sheet: a[s].sheet } : null);
      // The tile shows a portrait when it has any (the idle one first), else its battle idle. No floor shadow either way:
      // this tab lists portraits, and a bust uploaded to a battle slot would get one.
      const bust = MC_PORTRAITS.map(sheetOf).find(Boolean);
      const inner = artInner(bust || MC_ANIMS.map(sheetOf).find(Boolean) || {});
      return `<a class="tile" href="#/mc/${esc(m.id)}">
        <div class="${floorCls("")} bust">${inner || '<span class="muted small" style="align-self:center">No art</span>'}</div>
        <div class="nm"><span>${esc(m.name || m.id)}</span></div>
        <div class="sub"><span>${esc(m.id)}</span><span>${mcHave(m.id)}/${MC_SLOTS.length}</span></div></a>`;
    };
    app.innerHTML = `
      <div class="head"><h1>MC</h1><span class="mono muted small">${list.length} portrait${list.length === 1 ? "" : "s"}</span><span class="spacer"></span>
        <button class="primary" id="addmc">+ Add portrait</button></div>
      <p class="muted small">The player's own art. Each portrait gets a code (m-001, m-002…). Players pick one of the first eight when they start, and unlock the rest from achievements. In narration, <b>MC</b> is whichever one the player chose.</p>
      ${list.length ? `<div class="panel"><div class="tiles" id="tiles">${list.map(tile).join("")}</div></div>`
        : `<div class="panel center pad muted">No portraits yet. Add the first: it becomes m-001.</div>`}`;
    $("#addmc").onclick = async (e) => {
      e.target.disabled = true;
      try {
        const res = await api("/api/mc", { method: "POST", json: {} });
        await load(true);
        toast(`Added ${res.mc.id}`);
        if (stillOn("#/mc")) location.hash = "#/mc/" + res.mc.id;
      } catch (err) { toast(err.message, true); e.target.disabled = false; }
    };
    hydrate();
  }

  function mcPage(id) {
    const list = state.mc || [];
    const m = list.find((x) => x.id === id);
    if (!m) { app.innerHTML = `<div class="panel center pad">No portrait ${esc(id)}. <a href="#/mc">Back</a></div>`; return; }
    const a = assetsOf(id);
    const here = location.hash;
    const again = () => { if (stillOn(here)) mcPage(id); };
    const at = list.indexOf(m);
    const prev = at > 0 ? list[at - 1].id : "", next = at < list.length - 1 ? list[at + 1].id : "";
    // The upload and mirror dialogs take a hero: the portrait stands in as one, and comes back to this page.
    const c = { id, name: id, element: "", reopen: mcPage, anims: MC_ANIMS };
    app.innerHTML = `
      <div class="head">
        <span class="crumbs"><a href="#/mc">MC</a><span class="sep">/</span><h1>${esc(m.name || id)}</h1>
          <span class="mono muted small">${esc(id)}</span></span>
        <span class="spacer"></span><span class="mono muted small">${mcHave(id)}/${MC_SLOTS.length} art</span>
        ${prev ? `<a class="btn" href="#/mc/${esc(prev)}" aria-label="Previous portrait">‹</a>` : ""}${next ? `<a class="btn" href="#/mc/${esc(next)}" aria-label="Next portrait">›</a>` : ""}</div>
      <div class="charpage">
        <div>
          <form class="panel" id="mcform">
            <div class="field"><label for="mcname">Name (optional)</label><input id="mcname" name="name" maxlength="60" value="${esc(m.name)}" placeholder="A label for the team, e.g. Knight" autocomplete="off"></div>
            <p class="muted small">The game and narration go by the code, <b>${esc(id)}</b>, which never changes.</p>
            <div class="row end"><button type="button" class="danger" id="mcdel">Delete</button><span class="spacer"></span><button class="primary" type="submit">Save</button></div></form>
        </div>
        <div>
          <div class="row"><h2 style="margin:0">Battle animations</h2><span class="spacer"></span>
            ${MC_ANIMS.some((s) => a[s] && a[s].sheet) ? `<button id="mirrorart" title="For art drawn facing left: flip every frame so it faces right">Mirror…</button>` : ""}</div>
          <div class="slots">${MC_ANIMS.map((s) => animSlotHTML(s, a[s], "")).join("")}</div>
          <h2 class="section">Portraits</h2>
          <div class="slots">${MC_PORTRAITS.map((s) => animSlotHTML(s, a[s], "", MC_BUST_LABEL)).join("")}</div>
        </div>
      </div>`;
    $("#mcform").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      try { await api("/api/mc/" + id, { method: "PUT", json: { name: $("#mcname").value } }); await load(true); toast("Saved"); again(); }
      catch (err) { toast(err.message, true); btn.disabled = false; }
    };
    $("#mcdel").onclick = async () => {
      const n = Object.values(a).filter((v) => v.sheet).length;
      if (!(await confirmBox({ title: `Delete ${mcLabel(m)}?`,
        body: `Its row leaves the Sheet and its ${n} sheet${n === 1 ? "" : "s"} go to the Drive trash (restorable for 30 days). Players who chose it fall back to another portrait once the game next syncs.` }))) return;
      try { await api("/api/mc/" + id, { method: "DELETE" }); await load(true); toast("Deleted"); if (stillOn(here)) location.hash = "#/mc"; }
      catch (err) { toast(err.message, true); }
    };
    for (const b of $$("[data-upload]")) b.onclick = () => uploadDialog(c, b.dataset.upload);
    if ($("#mirrorart")) $("#mirrorart").onclick = () => mirrorDialog(c);
    for (const b of $$("[data-remove]")) b.onclick = async () => {
      const slot = b.dataset.remove;
      if (!(await confirmBox({
        title: `Remove ${id}'s ${ANIM_LABEL[slot]}?`,
        body: "The spritesheet, its Unity JSON and its preview go to the Drive trash. You can restore them from there for 30 days.",
        media: artBox(a[slot] && { preview: a[slot].preview, sheet: a[slot].sheet }, "", "", isBust(slot)), ok: "Remove",
      }))) return;
      b.disabled = true;
      try { await api(`/api/assets/${id}/${slot}`, { method: "DELETE" }); await load(true); toast("Removed"); }
      catch (err) { toast(err.message, true); }
      again();
    };
    hydrate();
  }

  // ------------------------------------------------------------ spritesheet upload

  // Warnings about a sheet before it's saved: empty frames, a still where an animation goes, art
  // cut off by its cell, a lot of empty margin, and a frame size that differs from the hero's other
  // sheets of the same kind (portraits with portraits, battle with battle). Nothing here blocks a save.
  function artChecks(c, slot, sheet) {
    const out = [], info = Sprite.inspect(sheet);
    const portrait = slot.startsWith("portrait");
    if (!info.painted) return ["Every frame is empty: nothing would show in the game."];
    if (info.empty.length) out.push(`Frame${info.empty.length > 1 ? "s" : ""} ${info.empty.join(", ")} ${info.empty.length > 1 ? "are" : "is"} empty: the hero blinks out there.`);
    if (info.frames === 1 && slot !== "portrait") out.push("Only one frame: it won't move in the game. Check Frames across.");
    // A bust is cut off at the bottom on purpose; any other edge means cut-off art or a wrong grid.
    // (One frame touching, like a skill's flourish, is fine; several mean trouble.)
    const many = Math.max(2, Math.ceil(info.frames / 4));
    const edges = ["left", "right", "top", ...(portrait ? [] : ["bottom"])].filter((e) => info.touch[e] >= many);
    if (edges.length) out.push(`The art touches the ${edges.join(", ")} edge of its frame (in ${Math.max(...edges.map((e) => info.touch[e]))} of ${info.frames} frames): it may be cut off, or Frames across may be wrong.`);
    const fill = (info.painted.w * info.painted.h) / (sheet.frameWidth * sheet.frameHeight);
    if (fill < 0.35) out.push(`Lots of empty space: the art fills only ${info.painted.w}×${info.painted.h} of each ${sheet.frameWidth}×${sheet.frameHeight} frame (${Math.round(fill * 100)}%). The game sizes the whole frame, so this will look small next to other heroes.`);
    const a = assetsOf(c.id), sizes = new Map();
    for (const [s, v] of Object.entries(a)) {
      const m = v && v.sheet && v.sheet.meta;
      if (s === slot || !m || !m.frameWidth || s.startsWith("portrait") !== portrait || s === "portrait") continue;
      const k = `${m.frameWidth}×${m.frameHeight}`; sizes.set(k, [...(sizes.get(k) || []), ANIM_LABEL[s] || s]);
    }
    const mine = `${sheet.frameWidth}×${sheet.frameHeight}`;
    if (sizes.size && !sizes.has(mine) && slot !== "portrait") {
      out.push(`${esc(c.name)}'s other ${portrait ? "portrait" : "battle"} sheets are ${[...sizes].map(([k, v]) => `${k} (${v.join(", ")})`).join("; ")}, this one is ${mine}: the hero will change size between them.`);
    }
    return out;
  }

  function uploadDialog(c, slot) {
    const here = location.hash;
    const defaultLoop = slot.startsWith("idle") || slot.startsWith("portrait_idle") || slot === "portrait_talk";
    dlg.innerHTML = `<div class="dlg-body">
      <div class="row"><h2 style="margin:0">${esc(c.name)} · ${ANIM_LABEL[slot]}</h2><span class="spacer"></span><button class="link" data-close>✕</button></div>
      <p class="muted small" style="margin:.2rem 0 .8rem">Saved to Drive as <code>${esc(c.id)}_…_${slot}.png</code> with a <code>.json</code> for Unity and a WebP preview.
        ${slot.startsWith("portrait") ? "Portraits face <b>left</b>." : "Battle sheets face <b>right</b>."}</p>
      <div class="drop" id="drop"><b>Drop a spritesheet here</b><br><span class="small">or click to choose · PNG preferred</span>
        <input type="file" id="sfile" accept="image/png,image/webp,image/gif,image/jpeg" hidden></div>
      <div id="work" hidden>
        <div class="sheetview checker"><canvas id="sheetcv"></canvas></div>
        <div class="uprow">
          <div>
            <div class="nums">
              <div><label for="cols">Frames across</label><input type="number" id="cols" min="1" max="512"></div>
              <div><label for="rows">Rows</label><input type="number" id="rows" min="1" max="512" value="1"></div>
              <div><label for="fps">Frames / sec</label><input type="number" id="fps" min="1" max="60" value="6"></div>
            </div>
            <label class="check" style="margin-top:.7rem"><input type="checkbox" id="loop" ${defaultLoop ? "checked" : ""}> Loops in game</label>
            <div id="notes"></div>
          </div>
          <div><label>Preview</label><div class="art checker"><canvas id="prev"></canvas></div></div>
        </div>
        <div class="row end" style="margin-top:1rem"><button data-close type="button">Cancel</button><button class="primary" id="save">Save to Drive</button></div>
      </div></div>`;
    dlg.showModal();
    for (const b of $$("[data-close]", dlg)) b.onclick = () => dlg.close();

    const drop = $("#drop"), input = $("#sfile");
    let img = null, sheet = null, stop = null, timer = 0;
    drop.onclick = () => input.click();
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) take(e.dataTransfer.files[0]); };
    input.onchange = () => input.files[0] && take(input.files[0]);
    dlg.addEventListener("close", () => stop && stop(), { once: true });

    async function take(file) {
      drop.innerHTML = `<span class="spinner"></span> Reading ${esc(file.name)}…`;
      try {
        img = await Sprite.decode(file);
        const g = Sprite.guessGrid(img);
        $("#cols").value = g.columns; $("#rows").value = 1;
        drop.innerHTML = `<b>${esc(file.name)}</b> · ${img.width}×${img.height} <span class="small">(click or drop to change)</span>`;
        drop.append(input);
        $("#work").hidden = false;
        refresh();
      } catch (e) {
        drop.innerHTML = `Couldn't read that image (${esc(e.message)}). Try another file.`; drop.append(input);
      }
    }

    for (const id of ["cols", "rows", "fps"]) $("#" + id).oninput = () => { clearTimeout(timer); timer = setTimeout(refresh, 150); };

    function refresh() {
      if (!img) return;
      const cols = Math.max(1, Math.min(512, parseInt($("#cols").value, 10) || 1));
      const rows = Math.max(1, Math.min(512, parseInt($("#rows").value, 10) || 1));
      const fps = Math.max(1, Math.min(60, parseInt($("#fps").value, 10) || 6));
      sheet = Sprite.normalise(img, cols, rows);
      sheet.fps = fps;

      // The sheet with the cell borders drawn on it.
      const cv = $("#sheetcv");
      cv.width = sheet.width; cv.height = sheet.height;
      const ctx = cv.getContext("2d");
      ctx.putImageData(new ImageData(new Uint8ClampedArray(sheet.rgba.buffer, sheet.rgba.byteOffset, sheet.rgba.byteLength), sheet.width, sheet.height), 0, 0);
      ctx.strokeStyle = "rgba(109,76,255,.85)"; ctx.lineWidth = Math.max(1, sheet.width / 800);
      for (let i = 1; i < cols; i++) { ctx.beginPath(); ctx.moveTo(i * sheet.frameWidth, 0); ctx.lineTo(i * sheet.frameWidth, sheet.height); ctx.stroke(); }
      for (let i = 1; i < rows; i++) { ctx.beginPath(); ctx.moveTo(0, i * sheet.frameHeight); ctx.lineTo(sheet.width, i * sheet.frameHeight); ctx.stroke(); }

      const notes = [];
      notes.push(`<div class="note">${sheet.frameCount} frames of <b>${sheet.frameWidth}×${sheet.frameHeight}</b> px.</div>`);
      if (sheet.repack) {
        notes.push(`<div class="note warn">${img.width}×${img.height} doesn't split evenly into ${cols}×${rows}, so the frames are repacked into equal cells (${sheet.width}×${sheet.height}). Each frame keeps its position, so Unity can slice it on a grid.</div>`);
      }
      if (!img.isPNG) notes.push(`<div class="note">Converted to PNG for Drive.</div>`);
      notes.push(...artChecks(c, slot, sheet).map((t) => `<div class="note warn">${t}</div>`));
      $("#notes").innerHTML = notes.join("");

      // Live preview from the (repacked) sheet.
      if (stop) stop();
      const src = document.createElement("canvas");
      src.width = sheet.width; src.height = sheet.height;
      src.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(sheet.rgba.buffer, sheet.rgba.byteOffset, sheet.rgba.byteLength), sheet.width, sheet.height), 0, 0);
      stop = Sprite.play($("#prev"), src, { frameWidth: sheet.frameWidth, frameHeight: sheet.frameHeight, columns: sheet.columns, frames: sheet.frameCount, fps });
    }

    $("#save").onclick = async () => {
      if (!sheet) return;
      const had = assetsOf(c.id)[slot];
      if (had && had.sheet) {
        const m = had.sheet.meta;
        const yes = await confirmBox({
          title: `Replace ${c.name}'s ${ANIM_LABEL[slot]}?`,
          body: `The current sheet (${m.frames} frames, ${m.fps} fps) is swapped for <b>${esc(img.name)}</b> (${sheet.frameCount} frames, ${sheet.fps} fps). Drive keeps the old one in the file's version history.`,
          media: `<figure>${artBox({ preview: had.preview, sheet: had.sheet }, "", c.element)}<figcaption>Current</figcaption></figure>`,
          ok: "Replace", danger: false,
        });
        if (!yes) return;
      }
      const btn = $("#save"); btn.disabled = true;
      const say = (t) => { btn.innerHTML = `<span class="spinner"></span> ${t}`; };
      try {
        say("Packing");
        // Keep the original bytes when nothing had to change.
        const png = !sheet.repack && img.isPNG && img.exact ? new Blob([img.bytes], { type: "image/png" }) : Sprite.encodePNG(sheet);
        say("Making preview");
        const preview = await Sprite.animatedWebP(Sprite.frames(sheet), sheet.fps);
        const meta = {
          frameWidth: sheet.frameWidth, frameHeight: sheet.frameHeight, columns: sheet.columns, rows: sheet.rows,
          frameCount: sheet.frameCount, fps: sheet.fps, loop: $("#loop").checked,
          source: { file: img.name, width: img.width, height: img.height, repacked: sheet.repack },
        };
        const fd = new FormData();
        fd.append("sheet", png, slot + ".png");
        fd.append("meta", JSON.stringify(meta));
        fd.append("name", c.name);
        if (preview) fd.append("preview", preview, slot + ".webp");
        say("Saving to Drive");
        await api(`/api/assets/${c.id}/${slot}`, { method: "POST", body: fd });
        await load(true);
        toast(`${ANIM_LABEL[slot]} saved${preview ? "" : " (this browser can't make WebP; the site animates the PNG instead)"}`);
        if (stillOn(here)) { dlg.close(); (c.reopen || characterView)(c.id); }
      } catch (e) {
        toast(e.message, true);
        btn.disabled = false; btn.textContent = "Save to Drive";
      }
    };
  }

  // ------------------------------------------------------------ mirror (art drawn facing left)

  // Every hero faces right in the battle sheets, so the game only has to flip
  // the enemy side. Art drawn facing left is fixed here: each chosen sheet is
  // flipped frame by frame (frames keep their order) and saved over itself,
  // with a new preview. Drive keeps the old file in its version history.
  function mirrorDialog(c) {
    const here = location.hash;
    const a = assetsOf(c.id);
    const slots = (c.anims || ANIMS).filter((s) => a[s] && a[s].sheet);
    dlg.innerHTML = `<div class="dlg-body">
      <div class="row"><h2 style="margin:0">Mirror ${esc(c.name)}'s battle art</h2><span class="spacer"></span><button class="link" data-close>✕</button></div>
      <p class="muted small" style="margin:.2rem 0 .8rem">Tick the sheets where ${esc(c.name)} faces <b>left</b>. Each frame is flipped in place so they face right
        like the rest of the roster. Mirroring a sheet twice turns it back, so leave the ones already facing right. Drive keeps the current files in each file's version history.</p>
      <div class="mirror-list">${slots.map((s) => `<label class="mrow"><input type="checkbox" value="${s}">
        <span class="mthumb checker">${artBox({ preview: a[s].preview, sheet: a[s].sheet }, "", c.element)}</span>
        <span>${ANIM_LABEL[s]} <span class="muted small">${a[s].sheet.meta.frames}f</span></span></label>`).join("")}</div>
      <div class="row end" style="margin-top:1rem"><span class="muted small" id="mstate"></span><span class="spacer"></span>
        <button data-close type="button">Cancel</button><button class="primary" id="mgo">Mirror</button></div></div>`;
    dlg.showModal();
    hydrate(dlg); // the previews, so you can see which way each sheet faces
    for (const b of $$("[data-close]", dlg)) b.onclick = () => dlg.close();
    const go = $("#mgo"), st = $("#mstate");
    const picked = () => $$(".mirror-list input", dlg).filter((i) => i.checked).map((i) => i.value);
    const label = () => { const n = picked().length; go.textContent = n ? `Mirror ${n} sheet${n === 1 ? "" : "s"}` : "Mirror"; go.disabled = !n; };
    for (const i of $$(".mirror-list input", dlg)) i.onchange = label;
    label();

    go.onclick = async () => {
      const todo = picked();
      if (!todo.length) return;
      go.disabled = true;
      for (const i of $$("input, button[data-close]", dlg)) i.disabled = true;
      const done = [], failed = [];
      for (const [n, slot] of todo.entries()) {
        const sheet = a[slot].sheet, m = sheet.meta;
        st.innerHTML = `<span class="spinner"></span> ${ANIM_LABEL[slot]} (${n + 1}/${todo.length})`;
        try {
          const res = await api(`/api/files/${sheet.id}?v=${encodeURIComponent(sheet.modifiedTime)}`, { raw: true });
          const blob = await res.blob();
          const img = await Sprite.decode(new File([blob], sheet.name, { type: "image/png" }));
          const out = Sprite.mirror(img, m);
          const png = Sprite.encodePNG(out);
          const preview = await Sprite.animatedWebP(Sprite.frames(out).slice(0, m.frames), m.fps);
          const meta = {
            frameWidth: m.frameWidth, frameHeight: m.frameHeight, columns: m.columns, rows: m.rows,
            frameCount: m.frames, fps: m.fps, loop: m.loop,
            source: { file: `${sheet.name} (mirrored)`, width: img.width, height: img.height, repacked: false },
          };
          const fd = new FormData();
          fd.append("sheet", png, slot + ".png");
          fd.append("meta", JSON.stringify(meta));
          fd.append("name", c.name);
          if (preview) fd.append("preview", preview, slot + ".webp");
          await api(`/api/assets/${c.id}/${slot}`, { method: "POST", body: fd });
          done.push(ANIM_LABEL[slot]);
        } catch (e) {
          failed.push(`${ANIM_LABEL[slot]}: ${e.message}`);
        }
      }
      await load(true);
      if (failed.length) toast(`Mirrored ${done.length}; failed: ${failed.join("; ")}`, true);
      else toast(`Mirrored ${done.length} sheet${done.length === 1 ? "" : "s"}`);
      if (stillOn(here)) { dlg.close(); (c.reopen || characterView)(c.id); }
    };
  }

  // ------------------------------------------------------------ narration

  const isAct = id => /^a[1-9]\d*(?:\.[1-9]\d*){3}$/.test(id);
  const addressNames = ["Act", "Scene", "Encounter", "Wave"];
  const addressTitle = id => id.slice(1).split(".").map((v,i)=>addressNames[i]+" "+v).join(" · ");
  // Index siblings once so each add button can suggest the next number in constant time.
  function addressIndex(stages) {
    const last = new Map();
    for (const stage of stages) {
      if (!isAct(stage)) continue;
      const numbers = stage.slice(1).split(".");
      numbers.forEach((n,i)=>{
        const parent = numbers.slice(0,i).join(".");
        if (BigInt(n) > (last.get(parent) || 0n)) last.set(parent, BigInt(n));
      });
    }
    return (stage, depth) => {
      const prefix = stage.slice(1).split(".").slice(0,depth);
      const next = (last.get(prefix.join(".")) || 0n) + 1n;
      return "a" + [...prefix,String(next),...Array(3-depth).fill("1")].join(".");
    };
  }

  function waveForm(sc) {
    const w = sc.wave || {};
    const numbers = (isAct(sc.stage) ? sc.stage.slice(1) : "1.1.1.1").split(".");
    const names = [...state.characters].sort((a,b)=>a.name.localeCompare(b.name));
    const team = (side,level,label) => `<div style="flex:1;min-width:210px"><h3>${label}</h3>
      <label>Level <input type="number" id="${level}" min="1" max="100" value="${w[level] || 1}" required style="width:86px"></label>
      ${["Center","Front 1","Front 2","Back 3","Back 4","Back 5","Front 6"].map((row,i)=>`
        <label style="display:block;margin-top:8px">${row}
        <select data-party="${side}" style="width:100%"><option value="">Empty</option>${names.map(h=>`<option value="${esc(h.id)}"${w[side]?.[i]===h.id ? " selected":""}>${esc(h.name)} · ${esc(h.id)}</option>`).join("")}</select></label>`).join("")}</div>`;
    return { teams: () => team("allies","allyLevel","Guest company") + team("enemies","enemyLevel","Opponents"), html: `<fieldset id="actFields" hidden disabled style="border:0;padding:0;margin:12px 0">
      <div class="row">${addressNames.map((label,i)=>`<label>${label}<input data-part="${i}" style="width:100px" inputmode="numeric" pattern="[1-9][0-9]*" value="${numbers[i]}" required></label>`).join("")}</div>
      <p class="small muted">Use positive numbers in story order. Gaps are fine. Save the opening first, then add cues to that wave.</p>
      <fieldset id="entryFields" style="border:0;padding:0;margin:0">
        <div class="row"><label>Title <input id="waveTitle" maxlength="80" required value="${esc(w.title||"")}" placeholder="Name this entry"></label>
        <label>Entry <select id="waveKind"><option value="dialogue">Dialogue only</option><option value="battle" ${w.battle?"selected":""}>Playable wave</option></select></label></div>
        <fieldset id="teams" style="border:0;padding:0;margin-top:12px">
          <label><input type="checkbox" id="waveOwned" ${w.owned?"checked":""}> Use player formation and equipment</label>
          <label><input type="checkbox" id="waveBoss" ${w.boss?"checked":""}> Rat King instead of enemy slots</label>
          <label><input type="checkbox" id="withMC" ${w.mc!==false?"checked":""}> Include MC behind the company</label>
          <label><input type="checkbox" id="continueLoss" ${w.continueOnLoss?"checked":""}> Continue the story after defeat</label>
          <div id="formationFields" class="row" style="align-items:flex-start"></div>
          <p class="muted small">Choose at least one guest and one enemy. Each wave starts fresh. No energy cost or account rewards.</p>
        </fieldset>
      </fieldset>
    </fieldset>` };
  }

  function stageKey(stage) {
  if (/^a[1-9]\d*(?:\.[1-9]\d*){3}$/.test(stage))
    return "2-" + stage.slice(1).split(".").map(n => n.length.toString().padStart(10,"0")+n).join("-");
    // Campaign stages (1-1) first, then character stories (c1-1: hero c001's first) by prefix, hero and chapter.
    const m = String(stage).match(/^([a-z]*)(\d+)-(\d+)$/i);
    if (!m) return "9" + String(stage);
    return (m[1] ? "1" + m[1].toLowerCase() : "0") + "-" + [m[2],m[3]].map(n=>n.length.toString().padStart(10,"0")+n).join("-");
  }
  // A character story's hero: "c1-1" is hero c001's. Null for a campaign stage.
  const storyHero = (stage) => {
    const m = String(stage || "").match(/^c(\d+)-/i);
    return m ? state.characters.find((c) => idNum(c.id) === Number(m[1])) || null : null;
  };

  function scenesView() {
    const stages = [...new Set(state.scenes.map((s) => s.stage))].sort((a, b) => (stageKey(a) < stageKey(b) ? -1 : 1));
    const nextAddress = addressIndex(stages);
    const byStage = new Map(stages.map(k=>[k,[]])), counts = new Map();
    for (const scene of state.scenes) byStage.get(scene.stage).push(scene);
    for (const l of state.lines) {
      const key = l.stage+"|"+l.phase;
      counts.set(key,1+(counts.get(key)||0));
    }
    const find = (stage, phase) => byStage.get(stage).find(s=>s.phase === phase);
    const count = (stage, phase) => counts.get(stage+"|"+phase) || 0;
    const cellHTML = (stage, phase) => {
      const s = find(stage, phase);
      return s ? `<a class="btn" href="#/scene/${encodeURIComponent(stage)}/${phase}">Edit · ${count(stage, phase)} line${count(stage, phase) === 1 ? "" : "s"}</a> ${statusChip(s)}`
        : `<a class="btn" href="#/scene/new/${phase}" data-newstage="${esc(stage)}" data-phase="${phase}">+ Add</a>`;
    };
    app.innerHTML = `
      <div class="head"><h1>Battle narration</h1><span class="spacer"></span>
        <a class="btn" href="${esc(state.links.sheet)}" target="_blank" rel="noopener">Open Sheet</a>
        <a class="btn" href="#/map">Storymap</a>
        <label class="btn" title="Choose the private PNG backgrounds for previews in this tab only">Preview maps<input hidden id="storyMaps" type="file" accept="image/png" multiple></label>
        <label class="btn">Import story<input hidden id="storyFile" type="file" accept=".json"></label>
        <a class="btn" data-newstage="${nextAddress('a1.1.1.1',0)}" data-phase="pre" href="#/scene/new/pre">+ Act</a>
        <a class="btn primary" href="#/scene/new">+ New scene</a></div>
      ${state.scenes.length ? `<p class="muted small">${SCENE_STATUS.map(([v, t]) => `${state.scenes.filter((s) => (s.status || "draft") === v).length} ${t.toLowerCase()}`).join(" · ")}. Only approved scenes go to the game.</p>` : ""}
      ${stages.length ? `<div class="panel tablewrap"><table>
        <thead><tr><th>Stage</th><th>Pre-battle</th><th>Battle cues</th><th>Post-battle</th><th>Cast</th></tr></thead>
        <tbody>${stages.map((st) => {
          const cast = [...new Set(byStage.get(st).flatMap((s) => Object.values(s.slots)).filter(Boolean))];
          const hero = storyHero(st);
          return `<tr><td><b>${esc(isAct(st)?addressTitle(st):st)}</b>${isAct(st) ? `<div>${esc(find(st,"pre")?.wave?.title || "")}</div>${[1,2,3].map(d=>`<a class="btn tiny" data-newstage="${nextAddress(st,d)}" data-phase="pre" href="#/scene/new/pre">+ ${addressNames[d]}</a>`).join(" ")}` : ""}${hero ? ` <span class="small muted">${esc(hero.name)}'s story</span>` : ""}</td><td>${cellHTML(st, "pre")}</td><td>${byStage.get(st).filter(s=>!["pre","post"].includes(s.phase)).map(s=>`<div>${esc(phaseTitle(s.phase))} ${cellHTML(st,s.phase)}</div>`).join("")}<a class="btn" href="#/scene/new/cue" data-newstage="${esc(st)}" data-phase="cue">+ Cue</a></td><td>${cellHTML(st, "post")}</td><td class="small muted">${esc(cast.join(", "))}</td></tr>`;
        }).join("")}</tbody></table></div>` :
        `<div class="panel center pad muted">No scenes yet. Add scenes before combat, on turns and skills, or after the result.</div>`}`;
    $("#storyMaps").onchange = e => {
      let selected = 0;
      for (const file of e.target.files) {
        const key = file.name.toLowerCase().replace(/^battle_bg_/, "");
        const name = privateMaps.find(n => n.toLowerCase() + ".png" === key);
        if (!name || file.type !== "image/png") continue;
        if (localMaps.has(name)) URL.revokeObjectURL(localMaps.get(name));
        localMaps.set(name, URL.createObjectURL(file));
        selected++;
      }
      e.target.value = "";
      toast(selected ? selected + " private maps ready in this tab" : "Choose PNGs named " + privateMaps.join(", "), !selected);
    };
    $("#storyFile").onchange = async e => {
      const file=e.target.files[0]; if(!file) return;
      try {
        const {records}=JSON.parse(await file.text());
        if(!records?.length) throw Error("No narration records.");
        if(!confirm("Add "+records.length+" new entries including "+records.filter(r=>r.status==="approved").length+" approved? Existing entries cannot be overwritten.")) return;
        const result=await api("/api/scenes",{method:"PUT",json:{records}});
        await load(true); route(); toast(result.count+" entries imported");
      } catch(err) { toast(err.message,true); }
      finally { e.target.value=""; }
    };
    for (const a of $$("[data-newstage]")) a.onclick = (e) => { e.preventDefault(); pendingStage = a.dataset.newstage; location.hash = `#/scene/new/${a.dataset.phase}`; };
  }

  let pendingStage = "";

  function sceneEditor(stage, phase) {
    const here = location.hash;
    const existing = stage ? state.scenes.find((s) => s.stage === stage && s.phase === phase) : null;
    if (stage && !existing) { location.hash = "#/scenes"; return; }
    const sc = existing || { stage: pendingStage, phase: ["post","cue"].includes(phase) ? phase : "pre", slots: {}, comments: "" };
    pendingStage = "";
    const form = waveForm(sc);
    const lines = existing ? state.lines.filter((l) => l.stage === stage && l.phase === phase).sort((a, b) => a.n - b.n) : [];
    const rows = Math.max(BLANK_LINES, lines.length);
    const names = state.characters.map((c) => c.name).sort((a, b) => a.localeCompare(b));
    // A slot holds a hero, the player (MC: whichever portrait they chose), or one portrait by its code.
    const known = new Set([...names, MC_PLAYER]); // MC is the one player option: the game puts the player's chosen m-### in its place
    const nameOpts = (cur) => `<option value="">—</option>`
      + `<optgroup label="Player"><option value="${MC_PLAYER}"${cur === MC_PLAYER ? " selected" : ""}>MC · the player's portrait</option></optgroup>`
      + `<optgroup label="Heroes">` + [...names, ...(cur && !known.has(cur) ? [cur] : [])]
        .map((n) => `<option${n === cur ? " selected" : ""}>${esc(n)}</option>`).join("") + `</optgroup>`;
    const slotRow = (k) => `<div class="slotpick"><b>${k}</b><select data-slot="${k}">${nameOpts(sc.slots[k])}</select></div>`;
    const emoteOpts = (cur) => `<option value="">No emote</option>` + EMOTES.map(([v, t]) => `<option value="${v}"${v === cur ? " selected" : ""}>${t}</option>`).join("");
    const lineRow = (i, l) => `<div class="line"><span class="n">${i + 1}</span>
      <select data-speaker aria-label="Line ${i + 1} character" data-cur="${esc(l && l.speaker)}"></select>
      <div class="textcell"><input data-text aria-label="Line ${i + 1} dialogue" placeholder="Dialogue" value="${esc(l && l.text)}" maxlength="2000"><span class="len${l && l.text && l.text.length > MAX_LINE ? " over" : ""}" data-len title="The game shows up to ${MAX_LINE} characters a line">${lenText((l && l.text || "").length)}</span></div>
      <select data-emoter aria-label="Line ${i + 1} who emotes" title="Who emotes during the line (Speaker: whoever says it)" data-cur="${esc(l && l.emoter)}"></select>
      <select data-emote aria-label="Line ${i + 1} emote">${emoteOpts(l && l.emote)}</select></div>`;

    app.innerHTML = `
      <div class="head"><a href="#/scenes" class="btn">← Narration</a><h1>${existing ? `Stage ${esc(sc.stage)} · ${esc(phaseTitle(sc.phase))}` : "New scene"}</h1>
        ${existing ? `<span class="spacer"></span><a class="btn" href="#/map/stage/${encodeURIComponent(sc.stage)}">On Storymap</a>` : ""}</div>
      <form class="panel" id="sform" style="max-width:860px">
        <div class="row" style="align-items:flex-end">
          <div class="field"><label for="storykind">Story</label><select id="storykind" title="A campaign stage, or a hero's own story">
            <option value="campaign">Campaign</option><option value="acts"${isAct(sc.stage)?" selected":""}>Story acts</option><option value="character"${!isAct(sc.stage) && /^[a-z]/i.test(sc.stage || "") ? " selected" : ""}>Character</option></select></div>
          <div class="field" id="storycharfield" hidden><label for="storychar">Character</label><select id="storychar" title="Fills in the stage's c# for this hero">
            <option value="">Choose…</option>${[...state.characters].sort((a, b) => a.name.localeCompare(b.name))
              .map((c) => `<option value="${idNum(c.id)}"${storyHero(sc.stage) === c ? " selected" : ""}>${esc(c.name)} (c${idNum(c.id)})</option>`).join("")}</select></div>
          <div class="field" style="width:140px"><label for="stage">Stage</label><input id="stage" required placeholder="1-1" pattern="[A-Za-z]{0,3}\\d+-\\d+" title="1-1 for a campaign stage, c1-1 for a character story" value="${esc(sc.stage)}" autocomplete="off"></div>
          <div class="field"><label>When</label><div class="seg">
            <label><input type="radio" name="phase" value="pre" ${sc.phase === "pre" ? "checked" : ""}>Pre-battle</label>
            <label><input type="radio" name="phase" value="post" ${sc.phase === "post" ? "checked" : ""}>Post-battle</label>
            <label><input type="radio" name="phase" value="cue" ${!["pre","post"].includes(sc.phase) ? "checked" : ""}>Battle cue</label></div></div>
          <div class="field"><label for="bgsel">Background</label><select id="bgsel" title="The environment the scene plays over">
            <option value="">Stage's own</option>${[...LOCATIONS, ...privateMaps, "none"].map((n) => `<option value="${n}"${(sc.background || "") === n ? " selected" : ""}>${n === "none" ? "None" : n}</option>`).join("")}</select></div>
          <div class="field"><label>Status</label><div class="seg" title="Only approved scenes go to the game">${SCENE_STATUS.map(([v, t]) => `<label><input type="radio" name="status" value="${v}" ${(sc.status || "draft") === v ? "checked" : ""}>${t}</label>`).join("")}</div></div>
        </div>
        ${form.html}
        <section id="cueFields" hidden>
          <div class="row">
            <label>Trigger <select id="cueKind">
              <option value="turn">Turn starts</option><option value="before">Before skill</option><option value="after">After skill</option>
              <option value="win">Victory</option><option value="loss">Defeat</option>
            </select></label>
            <div id="cueCast" class="row">
              <label>Side <select id="cueSide"><option value="player">Player</option><option value="enemy">Enemy</option></select></label>
              <label>Caster <select id="cueActor"><option value="mc">MC</option>${[...state.characters].sort((a,b)=>a.name.localeCompare(b.name)).map(c=>`<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.id)})</option>`).join("")}</select></label>
              <label>Skill <select id="cueSkill"><option value="s1">S1</option><option value="s2">S2</option><option value="s3">S3</option></select></label>
            </div>
            <label id="cueCount"><span></span> <input type="number" min="1" max="9999" step="1" value="1" required id="cueN" style="width:90px"></label>
          </div>
          <p class="small muted">Campaign stages use chapter and node order, starting at 1-1. Turns count both sides. Skill uses count matching casts on that side, including duplicates. For Mimic use MC’s own slot. Victory or defeat replaces the general post-battle scene for that result.</p>
        </section>
        <h2 class="section">Dialogue slots</h2>
        <div class="formation">
          <div><h3>Left</h3>${["L1", "L2", "L3"].map(slotRow).join("")}</div>
          <div><h3>Right</h3>${["R1", "R2", "R3"].map(slotRow).join("")}</div>
        </div>
        <h2 class="section">Lines</h2>
        <div class="line-head small muted"><span></span><span>Who speaks</span><span>Line</span><span>Who emotes</span><span>Emote</span></div>
        <div class="lines" id="lines">${Array.from({ length: rows }, (_, i) => lineRow(i, lines[i])).join("")}</div>
        <div class="row" style="margin-top:.5rem"><button type="button" id="addline">+ Line</button><span class="spacer"></span>
          <button type="button" id="previewbtn" title="Play the scene as it would run in the game (unsaved edits included)">▶ Preview</button></div>
        <h2 class="section">Comments</h2>
        <textarea id="comments" rows="3" placeholder="Notes for this scene">${esc(sc.comments)}</textarea>
        <div class="row end" style="margin-top:1rem">
          ${existing ? `<button type="button" class="danger" id="del">Delete scene</button><span class="spacer"></span>` : ""}
          <a class="btn" href="#/scenes">Cancel</a><button class="primary" type="submit">Save to Sheet</button></div>
      </form>
      <section class="panel scene-preview" id="scenepreview" hidden></section>`;

    const [trigger, side, caster, skill, nth] = sc.phase.split("-");
    if (!["pre","post","cue"].includes(trigger)) $("#cueKind").value = trigger;
    if (caster) {
      $("#cueActor").value = caster;
      $("#cueSide").value = side;
      $("#cueSkill").value = skill;
    }
    $("#cueN").value = (trigger === "turn" ? side : nth) || 1;
    function updateCue() {
      const active = $("[name=phase]:checked").value === "cue", type = $("#cueKind").value;
      const cast = ["before","after"].includes(type);
      $("#cueFields").hidden = !active;
      $("#cueCast").style.display = cast ? "flex" : "none";
      $("#cueCount").hidden = $("#cueN").disabled = !active || !(cast || type === "turn");
      $("#cueCount span").textContent = cast ? "Occurrence" : "Turn";
      $("#cueActor").required = active && cast;
    }
    for (const input of $$("[name=phase], #cueKind")) input.addEventListener("change", updateCue);
    updateCue();
    function selectedPhase() {
      const phase = $("[name=phase]:checked").value;
      if (phase !== "cue") return phase;
      const kind = $("#cueKind").value, n = Number($("#cueN").value);
      if (kind === "turn") return "turn-" + n;
      if (kind === "win" || kind === "loss") return kind;
      return [kind, $("#cueSide").value, $("#cueActor").value, $("#cueSkill").value, n].join("-");
    }
    // A line's speaker (and its emoter) is one of the characters placed in the slots, or a group of them.
    const speakers = () => {
      const cast = SCENE_SLOTS.map((k) => [k, $(`[data-slot="${k}"]`).value]).filter(([, v]) => v);
      for (const sel of $$("[data-speaker], [data-emoter]")) {
        const cur = sel.value || sel.dataset.cur || "";
        const seen = new Set();
        let html = `<option value="">${sel.matches("[data-emoter]") ? "Speaker" : "—"}</option>`;
        for (const [k, v] of cast) {
          if (seen.has(v)) continue; seen.add(v);
          html += `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(v)} (${k})</option>`;
        }
        html += `<optgroup label="Groups">` + LINE_GROUPS.map(([v, t]) => { seen.add(v); return `<option value="${v}"${v === cur ? " selected" : ""}>${t}</option>`; }).join("") + `</optgroup>`;
        if (cur && !seen.has(cur)) html += `<option value="${esc(cur)}" selected>${esc(cur)} (not in slots)</option>`;
        sel.innerHTML = html;
        sel.dataset.cur = "";
      }
    };
    speakers();
    for (const s of $$("[data-slot]")) s.onchange = speakers;
    // Each line's length against the game's limit, as it's typed.
    $("#lines").addEventListener("input", (e) => {
      if (!e.target.matches("[data-text]")) return;
      const n = e.target.value.trim().length, tag = e.target.parentElement.querySelector("[data-len]");
      tag.textContent = lenText(n); tag.classList.toggle("over", n > MAX_LINE);
    });
    $("#addline").onclick = () => {
      const n = $$(".line").length;
      $("#lines").insertAdjacentHTML("beforeend", lineRow(n, null));
      speakers();
      $$(".line input").pop().focus();
    };
    if (!existing && !sc.stage) $("#stage").focus();

    const actMode = () => $("#storykind").value === "acts";
    function refreshWave() {
      const active = actMode(), opening = $("[name=phase]:checked").value === "pre";
      $("#actFields").hidden = $("#actFields").disabled = !active;
      $("#entryFields").hidden = $("#entryFields").disabled = !opening;
      const battle = $("#waveKind").value === "battle";
      $("#teams").hidden = $("#teams").disabled = !battle;
      if (active && opening && battle && !$("#formationFields").childElementCount) $("#formationFields").innerHTML = form.teams();
      $("#stage").closest(".field").hidden = $("#stage").disabled = active;
      if (active) $("#stage").value = "a" + $$("[data-part]").map(n=>n.value).join(".");
    }
    for (const el of $$("[name=phase], #waveKind")) el.addEventListener("change",refreshWave);
    for (const el of $$("[data-part]")) el.addEventListener("input",refreshWave);
    function waveValue() {
      if (!actMode() || selectedPhase()!=="pre") return undefined;
      const title = $("#waveTitle").value.trim();
      if ($("#waveKind").value==="dialogue") return { title, battle:false };
      const team = s => $$('[data-party="'+s+'"]').map(el=>el.value);
      return {title, battle:true, owned:$("#waveOwned").checked, boss:$("#waveBoss").checked?"rat_king":"", allies:team("allies"), enemies:team("enemies"),
        mc:$("#withMC").checked, continueOnLoss:$("#continueLoss").checked,
        allyLevel:Number($("#allyLevel").value), enemyLevel:Number($("#enemyLevel").value)};
    }
    // Campaign or Character: a character story's stage is c<hero number>-<chapter>; picking the hero fills in its c#.
    const storyKind = () => {
      const hero = $("#storykind").value === "character";
      refreshWave();
      $("#storycharfield").hidden = !hero;
      $("#stage").placeholder = hero ? "c1-1" : "1-1";
    };
    storyKind();
    $("#storykind").onchange = () => {
      if (isAct($("#stage").value)) $("#stage").value = "";
      storyKind();
      if (actMode()) { $("[data-part]").focus(); return; }
      if ($("#storykind").value === "campaign" && /^[a-z]/i.test($("#stage").value)) { $("#stage").value = ""; $("#storychar").value = ""; }
      ($("#storykind").value === "character" ? $("#storychar") : $("#stage")).focus();
      $("#stage").dispatchEvent(new Event("input"));
    };
    $("#storychar").onchange = () => {
      const n = $("#storychar").value;
      if (!n) return;
      const box = $("#stage");
      const chapter = (box.value.match(/-(\d+)$/) || [])[1] || "1";
      box.value = `c${n}-${chapter}`;
      box.dispatchEvent(new Event("input"));
      box.focus();
      box.setSelectionRange(box.value.indexOf("-") + 1, box.value.length);
    };
    // Typing a c# code picks its hero (and the Character story) the other way round.
    $("#stage").addEventListener("input", () => {
      const v = $("#stage").value.trim();
      if (actMode() || !/^[a-z]/i.test(v)) return;
      if ($("#storykind").value !== "character") { $("#storykind").value = "character"; storyKind(); }
      const hero = storyHero(v);
      if (hero) $("#storychar").value = String(idNum(hero.id));
    });

    // The scene as the form holds it now, saved or not: what Preview plays.
    const current = () => ({
      stage: $("#stage").value.trim().toLowerCase(), phase: selectedPhase(),
      slots: Object.fromEntries(SCENE_SLOTS.map((k) => [k, $(`[data-slot="${k}"]`).value])),
      lines: $$(".line").map((r) => ({ speaker: $("[data-speaker]", r).value, text: $("[data-text]", r).value.trim(), emoter: $("[data-emoter]", r).value, emote: $("[data-emote]", r).value }))
        .filter((l) => l.text),
    });
    let preview = null;
    $("#previewbtn").onclick = () => {
      const box = $("#scenepreview");
      if (preview) preview.stop();
      box.hidden = false;
      if (privateMaps.includes($("#bgsel").value) && !background()) toast("Load private PNGs with Preview maps on Narration to see this background.");
      preview = ScenePreview.mount(box, current(), {
        // The player previews as the first portrait with a bust (the game shows each player's own).
        character: (name) => {
          const mcs = state.mc || [];
          const m = name === MC_PLAYER ? mcs.find((x) => (assetsOf(x.id).portrait_idle || {}).sheet) || mcs[0] : mcs.find((x) => x.id === name);
          return m ? { id: m.id, name, element: "" } : state.characters.find((c) => c.name === name) || null;
        },
        assetsOf, fileURL, phaseLabel: { [selectedPhase()]: phaseTitle(selectedPhase()) }, heading: actMode() ? (waveValue()?.title || addressTitle($("#stage").value)) : "", background: background(),
        onClose: () => { preview = null; box.hidden = true; box.innerHTML = ""; },
      });
      box.scrollIntoView({ behavior: "smooth", block: "end" });
    };
    // The background picker: the stage's own environment (named, as the stage changes), one chosen, or none.
    const background = () => {
      const v = $("#bgsel").value;
      return v === "none" ? null : locationURL(v || stageLocation($("#stage").value));
    };
    const ownLabel = () => { $("#bgsel option[value='']").textContent = `Stage's own (${stageLocation($("#stage").value)})`; };
    ownLabel();
    $("#stage").addEventListener("input", ownLabel);
    $("#bgsel").onchange = () => { if (preview) $("#previewbtn").click(); };

    $("#sform").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      const body = {
        stage: $("#stage").value.trim().toLowerCase(),
        phase: selectedPhase(), wave: waveValue(),
        slots: Object.fromEntries(SCENE_SLOTS.map((k) => [k, $(`[data-slot="${k}"]`).value])),
        lines: $$(".line").map((r) => ({ speaker: $("[data-speaker]", r).value, text: $("[data-text]", r).value, emoter: $("[data-emoter]", r).value, emote: $("[data-emote]", r).value })),
        comments: $("#comments").value,
        background: $("#bgsel").value,
        status: $("[name=status]:checked").value,
        was: existing ? { stage: existing.stage, phase: existing.phase } : null,
      };
      try {
        await api("/api/scenes", { method: "PUT", json: body });
        await load(true);
        toast(`Stage ${body.stage} ${phaseTitle(body.phase).toLowerCase()} saved`);
        if (!stillOn(here)) return;
        const dest = `#/scene/${encodeURIComponent(body.stage)}/${body.phase}`;
        if (location.hash === dest) route(); else location.hash = dest;
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    };
    if (existing) $("#del").onclick = async () => {
      const n = state.lines.filter((l) => l.stage === existing.stage && l.phase === existing.phase).length;
      if (!(await confirmBox({
        title: `Delete stage ${existing.stage} ${phaseTitle(existing.phase).toLowerCase()}?`,
        body: `Its slots, ${n} line${n === 1 ? "" : "s"} and comments are removed from the Sheet. This can't be undone from the vault.`,
      }))) return;
      try {
        await api(`/api/scenes/${encodeURIComponent(existing.stage)}/${existing.phase}`, { method: "DELETE" });
        await load(true); toast("Deleted"); if (stillOn(here)) location.hash = "#/scenes";
      } catch (err) { toast(err.message, true); }
    };
  }

  // ------------------------------------------------------------ unread badges
  // Chat and Sitelog tabs in the nav show how many messages / changes the OTHER
  // person made since you last had that tab open; your own never count.
  // "Seen" is a running count per tab, kept per browser and per account.
  const seenKey = (k) => `ahsvault.${k}Seen.` + (session ? session.email : "");
  const readSeen = (k) => { try { const v = localStorage.getItem(seenKey(k)); return v === null ? null : Number(v); } catch { return null; } };
  const writeSeen = (k, n) => { try { localStorage.setItem(seenKey(k), String(n)); } catch { /* private mode */ } };
  function chatSeen(total) { writeSeen("chat", total); navBadge("chat", 0); }
  function logSeen(total) { writeSeen("log", total); navBadge("log", 0); }
  function navBadge(key, n) {
    const a = $(`#nav a[data-nav="${key}"]`);
    if (!a) return;
    let b = a.querySelector(".nav-badge");
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("span"); b.className = "nav-badge"; a.append(b); }
    b.textContent = n > 99 ? "99+" : String(n);
    b.setAttribute("aria-label", `${n} unread`);
  }
  async function checkBadges() {
    if (!session || !API || document.visibilityState !== "visible") return;
    const on = (p) => location.hash.startsWith("#/" + p);
    if (!on("chat")) {
      try {
        const seen = readSeen("chat") || 0; // never opened here: everything from the other person is unread
        const r = await api(`/api/chat?after=${seen}`);
        navBadge("chat", r.messages.filter((m) => m.by !== session.email).length);
      } catch { /* quiet */ }
    }
    if (!on("log")) {
      try {
        const r = await api("/api/log?limit=200");
        const seen = readSeen("log");
        if (seen === null) { logSeen(r.total); return; } // first run here: history so far counts as seen
        // entries come newest first; entry i is change number total-1-i
        navBadge("log", r.entries.filter((e, i) => r.total - 1 - i >= seen && e.by !== session.email).length);
      } catch { /* quiet */ }
    }
  }
  setInterval(checkBadges, 45000);
  window.addEventListener("hashchange", () => setTimeout(checkBadges, 1500));
  setTimeout(checkBadges, 2500);

  // What the Storymap (storymap.js) uses from here.
  window.Vault = { positionalIcon, clipStale, clipAskHTML,
    api, load, fileURL, assetsOf, toast, confirmBox, chatSeen, logSeen,
    state: () => state,
    session: () => session,
    newScene: (stage, phase) => { pendingStage = stage; location.hash = `#/scene/new/${phase === "post" ? "post" : "pre"}`; },
  };

  route();
})();
