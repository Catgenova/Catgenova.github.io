// AH Vault Storymap: the narrative mind map.
//
// Stage cards and character bubbles come straight from Narration (Scenes and
// Lines in the Sheet) and are drawn solid. Everything people add on top
// (arrows, sticky notes, sketch shapes, pen strokes, text, areas, comment
// pins and threads) lives in storymap.json in Drive via the Worker. Sketch
// items are drawn at 50% opacity.
//
// The page talks to the rest of the vault through window.Vault (vault.js).
(function () {
  "use strict";

  // ---------------------------------------------------------------- constants
  const CARD_W = 240, CARD_H = 92;            // stage card
  const BR = 21, BSP = 56, BROW = 4;          // character bubbles: radius, spacing, per row
  const BGAP = 16, BROWH = 68;                // gap under the card, row height
  const GX = 360, GY = 320;                   // auto layout: stage n → column, chapter → row
  const MIN_S = 0.12, MAX_S = 3;
  const COLORS = ["ink", "red", "orange", "yellow", "green", "blue", "purple"];
  const NOTE_COLORS = ["yellow", "pink", "blue", "green", "purple"];
  const SHAPES = new Set(["rect", "ellipse", "diamond"]);
  const SKETCH = new Set(["rect", "ellipse", "diamond", "pen", "text", "area"]);
  const SLOTS = ["L1", "L2", "L3", "R1", "R2", "R3"];
  const GROUPS = { LALL: "Left side", RALL: "Right side", ALL: "Everyone" }; // a line said by a group, not a character
  const who = (l) => GROUPS[l.speaker] || l.speaker || "—";

  const ICON = {
    select: '<path d="M5 3l14 8-6 1.5L10 19z"/>',
    hand: '<path d="M8 12V5.5a1.5 1.5 0 013 0V11m0-1V4.5a1.5 1.5 0 013 0V11m0-.5V6a1.5 1.5 0 013 0v7c0 4-2.5 7-6.5 7S5 17.5 4 15l-1.5-3.5a1.4 1.4 0 012.5-1.3L7 13"/>',
    arrow: '<path d="M4 20L20 4M20 4h-8M20 4v8"/>',
    rect: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/>',
    ellipse: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
    diamond: '<path d="M12 3l9 9-9 9-9-9z"/>',
    pen: '<path d="M4 20c3-1 4-4 7-7l6-6 3 3-6 6c-3 3-6 4-7 7zM15 7l3 3"/>',
    text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
    note: '<path d="M5 4h14v10l-5 6H5zM14 20v-6h5"/>',
    area: '<path d="M3 8V4h4M17 4h4v4M21 16v4h-4M7 20H3v-4" /><path d="M8 9h8" />',
    comment: '<path d="M4 5h16v11H9l-5 4z"/>',
  };
  const TOOLS = [
    ["select", "v", "Select & move"], ["hand", "h", "Pan"], ["arrow", "a", "Arrow"],
    ["rect", "r", "Rectangle (sketch)"], ["ellipse", "o", "Ellipse (sketch)"], ["diamond", "d", "Diamond (sketch)"],
    ["pen", "p", "Pen (sketch)"], ["text", "t", "Text (sketch)"], ["area", "f", "Area (sketch)"],
    ["note", "n", "Sticky note"], ["comment", "c", "Comment"],
  ];

  // ---------------------------------------------------------------- state
  let V = null;                    // window.Vault
  let root = null, vp, world, svgBack, svgEdges, layer, svgOver, panelEl, statusEl, miniEl, miniCtx, zoomEl;
  let server = { items: {}, comments: {} };
  const local = new Map();         // edited, not yet saved
  const live = new Map();          // mid-drag
  const localComments = new Map();
  let view = { x: 80, y: 80, s: 1 };
  let tool = "select", sketchColor = "blue", noteColor = "yellow";
  let sel = new Set(), hoverId = "", focusChar = "", showThreads = false, showHelp = false;
  let drag = null, editing = null;
  let undoStack = [], redoStack = [];
  let saveTimer = 0, inflight = false, saveAgain = false, saveFailures = 0, pollTimer = 0, pollCount = 0;
  let G = null, raf = 0, panelDirty = true;
  const measured = new Map();
  const nodeEls = new Map();
  const pointers = new Map();
  let pinch = null, spaceDown = false;
  let cleanups = [];

  // ---------------------------------------------------------------- helpers
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const slug = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 40) || "x";
  const rid = (p) => p + ":" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const stageKey = (stage) => {
  if (/^a[1-9]\d*(?:\.[1-9]\d*){3}$/.test(stage))
    return "2-" + stage.slice(1).split(".").map(n => n.length.toString().padStart(10,"0")+n).join("-");
    // Campaign stages (1-1) first, then character stories (c1-1: hero c001's first) by prefix, hero and chapter.
    const m = String(stage).match(/^([a-z]*)(\d+)-(\d+)$/i);
    if (!m) return "9" + String(stage);
    return (m[1] ? "1" + m[1].toLowerCase() : "0") + "-" + [m[2],m[3]].map(n=>n.length.toString().padStart(10,"0")+n).join("-");
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const short = (email) => String(email || "").split("@")[0];
  function on(target, ev, fn, opts) { target.addEventListener(ev, fn, opts); cleanups.push(() => target.removeEventListener(ev, fn, opts)); }
  function ago(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    return new Date(iso).toLocaleDateString();
  }

  function getItem(id) {
    if (live.has(id)) return live.get(id);
    if (local.has(id)) return local.get(id);
    return server.items[id] || null;
  }
  function allItems() {
    const ids = new Set([...Object.keys(server.items), ...local.keys(), ...live.keys()]);
    const out = [];
    for (const id of ids) { const it = getItem(id); if (it && !it.del) out.push(it); }
    return out;
  }
  function allComments() {
    const m = new Map(Object.entries(server.comments || {}));
    for (const [k, v] of localComments) m.set(k, v);
    return [...m.values()].filter((c) => !c.del).sort((a, b) => (a.at < b.at ? -1 : 1));
  }
  const threadOf = (target) => allComments().filter((c) => c.target === target);
  function commentCounts() {
    const m = new Map();
    for (const c of allComments()) m.set(c.target, (m.get(c.target) || 0) + 1);
    return m;
  }

  // ---------------------------------------------------------------- graph
  // Everything drawable, with world-space boxes: derived stage cards and
  // bubbles first, then the board's own items, then arrows.
  function build() {
    const st = V.state();
    const byName = new Map(st.characters.map((c) => [c.name, c]));
    const stages = new Map();
    for (const sc of st.scenes) {
      if (!stages.has(sc.stage)) stages.set(sc.stage, { stage: sc.stage, scenes: {}, cast: new Map(), lines: { pre: [], post: [] } });
      stages.get(sc.stage).scenes[sc.phase] = sc;
      stages.get(sc.stage).lines[sc.phase] = [];
    }
    for (const l of st.lines) { const s = stages.get(l.stage); if (s && s.lines[l.phase]) s.lines[l.phase].push(l); }
    for (const s of stages.values()) {
      const add = (name) => {
        name = String(name || "").trim();
        if (!name) return;
        const c = byName.get(name);
        const key = c ? c.id : "n-" + slug(name);
        if (!s.cast.has(key)) s.cast.set(key, { key, name, char: c || null });
      };
      for (const ph of Object.keys(s.lines)) if (s.scenes[ph]) for (const k of SLOTS) add(s.scenes[ph].slots[k]);
      for (const ph of Object.keys(s.lines)) { s.lines[ph].sort((a, b) => a.n - b.n); for (const l of s.lines[ph]) if (!GROUPS[l.speaker]) add(l.speaker); }
    }

    const nodes = new Map();
    const list = [...stages.values()].sort((a, b) => (stageKey(a.stage) < stageKey(b.stage) ? -1 : 1));
    let odd = 0;
    const rows = new Map();
    for (const s of list) {
      const id = "stage:" + s.stage;
      const it = getItem(id);
      const story = s.stage.startsWith("a") && s.stage.includes(".");
      const row = s.stage.split(".").slice(0,2).join(".");
      if (story && !rows.has(row)) rows.set(row,{y:-(rows.size+2)*GY,count:0});
      const column = story ? rows.get(row).count++ : 0;
      let x, y;
      if (it && !it.del && Number.isFinite(it.x)) { x = it.x; y = it.y; }
      else {
        const m = s.stage.match(/^(\d+)-(\d+)$/);
        if (m) { x = (Number(m[2]) - 1) * GX; y = (Number(m[1]) - 1) * GY; }
        else if (story) { x=column*GX; y=rows.get(row).y; }
        else { x = odd++ * GX; y = -GY; }
      }
      const n = { id, kind: "stage", x, y, w: CARD_W, h: CARD_H, shape: "rect", anchor: true, movable: true, s };
      const cast = [...s.cast.values()];
      n.bubbles = cast.map((c, i) => {
        const row = Math.floor(i / BROW), inRow = Math.min(BROW, cast.length - row * BROW), col = i % BROW;
        const cx = x + CARD_W / 2 + (col - (inRow - 1) / 2) * BSP;
        const cy = y + CARD_H + BGAP + BR + row * BROWH;
        const b = { id: `char:${s.stage}:${c.key}`, kind: "char", x: cx - BR, y: cy - BR, w: 2 * BR, h: 2 * BR, cx, cy,
          shape: "circle", anchor: true, c, stage: s.stage, parent: id };
        nodes.set(b.id, b);
        return b;
      });
      n.fullH = CARD_H + (cast.length ? BGAP + Math.ceil(cast.length / BROW) * BROWH - 10 : 0);
      nodes.set(id, n);
    }

    for (const it of allItems()) {
      if (it.type === "stage" || it.type === "edge") continue;
      const n = { id: it.id, kind: it.type, it, x: it.x, y: it.y, w: it.w || 0, h: it.h || 0, sketch: SKETCH.has(it.type), movable: true };
      if (it.type === "note") { n.shape = "rect"; n.anchor = true; n.resizable = true; }
      else if (SHAPES.has(it.type)) { n.shape = it.type; n.anchor = true; n.resizable = true; }
      else if (it.type === "text") { n.w = it.w || 220; n.h = measured.get(it.id) || 30; n.shape = "rect"; n.anchor = true; n.resizable = true; }
      else if (it.type === "pin") { n.x = it.x - 15; n.y = it.y - 15; n.w = n.h = 30; n.shape = "circle"; n.anchor = true; }
      else if (it.type === "area") { n.resizable = true; }
      else if (it.type !== "pen") continue;
      nodes.set(it.id, n);
    }
    for (const n of nodes.values()) if (n.cx === undefined) { n.cx = n.x + n.w / 2; n.cy = n.y + n.h / 2; }

    const edges = [];
    for (const it of allItems()) {
      if (it.type !== "edge") continue;
      const A = end(it.from, nodes), B = end(it.to, nodes);
      if (!A || !B) continue;
      const sketch = !A.node || !B.node || A.node.sketch || B.node.sketch;
      edges.push({ id: it.id, it, A, B, sketch, g: geom(it, A, B) });
    }
    G = { nodes, edges, stages: list };
    return G;
  }

  function end(ref, nodes) {
    if (!ref) return null;
    if (ref.node) { const n = nodes.get(ref.node); return n && n.anchor ? { node: n } : null; }
    if (Number.isFinite(ref.x)) return { x: ref.x, y: ref.y };
    return null;
  }

  function clip(n, t) {
    const dx = t.x - n.cx, dy = t.y - n.cy;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { x: n.cx, y: n.cy };
    const pad = 5, a = n.w / 2 + pad, b = n.h / 2 + pad;
    let k;
    if (n.shape === "circle") k = a / Math.hypot(dx, dy);
    else if (n.shape === "ellipse") k = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
    else if (n.shape === "diamond") k = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
    else k = Math.min(a / Math.max(Math.abs(dx), 1e-9), b / Math.max(Math.abs(dy), 1e-9));
    k = Math.min(k, 1);
    return { x: n.cx + dx * k, y: n.cy + dy * k };
  }

  function geom(it, A, B) {
    const a = A.node ? { x: A.node.cx, y: A.node.cy } : A, b = B.node ? { x: B.node.cx, y: B.node.cy } : B;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, bend = it.bend || 0;
    const c = { x: (a.x + b.x) / 2 + nx * bend * 2, y: (a.y + b.y) / 2 + ny * bend * 2 };
    const p0 = A.node ? clip(A.node, c) : a, p1 = B.node ? clip(B.node, c) : b;
    const mid = { x: 0.25 * p0.x + 0.5 * c.x + 0.25 * p1.x, y: 0.25 * p0.y + 0.5 * c.y + 0.25 * p1.y };
    return { p0, c, p1, mid, nx, ny, a, b };
  }

  function head(tip, from, size = 11) {
    let dx = tip.x - from.x, dy = tip.y - from.y;
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const bx = tip.x - dx * size, by = tip.y - dy * size, w = size * 0.55;
    return `M${tip.x},${tip.y}L${bx - dy * w},${by + dx * w}L${bx + dy * w},${by - dx * w}Z`;
  }

  // Relations for "focus character": its bubbles, their stages, and arrows touching them.
  function focusSet() {
    if (!focusChar) return null;
    const bubbles = new Set(), stages = new Set();
    for (const n of G.nodes.values()) if (n.kind === "char" && n.c.key === focusChar) { bubbles.add(n.id); stages.add(n.parent); }
    const keep = new Set([...bubbles, ...stages]);
    for (const e of G.edges) {
      const a = e.A.node && e.A.node.id, b = e.B.node && e.B.node.id;
      if (bubbles.has(a) || bubbles.has(b) || (stages.has(a) && stages.has(b))) {
        keep.add(e.id);
        for (const x of [e.A.node, e.B.node]) if (x) { keep.add(x.id); if (x.parent) keep.add(x.parent); }
      }
    }
    return keep;
  }

  // ---------------------------------------------------------------- mount
  function mount(container, opts = {}) {
    unmount();
    V = window.Vault;
    root = container;
    document.body.classList.add("sm-on");
    root.innerHTML = `
      <div class="sm">
        <div class="sm-bar">
          <b class="sm-title">Storymap</b>
          <input class="sm-search" id="smSearch" type="search" placeholder="Find a stage or character" list="smFind" autocomplete="off">
          <datalist id="smFind"></datalist>
          <select id="smFocus" title="Focus on one character's arc"><option value="">Focus: everyone</option></select>
          <button id="smThreads" title="All comments">💬 <span id="smThreadCount">0</span></button>
          <span class="sm-status" id="smStatus">Loading…</span>
          <span class="spacer"></span>
          <button id="smUndo" title="Undo (Ctrl+Z)">↶</button><button id="smRedo" title="Redo (Ctrl+Shift+Z)">↷</button>
          <button id="smHelpBtn" title="Shortcuts (?)">?</button>
        </div>
        <div class="sm-body">
          <div class="sm-tools" id="smTools">
            ${TOOLS.map(([id, key, label]) => `<button data-tool="${id}" title="${label} (${key.toUpperCase()})" aria-label="${label}">
              <svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg></button>`).join("")}
            <div class="sm-swatches" id="smSwatches"></div>
          </div>
          <div class="sm-vp" id="smVp" tabindex="0">
            <div class="sm-world" id="smWorld">
              <svg class="sm-svg" id="smBack"></svg>
              <svg class="sm-svg" id="smEdges"></svg>
              <div class="sm-layer" id="smLayer"></div>
              <svg class="sm-svg sm-over" id="smOver"></svg>
            </div>
            <div class="sm-empty" id="smEmpty" hidden>
              <b>No stages yet</b><span>Write a scene in Narration and its stage appears here, with bubbles for its cast.</span>
              <a class="btn" href="#/scene/new">+ New scene</a>
            </div>
            <div class="sm-zoom">
              <button data-zoom="out" title="Zoom out (-)">−</button><button data-zoom="reset" id="smZoom" title="Reset to 100%">100%</button>
              <button data-zoom="in" title="Zoom in (+)">+</button><button data-zoom="fit" title="Fit everything (Shift+1)">Fit</button>
            </div>
            <canvas class="sm-mini" id="smMini" width="200" height="130" title="Minimap: click to jump"></canvas>
            <div class="sm-help" id="smHelp" hidden></div>
          </div>
          <aside class="sm-panel" id="smPanel" hidden></aside>
        </div>
      </div>`;
    vp = root.querySelector("#smVp"); world = root.querySelector("#smWorld");
    svgBack = root.querySelector("#smBack"); svgEdges = root.querySelector("#smEdges");
    layer = root.querySelector("#smLayer"); svgOver = root.querySelector("#smOver");
    panelEl = root.querySelector("#smPanel"); statusEl = root.querySelector("#smStatus");
    miniEl = root.querySelector("#smMini"); miniCtx = miniEl.getContext("2d"); zoomEl = root.querySelector("#smZoom");
    for (const svg of [svgBack, svgEdges, svgOver]) {
      svg.setAttribute("width", "200000"); svg.setAttribute("height", "200000");
      svg.setAttribute("viewBox", "-100000 -100000 200000 200000");
    }
    nodeEls.clear(); measured.clear(); sel = new Set(); drag = null; editing = null; live.clear();
    sizeRoot();
    wire();
    renderTools();
    status("Loading…");
    load().then(() => {
      if (!root) return;
      const want = opts.stage ? "stage:" + opts.stage : "";
      build();
      if (want && G.nodes.has(want)) { sel = new Set([want]); centerOn(G.nodes.get(want), 1); }
      else fit();
      panelDirty = true;
      render();
    });
    pollTimer = setInterval(poll, 12000);
  }

  function unmount() {
    if (!root) return;
    flush();
    clearInterval(pollTimer);
    for (const f of cleanups) f();
    cleanups = [];
    document.body.classList.remove("sm-on");
    root = null;
  }

  function sizeRoot() {
    const sm = root.querySelector(".sm");
    sm.style.height = Math.max(420, window.innerHeight - sm.getBoundingClientRect().top) + "px";
  }

  async function load() {
    try {
      const res = await V.api("/api/storymap");
      server = res.doc || { items: {}, comments: {} };
      status(local.size ? "Unsaved" : "Saved");
    } catch (e) {
      status("Couldn't load");
      V.toast(e.message, true);
    }
  }

  async function poll() {
    if (!root || inflight || drag || editing || document.visibilityState !== "visible") return;
    pollCount++;
    try {
      if (pollCount % 3 === 0) await V.load(true); // other person's Narration edits
      const res = await V.api("/api/storymap");
      if (!root || drag) return;
      server = res.doc;
      panelDirty = true;
      render();
    } catch { /* try again next time */ }
  }

  // ---------------------------------------------------------------- saving & undo
  function status(t) { if (statusEl) { statusEl.textContent = t; statusEl.dataset.s = t; } }

  function setLocal(it) { local.set(it.id, it); }

  // Apply a batch of changed items as one undoable step.
  function commit(items, record = true) {
    if (!items.length) return;
    const step = [];
    for (const it of items) {
      const before = (local.get(it.id) || server.items[it.id]) || null;
      step.push({ id: it.id, before: before && !before.del ? before : null, after: it });
      setLocal(it);
    }
    if (record) { undoStack.push(step); if (undoStack.length > 200) undoStack.shift(); redoStack = []; }
    panelDirty = true;
    scheduleSave();
    render();
  }

  function undo() {
    const step = undoStack.pop();
    if (!step) return;
    for (const { id, before, after } of step) setLocal(before ? { ...before } : { ...after, id, del: true });
    redoStack.push(step);
    finishHistory();
  }
  function redo() {
    const step = redoStack.pop();
    if (!step) return;
    for (const { after } of step) setLocal({ ...after });
    undoStack.push(step);
    finishHistory();
  }
  function finishHistory() {
    for (const id of [...sel]) { const it = getItem(id); if (it && it.del) sel.delete(id); }
    panelDirty = true; scheduleSave(); render();
  }

  function scheduleSave() {
    status("Unsaved");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 700);
  }

  async function flush() {
    clearTimeout(saveTimer);
    if (!V) return;
    if (inflight) { saveAgain = true; return; }
    if (!local.size && !localComments.size) return;
    const items = [...local.values()], comments = [...localComments.values()];
    inflight = true;
    if (root) status("Saving…");
    try {
      const res = await V.api("/api/storymap", { method: "POST", json: { items, comments } });
      server = res.doc;
      for (const it of items) if (local.get(it.id) === it) local.delete(it.id);
      for (const c of comments) if (localComments.get(c.id) === c) localComments.delete(c.id);
      saveFailures = 0;
      if (root) status(local.size || localComments.size ? "Unsaved" : "Saved");
    } catch (e) {
      saveFailures++;
      if (root) status("Not saved, retrying…");
      if (saveFailures === 1) V.toast("Storymap not saved: " + e.message, true);
      saveAgain = true;
    }
    inflight = false;
    if (saveAgain) { saveAgain = false; clearTimeout(saveTimer); saveTimer = setTimeout(flush, saveFailures ? Math.min(30000, 3000 * saveFailures) : 300); }
    if (root) { panelDirty = true; render(); }
  }

  // ---------------------------------------------------------------- view
  function applyView() {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
    const g = 24 * view.s;
    vp.style.backgroundSize = `${g}px ${g}px`;
    vp.style.backgroundPosition = `${view.x}px ${view.y}px`;
    root.querySelector(".sm").style.setProperty("--zs", String(view.s));
    zoomEl.textContent = Math.round(view.s * 100) + "%";
  }
  function toWorld(e) {
    const r = vp.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.x) / view.s, y: (e.clientY - r.top - view.y) / view.s, sx: e.clientX - r.left, sy: e.clientY - r.top };
  }
  function zoomAt(sx, sy, s) {
    s = clamp(s, MIN_S, MAX_S);
    const wx = (sx - view.x) / view.s, wy = (sy - view.y) / view.s;
    view = { s, x: sx - wx * s, y: sy - wy * s };
    render();
  }
  function zoomBy(f) { const r = vp.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, view.s * f); }
  function bounds(ids) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of G.nodes.values()) {
      if (ids && !ids.has(n.id)) continue;
      const h = n.kind === "stage" ? n.fullH : n.h;
      x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + h);
    }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }
  function fit(ids) {
    build();
    const b = bounds(ids);
    const r = vp.getBoundingClientRect();
    if (!b) { view = { x: r.width / 2 - CARD_W / 2, y: 80, s: 1 }; render(); return; }
    const pad = 60, w = b.x1 - b.x0, h = b.y1 - b.y0;
    const s = clamp(Math.min((r.width - pad * 2) / Math.max(w, 1), (r.height - pad * 2) / Math.max(h, 1)), MIN_S, 1.2);
    view = { s, x: (r.width - w * s) / 2 - b.x0 * s, y: (r.height - h * s) / 2 - b.y0 * s };
    render();
  }
  function centerOn(n, s) {
    const r = vp.getBoundingClientRect();
    s = s || view.s;
    view = { s, x: r.width / 2 - n.cx * s, y: r.height / 2 - n.cy * s };
    render();
  }

  // ---------------------------------------------------------------- render
  function render() {
    if (!root || raf) return;
    raf = requestAnimationFrame(() => { raf = 0; if (root) draw(); });
  }

  function draw() {
    build();
    applyView();
    const fs = focusSet();
    const dim = (id) => (fs && !fs.has(id) ? " sm-dim" : "");
    const counts = commentCounts();
    root.querySelector("#smEmpty").hidden = G.stages.length > 0 || allItems().length > 0;

    // Back layer: areas, shapes, pen strokes.
    let back = "";
    const items = allItems();
    for (const it of items.filter((i) => i.type === "area")) {
      back += `<g class="sm-area sm-sketch${sel.has(it.id) ? " is-sel" : ""}${dim(it.id)}" data-id="${it.id}" style="--c:var(--sm-${esc(it.color || "purple")})">
        <rect class="fill" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="22"/>
        <rect class="border" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="22"/></g>`;
    }
    for (const it of items) {
      if (SHAPES.has(it.type)) {
        const c = `style="--c:var(--sm-${esc(it.color || "blue")})"`;
        const cls = `sm-shape sm-sketch${sel.has(it.id) ? " is-sel" : ""}${dim(it.id)}`;
        let el;
        if (it.type === "rect") el = `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="10"/>`;
        else if (it.type === "ellipse") el = `<ellipse cx="${it.x + it.w / 2}" cy="${it.y + it.h / 2}" rx="${it.w / 2}" ry="${it.h / 2}"/>`;
        else el = `<path d="M${it.x + it.w / 2},${it.y}L${it.x + it.w},${it.y + it.h / 2}L${it.x + it.w / 2},${it.y + it.h}L${it.x},${it.y + it.h / 2}Z"/>`;
        back += `<g class="${cls}" data-id="${it.id}" ${c}>${el}</g>`;
      } else if (it.type === "pen") {
        const d = penPath(it);
        back += `<g class="sm-pen sm-sketch${sel.has(it.id) ? " is-sel" : ""}${dim(it.id)}" data-id="${it.id}" style="--c:var(--sm-${esc(it.color || "ink")})">
          <path class="hit" d="${d}"/><path class="stroke" d="${d}" style="stroke-width:${it.size || 3}"/></g>`;
      }
    }
    svgBack.innerHTML = back;

    // Arrows.
    let ed = "";
    for (const e of G.edges) {
      const { p0, c, p1, mid } = e.g, it = e.it;
      const d = `M${p0.x},${p0.y}Q${c.x},${c.y} ${p1.x},${p1.y}`;
      const heads = (it.head || "end") === "none" ? "" :
        `<path class="head" d="${head(p1, Math.hypot(c.x - p1.x, c.y - p1.y) > 1 ? c : p0)}"/>` +
        (it.head === "both" ? `<path class="head" d="${head(p0, Math.hypot(c.x - p0.x, c.y - p0.y) > 1 ? c : p1)}"/>` : "");
      const n = counts.get(it.id);
      ed += `<g class="sm-edge${e.sketch ? " sm-sketch" : ""}${sel.has(it.id) ? " is-sel" : ""}${dim(it.id)}" data-id="${it.id}" style="--c:var(--sm-${esc(it.color || "ink")})">
        <path class="hit" d="${d}"/><path class="line${it.dash ? " dash" : ""}" d="${d}"/>${heads}
        ${it.label ? `<text class="lbl" x="${mid.x}" y="${mid.y}">${esc(it.label)}</text>` : ""}
        ${n ? `<g class="cbadge" transform="translate(${mid.x + (it.label ? it.label.length * 3.6 + 14 : 12)},${mid.y - 12})"><circle r="9"/><text>${n}</text></g>` : ""}</g>`;
    }
    svgEdges.innerHTML = ed;

    // Node layer (keyed, so images and text don't flicker).
    const seen = new Set();
    const put = (id, cls, x, y, w, h, sig, html) => {
      seen.add(id);
      let el = nodeEls.get(id);
      if (!el) { el = document.createElement("div"); el.dataset.id = id; layer.appendChild(el); nodeEls.set(id, el); }
      el.className = cls;
      el.style.left = x + "px"; el.style.top = y + "px";
      el.style.width = w === null ? "" : w + "px"; el.style.height = h === null ? "" : h + "px";
      if (el.dataset.sig !== sig) { el.dataset.sig = sig; el.innerHTML = html; hydrateImgs(el); }
      return el;
    };
    for (const it of items.filter((i) => i.type === "area")) {
      const t = it.text || "Area";
      put(it.id, `sm-areatitle sm-sketch${sel.has(it.id) ? " is-sel" : ""}${dim(it.id)}`, it.x + 14, it.y + 10, null, null,
        t + "|" + (it.color || "purple") + "|" + (counts.get(it.id) || 0),
        `<span style="--c:var(--sm-${esc(it.color || "purple")})">${esc(t)}</span>${badge(counts.get(it.id))}`);
    }
    for (const n of G.nodes.values()) {
      if (n.kind === "stage") {
        const s = n.s, pre = s.scenes.pre, post = s.scenes.post;
        const first = (s.lines.pre[0] || Object.values(s.lines).flat()[0]);
        const chip = (ph, sc) => sc ? `<span class="ph on">${ph === "pre" ? "Pre" : "Post"} · ${s.lines[ph].length}</span>` : `<span class="ph">${ph === "pre" ? "Pre" : "Post"} —</span>`;
        const html = `<div class="st">${pre?.wave ? esc(s.stage+" · "+pre.wave.title) : "Stage "+esc(s.stage)}</div><div class="phs">${chip("pre", pre)}${Object.keys(s.scenes).length > Number(!!pre)+Number(!!post) ? `<span class="ph on">Cues</span>` : ""}${chip("post", post)}<span class="cast">${s.cast.size} cast</span></div>
          <div class="first">${first ? `<b>${esc(who(first))}:</b> ${esc(first.text)}` : '<span class="muted">No lines yet</span>'}</div>${badge(counts.get(n.id))}`;
        put(n.id, `sm-card${sel.has(n.id) ? " is-sel" : ""}${dim(n.id)}`, n.x, n.y, n.w, n.h, html, html);
        for (const b of n.bubbles) {
          const c = b.c, ch = c.char;
          const p = ch && bustOf(ch.id);
          const inner = p ? `<img alt="" data-file="${esc(p.id)}" data-v="${esc(p.modifiedTime)}">` : `<span>${esc(initials(c.name))}</span>`;
          const html2 = `<div class="b ${ch && ch.element ? "el-" + esc(ch.element) : "el-none"}">${inner}</div><div class="nm">${esc(c.name)}</div>${badge(counts.get(b.id))}`;
          put(b.id, `sm-bub${sel.has(b.id) ? " is-sel" : ""}${dim(b.id)}${focusChar === c.key ? " is-focus" : ""}`, b.x, b.y, b.w, b.h, html2, html2);
        }
      } else if (n.kind === "note") {
        const it = n.it, html = `<div class="tx">${esc(it.text || "")}</div>${badge(counts.get(n.id))}`;
        put(n.id, `sm-note c-${esc(it.color || "yellow")}${sel.has(n.id) ? " is-sel" : ""}${dim(n.id)}`, n.x, n.y, n.w, n.h, html, html);
      } else if (n.kind === "text") {
        const it = n.it, html = `${esc(it.text || "")}${badge(counts.get(n.id))}`;
        const el = put(n.id, `sm-text sm-sketch${sel.has(n.id) ? " is-sel" : ""}${dim(n.id)}`, n.x, n.y, n.w, null, html + (it.color || "ink") + (it.size || 22), html);
        el.style.setProperty("--c", `var(--sm-${it.color || "ink"})`); el.style.fontSize = (it.size || 22) + "px";
      } else if (SHAPES.has(n.kind)) {
        const it = n.it;
        if (it.text || counts.get(n.id)) {
          const html = `<span>${esc(it.text || "")}</span>${badge(counts.get(n.id))}`;
          put(n.id, `sm-slabel sm-sketch${dim(n.id)}`, n.x, n.y, n.w, n.h, html, html);
        }
      } else if (n.kind === "pin") {
        const k = counts.get(n.id) || 0, html = `<span>${k || "+"}</span>`;
        put(n.id, `sm-pin${sel.has(n.id) ? " is-sel" : ""}${dim(n.id)}`, n.x, n.y, n.w, n.h, html, html);
      }
    }
    for (const [id, el] of nodeEls) if (!seen.has(id)) { el.remove(); nodeEls.delete(id); }

    // Text heights feed arrow anchoring; re-run if any changed.
    let changed = false;
    for (const n of G.nodes.values()) {
      if (n.kind !== "text") continue;
      const el = nodeEls.get(n.id);
      const h = el ? el.offsetHeight : 0;
      if (h && measured.get(n.id) !== h) { measured.set(n.id, h); changed = true; }
    }
    if (changed && !draw.again) { draw.again = true; draw(); draw.again = false; return; }

    drawOver();
    drawMini();
    if (panelDirty) renderPanel();
    root.querySelector("#smThreadCount").textContent = allComments().length;
    root.querySelector("#smUndo").disabled = !undoStack.length;
    root.querySelector("#smRedo").disabled = !redoStack.length;
    fillPickers();
  }

  // A cast bubble shows the animated idle portrait; an old single-image portrait otherwise.
  function bustOf(charId) {
    const a = V.assetsOf(charId);
    if (a.portrait_idle && a.portrait_idle.preview) return a.portrait_idle.preview;
    return a.portrait ? a.portrait.portrait : null;
  }
  const badge = (n) => (n ? `<i class="cb" title="${n} comment${n === 1 ? "" : "s"}">${n}</i>` : "");
  const initials = (name) => String(name || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

  function hydrateImgs(el) {
    for (const img of el.querySelectorAll("img[data-file]")) {
      V.fileURL({ id: img.dataset.file, modifiedTime: img.dataset.v }).then((u) => { img.src = u; }).catch(() => {});
    }
  }

  function penPath(it) {
    const pts = it.pts || [];
    if (!pts.length) return "";
    const P = pts.map(([x, y]) => [it.x + x, it.y + y]);
    if (P.length < 3) return `M${P[0][0]},${P[0][1]}` + P.slice(1).map((p) => `L${p[0]},${p[1]}`).join("") + (P.length === 1 ? "l0.1,0" : "");
    let d = `M${P[0][0]},${P[0][1]}`;
    for (let i = 1; i < P.length - 1; i++) {
      const mx = (P[i][0] + P[i + 1][0]) / 2, my = (P[i][1] + P[i + 1][1]) / 2;
      d += `Q${P[i][0]},${P[i][1]} ${mx},${my}`;
    }
    const L = P[P.length - 1];
    return d + `L${L[0]},${L[1]}`;
  }

  // Selection outlines, handles, and whatever is being dragged right now.
  function drawOver() {
    const k = 1 / view.s;
    let o = "";
    const box = (n, cls = "selbox") => {
      const h = n.kind === "stage" ? n.h : n.h;
      if (n.shape === "circle") return `<circle class="${cls}" cx="${n.cx}" cy="${n.cy}" r="${n.w / 2 + 5 * k}" style="stroke-width:${1.5 * k}"/>`;
      return `<rect class="${cls}" x="${n.x - 5 * k}" y="${n.y - 5 * k}" width="${n.w + 10 * k}" height="${h + 10 * k}" rx="${8 * k}" style="stroke-width:${1.5 * k}"/>`;
    };
    for (const id of sel) {
      const n = G.nodes.get(id);
      if (n && n.kind !== "area") o += box(n);
      if (n && n.kind === "area") o += `<rect class="selbox" x="${n.x - 4 * k}" y="${n.y - 4 * k}" width="${n.w + 8 * k}" height="${n.h + 8 * k}" rx="${24}" style="stroke-width:${1.5 * k}"/>`;
    }
    // Resize corner for a single resizable item.
    if (sel.size === 1) {
      const n = G.nodes.get([...sel][0]);
      if (n && n.resizable && !drag) {
        const hx = n.x + n.w, hy = n.y + (n.kind === "text" ? n.h : n.h);
        o += `<rect class="rs" data-part="resize" data-id="${n.id}" x="${hx - 6 * k}" y="${hy - 6 * k}" width="${12 * k}" height="${12 * k}" rx="${2 * k}" style="stroke-width:${1.5 * k}"/>`;
      }
      const e = G.edges.find((x) => x.id === [...sel][0]);
      if (e && !drag) {
        const r = 6 * k;
        o += `<circle class="eh" data-part="from" data-id="${e.id}" cx="${e.g.p0.x}" cy="${e.g.p0.y}" r="${r}" style="stroke-width:${1.5 * k}"/>`;
        o += `<circle class="eh" data-part="to" data-id="${e.id}" cx="${e.g.p1.x}" cy="${e.g.p1.y}" r="${r}" style="stroke-width:${1.5 * k}"/>`;
        o += `<circle class="bend" data-part="bend" data-id="${e.id}" cx="${e.g.mid.x}" cy="${e.g.mid.y}" r="${r}" style="stroke-width:${1.5 * k}"/>`;
      }
    }
    // Connection dots on the hovered or selected node.
    if (!drag && (tool === "select" || tool === "arrow")) {
      const ids = new Set([hoverId, ...(sel.size === 1 ? sel : [])]);
      for (const id of ids) {
        const n = id && G.nodes.get(id);
        if (!n || !n.anchor || n.kind === "char" || n.kind === "pin") continue;
        const r = 5.5 * k, h = n.h;
        for (const [x, y] of [[n.cx, n.y - 1], [n.x + n.w + 1, n.y + h / 2], [n.cx, n.y + h + 1], [n.x - 1, n.y + h / 2]]) {
          o += `<circle class="dot" data-part="handle" data-id="${n.id}" cx="${x}" cy="${y}" r="${r}" style="stroke-width:${1.5 * k}"/>`;
        }
      }
    }
    if (drag) {
      if ((drag.mode === "connect" || drag.mode === "endpoint") && drag.p) {
        const from = drag.mode === "connect" ? drag.from : drag.fixed;
        const a = from.node ? from.node : from;
        const tgt = drag.snap ? drag.snap : null;
        const p0 = from.node ? clip(from.node, tgt ? { x: tgt.cx, y: tgt.cy } : drag.p) : from;
        const p1 = tgt ? clip(tgt, { x: a.cx !== undefined ? a.cx : a.x, y: a.cy !== undefined ? a.cy : a.y }) : drag.p;
        o += `<path class="tmp" d="M${p0.x},${p0.y}L${p1.x},${p1.y}" style="stroke-width:${2 * k}"/><path class="tmphead" d="${head(p1, p0, 11)}"/>`;
        if (tgt) o += box(tgt, "snap");
      }
      if (drag.mode === "marquee" && drag.r) {
        const r = drag.r;
        o += `<rect class="marq" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" style="stroke-width:${k}"/>`;
      }
      if (drag.mode === "create" && drag.r) {
        const r = drag.r, t = drag.type;
        const sty = `style="stroke-width:${2 * k};--c:var(--sm-${t === "area" ? "purple" : sketchColor})"`;
        if (t === "ellipse") o += `<ellipse class="prev" cx="${r.x + r.w / 2}" cy="${r.y + r.h / 2}" rx="${r.w / 2}" ry="${r.h / 2}" ${sty}/>`;
        else if (t === "diamond") o += `<path class="prev" d="M${r.x + r.w / 2},${r.y}L${r.x + r.w},${r.y + r.h / 2}L${r.x + r.w / 2},${r.y + r.h}L${r.x},${r.y + r.h / 2}Z" ${sty}/>`;
        else o += `<rect class="prev" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${t === "area" ? 22 : 10}" ${sty}/>`;
      }
      if (drag.mode === "pen" && drag.pts.length) {
        const d = penPath({ x: 0, y: 0, pts: drag.pts });
        o += `<path class="penprev" d="${d}" style="--c:var(--sm-${sketchColor});stroke-width:3"/>`;
      }
    }
    svgOver.innerHTML = o;
  }

  function drawMini() {
    const W = miniEl.width, H = miniEl.height, ctx = miniCtx;
    ctx.clearRect(0, 0, W, H);
    const r = vp.getBoundingClientRect();
    const vw = { x0: -view.x / view.s, y0: -view.y / view.s, x1: (r.width - view.x) / view.s, y1: (r.height - view.y) / view.s };
    const b = bounds() || vw;
    const x0 = Math.min(b.x0, vw.x0), y0 = Math.min(b.y0, vw.y0), x1 = Math.max(b.x1, vw.x1), y1 = Math.max(b.y1, vw.y1);
    const sc = Math.min((W - 12) / (x1 - x0 || 1), (H - 12) / (y1 - y0 || 1));
    const ox = (W - (x1 - x0) * sc) / 2 - x0 * sc, oy = (H - (y1 - y0) * sc) / 2 - y0 * sc;
    drawMini.t = { sc, ox, oy };
    const css = getComputedStyle(root.querySelector(".sm"));
    const col = (v) => css.getPropertyValue(v).trim() || "#888";
    for (const n of G.nodes.values()) {
      let c;
      if (n.kind === "stage") c = col("--accent");
      else if (n.kind === "note") c = col("--sm-yellow");
      else if (n.kind === "area") { ctx.globalAlpha = 0.25; c = col("--sm-purple"); }
      else if (n.kind === "char") continue;
      else { ctx.globalAlpha = 0.5; c = col("--muted"); }
      ctx.fillStyle = c;
      ctx.fillRect(ox + n.x * sc, oy + n.y * sc, Math.max(2, n.w * sc), Math.max(2, (n.kind === "stage" ? n.fullH : n.h) * sc));
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = col("--ink"); ctx.lineWidth = 1.5;
    ctx.strokeRect(ox + vw.x0 * sc, oy + vw.y0 * sc, (vw.x1 - vw.x0) * sc, (vw.y1 - vw.y0) * sc);
  }

  // ---------------------------------------------------------------- toolbar, pickers
  function renderTools() {
    for (const b of root.querySelectorAll("[data-tool]")) b.classList.toggle("on", b.dataset.tool === tool);
    const sw = root.querySelector("#smSwatches");
    const noteTool = tool === "note";
    const list = noteTool ? NOTE_COLORS : COLORS;
    const cur = noteTool ? noteColor : sketchColor;
    sw.innerHTML = list.map((c) => `<button class="sw${c === cur ? " on" : ""}" data-swatch="${c}" title="${c}" style="--c:var(--sm-${c})"></button>`).join("");
    vp.dataset.tool = tool;
  }
  function setTool(t) {
    tool = t;
    if (t !== "select") hoverId = "";
    renderTools();
    render();
  }

  let lastPickers = "";
  function fillPickers() {
    const chars = new Map();
    for (const n of G.nodes.values()) if (n.kind === "char") chars.set(n.c.key, n.c.name);
    const sig = [...chars].join("|") + "#" + G.stages.map((s) => s.stage).join("|") + "#" + focusChar;
    if (sig === lastPickers) return;
    lastPickers = sig;
    const f = root.querySelector("#smFocus");
    f.innerHTML = `<option value="">Focus: everyone</option>` + [...chars].sort((a, b) => a[1].localeCompare(b[1]))
      .map(([k, name]) => `<option value="${esc(k)}"${k === focusChar ? " selected" : ""}>Focus: ${esc(name)}</option>`).join("");
    root.querySelector("#smFind").innerHTML = G.stages.map((s) => `<option value="Stage ${esc(s.stage)}">`).join("") +
      [...chars.values()].map((n) => `<option value="${esc(n)}">`).join("");
  }

  // ---------------------------------------------------------------- hit testing
  function nodeAt(p, filter) {
    let best = null, bestD = Infinity;
    for (const n of G.nodes.values()) {
      if (!n.anchor || (filter && !filter(n))) continue;
      let d;
      if (n.shape === "circle") d = Math.hypot(p.x - n.cx, p.y - n.cy) - n.w / 2;
      else { const dx = Math.max(n.x - p.x, 0, p.x - (n.x + n.w)), dy = Math.max(n.y - p.y, 0, p.y - (n.y + n.h)); d = Math.hypot(dx, dy); }
      if (n.kind === "char") d -= 4; // bubbles win ties against the card above
      if (d < bestD) { bestD = d; best = n; }
    }
    return bestD <= 18 / view.s ? best : null;
  }
  function targetOf(e) {
    const part = e.target.closest && e.target.closest("[data-part]");
    const el = e.target.closest && e.target.closest("[data-id]");
    return { part: part ? part.dataset.part : "", id: el ? el.dataset.id : (part ? part.dataset.id : "") };
  }
  const isSelectable = (id) => !!id && (G.nodes.has(id) || G.edges.some((e) => e.id === id));

  // ---------------------------------------------------------------- input
  function wire() {
    on(window, "resize", () => { if (root) { sizeRoot(); render(); } });
    on(window, "beforeunload", (e) => { if (local.size || localComments.size) { flush(); e.preventDefault(); e.returnValue = ""; } });
    on(root.querySelector("#smTools"), "click", (e) => {
      const b = e.target.closest("[data-tool]");
      if (b) return setTool(b.dataset.tool);
      const s = e.target.closest("[data-swatch]");
      if (s) {
        if (tool === "note") noteColor = s.dataset.swatch; else sketchColor = s.dataset.swatch;
        // Also recolour the selection.
        const changed = [];
        for (const id of sel) {
          const it = getItem(id);
          if (!it || it.type === "stage") continue;
          if (it.type === "note" && tool === "note") changed.push({ ...it, color: noteColor });
          else if (it.type !== "note" && tool !== "note" && it.type !== "pin") changed.push({ ...it, color: sketchColor });
        }
        commit(changed);
        renderTools();
      }
    });
    on(root.querySelector(".sm-zoom"), "click", (e) => {
      const z = e.target.closest("[data-zoom]");
      if (!z) return;
      if (z.dataset.zoom === "in") zoomBy(1.25);
      else if (z.dataset.zoom === "out") zoomBy(0.8);
      else if (z.dataset.zoom === "fit") fit();
      else zoomBy(1 / view.s);
    });
    on(root.querySelector("#smUndo"), "click", undo);
    on(root.querySelector("#smRedo"), "click", redo);
    on(root.querySelector("#smHelpBtn"), "click", () => toggleHelp());
    on(root.querySelector("#smThreads"), "click", () => { showThreads = !showThreads; if (showThreads) sel = new Set(); panelDirty = true; render(); });
    on(root.querySelector("#smFocus"), "change", (e) => {
      focusChar = e.target.value;
      if (focusChar) fit(new Set([...G.nodes.values()].filter((n) => n.kind === "char" && n.c.key === focusChar).flatMap((n) => [n.id, n.parent])));
      render();
    });
    on(root.querySelector("#smSearch"), "change", (e) => find(e.target.value));
    on(root.querySelector("#smSearch"), "keydown", (e) => { if (e.key === "Enter") find(e.target.value); });

    on(miniEl, "pointerdown", (e) => {
      const jump = (ev) => {
        const t = drawMini.t; if (!t) return;
        const r = miniEl.getBoundingClientRect();
        const wx = ((ev.clientX - r.left) * (miniEl.width / r.width) - t.ox) / t.sc;
        const wy = ((ev.clientY - r.top) * (miniEl.height / r.height) - t.oy) / t.sc;
        const vr = vp.getBoundingClientRect();
        view.x = vr.width / 2 - wx * view.s; view.y = vr.height / 2 - wy * view.s;
        render();
      };
      jump(e);
      miniEl.setPointerCapture(e.pointerId);
      const mv = (ev) => jump(ev);
      const up = () => { miniEl.removeEventListener("pointermove", mv); miniEl.removeEventListener("pointerup", up); };
      miniEl.addEventListener("pointermove", mv); miniEl.addEventListener("pointerup", up);
      e.stopPropagation();
    });

    on(vp, "wheel", (e) => {
      e.preventDefault();
      const p = toWorld(e);
      if (e.ctrlKey || e.metaKey) zoomAt(p.sx, p.sy, view.s * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)));
      else { view.x -= e.deltaX * (e.deltaMode ? 20 : 1); view.y -= e.deltaY * (e.deltaMode ? 20 : 1); render(); }
    }, { passive: false });

    on(vp, "pointerdown", down);
    on(window, "pointermove", move);
    on(window, "pointerup", up);
    on(window, "pointercancel", up);
    on(vp, "dblclick", dbl);
    on(window, "keydown", key);
    on(window, "keyup", (e) => { if (e.code === "Space") { spaceDown = false; vp.classList.remove("panning"); } });
    on(vp, "contextmenu", (e) => e.preventDefault());
    on(vp, "scroll", () => { vp.scrollLeft = 0; vp.scrollTop = 0; });
    on(panelEl, "click", panelClick);
    on(panelEl, "change", panelChange);
    on(panelEl, "keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.matches("[data-cm-text]")) { e.preventDefault(); postComment(); }
    });
  }

  function find(q) {
    q = String(q || "").trim();
    if (!q) return;
    const m = q.toLowerCase().match(/^(?:stage\s*)?([a-z]*\d+-\d+|a\d+(?:\.\d+){3})$/);
    if (m && G.nodes.has("stage:" + m[1])) {
      const n = G.nodes.get("stage:" + m[1]);
      sel = new Set([n.id]); showThreads = false; panelDirty = true; centerOn(n, Math.max(view.s, 0.9)); return;
    }
    const c = [...G.nodes.values()].find((n) => n.kind === "char" && n.c.name.toLowerCase() === q.toLowerCase());
    if (c) { focusChar = c.c.key; lastPickers = ""; root.querySelector("#smFocus").value = focusChar; fit(new Set([...G.nodes.values()].filter((n) => n.kind === "char" && n.c.key === focusChar).flatMap((n) => [n.id, n.parent]))); return; }
    V.toast("Nothing called " + q + " on the board", true);
  }

  function down(e) {
    if (e.target.closest && e.target.closest(".sm-editor")) return;
    if (editing) commitEdit();
    if (e.target.closest(".sm-zoom, .sm-mini, .sm-help, .sm-empty")) return;
    vp.focus({ preventScroll: true });
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { // pinch
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, vx: view.x, vy: view.y };
      drag = null; render(); return;
    }
    const p = toWorld(e);
    const { part, id } = targetOf(e);
    const touch = e.pointerType === "touch";

    if (e.button === 1 || e.button === 2 || spaceDown || tool === "hand") return startPan(e, p);

    if (part === "resize") return start(e, { mode: "resize", id, p0: p, orig: { ...getItem(id) } });
    if (part === "from" || part === "to") {
      const it = getItem(id), other = part === "from" ? "to" : "from";
      const fixed = end(it[other], G.nodes);
      return start(e, { mode: "endpoint", id, which: part, fixed, p });
    }
    if (part === "bend") return start(e, { mode: "bend", id, orig: getItem(id) });
    if (part === "handle") { const n = G.nodes.get(id); return start(e, { mode: "connect", from: { node: n }, p }); }

    if (tool === "arrow") {
      const n = nodeAt(p);
      return start(e, { mode: "connect", from: n ? { node: n } : { x: p.x, y: p.y }, p });
    }
    if (SHAPES.has(tool) || tool === "area") return start(e, { mode: "create", type: tool, p0: p, r: null });
    if (tool === "pen") return start(e, { mode: "pen", origin: p, pts: [[p.x, p.y]] });
    if (tool === "text" || tool === "note") { create(tool, p); return; }
    if (tool === "comment") {
      const n = id && G.nodes.get(id);
      const target = n && n.kind !== "pen" ? n.id : (G.edges.find((x) => x.id === id) || {}).id;
      if (target) { sel = new Set([target]); showThreads = false; panelDirty = true; setTool("select"); focusComment(); return; }
      const pin = { id: rid("pin"), type: "pin", x: p.x, y: p.y };
      commit([pin]); sel = new Set([pin.id]); panelDirty = true; setTool("select"); focusComment(); return;
    }

    // Select tool.
    if (id && isSelectable(id)) {
      const n = G.nodes.get(id);
      if (n && n.kind === "char") { // bubbles stay with their stage: dragging one draws an arrow
        if (!e.shiftKey) { sel = new Set([id]); showThreads = false; panelDirty = true; }
        return start(e, { mode: "connect", from: { node: n }, p, click: id, sx: e.clientX, sy: e.clientY });
      }
      if (e.shiftKey) { sel.has(id) ? sel.delete(id) : sel.add(id); panelDirty = true; render(); return; }
      if (!sel.has(id)) { sel = new Set([id]); showThreads = false; panelDirty = true; }
      return startMove(e, p);
    }
    if (touch) return startPan(e, p);
    if (!e.shiftKey) { sel = new Set(); panelDirty = true; }
    start(e, { mode: "marquee", p0: p, r: null, base: new Set(sel) });
  }

  function start(e, d) {
    drag = { ...d, pid: e.pointerId };
    try { vp.setPointerCapture(e.pointerId); } catch { /* fine */ }
    render();
  }
  function startPan(e, p) { vp.classList.add("panning"); start(e, { mode: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y }); }

  function startMove(e, p) {
    // Moving an area also carries what sits inside it.
    const ids = new Set(sel);
    for (const id of sel) {
      const n = G.nodes.get(id);
      if (n && n.kind === "area") {
        for (const m of G.nodes.values()) {
          if (m.id === id || m.kind === "char" || m.kind === "area") continue;
          const h = m.kind === "stage" ? m.fullH : m.h;
          if (m.x >= n.x && m.y >= n.y && m.x + m.w <= n.x + n.w && m.y + h <= n.y + n.h) ids.add(m.id);
        }
      }
    }
    const orig = new Map();
    for (const id of ids) {
      const n = G.nodes.get(id);
      if (n && n.kind === "stage") orig.set(id, getItem(id) && !getItem(id).del ? { ...getItem(id) } : { id, type: "stage", x: n.x, y: n.y });
      else if (getItem(id)) orig.set(id, { ...getItem(id) });
    }
    start(e, { mode: "move", p0: p, orig, moved: false });
  }

  function move(e) {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const r = vp.getBoundingClientRect();
      const s = clamp(pinch.s * d / (pinch.d || 1), MIN_S, MAX_S);
      const wx = (pinch.cx - r.left - pinch.vx) / pinch.s, wy = (pinch.cy - r.top - pinch.vy) / pinch.s;
      view = { s, x: cx - r.left - wx * s, y: cy - r.top - wy * s };
      render(); return;
    }
    if (!root) return;
    const p = toWorld(e);
    if (!drag) {
      if (tool !== "select" && tool !== "arrow") return;
      if (!e.target.closest || !vp.contains(e.target)) { if (hoverId) { hoverId = ""; render(); } return; }
      const { part, id } = targetOf(e);
      const n = (id && G.nodes.get(id)) || (part === "handle" ? G.nodes.get(id) : null);
      const h = n && n.anchor && n.kind !== "char" ? n.id : "";
      if (h !== hoverId) { hoverId = h; drawOver(); }
      return;
    }
    if (e.pointerId !== drag.pid) return;
    const d = drag;
    if (d.mode === "pan") { view.x = d.vx + e.clientX - d.sx; view.y = d.vy + e.clientY - d.sy; render(); return; }
    if (d.mode === "move") {
      const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
      if (!d.moved && Math.hypot(dx, dy) * view.s < 3) return;
      d.moved = true;
      for (const [id, o] of d.orig) {
        if (o.type === "edge") continue;
        live.set(id, { ...o, x: Math.round(o.x + dx), y: Math.round(o.y + dy) });
      }
      // Free arrow ends inside the selection move too.
      for (const e2 of allItems()) {
        if (e2.type !== "edge" || !d.orig.has(e2.id)) continue;
        const o = d.orig.get(e2.id), sh = (r) => (r && !r.node ? { x: r.x + dx, y: r.y + dy } : r);
        live.set(e2.id, { ...o, from: sh(o.from), to: sh(o.to) });
      }
      render(); return;
    }
    if (d.mode === "resize") {
      const o = d.orig, dx = p.x - d.p0.x, dy = p.y - d.p0.y;
      const min = o.type === "text" ? 60 : o.type === "area" ? 160 : 40;
      live.set(o.id, { ...o, w: Math.max(min, Math.round(o.w + dx)), h: o.type === "text" ? o.h : Math.max(o.type === "area" ? 120 : 30, Math.round(o.h + dy)) });
      render(); return;
    }
    if (d.mode === "connect" || d.mode === "endpoint") {
      d.p = p;
      const fromId = d.mode === "connect" ? (d.from.node && d.from.node.id) : (d.fixed && d.fixed.node && d.fixed.node.id);
      d.snap = nodeAt(p, (n) => n.id !== fromId);
      if (d.click && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.click = null;
      drawOver(); return;
    }
    if (d.mode === "bend") {
      const e2 = G.edges.find((x) => x.id === d.id);
      if (!e2) return;
      const g = e2.g, m = { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
      const bend = Math.round((p.x - m.x) * g.nx + (p.y - m.y) * g.ny);
      live.set(d.id, { ...d.orig, bend: Math.abs(bend) < 8 ? 0 : bend });
      render(); return;
    }
    if (d.mode === "marquee" || d.mode === "create") {
      d.r = { x: Math.min(d.p0.x, p.x), y: Math.min(d.p0.y, p.y), w: Math.abs(p.x - d.p0.x), h: Math.abs(p.y - d.p0.y) };
      if (d.mode === "create" && e.shiftKey) { const s = Math.max(d.r.w, d.r.h); d.r.w = d.r.h = s; }
      if (d.mode === "marquee") {
        const r = d.r, hit = new Set(d.base);
        for (const n of G.nodes.values()) {
          if (n.kind === "char") continue;
          const h = n.kind === "stage" ? n.h : n.h;
          const inside = n.kind === "area"
            ? n.x >= r.x && n.y >= r.y && n.x + n.w <= r.x + r.w && n.y + n.h <= r.y + r.h
            : n.x < r.x + r.w && n.x + n.w > r.x && n.y < r.y + r.h && n.y + h > r.y;
          if (inside) hit.add(n.id);
        }
        sel = hit; panelDirty = true;
        render();
      } else drawOver();
      return;
    }
    if (d.mode === "pen") {
      const last = d.pts[d.pts.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) * view.s >= 2.5) { d.pts.push([p.x, p.y]); drawOver(); }
    }
  }

  function up(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag;
    drag = null;
    vp.classList.remove("panning");
    if (d.mode === "move") {
      if (d.moved) { const items = [...live.values()]; live.clear(); commit(items); }
      else render();
      return;
    }
    if (d.mode === "resize" || d.mode === "bend") { const items = [...live.values()]; live.clear(); commit(items); return; }
    if (d.mode === "connect") {
      if (d.click) { render(); return; } // a click on a bubble just selects it
      const to = d.snap ? { node: d.snap.id } : d.p ? { x: Math.round(d.p.x), y: Math.round(d.p.y) } : null;
      const from = d.from.node ? { node: d.from.node.id } : { x: Math.round(d.from.x), y: Math.round(d.from.y) };
      if (!to || (!d.snap && !d.p) || (from.node && to.node === from.node)) { render(); return; }
      const len = d.p ? Math.hypot(d.p.x - (d.from.node ? d.from.node.cx : d.from.x), d.p.y - (d.from.node ? d.from.node.cy : d.from.y)) : 0;
      if (!d.snap && len * view.s < 30) { render(); return; }
      // Offset a second arrow between the same two things so both stay visible.
      const same = G.edges.filter((x) => x.it.from.node && x.it.to.node && from.node && to.node &&
        ((x.it.from.node === from.node && x.it.to.node === to.node) || (x.it.from.node === to.node && x.it.to.node === from.node))).length;
      const it = { id: rid("edge"), type: "edge", from, to, color: "ink", head: "end", bend: same ? 36 * Math.ceil(same / 2) * (same % 2 ? 1 : -1) : 0, label: "" };
      commit([it]);
      sel = new Set([it.id]); showThreads = false; panelDirty = true;
      if (tool === "arrow") setTool("select");
      render();
      return;
    }
    if (d.mode === "endpoint") {
      const it = getItem(d.id);
      const ref = d.snap ? { node: d.snap.id } : d.p ? { x: Math.round(d.p.x), y: Math.round(d.p.y) } : null;
      if (it && ref) commit([{ ...it, [d.which]: ref }]); else render();
      return;
    }
    if (d.mode === "create") {
      const r = d.r && d.r.w * view.s > 8 && d.r.h * view.s > 8 ? d.r
        : d.type === "area" ? { x: d.p0.x, y: d.p0.y, w: 640, h: 420 } : { x: d.p0.x - 80, y: d.p0.y - 50, w: 160, h: 100 };
      const it = { id: rid(d.type), type: d.type, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h),
        color: d.type === "area" ? "purple" : sketchColor, text: d.type === "area" ? "Area" : "" };
      commit([it]);
      sel = new Set([it.id]); panelDirty = true;
      setTool("select");
      if (d.type === "area") startEdit(it.id);
      return;
    }
    if (d.mode === "pen") {
      if (d.pts.length < 2) { render(); return; }
      const xs = d.pts.map((q) => q[0]), ys = d.pts.map((q) => q[1]);
      const x = Math.min(...xs), y = Math.min(...ys);
      const it = { id: rid("pen"), type: "pen", x: Math.round(x), y: Math.round(y), w: Math.round(Math.max(...xs) - x), h: Math.round(Math.max(...ys) - y),
        color: sketchColor, size: 3, pts: simplify(d.pts, 1.2 / view.s).map(([px, py]) => [Math.round((px - x) * 10) / 10, Math.round((py - y) * 10) / 10]) };
      commit([it]);
      return;
    }
    if (d.mode === "marquee") { panelDirty = true; render(); return; }
    render();
  }

  // Ramer–Douglas–Peucker: fewer points, same stroke.
  function simplify(pts, eps) {
    if (pts.length < 3) return pts;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    let idx = 0, max = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      const d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / l;
      if (d > max) { max = d; idx = i; }
    }
    if (max <= eps) return [a, b];
    return simplify(pts.slice(0, idx + 1), eps).slice(0, -1).concat(simplify(pts.slice(idx), eps));
  }

  function create(type, p) {
    const it = type === "note"
      ? { id: rid("note"), type: "note", x: Math.round(p.x - 100), y: Math.round(p.y - 70), w: 200, h: 140, color: noteColor, text: "" }
      : { id: rid("text"), type: "text", x: Math.round(p.x), y: Math.round(p.y - 14), w: 240, color: sketchColor, size: 22, text: "" };
    commit([it]);
    sel = new Set([it.id]); panelDirty = true;
    setTool("select");
    startEdit(it.id, true);
  }

  // ---------------------------------------------------------------- inline editing
  // The item a double-click landed on. A press captures the pointer for the viewport (start), and the browser then
  // names the viewport as the target of the click and double-click that follow, not the item: so look under the
  // pointer, past the selection handles drawn over a selected item.
  function idUnder(e) {
    const { id } = targetOf(e);
    if (id) return id;
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!vp.contains(el) || svgOver.contains(el)) continue;
      const hit = el.closest("[data-id]");
      if (hit) return hit.dataset.id;
    }
    return "";
  }

  function dbl(e) {
    if (e.target.closest && e.target.closest(".sm-editor, .sm-zoom, .sm-mini, .sm-help, .sm-empty")) return;
    const id = idUnder(e);
    if (!id) return;
    const n = G.nodes.get(id);
    if (n && n.kind === "stage") { // jump into the narration
      const ph = n.s.scenes.pre ? "pre" : Object.keys(n.s.scenes)[0];
      location.hash = `#/scene/${encodeURIComponent(n.s.stage)}/${ph}`;
      return;
    }
    if (n && n.kind === "char") { if (n.c.char) location.hash = "#/c/" + n.c.char.id; return; }
    const it = getItem(id);
    if (it && ["note", "text", "area", "edge", "rect", "ellipse", "diamond"].includes(it.type)) startEdit(id);
  }

  function startEdit(id, fresh) {
    render();
    requestAnimationFrame(() => {
      if (!root) return;
      build();
      const it = getItem(id);
      if (!it) return;
      const n = G.nodes.get(id);
      const ta = document.createElement(it.type === "edge" || it.type === "area" ? "input" : "textarea");
      ta.className = "sm-editor sm-editor-" + it.type;
      ta.value = it.type === "edge" ? (it.label || "") : (it.text || "");
      ta.placeholder = it.type === "edge" ? "Label" : it.type === "area" ? "Area name" : it.type === "note" ? "Note…" : "Text";
      let x, y, w, h;
      if (it.type === "edge") { const e = G.edges.find((q) => q.id === id); if (!e) return; w = 180; h = 30; x = e.g.mid.x - 90; y = e.g.mid.y - 15; }
      else if (it.type === "area") { x = it.x + 10; y = it.y + 8; w = Math.min(360, it.w - 20); h = 34; }
      else if (it.type === "text") { x = it.x; y = it.y; w = it.w || 240; h = Math.max(36, n ? n.h : 36); ta.style.fontSize = (it.size || 22) + "px"; }
      else { x = n.x; y = n.y; w = n.w; h = n.h; }
      Object.assign(ta.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
      layer.appendChild(ta);
      editing = { id, el: ta, fresh };
      const el = nodeEls.get(id); if (el) el.classList.add("is-editing");
      ta.focus({ preventScroll: true }); ta.select();
      ta.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { cancelEdit(); }
        else if (e.key === "Enter" && (ta.tagName === "INPUT" || e.ctrlKey || e.metaKey)) { e.preventDefault(); commitEdit(); }
      });
      ta.addEventListener("blur", () => setTimeout(() => { if (editing && editing.el === ta) commitEdit(); }, 0));
    });
  }
  function commitEdit() {
    if (!editing) return;
    const { id, el, fresh } = editing;
    editing = null;
    el.remove();
    const it = getItem(id);
    if (!it) return render();
    const v = el.value;
    if (it.type === "edge") { if (v !== (it.label || "")) commit([{ ...it, label: v.slice(0, 200) }]); }
    else if ((it.type === "text") && !v.trim()) {
      if (fresh) { local.delete(id); undoStack.pop(); sel.delete(id); scheduleSave(); } // an empty new text just disappears
      else commit([{ ...it, del: true }]);
    } else if (v !== (it.text || "")) {
      if (fresh && undoStack.length) { // fold the text into the "create" step
        const top = undoStack[undoStack.length - 1];
        const st = top.find((s) => s.id === id);
        const upd = { ...it, text: v.slice(0, 5000) };
        if (st) st.after = upd;
        setLocal(upd); scheduleSave();
      } else commit([{ ...it, text: v.slice(0, 5000) }]);
    }
    panelDirty = true;
    render();
  }
  function cancelEdit() {
    if (!editing) return;
    const { id, el, fresh } = editing;
    editing = null; el.remove();
    const it = getItem(id);
    if (fresh && it && it.type === "text" && !it.text) { local.delete(id); undoStack.pop(); sel.delete(id); }
    render();
  }

  // ---------------------------------------------------------------- keys
  function key(e) {
    if (!root || editing) return;
    const typing = e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    if (typing) return;
    if (!document.body.contains(vp)) return;
    if (document.querySelector("dialog[open]")) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (e.code === "Space") { spaceDown = true; vp.classList.add("panning"); e.preventDefault(); return; }
    if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k === "y") { e.preventDefault(); redo(); return; }
    if (mod && k === "a") { e.preventDefault(); sel = new Set([...G.nodes.keys()].filter((id) => !id.startsWith("char:"))); panelDirty = true; render(); return; }
    if (mod) return;
    if (k === "escape") { if (showHelp) return toggleHelp(); sel = new Set(); showThreads = false; panelDirty = true; setTool("select"); return; }
    if (k === "delete" || k === "backspace") { e.preventDefault(); removeSelected(); return; }
    if (e.key === "?") { toggleHelp(); return; }
    if (e.key === "+" || e.key === "=") { zoomBy(1.25); return; }
    if (e.key === "-" || e.key === "_") { zoomBy(0.8); return; }
    if (e.key === "!" || (e.shiftKey && e.code === "Digit1")) { fit(); return; }
    if (e.key === "0") { zoomBy(1 / view.s); return; }
    if (k === "enter" && sel.size === 1) { const id = [...sel][0]; const it = getItem(id); if (it && it.type !== "stage" && it.type !== "pen" && it.type !== "pin") { e.preventDefault(); startEdit(id); } return; }
    if (k.startsWith("arrow") && sel.size) {
      e.preventDefault();
      const step = e.shiftKey ? 40 : 8, dx = k === "arrowleft" ? -step : k === "arrowright" ? step : 0, dy = k === "arrowup" ? -step : k === "arrowdown" ? step : 0;
      const out = [];
      for (const id of sel) {
        const n = G.nodes.get(id); if (!n || n.kind === "char") continue;
        const it = getItem(id) && !getItem(id).del ? getItem(id) : { id, type: "stage", x: n.x, y: n.y };
        if (it.type === "edge") continue;
        out.push({ ...it, x: it.x + dx, y: it.y + dy });
      }
      commit(out); return;
    }
    const t = TOOLS.find((x) => x[1] === k);
    if (t) setTool(t[0]);
  }

  function removeSelected() {
    const out = [], gone = new Set();
    for (const id of sel) {
      const it = getItem(id);
      if (!it || it.type === "stage") continue; // stages come from Narration
      out.push({ ...it, del: true }); gone.add(id);
    }
    for (const e of G.edges) { // arrows attached to deleted things go with them
      if (gone.has(e.id)) continue;
      if ((e.it.from.node && gone.has(e.it.from.node)) || (e.it.to.node && gone.has(e.it.to.node))) { out.push({ ...e.it, del: true }); gone.add(e.id); }
    }
    const dropComments = allComments().filter((c) => gone.has(c.target) && c.by === V.session().email);
    if (!out.length) { if (sel.size) V.toast("Stages and cast come from Narration: change them there."); return; }
    const items = out.filter((x) => x.type !== "edge").length, arrows = out.length - items;
    const what = [items ? `${items} item${items === 1 ? "" : "s"}` : "", arrows ? `${arrows} arrow${arrows === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
    V.confirmBox({ title: `Delete ${what} from the Storymap?`, body: "Arrows attached to deleted items go with them. Ctrl+Z brings them back." }).then((yes) => {
      if (!yes) return;
      for (const c of dropComments) localComments.set(c.id, { ...c, del: true });
      sel = new Set();
      commit(out);
    });
  }

  function toggleHelp() {
    showHelp = !showHelp;
    const h = root.querySelector("#smHelp");
    h.hidden = !showHelp;
    if (showHelp) h.innerHTML = `<div class="hp"><div class="row"><b>Storymap</b><span class="spacer"></span><button class="link" data-help-close>✕</button></div>
      <p class="muted small">Solid: stages and cast from Narration. 50%: sketch (shapes, pen, text, areas, and arrows that touch them).</p>
      <table>${[
        ["Drag a stage / note / shape", "move it (areas carry what's inside)"], ["Drag from a dot or a cast bubble", "draw a snapping arrow"],
        ["Double-click a stage", "open its narration"], ["Double-click an arrow, note, shape, text, area", "edit its words"],
        ["Space + drag, middle/right drag, or H", "pan"], ["Scroll / two fingers", "pan"], ["Ctrl + scroll / pinch", "zoom"],
        ["Shift + 1 · 0 · + · −", "fit · 100% · zoom"], ["V H A R O D P T F N C", "tools"],
        ["Shift + click, drag on empty space", "select several"], ["Arrow keys (Shift: bigger)", "nudge"],
        ["Delete", "remove (stages stay: they come from Narration)"], ["Ctrl + Z / Ctrl + Shift + Z", "undo / redo"],
        ["Enter", "edit the selected item's words"],
      ].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table></div>`;
    const c = h.querySelector("[data-help-close]"); if (c) c.onclick = () => toggleHelp();
  }

  // ---------------------------------------------------------------- side panel
  function renderPanel() {
    panelDirty = false;
    if (panelEl.contains(document.activeElement) && document.activeElement.matches("input, textarea")) return;
    const one = sel.size === 1 ? [...sel][0] : null;
    if (!one && !showThreads) {
      if (sel.size > 1) {
        panelEl.hidden = false;
        panelEl.innerHTML = `<div class="ph"><b>${sel.size} selected</b><button class="link" data-close>✕</button></div>
          <p class="muted small">Drag any of them to move them together. Delete removes everything except stages.</p>
          <button class="danger" data-act="delete">Delete selected</button>`;
      } else panelEl.hidden = true;
      return;
    }
    panelEl.hidden = false;
    if (!one) { panelEl.innerHTML = threadsHTML(); return; }
    const n = G.nodes.get(one), e = G.edges.find((x) => x.id === one);
    let html = "";
    if (n && n.kind === "stage") html = stagePanel(n);
    else if (n && n.kind === "char") html = charPanel(n);
    else if (e) html = edgePanel(e);
    else if (n) html = itemPanel(n);
    else { panelEl.hidden = true; return; }
    panelEl.innerHTML = html + commentsHTML(one);
    hydrateImgs(panelEl);
    const list = panelEl.querySelector(".cm-list"); if (list) list.scrollTop = list.scrollHeight;
  }

  function stagePanel(n) {
    const s = n.s;
    const scene = (ph) => {
      const sc = s.scenes[ph], label = ph === "pre" ? "Pre-battle" : ph === "post" ? "Post-battle" : esc(ph.replaceAll("-", " "));
      if (!sc) return `<div class="sec"><div class="row"><b>${label}</b><span class="spacer"></span><a class="btn tiny" href="#/scene/new/${ph}" data-newstage="${esc(s.stage)}" data-phase="${ph}">+ Add</a></div></div>`;
      const slots = SLOTS.filter((k) => sc.slots[k]).map((k) => `<span class="chip">${k} ${esc(sc.slots[k])}</span>`).join(" ");
      return `<div class="sec"><div class="row"><b>${label}</b><span class="spacer"></span><a class="btn tiny" href="#/scene/${encodeURIComponent(s.stage)}/${ph}">Edit</a></div>
        <div class="slots">${slots || '<span class="muted small">No slots</span>'}</div>
        <ol class="script">${s.lines[ph].map((l) => `<li><b>${esc(who(l))}</b> ${esc(l.text)}</li>`).join("") || '<li class="muted">No lines</li>'}</ol>
        ${sc.comments ? `<p class="small muted">📝 ${esc(sc.comments)}</p>` : ""}</div>`;
    };
    const links = G.edges.filter((e) => (e.A.node && e.A.node.id === n.id) || (e.B.node && e.B.node.id === n.id));
    return `<div class="ph"><b>Stage ${esc(s.stage)}</b><button class="link" data-close>✕</button></div>
      ${s.scenes.pre?.wave ? `<div class="sec">${esc(s.scenes.pre.wave.title)} · ${s.scenes.pre.wave.battle ? "Battle" : "Dialogue"}</div>` : ""}${scene("pre")}${Object.keys(s.scenes).filter(k => !["pre","post"].includes(k)).map(scene).join("")}${scene("post")}
      <div class="sec"><b>Links</b>${links.length ? `<ul class="links">${links.map((e) => linkLi(e, n.id)).join("")}</ul>` : '<p class="muted small">Drag from a dot on the card to another stage or a bubble.</p>'}</div>
      <div class="sec"><button data-act="relayout">Put back in its grid spot</button></div>`;
  }
  function linkLi(e, selfId) {
    const out = e.A.node && e.A.node.id === selfId;
    const other = out ? e.B : e.A;
    const name = other.node ? labelOf(other.node) : "a point";
    return `<li><a href="#" data-goto="${esc(other.node ? other.node.id : e.id)}">${out ? "→" : "←"} ${esc(name)}</a>${e.it.label ? ` <span class="muted">“${esc(e.it.label)}”</span>` : ""}</li>`;
  }
  function labelOf(n) {
    if (n.kind === "stage") return "Stage " + n.s.stage;
    if (n.kind === "char") return n.c.name + " @ " + n.stage;
    if (n.kind === "note") return "Note: " + (n.it.text || "").slice(0, 30);
    if (n.kind === "pin") return "Comment pin";
    return (n.it && n.it.text) || n.kind;
  }
  function charPanel(n) {
    const c = n.c, ch = c.char;
    const p = ch && bustOf(ch.id);
    const appears = [...G.nodes.values()].filter((m) => m.kind === "char" && m.c.key === c.key);
    const links = G.edges.filter((e) => (e.A.node && e.A.node.id === n.id) || (e.B.node && e.B.node.id === n.id));
    return `<div class="ph"><b>${esc(c.name)}</b><button class="link" data-close>✕</button></div>
      <div class="sec charhead">
        <div class="pt checker">${p ? `<img alt="" data-file="${esc(p.id)}" data-v="${esc(p.modifiedTime)}">` : `<span>${esc(initials(c.name))}</span>`}</div>
        <div>${ch ? `${ch.element ? `<span class="chip el-${esc(ch.element)}">${esc(ch.element)}</span>` : ""} ${ch.stars ? `<span class="stars">${"★".repeat(ch.stars)}</span>` : ""}
          <div class="small muted" style="text-transform:capitalize">${esc(ch.class || "")}${ch.sect ? " · " + esc(ch.sect) : ""}</div>
          <a class="btn tiny" href="#/c/${esc(ch.id)}">Open character</a>` : '<span class="small muted">Not in Characters yet (named only in the narration).</span>'}</div>
      </div>
      <div class="sec"><b>Appears in</b><ul class="links">${appears.map((m) => `<li><a href="#" data-goto="${esc(m.parent)}">Stage ${esc(m.stage)}</a>${m.id === n.id ? " <span class='muted'>(this one)</span>" : ""}</li>`).join("")}</ul>
        <button data-act="focus" data-key="${esc(c.key)}">${focusChar === c.key ? "Stop focusing" : "Focus on this character's arc"}</button></div>
      <div class="sec"><b>Links from this stage</b>${links.length ? `<ul class="links">${links.map((e) => linkLi(e, n.id)).join("")}</ul>` : '<p class="muted small">Drag from the bubble to another bubble or stage.</p>'}</div>`;
  }
  function swatches(list, cur, attr) {
    return `<div class="sws">${list.map((c) => `<button class="sw${c === cur ? " on" : ""}" ${attr}="${c}" title="${c}" style="--c:var(--sm-${c})"></button>`).join("")}</div>`;
  }
  function edgePanel(e) {
    const it = e.it;
    const nm = (end) => (end.node ? labelOf(end.node) : "a point on the board");
    return `<div class="ph"><b>Arrow</b><button class="link" data-close>✕</button></div>
      <div class="sec"><div class="small muted">${esc(nm(e.A))} → ${esc(nm(e.B))}${e.sketch ? " · sketch (50%)" : ""}</div>
        <label>Label</label><input data-field="label" value="${esc(it.label || "")}" placeholder="e.g. betrays, flashback, rescues" maxlength="200">
        <label>Colour</label>${swatches(COLORS, it.color || "ink", "data-color")}
        <label>Style</label><div class="seg2">
          ${[["end", "→"], ["both", "↔"], ["none", "—"]].map(([v, t]) => `<button data-head="${v}" class="${(it.head || "end") === v ? "on" : ""}">${t}</button>`).join("")}
          <button data-dash="0" class="${it.dash ? "" : "on"}">Solid</button><button data-dash="1" class="${it.dash ? "on" : ""}">Dashed</button></div>
        <div class="row" style="margin-top:.6rem"><button data-act="reverse">Reverse</button><button data-act="straight" ${it.bend ? "" : "disabled"}>Straighten</button>
          <span class="spacer"></span><button class="danger" data-act="delete">Delete</button></div>
        <p class="small muted">Drag the round ends to re-attach, the middle dot to curve.</p></div>`;
  }
  function itemPanel(n) {
    const it = n.it, t = it.type;
    const names = { note: "Sticky note", rect: "Rectangle", ellipse: "Ellipse", diamond: "Diamond", pen: "Pen stroke", text: "Text", area: "Area", pin: "Comment pin" };
    const words = ["note", "rect", "ellipse", "diamond", "area", "text"].includes(t);
    return `<div class="ph"><b>${names[t] || t}</b><button class="link" data-close>✕</button></div>
      <div class="sec">${SKETCH.has(t) ? '<p class="small muted">Sketch item (drawn at 50%).</p>' : ""}
        ${words ? `<label>${t === "area" ? "Name" : "Text"}</label>${t === "area" ? `<input data-field="text" value="${esc(it.text || "")}">` : `<textarea data-field="text" rows="3">${esc(it.text || "")}</textarea>`}` : ""}
        ${t === "text" ? `<label>Size</label><div class="seg2">${[[16, "S"], [22, "M"], [32, "L"], [48, "XL"]].map(([v, l]) => `<button data-size="${v}" class="${(it.size || 22) === v ? "on" : ""}">${l}</button>`).join("")}</div>` : ""}
        ${t === "pen" ? `<label>Width</label><div class="seg2">${[[2, "Thin"], [3, "Normal"], [6, "Thick"]].map(([v, l]) => `<button data-size="${v}" class="${(it.size || 3) === v ? "on" : ""}">${l}</button>`).join("")}</div>` : ""}
        ${t !== "pin" ? `<label>Colour</label>${swatches(t === "note" ? NOTE_COLORS : COLORS, it.color || (t === "note" ? "yellow" : t === "area" ? "purple" : "blue"), "data-color")}` : ""}
        <div class="row" style="margin-top:.6rem"><span class="spacer"></span><button class="danger" data-act="delete">Delete</button></div></div>`;
  }
  function commentsHTML(target) {
    const list = threadOf(target), me = V.session().email;
    return `<div class="sec cm"><b>Comments</b><div class="cm-list">${list.map((c) => `<div class="cm-item"><div class="cm-h"><b>${esc(short(c.by))}</b> <span class="muted">${esc(ago(c.at))}</span>
        ${c.by === me ? `<button class="link" data-cm-del="${esc(c.id)}" title="Delete">✕</button>` : ""}</div><div class="cm-t">${esc(c.text)}</div></div>`).join("") || '<p class="muted small">No comments yet.</p>'}</div>
      <textarea data-cm-text rows="2" placeholder="Add a comment (Ctrl+Enter)"></textarea><div class="row end"><button class="primary tiny" data-act="comment" data-target="${esc(target)}">Comment</button></div></div>`;
  }
  function threadsHTML() {
    const by = new Map();
    for (const c of allComments()) { if (!by.has(c.target)) by.set(c.target, []); by.get(c.target).push(c); }
    const rows = [...by].map(([t, cs]) => {
      const n = G.nodes.get(t) || null, e = G.edges.find((x) => x.id === t);
      const name = n ? labelOf(n) : e ? "Arrow" + (e.it.label ? " “" + e.it.label + "”" : "") : "(removed item)";
      const last = cs[cs.length - 1];
      return `<li><a href="#" data-goto="${esc(t)}"><b>${esc(name)}</b></a> <span class="muted small">${cs.length}</span>
        <div class="small"><b>${esc(short(last.by))}:</b> ${esc(last.text.slice(0, 120))}</div></li>`;
    });
    return `<div class="ph"><b>All comments</b><button class="link" data-close>✕</button></div>
      <div class="sec">${rows.length ? `<ul class="links threads">${rows.join("")}</ul>` : '<p class="muted small">No comments yet. Use the 💬 tool (C) on anything, or click empty board to drop a comment pin.</p>'}</div>`;
  }
  function focusComment() { setTimeout(() => { const t = panelEl.querySelector("[data-cm-text]"); if (t) t.focus(); }, 60); }

  function postComment() {
    const ta = panelEl.querySelector("[data-cm-text]");
    const btn = panelEl.querySelector('[data-act="comment"]');
    if (!ta || !btn || !ta.value.trim()) return;
    const c = { id: rid("cm"), target: btn.dataset.target, text: ta.value.trim().slice(0, 4000), by: V.session().email, at: new Date().toISOString() };
    localComments.set(c.id, c);
    ta.value = "";
    scheduleSave();
    panelDirty = true;
    ta.blur();
    render();
  }

  function panelClick(e) {
    const t = e.target.closest("button, a");
    if (!t) return;
    const one = sel.size === 1 ? [...sel][0] : null;
    const it = one && getItem(one);
    if (t.matches("[data-close]")) { sel = new Set(); showThreads = false; panelDirty = true; render(); return; }
    if (t.matches("[data-goto]")) {
      e.preventDefault();
      const id = t.dataset.goto, n = G.nodes.get(id), ed = G.edges.find((x) => x.id === id);
      sel = new Set([id]); showThreads = false; panelDirty = true;
      if (n) centerOn(n); else if (ed) centerOn({ cx: ed.g.mid.x, cy: ed.g.mid.y }); else render();
      return;
    }
    if (t.matches("[data-newstage]")) { // prefill the stage on the new-scene form
      e.preventDefault();
      V.newScene(t.dataset.newstage, t.dataset.phase);
      return;
    }
    if (t.matches("[data-cm-del]")) {
      const c = allComments().find((x) => x.id === t.dataset.cmDel);
      if (c) V.confirmBox({ title: "Delete this comment?", body: `“${esc(c.text.slice(0, 160))}${c.text.length > 160 ? "…" : ""}”` }).then((yes) => {
        if (yes) { localComments.set(c.id, { ...c, del: true }); scheduleSave(); panelDirty = true; render(); }
      });
      return;
    }
    const act = t.dataset.act;
    if (act === "comment") return postComment();
    if (act === "delete") return removeSelected();
    if (act === "focus") { focusChar = focusChar === t.dataset.key ? "" : t.dataset.key; lastPickers = ""; panelDirty = true; render(); return; }
    if (act === "relayout" && one) { const cur = getItem(one); if (cur && !cur.del) commit([{ ...cur, del: true }]); return; }
    if (!it) return;
    if (act === "reverse") return commit([{ ...it, from: it.to, to: it.from }]);
    if (act === "straight") return commit([{ ...it, bend: 0 }]);
    if (t.dataset.color) return commit([{ ...it, color: t.dataset.color }]);
    if (t.dataset.head) return commit([{ ...it, head: t.dataset.head }]);
    if (t.dataset.dash) return commit([{ ...it, dash: t.dataset.dash === "1" }]);
    if (t.dataset.size) return commit([{ ...it, size: Number(t.dataset.size) }]);
  }
  function panelChange(e) {
    const f = e.target.dataset.field;
    if (!f) return;
    const one = sel.size === 1 ? [...sel][0] : null;
    const it = one && getItem(one);
    if (!it) return;
    e.target.blur();
    commit([{ ...it, [f]: e.target.value.slice(0, f === "label" ? 200 : 5000) }]);
  }

  window.Storymap = { mount, unmount, flush };
})();
