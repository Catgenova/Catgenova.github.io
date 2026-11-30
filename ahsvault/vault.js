// AH Vault page: characters, their art, and battle narration. Talks only to
// the Worker (config.js `api`), which reads and writes the Google Drive.
(function () {
  "use strict";

  const CFG = window.AHSVAULT_CONFIG || {};
  const API = String(CFG.api || "").replace(/\/+$/, "");
  const ELEMENTS = ["fire", "wind", "water", "dark", "light"];
  const CLASSES = ["frontline support", "frontline attack", "frontline tank", "center support", "center attack", "backline support", "backline attack"];
  const ANIMS = ["idle", "idle1", "idle2", "skill1", "skill2", "skill3", "death"];
  const ANIM_LABEL = { idle: "Idle", idle1: "Idle 1", idle2: "Idle 2", skill1: "Skill 1", skill2: "Skill 2", skill3: "Skill 3", death: "Death" };
  const SCENE_SLOTS = ["L1", "L2", "L3", "R1", "R2", "R3"];
  const PHASE_LABEL = { pre: "Pre-battle", post: "Post-battle" };
  const BLANK_LINES = 15;
  const SESSION_KEY = "ahsvault.session";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const app = $("#app");
  const dlg = $("#dlg");

  let session = readSession();
  let state = null;
  let loading = null;
  const filter = { q: "", element: "" };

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

  const placeholder = (label) => `<div class="empty"><div>
    <svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true"><circle cx="32" cy="22" r="12"/><path d="M10 58c2-13 11-20 22-20s20 7 22 20z"/></svg>
    <div>${esc(label)}</div></div></div>`;

  // Art box for a slot: the WebP preview if there is one, else the sheet
  // animated on a canvas, else "Empty".
  function artBox(slotAssets, emptyLabel) {
    const a = slotAssets || {};
    if (a.portrait) return `<div class="art checker"><img alt="" data-file="${esc(a.portrait.id)}" data-v="${esc(a.portrait.modifiedTime)}"></div>`;
    if (a.preview) return `<div class="art checker"><img alt="" data-file="${esc(a.preview.id)}" data-v="${esc(a.preview.modifiedTime)}"></div>`;
    if (a.sheet) return `<div class="art checker"><canvas data-sheet="${esc(a.sheet.id)}" data-v="${esc(a.sheet.modifiedTime)}"></canvas></div>`;
    return placeholder(emptyLabel);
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
    if (seeer) seeer.disconnect();
    seeer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { seeer.unobserve(e.target); fill(e.target); }
    }, { rootMargin: "600px 0px" });
    els.forEach((el) => seeer.observe(el));
  }

  function setNav(which) {
    $("#nav").hidden = !session;
    for (const a of $$("#nav a")) a.classList.toggle("on", a.dataset.nav === which);
    const who = $("#who");
    who.hidden = !session;
    if (session) {
      who.innerHTML = (state ? `<a href="${esc(state.links.sheet)}" target="_blank" rel="noopener">Sheet</a>
        <a href="${esc(state.links.folder)}" target="_blank" rel="noopener">Drive</a>` : "") +
        `<span>${esc(session.email)}</span><button class="link" id="signout">Sign out</button>`;
      $("#signout").onclick = () => { saveSession(null); state = null; blobs.clear(); try { google.accounts.id.disableAutoSelect(); } catch { /* not loaded */ } route(); };
    }
  }

  // ------------------------------------------------------------ routing

  window.addEventListener("hashchange", route);

  async function route() {
    if (dlg.open) dlg.close();
    if (window.Storymap) Storymap.unmount();
    if (!API || !CFG.googleClientId) return notConfigured();
    if (!session) return signIn();
    const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const [page, a, b] = hash.split("/");
    const navKey = page === "scenes" || page === "scene" ? "scenes" : page === "map" ? "map" : "characters";
    setNav(navKey);
    try {
      if (!state) app.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading the vault…</p>`;
      await load();
      setNav(navKey);
      if (!page) return charactersView();
      if (page === "new") return characterForm(null);
      if (page === "c" && a) return characterView(a);
      if (page === "scenes") return scenesView();
      if (page === "scene") return sceneEditor(a === "new" ? null : a, b);
      if (page === "map") return Storymap.mount(app, { stage: a === "stage" ? b : "" });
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
    const have = (a.portrait ? 1 : 0) + ANIMS.filter((s) => a[s] && a[s].sheet).length;
    return { have, of: 1 + ANIMS.length };
  }

  function charactersView() {
    const list = state.characters.filter((c) =>
      (!filter.element || c.element === filter.element) &&
      (!filter.q || (c.name + " " + c.sect + " " + c.class).toLowerCase().includes(filter.q.toLowerCase())));
    app.innerHTML = `
      <div class="head"><h1>Characters</h1><span class="muted">${state.characters.length}</span><span class="spacer"></span>
        <a class="btn primary" href="#/new">+ New character</a></div>
      <div class="filters">
        <input type="search" id="q" placeholder="Search name, sect, class" value="${esc(filter.q)}">
        <button data-el="" class="${filter.element ? "" : "on"}">All</button>
        ${ELEMENTS.map((e) => `<button data-el="${e}" class="${filter.element === e ? "on" : ""}"><span class="chip el-${e}">${e}</span></button>`).join("")}
      </div>
      ${list.length ? `<div class="cards">${list.map(cardHTML).join("")}</div>` :
        `<div class="panel center pad muted">${state.characters.length ? "No characters match." : "No characters yet. Create the first one."}</div>`}`;
    $("#q").oninput = (e) => { filter.q = e.target.value; const pos = e.target.selectionStart; charactersView(); const q = $("#q"); q.focus(); q.setSelectionRange(pos, pos); };
    for (const b of $$("[data-el]")) b.onclick = () => { filter.element = b.dataset.el; charactersView(); };
    hydrate();
  }

  function cardHTML(c) {
    const a = assetsOf(c.id);
    const { have, of } = completeness(c.id);
    return `<a class="card" href="#/c/${esc(c.id)}">
      ${a.idle && a.idle.sheet ? artBox({ preview: a.idle.preview, sheet: a.idle.sheet })
        : a.portrait ? artBox(a.portrait) : placeholder("No idle yet")}
      <div class="name">${esc(c.name)}</div>
      <div class="meta">${c.element ? `<span class="chip el-${esc(c.element)}">${esc(c.element)}</span>` : ""}
        ${c.stars ? `<span class="stars">${stars(c.stars)}</span>` : ""}</div>
      <div class="done">${esc(cap(c.class) || "No class")} · ${have}/${of} art</div>
      <div class="bar"><i style="width:${(have / of) * 100}%"></i></div></a>`;
  }

  function fieldsHTML(c) {
    c = c || {};
    const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? " selected" : ""}>${esc(label || v)}</option>`;
    const ta = (k, label) => `<div class="field"><label for="f-${k}">${label}</label><textarea id="f-${k}" name="${k}" rows="2">${esc(c[k])}</textarea></div>`;
    return `
      <div class="field"><label for="f-name">Name</label><input id="f-name" name="name" required maxlength="60" value="${esc(c.name)}" autocomplete="off"></div>
      <div class="grid2">
        <div class="field"><label for="f-element">Element</label><select id="f-element" name="element">${opt("", c.element, "—")}${ELEMENTS.map((e) => opt(e, c.element, cap(e))).join("")}</select></div>
        <div class="field"><label for="f-class">Class</label><select id="f-class" name="class">${opt("", c.class, "—")}${CLASSES.map((k) => opt(k, c.class, cap(k))).join("")}</select></div>
        <div class="field"><label for="f-stars">Star level</label><select id="f-stars" name="stars">${opt("", c.stars, "—")}${[1, 2, 3, 4, 5].map((n) => opt(n, c.stars, stars(n) + "  " + n)).join("")}</select></div>
        <div class="field"><label for="f-sect">Sect</label><input id="f-sect" name="sect" value="${esc(c.sect)}" autocomplete="off"></div>
      </div>
      ${ta("skill1", "Skill 1")}${ta("skill2", "Skill 2")}${ta("skill3", "Skill 3")}
      ${ta("positionalPassive", "Positional passive")}${ta("heroPassive", "Hero passive")}`;
  }

  const formData = (form) => Object.fromEntries(new FormData(form).entries());

  function characterForm(c) {
    app.innerHTML = `<div class="head"><a href="#/" class="btn">← Characters</a><h1>New character</h1></div>
      <form class="panel" id="cform" style="max-width:720px">${fieldsHTML(c)}
        <div class="row end"><a class="btn" href="#/">Cancel</a><button class="primary" type="submit">Create</button></div></form>`;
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

  function characterView(id) {
    const c = state.characters.find((x) => x.id === id);
    if (!c) { app.innerHTML = `<div class="panel center pad">No character ${esc(id)}. <a href="#/">Back</a></div>`; return; }
    const a = assetsOf(id);
    const { have, of } = completeness(id);
    const here = location.hash;
    const again = () => { if (stillOn(here)) characterView(id); };
    app.innerHTML = `
      <div class="head"><a href="#/" class="btn">← Characters</a><h1>${esc(c.name)}</h1>
        ${c.element ? `<span class="chip el-${esc(c.element)}">${esc(c.element)}</span>` : ""}
        ${c.stars ? `<span class="stars">${stars(c.stars)}</span>` : ""}
        <span class="spacer"></span><span class="muted small">${esc(c.id)} · ${have}/${of} art</span></div>
      <div class="charpage">
        <div>
          <form class="panel" id="cform">${fieldsHTML(c)}
            <div class="row end"><span class="muted small" id="saved"></span><button class="primary" type="submit">Save</button></div></form>
        </div>
        <div>
          <h2>Art</h2>
          <div class="slots">
          <div class="slot">
            <div class="title"><b>Portrait</b></div>
            ${artBox(a.portrait && { portrait: a.portrait.portrait }, "Empty")}
            <div class="info">${a.portrait ? esc(a.portrait.portrait.name) : "PNG, JPEG or WebP"}</div>
            <div class="acts">
              <button data-portrait>${a.portrait ? "Replace" : "Upload"}</button>
              ${a.portrait ? `<a class="btn" target="_blank" rel="noopener" href="https://drive.google.com/file/d/${esc(a.portrait.portrait.id)}/view">Drive</a>
                <button class="danger" data-remove="portrait">Remove</button>` : ""}
            </div>
            <input type="file" id="portraitfile" accept="image/png,image/jpeg,image/webp" hidden>
          </div>
          ${ANIMS.map((s) => animSlotHTML(s, a[s])).join("")}</div>
        </div>
      </div>`;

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
    const pf = $("#portraitfile");
    $("[data-portrait]").onclick = () => pf.click();
    pf.onchange = async () => {
      const f = pf.files[0]; if (!f) return;
      const fd = new FormData(); fd.append("image", f, f.name);
      const btn = $("[data-portrait]"); btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> Uploading`;
      try { await api(`/api/assets/${id}/portrait`, { method: "POST", body: fd }); await load(true); toast("Portrait saved"); }
      catch (err) { toast(err.message, true); }
      again();
    };
    for (const b of $$("[data-upload]")) b.onclick = () => uploadDialog(c, b.dataset.upload);
    for (const b of $$("[data-remove]")) b.onclick = async () => {
      const slot = b.dataset.remove;
      if (!confirm(`Remove ${c.name}'s ${slot === "portrait" ? "portrait" : ANIM_LABEL[slot]}? The files go to the Drive trash.`)) return;
      b.disabled = true;
      try { await api(`/api/assets/${id}/${slot}`, { method: "DELETE" }); await load(true); toast("Removed"); }
      catch (err) { toast(err.message, true); }
      again();
    };
    hydrate();
  }

  function animSlotHTML(slot, a) {
    const m = a && a.sheet && a.sheet.meta;
    return `<div class="slot">
      <div class="title"><b>${ANIM_LABEL[slot]}</b>${m ? `<span class="chip">${m.loop ? "loop" : "once"}</span>` : ""}</div>
      ${artBox(a && a.sheet ? { preview: a.preview, sheet: a.sheet } : null, "Empty")}
      <div class="info">${m ? `${m.frames} frames · ${m.fps} fps · ${m.frameWidth}×${m.frameHeight}` : "No spritesheet yet"}</div>
      <div class="acts">
        <button data-upload="${slot}">${m ? "Replace" : "Upload"}</button>
        ${m ? `<a class="btn" target="_blank" rel="noopener" href="https://drive.google.com/file/d/${esc(a.sheet.id)}/view">Drive</a>
          <button class="danger" data-remove="${slot}">Remove</button>` : ""}
      </div></div>`;
  }

  // ------------------------------------------------------------ spritesheet upload

  function uploadDialog(c, slot) {
    const here = location.hash;
    const defaultLoop = slot.startsWith("idle");
    dlg.innerHTML = `<div class="dlg-body">
      <div class="row"><h2 style="margin:0">${esc(c.name)} · ${ANIM_LABEL[slot]}</h2><span class="spacer"></span><button class="link" data-close>✕</button></div>
      <p class="muted small" style="margin:.2rem 0 .8rem">Saved to Drive as <code>${esc(c.id)}_…_${slot}.png</code> with a <code>.json</code> for Unity and a WebP preview.</p>
      <div class="drop" id="drop"><b>Drop a spritesheet here</b><br><span class="small">or click to choose · PNG preferred</span>
        <input type="file" id="sfile" accept="image/png,image/webp,image/gif,image/jpeg" hidden></div>
      <div id="work" hidden>
        <div class="sheetview checker"><canvas id="sheetcv"></canvas></div>
        <div class="uprow">
          <div>
            <div class="nums">
              <div><label for="cols">Frames across</label><input type="number" id="cols" min="1" max="512"></div>
              <div><label for="rows">Rows</label><input type="number" id="rows" min="1" max="512" value="1"></div>
              <div><label for="fps">Frames / sec</label><input type="number" id="fps" min="1" max="60" value="12"></div>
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
      const fps = Math.max(1, Math.min(60, parseInt($("#fps").value, 10) || 12));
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
        if (preview) fd.append("preview", preview, slot + ".webp");
        say("Saving to Drive");
        await api(`/api/assets/${c.id}/${slot}`, { method: "POST", body: fd });
        await load(true);
        toast(`${ANIM_LABEL[slot]} saved${preview ? "" : " (this browser can't make WebP; the site animates the PNG instead)"}`);
        if (stillOn(here)) { dlg.close(); characterView(c.id); }
      } catch (e) {
        toast(e.message, true);
        btn.disabled = false; btn.textContent = "Save to Drive";
      }
    };
  }

  // ------------------------------------------------------------ narration

  function stageKey(s) { return String(s).split("-").map((p) => String(Number(p) || 0).padStart(4, "0")).join("-"); }

  function scenesView() {
    const stages = [...new Set(state.scenes.map((s) => s.stage))].sort((a, b) => (stageKey(a) < stageKey(b) ? -1 : 1));
    const find = (stage, phase) => state.scenes.find((s) => s.stage === stage && s.phase === phase);
    const count = (stage, phase) => state.lines.filter((l) => l.stage === stage && l.phase === phase).length;
    const cellHTML = (stage, phase) => {
      const s = find(stage, phase);
      return s ? `<a class="btn" href="#/scene/${encodeURIComponent(stage)}/${phase}">Edit · ${count(stage, phase)} line${count(stage, phase) === 1 ? "" : "s"}</a>`
        : `<a class="btn" href="#/scene/new/${phase}" data-newstage="${esc(stage)}" data-phase="${phase}">+ Add</a>`;
    };
    app.innerHTML = `
      <div class="head"><h1>Battle narration</h1><span class="spacer"></span>
        <a class="btn" href="${esc(state.links.sheet)}" target="_blank" rel="noopener">Open Sheet</a>
        <a class="btn" href="#/map">Storymap</a>
        <a class="btn primary" href="#/scene/new">+ New scene</a></div>
      ${stages.length ? `<div class="panel tablewrap"><table>
        <thead><tr><th>Stage</th><th>Pre-battle</th><th>Post-battle</th><th>Cast</th></tr></thead>
        <tbody>${stages.map((st) => {
          const cast = [...new Set(state.scenes.filter((s) => s.stage === st).flatMap((s) => Object.values(s.slots)).filter(Boolean))];
          return `<tr><td><b>${esc(st)}</b></td><td>${cellHTML(st, "pre")}</td><td>${cellHTML(st, "post")}</td><td class="small muted">${esc(cast.join(", "))}</td></tr>`;
        }).join("")}</tbody></table></div>` :
        `<div class="panel center pad muted">No scenes yet. Each stage can have a pre-battle and a post-battle scene; neither is required.</div>`}`;
    for (const a of $$("[data-newstage]")) a.onclick = (e) => { e.preventDefault(); pendingStage = a.dataset.newstage; location.hash = `#/scene/new/${a.dataset.phase}`; };
  }

  let pendingStage = "";

  function sceneEditor(stage, phase) {
    const here = location.hash;
    const existing = stage ? state.scenes.find((s) => s.stage === stage && s.phase === phase) : null;
    if (stage && !existing) { location.hash = "#/scenes"; return; }
    const sc = existing || { stage: pendingStage, phase: phase === "post" ? "post" : "pre", slots: {}, comments: "" };
    pendingStage = "";
    const lines = existing ? state.lines.filter((l) => l.stage === stage && l.phase === phase).sort((a, b) => a.n - b.n) : [];
    const rows = Math.max(BLANK_LINES, lines.length);
    const names = state.characters.map((c) => c.name).sort((a, b) => a.localeCompare(b));
    const nameOpts = (cur) => `<option value="">—</option>` + [...new Set([...names, ...(cur && !names.includes(cur) ? [cur] : [])])]
      .map((n) => `<option${n === cur ? " selected" : ""}>${esc(n)}</option>`).join("");
    const slotRow = (k) => `<div class="slotpick"><b>${k}</b><select data-slot="${k}">${nameOpts(sc.slots[k])}</select></div>`;
    const lineRow = (i, l) => `<div class="line"><span class="n">${i + 1}</span>
      <select data-speaker aria-label="Line ${i + 1} character" data-cur="${esc(l && l.speaker)}"></select>
      <input data-text aria-label="Line ${i + 1} dialogue" placeholder="Dialogue" value="${esc(l && l.text)}" maxlength="2000"></div>`;

    app.innerHTML = `
      <div class="head"><a href="#/scenes" class="btn">← Narration</a><h1>${existing ? `Stage ${esc(sc.stage)} · ${PHASE_LABEL[sc.phase]}` : "New scene"}</h1>
        ${existing ? `<span class="spacer"></span><a class="btn" href="#/map/stage/${encodeURIComponent(sc.stage)}">On Storymap</a>` : ""}</div>
      <form class="panel" id="sform" style="max-width:860px">
        <div class="row" style="align-items:flex-end">
          <div class="field" style="width:140px"><label for="stage">Stage</label><input id="stage" required placeholder="1-1" pattern="\\d{1,3}-\\d{1,3}" value="${esc(sc.stage)}" autocomplete="off"></div>
          <div class="field"><label>When</label><div class="seg">
            <label><input type="radio" name="phase" value="pre" ${sc.phase === "pre" ? "checked" : ""}>Pre-battle</label>
            <label><input type="radio" name="phase" value="post" ${sc.phase === "post" ? "checked" : ""}>Post-battle</label></div></div>
        </div>
        <h2 class="section">Dialogue slots</h2>
        <div class="formation">
          <div><h3>Left</h3>${["L1", "L2", "L3"].map(slotRow).join("")}</div>
          <div><h3>Right</h3>${["R1", "R2", "R3"].map(slotRow).join("")}</div>
        </div>
        <h2 class="section">Lines</h2>
        <div class="lines" id="lines">${Array.from({ length: rows }, (_, i) => lineRow(i, lines[i])).join("")}</div>
        <div class="row" style="margin-top:.5rem"><button type="button" id="addline">+ Line</button></div>
        <h2 class="section">Comments</h2>
        <textarea id="comments" rows="3" placeholder="Notes for this scene">${esc(sc.comments)}</textarea>
        <div class="row end" style="margin-top:1rem">
          ${existing ? `<button type="button" class="danger" id="del">Delete scene</button><span class="spacer"></span>` : ""}
          <a class="btn" href="#/scenes">Cancel</a><button class="primary" type="submit">Save to Sheet</button></div>
      </form>`;

    // A line's speaker is one of the characters placed in the slots.
    const speakers = () => {
      const cast = SCENE_SLOTS.map((k) => [k, $(`[data-slot="${k}"]`).value]).filter(([, v]) => v);
      for (const sel of $$("[data-speaker]")) {
        const cur = sel.value || sel.dataset.cur || "";
        const seen = new Set();
        let html = `<option value="">—</option>`;
        for (const [k, v] of cast) {
          if (seen.has(v)) continue; seen.add(v);
          html += `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(v)} (${k})</option>`;
        }
        if (cur && !seen.has(cur)) html += `<option value="${esc(cur)}" selected>${esc(cur)} (not in slots)</option>`;
        sel.innerHTML = html;
        sel.dataset.cur = "";
      }
    };
    speakers();
    for (const s of $$("[data-slot]")) s.onchange = speakers;
    $("#addline").onclick = () => {
      const n = $$(".line").length;
      $("#lines").insertAdjacentHTML("beforeend", lineRow(n, null));
      speakers();
      $$(".line input").pop().focus();
    };
    if (!existing && !sc.stage) $("#stage").focus();

    $("#sform").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      const body = {
        stage: $("#stage").value.trim(),
        phase: $("[name=phase]:checked").value,
        slots: Object.fromEntries(SCENE_SLOTS.map((k) => [k, $(`[data-slot="${k}"]`).value])),
        lines: $$(".line").map((r) => ({ speaker: $("[data-speaker]", r).value, text: $("[data-text]", r).value })),
        comments: $("#comments").value,
        was: existing ? { stage: existing.stage, phase: existing.phase } : null,
      };
      try {
        await api("/api/scenes", { method: "PUT", json: body });
        await load(true);
        toast(`Stage ${body.stage} ${PHASE_LABEL[body.phase].toLowerCase()} saved`);
        if (!stillOn(here)) return;
        const dest = `#/scene/${encodeURIComponent(body.stage)}/${body.phase}`;
        if (location.hash === dest) route(); else location.hash = dest;
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    };
    if (existing) $("#del").onclick = async () => {
      if (!confirm(`Delete stage ${existing.stage} ${PHASE_LABEL[existing.phase].toLowerCase()} and its lines from the Sheet?`)) return;
      try {
        await api(`/api/scenes/${encodeURIComponent(existing.stage)}/${existing.phase}`, { method: "DELETE" });
        await load(true); toast("Deleted"); if (stillOn(here)) location.hash = "#/scenes";
      } catch (err) { toast(err.message, true); }
    };
  }

  // What the Storymap (storymap.js) uses from here.
  window.Vault = {
    api, load, fileURL, assetsOf, toast,
    state: () => state,
    session: () => session,
    newScene: (stage, phase) => { pendingStage = stage; location.hash = `#/scene/new/${phase === "post" ? "post" : "pre"}`; },
  };

  route();
})();
