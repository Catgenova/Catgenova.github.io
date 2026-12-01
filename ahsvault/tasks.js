// AH Vault art tasks: a four-column board of art requests. Cards live on the
// Sheet's Tasks tab through the Worker; archived cards leave the board but
// stay in the Sheet.
(function () {
  "use strict";

  const COLS = [["request", "Request"], ["process", "In process"], ["review", "In review"], ["done", "Completed"]];
  const SLOTS = ["idle", "idle1", "idle2", "skill1", "skill2", "skill3", "death", "portrait_idle", "portrait_talk", "portrait_laugh", "portrait_react", "portrait_mad",
    "icon_s1", "icon_s2", "icon_s3", "icon_passive", "icon_positional"];
  const LABEL = { idle: "Idle", idle1: "Idle 1", idle2: "Idle 2", skill1: "Skill 1", skill2: "Skill 2", skill3: "Skill 3", death: "Death",
    portrait_idle: "Portrait idle", portrait_talk: "Portrait talk", portrait_laugh: "Portrait laugh", portrait_react: "Portrait react", portrait_mad: "Portrait mad",
    portrait: "Portrait (old)",
    icon_s1: "Icon: Skill 1", icon_s2: "Icon: Skill 2", icon_s3: "Icon: Skill 3", icon_passive: "Icon: Passive", icon_positional: "Icon: Positional" };
  const ELEMENTS = ["fire", "wind", "water", "dark", "light"];

  let V, root = null, tasks = [], archivedCount = 0, q = "", pollTimer = 0, drag = null, cleanups = [];

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const floor = (el) => "floor fl-" + (ELEMENTS.includes(el) ? el : "none");
  const short = (email) => String(email || "").split("@")[0];
  const charOf = (id) => V.state().characters.find((c) => c.id === id) || null;
  function ago(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!(s >= 0)) return "";
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 30) return Math.floor(s / 86400) + "d ago";
    return new Date(iso).toLocaleDateString();
  }
  function on(t, ev, fn, opts) { t.addEventListener(ev, fn, opts); cleanups.push(() => t.removeEventListener(ev, fn, opts)); }
  function hasArt(charId) {
    const a = V.assetsOf(charId);
    return Object.fromEntries(Object.keys(LABEL).map((s) => [s, s === "portrait" ? !!a.portrait : s.startsWith("icon_") ? !!(a[s] && a[s].icon) : !!(a[s] && a[s].sheet)]));
  }
  function thumb(charId) {
    const a = V.assetsOf(charId);
    const p = a.idle && (a.idle.preview || a.idle.sheet) ? (a.idle.preview || null) : null;
    if (p) return `<img alt="" data-file="${esc(p.id)}" data-v="${esc(p.modifiedTime)}">`;
    if (a.portrait_idle && a.portrait_idle.preview) return `<img alt="" data-file="${esc(a.portrait_idle.preview.id)}" data-v="${esc(a.portrait_idle.preview.modifiedTime)}">`;
    if (a.portrait) return `<img alt="" data-file="${esc(a.portrait.portrait.id)}" data-v="${esc(a.portrait.portrait.modifiedTime)}">`;
    return "";
  }
  function fillImgs(el) {
    for (const img of el.querySelectorAll("img[data-file]")) {
      if (img.src) continue;
      V.fileURL({ id: img.dataset.file, modifiedTime: img.dataset.v }).then((u) => { img.src = u; }).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- mount
  async function mount(el, opts = {}) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading tasks…</p>`;
    try { await load(); } catch (e) { root.innerHTML = `<div class="panel center pad">Couldn't load tasks: ${esc(e.message)}</div>`; return; }
    if (!root) return;
    draw();
    on(window, "pointermove", move);
    on(window, "pointerup", up);
    on(window, "pointercancel", cancelDrag);
    on(document, "touchmove", (e) => { if (drag && drag.live) e.preventDefault(); }, { passive: false });
    on(window, "keydown", (e) => { if (e.key === "Escape" && drag) cancelDrag(); });
    pollTimer = setInterval(() => { if (!drag && document.visibilityState === "visible" && !document.querySelector("dialog[open]")) load().then(draw).catch(() => {}); }, 15000);
    if (opts.newFor !== undefined) newCard(opts.newFor);
    if (opts.open) {
      if (tasks.some((t) => t.id === opts.open)) openCard(opts.open);
      else V.toast(`${opts.open} is archived, so it's not on the board. It's still on the Sheet's Tasks tab.`);
    }
  }
  function unmount() {
    if (!root) return;
    clearInterval(pollTimer);
    for (const f of cleanups) f();
    cleanups = [];
    if (drag && drag.ghost) drag.ghost.remove();
    drag = null;
    root = null;
  }
  async function load() {
    const res = await V.api("/api/tasks");
    tasks = res.tasks;
    archivedCount = res.archivedCount || 0;
  }

  // ---------------------------------------------------------------- board
  function visible(t) {
    if (!q) return true;
    const c = charOf(t.char);
    return `${t.id} ${t.char} ${c ? c.name : t.name} ${t.note} ${t.slots.join(" ")}`.toLowerCase().includes(q.toLowerCase());
  }
  function draw() {
    if (!root) return;
    const st = V.state();
    const sorted = (k) => tasks.filter((t) => t.status === k && visible(t)).sort((a, b) => a.rank - b.rank || (a.updated < b.updated ? 1 : -1));
    const open = tasks.filter((t) => t.status !== "done").length;
    root.innerHTML = `
      <div class="tk">
        <div class="ab-bar">
          <span class="crumbs"><h1>Art tasks</h1><span class="sep">/</span><b>${open} open · ${tasks.length - open} done</b></span>
          <a class="count" href="${esc(st.links.sheet)}" target="_blank" rel="noopener" title="Archived cards stay on the Sheet's Tasks tab">${archivedCount} archived (Sheet)</a>
          <span class="spacer"></span>
          <label class="search tk-search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
            <input type="search" id="tkq" placeholder="Filter cards" aria-label="Filter cards" value="${esc(q)}"></label>
          <button class="primary" id="tknew">New request</button>
        </div>
        <div class="tk-tabs" role="tablist" aria-label="Columns">${COLS.map(([k, label]) =>
          `<button type="button" role="tab" class="opt" data-tab="${k}"><span class="tk-dot st-${k}"></span>${label}<span class="n">${sorted(k).length}</span></button>`).join("")}</div>
        <div class="tk-board">
          ${COLS.map(([k, label]) => {
            const list = sorted(k);
            return `<section class="tk-col" data-status="${k}" aria-label="${label}">
              <header class="tk-colh"><span class="tk-dot st-${k}"></span><h2>${label}</h2><span class="n">${list.length}</span>
                ${k === "done" && list.length ? `<button class="link" data-archive-all>Archive all</button>` : ""}</header>
              <div class="tk-list" data-status="${k}">
                ${list.map(cardHTML).join("") || `<div class="tk-empty">${k === "request" ? "No requests. Use “New request” to ask for art." : "Drop cards here"}</div>`}
              </div></section>`;
          }).join("")}
        </div>
      </div>`;
    root.querySelector("#tknew").onclick = () => newCard();
    tabs();
    let t = 0;
    root.querySelector("#tkq").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { q = e.target.value; const pos = e.target.selectionStart; draw(); const i = root.querySelector("#tkq"); i.focus(); i.setSelectionRange(pos, pos); }, 150); };
    const all = root.querySelector("[data-archive-all]");
    if (all) all.onclick = archiveAll;
    for (const c of root.querySelectorAll(".tk-card")) {
      c.addEventListener("pointerdown", down);
      c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openCard(c.dataset.id); } });
    }
    for (const b of root.querySelectorAll("[data-archive]")) b.onclick = (e) => { e.stopPropagation(); archive(b.dataset.archive); };
    fillImgs(root);
  }

  // Phones show one column at a time (the board snaps sideways); the tabs jump
  // to a column and follow the swipe.
  function tabs() {
    const board = root.querySelector(".tk-board");
    const btns = [...root.querySelectorAll("[data-tab]")];
    const mark = () => {
      const cols = [...board.querySelectorAll(".tk-col")];
      const left = board.getBoundingClientRect().left;
      let best = cols[0], d = Infinity;
      for (const c of cols) { const x = Math.abs(c.getBoundingClientRect().left - left - 14); if (x < d) { d = x; best = c; } }
      for (const b of btns) { const on = b.dataset.tab === best.dataset.status; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); }
    };
    for (const b of btns) b.onclick = () => {
      const col = board.querySelector(`.tk-col[data-status="${b.dataset.tab}"]`);
      board.scrollTo({ left: board.scrollLeft + col.getBoundingClientRect().left - board.getBoundingClientRect().left - 14, behavior: "smooth" });
    };
    let raf = 0;
    board.addEventListener("scroll", () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(mark); }, { passive: true });
    mark();
  }

  function cardHTML(t) {
    const c = charOf(t.char);
    const have = hasArt(t.char);
    const done = t.slots.filter((s) => have[s]).length;
    return `<article class="tk-card" data-id="${esc(t.id)}" tabindex="0" aria-label="${esc((c ? c.name : t.name) + ": " + t.slots.map((s) => LABEL[s]).join(", "))}">
      <div class="tk-top">
        <div class="${floor(c && c.element)} tk-thumb">${thumb(t.char)}</div>
        <div class="tk-who"><b>${esc(c ? c.name : t.name)}</b><span class="mono">${esc(t.char)} · ${esc(t.id)}</span></div>
        <span class="tk-prog mono" title="${done} of ${t.slots.length} requested slots have art in the vault">${done}/${t.slots.length}</span>
      </div>
      <div class="tk-slots">${t.slots.map((s) => `<span class="tk-slot${have[s] ? " has" : ""}" title="${have[s] ? "Art is in the vault" : "Not drawn yet"}">${LABEL[s]}</span>`).join("")}</div>
      ${t.note ? `<p class="tk-note">${esc(t.note)}</p>` : ""}
      <div class="tk-foot"><span>${esc(short(t.updatedBy || t.createdBy))} · ${esc(ago(t.updated || t.created))}</span>
        ${t.status === "done" ? `<button class="tk-arch" data-archive="${esc(t.id)}">Archive</button>` : ""}</div>
    </article>`;
  }

  // ---------------------------------------------------------------- dragging
  function down(e) {
    if (e.button !== 0 || e.target.closest("button, a, input")) return;
    const card = e.currentTarget;
    drag = { id: card.dataset.id, card, sx: e.clientX, sy: e.clientY, live: false, pid: e.pointerId, touch: e.pointerType === "touch", t0: Date.now() };
    if (drag.touch) drag.hold = setTimeout(() => { if (drag && !drag.live) begin(e.clientX, e.clientY); }, 280);
  }
  function begin(x, y) {
    const r = drag.card.getBoundingClientRect();
    drag.live = true;
    drag.dx = x - r.left; drag.dy = y - r.top;
    drag.ghost = drag.card.cloneNode(true);
    drag.ghost.classList.add("tk-ghost");
    drag.ghost.style.width = r.width + "px";
    document.body.appendChild(drag.ghost);
    drag.card.classList.add("tk-dragging");
    drag.mark = document.createElement("div");
    drag.mark.className = "tk-mark";
    document.body.classList.add("tk-busy");
    place(x, y);
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const dist = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy);
    if (!drag.live) {
      if (drag.touch) { if (dist > 8) { clearTimeout(drag.hold); drag = null; } return; } // a scroll, not a drag
      if (dist > 5) begin(e.clientX, e.clientY); else return;
    }
    place(e.clientX, e.clientY);
  }
  function place(x, y) {
    drag.ghost.style.transform = `translate(${x - drag.dx}px, ${y - drag.dy}px) rotate(1.5deg)`;
    drag.ghost.style.visibility = "hidden";
    const under = document.elementFromPoint(x, y);
    drag.ghost.style.visibility = "";
    const list = under && under.closest(".tk-list");
    for (const l of root.querySelectorAll(".tk-col")) l.classList.toggle("tk-over", !!list && l.contains(list));
    if (!list) { drag.mark.remove(); drag.target = null; return; }
    const cards = [...list.querySelectorAll(".tk-card")].filter((c) => c !== drag.card);
    let before = null;
    for (const c of cards) { const r = c.getBoundingClientRect(); if (y < r.top + r.height / 2) { before = c; break; } }
    const empty = list.querySelector(".tk-empty");
    if (empty) empty.style.display = "none";
    list.insertBefore(drag.mark, before);
    drag.target = { status: list.dataset.status, before: before ? before.dataset.id : null, cards: cards.map((c) => c.dataset.id) };
    // keep the pointer's column scrolled
    const lr = list.getBoundingClientRect();
    if (y < lr.top + 40) list.scrollTop -= 12; else if (y > lr.bottom - 40) list.scrollTop += 12;
  }
  function up(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    clearTimeout(drag.hold);
    const d = drag;
    if (!d.live) { drag = null; if (Date.now() - d.t0 < 800) openCard(d.id); return; }
    finish();
    if (!d.target) return;
    const t = tasks.find((x) => x.id === d.id);
    const ranks = d.target.cards.map((id) => tasks.find((x) => x.id === id).rank);
    const at = d.target.before ? d.target.cards.indexOf(d.target.before) : ranks.length;
    const prev = at > 0 ? ranks[at - 1] : null, next = at < ranks.length ? ranks[at] : null;
    const rank = prev === null && next === null ? 0 : prev === null ? next - 1 : next === null ? prev + 1 : (prev + next) / 2;
    if (t.status === d.target.status && Math.abs(t.rank - rank) < 1e-9) { draw(); return; }
    save(t, { status: d.target.status, rank });
  }
  function cancelDrag() { if (drag) { clearTimeout(drag.hold); if (drag.live) finish(); drag = null; draw(); } }
  function finish() {
    if (drag.ghost) drag.ghost.remove();
    if (drag.mark) drag.mark.remove();
    document.body.classList.remove("tk-busy");
    drag = null;
  }

  // Optimistic: move it now, put it back if the Sheet says no.
  async function save(t, change, quiet) {
    const before = { ...t };
    Object.assign(t, change, { updatedBy: V.session().email, updated: new Date().toISOString() });
    draw();
    try {
      const res = await V.api("/api/tasks/" + t.id, { method: "PUT", json: change });
      Object.assign(t, res.task);
      if (!quiet && change.status && change.status !== before.status) V.toast(`${(charOf(t.char) || t).name} → ${COLS.find((c) => c[0] === t.status)[1]}`);
    } catch (e) {
      Object.assign(t, before);
      V.toast(e.message, true);
    }
    draw();
  }

  async function archive(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    try {
      await V.api("/api/tasks/" + id, { method: "PUT", json: { archived: true } });
      tasks = tasks.filter((x) => x.id !== id);
      archivedCount++;
      V.toast(`Archived ${(charOf(t.char) || t).name}. It stays on the Sheet's Tasks tab.`);
    } catch (e) { V.toast(e.message, true); }
    draw();
  }
  async function archiveAll() {
    const done = tasks.filter((t) => t.status === "done");
    if (!(await V.confirmBox({ title: `Archive ${done.length} completed card${done.length === 1 ? "" : "s"}?`,
      body: "They leave the board and stay logged on the Sheet's Tasks tab.", ok: "Archive", danger: false }))) return;
    for (const t of done) {
      try { await V.api("/api/tasks/" + t.id, { method: "PUT", json: { archived: true } }); tasks = tasks.filter((x) => x.id !== t.id); archivedCount++; }
      catch (e) { V.toast(e.message, true); break; }
      draw();
    }
  }

  // ---------------------------------------------------------------- dialogs
  function dialog() {
    let d = document.getElementById("tkdlg");
    if (!d) { d = document.createElement("dialog"); d.id = "tkdlg"; d.className = "tk-dlg"; document.body.append(d); cleanups.push(() => d.remove()); }
    return d;
  }

  function slotPicker(chosen, have) {
    return `<div class="tk-pick" role="group" aria-label="Art slots">${SLOTS.map((s) =>
      `<button type="button" class="tk-bub${chosen.has(s) ? " on" : ""}${have[s] ? " has" : ""}" data-slot="${s}" aria-pressed="${chosen.has(s)}">
        ${LABEL[s]}${have[s] ? '<i title="Already in the vault">✓</i>' : ""}</button>`).join("")}</div>`;
  }

  // New request: searchable hero picker, then slot bubbles (at least one).
  function newCard(preset) {
    const d = dialog();
    const chars = V.state().characters.slice().sort((a, b) => a.name.localeCompare(b.name));
    let hero = preset ? chars.find((c) => c.id === preset) || null : null;
    const chosen = new Set();
    let active = 0, matches = chars;

    const render = () => {
      const have = hero ? hasArt(hero.id) : {};
      d.innerHTML = `<form method="dialog" class="dlg-body tk-form">
        <div class="row"><h2 style="margin:0">New art request</h2><span class="spacer"></span><button class="link" value="" aria-label="Close">✕</button></div>
        <label for="tkhero" style="margin-top:12px">Hero</label>
        ${hero ? `<div class="tk-chosen"><div class="${floor(hero.element)} tk-thumb">${thumb(hero.id)}</div>
            <div class="tk-who"><b>${esc(hero.name)}</b><span class="mono">${esc(hero.id)}${hero.sect ? " · " + esc(hero.sect) : ""}</span></div>
            <span class="spacer"></span><button type="button" id="tkchange">Change</button></div>`
          : `<div class="combo"><input id="tkhero" role="combobox" aria-expanded="true" aria-controls="tkopts" aria-autocomplete="list" autocomplete="off" placeholder="Search by name, ID or sect">
            <ul class="combo-list" id="tkopts" role="listbox"></ul></div>`}
        <label style="margin-top:14px">Art to draw <span class="muted" style="text-transform:none;letter-spacing:0">(pick at least one; ✓ means it's already in the vault)</span></label>
        ${hero ? slotPicker(chosen, have) + `<button type="button" class="link" id="tkmissing">Select everything missing</button>` : `<p class="muted small" style="margin:.2rem 0">Choose a hero first.</p>`}
        <label for="tknote" style="margin-top:14px">Note <span class="muted" style="text-transform:none;letter-spacing:0">(optional)</span></label>
        <textarea id="tknote" rows="3" maxlength="2000" placeholder="Pose, reference, deadline…"></textarea>
        <div class="row end" style="margin-top:14px"><span class="muted small" id="tkwhy"></span><button value="">Cancel</button>
          <button type="button" class="primary" id="tkcreate">Create request</button></div>
      </form>`;
      const create = d.querySelector("#tkcreate");
      const why = d.querySelector("#tkwhy");
      const check = () => { const ok = !!hero && chosen.size > 0; create.disabled = !ok; why.textContent = !hero ? "Pick a hero" : chosen.size ? "" : "Pick at least one slot"; };
      check();
      if (!hero) {
        const input = d.querySelector("#tkhero"), ul = d.querySelector("#tkopts");
        const list = () => {
          const s = input.value.trim().toLowerCase();
          matches = chars.filter((c) => !s || `${c.name} ${c.id} ${c.sect}`.toLowerCase().includes(s)).slice(0, 60);
          active = Math.min(active, Math.max(0, matches.length - 1));
          ul.innerHTML = matches.map((c, i) => `<li role="option" id="tko${i}" data-id="${esc(c.id)}" aria-selected="${i === active}" class="${i === active ? "on" : ""}">
            <div class="${floor(c.element)} tk-mini">${thumb(c.id)}</div><span>${esc(c.name)}</span><span class="mono muted">${esc(c.id)}</span>
            <span class="spacer"></span><span class="muted small">${esc(c.sect || "")}</span></li>`).join("") || `<li class="muted" style="padding:8px">No hero matches</li>`;
          input.setAttribute("aria-activedescendant", matches.length ? "tko" + active : "");
          fillImgs(ul);
          const li = ul.querySelector("li.on"); if (li) li.scrollIntoView({ block: "nearest" });
        };
        input.oninput = () => { active = 0; list(); };
        input.onkeydown = (e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(matches.length - 1, active + 1); list(); }
          else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); list(); }
          else if (e.key === "Enter") { e.preventDefault(); if (matches[active]) { hero = matches[active]; render(); } }
        };
        ul.onclick = (e) => { const li = e.target.closest("li[data-id]"); if (li) { hero = chars.find((c) => c.id === li.dataset.id); render(); } };
        list();
        input.focus();
      } else {
        d.querySelector("#tkchange").onclick = () => { hero = null; chosen.clear(); render(); };
        for (const b of d.querySelectorAll(".tk-bub")) b.onclick = () => {
          const s = b.dataset.slot; chosen.has(s) ? chosen.delete(s) : chosen.add(s);
          b.classList.toggle("on", chosen.has(s)); b.setAttribute("aria-pressed", chosen.has(s)); check();
        };
        d.querySelector("#tkmissing").onclick = () => { for (const s of SLOTS) if (!have[s]) chosen.add(s); render(); };
        fillImgs(d);
      }
      create.onclick = async () => {
        if (!hero || !chosen.size) return;
        create.disabled = true; create.innerHTML = `<span class="spinner"></span> Creating`;
        try {
          const res = await V.api("/api/tasks", { method: "POST", json: { char: hero.id, slots: [...chosen], note: d.querySelector("#tknote").value } });
          tasks.push(res.task);
          d.close();
          V.toast(`Requested ${[...chosen].length} slot${chosen.size === 1 ? "" : "s"} for ${hero.name}`);
          draw();
        } catch (e) { V.toast(e.message, true); create.disabled = false; create.textContent = "Create request"; }
      };
    };
    render();
    if (!d.open) d.showModal();
    if (hero) setTimeout(() => { const b = d.querySelector(".tk-bub"); if (b) b.focus(); }, 0);
  }

  // A card's details: slots and note can change, status can move (the
  // keyboard and touch-friendly alternative to dragging).
  function openCard(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    const c = charOf(t.char);
    const d = dialog();
    const chosen = new Set(t.slots);
    const have = hasArt(t.char);
    d.innerHTML = `<form method="dialog" class="dlg-body tk-form">
      <div class="row"><div class="${floor(c && c.element)} tk-thumb" style="width:56px">${thumb(t.char)}</div>
        <div class="tk-who"><b style="font-size:15px">${esc(c ? c.name : t.name)}</b><span class="mono">${esc(t.char)} · ${esc(t.id)}</span></div>
        <span class="spacer"></span>${c ? `<a class="btn" href="#/c/${esc(c.id)}">Open character</a>` : ""}<button class="link" value="" aria-label="Close">✕</button></div>
      <label for="tkstatus" style="margin-top:14px">Status</label>
      <select id="tkstatus">${COLS.map(([k, l]) => `<option value="${k}"${k === t.status ? " selected" : ""}>${l}</option>`).join("")}</select>
      <label style="margin-top:14px">Requested art <span class="muted" style="text-transform:none;letter-spacing:0">(at least one)</span></label>
      ${slotPicker(chosen, have)}
      <label for="tknote" style="margin-top:14px">Note</label>
      <textarea id="tknote" rows="3" maxlength="2000">${esc(t.note)}</textarea>
      <p class="muted small mono" style="margin:.6rem 0 0">Created by ${esc(short(t.createdBy))} ${esc(ago(t.created))} · updated by ${esc(short(t.updatedBy))} ${esc(ago(t.updated))}</p>
      <div class="row end" style="margin-top:14px">
        ${t.status === "done" ? `<button type="button" id="tkarch">Archive</button><span class="spacer"></span>` : ""}
        <span class="muted small" id="tkwhy"></span><button value="">Cancel</button><button type="button" class="primary" id="tksave">Save</button></div>
    </form>`;
    const saveBtn = d.querySelector("#tksave"), why = d.querySelector("#tkwhy");
    const check = () => { saveBtn.disabled = !chosen.size; why.textContent = chosen.size ? "" : "Pick at least one slot"; };
    for (const b of d.querySelectorAll(".tk-bub")) b.onclick = () => {
      const s = b.dataset.slot; chosen.has(s) ? chosen.delete(s) : chosen.add(s);
      b.classList.toggle("on", chosen.has(s)); b.setAttribute("aria-pressed", chosen.has(s)); check();
    };
    saveBtn.onclick = () => {
      const change = {};
      const status = d.querySelector("#tkstatus").value, note = d.querySelector("#tknote").value.trim();
      if (status !== t.status) {
        change.status = status;
        change.rank = tasks.filter((x) => x.status === status).reduce((m, x) => Math.min(m, x.rank), 1) - 1; // top of its new column
      }
      const slots = SLOTS.filter((s) => chosen.has(s));
      if (slots.join() !== t.slots.join()) change.slots = slots;
      if (note !== t.note) change.note = note;
      d.close();
      if (Object.keys(change).length) save(t, change);
    };
    const arch = d.querySelector("#tkarch");
    if (arch) arch.onclick = () => { d.close(); archive(t.id); };
    fillImgs(d);
    d.showModal();
  }

  window.Tasks = { mount, unmount };
})();
