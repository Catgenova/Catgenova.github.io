// AH Vault sects for AH Summoners: every sect, with its theme, lore, colour and its team bonuses (the tiers earned by
// fielding 2, 3 or 4 of its heroes). A tier is an effect the game knows, from its catalog (the Unity sync sends it),
// with its amounts and a name. A sect saved here replaces the game's own tiers for it at the next Sync from Vault
// (Content/Data/sects.json, then a build); a sect never saved fights with the game's defaults, shown here as a start.
(function () {
  "use strict";
  let V, root = null, rows = [], catalog = null, chars = [], pick = "", draft = null, dirty = false;

  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const keyOf = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const effects = () => (catalog && catalog.effects) || [];
  const effect = (id) => effects().find((e) => e.id === id);
  const statLine = (t) => [Number(t.atk) ? `+${fmt(t.atk)}% ATK` : "", Number(t.hp) ? `+${fmt(t.hp)}% max HP` : ""].filter(Boolean).join(" and ");
  const label = (t) => { const e = effect(t.effect); const s = statLine(t); return (e ? e.text.replace("{a}", fmt(t.a)).replace("{b}", fmt(t.b)) : `unknown effect “${t.effect}”`) + (s ? "; " + s : ""); };
  const fmt = (n) => String(Math.round(Number(n || 0) * 100) / 100);
  const GROUPS = [["Stats", (e) => e.stat], ["Rules", (e) => !e.stat]];

  async function mount(el, opts = {}) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Reading the sects…</p>`;
    try {
      const [state, r] = await Promise.all([V.load(), V.api("/api/sects")]);
      chars = (state && state.characters) || [];
      rows = r.sects || []; catalog = r.catalog;
    } catch (e) {
      if (root) root.innerHTML = `<div class="panel center pad">Couldn't read the sects: ${esc(e.message)}</div>`;
      return;
    }
    if (!root) return;
    const list = sects();
    pick = keyOf(opts.sect) && list.some((s) => s.key === keyOf(opts.sect)) ? keyOf(opts.sect) : (list[0] || {}).key || "";
    startDraft();
    root.onclick = onClick;
    root.oninput = onInput;
    draw();
  }
  function unmount() { root = null; }
  /** Unsaved edits on the open sect (the router asks before leaving). */
  const unsaved = () => !!root && dirty;

  // Every sect: saved here, in the game's defaults, or on a hero.
  function sects() {
    const by = {};
    const add = (key, name) => { if (!key) return; by[key] = by[key] || { key, name: "", heroes: [] }; if (name && !by[key].name) by[key].name = name; };
    rows.forEach((r) => add(r.key, r.name));
    ((catalog && catalog.defaults) || []).forEach((d) => add(d.key));
    chars.forEach((c) => { const k = keyOf(c.sect); if (!k) return; add(k, String(c.sect).trim()); by[k].heroes.push(c); });
    return Object.values(by).map((s) => ({ ...s, name: s.name || s.key.charAt(0).toUpperCase() + s.key.slice(1),
      row: rows.find((r) => r.key === s.key) || null, def: ((catalog && catalog.defaults) || []).find((d) => d.key === s.key) || null }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function startDraft(fromDefaults) {
    const s = sects().find((x) => x.key === pick);
    dirty = !!fromDefaults;
    if (!s) { draft = null; return; }
    const src = !fromDefaults && s.row ? s.row : { tiers: (s.def && s.def.tiers) || [] };
    draft = { key: s.key, name: (s.row && s.row.name) || s.name, theme: (s.row && s.row.theme) || "", lore: (s.row && s.row.lore) || "",
      color: (s.row && s.row.color) || "", tiers: (src.tiers || []).map((t) => ({ count: t.count, name: t.name, effect: t.effect, a: t.a, b: t.b, flavor: t.flavor || "", atk: Number(t.atk) || 0, hp: Number(t.hp) || 0 })) };
  }

  function draw() {
    if (!root) return;
    const list = sects();
    const s = list.find((x) => x.key === pick);
    root.innerHTML = `<div class="md">
      <div class="ab-bar"><span class="crumbs"><h1>Sects</h1></span><span class="spacer"></span>
        <span class="count">${list.length} sects · ${rows.length} edited here · a saved sect reaches the game at the next Sync from Vault and build</span></div>
      ${catalog ? "" : `<div class="panel pad"><b>The vault doesn't know the game's effects yet.</b> <span class="muted">Run AH Summoners › Sync from Vault in Unity once: it sends the effect catalog and the game's own tiers. Until then themes and lore can be written, tiers can't be changed.</span></div>`}
      <div class="sx-cols">
        <aside class="panel sx-list">${list.map((x) => `<button class="sx-item${x.key === pick ? " on" : ""}" data-sect="${esc(x.key)}">
          <span class="sx-dot" style="background:${esc((x.row && x.row.color) || "var(--line, #555)")}"></span>
          <span class="sx-name">${esc(x.name)}</span>
          <span class="small muted">${x.heroes.length} heroes${x.row ? "" : " · default"}</span></button>`).join("")}</aside>
        <section>${s && draft ? editor(s) : `<div class="panel pad muted">No sects yet: give a hero a sect.</div>`}</section>
      </div></div>`;
  }

  function editor(s) {
    const d = draft;
    const opts = (sel) => GROUPS.map(([g, f]) => `<optgroup label="${g}">${effects().filter(f).map((e) =>
      `<option value="${esc(e.id)}"${e.id === sel ? " selected" : ""}>${esc(e.text.replace("{a}", "[a]").replace("{b}", "[b]"))}</option>`).join("")}</optgroup>`).join("");
    const tier = (t, i) => {
      const e = effect(t.effect);
      const amt = (k) => e && e.text.includes("{" + k + "}") ? `<label class="sx-amt">${k}<input type="number" step="any" data-t="${i}" data-f="${k}" value="${esc(fmt(t[k]))}"></label>` : "<span></span>";
      return `<div class="sx-tier">
        <label class="sx-count">Fielded<select data-t="${i}" data-f="count">${[2, 3, 4, 5, 6, 7].map((n) => `<option${n === Number(t.count) ? " selected" : ""}>${n}</option>`).join("")}</select></label>
        <label class="sx-tname">Name<input data-t="${i}" data-f="name" maxlength="60" value="${esc(t.name)}"></label>
        <label class="sx-eff">Effect<select data-t="${i}" data-f="effect"${catalog ? "" : " disabled"}>${e ? "" : `<option selected>${esc(t.effect)}</option>`}${opts(t.effect)}</select></label>
        ${amt("a")}${amt("b")}
        <button class="ghost small" data-act="drop" data-t="${i}" title="Remove this tier"${catalog ? "" : " disabled"}>✕</button>
        <p class="sx-label">${esc(label(t))}</p>
        <label class="sx-amt" title="The tier's own stat line: +% ATK for the party, beside its effect">+ATK %<input type="number" step="any" data-t="${i}" data-f="atk" value="${esc(fmt(t.atk || 0))}"></label>
        <label class="sx-amt" title="The tier's own stat line: +% max HP for the party, beside its effect">+HP %<input type="number" step="any" data-t="${i}" data-f="hp" value="${esc(fmt(t.hp || 0))}"></label>
        <label class="sx-flv">Flavor <span class="muted">(optional; {a} and {b} fill in the amounts)</span><textarea data-t="${i}" data-f="flavor" rows="2" maxlength="300" placeholder="A line players read with the bonus: the herd moves as one…">${esc(t.flavor || "")}</textarea></label></div>`;
    };
    return `<div class="panel lo-panel">
      <h2><span class="sx-dot big" id="sxdot" style="background:${esc(d.color || "var(--line, #555)")}"></span>${esc(d.name)}
        <span class="small muted" style="margin-left:auto">${s.row ? `edited by ${esc(s.row.updatedBy)}, ${esc(when(s.row.updated))}` : "the game's defaults: not saved here yet"}</span></h2>
      <div class="sx-grid">
        <label title="The heroes take the new spelling too; other letters rename the sect, and its heroes move with it">Name<input id="sxname" maxlength="40" value="${esc(d.name)}"></label>
        <label>Colour<input id="sxcolor" type="color" value="${esc(d.color || "#7c5cff")}"></label>
      </div>
      <label class="sx-block">Theme<input id="sxtheme" maxlength="200" placeholder="One line: what the sect is about (the Stampede: all offence, stronger as the fight runs on)" value="${esc(d.theme)}"></label>
      <label class="sx-block">Lore<textarea id="sxlore" rows="7" maxlength="10000" placeholder="Where they come from, what they believe, how they fight…">${esc(d.lore)}</textarea></label>
      <h3>Team bonuses <span class="small muted">each tier pays the whole party once that many of the sect are fielded; tiers stack</span></h3>
      <div id="sxtiers">${d.tiers.map(tier).join("") || `<p class="muted small">No tiers: the sect gives no team bonus.</p>`}</div>
      <div class="sx-actions">
        <button class="ghost" data-act="add"${catalog && d.tiers.length < 6 ? "" : " disabled"}>Add a tier</button>
        ${s.def ? `<button class="ghost" data-act="defaults">Start from the game's tiers</button>` : ""}
        <span class="spacer"></span>
        ${dirty ? `<button class="ghost" data-act="discard">Discard changes</button>` : ""}
        <button class="primary" data-act="save"${dirty || !s.row ? "" : " disabled"}>${s.row ? "Save" : "Save to the vault"}</button>
      </div>
      <h3>Heroes (${s.heroes.length})</h3>
      <p class="sx-heroes">${s.heroes.sort((a, b) => (Number(b.stars) || 0) - (Number(a.stars) || 0) || a.name.localeCompare(b.name))
        .map((c) => `<a href="#/c/${esc(c.id)}">${esc(c.name)}</a> <span class="muted small">${esc(c.stars || "?")}★ ${esc(c.element || "")}</span>`).join(" · ") || `<span class="muted">none yet</span>`}</p>
    </div>`;
  }

  // Inputs change the draft; the tier's line re-reads without redrawing (keeps the cursor where it is).
  function onInput(ev) {
    const t = ev.target;
    if (!draft) return;
    if (t.id === "sxname") draft.name = t.value;
    else if (t.id === "sxcolor") { draft.color = t.value; const dot = root.querySelector("#sxdot"); if (dot) dot.style.background = t.value; }
    else if (t.id === "sxtheme") draft.theme = t.value;
    else if (t.id === "sxlore") draft.lore = t.value;
    else if (t.dataset.t !== undefined) {
      const tier = draft.tiers[Number(t.dataset.t)], f = t.dataset.f;
      if (f === "count") tier.count = Number(t.value);
      else if (f === "name") tier.name = t.value;
      else if (f === "flavor") { tier.flavor = t.value; markDirty(); return; }
      else if (f === "a" || f === "b" || f === "atk" || f === "hp") tier[f] = t.value === "" ? 0 : Number(t.value);
      else if (f === "effect") {
        const e = effect(t.value);
        tier.effect = t.value;
        if (e) { tier.a = e.a; tier.b = e.b; }
        markDirty(); draw(); return; // the amount boxes change
      }
      const line = t.closest(".sx-tier") && t.closest(".sx-tier").querySelector(".sx-label");
      if (line) line.textContent = label(tier);
    } else return;
    markDirty();
  }

  function markDirty() {
    if (dirty) return;
    dirty = true;
    const b = root && root.querySelector('[data-act="save"]');
    if (b) b.disabled = false;
  }

  async function onClick(ev) {
    const b = ev.target.closest("[data-sect], [data-act]");
    if (!b || !root) return;
    if (b.dataset.sect) {
      if (b.dataset.sect === pick) return;
      if (dirty && !(await V.confirmBox({ title: "Leave without saving?", body: `Your changes to ${esc(draft.name)} haven't been saved.`, ok: "Leave" }))) return;
      pick = b.dataset.sect;
      history.replaceState(null, "", "#/sects/" + pick);
      startDraft(); draw(); return;
    }
    const act = b.dataset.act;
    if (act === "add") {
      const e = effects()[0];
      const n = draft.tiers.length ? Math.min(7, Math.max(...draft.tiers.map((t) => Number(t.count))) + 1) : 2;
      draft.tiers.push({ count: n, name: "", effect: e.id, a: e.a, b: e.b });
      markDirty(); draw();
    } else if (act === "drop") {
      draft.tiers.splice(Number(b.dataset.t), 1); markDirty(); draw();
    } else if (act === "defaults") {
      const keep = { name: draft.name, theme: draft.theme, lore: draft.lore, color: draft.color };
      startDraft(true); Object.assign(draft, keep); draw();
    } else if (act === "discard") {
      startDraft(); draw();
    } else if (act === "save") {
      const s = sects().find((x) => x.key === pick);
      if (keyOf(draft.name) && keyOf(draft.name) !== pick && !(await V.confirmBox({ title: `Rename ${s ? s.name : pick} to ${draft.name}?`,
        body: `Its ${s ? s.heroes.length : 0} heroes, its Roadmap ticks and its race move with it. The game takes the new name at the next Sync from Vault and build.`,
        ok: "Rename", danger: false }))) return;
      b.disabled = true;
      try {
        const body = { name: draft.name, theme: draft.theme, lore: draft.lore, color: draft.color,
          tiers: catalog ? draft.tiers : ((sects().find((x) => x.key === pick) || {}).row || { tiers: draft.tiers }).tiers };
        const r = await V.api("/api/sects/" + encodeURIComponent(pick), { method: "PUT", json: body });
        rows = rows.filter((x) => x.key !== pick).concat([r.sect]);
        if (r.renamed) {
          dirty = false;
          await V.load(true);
          V.toast(`Renamed to ${r.sect.name}: ${r.renamed.heroes} heroes moved. It reaches the game at the next Sync from Vault and build.`);
          location.hash = "#/sects/" + r.sect.key;
          return;
        }
        if (r.respelled) await V.load(true).then((st) => { chars = (st && st.characters) || chars; });
        startDraft(); draw();
        V.toast(`Saved ${r.sect.name}${r.respelled ? ` (${r.respelled} heroes now say it that way)` : ""}. It reaches the game at the next Sync from Vault and build.`);
      } catch (e) { b.disabled = false; V.toast(e.message, true); }
    }
  }

  window.Sects = { mount, unmount, unsaved };
})();
